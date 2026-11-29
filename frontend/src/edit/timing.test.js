// node --test frontend/src/edit/
//
// Covers the arithmetic that is easy to get wrong and hard to eyeball in the
// UI: ripple reflow, trim clamping against the real source length, dissolve
// overlaps, and the parity behaviour that makes an untrimmed clip adopt a new
// take's duration on its own.
//
// Most of these run on clips that follow their shot, which is what every clip
// migrated from v1 is and what the parity behaviour is about. Pinned clips,
// which is what a new assembly makes, have their own section at the end.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createAudioClip,
  createAudioTrack,
  createEmptyEdit,
  createVideoClip,
  deriveAudioClipsForShots,
  deriveVideoClips,
  isTrimStale,
  pickDefaultSettings,
  resolveClipSource
} from './model.js';
import { byMedia, mediaId, projectOf, takeId } from './testProject.js';
import {
  makeContext,
  normalize,
  buildTimeline,
  clipsAtTime,
  clipLength,
  setClipTrim,
  clearClipTrim,
  setTransition,
  setSmart,
  moveClipToTime,
  moveClipToIndex,
  removeVideoClip,
  splitClipAtTime,
  addAudioClip,
  findAudioClip,
  moveAudioClip,
  setAudioClipTrim,
  unlinkAudioClip,
  detachClipAudio,
  reattachClipAudio,
  autoLinkClipAudio,
  companionOf,
  isCompanion,
  linkAudioClip,
  removeAudioClip,
  trackAudible,
  sourceHasAudio,
  isBehind,
  MIN_CLIP_SECONDS
} from './timing.js';

// --- fixture ----------------------------------------------------------------

const scenes = [{
  id: 'scene_1',
  name: 'Act 1',
  shots: [
    { id: 'sh1', name: 'A', selectedVideo: 'assets/a.mp4' },
    { id: 'sh2', name: 'B', selectedVideo: 'assets/b.mp4' },
    // Image only: holds for its own videoDuration, the way the existing
    // concatenate endpoint already treats a shot with no take yet.
    { id: 'sh3', name: 'C', selectedImage: 'assets/c.png', videoDuration: 3 }
  ]
}];

const pathDurations = {
  'assets/a.mp4': { duration: 5, width: 1920, height: 1080, fps: 24, hasAudio: true },
  'assets/b.mp4': { duration: 4, width: 1280, height: 720, fps: 24, hasAudio: true },
  'assets/d.mp4': { duration: 6, width: 1280, height: 720, fps: 24, hasAudio: true },
  'assets/c.png': { isImage: true, width: 1920, height: 1080, duration: null, hasAudio: false },
  'assets/music.mp3': { duration: 30, width: null, height: null, fps: null, hasAudio: true, isImage: false },
  'assets/vo.mp3': { duration: 4, width: null, height: null, fps: null, hasAudio: true, isImage: false }
};

// The edit keys its probe cache by media id; the table above is by path only
// because that is easier to read.
const durations = byMedia(pathDurations);
const A = mediaId('assets/a.mp4');
const FILES = [...Object.keys(pathDurations), 'assets/pic.png'];

/** The v2 records a path-based shot list implies, with the old takes kept on record. */
const projectFor = (shotList, base = null) => projectOf(shotList, FILES, base);
const project = projectFor(scenes);

const ctx = makeContext(project, durations);

/** One clip per shot that has something to show, each following its shot. */
const followClips = (from = project) => from.scenes
  .flatMap(scene => scene.shots)
  .filter(shot => shot.selection.video || shot.selection.image)
  .map(shot => createVideoClip({ kind: 'shot', shotId: shot.id }));

function freshEdit(overrides = {}) {
  return normalize({ ...createEmptyEdit(), video: followClips(), ...overrides }, ctx);
}

/** The first shot moved on to another take; the one it had is still on record. */
const reselectedProject = () => projectFor([{
  ...scenes[0],
  shots: [{ ...scenes[0].shots[0], selectedVideo: 'assets/d.mp4' }, ...scenes[0].shots.slice(1)]
}], project);

const starts = (edit) => edit.video.map(clip => round(clip.start));
const lengths = (edit, context = ctx) => edit.video.map(clip => round(clipLength(clip, context)));
const round = (n) => Math.round(n * 1000) / 1000;

// --- layout -----------------------------------------------------------------

test('a fresh assembly lays every shot end to end in story order', () => {
  const edit = freshEdit();
  assert.equal(edit.video.length, 3);
  assert.deepEqual(lengths(edit), [5, 4, 3]);
  assert.deepEqual(starts(edit), [0, 5, 9]);
  assert.equal(round(buildTimeline(edit, ctx).duration), 12);
});

test('shots with neither a take nor a still are left out of the assembly', () => {
  const sparse = projectOf([{ id: 's', shots: [{ id: 'x' }, { id: 'y', selectedVideo: 'assets/a.mp4' }] }]);
  assert.equal(deriveVideoClips(sparse).length, 1);
});

