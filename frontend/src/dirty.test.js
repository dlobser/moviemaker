// node --test frontend/src/dirty.test.js
//
// The first half is the v1 suite, kept scenario for scenario and run through
// the migration: each v1 shot and library is migrated and judged over the v2
// records, and must come out exactly as it did before. That is the promise
// that no shot turns stale or fresh merely by being migrated. Both v1 eras
// are pinned down — the stamped forward path (updatedAt vs the output's
// createdAt) and the fallback for old projects (prompt containment + sent
// inputs) — along with the deliberate negatives.
//
// The second half is what v2 adds: look revisions, the fields a stale shot
// names, and looks bound per shot.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  imageDirtiness, videoDirtiness, groupForSelection, takeDirtiness,
  buildDirtyMap, dirtyImageCandidates, dirtyVideoCandidates, shotsUsingLook
} from './dirty.js';
import { migrateProjectV2 } from './schema/migrateV2.js';
import { seededRandom } from './schema/ids.js';
import {
  addLook, addLookImage, createContext, recordTake, selectTake, setEnabled, setPrimary, setShotAssetLook,
  updateLook, upsertAsset
} from './project/commands.js';
import { findShot, lookFor, mediaByPath } from './project/selectors.js';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-02-01T00:00:00.000Z';
const T2 = '2026-03-01T00:00:00.000Z';
const MIGRATED_AT = Date.UTC(2026, 3, 1);
const LATER = Date.UTC(2026, 4, 1);

const ralph = (over = {}) => ({
  id: 'a1', tag: 'Ralph', name: 'Ralph', description: 'grizzled mechanic',
  images: ['assets/ralph.png'], primaryImage: 'assets/ralph.png', ...over
});

/** A stamped-era image group whose output is the shot's selection. */
const stampedGroup = (over = {}) => ({
  id: 'g1',
  rawPrompt: '<Ralph> at work',
  prompt: 'Ralph (grizzled mechanic) at work',
  attachTaggedImages: true,
  inputImagePaths: ['assets/ralph.png'],
  meta: {
    taggedAssetIds: ['a1'],
    assetStamps: { a1: { updatedAt: T0, primaryImage: 'assets/ralph.png' } },
    createdAt: T1
  },
  outputs: [{ id: 'o1', path: 'assets/img_1.png', createdAt: T1 }],
  ...over
});

const shotWith = (group, over = {}) => ({
  id: 'sh1', name: '1.1', selectedImage: 'assets/img_1.png', imagePrompts: [group], ...over
});

/** Migrate a one-shot v1 project and hand back the v2 document. */
const migrated = (shot, library) => migrateProjectV2(
  { scenes: [{ id: 'sc1', name: 'Act 1', number: 1, shots: [shot] }], assetLibrary: library },
  { now: () => MIGRATED_AT, random: seededRandom(3) }
).state;

const imageState = (shot, library) => {
  const state = migrated(shot, library);
  return imageDirtiness(state, findShot(state, 'sh1'));
};
const videoState = (shot, library) => {
  const state = migrated(shot, library);
  return videoDirtiness(state, findShot(state, 'sh1'));
};

// --- forward path -----------------------------------------------------------

test('an asset edited after the generation dirties the shot', () => {
  const state = imageState(shotWith(stampedGroup()), [ralph({ updatedAt: T2 })]);
  assert.equal(state.dirty, true);
  assert.match(state.reasons[0], /edited since/);
});

test('an asset edited before the generation does not', () => {
  const state = imageState(shotWith(stampedGroup()), [ralph({ updatedAt: T0 })]);
  assert.equal(state.dirty, false);
});

test('a primary-image change dirties even when the text is untouched', () => {
  const library = [ralph({ updatedAt: T0, primaryImage: 'assets/ralph_v2.png' })];
  const state = imageState(shotWith(stampedGroup()), library);
  assert.equal(state.dirty, true);
  assert.match(state.reasons[0], /primary image changed/);
});

