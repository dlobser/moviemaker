import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addLook,
  addLookImage,
  addMedia,
  adoptMediaAsSelection,
  annotateTake,
  archiveMedia,
  bindMedia,
  bumpRevision,
  clearFinishedJobs,
  createContext,
  createShot,
  deleteAsset,
  deleteLook,
  deleteScene,
  deleteShot,
  deleteTake,
  ensureMedia,
  failOpenJobs,
  followClips,
  linkReferenceToAsset,
  newId,
  pinClips,
  pruneJobs,
  recordRun,
  recordTake,
  relinkMedia,
  removeLookImage,
  repinClips,
  reorderBinding,
  selectPath,
  selectTake,
  setBindingEnabled,
  setDefaultLook,
  setEnabled,
  setImageView,
  setPrimary,
  setReference,
  setShotAssetLook,
  setShotField,
  startJob,
  unbindMedia,
  updateAsset,
  updateJob,
  updateLook,
  updateMedia,
  updateReference,
  upsertAsset
} from './commands.js';
import {
  bindingsFor, boardMedia, findAsset, findShot, groupsForShot, lookFor, mediaByPath, selectedPath, takesForShot
} from './selectors.js';
import { migrateProjectV2 } from '../schema/migrateV2.js';
import { validateProject } from '../schema/validate.js';
import { isMintedId, seededRandom } from '../schema/ids.js';
import { FIXED_NOW, PATHS, studioProject } from '../schema/fixtures/v1-studio.js';

const LATER = FIXED_NOW + 60_000;
const ctx = (at = LATER) => createContext({ now: () => at, random: seededRandom(11) });
const iso = (at) => new Date(at).toISOString();

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** The migrated studio fixture, frozen so a command that mutates its input throws. */
const base = () => deepFreeze(migrateProjectV2(studioProject(), { now: () => FIXED_NOW, random: seededRandom(7) }).state);
const sound = (state, label = 'document') => assert.deepEqual(validateProject(state), [], `${label} is a sound v2 document`);
const idOf = (state, path) => mediaByPath(state, path).id;
const ralphLook = (state) => lookFor(state, 'asset_ralph');

const RECIPE_1 = {
  rawPrompt: '<Ralph> walks down the <Alley>',
  model: 'fal-ai/flux/dev',
  resolution: '16:9',
  duration: '5',
  primaryImagePaths: [PATHS.ralph1],
  attachTaggedImages: true,
  excludedImagePaths: [],
  usePrePrompt: true,
  usePostPrompt: true,
  promptOverride: null
};

// --- context and ids ------------------------------------------------------------------

test('newId mints an id no record in the document carries', () => {
  const state = base();
  const id = newId(state, 'take', ctx());
  assert.ok(isMintedId(id, 'take'));
  assert.equal(state.takes[id], undefined);
});

test('createShot makes a v2 shot with nothing selected', () => {
  const shot = createShot({ name: 'Shot 9' }, ctx());
  assert.ok(isMintedId(shot.id, 'shot'));
  assert.deepEqual(shot.selection, { image: null, video: null });
  assert.deepEqual([shot.selectionLog, shot.audioRefs, shot.videoRefs, shot.refExclusions], [[], [], [], []]);
  assert.equal(shot.name, 'Shot 9');
  assert.ok(!('selectedImage' in shot) && !('imagePrompts' in shot));
});

// --- media ----------------------------------------------------------------------------

test('addMedia files a new path once and leaves a known one alone', () => {
  const state = base();
  const added = addMedia(state, { path: 'assets\\uploads\\New Still.PNG', name: 'New still' }, ctx());
  const record = mediaByPath(added, 'assets/uploads/new still.png');
  assert.equal(record.path, 'assets/uploads/New Still.PNG');
  assert.equal(record.kind, 'image');
  assert.equal(record.name, 'New still');
  assert.equal(record.createdAt, iso(LATER));
  assert.deepEqual(record.origin, { type: 'unknown', takeId: null, sourceMediaId: null, atSec: null, note: null });
  assert.equal(Object.keys(added.media).length, Object.keys(state.media).length + 1);
  sound(added);

  assert.equal(addMedia(added, { path: 'ASSETS/uploads/new still.png', name: 'Other name' }, ctx()), added, 'same file, other spelling');
  assert.equal(addMedia(state, { path: '' }, ctx()), state);
});

test('addMedia fills an unknown origin but never rewrites a known one', () => {
  const state = base();
  const moodboard = mediaByPath(state, PATHS.moodboard);
  assert.equal(moodboard.origin.type, 'unknown');
  const filled = addMedia(state, { path: PATHS.moodboard, origin: { type: 'imported' } }, ctx());
  assert.equal(mediaByPath(filled, PATHS.moodboard).origin.type, 'imported');

  const generated = mediaByPath(state, PATHS.shot1Image1);
  assert.equal(addMedia(state, { path: PATHS.shot1Image1, origin: { type: 'imported' } }, ctx()), state);
  assert.equal(generated.origin.takeId, 'out_img_1001');
});

test('an external URL is filed as external media of the kind it was used as', () => {
  const { state, mediaId } = ensureMedia(base(), { path: 'https://cdn.example.com/clip?id=9', kind: 'video' }, ctx());
  assert.equal(state.media[mediaId].external, true);
  assert.equal(state.media[mediaId].kind, 'video');
  sound(state);
});

test('updateMedia edits facts and refuses to move a path or change an origin', () => {
  const state = base();
  const id = idOf(state, PATHS.crop2);
  const edited = updateMedia(state, id, { name: 'Crop two', rating: 4, favorite: true, path: 'assets/elsewhere.png', origin: { type: 'render' } });
  assert.equal(edited.media[id].name, 'Crop two');
  assert.equal(edited.media[id].rating, 4);
  assert.equal(edited.media[id].path, PATHS.crop2);
  assert.equal(edited.media[id].origin.type, state.media[id].origin.type);
  assert.equal(updateMedia(state, id, { name: state.media[id].name }), state, 'no change, same document');
});

test('archiving a file hides it and clears the selections that show it, keeping its takes', () => {
  const state = base();
  const id = idOf(state, PATHS.shot1Image2);
  const archived = archiveMedia(state, id);
  assert.equal(archived.media[id].archived, true);
  assert.equal(selectedPath(archived, 'sh_1', 'image'), null);
  assert.equal(selectedPath(archived, 'sh_1', 'video'), PATHS.shot1Video2, 'other selections untouched');
  assert.ok(archived.takes.out_img_1002, 'the take that made it is still in the shot');
  sound(archived);
  assert.equal(archiveMedia(archived, id, false).media[id].archived, false);
});

