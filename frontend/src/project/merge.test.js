// node --test frontend/src/project/merge.test.js
//
// An import joins two documents that were made apart. What has to hold: the
// result is a sound document, nothing the project had is clobbered, files are
// joined on path rather than duplicated, and every pointer follows an id that
// had to be renamed.

import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeProject } from './merge.js';
import { createContext, selectTake, upsertAsset } from './commands.js';
import { bindingsFor, findAsset, findShot, groupsForShot, lookFor, mediaByPath, selectedPath } from './selectors.js';
import { migrateProjectV2 } from '../schema/migrateV2.js';
import { validateProject } from '../schema/validate.js';
import { seededRandom } from '../schema/ids.js';
import { normalizeImportedShotList } from '../shotListImport.js';
import { FIXED_NOW, PATHS, studioProject } from '../schema/fixtures/v1-studio.js';

const migrate = (v1, seed = 7) => migrateProjectV2(v1, { now: () => FIXED_NOW, random: seededRandom(seed) }).state;
const studio = () => migrate(studioProject());
const ctx = () => createContext({ now: () => FIXED_NOW + 60_000, random: seededRandom(17) });
const sound = (state) => assert.deepEqual(validateProject(state), []);
const shotIds = (state) => state.scenes.flatMap(scene => scene.shots.map(shot => shot.id));

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** A second, unrelated v1 project that happens to share one file and one tag with the studio fixture. */
const otherProject = () => ({
  scenes: [{
    id: 'sc_1',                                   // collides with the studio's scene id
    name: 'Harbour',
    number: 1,
    shots: [{
      id: 'sh_1',                                 // and with its shot id
      name: 'Dock',
      description: '<Ralph> at the dock',
      selectedImage: 'assets/other/dock_v02.png',
      selectedVideo: null,
      lipSyncAudio: null,
      audioRefs: [],
      videoRefs: [],
      imagePrompts: [{
        id: 'prompt_img_1',
        rawPrompt: '<Ralph> at the dock',
        model: 'fal-ai/flux/dev',
        resolution: '16:9',
        primaryImagePaths: [PATHS.ralph1],
        prompt: 'Ralph at the dock',
        inputImagePaths: [PATHS.ralph1],
        outputs: [
          { id: 'out_img_1001', path: 'assets/other/dock_v01.png', name: 'Dock 1', createdAt: '2026-09-01T10:00:00.000Z' },
          { id: 'out_img_9002', path: 'assets/other/dock_v02.png', name: 'Dock 2', createdAt: '2026-09-01T10:05:00.000Z' }
        ]
      }],
      videoPrompts: []
    }]
  }],
  imageGallery: [],
  videoGallery: [],
  referenceImages: [
    { id: 'ref_x', path: 'assets/other/harbour_mood.png', name: 'Harbour mood', kind: 'style', tags: [], notes: '', assetId: null, source: 'upload', createdAt: '2026-09-01T09:00:00.000Z' },
    { id: 'ref_y', path: PATHS.rainStyle, name: 'Rain, their copy', kind: 'lighting', tags: [], notes: '', assetId: null, source: 'upload', createdAt: '2026-09-01T09:01:00.000Z' }
  ],
  refAssignments: [
    { id: 'edge_1', refId: 'ref_x', scope: 'shot', targetId: 'sh_1', role: 'style', enabled: true, order: 0 },
    { id: 'edge_9', refId: 'ref_y', scope: 'project', targetId: null, role: 'style', enabled: true, order: 0 }
  ],
  assetLibrary: [
    { id: 'asset_r', tag: 'ralph', type: 'character', name: 'Ralph (theirs)', description: 'their description', images: ['assets/other/ralph_theirs.png'], primaryImage: 'assets/other/ralph_theirs.png', inputImages: [] },
    { id: 'asset_car', tag: 'Car', type: 'vehicle', name: 'A car', description: '', shotDescription: 'a dented hover-car, blue', images: ['assets/other/car.png'], primaryImage: 'assets/other/car.png', inputImages: ['assets/other/car.png'] },
    { id: 'asset_boat', tag: 'Boat', type: 'prop', name: 'The Boat', description: 'a tug', images: [], primaryImage: null, inputImages: [] }
  ],
  edit: {
    version: 1,
    video: [{ id: 'vc_1', source: { kind: 'shot', shotId: 'sh_1' }, start: 0, in: 0, out: 2, boundTo: 'assets/other/dock_v02.png' }],
    audio: [],
    bin: [{ id: 'bin_1', path: 'assets/other/sting.mp3', name: 'Sting', type: 'audio' }],
    durations: { 'assets/other/dock_v02.png': { isImage: true } }
  },
  concatenatedVideo: 'assets/other/cut.mp4'
});
const other = () => migrate(otherProject(), 23);