test('attachTaggedImages: false ignores primary-image drift', () => {
  const group = stampedGroup({ attachTaggedImages: false });
  const library = [ralph({ updatedAt: T0, primaryImage: 'assets/ralph_v2.png' })];
  assert.equal(imageState(shotWith(group), library).dirty, false);
});

// --- old-project fallback ---------------------------------------------------

/** No meta on the group, no updatedAt on the asset. */
const legacyGroup = (over = {}) => {
  const group = stampedGroup(over);
  delete group.meta;
  return group;
};

test('fallback: description drift breaks prompt containment', () => {
  const library = [ralph({ description: 'now a cyborg pirate' })];
  const state = imageState(shotWith(legacyGroup()), library);
  assert.equal(state.dirty, true);
  assert.match(state.reasons[0], /description no longer matches/);
});

test('fallback: unchanged description stays clean', () => {
  assert.equal(imageState(shotWith(legacyGroup()), [ralph()]).dirty, false);
});

test('fallback: a new primary image that was never sent dirties the shot', () => {
  const library = [ralph({ primaryImage: 'assets/ralph_v2.png' })];
  const state = imageState(shotWith(legacyGroup()), library);
  assert.equal(state.dirty, true);
  assert.match(state.reasons[0], /not the one sent/);
});

test('fallback: an output with no date of its own is judged by containment, not by the migration date', () => {
  const group = legacyGroup({ outputs: [{ id: 'o1', path: 'assets/img_1.png' }] });
  const drifted = imageState(shotWith(group), [ralph({ description: 'now a cyborg pirate', updatedAt: T0 })]);
  assert.match(drifted.reasons[0], /description no longer matches/);
  assert.equal(imageState(shotWith(group), [ralph({ updatedAt: T0 })]).dirty, false);
});

// --- deliberate negatives ---------------------------------------------------

test('a global pre-prompt change dirties nothing', () => {
  // The composed prompt got a new prefix but the substitution is intact.
  const group = legacyGroup({ prompt: 'NEW HOUSE STYLE, Ralph (grizzled mechanic) at work' });
  assert.equal(imageState(shotWith(group), [ralph()]).dirty, false);
});

test('a missing tag is a warning, never dirty', () => {
  const state = imageState(shotWith(stampedGroup()), []);
  assert.equal(state.dirty, false);
  assert.deepEqual(state.missingTags, ['Ralph']);
});

test('a selection that no group produced cannot be judged', () => {
  const state = imageState(shotWith(stampedGroup(), { selectedImage: 'assets/from_gallery.png' }), [ralph({ updatedAt: T2 })]);
  assert.equal(state.dirty, false);
});

// --- video ------------------------------------------------------------------

const videoShot = (over = {}) => ({
  id: 'sh1', name: '1.1',
  selectedImage: 'assets/img_1.png',
  selectedVideo: 'assets/vid_1.mp4',
  imagePrompts: [stampedGroup()],
  videoPrompts: [{
    id: 'vg1',
    rawPrompt: 'slow push in',
    prompt: 'slow push in',
    imageInput: 'assets/img_1.png',
    inputImagePaths: ['assets/img_1.png'],
    outputs: [{ id: 'vo1', path: 'assets/vid_1.mp4', createdAt: T1 }]
  }],
  ...over
});

test('a video is stale when the shot now selects a different still', () => {
  const state = videoState(videoShot({ selectedImage: 'assets/img_2.png' }), [ralph({ updatedAt: T0 })]);
  assert.equal(state.dirty, true);
  assert.match(state.reasons.join(' '), /different still/);
});

test('a video is stale when its source image is itself stale', () => {
  const state = videoState(videoShot(), [ralph({ updatedAt: T2 })]);
  assert.equal(state.dirty, true);
  assert.match(state.reasons.join(' '), /source image is itself stale/);
});

