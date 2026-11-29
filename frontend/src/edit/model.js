// The edit document — MovieMaker's EDL.
//
// A clip never stores a file path. Its source is one of three things, and it
// resolves to a file through the project's records every time it is drawn or
// rendered:
//
//   { kind: 'take',  takeId }           pinned: this take, whatever the shot
//                                        goes on to select. What new clips are.
//   { kind: 'shot',  shotId, stream? }  follows the shot's current selection.
//                                        What clips migrated from v1 stay as.
//   { kind: 'media', mediaId, stream }  a file from the bin or an import.
//
// A follow clip picks up a newly selected take by itself; a pinned clip holds
// its take until it is repinned. Both are deliberate, and which one a clip is
// can be changed at any time.
//
// An untrimmed clip stores `out: null`, meaning "however long the source runs".
// A six second replacement for a five second take simply makes the clip longer.
// Trimming writes concrete in/out seconds plus `boundTo` — the take or media
// those numbers were measured against — which is what lets us notice later
// that a trim no longer fits what is underneath it.
//
// Timeline arithmetic lives in ./timing.js. This module is only the shape of
// the document, how to build one from a shot list, and how to read a clip's
// source back out of the project.

export const EDIT_VERSION = 2;

/** What `migrateEdit` produces: the v1 shape, which the v2 migration then converts. */
export const LEGACY_EDIT_VERSION = 1;

/** Used when a clip's source has no measurable duration yet. */
export const FALLBACK_CLIP_SECONDS = 5;

export const DEFAULT_SETTINGS = {
  width: 1920,
  height: 1080,
  fps: 24,
  // Stays true until the user sets a resolution by hand, so the project keeps
  // adopting whatever most of the generated clips actually are.
  resolutionAuto: true
};

export const TRANSITION_TYPES = ['dissolve', 'dip'];

let idCounter = 0;