// --- parity -----------------------------------------------------------------

test('an untrimmed clip adopts the length of whatever take is selected', () => {
  const edit = freshEdit();

  // A new take lands: same shot, longer file.
  const longer = makeContext(project, {
    ...durations,
    [A]: { ...durations[A], duration: 7 }
  });
  const after = normalize(edit, longer);

  assert.deepEqual(lengths(after, longer), [7, 4, 3]);
  assert.deepEqual(starts(after), [0, 7, 11]);
});

test('a clip follows its shot to a different take without being touched', () => {
  const edit = freshEdit();
  const reselected = reselectedProject();
  const next = makeContext(reselected, durations);

  assert.equal(resolveClipSource(edit.video[0], reselected).path, 'assets/d.mp4');
  assert.deepEqual(lengths(normalize(edit, next), next), [6, 4, 3]);
});

test('a trim measured against an old take is flagged stale, not silently applied', () => {
  const base = freshEdit();
  const trimmed = setClipTrim(base, 'PLACEHOLDER', 'out', 3, ctx);
  const edit = setClipTrim(base, base.video[0].id, 'out', 3, ctx);
  assert.deepEqual(edit.video[0].boundTo, { takeId: takeId('sh1', 'assets/a.mp4') });
  assert.equal(buildTimeline(edit, ctx).video[0].stale, false);

  const next = makeContext(reselectedProject(), durations);
  assert.equal(buildTimeline(normalize(edit, next), next).video[0].stale, true);

  // An unknown clip id is a no-op rather than a throw.
  assert.deepEqual(starts(trimmed), [0, 5, 9]);
});

test('a stale trim is detected by take id, not by path', () => {
  const edit = setClipTrim(freshEdit(), freshEdit().video[0].id, 'out', 3, ctx);
  const clip = { ...freshEdit().video[0], boundTo: { takeId: takeId('sh1', 'assets/a.mp4') } };

  // The same take, its file moved by an organise: not stale.
  const moved = {
    ...project,
    media: { ...project.media, [A]: { ...project.media[A], path: 'assets/shots/01/a_v01.mp4' } }
  };
  const resolvedMoved = resolveClipSource(clip, moved);
  assert.equal(resolvedMoved.path, 'assets/shots/01/a_v01.mp4');
  assert.equal(isTrimStale(clip, resolvedMoved), false);

  // Another take of the same shot: stale, whatever its file is called.
  assert.equal(isTrimStale(clip, resolveClipSource(clip, reselectedProject())), true);

  // A trim migrated from v1 remembers the media it was cut against.
  const migrated = { ...clip, boundTo: { mediaId: A } };
  assert.equal(isTrimStale(migrated, resolveClipSource(migrated, project)), false);
  assert.equal(isTrimStale(migrated, resolveClipSource(migrated, reselectedProject())), true);
  assert.equal(isTrimStale({ ...clip, boundTo: null }, resolvedMoved), false);
  assert.equal(edit.video.length, 3);
});

// --- smart mode -------------------------------------------------------------

test('trimming a clip shorter pulls everything after it back', () => {
  const edit = freshEdit();
  const after = setClipTrim(edit, edit.video[0].id, 'out', 3, ctx);
  assert.deepEqual(lengths(after), [3, 4, 3]);
  assert.deepEqual(starts(after), [0, 3, 7]);
});

test('trimming the in point ripples too, and cannot cross the out point', () => {
  const edit = freshEdit();
  const after = setClipTrim(edit, edit.video[0].id, 'in', 2, ctx);
  assert.deepEqual(lengths(after), [3, 4, 3]);
  assert.deepEqual(starts(after), [0, 3, 7]);

  const crossed = setClipTrim(after, after.video[0].id, 'in', 99, ctx);
  assert.equal(round(clipLength(crossed.video[0], ctx)), MIN_CLIP_SECONDS);
});

test('stretching a clip stops at the end of its source and pushes the rest back', () => {
  const base = freshEdit();
  const edit = setClipTrim(base, base.video[1].id, 'out', 2, ctx);
  assert.deepEqual(lengths(edit), [5, 2, 3]);

  // Ask for far more than the file has; it stops at four seconds.
  const stretched = setClipTrim(edit, edit.video[1].id, 'out', 99, ctx);
  assert.deepEqual(lengths(stretched), [5, 4, 3]);
  assert.deepEqual(starts(stretched), [0, 5, 9]);
});

test('a still has no source limit, so it stretches as far as asked', () => {
  const edit = freshEdit();
  const stretched = setClipTrim(edit, edit.video[2].id, 'out', 30, ctx);
  assert.deepEqual(lengths(stretched), [5, 4, 30]);
});

test('clearing a trim returns the clip to following its source', () => {
  const edit = freshEdit();
  const trimmed = setClipTrim(edit, edit.video[0].id, 'out', 2, ctx);
  const cleared = clearClipTrim(trimmed, trimmed.video[0].id, ctx);
  assert.equal(cleared.video[0].out, null);
  assert.deepEqual(lengths(cleared), [5, 4, 3]);
});