test('a clean video stays clean', () => {
  assert.equal(videoState(videoShot(), [ralph({ updatedAt: T0 })]).dirty, false);
});

test('a clip adopted from the gallery is never judged, even over a stale image', () => {
  const shot = videoShot({ selectedVideo: 'assets/from_gallery.mp4' });
  assert.equal(videoState(shot, [ralph({ updatedAt: T2 })]).dirty, false);
});

// --- helpers ----------------------------------------------------------------

test('groupForSelection finds the producing group by output path', () => {
  const group = stampedGroup();
  assert.equal(groupForSelection([group], 'assets/img_1.png'), group);
  assert.equal(groupForSelection([group], 'assets/other.png'), null);
});

test('candidates and the map agree', () => {
  const state = migrated(shotWith(stampedGroup()), [ralph({ updatedAt: T2 })]);
  assert.deepEqual(dirtyImageCandidates(state).map(c => [c.shot.id, c.sceneName]), [['sh1', 'Act 1']]);
  assert.equal(dirtyVideoCandidates(state).length, 0);
  assert.equal(buildDirtyMap(state).get('sh1').image.dirty, true);
});

// --- v2: revisions ------------------------------------------------------------

const ctx = (at = LATER) => createContext({ now: () => at, random: seededRandom(5) });
const clean = () => migrated(videoShot(), [ralph({ updatedAt: T0 })]);
const image = (state) => imageDirtiness(state, findShot(state, 'sh1'));
const draftOf = (state, over = {}) => {
  const asset = state.assetLibrary[0];
  const look = lookFor(state, 'a1');
  return {
    id: 'a1', lookId: look.id, tag: asset.tag, type: asset.type, name: asset.name,
    description: asset.description, shotDescription: look.shotDescription, imagePrompt: look.prompt,
    images: look.images.map(i => state.media[i.mediaId].path),
    primaryImage: 'assets/ralph.png',
    inputImages: look.images.filter(i => i.enabled).map(i => state.media[i.mediaId].path),
    ...over
  };
};

test('dirty detection flags a take generated at revision 1 once the look is at revision 2, and names the field', () => {
  const state = clean();
  assert.equal(image(state).dirty, false);
  const edited = upsertAsset(state, draftOf(state, { description: 'grizzled mechanic, burned hands' }), ctx());
  assert.equal(lookFor(edited, 'a1').revision, 2);
  assert.deepEqual(image(edited).reasons, ['<Ralph> changed since this was generated: description']);
  assert.match(videoDirtiness(edited, findShot(edited, 'sh1')).reasons.join(' '), /source image is itself stale/);
});

test('an edit no shot can see leaves every shot fresh', () => {
  const state = clean();
  const cosmetic = upsertAsset(state, draftOf(state, { imagePrompt: 'a new character sheet prompt', lookName: 'Workshop' }), ctx());
  assert.equal(image(cosmetic).dirty, false);
  assert.equal(image(updateLook(state, 'a1', lookFor(state, 'a1').id, { name: 'Renamed' }, ctx())).dirty, false);
});

test('a take recorded at the current revision is fresh, however recently the look was edited', () => {
  const edited = upsertAsset(clean(), draftOf(clean(), { description: 'grizzled mechanic, burned hands' }), ctx());
  const look = lookFor(edited, 'a1');
  const rerun = recordTake(edited, {
    id: 'take_fresh', shotId: 'sh1', kind: 'image', path: 'assets/img_2.png',
    prompt: 'Ralph (grizzled mechanic, burned hands) at work',
    recipe: { rawPrompt: '<Ralph> at work', attachTaggedImages: true },
    inputImagePaths: ['assets/ralph.png'],
    assetRevisions: { a1: { lookId: look.id, revision: look.revision, updatedAt: look.updatedAt, primaryPath: 'assets/ralph.png' } }
  }, ctx(LATER + 1000));
  assert.equal(image(rerun).dirty, false);
  const older = selectTake(rerun, 'sh1', 'image', 'o1', ctx(LATER + 2000));
  assert.equal(image(older).dirty, true, 'going back to the older take brings its staleness back');
});