test('relinkMedia moves a path in one place and skips a move onto a taken path', () => {
  const state = base();
  const id = idOf(state, PATHS.alley);
  const moved = relinkMedia(state, {
    [PATHS.alleyBackslash]: 'assets/library/locations/alley/alley_1.png',
    [PATHS.crop1]: PATHS.crop2
  });
  assert.equal(moved.media[id].path, 'assets/library/locations/alley/alley_1.png');
  assert.equal(mediaByPath(moved, PATHS.crop1).path, PATHS.crop1, 'a collision is not a move');
  assert.equal(lookFor(moved, 'asset_alley').images[0].mediaId, id, 'everything that named the media still does');
  sound(moved);
});

// --- takes ------------------------------------------------------------------------------

test('recordTake files the output, the recipe and the inputs, and selects the take', () => {
  const state = base();
  const c = ctx();
  const next = recordTake(state, {
    id: 'take_new',
    shotId: 'sh_2',
    kind: 'image',
    path: 'assets/shots/01-cold-open/02-shot-2/images/shot-2_v02.png',
    name: 'Iteration 0002',
    prompt: 'cinematic. the car, close. film grain',
    recipe: {
      rawPrompt: 'the <Car>, close', model: 'fal-ai/flux/dev', resolution: '16:9', duration: '5',
      primaryImagePaths: [PATHS.rainStyle], attachTaggedImages: true, excludedImagePaths: [PATHS.crop2],
      usePrePrompt: true, usePostPrompt: true, promptOverride: null, providerFamily: 'fal'
    },
    inputImagePaths: [PATHS.rainStyle, 'assets/uploads/brand_new_input.png'],
    assetRevisions: { asset_car: { lookId: lookFor(state, 'asset_car').id, revision: 1, updatedAt: null, primaryPath: null } },
    provider: { requestId: 'req_9', seed: 42 },
    jobId: 'job_2'
  }, c);

  const take = next.takes.take_new;
  const output = mediaByPath(next, 'assets/shots/01-cold-open/02-shot-2/images/shot-2_v02.png');
  assert.equal(take.mediaId, output.id);
  assert.deepEqual(output.origin, { type: 'generated', takeId: 'take_new', sourceMediaId: null, atSec: null, note: null });
  assert.equal(output.name, 'Iteration 0002');
  assert.equal(take.purpose, 'shot-image');
  assert.deepEqual(take.owner, { shotId: 'sh_2' });
  assert.equal(take.createdAt, iso(LATER));
  assert.deepEqual(take.recipe.primaryInputs, [idOf(next, PATHS.rainStyle)]);
  assert.deepEqual(take.recipe.excludedInputs, [idOf(next, PATHS.crop2)]);
  assert.equal(take.recipe.prompt, 'cinematic. the car, close. film grain');
  assert.equal(take.recipe.providerFamily, 'fal');
  assert.deepEqual(take.inputs.map(i => [i.role, i.slot, i.mediaId, i.url, i.via]), [
    ['image', 1, idOf(next, PATHS.rainStyle), null, null],
    ['image', 2, idOf(next, 'assets/uploads/brand_new_input.png'), null, null]
  ]);
  assert.equal(take.inputsComplete, true);
  assert.equal(take.assetRevisionsConfidence, 'exact');
  assert.deepEqual(take.provider, { requestId: 'req_9', seed: 42, modelVersion: null, endpoint: null });
  assert.equal(take.legacy, null);
  assert.deepEqual(take.annotations, { name: 'Iteration 0002', rating: null, rejected: false, favorite: false, notes: '' });

  const shot = findShot(next, 'sh_2');
  assert.equal(shot.selection.image, 'take_new');
  assert.deepEqual(shot.selectionLog[0], { kind: 'image', takeId: 'take_new', at: iso(LATER) });
  assert.equal(next.jobs.job_2.resultTakeId, 'take_new');
  sound(next);
});

test('a rerun of a recipe joins its group; a changed recipe starts a new one at the end', () => {
  const state = base();
  const rerun = recordTake(state, {
    id: 'take_rerun', shotId: 'sh_1', kind: 'image', path: 'assets/rerun.png', name: 'Iteration 1004',
    prompt: 'x', recipe: RECIPE_1, inputImagePaths: [PATHS.ralph1, PATHS.alley]
  }, ctx());
  let groups = groupsForShot(rerun, 'sh_1', 'image');
  assert.deepEqual(groups.map(g => g.id), ['prompt_img_1', 'prompt_img_2']);
  assert.deepEqual(groups[0].outputs.map(o => o.takeId), ['out_img_1001', 'out_img_1002', 'take_rerun']);
  assert.equal(rerun.takes.take_rerun.groupKey, state.takes.out_img_1001.groupKey);

  const changed = recordTake(rerun, {
    id: 'take_other', shotId: 'sh_1', kind: 'image', path: 'assets/other.png',
    prompt: 'y', recipe: { ...RECIPE_1, resolution: '1:1' }
  }, ctx(LATER + 1000));
  groups = groupsForShot(changed, 'sh_1', 'image');
  assert.deepEqual(groups.map(g => g.outputs.length), [3, 1, 1]);
  assert.equal(groups[2].resolution, '1:1');
  sound(changed);
});

test('a rerun finds a migrated group whose v1 paths were spelled with backslashes', () => {
  const project = studioProject();
  project.scenes[0].shots[0].imagePrompts[0].primaryImagePaths = ['assets\\library\\characters\\ralph\\ralph_01.png'];
  const state = migrateProjectV2(project, { now: () => FIXED_NOW, random: seededRandom(7) }).state;
  const next = recordTake(state, { id: 'take_again', shotId: 'sh_1', kind: 'image', path: 'assets/again.png', prompt: 'x', recipe: RECIPE_1 }, ctx());
  assert.deepEqual(groupsForShot(next, 'sh_1', 'image')[0].outputs.map(o => o.takeId), ['out_img_1001', 'out_img_1002', 'take_again']);
});