test('dropping a clip at a time reorders the sequence and closes the gap', () => {
  const edit = freshEdit();
  // Drag C (the 3s still, sitting at 9s) to the head of the timeline.
  const after = moveClipToTime(edit, edit.video[2].id, 0, ctx);
  assert.deepEqual(after.video.map(clip => clip.source.shotId), ['sh3', 'sh1', 'sh2']);
  assert.deepEqual(starts(after), [0, 3, 8]);
});

test('a clip dropped past the end lands last', () => {
  const edit = freshEdit();
  const after = moveClipToTime(edit, edit.video[0].id, 99, ctx);
  assert.deepEqual(after.video.map(clip => clip.source.shotId), ['sh2', 'sh3', 'sh1']);
  assert.deepEqual(starts(after), [0, 4, 7]);
});

test('removing a clip closes the hole it leaves', () => {
  const edit = freshEdit();
  const after = removeVideoClip(edit, edit.video[1].id, ctx);
  assert.deepEqual(after.video.map(clip => clip.source.shotId), ['sh1', 'sh3']);
  assert.deepEqual(starts(after), [0, 5]);
});

test('moveClipToIndex reorders without consulting times', () => {
  const edit = freshEdit();
  const after = moveClipToIndex(edit, edit.video[0].id, 2, ctx);
  assert.deepEqual(after.video.map(clip => clip.source.shotId), ['sh2', 'sh3', 'sh1']);
});

test('splitting a clip yields two clips that still add up', () => {
  const edit = freshEdit();
  const after = splitClipAtTime(edit, edit.video[0].id, 2, ctx);
  assert.equal(after.video.length, 4);
  assert.deepEqual(lengths(after), [2, 3, 4, 3]);
  assert.deepEqual(starts(after), [0, 2, 5, 9]);

  // A cut at the very edge is refused rather than making a zero-length clip.
  assert.equal(splitClipAtTime(edit, edit.video[0].id, 0, ctx).video.length, 3);
});

// --- transitions ------------------------------------------------------------

test('a dissolve overlaps its neighbour and shortens the timeline', () => {
  const edit = freshEdit();
  const after = setTransition(edit, edit.video[1].id, { type: 'dissolve', duration: 1 }, ctx);
  assert.deepEqual(starts(after), [0, 4, 8]);
  assert.equal(round(buildTimeline(after, ctx).duration), 11);
});

test('a dip to black does not overlap', () => {
  const edit = freshEdit();
  const after = setTransition(edit, edit.video[1].id, { type: 'dip', duration: 1 }, ctx);
  assert.deepEqual(starts(after), [0, 5, 9]);
});

test('a dissolve is capped by the shorter of the two clips', () => {
  const edit = freshEdit();
  const after = setTransition(edit, edit.video[1].id, { type: 'dissolve', duration: 10 }, ctx);
  // B is four seconds, so the overlap cannot exceed that minus a frame.
  assert.equal(round(after.video[1].transition.duration), round(4 - MIN_CLIP_SECONDS));
});

test('the first clip cannot have an incoming transition', () => {
  const edit = freshEdit();
  const after = setTransition(edit, edit.video[0].id, { type: 'dissolve', duration: 1 }, ctx);
  assert.equal(after.video[0].transition, null);
});

test('clipsAtTime reports the mix through a dissolve', () => {
  const base = freshEdit();
  const edit = setTransition(base, base.video[1].id, { type: 'dissolve', duration: 1 }, ctx);
  const timeline = buildTimeline(edit, ctx);

  assert.equal(clipsAtTime(timeline, 2).incoming, null);

  const mid = clipsAtTime(timeline, 4.5);
  assert.equal(mid.current.clip.source.shotId, 'sh1');
  assert.equal(mid.incoming.clip.source.shotId, 'sh2');
  assert.equal(round(mid.mix), 0.5);
});

// --- free mode --------------------------------------------------------------

test('free mode leaves a clip where it is dropped and allows a gap', () => {
  const edit = setSmart(freshEdit(), false, ctx);
  const after = moveClipToTime(edit, edit.video[2].id, 20, ctx);
  assert.deepEqual(starts(after), [0, 5, 20]);
  assert.equal(round(buildTimeline(after, ctx).duration), 23);
});

test('dragging clips into each other in free mode writes a dissolve', () => {
  const edit = setSmart(freshEdit(), false, ctx);
  const after = moveClipToTime(edit, edit.video[1].id, 4, ctx);
  assert.deepEqual(after.video[1].transition, { type: 'dissolve', duration: 1 });
});

test('pulling clips back apart clears the dissolve again', () => {
  const free = setSmart(freshEdit(), false, ctx);
  const overlapped = moveClipToTime(free, free.video[1].id, 4, ctx);
  const separated = moveClipToTime(overlapped, overlapped.video[1].id, 6, ctx);
  assert.equal(separated.video[1].transition, null);
});

