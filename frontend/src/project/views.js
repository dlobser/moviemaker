// Path-shaped views of the v2 document.
//
// The document stores ids: a shot's selection is a take, a look's pool is a
// list of media, a binding names media. A great deal of the app does not want
// ids. It wants the file to draw, the list of files to send, the prompt group
// to reload — prompt composition, the pickers, the reference panel and every
// thumbnail think in paths, and rightly: a provider is sent a file.
//
// So reads go through here. Each view is derived from the document and never
// stored; the document stays the only truth, and a view can be thrown away
// and rebuilt at any time. They are deliberately the shapes those layers
// already understood:
//
//   shotView        a shot with `selectedImage`/`selectedVideo` paths, its
//                   takes as prompt groups, and its audio and reference clips
//                   as paths
//   assetView       an asset flattened with one of its looks: `images`,
//                   `primaryImage`, `inputImages` as paths, the look's
//                   `shotDescription` and artwork prompt beside the asset's
//                   own fields
//   referencesView  the board: media that carry a reference facet, with the
//                   asset and looks each belongs to
//   assignmentsView the bindings on projects, scenes and shots
//   galleryView     every file of a kind, newest first
//   jobsView        the job log, newest first
//
// A view is for reading. Nothing here may be written back: a view object
// spread into the document would put paths where ids belong, which is what
// the validator's `legacy-field` and `missing-media` checks exist to catch.
// Writes go through project/commands.js, by id.
//
// Views are cached on the identity of what they were built from, so a
// keystroke in one shot's text rebuilds that shot's view and reuses the rest.

import {
  boardMedia, groupsForShot, lookFor, mediaById, mediaPath, selectedPath, takeById
} from './selectors.js';

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);

/** Remember the last result for one set of argument identities. */
function memoLast(compute) {
  let lastArgs = null;
  let lastValue;
  return (...args) => {
    if (lastArgs && lastArgs.length === args.length && lastArgs.every((arg, index) => arg === args[index])) {
      return lastValue;
    }
    lastValue = compute(...args);
    lastArgs = args;
    return lastValue;
  };
}

// --- shots and scenes ---------------------------------------------------------------

const shotViewCache = new WeakMap(); // shot -> { takes, media, view }

/**
 * One shot as the path-based layers read it. The shot's own fields come
 * through untouched, except those that hold media ids in the document
 * (`lipSyncAudio`, `audioRefs`, `videoRefs`, `firstFrame`, `lastFrame`), which are given as paths and
 * URLs here.
 */
export function shotView(state, shot) {
  if (!isObject(shot)) return shot;
  const cached = shotViewCache.get(shot);
  if (cached && cached.takes === state.takes && cached.media === state.media) return cached.view;

  const paths = (ids) => list(ids).map(id => mediaPath(state, id) ?? id).filter(Boolean);
  const view = {
    ...shot,
    selectedImage: selectedPath(state, shot.id, 'image'),
    selectedVideo: selectedPath(state, shot.id, 'video'),
    imagePrompts: groupsForShot(state, shot.id, 'image'),
    videoPrompts: groupsForShot(state, shot.id, 'video'),
    lipSyncAudio: mediaPath(state, shot.lipSyncAudio),
    audioRefs: paths(shot.audioRefs),
    videoRefs: paths(shot.videoRefs),
    firstFrame: mediaPath(state, shot.firstFrame),
    lastFrame: mediaPath(state, shot.lastFrame)
  };
  shotViewCache.set(shot, { takes: state.takes, media: state.media, view });
  return view;
}

const sceneViewCache = new WeakMap(); // scene -> { takes, media, view }

function sceneView(state, scene) {
  if (!isObject(scene)) return scene;
  const cached = sceneViewCache.get(scene);
  if (cached && cached.takes === state.takes && cached.media === state.media) return cached.view;
  const view = {
    ...scene,
    sceneConcatenatedVideo: mediaPath(state, scene.sceneConcatenatedVideo),
    shots: list(scene.shots).map(shot => shotView(state, shot))
  };
  sceneViewCache.set(scene, { takes: state.takes, media: state.media, view });
  return view;
}

const buildScenesView = memoLast((scenes, takes, media) => (
  list(scenes).map(scene => sceneView({ scenes, takes, media }, scene))
));

/** Every scene, with its shots as views and its compiled video as a path. */
export function scenesView(state) {
  return buildScenesView(state?.scenes, state?.takes, state?.media);
}

// --- assets ----------------------------------------------------------------------------