/** Unique enough for a document that only ever lives in one tab at a time. */
export function newId(prefix = 'ec') {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}`;
}

export function createEmptyEdit() {
  return {
    version: EDIT_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    // Ripple editing. On, trimming and moving reflow every later clip so the
    // sequence never has a hole in it; off, clips sit wherever they are put.
    smart: true,
    video: [],
    audio: [],
    // The media bin: a curated list of external files brought into the edit,
    // not a folder scan — assets/ holds hundreds of generated iterations that
    // would drown one. Durations flow through `durations` like everything else.
    bin: [],
    // Probe results, keyed by media id.
    durations: {}
  };
}

/**
 * One bin entry. It names a media record; the file's name, kind and path are
 * read from that record when the bin is drawn.
 */
export function createBinItem({ mediaId }) {
  return {
    id: newId('bin'),
    mediaId,
    addedAt: new Date().toISOString()
  };
}

/** A bin entry with its media resolved, for display: `{ ...item, path, name, type }`. */
export function resolveBinItem(item, project) {
  const media = project?.media?.[item?.mediaId] || null;
  return {
    ...item,
    path: media?.path || null,
    name: media?.name || basename(media?.path),
    type: ['video', 'audio', 'image'].includes(media?.kind) ? media.kind : 'video'
  };
}

export function createVideoClip(source, overrides = {}) {
  return {
    id: newId('vc'),
    source,
    start: 0,
    in: 0,
    // null means "run to the end of the source", which is how a clip inherits
    // the length of whatever it resolves to.
    out: null,
    boundTo: null,
    // The incoming transition, i.e. how this clip arrives from the one before
    // it. null is a straight cut.
    transition: null,
    audio: { gain: 1, fadeIn: 0, fadeOut: 0, detached: false },
    manual: false,
    ...overrides
  };
}

export function createAudioTrack(name, overrides = {}) {
  return {
    id: newId('at'),
    name,
    gain: 1,
    muted: false,
    solo: false,
    // Set on tracks that hold picture clips own soundtracks, so imported music
    // and voiceover never get one dropped into the middle of them, and muting
    // all the dialogue at once stays one click.
    forPicture: false,
    clips: [],
    ...overrides
  };
}

export function createAudioClip(source, overrides = {}) {
  return {
    id: newId('ac'),
    source,
    start: 0,
    in: 0,
    out: null,
    boundTo: null,
    gain: 1,
    fadeIn: 0,
    fadeOut: 0,
    // When set, this clip rides along with a video clip instead of sitting at
    // an absolute time. Unlinking clears it and freezes `start` where it was.
    link: null,
    // Set when this clip was pulled off a video clip, so it can be put back.
    detachedFrom: null,
    ...overrides
  };
}

/**
 * Lip-sync audio belongs to its shot, so it is placed automatically and linked
 * to that shot's picture — slipping the clip slips the sync with it. The sound
 * is pinned or following to match its picture: a pinned clip gets the audio
 * file the shot has now, a follow clip keeps following the shot.
 */
export function deriveAudioClipsForShots(project, videoClips) {
  const clips = [];
  for (const clip of videoClips || []) {
    const shot = findShot(scenesOf(project), clipShotId(clip, project));
    if (!shot?.lipSyncAudio) continue;
    const source = clip.source?.kind === 'take'
      ? { kind: 'media', mediaId: shot.lipSyncAudio, stream: 'audio' }
      : { kind: 'shot', shotId: shot.id, stream: 'audio' };
    clips.push(createAudioClip(source, { link: { clipId: clip.id, offset: 0 } }));
  }
  return clips;
}

// --- reading a clip's source back out of the project -------------------------

/** `project` may be the document, a timing context, or (for old callers) a bare scene list. */
function scenesOf(project) {
  if (Array.isArray(project)) return project;
  return project?.scenes || [];
}

export function findShot(scenes, shotId) {
  for (const scene of scenes || []) {
    for (const shot of scene.shots || []) {
      if (shot.id === shotId) return shot;
    }
  }
  return null;
}

export function findSceneForShot(scenes, shotId) {
  return (scenes || []).find(scene =>
    (scene.shots || []).some(shot => shot.id === shotId)
  ) || null;
}

/** The shot a clip belongs to: the one it follows, or the one that owns the take it is pinned to. */
export function clipShotId(clip, project) {
  const source = clip?.source;
  if (source?.kind === 'shot') return source.shotId ?? null;
  if (source?.kind === 'take') return project?.takes?.[source.takeId]?.owner?.shotId ?? null;
  return null;
}

const missing = (name, extra = {}) => ({
  kind: 'missing', path: null, name, shotId: null, mediaId: null, takeId: null, ...extra
});

/**
 * What a clip actually points at right now.
 *
 * `project` is anything carrying the document's `scenes`, `takes` and `media`
 * — the document itself, or a timing context. The answer names the file
 * (`path`) and the records behind it (`mediaId`, `takeId`, `shotId`), so a
 * trim can remember what it was measured against.
 *
 * A follow clip prefers its shot's selected video and falls back to its
 * selected image, so a partly generated edit still plays end to end as an
 * animatic and upgrades itself to real footage as takes land. A pinned clip
 * shows its take and nothing else.
 *
 * Returns `kind: 'missing'` rather than throwing — a shot can lose its select,
 * or be deleted out from under the edit, and the timeline still has to draw.
 */
export function resolveClipSource(clip, project) {
  const source = clip?.source;
  if (!source) return missing('Empty clip');
  const media = project?.media || {};
  const takes = project?.takes || {};
  const scenes = scenesOf(project);

  if (source.kind === 'media') {
    const record = media[source.mediaId];
    if (!record) return missing('Missing file');
    return {
      kind: source.stream === 'audio' ? 'audio' : source.stream === 'image' ? 'image' : 'video',
      path: record.path || null,
      name: record.name || basename(record.path),
      shotId: null,
      mediaId: record.id,
      takeId: null
    };
  }

  if (source.kind === 'take') {
    const take = takes[source.takeId];
    const record = take ? media[take.mediaId] : null;
    if (!take || !record) return missing('Deleted take');
    const shot = findShot(scenes, take.owner?.shotId);
    return {
      kind: source.stream === 'audio' ? 'audio' : take.kind === 'image' ? 'image' : 'video',
      path: record.path || null,
      name: shot?.name || take.annotations?.name || record.name || take.id,
      shotId: shot?.id ?? null,
      mediaId: record.id,
      takeId: take.id
    };
  }

  if (source.kind === 'shot') {
    const shot = findShot(scenes, source.shotId);
    if (!shot) return missing('Deleted shot', { shotId: source.shotId ?? null });
    const name = shot.name || shot.id;
    const videoTake = takes[shot.selection?.video] || null;
    const imageTake = takes[shot.selection?.image] || null;

    // An audio-stream clip reads the shot's own audio, else the selected
    // video's soundtrack, so a new take carries the detached audio along
    // with the picture.
    if (source.stream === 'audio') {
      const own = media[shot.lipSyncAudio] || null;
      const record = own || (videoTake ? media[videoTake.mediaId] : null);
      if (!record) return missing(name, { shotId: shot.id });
      return {
        kind: 'audio',
        path: record.path || null,
        name,
        shotId: shot.id,
        mediaId: record.id,
        takeId: own ? null : videoTake.id
      };
    }
    for (const take of [videoTake, imageTake]) {
      const record = take ? media[take.mediaId] : null;
      if (!record) continue;
      return {
        kind: take.kind === 'image' ? 'image' : 'video',
        path: record.path || null,
        name,
        shotId: shot.id,
        mediaId: record.id,
        takeId: take.id
      };
    }
    return missing(name, { shotId: shot.id });
  }

  return missing('Unknown source');
}

/** What a trim made now would be measured against: the take, else the media, else nothing. */
export function boundToOf(resolved) {
  if (resolved?.takeId) return { takeId: resolved.takeId };
  if (resolved?.mediaId) return { mediaId: resolved.mediaId };
  return null;
}

/**
 * Whether a trim no longer fits what is under it: it was measured against one
 * take or file and the clip now resolves to another. Compared by id, never by
 * path, so a file that was only moved or renamed is not a change.
 */
export function isTrimStale(clip, resolved) {
  const bound = clip?.boundTo;
  if (!bound || typeof bound !== 'object') return false;
  if (bound.takeId) return Boolean(resolved?.takeId) && resolved.takeId !== bound.takeId;
  if (bound.mediaId) return Boolean(resolved?.mediaId) && resolved.mediaId !== bound.mediaId;
  return false;
}

function basename(assetPath) {
  if (!assetPath) return 'Untitled';
  const parts = String(assetPath).split(/[\\/]/);
  return parts[parts.length - 1] || 'Untitled';
}

// --- building an edit from the shot list ------------------------------------

/** The take a shot shows right now: its selected video, else its selected still. */
export function selectedTakeIdOf(shot) {
  return shot?.selection?.video || shot?.selection?.image || null;
}

/** The source a newly made clip of this shot gets: pinned to what the shot shows now. */
export function newShotSource(shot) {
  const takeId = selectedTakeIdOf(shot);
  return takeId ? { kind: 'take', takeId } : { kind: 'shot', shotId: shot.id };
}

/**
 * A straight assembly of every shot that has something to show, in story order.
 * This is what a brand new edit starts as, and what "match story order" resets
 * the running order to. New clips are pinned to the take selected right now.
 */
export function deriveVideoClips(project) {
  const clips = [];
  for (const scene of scenesOf(project)) {
    for (const shot of scene.shots || []) {
      if (!selectedTakeIdOf(shot)) continue;
      clips.push(createVideoClip(newShotSource(shot)));
    }
  }
  return clips;
}

/**
 * Every file the edit currently depends on, for probing: `[{ mediaId, path }]`,
 * one entry per media.
 */
export function collectSources(edit, project) {
  const sources = new Map();
  const add = (mediaId, path) => {
    if (mediaId && path && !sources.has(mediaId)) sources.set(mediaId, { mediaId, path });
  };
  for (const clip of edit?.video || []) {
    const resolved = resolveClipSource(clip, project);
    add(resolved.mediaId, resolved.path);
  }
  for (const track of edit?.audio || []) {
    for (const clip of track.clips || []) {
      const resolved = resolveClipSource(clip, project);
      add(resolved.mediaId, resolved.path);
    }
  }
  // Bin items measure through the same probe cache, so the panel can show a
  // duration before the file ever lands on a track.
  for (const item of edit?.bin || []) {
    add(item?.mediaId, project?.media?.[item?.mediaId]?.path);
  }
  return [...sources.values()];
}

/** The paths of `collectSources`, for callers that only want the files. */
export function collectSourcePaths(edit, project) {
  return collectSources(edit, project).map(source => source.path);
}

// --- project settings -------------------------------------------------------

/**
 * The resolution most of the footage is already in.
 *
 * Ties break towards the larger frame, so a project split evenly between 720p
 * and 1080p masters at 1080p rather than throwing away detail. Stills are
 * ignored: an image's dimensions say nothing about what the edit should be.
 */
export function pickDefaultSettings(mediaIds, durations, current = DEFAULT_SETTINGS) {
  const tally = new Map();
  let fpsTally = new Map();

  for (const mediaId of mediaIds || []) {
    const probe = durations?.[mediaId];
    if (!probe || !probe.width || !probe.height) continue;
    if (probe.isImage) continue;

    const key = `${probe.width}x${probe.height}`;
    tally.set(key, (tally.get(key) || 0) + 1);
    if (probe.fps) fpsTally.set(probe.fps, (fpsTally.get(probe.fps) || 0) + 1);
  }

  if (tally.size === 0) return { ...current };

  let best = null;
  for (const [key, count] of tally) {
    const [width, height] = key.split('x').map(Number);
    if (!best
      || count > best.count
      || (count === best.count && width * height > best.width * best.height)) {
      best = { width, height, count };
    }
  }

  let bestFps = current.fps;
  let bestFpsCount = 0;
  for (const [fps, count] of fpsTally) {
    if (count > bestFpsCount) {
      bestFps = fps;
      bestFpsCount = count;
    }
  }

  return {
    ...current,
    width: best.width,
    height: best.height,
    fps: Math.round(bestFps) || current.fps
  };
}

// --- persistence ------------------------------------------------------------

function normalizeSettings(raw) {
  const settings = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  settings.width = positiveInt(settings.width, DEFAULT_SETTINGS.width);
  settings.height = positiveInt(settings.height, DEFAULT_SETTINGS.height);
  settings.fps = positiveInt(settings.fps, DEFAULT_SETTINGS.fps);
  settings.resolutionAuto = settings.resolutionAuto !== false;
  return settings;
}

/**
 * Coerce a v1 edit (or nothing at all) into the v1 shape the v2 migration
 * converts: path-keyed durations, `asset` clip sources, bin items that carry
 * their own path.
 *
 * Projects saved before the editor existed simply have no `edit` key, and older
 * ones may be missing fields added since. Everything is defaulted rather than
 * rejected — losing an edit because one field was absent would be a bad trade.
 */
export function migrateEdit(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...createEmptyEdit(), version: LEGACY_EDIT_VERSION };
  }

  return {
    version: LEGACY_EDIT_VERSION,
    settings: normalizeSettings(raw.settings),
    smart: raw.smart !== false,
    video: (Array.isArray(raw.video) ? raw.video : []).map(normalizeVideoClip),
    audio: (Array.isArray(raw.audio) ? raw.audio : []).map(normalizeAudioTrack),
    bin: (Array.isArray(raw.bin) ? raw.bin : []).map(normalizeLegacyBinItem).filter(Boolean),
    durations: (raw.durations && typeof raw.durations === 'object') ? raw.durations : {}
  };
}

function normalizeLegacyBinItem(raw) {
  if (!raw || typeof raw !== 'object' || !raw.path) return null; // pathless items are junk
  return {
    id: raw.id || newId('bin'),
    path: raw.path,
    name: raw.name || basename(raw.path),
    type: ['video', 'audio', 'image'].includes(raw.type) ? raw.type : 'video',
    addedAt: raw.addedAt || new Date().toISOString()
  };
}

/**
 * Coerce the `edit` of a v2 document into a usable one. Every field is
 * defaulted rather than rejected, for the same reason as above. This is what
 * the app runs on every load, after the v2 migration has had its turn.
 */
export function normalizeEdit(raw) {
  if (!raw || typeof raw !== 'object') return createEmptyEdit();

  return {
    version: EDIT_VERSION,
    settings: normalizeSettings(raw.settings),
    smart: raw.smart !== false,
    video: (Array.isArray(raw.video) ? raw.video : []).map(normalizeVideoClip),
    audio: (Array.isArray(raw.audio) ? raw.audio : []).map(normalizeAudioTrack),
    bin: (Array.isArray(raw.bin) ? raw.bin : [])
      .filter(item => item && typeof item === 'object' && item.mediaId)
      .map(item => ({
        id: item.id || newId('bin'),
        mediaId: item.mediaId,
        addedAt: item.addedAt || new Date().toISOString()
      })),
    durations: (raw.durations && typeof raw.durations === 'object') ? raw.durations : {}
  };
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

function finiteOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeVideoClip(raw) {
  const clip = createVideoClip(raw?.source || { kind: 'shot', shotId: null });
  return {
    ...clip,
    ...raw,
    id: raw?.id || clip.id,
    start: Math.max(0, finiteOr(raw?.start, 0)),
    in: Math.max(0, finiteOr(raw?.in, 0)),
    out: raw?.out === null || raw?.out === undefined ? null : Math.max(0, finiteOr(raw.out, 0)),
    // Per-clip hold for stills; null = shot duration / project default.
    stillSeconds: Number(raw?.stillSeconds) > 0 ? Number(raw.stillSeconds) : null,
    transition: normalizeTransition(raw?.transition),
    audio: {
      gain: finiteOr(raw?.audio?.gain, 1),
      fadeIn: Math.max(0, finiteOr(raw?.audio?.fadeIn, 0)),
      fadeOut: Math.max(0, finiteOr(raw?.audio?.fadeOut, 0)),
      detached: Boolean(raw?.audio?.detached)
    },
    manual: Boolean(raw?.manual)
  };
}

function normalizeTransition(raw) {
  if (!raw || !TRANSITION_TYPES.includes(raw.type)) return null;
  const duration = Math.max(0, finiteOr(raw.duration, 0));
  if (duration <= 0) return null;
  return { type: raw.type, duration };
}

function normalizeAudioTrack(raw) {
  const track = createAudioTrack(raw?.name || 'Audio');
  return {
    ...track,
    ...raw,
    id: raw?.id || track.id,
    gain: finiteOr(raw?.gain, 1),
    muted: Boolean(raw?.muted),
    solo: Boolean(raw?.solo),
    forPicture: Boolean(raw?.forPicture),
    clips: (Array.isArray(raw?.clips) ? raw.clips : []).map(normalizeAudioClip)
  };
}

function normalizeAudioClip(raw) {
  const clip = createAudioClip(raw?.source || { kind: 'media', mediaId: null, stream: 'audio' });
  return {
    ...clip,
    ...raw,
    id: raw?.id || clip.id,
    start: Math.max(0, finiteOr(raw?.start, 0)),
    in: Math.max(0, finiteOr(raw?.in, 0)),
    out: raw?.out === null || raw?.out === undefined ? null : Math.max(0, finiteOr(raw.out, 0)),
    gain: finiteOr(raw?.gain, 1),
    fadeIn: Math.max(0, finiteOr(raw?.fadeIn, 0)),
    fadeOut: Math.max(0, finiteOr(raw?.fadeOut, 0)),
    link: raw?.link && raw.link.clipId
      ? { clipId: raw.link.clipId, offset: finiteOr(raw.link.offset, 0) }
      : null,
    detachedFrom: raw?.detachedFrom || null
  };
}
