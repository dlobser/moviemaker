// node --test frontend/src/project/views.test.js
//
// The views are how the path-based layers read a v2 document. The property
// that matters is parity: hand the old code the views of a migrated project
// and it must do what it did with the v1 project itself. Above all the request
// a generation sends — the composed prompt and the list of input images, in
// slot order — must come out the same, or migrating a project would change
// what its shots generate.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  assetLibraryView, assetView, assignmentsView, galleryView, jobsView, referencesView, scenesView, shotView
} from './views.js';
import { findAsset, findShot, lookFor, mediaByPath } from './selectors.js';
import {
  addLook, addLookImage, archiveMedia, bindMedia, createContext, recordTake, setShotAssetLook, startJob,
  updateJob, updateShot
} from './commands.js';
import { migrateProjectV2 } from '../schema/migrateV2.js';
import { validateProject } from '../schema/validate.js';
import { seededRandom } from '../schema/ids.js';
import { normalizePath } from '../schema/paths.js';
import { FIXED_NOW, PATHS, studioProject } from '../schema/fixtures/v1-studio.js';
import {
  assetInputImages, assetPrimaryImage, assetPromptText, assetShotDescription, composeGenerationPrompt
} from '../promptTags.js';
import { enabledReferencePaths, migrateReferenceState, pruneAssignments, resolveShotReferences } from '../references.js';
import { collectAssetReferences } from '../refResolver.js';

const migrated = (project = studioProject()) => migrateProjectV2(project, { now: () => FIXED_NOW, random: seededRandom(7) }).state;
const ctx = () => createContext({ now: () => FIXED_NOW + 60_000, random: seededRandom(13) });
const norm = (paths) => paths.map(normalizePath);
const idOf = (state, path) => mediaByPath(state, path).id;

/** The v1 project as the v1 loader left it: references migrated, dead edges pruned. */
function v1Loaded() {
  const project = studioProject();
  const refs = migrateReferenceState(project);
  return {
    project,
    scenes: refs.scenes,
    references: refs.references,
    assignments: pruneAssignments(refs.assignments, { references: refs.references, scenes: refs.scenes })
  };
}

// --- shots ---------------------------------------------------------------------------

test('a shot view reads as the v1 shot did: selections, groups and clips as paths', () => {
  const { scenes } = v1Loaded();
  const state = migrated();
  for (const v1 of scenes.flatMap(scene => scene.shots)) {
    const view = shotView(state, findShot(state, v1.id));
    assert.equal(view.selectedImage, v1.selectedImage, `${v1.id} image`);
    assert.equal(view.selectedVideo, v1.selectedVideo, `${v1.id} video`);
    assert.equal(view.lipSyncAudio, v1.lipSyncAudio ?? null, `${v1.id} audio`);
    assert.deepEqual(view.audioRefs, v1.audioRefs, `${v1.id} audio refs`);
    assert.deepEqual(view.videoRefs, v1.videoRefs, `${v1.id} video refs`);
    assert.deepEqual(view.imagePrompts.map(g => g.id), v1.imagePrompts.filter(g => g.outputs.length).map(g => g.id));
    assert.deepEqual(view.videoPrompts.map(g => g.id), v1.videoPrompts.filter(g => g.outputs.length).map(g => g.id));
    for (const field of ['name', 'setup', 'description', 'dialogue', 'notes']) assert.equal(view[field], v1[field]);
  }
});

test('views are cached on what they were built from, and one edit rebuilds one shot', () => {
  const state = migrated();
  const first = scenesView(state);
  assert.equal(scenesView(state), first);
  assert.equal(scenesView({ ...state, jobs: {} }), first, 'a change elsewhere in the document reuses the view');

  const renamed = updateShot(state, 'sh_2', { name: 'Arrival' });
  const next = scenesView(renamed);
  assert.notEqual(next, first);
  assert.equal(next[0].shots[0], first[0].shots[0], 'the untouched shot keeps its view');
  assert.notEqual(next[0].shots[1], first[0].shots[1]);
  assert.equal(next[1], first[1], 'and the untouched scene keeps its own');
  assert.equal(next[0].shots[1].name, 'Arrival');

  const generated = recordTake(state, { shotId: 'sh_3', kind: 'image', path: 'assets/new.png', prompt: 'p', recipe: { rawPrompt: 'p' } }, ctx());
  assert.equal(scenesView(generated)[1].shots[0].selectedImage, 'assets/new.png', 'a new take reaches the view');
});

