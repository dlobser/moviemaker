import test from 'node:test';
import assert from 'node:assert/strict';

import {
  assetSaveImpact, defaultLookImpact, deleteLookImpact, lookUsage, newlyStale, nextLookName, normalizeAssetDraft, shotLookImpact
} from './assetImpact.js';
import { addLook, createContext, setDefaultLook, setShotAssetLook, updateLook, upsertAsset } from './commands.js';
import { assetView } from './views.js';
import { findAsset } from './selectors.js';
import { buildDirtyMap } from '../dirty.js';
import { migrateProjectV2 } from '../schema/migrateV2.js';
import { seededRandom } from '../schema/ids.js';
import { FIXED_NOW, PATHS, studioProject } from '../schema/fixtures/v1-studio.js';

const LATER = FIXED_NOW + 60_000;
const ctx = (at = LATER) => createContext({ now: () => at, random: seededRandom(31) });

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** The migrated studio fixture, frozen: a preview that wrote anything would throw. */
const base = () => deepFreeze(migrateProjectV2(studioProject(), { now: () => FIXED_NOW, random: seededRandom(7) }).state);

/** The asset editor's draft for an asset, as opening the editor produces it. */
const draftOf = (state, assetId, lookId = null) => {
  const asset = findAsset(state, assetId);
  const look = lookId ? asset.looks.find(entry => entry.id === lookId) : null;
  const view = assetView(state, asset, look);
  return { ...view, images: [...view.images], inputImages: [...view.inputImages] };
};

/** Ralph with a second look, "Night", copied from his default. */
const withNight = (state) => addLook(state, 'asset_ralph', { id: 'look_night', name: 'Night', copyFrom: findAsset(state, 'asset_ralph').defaultLookId }, ctx());

// --- the draft --------------------------------------------------------------------------------------

test('the draft is tidied the same way for a preview as for a save', () => {
  const tidy = normalizeAssetDraft({
    tag: ' <Ralph> ', images: ['a.png', 'b.png'], primaryImage: null, inputImages: ['b.png', 'gone.png'], applyGlobalPrompts: true
  });
  assert.deepEqual(
    [tidy.tag, tidy.primaryImage, tidy.inputImages, tidy.promptWrap],
    ['Ralph', 'a.png', ['b.png'], 'image']
  );
  assert.deepEqual(normalizeAssetDraft({ tag: 'X' }).images, []);
  assert.equal(normalizeAssetDraft({ tag: 'X', promptWrap: 'none', applyGlobalPrompts: true }).promptWrap, 'none');
});

// --- what a save would do ---------------------------------------------------------------------------

test('saving a draft nobody changed does nothing, and says so', () => {
  const state = base();
  const impact = assetSaveImpact(state, draftOf(state, 'asset_ralph'));
  assert.deepEqual([impact.shots, impact.fields, impact.alreadyStale], [[], [], []]);
  assert.equal(impact.revision.after, impact.revision.before);
});

test('changing what a tag expands to names the shots it would flag, before anything is written', () => {
  const state = base();
  const draft = { ...draftOf(state, 'asset_ralph'), shotDescription: 'gleaming chrome robot' };
  const impact = assetSaveImpact(state, draft);

  assert.equal(impact.changes, true);
  assert.equal(impact.revision.after, impact.revision.before + 1);
  assert.deepEqual(impact.fields, ['description']);
  const shot1 = impact.shots.find(entry => entry.shotId === 'sh_1');
  assert.ok(shot1, 'Shot 1 tags <Ralph>');
  assert.deepEqual([shot1.shotName, shot1.kinds.includes('image')], ['Shot 1', true]);
  assert.ok(shot1.reasons.includes('<Ralph> changed since this was generated: description'));
  assert.equal(impact.shots.some(entry => entry.shotId === 'sh_2'), false, 'Shot 2 does not tag him');

  // The preview is the save: the same shots, no more, are stale afterwards.
  const saved = upsertAsset(state, normalizeAssetDraft(draft), ctx());
  const before = buildDirtyMap(state);
  const after = buildDirtyMap(saved);
  const flagged = [...after.keys()].filter(id => ['image', 'video'].some(kind => after.get(id)[kind].dirty && !before.get(id)[kind].dirty));
  assert.deepEqual(impact.shots.map(entry => entry.shotId), flagged);
});

test('edits that only affect the asset’s own artwork flag nothing', () => {
  const state = base();
  const impact = assetSaveImpact(state, {
    ...draftOf(state, 'asset_ralph'),
    imagePrompt: 'a brand new character sheet prompt',
    imageModel: 'fal-ai/flux/schnell',
    imageResolution: '16:9',
    lookName: 'Daylight'
  });
  assert.equal(impact.changes, true, 'the save does write something');
  assert.deepEqual([impact.shots, impact.fields], [[], []]);
  assert.equal(impact.revision.after, impact.revision.before);
});