test('a video take records every input it was sent, and a lip-sync take its parent', () => {
  const state = base();
  const next = recordTake(state, {
    id: 'take_vid', shotId: 'sh_1', kind: 'video', path: 'assets/vid_new.mp4', prompt: 'he turns',
    recipe: { rawPrompt: 'he turns', model: 'fal-ai/kling-video', resolution: '1280x720', duration: '5', primaryImagePaths: [PATHS.shot1Image2] },
    inputImagePaths: [PATHS.shot1Image2], audioInputs: [PATHS.vocalUrl], videoInputs: [PATHS.moveClip]
  }, ctx());
  assert.deepEqual(next.takes.take_vid.inputs.map(i => [i.role, i.slot, i.url]), [
    ['image', 1, null], ['audio', 1, PATHS.vocalUrl], ['video', 1, null]
  ]);
  assert.equal(next.takes.take_vid.purpose, 'shot-video');

  const synced = recordTake(next, {
    id: 'take_sync', shotId: 'sh_1', kind: 'video', purpose: 'lipsync', path: 'assets/sync_new.mp4',
    prompt: 'Lipsync synced with: voice.wav', parentTakeId: 'take_vid', inputsComplete: true
  }, ctx(LATER + 1000));
  assert.deepEqual(synced.takes.take_sync.recipe, { prompt: 'Lipsync synced with: voice.wav' });
  assert.equal(synced.takes.take_sync.parentTakeId, 'take_vid');
  assert.equal(synced.takes.take_sync.groupKey, state.takes.out_vid_2002.groupKey, 'same audio, same group');
  assert.equal(findShot(synced, 'sh_1').selection.video, 'take_sync');
  sound(synced);
});

test('a take’s recipe, inputs and provider survive selecting, renaming, rating and rejecting it', () => {
  const state = base();
  const before = structuredClone(state.takes.out_img_1001);
  let next = selectTake(state, 'sh_1', 'image', 'out_img_1001', ctx());
  next = annotateTake(next, 'out_img_1001', { name: 'Keeper', rating: 5, rejected: true, favorite: true, notes: 'the one', recipe: { rawPrompt: 'hacked' } });
  const after = next.takes.out_img_1001;
  for (const key of ['recipe', 'inputs', 'inputsComplete', 'assetRevisions', 'assetRevisionsConfidence', 'provider', 'groupKey', 'mediaId', 'createdAt']) {
    assert.deepEqual(after[key], before[key], key);
  }
  assert.deepEqual(after.annotations, { name: 'Keeper', rating: 5, rejected: true, favorite: true, notes: 'the one' });
  assert.equal(groupsForShot(next, 'sh_1', 'image')[0].outputs[0].name, 'Keeper');
  assert.equal(annotateTake(next, 'out_img_1001', { rating: 5 }), next, 'no change, same document');
});

test('selectTake accepts only a take the shot owns, of that kind, and logs each change', () => {
  const state = base();
  assert.equal(selectTake(state, 'sh_1', 'image', 'out_vid_2001', ctx()), state, 'a video take is not an image selection');
  assert.equal(selectTake(state, 'sh_2', 'image', 'out_img_1001', ctx()), state, 'another shot’s take');
  assert.equal(selectTake(state, 'sh_1', 'image', 'out_img_1002', ctx()), state, 'already selected');
  assert.equal(selectTake(state, 'sh_1', 'image', 'take_nope', ctx()), state);

  const older = selectTake(state, 'sh_1', 'image', 'out_img_1001', ctx());
  const shot = findShot(older, 'sh_1');
  assert.equal(shot.selection.image, 'out_img_1001');
  assert.equal(shot.selection.video, 'out_vid_2002');
  assert.deepEqual(shot.selectionLog.map(e => e.takeId), ['out_img_1001', 'out_img_1002', 'out_vid_2002']);
  assert.ok(older.takes.out_img_1002 && mediaByPath(older, PATHS.shot1Image2), 'the previous take and its media are still there');

  const cleared = selectTake(older, 'sh_1', 'image', null, ctx());
  assert.equal(findShot(cleared, 'sh_1').selection.image, null);
  assert.equal(findShot(cleared, 'sh_1').selectionLog.length, 3, 'clearing is not logged');
  sound(cleared);
});

test('the selection log keeps the twenty newest entries', () => {
  let state = base();
  for (let step = 0; step < 30; step += 1) {
    state = selectTake(state, 'sh_1', 'image', step % 2 ? 'out_img_1002' : 'out_img_1001', ctx(LATER + step));
  }
  const log = findShot(state, 'sh_1').selectionLog;
  assert.equal(log.length, 20);
  assert.equal(log[0].at, iso(LATER + 29));
});

test('selecting a path picks the shot’s newest take over that file, or adopts a foreign one', () => {
  const state = base();
  const owned = selectPath(state, 'sh_1', 'image', PATHS.shot1Image3, ctx());
  assert.equal(findShot(owned, 'sh_1').selection.image, 'out_img_1003');
  assert.equal(Object.keys(owned.takes).length, Object.keys(state.takes).length, 'no take was made');

  const foreign = selectPath(state, 'sh_2', 'image', 'assets\\dream_frame_1.png', ctx());
  const takeId = findShot(foreign, 'sh_2').selection.image;
  const take = foreign.takes[takeId];
  assert.equal(take.purpose, 'imported');
  assert.equal(take.recipe, null);
  assert.equal(take.groupKey, '');
  assert.deepEqual(take.owner, { shotId: 'sh_2' });
  assert.equal(selectedPath(foreign, 'sh_2', 'image'), PATHS.dreamFrame);
  assert.deepEqual(groupsForShot(foreign, 'sh_2', 'image').map(g => g.id), ['prompt_img_4'], 'an adopted take is not a prompt group');

  const again = selectPath(selectTake(foreign, 'sh_2', 'image', 'out_img_1001_2', ctx()), 'sh_2', 'image', PATHS.dreamFrame, ctx());
  assert.equal(findShot(again, 'sh_2').selection.image, takeId, 'the adopted take is reused');

  const unseen = selectPath(state, 'sh_2', 'video', 'assets/uploads/unseen.mp4', ctx());
  assert.equal(selectedPath(unseen, 'sh_2', 'video'), 'assets/uploads/unseen.mp4');
  assert.equal(selectedPath(selectPath(state, 'sh_1', 'video', null, ctx()), 'sh_1', 'video'), null);
  sound(unseen);
  sound(again);
});

test('adopting media of the wrong kind is refused', () => {
  const state = base();
  assert.equal(adoptMediaAsSelection(state, 'sh_2', 'video', idOf(state, PATHS.crop1), ctx()), state);
});