test('trimming the head in free mode moves the clip so the picture stays put', () => {
  const free = setSmart(freshEdit(), false, ctx);
  const after = setClipTrim(free, free.video[1].id, 'in', 1, ctx);

  // B ran 5–9 holding source 0–4. Dropping a second off its head leaves it
  // holding 1–4, and it starts a second later so that frame lands where it did.
  assert.equal(round(after.video[1].start), 6);
  assert.deepEqual(lengths(after), [5, 3, 3]);
  // The clip before it has not moved, and a gap is allowed here.
  assert.equal(round(after.video[0].start), 0);
});

test('trimming the head in smart mode ripples instead of moving the clip', () => {
  const base = freshEdit();
  const after = setClipTrim(base, base.video[1].id, 'in', 1, ctx);
  assert.deepEqual(starts(after), [0, 5, 8]);
  assert.deepEqual(lengths(after), [5, 3, 3]);
});

test('turning smart mode back on closes every gap at once', () => {
  const free = setSmart(freshEdit(), false, ctx);
  const scattered = moveClipToTime(free, free.video[2].id, 40, ctx);
  const tidy = setSmart(scattered, true, ctx);
  assert.deepEqual(starts(tidy), [0, 5, 9]);
});

// --- audio ------------------------------------------------------------------

const musicSource = { kind: 'media', mediaId: mediaId('assets/music.mp3'), stream: 'audio' };

function withMusic(edit, overrides) {
  const track = createAudioTrack('Music');
  const clip = createAudioClip(musicSource, overrides);
  return { edit: addAudioClip({ ...edit, audio: [track] }, track.id, clip), clip };
}

test('audio linked to a picture clip moves when that clip moves', () => {
  const base = freshEdit();
  const { edit, clip } = withMusic(base, { link: { clipId: base.video[1].id, offset: 0 } });

  assert.equal(round(buildTimeline(edit, ctx).audio[0].clips[0].start), 5);

  // Shortening the clip before it pulls the picture back — and the sound with it.
  const trimmed = setClipTrim(edit, base.video[0].id, 'out', 3, ctx);
  assert.equal(round(buildTimeline(trimmed, ctx).audio[0].clips[0].start), 3);
  assert.equal(buildTimeline(trimmed, ctx).audio[0].clips[0].clip.id, clip.id);
});

test('unlinking freezes the sound where it currently sits', () => {
  const base = freshEdit();
  const { edit, clip } = withMusic(base, { link: { clipId: base.video[1].id, offset: 0 } });

  const freed = unlinkAudioClip(edit, clip.id, ctx);
  assert.equal(findAudioClip(freed, clip.id).clip.link, null);
  assert.equal(round(findAudioClip(freed, clip.id).clip.start), 5);

  // Now the picture can move without dragging the sound along.
  const trimmed = setClipTrim(freed, base.video[0].id, 'out', 3, ctx);
  assert.equal(round(buildTimeline(trimmed, ctx).audio[0].clips[0].start), 5);
});

test('dragging a linked clip slips the sync rather than breaking the link', () => {
  const base = freshEdit();
  const { edit, clip } = withMusic(base, { link: { clipId: base.video[1].id, offset: 0 } });

  const slipped = moveAudioClip(edit, clip.id, 5.5);
  const after = findAudioClip(slipped, clip.id).clip;
  assert.equal(after.link.clipId, base.video[1].id);
  assert.equal(round(after.link.offset), 0.5);
  assert.equal(round(buildTimeline(slipped, ctx).audio[0].clips[0].start), 5.5);
});

test('detaching a clip’s sound puts it on a track, linked to the picture', () => {
  const base = freshEdit();
  const after = detachClipAudio(base, base.video[0].id, ctx);

  assert.equal(after.video[0].audio.detached, true);
  assert.equal(after.audio.length, 1);
  assert.equal(after.audio[0].clips.length, 1);
  // Its own track, kept apart from imported music so mute and solo mean something.
  assert.equal(after.audio[0].forPicture, true);

  const companion = after.audio[0].clips[0];
  assert.equal(companion.detachedFrom, base.video[0].id);
  // An A/V pair: the sound follows the picture until it is unlinked.
  assert.equal(companion.link.clipId, base.video[0].id);
  assert.equal(companion.link.offset, 0);
  assert.equal(round(buildTimeline(after, ctx).audio[0].clips[0].start), 0);
});

test('a still has no soundtrack to detach', () => {
  const base = freshEdit();
  assert.equal(detachClipAudio(base, base.video[2].id, ctx), base);
});

test('a silent take has nothing to detach either', () => {
  // Generated clips very often carry no audio stream at all.
  const silent = makeContext(project, {
    ...durations,
    [A]: { ...durations[A], hasAudio: false }
  });
  const base = normalize({ ...createEmptyEdit(), video: followClips() }, silent);

  assert.equal(sourceHasAudio(base.video[0], silent), false);
  assert.equal(sourceHasAudio(base.video[1], silent), true);
  assert.equal(detachClipAudio(base, base.video[0].id, silent), base);
  assert.equal(buildTimeline(base, silent).video[0].hasAudio, false);
});