test('a scene view gives its compiled video as a path', () => {
  const state = migrated();
  assert.equal(scenesView(state)[0].sceneConcatenatedVideo, PATHS.scene1Cut);
  assert.equal(scenesView(state)[1].sceneConcatenatedVideo, null);
});

test('a view is not a document: spreading one back is what the validator catches', () => {
  const state = migrated();
  const leaked = { ...state, scenes: scenesView(state) };
  const codes = new Set(validateProject(leaked).map(problem => problem.code));
  assert.ok(codes.has('legacy-field'));
  assert.ok(codes.has('missing-media'));
});

// --- assets -----------------------------------------------------------------------------

test('an asset view answers the v1 asset helpers exactly as the v1 asset did', () => {
  const { project } = v1Loaded();
  const state = migrated();
  const views = assetLibraryView(state);
  assert.equal(assetLibraryView(state), views, 'cached');
  for (const v1 of project.assetLibrary) {
    const view = views.find(asset => asset.id === v1.id);
    assert.equal(assetPrimaryImage(view), assetPrimaryImage(v1) ? normalizePath(assetPrimaryImage(v1)) : null, `${v1.id} primary`);
    assert.deepEqual(assetInputImages(view), norm(assetInputImages(v1)), `${v1.id} ticked`);
    assert.deepEqual(view.images, norm(v1.images || []), `${v1.id} pool`);
    assert.equal(assetShotDescription(view), assetShotDescription(v1));
    assert.equal(assetPromptText(view), assetPromptText(v1));
    assert.equal(view.imagePrompt, v1.imagePrompt || '');
    for (const field of ['tag', 'type', 'name', 'description', 'imageModel', 'imageResolution', 'applyGlobalPrompts', 'updatedAt']) {
      assert.deepEqual(view[field], v1[field], `${v1.id} ${field}`);
    }
    assert.equal(view.lookId, lookFor(state, v1.id).id);
    assert.equal(view.revision, 1);
  }
});

test('with a shot, each asset is flattened with the look that shot binds', () => {
  let state = migrated();
  const original = lookFor(state, 'asset_ralph');
  state = addLook(state, 'asset_ralph', { id: 'look_wet', name: 'Wet' }, ctx());
  state = addLookImage(state, 'asset_ralph', 'look_wet', idOf(state, PATHS.ralphTurnaround), {}, ctx());
  state = setShotAssetLook(state, 'sh_1', 'asset_ralph', 'look_wet');

  const forShot1 = assetLibraryView(state, 'sh_1').find(a => a.id === 'asset_ralph');
  assert.deepEqual([forShot1.lookId, forShot1.lookName, forShot1.images], ['look_wet', 'Wet', [PATHS.ralphTurnaround]]);
  assert.equal(assetPrimaryImage(forShot1), PATHS.ralphTurnaround);
  const forShot2 = assetLibraryView(state, 'sh_2').find(a => a.id === 'asset_ralph');
  assert.equal(forShot2.lookId, original.id);
  assert.equal(assetLibraryView(state).find(a => a.id === 'asset_ralph').lookId, original.id, 'no shot: the default look');
  assert.equal(assetView(state, findAsset(state, 'asset_car')).primaryImage, null);
});

// --- the board ---------------------------------------------------------------------------

test('the references view is the v1 board, record for record and in its order', () => {
  const { references } = v1Loaded();
  const state = migrated();
  const view = referencesView(state);
  assert.equal(referencesView(state), view, 'cached');
  assert.deepEqual(view.map(ref => ref.path), references.map(ref => ref.path));
  references.forEach((v1, index) => {
    const ref = view[index];
    assert.equal(ref.id, idOf(state, v1.path), 'a reference’s id is its media id');
    for (const field of ['name', 'kind', 'notes', 'assetId', 'source', 'createdAt']) assert.equal(ref[field], v1[field], `${v1.id} ${field}`);
    assert.deepEqual(ref.tags, v1.tags);
  });
});