test('image-only changes are named, and ignored by a take that attached no images', () => {
  const state = clean();
  const look = lookFor(state, 'a1');
  const extra = mediaByPath(state, 'assets/img_1.png').id;
  const grown = addLookImage(state, 'a1', look.id, extra, {}, ctx());
  assert.deepEqual(image(grown).reasons, ['<Ralph> changed since this was generated: reference images']);
  const promoted = setPrimary(grown, 'a1', look.id, extra, ctx(LATER + 1));
  assert.deepEqual(image(promoted).reasons, ['<Ralph> changed since this was generated: reference images, primary image']);
  const ticked = setEnabled(state, 'a1', look.id, look.images[0].mediaId, true, ctx());
  assert.deepEqual(image(ticked).reasons, ['<Ralph> changed since this was generated: ticked images']);

  const detached = migrated(shotWith(stampedGroup({ attachTaggedImages: false })), [ralph({ updatedAt: T0 })]);
  const detachedLook = lookFor(detached, 'a1');
  const other = mediaByPath(detached, 'assets/img_1.png').id;
  assert.equal(image(setPrimary(addLookImage(detached, 'a1', detachedLook.id, other, {}, ctx()), 'a1', detachedLook.id, other, ctx())).dirty, false);
});

test('a migrated group-latest take falls back to the updatedAt comparison', () => {
  const group = stampedGroup({
    outputs: [{ id: 'o1', path: 'assets/img_1.png', createdAt: T0 }, { id: 'o2', path: 'assets/img_1b.png', createdAt: T2 }]
  });
  const state = migrated(shotWith(group), [ralph({ updatedAt: T1 })]);
  assert.equal(state.takes.o1.assetRevisionsConfidence, 'group-latest');
  assert.equal(state.takes.o2.assetRevisionsConfidence, 'exact');
  assert.match(image(state).reasons[0], /edited since/, 'the older output predates the edit');
  const newest = selectTake(state, 'sh1', 'image', 'o2', ctx());
  assert.equal(image(newest).dirty, false, 'the newest output was made after it');
});

test('binding a shot to another look of an asset flags the takes made with the first', () => {
  let state = clean();
  const original = lookFor(state, 'a1');
  state = addLook(state, 'a1', { id: 'look_night', name: 'Night', copyFrom: original.id }, ctx());
  assert.equal(image(state).dirty, false, 'adding a look changes nothing for shots on the default');
  const rebound = setShotAssetLook(state, 'sh1', 'a1', 'look_night');
  assert.deepEqual(image(rebound).reasons, ['<Ralph> now uses the look "Night"']);

  const nightEdited = updateLook(state, 'a1', 'look_night', { shotDescription: 'mechanic at night' }, ctx());
  assert.equal(image(nightEdited).dirty, false, 'an edit to a look the shot does not use is not its concern');
});

test('shotsUsingLook lists the shots whose selected takes recorded a look', () => {
  const state = clean();
  const look = lookFor(state, 'a1');
  assert.deepEqual(shotsUsingLook(state, 'a1', look.id).map(e => [e.shot.id, e.kinds, e.revisions]), [['sh1', ['image'], { image: 1 }]]);
  assert.deepEqual(shotsUsingLook(state, 'a1', 'look_other'), []);
});

test('takeDirtiness judges any take, not only the selected one', () => {
  const edited = upsertAsset(clean(), draftOf(clean(), { description: 'someone else entirely' }), ctx());
  assert.equal(takeDirtiness(edited, edited.takes.o1).dirty, true);
  assert.equal(takeDirtiness(edited, edited.takes.vo1).dirty, false, 'the video take tagged nothing');
});