test('an unmeasured source is assumed to have audio rather than silenced', () => {
  // The hosted build cannot inspect streams; wrongly muting is the worse error.
  const blind = makeContext(project, {});
  assert.equal(sourceHasAudio(freshEdit().video[0], blind), true);
});

test('relinking puts a detached soundtrack back into its clip', () => {
  const base = freshEdit();
  const detached = detachClipAudio(base, base.video[0].id, ctx);
  const restored = reattachClipAudio(detached, base.video[0].id, ctx);

  assert.equal(restored.video[0].audio.detached, false);
  assert.equal(restored.audio[0].clips.length, 0);
});

test('removing a picture clip takes its linked sound with it', () => {
  const base = freshEdit();
  const { edit, clip } = withMusic(base, { link: { clipId: base.video[1].id, offset: 0 } });
  const after = removeVideoClip(edit, base.video[1].id, ctx);
  assert.equal(findAudioClip(after, clip.id), null);
});

test('audio trim clamps to the source and keeps the sound in place', () => {
  const base = freshEdit();
  const { edit, clip } = withMusic(base, { start: 10 });

  const trimmed = setAudioClipTrim(edit, clip.id, 'in', 4, ctx);
  const after = findAudioClip(trimmed, clip.id).clip;
  assert.equal(round(after.in), 4);
  // Start moved by the same amount, so the music itself did not shift.
  assert.equal(round(after.start), 14);

  const stretched = setAudioClipTrim(trimmed, clip.id, 'out', 999, ctx);
  assert.equal(round(findAudioClip(stretched, clip.id).clip.out), 30);
});

test('solo silences every track without it; mute only silences its own', () => {
  const loud = createAudioTrack('Music');
  const quiet = createAudioTrack('Room', { muted: true });

  assert.equal(trackAudible(loud, false), true);
  assert.equal(trackAudible(quiet, false), false);

  const soloed = { ...quiet, solo: true, muted: false };
  assert.equal(trackAudible(loud, true), false);
  assert.equal(trackAudible(soloed, true), true);
});

test('lip-sync audio is placed automatically and linked to its shot', () => {
  const talking = projectOf([{
    id: 'sc',
    shots: [
      { id: 'sh1', name: 'A', selectedVideo: 'assets/a.mp4', lipSyncAudio: 'assets/vo.mp3' },
      { id: 'sh2', name: 'B', selectedVideo: 'assets/b.mp4' }
    ]
  }]);
  const clips = deriveVideoClips(talking);
  const audio = deriveAudioClipsForShots(talking, clips);

  assert.equal(audio.length, 1);
  assert.equal(audio[0].link.clipId, clips[0].id);
  assert.equal(resolveClipSource(audio[0], talking).path, 'assets/vo.mp3');
  // The sound is pinned when its picture is, and follows when its picture does.
  assert.deepEqual(audio[0].source, { kind: 'media', mediaId: mediaId('assets/vo.mp3'), stream: 'audio' });
  const following = deriveAudioClipsForShots(talking, followClips(talking));
  assert.deepEqual(following[0].source, { kind: 'shot', shotId: 'sh1', stream: 'audio' });
  assert.equal(resolveClipSource(following[0], talking).path, 'assets/vo.mp3');
});

// --- project settings -------------------------------------------------------

test('resolution defaults to whatever most of the footage is', () => {
  const settings = pickDefaultSettings(
    ['assets/b.mp4', 'assets/d.mp4', 'assets/a.mp4', 'assets/c.png'].map(mediaId),
    durations
  );
  assert.equal(settings.width, 1280);
  assert.equal(settings.height, 720);
  assert.equal(settings.fps, 24);
});

test('a tie breaks towards the larger frame rather than throwing away detail', () => {
  const settings = pickDefaultSettings(['assets/a.mp4', 'assets/b.mp4'].map(mediaId), durations);
  assert.equal(settings.width, 1920);
  assert.equal(settings.height, 1080);
});

test('with nothing measured yet the current settings stand', () => {
  const settings = pickDefaultSettings([mediaId('assets/unknown.mp4')], durations, { width: 720, height: 480, fps: 30 });
  assert.deepEqual(settings, { width: 720, height: 480, fps: 30 });
});

// --- Phase B: the media bin --------------------------------------------------