test('the assignments view is the v1 edge list with media ids for reference ids', () => {
  const { references, assignments } = v1Loaded();
  const state = migrated();
  const mediaOf = new Map(references.map(ref => [ref.id, idOf(state, ref.path)]));
  assert.deepEqual(assignmentsView(state), assignments.map(edge => ({ ...edge, refId: mediaOf.get(edge.refId) })));
});

test('a reference says which looks it belongs to, by pool or by binding', () => {
  const state = migrated();
  const look = lookFor(state, 'asset_ralph');
  const byPath = new Map(referencesView(state).map(ref => [ref.path, ref]));
  assert.deepEqual(byPath.get(PATHS.ralph2).lookLinks.map(l => [l.lookId, l.via]), [[look.id, 'pool']]);
  assert.deepEqual(byPath.get(PATHS.ralphTurnaround).lookLinks.map(l => [l.lookId, l.via, l.enabled]), [[look.id, 'binding', true]]);
  assert.deepEqual(byPath.get(PATHS.rainStyle).lookLinks, []);
  assert.equal(byPath.get(PATHS.rainStyle).assetId, null);
});

// --- what a generation sends ----------------------------------------------------------------

const MODELS = { image: 'atlas:google/nano-banana-pro/edit', video: 'atlas:bytedance/seedance-2.0/reference-to-video' };

test('resolving a shot’s references gives the same paths before and after migration', () => {
  const { scenes, references, assignments } = v1Loaded();
  const state = migrated();
  const views = scenesView(state);
  scenes.forEach((v1Scene, sceneIndex) => v1Scene.shots.forEach((v1Shot, shotIndex) => {
    const before = enabledReferencePaths({ shot: v1Shot, scene: v1Scene, references, assignments });
    const after = enabledReferencePaths({
      shot: views[sceneIndex].shots[shotIndex], scene: views[sceneIndex],
      references: referencesView(state), assignments: assignmentsView(state)
    });
    assert.deepEqual(after, norm(before), v1Shot.id);
    const entries = (args) => resolveShotReferences(args).map(e => [e.ref.path, e.scope, e.inherited, e.role, e.excluded, e.enabled]);
    assert.deepEqual(
      entries({ shot: views[sceneIndex].shots[shotIndex], scene: views[sceneIndex], references: referencesView(state), assignments: assignmentsView(state) }),
      entries({ shot: v1Shot, scene: v1Scene, references, assignments }),
      `${v1Shot.id} entries`
    );
  }));
});

test('every prompt group composes to the same prompt and the same input images after migration', () => {
  const { project, scenes, references, assignments } = v1Loaded();
  const state = migrated();
  const views = scenesView(state);
  let compared = 0;

  scenes.forEach((v1Scene, sceneIndex) => v1Scene.shots.forEach((v1Shot, shotIndex) => {
    const shot = views[sceneIndex].shots[shotIndex];
    for (const type of ['image', 'video']) {
      const field = type === 'image' ? 'imagePrompts' : 'videoPrompts';
      const v1Groups = v1Shot[field].filter(g => g.outputs.length && !String(g.id).startsWith('prompt_sync_'));
      v1Groups.forEach(v1Group => {
        const group = shot[field].find(g => g.id === v1Group.id);
        for (const autoAttachRefs of [true, false]) {
          const common = { prePrompt: project.prePrompt, postPrompt: project.postPrompt, type, modelId: MODELS[type], autoAttachRefs };
          const before = composeGenerationPrompt({
            ...common,
            prompt: v1Group.rawPrompt ?? v1Group.prompt,
            assetLibrary: project.assetLibrary,
            primaryImagePaths: v1Group.primaryImagePaths || [],
            attachTaggedImages: v1Group.attachTaggedImages !== false,
            excludedImagePaths: v1Group.excludedImagePaths || [],
            references, assignments, shot: v1Shot, scene: v1Scene
          });
          const after = composeGenerationPrompt({
            ...common,
            prompt: group.rawPrompt,
            assetLibrary: assetLibraryView(state, shot.id),
            primaryImagePaths: group.primaryImagePaths,
            attachTaggedImages: group.attachTaggedImages,
            excludedImagePaths: group.excludedImagePaths,
            references: referencesView(state), assignments: assignmentsView(state), shot, scene: views[sceneIndex]
          });
          assert.equal(after.prompt, before.prompt, `${v1Group.id} prompt (auto-attach ${autoAttachRefs})`);
          assert.deepEqual(after.inputImagePaths, norm(before.inputImagePaths), `${v1Group.id} inputs (auto-attach ${autoAttachRefs})`);
          assert.deepEqual(after.imageSources.map(s => s.origin), before.imageSources.map(s => s.origin));
          assert.deepEqual(after.missingTags, before.missingTags);
          compared += 1;
        }
      });
    }
  }));
  assert.equal(compared, 8, 'every group with outputs was compared, both ways');

  // And the comparison is not vacuous: the tagged group does send board
  // material. The rain style is absent on purpose: it is assigned to the whole
  // project but held back on this scene, and the nearer scope wins.
  const tagged = views[0].shots[0];
  const sent = composeGenerationPrompt({
    prompt: tagged.imagePrompts[0].rawPrompt, type: 'image', modelId: MODELS.image,
    assetLibrary: assetLibraryView(state, tagged.id), primaryImagePaths: tagged.imagePrompts[0].primaryImagePaths,
    references: referencesView(state), assignments: assignmentsView(state), shot: tagged, scene: views[0]
  });
  assert.deepEqual(sent.inputImagePaths, [PATHS.ralph1, PATHS.ralphTurnaround, PATHS.ralph2, PATHS.alley]);
});