const assetViewCache = new WeakMap(); // look -> { asset, media, view }

/**
 * An asset as one shot sees it: the asset's own fields, flattened with the
 * fields of `look` (its default look when none is given).
 *
 * `images`, `primaryImage` and `inputImages` are paths; `primaryImage` is
 * null when the look has flagged none, and `assetPrimaryImage` then falls
 * back to the first image exactly as it always did. `lookId`, `lookName` and
 * `revision` say which look this is, so a generation can stamp what it used.
 */
export function assetView(state, asset, look = null) {
  if (!isObject(asset)) return asset;
  const chosen = look || list(asset.looks).find(entry => entry?.id === asset.defaultLookId) || list(asset.looks)[0] || null;
  if (!chosen) {
    return { ...asset, lookId: null, lookName: '', revision: 1, shotDescription: '', imagePrompt: '', images: [], primaryImage: null, inputImages: [] };
  }
  const cached = assetViewCache.get(chosen);
  if (cached && cached.asset === asset && cached.media === state.media) return cached.view;

  const images = list(chosen.images)
    .map(image => ({ ...image, path: mediaPath(state, image?.mediaId) }))
    .filter(image => image.path);
  const view = {
    ...asset,
    lookId: chosen.id,
    lookName: chosen.name || 'Default',
    revision: Number.isInteger(chosen.revision) ? chosen.revision : 1,
    lookUpdatedAt: chosen.updatedAt ?? null,
    shotDescription: chosen.shotDescription || '',
    imagePrompt: chosen.prompt || '',
    images: images.map(image => image.path),
    primaryImage: images.find(image => image.primary)?.path ?? null,
    inputImages: images.filter(image => image.enabled).map(image => image.path),
    imageViews: Object.fromEntries(images.filter(image => image.view).map(image => [image.path, image.view]))
  };
  assetViewCache.set(chosen, { asset, media: state.media, view });
  return view;
}

const buildLibraryView = memoLast((assetLibrary, media) => (
  list(assetLibrary).map(asset => assetView({ assetLibrary, media }, asset))
));

/**
 * The asset library as flattened views. With a `shotId`, each asset is
 * flattened with the look that shot binds (`shot.assetLooks`), which is what
 * a generation for that shot must compose with; without one, with each
 * asset's default look.
 */
export function assetLibraryView(state, shotId = null) {
  if (!shotId) return buildLibraryView(state?.assetLibrary, state?.media);
  return list(state?.assetLibrary).map(asset => assetView(state, asset, lookFor(state, asset.id, shotId)));
}

// --- the reference board ------------------------------------------------------------------

const buildLookLinks = memoLast((assetLibrary, bindings) => {
  const links = new Map(); // mediaId -> [{ lookId, assetId, via, order, enabled, operations }]
  const add = (mediaId, link) => {
    if (!mediaId) return;
    if (!links.has(mediaId)) links.set(mediaId, []);
    links.get(mediaId).push(link);
  };
  const assetOfLook = new Map();
  for (const asset of list(assetLibrary)) {
    for (const look of list(asset?.looks)) {
      assetOfLook.set(look?.id, asset.id);
      list(look?.images).forEach((image, index) => add(image?.mediaId, {
        lookId: look.id, assetId: asset.id, via: 'pool', order: index, enabled: true, operations: null
      }));
    }
  }
  for (const binding of list(bindings)) {
    if (binding?.scope !== 'asset-look' || !assetOfLook.has(binding.targetId)) continue;
    add(binding.mediaId, {
      lookId: binding.targetId,
      assetId: assetOfLook.get(binding.targetId),
      via: 'binding',
      order: binding.order ?? 0,
      enabled: binding.enabled !== false,
      operations: Array.isArray(binding.operations) ? binding.operations : null,
      bindingId: binding.id
    });
  }
  return links;
});

const SOURCE_BY_ORIGIN = { imported: 'upload', generated: 'generated' };

const buildReferencesView = memoLast((media, assetLibrary, bindings) => {
  const state = { media, assetLibrary, bindings };
  const links = buildLookLinks(assetLibrary, bindings);
  return boardMedia(state).map(record => {
    const lookLinks = links.get(record.id) || [];
    // A reference belongs to one asset, as it did in v1: the one it is bound
    // to if any, else the first whose pool holds it.
    const owner = lookLinks.find(link => link.via === 'binding') || lookLinks[0] || null;
    return {
      id: record.id,
      mediaId: record.id,
      path: record.path,
      name: record.name || 'Untitled',
      kind: record.reference.category || 'other',
      tags: list(record.reference.tags),
      notes: record.reference.notes || '',
      assetId: owner?.assetId ?? null,
      source: SOURCE_BY_ORIGIN[record.origin?.type] || 'project',
      createdAt: record.reference.addedAt || record.createdAt || null,
      lookLinks
    };
  });
});