test('a per-clip stillSeconds outranks the shot duration and the fallback', () => {
  const ctx = makeContext(project, durations, 5);
  const shotStill = { id: 'x1', source: { kind: 'shot', shotId: 'sh3' }, in: 0, out: null };
  assert.equal(clipLength(shotStill, ctx), 3, 'shot videoDuration still wins with no per-clip value');
  assert.equal(clipLength({ ...shotStill, stillSeconds: 7.5 }, ctx), 7.5);

  const pinnedStill = { id: 'x3', source: { kind: 'take', takeId: takeId('sh3', 'assets/c.png') }, in: 0, out: null };
  assert.equal(clipLength(pinnedStill, ctx), 3, 'a pinned still holds for its shot’s length too');

  const binStill = { id: 'x2', source: { kind: 'media', mediaId: mediaId('assets/pic.png'), stream: 'image' }, in: 0, out: null };
  assert.equal(clipLength(binStill, ctx), 5, 'a bin still with nothing set holds the project default');
  assert.equal(clipLength({ ...binStill, stillSeconds: 2 }, ctx), 2);
});

test('a media image source resolves as an image, not a video', () => {
  const resolved = resolveClipSource(
    { source: { kind: 'media', mediaId: mediaId('assets/pic.png'), stream: 'image' } },
    project
  );
  assert.equal(resolved.kind, 'image');
  assert.equal(resolved.path, 'assets/pic.png');
  assert.equal(resolved.mediaId, mediaId('assets/pic.png'));
  assert.equal(resolveClipSource({ source: { kind: 'media', mediaId: 'm:gone', stream: 'video' } }, project).kind, 'missing');
});

test('a v1 bin is normalised for the migration: junk dropped, fields defaulted', async () => {
  const { migrateEdit } = await import('./model.js');
  const edit = migrateEdit({
    bin: [
      { path: 'assets/music.mp3', type: 'audio' },
      { path: 'assets/clip.mp4' },          // no type: defaults to video
      { name: 'orphan with no path' },      // dropped
      null
    ]
  });
  assert.equal(edit.version, 1, 'still the v1 shape; the v2 migration converts it');
  assert.equal(edit.bin.length, 2);
  assert.equal(edit.bin[0].type, 'audio');
  assert.equal(edit.bin[1].type, 'video');
  assert.ok(edit.bin.every(item => item.id && item.addedAt));
});

test('a v2 bin names media, is read through it, and its files get probed', async () => {
  const { normalizeEdit, collectSources, collectSourcePaths, createBinItem, resolveBinItem } = await import('./model.js');
  const edit = normalizeEdit({
    version: 2,
    bin: [
      { id: 'bin_1', mediaId: mediaId('assets/music.mp3'), addedAt: '2026-01-01T00:00:00.000Z' },
      { mediaId: mediaId('assets/pic.png') },
      { name: 'no media' },                 // dropped
      null
    ]
  });
  assert.equal(edit.version, 2);
  assert.deepEqual(edit.bin.map(item => item.mediaId), [mediaId('assets/music.mp3'), mediaId('assets/pic.png')]);
  assert.ok(edit.bin.every(item => item.id && item.addedAt));
  assert.deepEqual(
    edit.bin.map(item => resolveBinItem(item, project)).map(item => [item.name, item.type, item.path]),
    [['music.mp3', 'audio', 'assets/music.mp3'], ['pic.png', 'image', 'assets/pic.png']]
  );
  assert.deepEqual(collectSources(edit, project), [
    { mediaId: mediaId('assets/music.mp3'), path: 'assets/music.mp3' },
    { mediaId: mediaId('assets/pic.png'), path: 'assets/pic.png' }
  ]);
  assert.deepEqual(collectSourcePaths(edit, project), ['assets/music.mp3', 'assets/pic.png']);
  assert.deepEqual(Object.keys(createBinItem({ mediaId: 'm:x' })).sort(), ['addedAt', 'id', 'mediaId']);
  assert.equal(normalizeEdit(null).version, 2);
});

// --- linked sound (the A/V pair) --------------------------------------------
//
// The rule under all of these: the picture clip owns the pair's in and out
// points and its place on the timeline, and the sound derives from it until
// somebody unlinks the two.

/** An edit where every picture clip with sound has been given its sound. */
function pairedEdit() {
  return autoLinkClipAudio(freshEdit(), ctx);
}

test('auto-link gives every picture clip with sound a clip of its own', () => {
  const edit = pairedEdit();
  // Two takes with audio; the still has none.
  const companions = edit.audio.flatMap(track => track.clips);
  assert.equal(companions.length, 2);
  assert.ok(companions.every(isCompanion));
  assert.equal(companionOf(edit, edit.video[0].id).clip.detachedFrom, edit.video[0].id);
  assert.equal(companionOf(edit, edit.video[2].id), null);
});

test('auto-link is idempotent and leaves a silenced clip alone', () => {
  const once = pairedEdit();
  assert.equal(autoLinkClipAudio(once, ctx), once);

  // A companion the user deleted must not quietly come back.
  const removed = removeAudioClip(once, companionOf(once, once.video[0].id).clip.id);
  assert.equal(companionOf(autoLinkClipAudio(removed, ctx), removed.video[0].id), null);
});