test('deleting a take leaves its file, and a shot that showed it keeps showing it', () => {
  let state = base();
  state = { ...state, edit: { ...state.edit, video: [{ ...state.edit.video[0], source: { kind: 'take', takeId: 'out_img_1002' }, boundTo: { takeId: 'out_img_1002' } }, state.edit.video[1]] } };
  state = recordTake(state, { id: 'take_child', shotId: 'sh_1', kind: 'video', path: 'assets/child.mp4', prompt: 'c', recipe: { rawPrompt: 'c' }, parentTakeId: 'out_vid_2001', select: false }, ctx());
  const next = deleteTake(state, 'out_img_1002', ctx());

  assert.equal(next.takes.out_img_1002, undefined);
  const media = mediaByPath(next, PATHS.shot1Image2);
  assert.deepEqual([media.origin.type, media.origin.takeId, media.origin.note], ['generated', null, 'take deleted']);
  assert.equal(selectedPath(next, 'sh_1', 'image'), PATHS.shot1Image2, 'v1 never blanked a shot on deleting an iteration');
  assert.equal(next.takes[findShot(next, 'sh_1').selection.image].purpose, 'imported');
  assert.ok(!findShot(next, 'sh_1').selectionLog.some(e => e.takeId === 'out_img_1002'));
  assert.deepEqual(groupsForShot(next, 'sh_1', 'image')[0].outputs.map(o => o.takeId), ['out_img_1001']);
  assert.equal(next.jobs.job_2.resultTakeId, null);
  assert.deepEqual(next.edit.video[0].source, { kind: 'media', mediaId: media.id, stream: 'image' });
  assert.deepEqual(next.edit.video[0].boundTo, { mediaId: media.id });
  sound(next);

  const orphaned = deleteTake(next, 'out_vid_2001', ctx());
  assert.equal(orphaned.takes.take_child.parentTakeId, null);
  sound(orphaned);
});

// --- shots --------------------------------------------------------------------------------

test('setShotField routes the path-valued fields to the commands that own them', () => {
  const state = base();
  const c = ctx();
  let next = setShotField(state, 'sh_2', 'selectedImage', PATHS.crop2, c);
  assert.equal(selectedPath(next, 'sh_2', 'image'), PATHS.crop2);
  next = setShotField(next, 'sh_2', 'lipSyncAudio', 'assets/uploads/line.wav', c);
  assert.equal(next.media[findShot(next, 'sh_2').lipSyncAudio].path, 'assets/uploads/line.wav');
  assert.equal(next.media[findShot(next, 'sh_2').lipSyncAudio].origin.type, 'imported');
  next = setShotField(next, 'sh_2', 'audioRefs', [PATHS.vocalUrl, 'assets/uploads/hum.mp3', PATHS.vocalUrl], c);
  assert.deepEqual(findShot(next, 'sh_2').audioRefs.map(id => next.media[id].path), [PATHS.vocalUrl, 'assets/uploads/hum.mp3']);
  next = setShotField(next, 'sh_2', 'name', 'The arrival', c);
  assert.equal(findShot(next, 'sh_2').name, 'The arrival');
  next = setShotField(next, 'sh_2', 'imagePrompts', [], c);
  next = setShotField(next, 'sh_2', 'lipSyncAudio', null, c);
  assert.equal(findShot(next, 'sh_2').lipSyncAudio, null);
  const shot = findShot(next, 'sh_2');
  for (const key of ['selectedImage', 'selectedVideo', 'imagePrompts', 'videoPrompts']) assert.ok(!(key in shot), key);
  sound(next);
});

test('deleting a shot removes its takes and its references, and leaves the files and the edit', () => {
  const state = base();
  const next = deleteShot(state, 'sh_1');
  assert.equal(findShot(next, 'sh_1'), null);
  assert.deepEqual(takesForShot(next, 'sh_1'), []);
  assert.ok(mediaByPath(next, PATHS.shot1Image1), 'the file is still in the library');
  assert.equal(mediaByPath(next, PATHS.shot1Image1).origin.takeId, null);
  assert.deepEqual(bindingsFor(next, 'shot', 'sh_1'), []);
  assert.equal(next.bindings.length, state.bindings.length - 1);
  assert.deepEqual(next.edit.video[0].source, { kind: 'shot', shotId: 'sh_1' }, 'an orphan clip is the reconcile panel’s to prune');
  sound(next);
});

test('deleting a scene removes every shot in it and the references bound to it', () => {
  const state = base();
  const next = deleteScene(state, 'sc_1');
  assert.deepEqual(next.scenes.map(s => s.id), ['sc_2']);
  assert.deepEqual(Object.values(next.takes).map(t => t.owner.shotId), ['sh_3']);
  assert.deepEqual(next.bindings.map(b => b.scope).sort(), ['asset-look', 'project']);
  sound(next);
});

// --- assets, looks and revisions -------------------------------------------------------------

const ralphDraft = (state, over = {}) => {
  const asset = findAsset(state, 'asset_ralph');
  const look = ralphLook(state);
  return {
    id: asset.id, lookId: look.id, tag: asset.tag, type: asset.type, name: asset.name,
    description: asset.description, shotDescription: look.shotDescription, imagePrompt: look.prompt,
    images: look.images.map(i => state.media[i.mediaId].path),
    primaryImage: state.media[look.images.find(i => i.primary).mediaId].path,
    inputImages: look.images.filter(i => i.enabled).map(i => state.media[i.mediaId].path),
    imageModel: asset.imageModel, imageResolution: asset.imageResolution, promptWrap: asset.promptWrap,
    ...over
  };
};

test('saving an unchanged draft changes no revision and no stamp', () => {
  const state = base();
  const next = upsertAsset(state, ralphDraft(state), ctx());
  assert.equal(ralphLook(next).revision, 1);
  assert.equal(findAsset(next, 'asset_ralph').updatedAt, '2026-10-20T10:00:00.000Z');
  assert.deepEqual(ralphLook(next).images, ralphLook(state).images);
  sound(next);
});

test('a look’s revision increments on shot-visible edits and not on a rename or prompt edit', () => {
  const state = base();
  const c = ctx();
  const step = (from, over) => upsertAsset(from, ralphDraft(from, over), c);

  const cosmetic = step(state, { imagePrompt: 'a better character sheet', lookName: 'Clean', imageModel: 'fal-ai/flux/schnell', promptWrap: 'none' });
  assert.equal(ralphLook(cosmetic).revision, 1, 'prompt, look name and generation preferences are not shot-visible');
  assert.equal(ralphLook(cosmetic).name, 'Clean');
  assert.equal(ralphLook(cosmetic).prompt, 'a better character sheet');
  assert.equal(findAsset(cosmetic, 'asset_ralph').updatedAt, '2026-10-20T10:00:00.000Z');

  const longText = step(cosmetic, { description: 'A rewritten long description.' });
  assert.equal(ralphLook(longText).revision, 1, 'the long description is hidden behind the short one');

  const described = step(longText, { shotDescription: 'rusty robot, one arm missing' });
  assert.equal(ralphLook(described).revision, 2);
  assert.deepEqual(ralphLook(described).history[0], { revision: 2, at: iso(LATER), fields: ['shotDescription'] });
  assert.equal(findAsset(described, 'asset_ralph').updatedAt, iso(LATER));

  const primary = step(described, { primaryImage: PATHS.ralph2 });
  assert.deepEqual([ralphLook(primary).revision, ralphLook(primary).history[0].fields], [3, ['primary']]);

  const ticked = step(primary, { inputImages: [PATHS.ralph1, PATHS.ralph2] });
  assert.deepEqual([ralphLook(ticked).revision, ralphLook(ticked).history[0].fields], [4, ['enabled']]);

  const grown = step(ticked, { images: [PATHS.ralph1, PATHS.ralph2, PATHS.ralphTurnaround] });
  assert.deepEqual([ralphLook(grown).revision, ralphLook(grown).history[0].fields], [5, ['images']]);

  const renamed = step(grown, { tag: 'Ralphie', name: 'Ralphie' });
  assert.deepEqual([ralphLook(renamed).revision, ralphLook(renamed).history[0].fields], [6, ['tag', 'name']]);
  sound(renamed);
});