// --- appending ---------------------------------------------------------------------------

test('appending another project keeps both, renaming every id that was taken', () => {
  const base = deepFreeze(studio());
  const { state, summary } = mergeProject(base, deepFreeze(other()), { mode: 'append' }, ctx());
  sound(state);

  assert.equal(state.scenes.length, 3);
  assert.deepEqual(state.scenes.map(s => s.number), [1, 2, 3]);
  assert.equal(new Set(shotIds(state)).size, 4, 'no two shots share an id');
  assert.deepEqual(shotIds(state).slice(0, 3), ['sh_1', 'sh_2', 'sh_3'], 'the project’s own ids are untouched');
  assert.equal(state.scenes[2].name, 'Harbour');
  assert.notEqual(state.scenes[2].id, 'sc_1');

  const dock = state.scenes[2].shots[0];
  assert.notEqual(dock.id, 'sh_1');
  assert.equal(selectedPath(state, dock.id, 'image'), 'assets/other/dock_v02.png');
  assert.equal(selectedPath(state, 'sh_1', 'image'), PATHS.shot1Image2, 'the original shot still shows its own take');
  const [group] = groupsForShot(state, dock.id, 'image');
  assert.deepEqual(group.outputs.map(o => o.path), ['assets/other/dock_v01.png', 'assets/other/dock_v02.png']);
  assert.notEqual(group.outputs[0].takeId, 'out_img_1001', 'a colliding take id was renamed');
  assert.equal(group.outputs[1].takeId, 'out_img_9002', 'a free one was kept');
  assert.deepEqual(group.primaryImagePaths, [PATHS.ralph1]);
  assert.equal(state.takes[group.outputs[0].takeId].owner.shotId, dock.id);
  assert.equal(state.takes.out_img_1001.owner.shotId, 'sh_1');

  assert.deepEqual(
    [summary.scenes, summary.shots, summary.takes, summary.assetsAdded, summary.assetsMerged],
    [1, 1, 2, 1, 2]
  );
  assert.ok(summary.remapped >= 3);
});

test('a file both projects know is one record, and keeps the project’s own', () => {
  const base = studio();
  const { state, summary } = mergeProject(base, other(), { mode: 'append' }, ctx());
  const paths = Object.values(state.media).map(record => record.path.toLowerCase());
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(mediaByPath(state, PATHS.ralph1).id, mediaByPath(base, PATHS.ralph1).id);
  assert.equal(mediaByPath(state, PATHS.rainStyle).name, 'Rain style', 'the project’s name for it stands');
  assert.equal(mediaByPath(state, PATHS.rainStyle).reference.category, 'style', 'and its board entry');
  assert.ok(summary.mediaJoined >= 2);
  assert.ok(mediaByPath(state, 'assets/other/dock_v01.png'));
  assert.equal(mediaByPath(state, 'assets/other/dock_v02.png').origin.takeId, 'out_img_9002');
  const renamed = groupsForShot(state, state.scenes[2].shots[0].id, 'image')[0].outputs[0].takeId;
  assert.equal(mediaByPath(state, 'assets/other/dock_v01.png').origin.takeId, renamed, 'a file follows its maker to the new id');
});