test('auto-link waits for the probe rather than guessing', () => {
  // sourceHasAudio treats unknown as yes; auto-link must not, or every silent
  // generated take would sprout an empty audio clip.
  const blind = makeContext(project, {});
  const edit = autoLinkClipAudio(
    normalize({ ...createEmptyEdit(), video: followClips() }, blind),
    blind
  );
  assert.equal(edit.audio.length, 0);
});

test('the sound follows the picture when it moves', () => {
  const edit = pairedEdit();
  const moved = moveClipToIndex(edit, edit.video[0].id, 1, ctx);
  const timeline = buildTimeline(moved, ctx);
  const picture = timeline.video.find(entry => entry.clip.id === edit.video[0].id);
  const sound = timeline.audio.flatMap(track => track.clips)
    .find(entry => entry.clip.detachedFrom === edit.video[0].id);
  assert.equal(round(sound.start), round(picture.start));
  assert.equal(round(sound.end), round(picture.end));
});

test('trimming the picture trims the sound to match', () => {
  const edit = pairedEdit();
  const trimmed = setClipTrim(edit, edit.video[0].id, 'out', 3, ctx);
  const sound = companionOf(trimmed, edit.video[0].id).clip;
  assert.equal(round(sound.out), 3);
  assert.equal(round(buildTimeline(trimmed, ctx).audio[0].clips[0].length), 3);
});

test('trimming the sound of a pair trims the picture with it', () => {
  const edit = pairedEdit();
  const companion = companionOf(edit, edit.video[0].id).clip;
  const trimmed = setAudioClipTrim(edit, companion.id, 'out', 2, ctx);
  assert.equal(round(trimmed.video[0].out), 2);
  assert.equal(round(companionOf(trimmed, edit.video[0].id).clip.out), 2);
});

test('dragging the sound of a pair drags the picture with it', () => {
  const edit = setSmart(pairedEdit(), false, ctx);
  const companion = companionOf(edit, edit.video[0].id).clip;
  const moved = moveAudioClip(edit, companion.id, 7, ctx);
  assert.equal(round(moved.video.find(clip => clip.id === edit.video[0].id).start), 7);
  assert.equal(round(buildTimeline(moved, ctx).audio[0].clips[0].start), 7);
});

test('splitting the picture splits the sound at the same frame', () => {
  const edit = pairedEdit();
  const split = splitClipAtTime(edit, edit.video[0].id, 2, ctx);
  assert.equal(split.video.length, 4);

  const left = split.video[0];
  const right = split.video[1];
  const halves = split.audio.flatMap(track => track.clips)
    .filter(clip => clip.detachedFrom === left.id || clip.detachedFrom === right.id);
  assert.equal(halves.length, 2);

  const timeline = buildTimeline(split, ctx);
  const sounds = timeline.audio.flatMap(track => track.clips)
    .filter(entry => entry.start < 5)
    .sort((a, b) => a.start - b.start);
  assert.equal(round(sounds[0].end), 2);
  assert.equal(round(sounds[1].start), 2);
  // The tail belongs to the new right-hand picture clip, not the old one.
  assert.equal(halves.find(clip => round(clip.in) === 2).detachedFrom, right.id);
});

test('unlinking freezes the sound where it is and stops it following', () => {
  const edit = setSmart(pairedEdit(), false, ctx);
  const companion = companionOf(edit, edit.video[0].id).clip;
  const loose = unlinkAudioClip(edit, companion.id, ctx);

  assert.equal(findAudioClip(loose, companion.id).clip.link, null);
  assert.equal(isCompanion(findAudioClip(loose, companion.id).clip), false);

  // The picture can now be moved and cut without dragging the sound along.
  const moved = moveClipToTime(loose, edit.video[0].id, 9, ctx);
  assert.equal(round(buildTimeline(moved, ctx).audio[0].clips[0].start), 0);

  const split = splitClipAtTime(moved, edit.video[0].id, 11, ctx);
  assert.equal(split.audio.flatMap(track => track.clips).length, 2);
});

test('relinking re-establishes the pair', () => {
  const edit = pairedEdit();
  const companion = companionOf(edit, edit.video[0].id).clip;
  const loose = unlinkAudioClip(edit, companion.id, ctx);
  const relinked = linkAudioClip(loose, companion.id, edit.video[0].id, ctx);
  assert.ok(isCompanion(findAudioClip(relinked, companion.id).clip));
});

test('deleting the picture takes its linked sound with it, but not an unlinked one', () => {
  const edit = pairedEdit();
  const companion = companionOf(edit, edit.video[0].id).clip;

  const gone = removeVideoClip(edit, edit.video[0].id, ctx);
  assert.equal(findAudioClip(gone, companion.id), null);

  const loose = unlinkAudioClip(edit, companion.id, ctx);
  const kept = removeVideoClip(loose, edit.video[0].id, ctx);
  assert.ok(findAudioClip(kept, companion.id));
});