test('with no short description, an edit to the long one is what shots see', () => {
  const state = base();
  const alley = findAsset(state, 'asset_alley');
  const look = lookFor(state, 'asset_alley');
  const next = upsertAsset(state, {
    id: alley.id, lookId: look.id, tag: alley.tag, type: alley.type, name: alley.name,
    description: 'a flooded alley', shotDescription: '', imagePrompt: look.prompt,
    images: [PATHS.alley], primaryImage: PATHS.alley, inputImages: [PATHS.alley]
  }, ctx());
  assert.deepEqual([lookFor(next, 'asset_alley').revision, lookFor(next, 'asset_alley').history[0].fields], [2, ['description']]);
});

test('a new asset gets one Default look at revision 1 with its first image as primary', () => {
  const state = base();
  const next = upsertAsset(state, {
    id: 'asset_new', tag: '<Drone>', type: 'prop', name: '', description: ' a survey drone ',
    images: ['assets/uploads/drone_a.png', 'assets/uploads/drone_b.png'], primaryImage: null, inputImages: ['assets/uploads/drone_b.png']
  }, ctx());
  const asset = findAsset(next, 'asset_new');
  assert.deepEqual([asset.tag, asset.name, asset.description, asset.promptWrap], ['Drone', 'Drone', 'a survey drone', 'asset']);
  assert.equal(asset.updatedAt, iso(LATER));
  assert.equal(asset.looks.length, 1);
  const look = asset.looks[0];
  assert.equal(asset.defaultLookId, look.id);
  assert.deepEqual([look.name, look.revision], ['Default', 1]);
  assert.deepEqual(look.images.map(i => [next.media[i.mediaId].path, i.primary, i.enabled]), [
    ['assets/uploads/drone_a.png', true, false], ['assets/uploads/drone_b.png', false, true]
  ]);
  for (const key of ['images', 'primaryImage', 'inputImages', 'imagePrompt', 'shotDescription']) assert.ok(!(key in asset), key);
  sound(next);
});

test('image commands move the revision exactly when a shot could see the change', () => {
  const state = base();
  const c = ctx();
  const look = ralphLook(state);
  const turnaround = idOf(state, PATHS.ralphTurnaround);
  const ralph2 = idOf(state, PATHS.ralph2);

  const added = addLookImage(state, 'asset_ralph', look.id, turnaround, { view: 'profile' }, c);
  assert.deepEqual([ralphLook(added).revision, ralphLook(added).history[0].fields], [2, ['images']]);
  assert.deepEqual(ralphLook(added).images.at(-1), { mediaId: turnaround, primary: false, enabled: false, view: 'profile' });
  assert.equal(addLookImage(added, 'asset_ralph', look.id, turnaround, {}, c), added, 'already in the pool');

  const promoted = setPrimary(added, 'asset_ralph', look.id, ralph2, c);
  assert.deepEqual([ralphLook(promoted).revision, ralphLook(promoted).history[0].fields], [3, ['primary']]);
  assert.deepEqual(ralphLook(promoted).images.filter(i => i.primary).map(i => i.mediaId), [ralph2]);
  assert.equal(setPrimary(promoted, 'asset_ralph', look.id, ralph2, c), promoted);

  const unticked = setEnabled(promoted, 'asset_ralph', look.id, ralph2, false, c);
  assert.deepEqual([ralphLook(unticked).revision, ralphLook(unticked).history[0].fields], [4, ['enabled']]);

  const viewed = setImageView(unticked, 'asset_ralph', look.id, ralph2, 'front');
  assert.equal(ralphLook(viewed).revision, 4, 'what an image shows is a label, not a change a shot sees');
  assert.equal(ralphLook(viewed).images.find(i => i.mediaId === ralph2).view, 'front');

  const removed = removeLookImage(viewed, 'asset_ralph', look.id, ralph2, c);
  assert.deepEqual([ralphLook(removed).revision, ralphLook(removed).history[0].fields], [5, ['images', 'primary']]);
  assert.equal(ralphLook(removed).images.filter(i => i.primary).length, 1, 'losing the primary promotes another');
  sound(removed);

  const manual = bumpRevision(state, 'asset_ralph', look.id, ['shotDescription'], c);
  assert.equal(ralphLook(manual).revision, 2);

  const first = addLookImage(state, 'asset_car', lookFor(state, 'asset_car').id, turnaround, {}, c);
  assert.equal(lookFor(first, 'asset_car').images[0].primary, true, 'the first image of an empty look is its primary');
});

test('updateLook and updateAsset bump only for what shots can see', () => {
  const state = base();
  const c = ctx();
  const look = ralphLook(state);
  const renamed = updateLook(state, 'asset_ralph', look.id, { name: 'Wet', prompt: 'wet robot sheet' }, c);
  assert.deepEqual([ralphLook(renamed).name, ralphLook(renamed).revision], ['Wet', 1]);
  const described = updateLook(renamed, 'asset_ralph', look.id, { shotDescription: 'rusty robot, soaked' }, c);
  assert.equal(ralphLook(described).revision, 2);

  const preferences = updateAsset(state, 'asset_ralph', { imageModel: 'x', notes: 'cast note' }, c);
  assert.equal(ralphLook(preferences).revision, 1);
  assert.equal(findAsset(preferences, 'asset_ralph').notes, 'cast note');
  const retagged = updateAsset(state, 'asset_ralph', { tag: 'Robo' }, c);
  assert.deepEqual([ralphLook(retagged).revision, ralphLook(retagged).history[0].fields], [2, ['tag']]);
});