/**
 * The reference board, in board order, in the record shape the reference
 * panel and the resolver read. A reference's id is its media id.
 */
export function referencesView(state) {
  return buildReferencesView(state?.media, state?.assetLibrary, state?.bindings);
}

const buildAssignmentsView = memoLast((bindings) => list(bindings)
  .filter(binding => binding && binding.scope !== 'asset-look')
  .map(binding => ({
    id: binding.id,
    refId: binding.mediaId,
    scope: binding.scope,
    targetId: binding.scope === 'project' ? null : binding.targetId,
    role: binding.role,
    enabled: binding.enabled !== false,
    order: Number.isFinite(binding.order) ? binding.order : 0
  })));

/** The bindings on projects, scenes and shots, as the edges `references.js` resolves. */
export function assignmentsView(state) {
  return buildAssignmentsView(state?.bindings);
}

// --- the gallery ----------------------------------------------------------------------------

const buildGallery = (media, takes, kind) => Object.values(isObject(media) ? media : {})
  .filter(record => isObject(record) && record.kind === kind && !record.archived && !record.external)
  .map((record, index) => ({ record, index }))
  .sort((a, b) => String(b.record.createdAt || '').localeCompare(String(a.record.createdAt || '')) || b.index - a.index)
  .map(({ record }) => {
    const take = isObject(takes) ? takes[record.origin?.takeId] : null;
    return {
      id: record.id,
      mediaId: record.id,
      path: record.path,
      prompt: take?.recipe?.prompt || record.notes || '',
      name: record.name || '',
      createdAt: record.createdAt || null,
      origin: record.origin?.type || 'unknown',
      onBoard: Boolean(record.reference)
    };
  });

// One cache per kind: the image and video galleries are asked for side by side.
const galleryBuilders = new Map();

/**
 * Every file of one kind the document knows, newest first, as gallery
 * entries. An entry's id is its media id. Archived files and external URLs
 * are left out.
 */
export function galleryView(state, kind) {
  if (!galleryBuilders.has(kind)) {
    galleryBuilders.set(kind, memoLast((media, takes) => buildGallery(media, takes, kind)));
  }
  return galleryBuilders.get(kind)(state?.media, state?.takes);
}

// --- jobs --------------------------------------------------------------------------------------

const V1_TYPE_BY_KIND = { concat: 'compile' };

const buildJobsView = memoLast((jobs, media, scenes) => {
  const state = { jobs, media, scenes };
  const shotNames = new Map(list(scenes).flatMap(scene => list(scene?.shots)).map(shot => [shot?.id, shot?.name]));
  return Object.values(isObject(jobs) ? jobs : {}).filter(isObject).map(job => ({
    id: job.id,
    kind: job.kind,
    shotId: job.target?.shotId ?? null,
    assetId: job.target?.assetId ?? null,
    shotName: job.label ?? job.legacy?.shotName ?? shotNames.get(job.target?.shotId) ?? '',
    type: job.legacy?.type || job.request?.settings?.jobType || V1_TYPE_BY_KIND[job.kind] || job.kind,
    model: job.request?.model ?? null,
    prompt: job.request?.prompt ?? '',
    taggedAssets: list(job.legacy?.taggedAssets ?? job.request?.settings?.taggedAssets),
    status: job.status,
    createdAt: job.submittedAt ?? null,
    error: job.error?.message ?? null,
    outputPath: mediaPath(state, job.resultMediaId),
    renderJobId: job.provider?.requestId ?? null,
    progress: typeof job.progress === 'number' ? job.progress : null,
    resultTakeId: job.resultTakeId ?? null,
    cost: job.cost || null
  }));
});

/** The job log, newest first, in the row shape the Batch Manager draws. */
export function jobsView(state) {
  return buildJobsView(state?.jobs, state?.media, state?.scenes);
}

// --- lookups the views make convenient --------------------------------------------------------------

/** The take behind an output row of a group view, or behind a shot's selection. */
export function takeForOutput(state, output) {
  return takeById(state, output?.takeId) || null;
}

/** The media record a view entry (reference, gallery item) stands for. */
export function mediaForEntry(state, entry) {
  return mediaById(state, entry?.mediaId || entry?.id) || null;
}