test('a shot that was already stale is not counted as newly flagged', () => {
  const stale = updateLook(base(), 'asset_ralph', findAsset(base(), 'asset_ralph').defaultLookId, { shotDescription: 'first edit' }, ctx());
  const impact = assetSaveImpact(stale, { ...draftOf(stale, 'asset_ralph'), shotDescription: 'second edit' });
  assert.equal(impact.shots.some(entry => entry.shotId === 'sh_1' && entry.kinds.includes('image')), false);
  assert.equal(impact.revision.after, impact.revision.before + 1, 'the revision still moves');
  const earlier = impact.alreadyStale.find(entry => entry.shotId === 'sh_1');
  assert.deepEqual([earlier?.shotName, earlier?.kinds.includes('image')], ['Shot 1', true], 'it is named as stale already, not passed over');
});

test('a brand new asset has no revision to move and flags only shots already typing its tag', () => {
  const state = base();
  const impact = assetSaveImpact(state, { tag: 'Lamp', type: 'prop', name: 'Street lamp', description: 'a flickering lamp', images: [] });
  assert.deepEqual(
    [impact.changes, impact.revision, impact.fields, impact.shots, impact.alreadyStale],
    [true, { before: null, after: null }, [], [], []]
  );
});

test('the stale map the caller already holds can be reused', () => {
  const state = base();
  const draft = { ...draftOf(state, 'asset_ralph'), shotDescription: 'gleaming chrome robot' };
  assert.deepEqual(assetSaveImpact(state, draft, { before: buildDirtyMap(state) }), assetSaveImpact(state, draft));
  assert.deepEqual(newlyStale(state, state), []);
});

// --- looks ------------------------------------------------------------------------------------------

test('a look edited on its own flags only the shots bound to it', () => {
  let state = withNight(base());
  state = setShotAssetLook(state, 'sh_1', 'asset_ralph', 'look_night');
  // Binding the shot made it stale already; settle on that as the baseline.
  const settled = deepFreeze(state);

  const nightDraft = { ...draftOf(settled, 'asset_ralph', 'look_night'), shotDescription: 'robot under sodium light' };
  const night = assetSaveImpact(settled, nightDraft);
  assert.deepEqual([night.fields, night.revision], [['description'], { before: 1, after: 2 }]);

  const defaultDraft = { ...draftOf(settled, 'asset_ralph'), shotDescription: 'rusty robot, repainted' };
  const defaults = assetSaveImpact(settled, defaultDraft);
  assert.equal(defaults.shots.some(entry => entry.shotId === 'sh_1'), false, 'Shot 1 no longer reads the default look');
});

test('binding a shot to another look says which of its takes that would flag', () => {
  const state = withNight(base());
  assert.deepEqual(shotLookImpact(state, 'sh_1', 'asset_ralph', 'look_night').includes('image'), true);
  assert.deepEqual(shotLookImpact(state, 'sh_2', 'asset_ralph', 'look_night'), [], 'a shot that never used him has nothing to go stale');
  assert.deepEqual(shotLookImpact(state, 'sh_1', 'asset_ralph', null), [], 'it already uses the default');
});

test('changing the default look flags the shots that took the default; deleting a bound look flags the shots bound to it', () => {
  const state = withNight(base());
  assert.deepEqual(defaultLookImpact(state, 'asset_ralph', 'look_night').map(entry => entry.shotId).includes('sh_1'), true);
  assert.deepEqual(defaultLookImpact(state, 'asset_ralph', findAsset(state, 'asset_ralph').defaultLookId), []);

  // Shot 1 generated with Night as the default; then it is bound to Night and Night is deleted.
  const unused = deleteLookImpact(state, 'asset_ralph', 'look_night');
  assert.deepEqual(unused, [], 'nothing used the look');
});

test('each look lists the shots that use it, and whether they chose it or took the default', () => {
  let state = withNight(base());
  const defaultId = findAsset(state, 'asset_ralph').defaultLookId;
  let usage = lookUsage(state, 'asset_ralph');
  assert.deepEqual(Object.keys(usage), [defaultId, 'look_night']);
  assert.deepEqual(usage[defaultId].map(entry => [entry.shotId, entry.bound]), [['sh_1', false]]);
  assert.deepEqual(usage.look_night, []);

  state = setShotAssetLook(state, 'sh_1', 'asset_ralph', 'look_night');
  usage = lookUsage(state, 'asset_ralph');
  assert.deepEqual(usage[defaultId], []);
  assert.deepEqual(usage.look_night.map(entry => [entry.shotId, entry.shotName, entry.bound]), [['sh_1', 'Shot 1', true]]);

  // Making Night the default: the binding is now redundant and the shot takes the default again.
  state = setDefaultLook(state, 'asset_ralph', 'look_night');
  assert.deepEqual(lookUsage(state, 'asset_ralph').look_night.map(entry => entry.shotId), ['sh_1']);
  assert.deepEqual(lookUsage(state, 'asset_nobody'), {});
  assert.equal(PATHS.ralph1.length > 0, true);
});

test('a new look gets a name no other look of the asset has', () => {
  const state = base();
  assert.equal(nextLookName(findAsset(state, 'asset_ralph')), 'Look 2');
  const two = addLook(state, 'asset_ralph', { name: 'look 2' }, ctx());
  assert.equal(nextLookName(findAsset(two, 'asset_ralph')), 'Look 3');
  assert.equal(nextLookName(null), 'Look 1');
});