test('looks can be added, made the default, bound per shot and removed', () => {
  const state = base();
  const c = ctx();
  const original = ralphLook(state);
  let next = addLook(state, 'asset_ralph', { id: 'look_wet', name: 'Wet', copyFrom: original.id }, c);
  const wet = findAsset(next, 'asset_ralph').looks[1];
  assert.deepEqual([wet.id, wet.name, wet.revision, wet.shotDescription], ['look_wet', 'Wet', 1, 'rusty robot']);
  assert.deepEqual(wet.images, original.images);
  assert.notEqual(wet.images, original.images);

  next = setShotAssetLook(next, 'sh_1', 'asset_ralph', 'look_wet');
  assert.equal(lookFor(next, 'asset_ralph', 'sh_1').id, 'look_wet');
  assert.equal(lookFor(next, 'asset_ralph', 'sh_2').id, original.id);
  assert.equal(setShotAssetLook(next, 'sh_1', 'asset_ralph', 'look_nope'), next);
  sound(next);

  const defaulted = setDefaultLook(next, 'asset_ralph', 'look_wet');
  assert.equal(findAsset(defaulted, 'asset_ralph').defaultLookId, 'look_wet');

  const bound = bindMedia(next, [idOf(next, PATHS.rainStyle)], [{ scope: 'asset-look', targetId: 'look_wet' }], { role: 'style' }, c);
  const removed = deleteLook(bound, 'asset_ralph', 'look_wet');
  assert.deepEqual(findAsset(removed, 'asset_ralph').looks.map(l => l.id), [original.id]);
  assert.deepEqual(findShot(removed, 'sh_1').assetLooks, {});
  assert.deepEqual(bindingsFor(removed, 'asset-look', 'look_wet'), []);
  assert.equal(deleteLook(removed, 'asset_ralph', original.id), removed, 'an asset keeps at least one look');
  sound(removed);

  const promoted = deleteLook(setShotAssetLook(next, 'sh_1', 'asset_ralph', null), 'asset_ralph', original.id);
  assert.equal(findAsset(promoted, 'asset_ralph').defaultLookId, 'look_wet', 'removing the default promotes what is left');
  sound(promoted);
});

test('deleting an asset removes its look bindings and every shot’s choice of look', () => {
  let state = addLook(base(), 'asset_ralph', { id: 'look_wet' }, ctx());
  state = setShotAssetLook(state, 'sh_1', 'asset_ralph', 'look_wet');
  const next = deleteAsset(state, 'asset_ralph');
  assert.equal(findAsset(next, 'asset_ralph'), null);
  assert.deepEqual(findShot(next, 'sh_1').assetLooks, {});
  assert.ok(!next.bindings.some(b => b.scope === 'asset-look'));
  assert.ok(next.takes.out_img_1002.assetRevisions.asset_ralph, 'a take keeps the record of what it was made with');
  sound(next);
});

// --- the board and bindings ---------------------------------------------------------------------

test('bindMedia attaches after what is there, ignores repeats and unknown targets, and replaces on request', () => {
  const state = base();
  const c = ctx();
  const rain = idOf(state, PATHS.rainStyle);
  const turnaround = idOf(state, PATHS.ralphTurnaround);
  const ralph2 = idOf(state, PATHS.ralph2);

  const added = bindMedia(state, [turnaround, rain, 'med_nope'], [{ scope: 'shot', targetId: 'sh_1' }, { scope: 'shot', targetId: 'sh_gone' }], { role: 'composition' }, c);
  const onShot = bindingsFor(added, 'shot', 'sh_1');
  assert.deepEqual(onShot.map(b => [b.mediaId, b.role, b.order]), [[turnaround, 'subject', 0], [rain, 'composition', 1]]);
  assert.ok(isMintedId(onShot[1].id, 'bind'));
  assert.equal(onShot[1].operations, null);
  assert.equal(bindMedia(added, [rain], [{ scope: 'shot', targetId: 'sh_1' }], {}, c), added);

  const replaced = bindMedia(added, [ralph2], [{ scope: 'shot', targetId: 'sh_1' }], { mode: 'replace', enabled: false }, c);
  assert.deepEqual(bindingsFor(replaced, 'shot', 'sh_1').map(b => [b.mediaId, b.enabled]), [[ralph2, false]]);

  const project = bindMedia(state, [turnaround], [{ scope: 'project' }], { operations: ['video', 'bogus'] }, c);
  assert.deepEqual(bindingsFor(project, 'project').map(b => [b.mediaId, b.targetId, b.order]), [[rain, null, 0], [turnaround, null, 1]]);
  assert.deepEqual(bindingsFor(project, 'project')[1].operations, ['video']);
  sound(replaced);
  sound(project);
});

test('unbindMedia detaches from the named targets, or from every project, scene and shot', () => {
  const state = base();
  const rain = idOf(state, PATHS.rainStyle);
  const turnaround = idOf(state, PATHS.ralphTurnaround);
  const one = unbindMedia(state, [rain], [{ scope: 'scene', targetId: 'sc_1' }]);
  assert.deepEqual(one.bindings.filter(b => b.mediaId === rain).map(b => b.scope), ['project']);
  const everywhere = unbindMedia(state, [rain, turnaround]);
  assert.deepEqual(everywhere.bindings.map(b => b.scope), ['asset-look'], 'an asset link is not an assignment');
  assert.equal(unbindMedia(state, ['med_nope']), state);
});

test('a binding can be held back and reordered', () => {
  const state = bindMedia(base(), [idOf(base(), PATHS.rainStyle)], [{ scope: 'shot', targetId: 'sh_1' }], {}, ctx());
  const [first, second] = bindingsFor(state, 'shot', 'sh_1');
  const held = setBindingEnabled(state, first.id, false);
  assert.equal(bindingsFor(held, 'shot', 'sh_1')[0].enabled, false);
  const swapped = reorderBinding(state, second.id, 'up');
  assert.deepEqual(bindingsFor(swapped, 'shot', 'sh_1').map(b => b.id), [second.id, first.id]);
  assert.equal(reorderBinding(state, first.id, 'up'), state);
});