test('overlapping picture spills its sound onto a second track', () => {
  // A dissolve makes two picture clips overlap, so their sound cannot share one
  // track without one covering the other.
  const base = freshEdit();
  const dissolved = setTransition(base, base.video[1].id, { type: 'dissolve', duration: 1 }, ctx);
  const paired = autoLinkClipAudio(dissolved, ctx);
  const used = paired.audio.filter(track => track.clips.length > 0);
  assert.equal(used.length, 2);
  assert.ok(used.every(track => track.forPicture));
});

test('a longer take stretches the pair, not just the picture', () => {
  // The parity rule: an untrimmed clip adopts whatever take is selected now.
  const edit = pairedEdit();
  const wider = makeContext(reselectedProject(), durations);
  const after = normalize(edit, wider);
  const timeline = buildTimeline(after, wider);
  assert.equal(round(timeline.video[0].length), 6);
  assert.equal(round(timeline.audio[0].clips[0].length), 6);
});

// --- pinned clips -------------------------------------------------------------
//
// What a new assembly makes. A pinned clip names a take and keeps it: the cut
// does not change because a shot moved on, and the timeline says when it has.

test('a new assembly pins every clip to the take its shot shows now', () => {
  const clips = deriveVideoClips(project);
  assert.deepEqual(clips.map(clip => clip.source), [
    { kind: 'take', takeId: takeId('sh1', 'assets/a.mp4') },
    { kind: 'take', takeId: takeId('sh2', 'assets/b.mp4') },
    { kind: 'take', takeId: takeId('sh3', 'assets/c.png') }
  ]);
  const edit = normalize({ ...createEmptyEdit(), video: clips }, ctx);
  assert.deepEqual(lengths(edit), [5, 4, 3]);
  const resolved = resolveClipSource(edit.video[0], project);
  assert.deepEqual(
    [resolved.kind, resolved.path, resolved.name, resolved.shotId, resolved.takeId],
    ['video', 'assets/a.mp4', 'A', 'sh1', takeId('sh1', 'assets/a.mp4')]
  );
  assert.equal(resolveClipSource(edit.video[2], project).kind, 'image');
});

test('a pinned clip keeps its take after the shot’s selection changes; a follow clip does not', () => {
  const pinned = normalize({ ...createEmptyEdit(), video: deriveVideoClips(project) }, ctx);
  const following = freshEdit();
  const reselected = reselectedProject();
  const next = makeContext(reselected, durations);

  assert.equal(resolveClipSource(pinned.video[0], reselected).path, 'assets/a.mp4');
  assert.deepEqual(lengths(normalize(pinned, next), next), [5, 4, 3], 'the cut is unchanged');
  assert.equal(resolveClipSource(following.video[0], reselected).path, 'assets/d.mp4');
  assert.deepEqual(lengths(normalize(following, next), next), [6, 4, 3]);
});

test('the timeline says when a pinned clip is behind its shot, and never says so of a follow clip', () => {
  const pinned = normalize({ ...createEmptyEdit(), video: deriveVideoClips(project) }, ctx);
  assert.deepEqual(buildTimeline(pinned, ctx).video.map(entry => [entry.pinned, entry.behind]), [[true, false], [true, false], [true, false]]);

  const next = makeContext(reselectedProject(), durations);
  const timeline = buildTimeline(normalize(pinned, next), next);
  assert.deepEqual(timeline.video.map(entry => entry.behind), [true, false, false]);
  assert.equal(isBehind(pinned.video[0], next), true);
  assert.deepEqual(buildTimeline(freshEdit(), next).video.map(entry => [entry.pinned, entry.behind]), [[false, false], [false, false], [false, false]]);

  // A clip pinned to a still is behind once its shot has a video to show.
  const animated = projectFor([{ ...scenes[0], shots: [...scenes[0].shots.slice(0, 2), { ...scenes[0].shots[2], selectedVideo: 'assets/d.mp4' }] }], project);
  assert.equal(isBehind(pinned.video[2], makeContext(animated, durations)), true);
});

test('a pinned clip’s sound is detached as the same take’s audio and follows its trims', () => {
  const pinned = normalize({ ...createEmptyEdit(), video: deriveVideoClips(project) }, ctx);
  const paired = autoLinkClipAudio(pinned, ctx);
  const companion = companionOf(paired, paired.video[0].id).clip;
  assert.deepEqual(companion.source, { kind: 'take', takeId: takeId('sh1', 'assets/a.mp4'), stream: 'audio' });
  assert.equal(resolveClipSource(companion, project).kind, 'audio');
  const trimmed = setClipTrim(paired, paired.video[0].id, 'out', 2, ctx);
  assert.equal(round(buildTimeline(trimmed, ctx).audio[0].clips[0].length), 2);
});

test('a clip pinned to a take that no longer exists draws as missing', () => {
  const clip = createVideoClip({ kind: 'take', takeId: 't:gone' });
  const resolved = resolveClipSource(clip, project);
  assert.deepEqual([resolved.kind, resolved.path, resolved.name], ['missing', null, 'Deleted take']);
  assert.equal(isBehind(clip, ctx), false);
});