test('assets join on tag: local images are never clobbered, gaps are filled, new tags are added', () => {
  const base = studio();
  const { state } = mergeProject(base, other(), { mode: 'append' }, ctx());
  assert.deepEqual(state.assetLibrary.map(a => a.tag), ['Ralph', 'Alley', 'Car', 'Boat']);

  const ralph = findAsset(state, 'asset_ralph');
  assert.deepEqual([ralph.name, ralph.description], ['Ralph', 'A tired maintenance robot with one cracked eye.']);
  assert.deepEqual(lookFor(state, 'asset_ralph').images, lookFor(base, 'asset_ralph').images);
  assert.equal(lookFor(state, 'asset_ralph').revision, 1, 'nothing a shot sees moved');

  const car = findAsset(state, 'asset_car');
  assert.equal(car.description, 'a dented hover-car', 'the project’s own text stands');
  const carLook = lookFor(state, 'asset_car');
  assert.deepEqual(carLook.images.map(i => [state.media[i.mediaId].path, i.primary, i.enabled]), [['assets/other/car.png', true, true]]);
  assert.equal(carLook.shotDescription, 'a dented hover-car, blue');
  assert.deepEqual([carLook.revision, carLook.history[0].fields], [2, ['shotDescription', 'images', 'primary']]);

  const boat = state.assetLibrary[3];
  assert.deepEqual([boat.name, boat.looks.length, boat.defaultLookId], ['The Boat', 1, boat.looks[0].id]);

  // The incoming shot tagged <Ralph>; its take's stamp now names the project's Ralph.
  const dockTake = Object.values(state.takes).find(t => t.id === 'out_img_9002');
  assert.equal(dockTake.assetRevisions, null, 'that group had no snapshot, so there is nothing to rename');
});

test('board entries and bindings come along, rewritten to the ids they have here', () => {
  const base = studio();
  const { state, summary } = mergeProject(base, other(), { mode: 'append' }, ctx());
  const dock = state.scenes[2].shots[0];
  const mood = mediaByPath(state, 'assets/other/harbour_mood.png');
  assert.equal(mood.reference.category, 'style');
  assert.ok(mood.reference.order > mediaByPath(state, PATHS.rainStyle).reference.order, 'new entries go after the board’s own');
  assert.deepEqual(bindingsFor(state, 'shot', dock.id).map(b => b.mediaId), [mood.id]);
  assert.notEqual(bindingsFor(state, 'shot', dock.id)[0].id, 'edge_1', 'a taken binding id was renamed');
  assert.equal(bindingsFor(state, 'project').length, 1, 'the rain style was already assigned to the project');
  assert.equal(summary.bindings, 1);
  assert.equal(state.bindings.length, base.bindings.length + 1);
});

// --- replacing -----------------------------------------------------------------------------

test('replacing drops the project’s scenes and what only they owned, and keeps its files and assets', () => {
  const base = studio();
  const { state } = mergeProject(base, other(), { mode: 'replace' }, ctx());
  sound(state);
  assert.deepEqual(state.scenes.map(s => s.name), ['Harbour']);
  assert.deepEqual(state.scenes[0].shots.map(s => s.id), ['sh_1'], 'with the old shots gone, the incoming ids are free');
  assert.equal(state.takes.out_vid_2002, undefined, 'the old shot’s takes went with it');
  assert.equal(state.takes.out_img_1001.owner.shotId, 'sh_1');
  assert.equal(state.media[state.takes.out_img_1001.mediaId].path, 'assets/other/dock_v01.png');
  assert.ok(mediaByPath(state, PATHS.shot1Video2), 'the files it made are still in the library');
  assert.equal(mediaByPath(state, PATHS.shot1Video2).origin.takeId, null);
  assert.ok(findAsset(state, 'asset_alley'), 'assets are the project’s, not its scenes’');
  assert.ok(!state.bindings.some(b => b.scope === 'shot' && b.targetId === 'sh_1' && b.mediaId === mediaByPath(state, PATHS.ralphTurnaround).id));
  assert.equal(state.edit, base.edit, 'a shot-list import leaves the edit alone');
  assert.equal(state.concatenatedVideo, base.concatenatedVideo);
  assert.deepEqual(Object.keys(state.jobs), Object.keys(base.jobs));
});

test('a whole-project import also brings its edit and compiled video, re-keyed', () => {
  const base = studio();
  const { state } = mergeProject(base, other(), { mode: 'replace', full: true }, ctx());
  sound(state);
  const dockMedia = mediaByPath(state, 'assets/other/dock_v02.png').id;
  assert.equal(state.edit.version, 2);
  assert.deepEqual(state.edit.video.map(c => [c.source, c.boundTo]), [[{ kind: 'shot', shotId: 'sh_1' }, { mediaId: dockMedia }]]);
  assert.deepEqual(state.edit.bin.map(i => state.media[i.mediaId].path), ['assets/other/sting.mp3']);
  assert.deepEqual(Object.keys(state.edit.durations), [dockMedia]);
  assert.equal(state.media[state.concatenatedVideo].path, 'assets/other/cut.mp4');

  // Appended whole: clip ids that are taken are renamed and follow clips follow the renamed shot.
  const appended = mergeProject(base, other(), { mode: 'append', full: true }, ctx()).state;
  sound(appended);
  const dock = appended.scenes[2].shots[0];
  assert.deepEqual(appended.edit.video[0].source, { kind: 'shot', shotId: dock.id });
  assert.notEqual(appended.edit.video[0].id, 'vc_1');
});