test('taking a file off the board removes its bindings and every shot’s opt-out of it', () => {
  const state = base();
  const rain = idOf(state, PATHS.rainStyle);
  assert.deepEqual(findShot(state, 'sh_2').refExclusions, [rain]);
  const next = setReference(state, rain, null, ctx());
  assert.equal(next.media[rain].reference, null);
  assert.ok(!next.bindings.some(b => b.mediaId === rain));
  assert.deepEqual(findShot(next, 'sh_2').refExclusions, []);
  sound(next);

  const back = setReference(next, rain, { kind: 'lighting', tags: ['rain', ''], notes: 'again' }, ctx());
  assert.deepEqual(back.media[rain].reference, { category: 'lighting', tags: ['rain'], notes: 'again', addedAt: iso(LATER), order: -1 });
  assert.equal(boardMedia(back)[0].id, rain, 'a new entry goes to the front of the board');
  const artwork = addMedia(back, { path: 'assets/library/characters/ralph/ralph_03.png', reference: { kind: 'character', position: 'end' } }, ctx());
  assert.equal(boardMedia(artwork).at(-1).path, 'assets/library/characters/ralph/ralph_03.png', 'self-registered artwork goes to the back');
});

test('updateReference edits the board entry the way the reference panel names it', () => {
  const state = base();
  const rain = idOf(state, PATHS.rainStyle);
  const next = updateReference(state, rain, { name: 'Rain, night', kind: 'lighting', tags: ['rain', 'night'], notes: 'wet' }, ctx());
  assert.equal(next.media[rain].name, 'Rain, night');
  assert.deepEqual(next.media[rain].reference, { category: 'lighting', tags: ['rain', 'night'], notes: 'wet', addedAt: '2026-10-18T09:30:00.000Z', order: 2 });
  assert.equal(updateReference(state, idOf(state, PATHS.crop1), { name: 'x' }, ctx()), state, 'not on the board');
});

test('linking a reference to an asset binds it to the default look unless it is already in the pool', () => {
  const state = base();
  const c = ctx();
  const rain = idOf(state, PATHS.rainStyle);
  const ralph2 = idOf(state, PATHS.ralph2);
  const look = ralphLook(state);

  const linked = updateReference(state, rain, { assetId: 'asset_ralph' }, c);
  assert.deepEqual(bindingsFor(linked, 'asset-look', look.id).map(b => [b.mediaId, b.role]).at(-1), [rain, 'subject']);
  assert.equal(linkReferenceToAsset(state, ralph2, 'asset_ralph', c), state, 'a pool image is linked by being in the pool');

  const moved = linkReferenceToAsset(linked, rain, 'asset_alley', c);
  assert.ok(!bindingsFor(moved, 'asset-look', look.id).some(b => b.mediaId === rain), 'a reference belongs to one asset at a time');
  assert.deepEqual(bindingsFor(moved, 'asset-look', lookFor(moved, 'asset_alley').id).map(b => b.mediaId), [rain]);

  const unlinked = linkReferenceToAsset(moved, rain, null, c);
  assert.ok(!unlinked.bindings.some(b => b.scope === 'asset-look' && b.mediaId === rain));
  sound(unlinked);
});

// --- jobs and runs --------------------------------------------------------------------------------

test('a job is opened with its request frozen and finished with what it produced', () => {
  const state = base();
  const c = ctx();
  const opened = startJob(state, {
    id: 'job_new', kind: 'video', label: 'Shot 2', target: { shotId: 'sh_2' },
    request: { model: 'fal-ai/kling-video', providerFamily: 'fal', prompt: 'the car arrives', inputs: [], settings: { duration: '5' } }
  }, c);
  const job = opened.jobs.job_new;
  assert.deepEqual([job.kind, job.status, job.label, job.submittedAt, job.startedAt, job.finishedAt], ['video', 'running', 'Shot 2', iso(LATER), iso(LATER), null]);
  assert.deepEqual(job.cost, { estimated: null, reported: null, currency: null });
  assert.equal(Object.keys(opened.jobs)[0], 'job_new', 'newest first');

  const taken = recordTake(opened, { id: 'take_job', shotId: 'sh_2', kind: 'video', path: 'assets/job_out.mp4', prompt: 'the car arrives', recipe: { rawPrompt: 'the car arrives' }, jobId: 'job_new' }, c);
  const done = updateJob(taken, 'job_new', { status: 'completed', outputPath: 'assets/job_out.mp4', provider: { requestId: 'req_1' }, cost: { reported: 0, estimated: 0.4, currency: 'USD' } }, ctx(LATER + 5000));
  assert.deepEqual([done.jobs.job_new.status, done.jobs.job_new.finishedAt], ['completed', iso(LATER + 5000)]);
  assert.deepEqual([done.jobs.job_new.resultTakeId, done.jobs.job_new.resultMediaId], ['take_job', idOf(done, 'assets/job_out.mp4')]);
  assert.deepEqual(done.jobs.job_new.provider, { requestId: 'req_1' });
  assert.deepEqual(done.jobs.job_new.cost, { estimated: 0.4, reported: null, currency: 'USD' }, 'an unknown cost is null, never zero');
  sound(done);

  const failed = updateJob(opened, 'job_new', { status: 'failed', error: 'provider said no' }, c);
  assert.deepEqual(failed.jobs.job_new.error, { class: 'unknown', message: 'provider said no' });
});

test('a local render job files its output as rendered media', () => {
  const opened = startJob(base(), { id: 'job_render', kind: 'concat', label: 'Full film' }, ctx());
  const done = updateJob(opened, 'job_render', { status: 'completed', outputPath: 'assets/final_cut_2.mp4' }, ctx());
  assert.equal(mediaByPath(done, 'assets/final_cut_2.mp4').origin.type, 'render');
  assert.equal(done.jobs.job_render.resultTakeId, null);
  sound(done);
});

test('the job log can be cleared, capped, and closed out after a reload', () => {
  let state = startJob(base(), { id: 'job_live', kind: 'image' }, ctx());
  assert.deepEqual(Object.keys(clearFinishedJobs(state).jobs), ['job_live']);

  const interrupted = failOpenJobs(state, 'interrupted by reload', ctx());
  assert.deepEqual([interrupted.jobs.job_live.status, interrupted.jobs.job_live.error.message], ['failed', 'interrupted by reload']);
  assert.equal(failOpenJobs(interrupted), interrupted);

  for (let n = 0; n < 6; n += 1) {
    state = updateJob(startJob(state, { id: `job_x${n}`, kind: 'image' }, ctx(LATER + n)), `job_x${n}`, { status: 'completed' }, ctx(LATER + n));
  }
  const capped = pruneJobs(state, 5);
  assert.equal(Object.keys(capped.jobs).length, 5);
  assert.ok(capped.jobs.job_live, 'an open job is never pruned');
  assert.ok(capped.jobs.job_x5 && !capped.jobs.job_3, 'the oldest finished go first');
  assert.equal(pruneJobs(state, 500), state);
});