test('an unticked look offers its primary, its pool images on the board, its bound references, then tag matches', () => {
  const project = studioProject();
  project.assetLibrary[0].inputImages = [];
  project.referenceImages.push({ id: 'ref_d', path: 'assets/reference/old_photo.png', name: 'Old photo', kind: 'other', tags: ['ralph'], notes: '', assetId: null, source: 'upload', createdAt: '2026-10-19T00:00:00.000Z' });
  const state = migrated(project);
  const ralph = assetLibraryView(state).find(a => a.id === 'asset_ralph');
  const found = collectAssetReferences({ asset: ralph, references: referencesView(state) });
  assert.deepEqual(found.map(e => [e.path, e.reason]), [
    [PATHS.ralph1, 'primary'],
    [PATHS.ralph2, 'linked'],
    [PATHS.ralphTurnaround, 'bound'],
    ['assets/reference/old_photo.png', 'tag-match']
  ]);
  assert.equal(found[1].refId, idOf(state, PATHS.ralph2));

  // The v1 list for the same asset held the same images; pool images now lead.
  const { references } = (() => { const refs = migrateReferenceState(project); return { references: refs.references }; })();
  const before = collectAssetReferences({ asset: project.assetLibrary[0], references });
  assert.deepEqual(new Set(before.map(e => e.path)), new Set(found.map(e => e.path)));
});

test('a held-back or wrong-operation look binding is not offered, and another look’s artwork never leaks in', () => {
  let state = migrated();
  const look = lookFor(state, 'asset_ralph');
  const ralphOf = (s, shotId = null) => assetLibraryView(s, shotId).find(a => a.id === 'asset_ralph');
  state = { ...state, assetLibrary: state.assetLibrary.map(a => (a.id === 'asset_ralph' ? { ...a, looks: a.looks.map(l => ({ ...l, images: l.images.map(i => ({ ...i, enabled: false })) })) } : a)) };
  const binding = state.bindings.find(b => b.scope === 'asset-look');

  const held = { ...state, bindings: state.bindings.map(b => (b.id === binding.id ? { ...b, enabled: false } : b)) };
  assert.ok(!collectAssetReferences({ asset: ralphOf(held), references: referencesView(held) }).some(e => e.reason === 'bound'));

  const videoOnly = { ...state, bindings: state.bindings.map(b => (b.id === binding.id ? { ...b, operations: ['video'] } : b)) };
  const offered = (operation) => collectAssetReferences({ asset: ralphOf(videoOnly), references: referencesView(videoOnly), operation }).map(e => e.reason);
  assert.ok(!offered('image').includes('bound'));
  assert.ok(offered('video').includes('bound'));

  // A second look with its own artwork, tagged like the asset as generated artwork is.
  let twoLooks = addLook(state, 'asset_ralph', { id: 'look_wet', name: 'Wet' }, ctx());
  twoLooks = addLookImage(twoLooks, 'asset_ralph', 'look_wet', idOf(twoLooks, PATHS.rainStyle), {}, ctx());
  twoLooks = { ...twoLooks, media: { ...twoLooks.media, [idOf(twoLooks, PATHS.rainStyle)]: { ...mediaByPath(twoLooks, PATHS.rainStyle), reference: { ...mediaByPath(twoLooks, PATHS.rainStyle).reference, tags: ['Ralph'] } } } };
  const onDefault = collectAssetReferences({ asset: ralphOf(twoLooks), references: referencesView(twoLooks) });
  assert.ok(!onDefault.some(e => e.path === PATHS.rainStyle), 'the Wet look’s image is not a tag match for the default look');
  const onWet = collectAssetReferences({ asset: ralphOf(setShotAssetLook(twoLooks, 'sh_1', 'asset_ralph', 'look_wet'), 'sh_1'), references: referencesView(twoLooks) });
  assert.deepEqual(onWet.map(e => e.path), [PATHS.rainStyle]);
  assert.equal(look.id, ralphOf(twoLooks).lookId);
});