// --- the shapes the app imports ---------------------------------------------------------------

test('a shot list written by an assistant is normalised, migrated and appended', () => {
  const document = {
    project: { name: 'Pilot' },
    assets: [
      { tag: 'Ralph', type: 'character', name: 'Ralph', description: 'ignored: the project has its own' },
      { tag: 'Drone', type: 'prop', description: 'a survey drone' }
    ],
    scenes: [{
      name: 'Rooftop',
      shots: [
        { name: 'Wide', description: '<Drone> rises over the roof', imagePrompt: 'wide shot, <Drone> rising', videoPrompt: 'slow rise' },
        { name: 'Close', description: '<Ralph> looks up' }
      ]
    }]
  };
  const normalised = normalizeImportedShotList(document);
  const incoming = migrate({ scenes: normalised.scenes, assetLibrary: normalised.assets }, 31);
  const base = studio();
  const { state, summary } = mergeProject(base, incoming, { mode: 'append' }, ctx());
  sound(state);

  assert.deepEqual([summary.scenes, summary.shots, summary.assetsAdded, summary.assetsMerged, summary.takes], [1, 2, 1, 1, 0]);
  const [wide, close] = state.scenes[2].shots;
  assert.deepEqual([wide.name, wide.draftImagePrompt, wide.draftVideoPrompt], ['Wide', 'wide shot, <Drone> rising', 'slow rise']);
  assert.deepEqual([wide.selection, close.selection], [{ image: null, video: null }, { image: null, video: null }]);
  assert.deepEqual(wide.assetLooks, {});
  assert.equal(state.assetLibrary.at(-1).tag, 'Drone');
  assert.equal(findAsset(state, 'asset_ralph').description, 'A tired maintenance robot with one cracked eye.');
});

test('importing a project into itself changes nothing but what it adds', () => {
  const base = studio();
  const selected = selectTake(base, 'sh_1', 'image', 'out_img_1001', ctx());
  const { state, summary } = mergeProject(selected, studio(), { mode: 'append' }, ctx());
  sound(state);
  assert.equal(summary.mediaAdded, 0, 'every file was already known');
  assert.equal(Object.keys(state.media).length, Object.keys(base.media).length);
  assert.equal(Object.keys(state.takes).length, Object.keys(base.takes).length * 2);
  assert.equal(findShot(state, 'sh_1').selection.image, 'out_img_1001', 'the project’s own choice stands');
  const copy = state.scenes[2].shots[0];
  assert.equal(selectedPath(state, copy.id, 'image'), PATHS.shot1Image2, 'the copy shows what the incoming one showed');
  assert.equal(mediaByPath(state, PATHS.shot1Image2).origin.takeId, 'out_img_1002', 'a file keeps the maker the project knew');
  assert.equal(state.assetLibrary.length, base.assetLibrary.length);
});

test('a shot bound to a look other than the default keeps that choice across an import', () => {
  let incoming = studio();
  incoming = upsertAsset(incoming, { tag: 'Sky', images: ['assets/sky_day.png'] }, ctx());
  const sky = incoming.assetLibrary.at(-1);
  incoming = {
    ...incoming,
    assetLibrary: incoming.assetLibrary.map(a => (a.id === sky.id ? { ...a, looks: [...a.looks, { ...a.looks[0], id: 'look_night', name: 'Night', images: [] }] } : a)),
    scenes: incoming.scenes.map(scene => ({ ...scene, shots: scene.shots.map(shot => (shot.id === 'sh_3' ? { ...shot, assetLooks: { [sky.id]: 'look_night' } } : shot)) }))
  };
  sound(incoming);
  const { state } = mergeProject(other(), incoming, { mode: 'append' }, ctx());
  sound(state);
  const shot = state.scenes.flatMap(s => s.shots).find(s => s.name === 'Shot 3');
  const merged = state.assetLibrary.find(a => a.tag === 'Sky');
  assert.deepEqual(shot.assetLooks, { [merged.id]: 'look_night' });
  assert.equal(lookFor(state, merged.id, shot.id).name, 'Night');
});