test('a run is recorded newest first and updated in place', () => {
  const state = base();
  const first = recordRun(state, { id: 'run_2', kind: 'pipeline', status: 'running', startedAt: iso(LATER) }, ctx());
  assert.deepEqual(first.runs.map(r => r.id), ['run_2', 'run_1']);
  const finished = recordRun(first, { id: 'run_2', status: 'done', finishedAt: iso(LATER + 1), stageStates: { images: { status: 'done' } } }, ctx());
  assert.deepEqual(finished.runs.map(r => [r.id, r.status]), [['run_2', 'done'], ['run_1', 'done']]);
  sound(finished);
});

// --- the edit --------------------------------------------------------------------------------------

test('pinClips converts every follow clip to the take currently selected and leaves media clips alone', () => {
  const state = base();
  const edit = {
    ...state.edit,
    video: [...state.edit.video, { ...state.edit.video[0], id: 'vc_3', source: { kind: 'shot', shotId: 'sh_2' } }, { ...state.edit.video[0], id: 'vc_4', source: { kind: 'shot', shotId: 'sh_gone' } }],
    audio: [...state.edit.audio, { ...state.edit.audio[0], id: 'at_2', clips: [
      { ...state.edit.audio[0].clips[0], id: 'ac_2', source: { kind: 'shot', shotId: 'sh_1', stream: 'audio' } },
      { ...state.edit.audio[0].clips[0], id: 'ac_3', source: { kind: 'shot', shotId: 'sh_2', stream: 'audio' } }
    ] }]
  };
  const pinned = pinClips(edit, state.scenes, state.takes);
  assert.deepEqual(pinned.video.map(c => c.source), [
    { kind: 'take', takeId: 'out_vid_2002' },
    state.edit.video[1].source,
    { kind: 'take', takeId: 'out_img_1001_2' },
    { kind: 'shot', shotId: 'sh_gone' }
  ]);
  assert.deepEqual(pinned.audio[1].clips.map(c => c.source), [
    { kind: 'media', mediaId: findShot(state, 'sh_1').lipSyncAudio, stream: 'audio' },
    { kind: 'shot', shotId: 'sh_2', stream: 'audio' }
  ]);
  assert.equal(pinned.audio[0], edit.audio[0], 'untouched tracks keep their identity');
  assert.deepEqual(pinned.video[0].boundTo, state.edit.video[0].boundTo, 'trims are not touched');
  assert.equal(pinClips(pinned, state.scenes, state.takes), pinned, 'nothing left to pin');
  sound({ ...state, edit: pinned });
});

test('a pinned clip keeps its take after the shot’s selection changes; a follow clip does not', () => {
  const state = base();
  const pinned = { ...state, edit: pinClips(state.edit, state.scenes, state.takes) };
  const reselected = selectTake(pinned, 'sh_1', 'video', 'out_vid_2001', ctx());
  assert.deepEqual(reselected.edit.video[0].source, { kind: 'take', takeId: 'out_vid_2002' });
  assert.equal(reselected.takes[reselected.edit.video[0].source.takeId].mediaId, idOf(reselected, PATHS.shot1Video2));

  const following = selectTake(state, 'sh_1', 'video', 'out_vid_2001', ctx());
  assert.deepEqual(following.edit.video[0].source, { kind: 'shot', shotId: 'sh_1' });
  assert.equal(selectedPath(following, 'sh_1', 'video'), PATHS.shot1Video1, 'the clip follows whatever this now is');
});

test('followClips and repinClips move pinned clips back to their shot, or forward to its selection', () => {
  const state = base();
  const pinned = pinClips({
    ...state.edit,
    audio: [...state.edit.audio, { ...state.edit.audio[0], id: 'at_2', clips: [
      { ...state.edit.audio[0].clips[0], id: 'ac_2', source: { kind: 'take', takeId: 'out_vid_2002', stream: 'audio' } }
    ] }]
  }, state.scenes, state.takes);
  assert.deepEqual(pinned.video[0].source, { kind: 'take', takeId: 'out_vid_2002' });

  const following = followClips(pinned, state.takes);
  assert.deepEqual(following.video[0].source, { kind: 'shot', shotId: 'sh_1' });
  assert.deepEqual(following.audio[1].clips[0].source, { kind: 'shot', shotId: 'sh_1', stream: 'audio' });
  assert.deepEqual(following.video[1].source, state.edit.video[1].source, 'a media clip has no shot to follow');
  assert.equal(followClips(following, state.takes), following);
  assert.equal(followClips(pinned, state.takes, ['vc_2']), pinned, 'narrowed to a clip that is not pinned');

  const reselected = selectTake({ ...state, edit: pinned }, 'sh_1', 'video', 'out_vid_2001', ctx());
  assert.deepEqual(reselected.edit.video[0].source, { kind: 'take', takeId: 'out_vid_2002' }, 'pinned: unchanged');
  const caughtUp = repinClips(reselected.edit, reselected.scenes, reselected.takes);
  assert.deepEqual(caughtUp.video[0].source, { kind: 'take', takeId: 'out_vid_2001' });
  assert.deepEqual(caughtUp.audio[1].clips[0].source, { kind: 'take', takeId: 'out_vid_2001', stream: 'audio' });
  assert.deepEqual(caughtUp.video[0].boundTo, pinned.video[0].boundTo, 'the trim is kept for the timeline to judge');
  assert.equal(repinClips(caughtUp, reselected.scenes, reselected.takes), caughtUp);
  sound({ ...reselected, edit: caughtUp });
});

// --- nothing is mutated -------------------------------------------------------------------------------

test('every command leaves a frozen document untouched and returns a sound one', () => {
  const state = base();
  const c = ctx();
  const look = ralphLook(state);
  const rain = idOf(state, PATHS.rainStyle);
  const results = [
    addMedia(state, { path: 'assets/a.png' }, c),
    recordTake(state, { shotId: 'sh_3', kind: 'image', path: 'assets/b.png', prompt: 'p', recipe: { rawPrompt: 'p' } }, c),
    selectPath(state, 'sh_3', 'video', PATHS.titles, c),
    deleteTake(state, 'out_vid_2002', c),
    deleteShot(state, 'sh_2'),
    upsertAsset(state, { tag: 'Sky', images: ['assets/sky.png'] }, c),
    addLookImage(state, 'asset_ralph', look.id, rain, { primary: true, enabled: true }, c),
    bindMedia(state, [rain], [{ scope: 'shot', targetId: 'sh_3' }], {}, c),
    setReference(state, rain, null, c),
    startJob(state, { kind: 'image' }, c),
    archiveMedia(state, idOf(state, PATHS.shot1Video2))
  ];
  results.forEach((result, index) => {
    assert.notEqual(result, state, `command ${index} did something`);
    sound(result, `command ${index}`);
  });
});