// --- the gallery and the job log ------------------------------------------------------------------

test('the gallery lists every file of a kind once, newest first, with what made it', () => {
  const { project } = v1Loaded();
  const state = migrated();
  const images = galleryView(state, 'image');
  const videos = galleryView(state, 'video');
  assert.equal(galleryView(state, 'image'), images, 'cached');
  assert.equal(new Set(images.map(i => i.path)).size, images.length);
  for (const v1 of project.imageGallery) assert.ok(images.some(i => i.path === normalizePath(v1.path)), v1.id);
  for (const v1 of project.videoGallery) assert.ok(videos.some(v => v.path === normalizePath(v1.path)), v1.id);
  assert.ok(images.every((entry, index) => index === 0 || String(images[index - 1].createdAt) >= String(entry.createdAt)));
  assert.ok(images.every(i => i.id === idOf(state, i.path)), 'a gallery entry’s id is its media id');
  assert.ok(!videos.some(v => v.path === PATHS.moveUrl), 'an external URL is not a gallery file');

  const generated = images.find(i => i.path === PATHS.shot1Image2);
  assert.equal(generated.prompt, state.takes.out_img_1002.recipe.prompt);
  assert.equal(generated.origin, 'generated');
  assert.equal(images.find(i => i.path === PATHS.ralph2).onBoard, true);

  const hidden = archiveMedia(state, idOf(state, PATHS.crop2));
  assert.ok(!galleryView(hidden, 'image').some(i => i.path === PATHS.crop2));
});

test('the job log reads as the v1 rows did, and new jobs take their place at the top', () => {
  const { project } = v1Loaded();
  const state = migrated();
  const rows = jobsView(state);
  assert.deepEqual(rows.map(r => r.id), project.batchJobs.map(j => j.id));
  project.batchJobs.forEach((v1, index) => {
    const row = rows[index];
    for (const field of ['shotName', 'type', 'model', 'prompt', 'createdAt']) assert.equal(row[field], v1[field], `${v1.id} ${field}`);
    assert.deepEqual(row.taggedAssets, v1.taggedAssets);
    assert.equal(row.shotId, v1.shotId ?? null);
    assert.equal(row.outputPath, v1.outputPath ?? null);
  });
  assert.deepEqual([rows[1].status, rows[1].error], ['failed', 'interrupted by reload']);

  let next = startJob(state, { id: 'job_new', kind: 'concat', label: 'Full film', request: { model: 'ffmpeg (local)', prompt: 'Compile the whole film', settings: { jobType: 'compile' } }, provider: { requestId: 'r_77' } }, ctx());
  next = updateJob(next, 'job_new', { status: 'completed', outputPath: 'assets/final_2.mp4' }, ctx());
  const top = jobsView(next)[0];
  assert.deepEqual(
    [top.id, top.shotName, top.type, top.model, top.status, top.outputPath, top.renderJobId],
    ['job_new', 'Full film', 'compile', 'ffmpeg (local)', 'completed', 'assets/final_2.mp4', 'r_77']
  );
  const bound = bindMedia(next, [idOf(next, PATHS.rainStyle)], [{ scope: 'shot', targetId: 'sh_3' }], {}, ctx());
  assert.equal(jobsView(bound), jobsView(next), 'a change that is not a job reuses the log');
});
