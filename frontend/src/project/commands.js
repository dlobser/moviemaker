// Writes over the v2 document (SCHEMA_V2.md §6 step 3).
//
// Every function here takes a document and returns the next one. Nothing is
// mutated, unchanged branches keep their identity (so whole-state undo still
// shares them), and a command that has nothing to do hands back the document
// it was given. The interface, the batch runners and, later, the MCP tools all
// go through these, so a click and a tool call produce the same record.
//
// The app still thinks in paths wherever it talks to a provider or draws a
// thumbnail, so the commands that record something take paths and file them
// as media themselves: one place decides what a path's media record is.
//
// What a command will not do is edit a take's recipe, inputs, asset revisions
// or provider fields. Those are written once, by `recordTake`. A changed
// recipe is a new take.

import { createIdMinter } from '../schema/ids.js';
import { groupSignature } from '../schema/groupKey.js';
import { isExternalPath, mediaKindFromPath, normalizePath, pathKey } from '../schema/paths.js';
import { basename } from '../shared/assetPaths.js';
import { findAsset, findShot, groupsForShot, mediaById, mediaByPath, takeById } from './selectors.js';

export const SELECTION_LOG_LIMIT = 20;
export const LOOK_HISTORY_LIMIT = 20;
export const JOB_LIMIT = 500;
export const RUN_LIMIT = 20;

const REFERENCE_CATEGORIES = ['character', 'style', 'scenery', 'prop', 'wardrobe', 'lighting', 'other'];
const BINDING_SCOPES = ['project', 'scene', 'shot', 'asset-look'];
const BINDING_ROLES = ['style', 'subject', 'composition'];
const JOB_KINDS = ['image', 'video', 'lipsync', 'llm', 'render', 'concat', 'export'];
const JOB_STATUSES = ['queued', 'running', 'waiting-provider', 'completed', 'failed', 'cancelled', 'uncertain'];
const JOB_OPEN = ['queued', 'running', 'waiting-provider'];
const LOOK_VIEWS = ['front', 'profile', 'rear', 'closeup', 'expression', 'costume', 'material', 'detail'];

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === 'string' ? value : '');

const unknownOrigin = () => ({ type: 'unknown', takeId: null, sourceMediaId: null, atSec: null, note: null });
const nullProvider = () => ({ requestId: null, seed: null, modelVersion: null, endpoint: null });

// --- context: the clock and the id source ---------------------------------------

const sharedMinter = createIdMinter();

/**
 * A clock and an id source for a run of commands. Tests build one with a fixed
 * `now` and a seeded `random`; the app uses the default.
 */
export function createContext({ now = () => Date.now(), random = Math.random, ids = null } = {}) {
  return { now, ids: ids || createIdMinter({ now, random }) };
}

function context(ctx) {
  const now = typeof ctx?.now === 'function' ? ctx.now : () => Date.now();
  const ids = ctx?.ids || sharedMinter;
  return { now, ids, at: () => new Date(now()).toISOString() };
}

function mintFree(c, prefix, taken) {
  let id = c.ids.mint(prefix);
  for (let guard = 0; taken(id) && guard < 1000; guard += 1) id = c.ids.mint(prefix);
  return id;
}

/** A fresh id that no record in `state` carries. For callers that need the id before the command runs. */
export function newId(state, prefix, ctx) {
  const c = context(ctx);
  return mintFree(c, prefix, id => idTaken(state, id));
}

function idTaken(state, id) {
  if (state?.media?.[id] || state?.takes?.[id] || state?.jobs?.[id]) return true;
  if (list(state?.bindings).some(binding => binding?.id === id)) return true;
  if (list(state?.runs).some(run => run?.id === id)) return true;
  for (const scene of list(state?.scenes)) {
    if (scene?.id === id) return true;
    if (list(scene?.shots).some(shot => shot?.id === id)) return true;
  }
  for (const asset of list(state?.assetLibrary)) {
    if (asset?.id === id) return true;
    if (list(asset?.looks).some(look => look?.id === id)) return true;
  }
  return false;
}

// --- small structural helpers -----------------------------------------------------

function mapShot(state, shotId, update) {
  let changed = false;
  const scenes = list(state.scenes).map(scene => {
    const shots = list(scene.shots);
    const index = shots.findIndex(shot => shot?.id === shotId);
    if (index < 0) return scene;
    const next = update(shots[index], scene);
    if (next === shots[index]) return scene;
    changed = true;
    const copy = [...shots];
    copy[index] = next;
    return { ...scene, shots: copy };
  });
  return changed ? { ...state, scenes } : state;
}

function mapAllShots(state, update) {
  let changed = false;
  const scenes = list(state.scenes).map(scene => {
    let sceneChanged = false;
    const shots = list(scene.shots).map(shot => {
      const next = update(shot, scene);
      if (next !== shot) sceneChanged = true;
      return next;
    });
    if (!sceneChanged) return scene;
    changed = true;
    return { ...scene, shots };
  });
  return changed ? { ...state, scenes } : state;
}

function mapAsset(state, assetId, update) {
  const assets = list(state.assetLibrary);
  const index = assets.findIndex(asset => asset?.id === assetId);
  if (index < 0) return state;
  const next = update(assets[index]);
  if (next === assets[index]) return state;
  const copy = [...assets];
  copy[index] = next;
  return { ...state, assetLibrary: copy };
}

function mapLook(asset, lookId, update) {
  const looks = list(asset.looks);
  const index = looks.findIndex(look => look?.id === lookId);
  if (index < 0) return asset;
  const next = update(looks[index]);
  if (next === looks[index]) return asset;
  const copy = [...looks];
  copy[index] = next;
  return { ...asset, looks: copy };
}

const setMedia = (state, record) => ({ ...state, media: { ...(state.media || {}), [record.id]: record } });
const setTake = (state, take) => ({ ...state, takes: { ...(state.takes || {}), [take.id]: take } });

// --- factories ---------------------------------------------------------------------

/** A v2 shot with every field the app reads, ready to be placed in a scene. */
export function createShot(overrides = {}, ctx) {
  const c = context(ctx);
  return {
    id: c.ids.mint('shot'),
    name: '',
    setup: '',
    description: '',
    dialogue: '',
    notes: '',
    draftImagePrompt: '',
    draftVideoPrompt: '',
    selection: { image: null, video: null },
    selectionLog: [],
    lipSyncAudio: null,
    audioRefs: [],
    videoRefs: [],
    // The frames a video generation starts and ends on. A null first frame
    // means the shot's selected image, which is what always animated.
    firstFrame: null,
    lastFrame: null,
    refExclusions: [],
    assetLooks: {},
    ...overrides
  };
}

export function createScene(overrides = {}, ctx) {
  const c = context(ctx);
  return {
    id: c.ids.mint('scene'),
    name: 'Scene',
    number: 1,
    shots: [],
    sceneConcatenatedVideo: null,
    ...overrides
  };
}

// --- media -------------------------------------------------------------------------

/** The board position for a new entry: before everything (`start`) or after it (`end`). */
function boardEdge(state, position) {
  const orders = Object.values(state?.media || {})
    .map(record => record?.reference?.order)
    .filter(Number.isFinite);
  if (orders.length === 0) return 0;
  return position === 'end' ? Math.max(...orders) + 1 : Math.min(...orders) - 1;
}

function referenceFacet(state, input, c, previous = null) {
  const source = isObject(input) ? input : {};
  const category = REFERENCE_CATEGORIES.includes(source.category) ? source.category
    : REFERENCE_CATEGORIES.includes(source.kind) ? source.kind
      : (previous?.category || 'other');
  return {
    category,
    tags: Array.isArray(source.tags) ? source.tags.filter(Boolean) : list(previous?.tags),
    notes: typeof source.notes === 'string' ? source.notes : text(previous?.notes),
    addedAt: source.addedAt || previous?.addedAt || c.at(),
    // New entries go to the front of the board, where v1 put an upload;
    // `position: 'end'` is for artwork an asset registers by itself.
    order: Number.isFinite(source.order) ? source.order
      : Number.isFinite(previous?.order) ? previous.order
        : boardEdge(state, source.position === 'end' ? 'end' : 'start')
  };
}

/**
 * File a path as media. Idempotent on the path: a file the document already
 * knows keeps its record, and only gains what was unknown before (an origin
 * where it had none, a place on the board where it was not on it).
 *
 * `input`: `{ path, kind?, name?, createdAt?, origin?, reference?, notes? }`.
 */
export function addMedia(state, input = {}, ctx) {
  const c = context(ctx);
  const path = normalizePath(input.path);
  if (!path) return state;

  const existing = mediaByPath(state, path);
  if (existing) {
    let next = existing;
    if (isObject(input.origin) && existing.origin?.type === 'unknown') {
      next = { ...next, origin: { ...unknownOrigin(), ...input.origin } };
    }
    if (input.reference && !existing.reference) {
      next = { ...next, reference: referenceFacet(state, input.reference, c) };
    }
    if (existing.archived && input.keepArchived !== true) next = { ...next, archived: false };
    return next === existing ? state : setMedia(state, next);
  }

  const id = input.id && !idTaken(state, input.id) ? input.id : mintFree(c, 'med', taken => idTaken(state, taken));
  const fallbackName = basename(path.split(/[?#]/)[0]) || path;
  return setMedia(state, {
    id,
    path,
    external: isExternalPath(path),
    kind: mediaKindFromPath(path) || (['image', 'video', 'audio'].includes(input.kind) ? input.kind : 'image'),
    name: text(input.name).trim() || fallbackName,
    createdAt: input.createdAt || c.at(),
    hash: null,
    bytes: null,
    width: null,
    height: null,
    durationSec: null,
    origin: { ...unknownOrigin(), ...(isObject(input.origin) ? input.origin : {}) },
    reference: input.reference ? referenceFacet(state, input.reference, c) : null,
    tags: [],
    notes: text(input.notes),
    rating: null,
    favorite: false,
    archived: false
  });
}

/** `addMedia`, plus the id the path now has. For commands that go on to use it. */
export function ensureMedia(state, input, ctx) {
  const next = addMedia(state, input, ctx);
  return { state: next, mediaId: mediaByPath(next, input?.path)?.id || null };
}

const MEDIA_PATCH_KEYS = ['name', 'notes', 'tags', 'rating', 'favorite', 'archived', 'hash', 'bytes', 'width', 'height', 'durationSec'];

/** Edit a media record's own facts. Its path, kind and origin are not editable here. */
export function updateMedia(state, mediaId, patch = {}) {
  const record = mediaById(state, mediaId);
  if (!record) return state;
  const next = { ...record };
  let changed = false;
  for (const key of MEDIA_PATCH_KEYS) {
    if (!(key in patch) || patch[key] === record[key]) continue;
    next[key] = patch[key];
    changed = true;
  }
  return changed ? setMedia(state, next) : state;
}

/**
 * Hide a file from the gallery, or bring it back. Hiding one also clears any
 * shot selection that shows it, which is what deleting a gallery entry did in
 * v1; the takes that produced it stay in their shots.
 */
export function archiveMedia(state, mediaId, archived = true) {
  const record = mediaById(state, mediaId);
  if (!record) return state;
  let next = record.archived === archived ? state : setMedia(state, { ...record, archived });
  if (!archived) return next;
  next = mapAllShots(next, shot => {
    const selection = { image: null, video: null, ...(shot.selection || {}) };
    let touched = false;
    for (const kind of ['image', 'video']) {
      const take = takeById(next, selection[kind]);
      if (take?.mediaId === mediaId) {
        selection[kind] = null;
        touched = true;
      }
    }
    return touched ? { ...shot, selection } : shot;
  });
  return next;
}

/**
 * Move media to new paths after files were organised on disk. `mapping` is
 * `{ oldPath: newPath }`. A move onto a path another record already holds is
 * skipped, since two records may never share a path.
 */
export function relinkMedia(state, mapping = {}) {
  const moves = new Map(Object.entries(mapping)
    .map(([from, to]) => [pathKey(from), normalizePath(to)])
    .filter(([from, to]) => from && to));
  if (moves.size === 0) return state;

  const media = { ...(state.media || {}) };
  const held = new Map(Object.values(media).filter(isObject).map(record => [pathKey(record.path), record.id]));
  let changed = false;
  for (const record of Object.values(state.media || {})) {
    if (!isObject(record)) continue;
    const to = moves.get(pathKey(record.path));
    if (!to || pathKey(to) === pathKey(record.path)) {
      if (to && to !== record.path) { media[record.id] = { ...record, path: to }; changed = true; }
      continue;
    }
    if (held.has(pathKey(to))) continue;
    held.delete(pathKey(record.path));
    held.set(pathKey(to), record.id);
    media[record.id] = { ...record, path: to, external: isExternalPath(to) };
    changed = true;
  }
  return changed ? { ...state, media } : state;
}

/**
 * Put a file on the reference board (`reference` an object) or take it off
 * (`null`). Taking one off also removes every binding that used it and every
 * shot's opt-out of it, since there is nothing left for them to refer to.
 */
export function setReference(state, mediaId, reference, ctx) {
  const c = context(ctx);
  const record = mediaById(state, mediaId);
  if (!record) return state;

  if (reference) {
    return setMedia(state, { ...record, reference: referenceFacet(state, reference, c, record.reference) });
  }
  if (!record.reference) return state;

  let next = setMedia(state, { ...record, reference: null });
  const bindings = list(next.bindings).filter(binding => binding?.mediaId !== mediaId);
  if (bindings.length !== list(next.bindings).length) next = { ...next, bindings };
  next = mapAllShots(next, shot => (
    list(shot.refExclusions).includes(mediaId)
      ? { ...shot, refExclusions: shot.refExclusions.filter(id => id !== mediaId) }
      : shot
  ));
  return next;
}

/**
 * Edit a board entry the way the reference panel does: `name` lands on the
 * media, `kind`/`category`, `tags` and `notes` on its reference facet, and
 * `assetId` links it to an asset's default look (or, with null, unlinks it).
 */
export function updateReference(state, mediaId, patch = {}, ctx) {
  const c = context(ctx);
  const record = mediaById(state, mediaId);
  if (!record?.reference) return state;

  let next = state;
  const facetPatch = {};
  if ('kind' in patch) facetPatch.category = patch.kind;
  if ('category' in patch) facetPatch.category = patch.category;
  if ('tags' in patch) facetPatch.tags = patch.tags;
  if ('notes' in patch) facetPatch.notes = patch.notes;
  const renamed = typeof patch.name === 'string' && patch.name !== record.name;
  if (Object.keys(facetPatch).length > 0 || renamed) {
    next = setMedia(next, {
      ...record,
      name: renamed ? patch.name : record.name,
      reference: Object.keys(facetPatch).length > 0 ? referenceFacet(state, facetPatch, c, record.reference) : record.reference
    });
  }
  if ('assetId' in patch) next = linkReferenceToAsset(next, mediaId, patch.assetId || null, c);
  return next;
}

/**
 * "This board image belongs to that asset." A file already in the asset's
 * default look is linked by being there; otherwise the link is an asset-look
 * binding. A reference belongs to one asset at a time, as it did in v1.
 */
export function linkReferenceToAsset(state, mediaId, assetId, ctx) {
  const c = context(ctx);
  if (!mediaById(state, mediaId)) return state;

  const asset = assetId ? findAsset(state, assetId) : null;
  const keepLook = asset?.defaultLookId || null;
  const bindings = list(state.bindings).filter(binding => !(
    binding?.scope === 'asset-look' && binding.mediaId === mediaId && binding.targetId !== keepLook
  ));
  let next = bindings.length === list(state.bindings).length ? state : { ...state, bindings };
  if (!asset || !keepLook) return next;

  const look = list(asset.looks).find(entry => entry?.id === keepLook);
  if (list(look?.images).some(image => image?.mediaId === mediaId)) return next;
  next = bindMedia(next, [mediaId], [{ scope: 'asset-look', targetId: keepLook }], { role: 'subject' }, c);
  return next;
}

// --- shots --------------------------------------------------------------------------

/** Set plain shot fields. Selections, takes and media slots have their own commands. */
export function updateShot(state, shotId, patch = {}) {
  return mapShot(state, shotId, shot => {
    const changed = Object.keys(patch).some(key => shot[key] !== patch[key]);
    return changed ? { ...shot, ...patch } : shot;
  });
}

/**
 * Write one shot field the way the app names it. The path-valued fields the
 * v1 app set directly are routed to the command that owns them, so a caller
 * can keep saying "this shot's image is that file".
 */
export function setShotField(state, shotId, field, value, ctx) {
  if (field === 'selectedImage') return selectPath(state, shotId, 'image', value, ctx);
  if (field === 'selectedVideo') return selectPath(state, shotId, 'video', value, ctx);
  if (field === 'lipSyncAudio') return setShotAudio(state, shotId, value, ctx);
  if (field === 'firstFrame' || field === 'lastFrame') return setShotFrame(state, shotId, field, value, ctx);
  if (field === 'audioRefs' || field === 'videoRefs') return setShotMediaRefs(state, shotId, field, value, ctx);
  if (field === 'imagePrompts' || field === 'videoPrompts') return state; // takes are never written wholesale
  return updateShot(state, shotId, { [field]: value });
}

/** The shot's own audio (lip-sync source, narration), by path; null clears it. */
export function setShotAudio(state, shotId, path, ctx) {
  if (!findShot(state, shotId)) return state;
  if (!normalizePath(path)) return updateShot(state, shotId, { lipSyncAudio: null });
  const filed = ensureMedia(state, { path, kind: 'audio', origin: { type: 'imported' } }, ctx);
  return updateShot(filed.state, shotId, { lipSyncAudio: filed.mediaId });
}

/** The image a shot's video starts or ends on, by path or media id; null clears it. */
export function setShotFrame(state, shotId, field, value, ctx) {
  if (!['firstFrame', 'lastFrame'].includes(field) || !findShot(state, shotId)) return state;
  const known = mediaById(state, value);
  if (known) return known.kind === 'image' ? updateShot(state, shotId, { [field]: known.id }) : state;
  if (!normalizePath(value)) return updateShot(state, shotId, { [field]: null });
  const filed = ensureMedia(state, { path: value, kind: 'image', origin: { type: 'imported' } }, ctx);
  return updateShot(filed.state, shotId, { [field]: filed.mediaId });
}

/** Replace a shot's reference audio or video list with these paths and URLs, in order. */
export function setShotMediaRefs(state, shotId, field, values, ctx) {
  if (!['audioRefs', 'videoRefs'].includes(field) || !findShot(state, shotId)) return state;
  const kind = field === 'audioRefs' ? 'audio' : 'video';
  let next = state;
  const ids = [];
  for (const value of list(values)) {
    const known = mediaById(next, value);
    if (known) { if (!ids.includes(known.id)) ids.push(known.id); continue; }
    const filed = ensureMedia(next, { path: value, kind, origin: { type: 'imported' } }, ctx);
    next = filed.state;
    if (filed.mediaId && !ids.includes(filed.mediaId)) ids.push(filed.mediaId);
  }
  return updateShot(next, shotId, { [field]: ids });
}

/**
 * Remove a shot and what only it owned: its takes and the references bound to
 * it. The files stay in the library, and clips that followed the shot stay in
 * the edit as orphans for the reconcile panel to offer to prune.
 */
export function deleteShot(state, shotId) {
  if (!findShot(state, shotId)) return state;
  let next = state;
  for (const take of Object.values(state.takes || {})) {
    if (take?.owner?.shotId === shotId) next = dropTake(next, take.id);
  }
  next = {
    ...next,
    scenes: list(next.scenes).map(scene => (
      list(scene.shots).some(shot => shot?.id === shotId)
        ? { ...scene, shots: scene.shots.filter(shot => shot?.id !== shotId) }
        : scene
    )),
    bindings: list(next.bindings).filter(binding => !(binding?.scope === 'shot' && binding.targetId === shotId))
  };
  return next;
}

/** Remove a scene, every shot in it, and the references bound to it. */
export function deleteScene(state, sceneId) {
  const scene = list(state.scenes).find(entry => entry?.id === sceneId);
  if (!scene) return state;
  let next = state;
  for (const shot of list(scene.shots)) next = deleteShot(next, shot.id);
  return {
    ...next,
    scenes: list(next.scenes).filter(entry => entry?.id !== sceneId),
    bindings: list(next.bindings).filter(binding => !(binding?.scope === 'scene' && binding.targetId === sceneId))
  };
}

// --- takes and selections -------------------------------------------------------------

function fileInputs(state, input, c) {
  let next = state;
  const explicit = Array.isArray(input.inputs)
    ? input.inputs
    : [
      ...list(input.inputImagePaths).map(path => ({ role: 'image', path })),
      // After the others, so slot 1 is still the frame the clip starts from.
      ...(input.lastFramePath ? [{ role: 'image', path: input.lastFramePath, via: { kind: 'frame', position: 'last' } }] : []),
      ...list(input.audioInputs).map(path => ({ role: 'audio', path })),
      ...list(input.videoInputs).map(path => ({ role: 'video', path }))
    ];
  const slots = { image: 0, audio: 0, video: 0 };
  const inputs = [];
  for (const entry of explicit) {
    const role = ['image', 'audio', 'video'].includes(entry?.role) ? entry.role : 'image';
    const path = normalizePath(entry?.path || entry?.url);
    let mediaId = entry?.mediaId && mediaById(next, entry.mediaId) ? entry.mediaId : null;
    if (!mediaId && path) {
      const filed = ensureMedia(next, { path, kind: role }, c);
      next = filed.state;
      mediaId = filed.mediaId;
    }
    if (!mediaId && !path) continue;
    slots[role] += 1;
    inputs.push({
      role,
      slot: slots[role],
      mediaId,
      url: path && isExternalPath(path) ? path : null,
      via: entry?.via ?? null
    });
  }
  return { state: next, inputs };
}

function fileRecipe(state, kind, input, c) {
  const source = isObject(input.recipe) ? input.recipe : {};
  let next = state;
  const toIds = (paths) => {
    const ids = [];
    for (const path of list(paths)) {
      const filed = ensureMedia(next, { path, kind: 'image' }, c);
      next = filed.state;
      if (filed.mediaId) ids.push(filed.mediaId);
    }
    return ids;
  };
  const primaryImagePaths = list(source.primaryImagePaths).map(normalizePath).filter(Boolean);
  const excludedImagePaths = list(source.excludedImagePaths).map(normalizePath).filter(Boolean);
  const lastFramePath = kind === 'video' ? normalizePath(source.lastFramePath) || null : null;
  const recipe = {
    rawPrompt: text(source.rawPrompt),
    prompt: text(input.prompt ?? source.prompt),
    promptOverride: typeof source.promptOverride === 'string' ? source.promptOverride : null,
    model: source.model || '',
    providerFamily: source.providerFamily ?? null,
    resolution: source.resolution || '',
    duration: source.duration ?? null,
    primaryInputs: toIds(primaryImagePaths),
    excludedInputs: toIds(excludedImagePaths),
    attachTaggedImages: source.attachTaggedImages !== false,
    usePrePrompt: source.usePrePrompt !== false,
    usePostPrompt: source.usePostPrompt !== false,
    extra: isObject(source.extra) ? source.extra : {},
    ...(lastFramePath ? { lastFrameInput: toIds([lastFramePath])[0] || null } : {})
  };
  // The signature is taken over the same fields, in the same spelling, that
  // the group view rebuilds, so a rerun of a recipe finds its own group.
  const signature = groupSignature(kind, {
    rawPrompt: recipe.rawPrompt,
    model: recipe.model,
    resolution: recipe.resolution,
    duration: recipe.duration,
    primaryImagePaths,
    attachTaggedImages: recipe.attachTaggedImages,
    excludedImagePaths,
    usePrePrompt: recipe.usePrePrompt,
    usePostPrompt: recipe.usePostPrompt,
    promptOverride: recipe.promptOverride,
    lastFramePath
  });
  return { state: next, recipe, signature };
}

/**
 * Record one finished generation as a take.
 *
 * `input` is in the app's own terms:
 * `{ shotId, kind, path, name?, createdAt?, purpose?, prompt, recipe: { rawPrompt,
 *    model, resolution, duration, primaryImagePaths, attachTaggedImages,
 *    excludedImagePaths, usePrePrompt, usePostPrompt, promptOverride,
 *    providerFamily?, extra? }, inputImagePaths?, audioInputs?, videoInputs?,
 *    inputs?, inputsComplete?, assetRevisions?, provider?, jobId?,
 *    parentTakeId?, select?, id? }`.
 *
 * The output file becomes media generated by this take, every input path is
 * filed as media, and the take joins the group whose recipe it repeats. It is
 * selected unless `select` is false, which is what a generation always did.
 */
export function recordTake(state, input = {}, ctx) {
  const c = context(ctx);
  const shot = findShot(state, input.shotId);
  const kind = ['image', 'video', 'audio'].includes(input.kind) ? input.kind : 'image';
  const outputPath = normalizePath(input.path);
  if (!shot || !outputPath) return state;

  const purpose = ['shot-image', 'shot-video', 'lipsync', 'continuation', 'imported'].includes(input.purpose)
    ? input.purpose
    : (kind === 'video' ? 'shot-video' : 'shot-image');
  const takeId = input.id && !idTaken(state, input.id) ? input.id : mintFree(c, 'take', id => idTaken(state, id));
  const createdAt = input.createdAt || c.at();

  let next = state;
  const output = ensureMedia(next, {
    path: outputPath, kind, name: input.name, createdAt, origin: { type: 'generated', takeId }
  }, c);
  next = output.state;

  let recipe = null;
  let signature = '';
  if (purpose === 'lipsync') {
    recipe = { prompt: text(input.prompt ?? input.recipe?.prompt) };
    signature = groupSignature(kind, { prompt: recipe.prompt });
  } else if (purpose !== 'imported') {
    const filed = fileRecipe(next, kind, input, c);
    next = filed.state;
    recipe = filed.recipe;
    signature = filed.signature;
  }

  const filedInputs = purpose === 'imported' ? { state: next, inputs: [] } : fileInputs(next, input, c);
  next = filedInputs.state;

  // A rerun lands in the gallery of the group it repeats. Matching on the
  // rebuilt view rather than the stored key keeps that true for migrated
  // groups whose v1 paths were spelled differently.
  const sibling = purpose === 'imported'
    ? null
    : groupsForShot(next, shot.id, kind).find(group => groupSignature(kind, group) === signature);
  const groupKey = purpose === 'imported' ? '' : (sibling?.groupKey ?? signature);

  let assetRevisions = null;
  if (isObject(input.assetRevisions)) {
    assetRevisions = {};
    for (const [assetId, stamp] of Object.entries(input.assetRevisions)) {
      let primaryMediaId = stamp?.primaryMediaId && mediaById(next, stamp.primaryMediaId) ? stamp.primaryMediaId : null;
      if (!primaryMediaId && normalizePath(stamp?.primaryPath)) {
        const filed = ensureMedia(next, { path: stamp.primaryPath, kind: 'image' }, c);
        next = filed.state;
        primaryMediaId = filed.mediaId;
      }
      assetRevisions[assetId] = {
        lookId: stamp?.lookId ?? null,
        revision: Number.isInteger(stamp?.revision) ? stamp.revision : 1,
        updatedAt: stamp?.updatedAt ?? null,
        primaryMediaId
      };
    }
  }

  const provider = { ...nullProvider() };
  for (const key of Object.keys(provider)) {
    if (input.provider?.[key] !== undefined && input.provider[key] !== '') provider[key] = input.provider[key];
  }

  next = setTake(next, {
    id: takeId,
    kind,
    purpose,
    owner: { shotId: shot.id },
    mediaId: output.mediaId,
    createdAt,
    recipe,
    inputs: filedInputs.inputs,
    inputsComplete: input.inputsComplete !== false,
    assetRevisions,
    assetRevisionsConfidence: assetRevisions ? 'exact' : 'none',
    provider,
    jobId: input.jobId ?? null,
    parentTakeId: input.parentTakeId && takeById(next, input.parentTakeId) ? input.parentTakeId : null,
    groupKey,
    legacy: null,
    annotations: { name: text(input.name), rating: null, rejected: false, favorite: false, notes: '' }
  });

  if (input.jobId && next.jobs?.[input.jobId]) {
    next = {
      ...next,
      jobs: { ...next.jobs, [input.jobId]: { ...next.jobs[input.jobId], resultTakeId: takeId, resultMediaId: output.mediaId } }
    };
  }
  if (input.select !== false && (kind === 'image' || kind === 'video')) {
    next = selectTake(next, shot.id, kind, takeId, c);
  }
  return next;
}

/**
 * Make a take the shot's selection for its kind, or clear the selection with
 * null. Only a take the shot owns, of that kind, can be selected. Each change
 * is logged, newest first, so an earlier choice is one step away.
 */
export function selectTake(state, shotId, kind, takeId, ctx) {
  const c = context(ctx);
  if (kind !== 'image' && kind !== 'video') return state;
  const shot = findShot(state, shotId);
  if (!shot) return state;
  if (takeId !== null && takeId !== undefined) {
    const take = takeById(state, takeId);
    if (!take || take.kind !== kind || take.owner?.shotId !== shotId) return state;
  }
  const target = takeId ?? null;
  if ((shot.selection?.[kind] ?? null) === target) return state;
  return mapShot(state, shotId, current => ({
    ...current,
    selection: { image: null, video: null, ...(current.selection || {}), [kind]: target },
    selectionLog: target
      ? [{ kind, takeId: target, at: c.at() }, ...list(current.selectionLog)].slice(0, SELECTION_LOG_LIMIT)
      : list(current.selectionLog)
  }));
}

/**
 * Select media no take of this shot produced: a gallery pick, a captured
 * frame, a still from another shot. An imported take is created to hold it,
 * so a selection always points at a take.
 */
export function adoptMediaAsSelection(state, shotId, kind, mediaId, ctx) {
  const c = context(ctx);
  const shot = findShot(state, shotId);
  const record = mediaById(state, mediaId);
  if (!shot || !record || (kind !== 'image' && kind !== 'video') || record.kind !== kind) return state;
  const takeId = mintFree(c, 'take', id => idTaken(state, id));
  const next = setTake(state, {
    id: takeId,
    kind,
    purpose: 'imported',
    owner: { shotId },
    mediaId,
    createdAt: c.at(),
    recipe: null,
    inputs: [],
    inputsComplete: true,
    assetRevisions: null,
    assetRevisionsConfidence: 'none',
    provider: nullProvider(),
    jobId: null,
    parentTakeId: null,
    groupKey: '',
    legacy: null,
    annotations: { name: record.name || '', rating: null, rejected: false, favorite: false, notes: '' }
  });
  return selectTake(next, shotId, kind, takeId, c);
}

/**
 * Select by media: the newest take this shot owns over that media, or an
 * adopted one where it owns none. null clears the selection.
 */
export function selectMedia(state, shotId, kind, mediaId, ctx) {
  if (mediaId === null || mediaId === undefined) return selectTake(state, shotId, kind, null, ctx);
  let newest = null;
  for (const take of Object.values(state.takes || {})) {
    if (take?.owner?.shotId !== shotId || take.kind !== kind || take.mediaId !== mediaId) continue;
    if (!newest || String(take.createdAt || '') >= String(newest.createdAt || '')) newest = take;
  }
  return newest
    ? selectTake(state, shotId, kind, newest.id, ctx)
    : adoptMediaAsSelection(state, shotId, kind, mediaId, ctx);
}

/** Select by path, filing the path as media first if the document has not seen it. */
export function selectPath(state, shotId, kind, path, ctx) {
  if (!normalizePath(path)) return selectTake(state, shotId, kind, null, ctx);
  const filed = ensureMedia(state, { path, kind }, ctx);
  return selectMedia(filed.state, shotId, kind, filed.mediaId, ctx);
}

/** Remove a take and every pointer at it, without touching selections. */
function dropTake(state, takeId) {
  const take = takeById(state, takeId);
  if (!take) return state;

  const takes = { ...state.takes };
  delete takes[takeId];
  for (const other of Object.values(takes)) {
    if (other?.parentTakeId === takeId) takes[other.id] = { ...other, parentTakeId: null };
  }
  let next = { ...state, takes };

  const record = mediaById(next, take.mediaId);
  if (record?.origin?.takeId === takeId) {
    // The file was still generated; what is gone is the record of how.
    next = setMedia(next, { ...record, origin: { ...record.origin, takeId: null, note: record.origin.note || 'take deleted' } });
  }

  let jobsChanged = false;
  const jobs = { ...(next.jobs || {}) };
  for (const job of Object.values(jobs)) {
    if (job?.resultTakeId === takeId) { jobs[job.id] = { ...job, resultTakeId: null }; jobsChanged = true; }
  }
  if (jobsChanged) next = { ...next, jobs };

  next = mapAllShots(next, shot => {
    const selection = { image: null, video: null, ...(shot.selection || {}) };
    const log = list(shot.selectionLog);
    const selected = selection.image === takeId || selection.video === takeId;
    const logged = log.some(entry => entry?.takeId === takeId);
    if (!selected && !logged) return shot;
    if (selection.image === takeId) selection.image = null;
    if (selection.video === takeId) selection.video = null;
    return { ...shot, selection, selectionLog: log.filter(entry => entry?.takeId !== takeId) };
  });

  // A clip pinned to the take keeps showing the same file, as a media clip.
  const edit = next.edit;
  if (isObject(edit)) {
    let editChanged = false;
    const repoint = (clip) => {
      let out = clip;
      if (clip?.source?.kind === 'take' && clip.source.takeId === takeId) {
        const stream = clip.source.stream || (take.kind === 'image' ? 'image' : 'video');
        out = { ...out, source: { kind: 'media', mediaId: take.mediaId, stream } };
      }
      if (isObject(clip?.boundTo) && clip.boundTo.takeId === takeId) {
        out = { ...out, boundTo: { mediaId: take.mediaId } };
      }
      if (out !== clip) editChanged = true;
      return out;
    };
    const video = list(edit.video).map(repoint);
    const audio = list(edit.audio).map(track => {
      const clips = list(track?.clips).map(repoint);
      return clips.some((clip, index) => clip !== track.clips[index]) ? { ...track, clips } : track;
    });
    if (editChanged) next = { ...next, edit: { ...edit, video, audio } };
  }
  return next;
}

/**
 * Delete a take from its shot. Its file stays in the library. If the shot was
 * showing it, the shot keeps showing the same file through an adopted take,
 * which is what v1 did: deleting an iteration never blanked the shot.
 */
export function deleteTake(state, takeId, ctx) {
  const take = takeById(state, takeId);
  if (!take) return state;
  const shotId = take.owner?.shotId || null;
  const shot = shotId ? findShot(state, shotId) : null;
  const wasSelected = shot && (take.kind === 'image' || take.kind === 'video') && shot.selection?.[take.kind] === takeId;
  let next = dropTake(state, takeId);
  if (wasSelected && mediaById(next, take.mediaId)) {
    next = selectMedia(next, shotId, take.kind, take.mediaId, ctx);
  }
  return next;
}

const ANNOTATION_KEYS = ['name', 'rating', 'rejected', 'favorite', 'notes'];

/** Rename, rate, reject, favourite or annotate a take. The only editable part of one. */
export function annotateTake(state, takeId, patch = {}) {
  const take = takeById(state, takeId);
  if (!take) return state;
  const annotations = { name: '', rating: null, rejected: false, favorite: false, notes: '', ...(take.annotations || {}) };
  let changed = false;
  for (const key of ANNOTATION_KEYS) {
    if (!(key in patch) || patch[key] === annotations[key]) continue;
    annotations[key] = patch[key];
    changed = true;
  }
  return changed ? setTake(state, { ...take, annotations }) : state;
}

// --- assets, looks and revisions ----------------------------------------------------------

const effectiveShotText = (asset, look) => text(look?.shotDescription).trim() || text(asset?.description).trim();
const effectivePrimary = (look) => {
  const images = list(look?.images);
  return (images.find(image => image?.primary) || images[0] || null)?.mediaId ?? null;
};
const sameSet = (a, b) => a.length === b.length && a.every(value => b.includes(value));

/** What a shot could see change between two versions of one look. */
function lookChanges(prevAsset, prevLook, nextAsset, nextLook) {
  const fields = [];
  if (text(prevAsset?.tag) !== text(nextAsset?.tag)) fields.push('tag');
  if (text(prevAsset?.name) !== text(nextAsset?.name)) fields.push('name');
  if (effectiveShotText(prevAsset, prevLook) !== effectiveShotText(nextAsset, nextLook)) {
    fields.push(text(prevLook?.shotDescription) !== text(nextLook?.shotDescription) ? 'shotDescription' : 'description');
  }
  const before = list(prevLook?.images);
  const after = list(nextLook?.images);
  if (!sameSet(before.map(image => image.mediaId), after.map(image => image.mediaId))) fields.push('images');
  if (effectivePrimary(prevLook) !== effectivePrimary(nextLook)) fields.push('primary');
  const ticked = (images) => images.filter(image => image.enabled).map(image => image.mediaId);
  if (!sameSet(ticked(before), ticked(after))) fields.push('enabled');
  return fields;
}

function bumped(look, fields, at) {
  const revision = (Number.isInteger(look.revision) ? look.revision : 1) + 1;
  return {
    ...look,
    revision,
    updatedAt: at,
    history: [{ revision, at, fields }, ...list(look.history)].slice(0, LOOK_HISTORY_LIMIT)
  };
}

/**
 * Count one shot-visible edit of a look (§4.4). `fields` names what changed,
 * so a stale shot can say why. The asset's own stamp moves with it.
 */
export function bumpRevision(state, assetId, lookId, fields = [], ctx) {
  const c = context(ctx);
  const at = c.at();
  return mapAsset(state, assetId, asset => {
    const next = mapLook(asset, lookId, look => bumped(look, list(fields), at));
    return next === asset ? asset : { ...next, updatedAt: at };
  });
}

/**
 * Save the asset editor's draft: create the asset, or update it and the look
 * the draft was opened on.
 *
 * The draft is the editor's flat shape: `{ id?, lookId?, tag, type, name,
 * description, notes?, shotDescription, imagePrompt, images: [path],
 * primaryImage, inputImages: [path], imageModel, imageResolution, promptWrap,
 * lookName? }`. Paths are filed as media. A look's revision moves only when
 * something a shot can see moved: the tag, the name, the text a tag expands
 * to, the image set, the primary, or which images are ticked. A change to the
 * tag or name reaches every look of the asset.
 */
export function upsertAsset(state, draft = {}, ctx) {
  const c = context(ctx);
  const at = c.at();
  const assets = list(state.assetLibrary);
  const previous = draft.id ? assets.find(asset => asset?.id === draft.id) || null : null;
  let next = state;

  const assetId = previous?.id
    || (draft.id && !idTaken(state, draft.id) ? draft.id : mintFree(c, 'asset', id => idTaken(state, id)));
  const prevLooks = list(previous?.looks);
  const lookId = previous
    ? (prevLooks.some(look => look?.id === draft.lookId) ? draft.lookId : previous.defaultLookId)
    : mintFree(c, 'look', id => idTaken(state, id));
  const prevLook = prevLooks.find(look => look?.id === lookId) || null;

  const pool = [];
  const seen = new Set();
  const primaryKey = pathKey(draft.primaryImage);
  const ordered = list(draft.images).filter(path => normalizePath(path));
  if (primaryKey && !ordered.some(path => pathKey(path) === primaryKey)) ordered.unshift(draft.primaryImage);
  const ticked = new Set(list(draft.inputImages).map(pathKey));
  const firstKey = pathKey(ordered[0]);
  for (const path of ordered) {
    const key = pathKey(path);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const filed = ensureMedia(next, { path, kind: 'image' }, c);
    next = filed.state;
    if (!filed.mediaId) continue;
    const before = list(prevLook?.images).find(image => image?.mediaId === filed.mediaId);
    pool.push({
      mediaId: filed.mediaId,
      primary: primaryKey ? key === primaryKey : key === firstKey,
      enabled: ticked.has(key),
      view: LOOK_VIEWS.includes(before?.view) ? before.view : null
    });
  }

  const tag = text(draft.tag).trim().replace(/^<|>$/g, '');
  const assetFields = {
    id: assetId,
    tag,
    type: draft.type || previous?.type || 'character',
    name: text(draft.name).trim() || tag,
    description: text(draft.description).trim(),
    notes: typeof draft.notes === 'string' ? draft.notes : text(previous?.notes),
    imageModel: draft.imageModel || null,
    imageResolution: draft.imageResolution || null,
    promptWrap: draft.promptWrap || previous?.promptWrap || (draft.applyGlobalPrompts ? 'image' : 'asset')
  };
  const editedLook = {
    id: lookId,
    name: text(draft.lookName).trim() || prevLook?.name || 'Default',
    shotDescription: text(draft.shotDescription).trim(),
    prompt: text(draft.imagePrompt),
    images: pool,
    revision: Number.isInteger(prevLook?.revision) ? prevLook.revision : 1,
    updatedAt: prevLook ? (prevLook.updatedAt ?? null) : at,
    ...(prevLook?.history ? { history: prevLook.history } : {})
  };

  let visible = !previous;
  const nextAssetProbe = { ...previous, ...assetFields };
  const looks = previous
    ? prevLooks.map(look => {
      const candidate = look.id === lookId ? editedLook : look;
      const fields = lookChanges(previous, look, nextAssetProbe, candidate);
      if (fields.length === 0) return candidate;
      visible = true;
      return bumped(candidate, fields, at);
    })
    : [editedLook];

  const record = {
    ...(previous || {}),
    ...assetFields,
    defaultLookId: previous?.defaultLookId || lookId,
    looks,
    updatedAt: visible ? at : (previous?.updatedAt ?? null)
  };
  const nextAssets = previous
    ? assets.map(asset => (asset?.id === assetId ? record : asset))
    : [...assets, record];
  return { ...next, assetLibrary: nextAssets };
}

/** Edit asset fields no shot can see: generation preferences, notes, the long description's artwork prompt. */
export function updateAsset(state, assetId, patch = {}, ctx) {
  const c = context(ctx);
  const asset = findAsset(state, assetId);
  if (!asset) return state;
  const draftLike = { ...asset, ...patch };
  const fieldsByLook = new Map();
  for (const look of list(asset.looks)) {
    const fields = lookChanges(asset, look, draftLike, look);
    if (fields.length > 0) fieldsByLook.set(look.id, fields);
  }
  const at = c.at();
  return mapAsset(state, assetId, current => ({
    ...current,
    ...patch,
    looks: list(current.looks).map(look => (fieldsByLook.has(look.id) ? bumped(look, fieldsByLook.get(look.id), at) : look)),
    updatedAt: fieldsByLook.size > 0 ? at : (current.updatedAt ?? null)
  }));
}

/** Remove an asset, the references bound to its looks, and every shot's choice of look for it. */
export function deleteAsset(state, assetId) {
  const asset = findAsset(state, assetId);
  if (!asset) return state;
  const lookIds = new Set(list(asset.looks).map(look => look?.id));
  let next = {
    ...state,
    assetLibrary: list(state.assetLibrary).filter(entry => entry?.id !== assetId),
    bindings: list(state.bindings).filter(binding => !(binding?.scope === 'asset-look' && lookIds.has(binding.targetId)))
  };
  next = mapAllShots(next, shot => {
    if (!isObject(shot.assetLooks) || !(assetId in shot.assetLooks)) return shot;
    const assetLooks = { ...shot.assetLooks };
    delete assetLooks[assetId];
    return { ...shot, assetLooks };
  });
  return next;
}

/**
 * Add a look to an asset. `copyFrom` (a look id) starts it as a copy of that
 * look's text and images; otherwise it starts empty. A new look is at
 * revision 1: no take has ever used it.
 */
export function addLook(state, assetId, { name = 'New look', copyFrom = null, id = null } = {}, ctx) {
  const c = context(ctx);
  const asset = findAsset(state, assetId);
  if (!asset) return state;
  const source = copyFrom ? list(asset.looks).find(look => look?.id === copyFrom) : null;
  const lookId = id && !idTaken(state, id) ? id : mintFree(c, 'look', taken => idTaken(state, taken));
  const look = {
    id: lookId,
    name: text(name).trim() || 'New look',
    shotDescription: text(source?.shotDescription),
    prompt: text(source?.prompt),
    images: list(source?.images).map(image => ({ ...image })),
    revision: 1,
    updatedAt: c.at()
  };
  return mapAsset(state, assetId, current => ({ ...current, looks: [...list(current.looks), look] }));
}

/**
 * Edit a look's own fields: `name`, `prompt`, `shotDescription`. Only
 * `shotDescription` is something a shot sees, so only it moves the revision.
 */
export function updateLook(state, assetId, lookId, patch = {}, ctx) {
  const c = context(ctx);
  const at = c.at();
  return mapAsset(state, assetId, asset => {
    let visible = false;
    const next = mapLook(asset, lookId, look => {
      const edited = { ...look };
      let changed = false;
      for (const key of ['name', 'prompt', 'shotDescription']) {
        if (typeof patch[key] !== 'string' || patch[key] === look[key]) continue;
        edited[key] = key === 'name' ? (patch[key].trim() || look.name) : patch[key];
        changed = true;
      }
      if (!changed) return look;
      const fields = lookChanges(asset, look, asset, edited);
      if (fields.length === 0) return edited;
      visible = true;
      return bumped(edited, fields, at);
    });
    return visible ? { ...next, updatedAt: at } : next;
  });
}

/** Remove a look. An asset keeps at least one; removing the default promotes the first that is left. */
export function deleteLook(state, assetId, lookId) {
  const asset = findAsset(state, assetId);
  const looks = list(asset?.looks);
  if (!asset || looks.length <= 1 || !looks.some(look => look?.id === lookId)) return state;
  const remaining = looks.filter(look => look?.id !== lookId);
  let next = mapAsset(state, assetId, current => ({
    ...current,
    looks: remaining,
    defaultLookId: current.defaultLookId === lookId ? remaining[0].id : current.defaultLookId
  }));
  next = {
    ...next,
    bindings: list(next.bindings).filter(binding => !(binding?.scope === 'asset-look' && binding.targetId === lookId))
  };
  next = mapAllShots(next, shot => {
    if (shot.assetLooks?.[assetId] !== lookId) return shot;
    const assetLooks = { ...shot.assetLooks };
    delete assetLooks[assetId];
    return { ...shot, assetLooks };
  });
  return next;
}

/** Choose which look a bare `<Tag>` means when a shot has not said otherwise. */
export function setDefaultLook(state, assetId, lookId) {
  const asset = findAsset(state, assetId);
  if (!asset || asset.defaultLookId === lookId || !list(asset.looks).some(look => look?.id === lookId)) return state;
  return mapAsset(state, assetId, current => ({ ...current, defaultLookId: lookId }));
}

/** Bind a shot to one look of an asset; null goes back to the asset's default. */
export function setShotAssetLook(state, shotId, assetId, lookId) {
  const asset = findAsset(state, assetId);
  if (!asset) return state;
  if (lookId && !list(asset.looks).some(look => look?.id === lookId)) return state;
  return mapShot(state, shotId, shot => {
    const current = shot.assetLooks?.[assetId] ?? null;
    const target = lookId && lookId !== asset.defaultLookId ? lookId : null;
    if (current === target) return shot;
    const assetLooks = { ...(shot.assetLooks || {}) };
    if (target) assetLooks[assetId] = target; else delete assetLooks[assetId];
    return { ...shot, assetLooks };
  });
}

function editLookImages(state, assetId, lookId, edit, ctx) {
  const c = context(ctx);
  const at = c.at();
  return mapAsset(state, assetId, asset => {
    let visible = false;
    const next = mapLook(asset, lookId, look => {
      const images = edit(list(look.images));
      if (!images) return look;
      const edited = { ...look, images };
      const fields = lookChanges(asset, look, asset, edited);
      if (fields.length === 0) return edited;
      visible = true;
      return bumped(edited, fields, at);
    });
    return visible ? { ...next, updatedAt: at } : next;
  });
}

/**
 * Add a file to a look's pool. The first image of an empty look becomes its
 * primary, as it did in v1; `primary: true` makes it the primary regardless.
 */
export function addLookImage(state, assetId, lookId, mediaId, { primary = false, enabled = false, view = null } = {}, ctx) {
  if (!mediaById(state, mediaId)) return state;
  return editLookImages(state, assetId, lookId, images => {
    if (images.some(image => image?.mediaId === mediaId)) return null;
    const makePrimary = primary || !images.some(image => image?.primary);
    const kept = makePrimary ? images.map(image => (image.primary ? { ...image, primary: false } : image)) : images;
    return [...kept, { mediaId, primary: makePrimary, enabled: Boolean(enabled), view: LOOK_VIEWS.includes(view) ? view : null }];
  }, ctx);
}

/** Take a file out of a look's pool. Losing the primary promotes the first image left. */
export function removeLookImage(state, assetId, lookId, mediaId, ctx) {
  return editLookImages(state, assetId, lookId, images => {
    const target = images.find(image => image?.mediaId === mediaId);
    if (!target) return null;
    const rest = images.filter(image => image?.mediaId !== mediaId);
    if (target.primary && rest.length > 0) rest[0] = { ...rest[0], primary: true };
    return rest;
  }, ctx);
}

/** Make one image the look's primary. A look has exactly one. */
export function setPrimary(state, assetId, lookId, mediaId, ctx) {
  return editLookImages(state, assetId, lookId, images => {
    const target = images.find(image => image?.mediaId === mediaId);
    if (!target || target.primary) return null;
    return images.map(image => ({ ...image, primary: image.mediaId === mediaId }));
  }, ctx);
}

/** Tick or untick an image: whether it is in the explicit list a `<Tag>` sends. */
export function setEnabled(state, assetId, lookId, mediaId, enabled, ctx) {
  return editLookImages(state, assetId, lookId, images => {
    const target = images.find(image => image?.mediaId === mediaId);
    if (!target || target.enabled === Boolean(enabled)) return null;
    return images.map(image => (image.mediaId === mediaId ? { ...image, enabled: Boolean(enabled) } : image));
  }, ctx);
}

/** Say what an image shows (front, profile, …), or clear that with null. Not shot-visible. */
export function setImageView(state, assetId, lookId, mediaId, view) {
  const value = LOOK_VIEWS.includes(view) ? view : null;
  return mapAsset(state, assetId, asset => mapLook(asset, lookId, look => {
    const images = list(look.images);
    const target = images.find(image => image?.mediaId === mediaId);
    if (!target || (target.view ?? null) === value) return look;
    return { ...look, images: images.map(image => (image.mediaId === mediaId ? { ...image, view: value } : image)) };
  }));
}

// --- reference bindings --------------------------------------------------------------

function targetExists(state, scope, targetId) {
  if (scope === 'project') return true;
  if (scope === 'scene') return list(state.scenes).some(scene => scene?.id === targetId);
  if (scope === 'shot') return Boolean(findShot(state, targetId));
  return list(state.assetLibrary).some(asset => list(asset?.looks).some(look => look?.id === targetId));
}

const sameTarget = (binding, scope, targetId) => (
  binding?.scope === scope && (scope === 'project' || binding.targetId === targetId)
);

/**
 * Attach board media to targets. `targets` is `[{ scope, targetId }]`; `mode:
 * 'replace'` clears each target first; attaching what is already attached does
 * nothing. New bindings go after the ones a target already has.
 */
export function bindMedia(state, mediaIds, targets, { role = 'style', mode = 'add', enabled = true, operations = null } = {}, ctx) {
  const c = context(ctx);
  let bindings = [...list(state.bindings)];
  const ids = list(mediaIds).filter(id => mediaById(state, id));
  const safeRole = BINDING_ROLES.includes(role) ? role : 'style';
  let changed = false;

  for (const target of list(targets)) {
    const scope = target?.scope;
    const targetId = scope === 'project' ? null : (target?.targetId ?? null);
    if (!BINDING_SCOPES.includes(scope) || !targetExists(state, scope, targetId)) continue;

    if (mode === 'replace') {
      const kept = bindings.filter(binding => !sameTarget(binding, scope, targetId));
      if (kept.length !== bindings.length) changed = true;
      bindings = kept;
    }
    const existing = bindings.filter(binding => sameTarget(binding, scope, targetId));
    let order = existing.length ? Math.max(...existing.map(binding => Number(binding.order) || 0)) + 1 : 0;

    for (const mediaId of ids) {
      if (bindings.some(binding => binding.mediaId === mediaId && sameTarget(binding, scope, targetId))) continue;
      bindings.push({
        id: mintFree(c, 'bind', id => idTaken(state, id) || bindings.some(binding => binding.id === id)),
        mediaId,
        scope,
        targetId,
        role: safeRole,
        enabled: enabled !== false,
        order,
        operations: Array.isArray(operations) ? operations.filter(op => op === 'image' || op === 'video') : null
      });
      order += 1;
      changed = true;
    }
  }
  return changed ? { ...state, bindings } : state;
}

/**
 * Detach board media. With `targets`, only from those; without, from every
 * project, scene and shot (an asset link is not an assignment and survives).
 */
export function unbindMedia(state, mediaIds, targets = null) {
  const ids = new Set(list(mediaIds));
  const bindings = list(state.bindings).filter(binding => {
    if (!ids.has(binding?.mediaId)) return true;
    if (!targets) return binding.scope === 'asset-look';
    return !list(targets).some(target => sameTarget(binding, target?.scope, target?.scope === 'project' ? null : target?.targetId ?? null));
  });
  return bindings.length === list(state.bindings).length ? state : { ...state, bindings };
}

function patchBinding(state, bindingId, patch) {
  let changed = false;
  const bindings = list(state.bindings).map(binding => {
    if (binding?.id !== bindingId) return binding;
    if (Object.keys(patch).every(key => binding[key] === patch[key])) return binding;
    changed = true;
    return { ...binding, ...patch };
  });
  return changed ? { ...state, bindings } : state;
}

/** Hold a binding back, or switch it on, without detaching it. */
export function setBindingEnabled(state, bindingId, enabled) {
  return patchBinding(state, bindingId, { enabled: Boolean(enabled) });
}

export function setBindingRole(state, bindingId, role) {
  return BINDING_ROLES.includes(role) ? patchBinding(state, bindingId, { role }) : state;
}

/** Move a binding one place up or down among the bindings on its target. */
export function reorderBinding(state, bindingId, direction) {
  const binding = list(state.bindings).find(entry => entry?.id === bindingId);
  if (!binding) return state;
  const siblings = list(state.bindings)
    .filter(entry => sameTarget(entry, binding.scope, binding.targetId))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const index = siblings.findIndex(entry => entry.id === bindingId);
  const swap = siblings[direction === 'up' ? index - 1 : index + 1];
  if (!swap) return state;
  return {
    ...state,
    bindings: list(state.bindings).map(entry => {
      if (entry.id === binding.id) return { ...entry, order: swap.order };
      if (entry.id === swap.id) return { ...entry, order: binding.order };
      return entry;
    })
  };
}

// --- jobs and runs ----------------------------------------------------------------------

const jobError = (error) => {
  if (!error) return null;
  if (isObject(error)) return { class: error.class || 'unknown', message: text(error.message) };
  return { class: 'unknown', message: String(error) };
};

/**
 * Open a job record. `job`: `{ id?, kind, label?, target?, runId?, status?,
 * request?: { model, providerFamily, prompt, inputs, settings }, provider? }`.
 * The request is frozen here, at submission.
 */
export function startJob(state, job = {}, ctx) {
  const c = context(ctx);
  const at = c.at();
  const id = job.id && !idTaken(state, job.id) ? job.id : mintFree(c, 'job', taken => idTaken(state, taken));
  const status = JOB_STATUSES.includes(job.status) ? job.status : 'running';
  const request = isObject(job.request) ? job.request : {};
  const record = {
    id,
    kind: JOB_KINDS.includes(job.kind) ? job.kind : 'render',
    status,
    target: isObject(job.target) ? job.target : null,
    runId: job.runId ?? null,
    request: {
      model: request.model ?? null,
      providerFamily: request.providerFamily ?? null,
      prompt: text(request.prompt),
      inputs: list(request.inputs),
      settings: isObject(request.settings) ? request.settings : {}
    },
    provider: isObject(job.provider) ? job.provider : null,
    submittedAt: at,
    startedAt: status === 'running' ? at : null,
    finishedAt: null,
    error: null,
    resultTakeId: null,
    resultMediaId: null,
    cost: { estimated: null, reported: null, currency: null },
    label: typeof job.label === 'string' ? job.label : null,
    ...(isObject(job.legacy) ? { legacy: job.legacy } : {})
  };
  // Newest first, the way the job log reads.
  return { ...state, jobs: { [id]: record, ...(state.jobs || {}) } };
}

/**
 * Move a job on. `patch` may carry `status`, `error` (a string or `{ class,
 * message }`), `provider`, `resultTakeId`, `resultMediaId`, `cost`, or
 * `outputPath`, which is filed as media and recorded as the result. Reaching
 * a final status stamps `finishedAt`.
 */
export function updateJob(state, jobId, patch = {}, ctx) {
  const c = context(ctx);
  const job = state.jobs?.[jobId];
  if (!isObject(job)) return state;
  let next = state;
  const edited = { ...job };

  if (JOB_STATUSES.includes(patch.status)) {
    edited.status = patch.status;
    if (patch.status === 'running' && !edited.startedAt) edited.startedAt = c.at();
    if (!JOB_OPEN.includes(patch.status) && !edited.finishedAt) edited.finishedAt = c.at();
  }
  if ('error' in patch) edited.error = jobError(patch.error);
  if (isObject(patch.provider)) edited.provider = { ...(job.provider || {}), ...patch.provider };
  if ('resultTakeId' in patch) edited.resultTakeId = patch.resultTakeId && takeById(state, patch.resultTakeId) ? patch.resultTakeId : null;
  if ('resultMediaId' in patch) edited.resultMediaId = patch.resultMediaId && mediaById(state, patch.resultMediaId) ? patch.resultMediaId : null;
  if (isObject(patch.cost)) {
    const cost = { ...edited.cost, ...patch.cost };
    for (const key of ['estimated', 'reported']) if (!cost[key]) cost[key] = null; // unknown is null, never 0
    edited.cost = cost;
  }
  if (typeof patch.label === 'string') edited.label = patch.label;
  // A local encoder reports how far along it is and under what id it can be
  // polled; the id is the nearest thing a local job has to a provider request.
  if (typeof patch.progress === 'number') edited.progress = patch.progress;
  if (patch.renderJobId) edited.provider = { ...(edited.provider || {}), requestId: patch.renderJobId };
  if (normalizePath(patch.outputPath)) {
    const local = ['render', 'concat', 'export'].includes(job.kind);
    const filed = ensureMedia(next, {
      path: patch.outputPath,
      kind: job.kind === 'image' ? 'image' : 'video',
      ...(local ? { origin: { type: 'render' } } : {})
    }, c);
    next = filed.state;
    edited.resultMediaId = filed.mediaId;
    const producer = filed.mediaId ? mediaById(next, filed.mediaId)?.origin?.takeId : null;
    if (producer && !edited.resultTakeId) edited.resultTakeId = producer;
  }
  return { ...next, jobs: { ...next.jobs, [jobId]: edited } };
}

/** Drop every job that has finished, one way or another. */
export function clearFinishedJobs(state) {
  const entries = Object.entries(state.jobs || {});
  const kept = entries.filter(([, job]) => JOB_OPEN.includes(job?.status));
  return kept.length === entries.length ? state : { ...state, jobs: Object.fromEntries(kept) };
}

/** Keep the job log to `cap` records, dropping the oldest finished ones first. */
export function pruneJobs(state, cap = JOB_LIMIT) {
  const entries = Object.entries(state.jobs || {});
  if (entries.length <= cap) return state;
  const finished = entries
    .filter(([, job]) => !JOB_OPEN.includes(job?.status))
    .sort((a, b) => String(a[1]?.submittedAt || '').localeCompare(String(b[1]?.submittedAt || '')));
  const drop = new Set(finished.slice(0, entries.length - cap).map(([id]) => id));
  return drop.size === 0 ? state : { ...state, jobs: Object.fromEntries(entries.filter(([id]) => !drop.has(id))) };
}

/**
 * Jobs that were open when the page went away did not finish in it.
 *
 * The second argument is the message, or `{ message, keep }`: `keep(job)`
 * names the open jobs something outside the page can still answer for (a
 * generation the server is running, an encoder that can be polled), which are
 * left open for whoever picks them up.
 */
export function failOpenJobs(state, options = {}, ctx) {
  const c = context(ctx);
  const message = (typeof options === 'string' ? options : options?.message) || 'interrupted by reload';
  const keep = typeof options?.keep === 'function' ? options.keep : null;
  let changed = false;
  const jobs = {};
  for (const [id, job] of Object.entries(state.jobs || {})) {
    if (JOB_OPEN.includes(job?.status) && !(keep && keep(job))) {
      jobs[id] = { ...job, status: 'failed', error: jobError(message), finishedAt: job.finishedAt || c.at() };
      changed = true;
    } else {
      jobs[id] = job;
    }
  }
  return changed ? { ...state, jobs } : state;
}

/**
 * Drop bindings that point at nothing: media that is gone or no longer on the
 * board, a deleted scene, shot or look. Commands keep this true as they go;
 * this is for a document that arrives from outside (a hand-edited file, an
 * older checkpoint).
 */
export function pruneBindings(state) {
  const bindings = list(state.bindings).filter(binding => (
    isObject(binding)
    && Boolean(mediaById(state, binding.mediaId)?.reference)
    && BINDING_SCOPES.includes(binding.scope)
    && targetExists(state, binding.scope, binding.scope === 'project' ? null : binding.targetId)
  ));
  return bindings.length === list(state.bindings).length ? state : { ...state, bindings };
}

/** Record a pipeline or dream run, newest first; a run with a known id is replaced in place. */
export function recordRun(state, run = {}, ctx) {
  const c = context(ctx);
  if (!isObject(run)) return state;
  const id = run.id || mintFree(c, 'run', taken => idTaken(state, taken));
  const record = {
    id,
    kind: run.kind === 'dream' ? 'dream' : 'pipeline',
    status: run.status ?? null,
    startedAt: run.startedAt ?? null,
    finishedAt: run.finishedAt ?? null,
    options: isObject(run.options) ? run.options : {},
    stageStates: isObject(run.stageStates) ? run.stageStates : {},
    jobIds: list(run.jobIds)
  };
  const runs = list(state.runs);
  const index = runs.findIndex(entry => entry?.id === id);
  const next = index >= 0
    ? runs.map((entry, position) => (position === index ? { ...entry, ...record } : entry))
    : [record, ...runs].slice(0, RUN_LIMIT);
  return { ...state, runs: next };
}

// --- the edit -------------------------------------------------------------------------------

/**
 * Pin every follow clip to what its shot shows right now (§4.6).
 *
 * A picture clip that follows a shot becomes a clip of the take currently
 * selected, the video if there is one and the still otherwise. A shot's audio
 * clip becomes its own audio file where it has one, and the selected video's
 * soundtrack otherwise. Clips of a shot with nothing selected, or a deleted
 * shot, stay as they are, and media clips are left alone.
 */
export function pinClips(edit, scenes, takes) {
  if (!isObject(edit)) return edit;
  const shots = new Map(list(scenes).flatMap(scene => list(scene?.shots)).map(shot => [shot?.id, shot]));
  const known = (takeId) => (takeId && isObject(takes?.[takeId]) ? takeId : null);
  let changed = false;

  const pin = (clip) => {
    const source = clip?.source;
    if (source?.kind !== 'shot') return clip;
    const shot = shots.get(source.shotId);
    if (!shot) return clip;
    let pinned = null;
    if (source.stream === 'audio') {
      if (shot.lipSyncAudio) pinned = { kind: 'media', mediaId: shot.lipSyncAudio, stream: 'audio' };
      else if (known(shot.selection?.video)) pinned = { kind: 'take', takeId: shot.selection.video, stream: 'audio' };
    } else {
      const takeId = known(shot.selection?.video) || known(shot.selection?.image);
      if (takeId) pinned = { kind: 'take', takeId };
    }
    if (!pinned) return clip;
    changed = true;
    return { ...clip, source: pinned };
  };

  const video = list(edit.video).map(pin);
  const audio = list(edit.audio).map(track => {
    const clips = list(track?.clips).map(pin);
    return clips.some((clip, index) => clip !== track.clips[index]) ? { ...track, clips } : track;
  });
  return changed ? { ...edit, video, audio } : edit;
}

function mapClips(edit, update) {
  if (!isObject(edit)) return edit;
  let changed = false;
  const apply = (clip) => {
    const next = update(clip);
    if (next !== clip) changed = true;
    return next;
  };
  const video = list(edit.video).map(apply);
  const audio = list(edit.audio).map(track => {
    const clips = list(track?.clips).map(apply);
    return clips.some((clip, index) => clip !== track.clips[index]) ? { ...track, clips } : track;
  });
  return changed ? { ...edit, video, audio } : edit;
}

/**
 * The opposite of `pinClips`: every clip pinned to a take goes back to
 * following the shot that owns the take. `clipIds` narrows it to those clips;
 * omit it for all of them. Media clips and takes no shot owns are left alone.
 */
export function followClips(edit, takes, clipIds = null) {
  const only = clipIds ? new Set(clipIds) : null;
  return mapClips(edit, clip => {
    if (clip?.source?.kind !== 'take' || (only && !only.has(clip.id))) return clip;
    const shotId = takes?.[clip.source.takeId]?.owner?.shotId;
    if (!shotId) return clip;
    const source = { kind: 'shot', shotId };
    if (clip.source.stream) source.stream = clip.source.stream;
    return { ...clip, source };
  });
}

/**
 * Bring pinned clips up to date: each clip pinned to a take its shot no
 * longer selects is pinned to what the shot shows now. The clip stays pinned
 * and keeps its trim, which the timeline will flag if it no longer fits.
 * `clipIds` narrows it to those clips.
 */
export function repinClips(edit, scenes, takes, clipIds = null) {
  const shots = new Map(list(scenes).flatMap(scene => list(scene?.shots)).map(shot => [shot?.id, shot]));
  const only = clipIds ? new Set(clipIds) : null;
  return mapClips(edit, clip => {
    const source = clip?.source;
    if (source?.kind !== 'take' || (only && !only.has(clip.id))) return clip;
    const shot = shots.get(takes?.[source.takeId]?.owner?.shotId);
    if (!shot) return clip;
    const current = source.stream === 'audio'
      ? shot.selection?.video
      : (shot.selection?.video || shot.selection?.image);
    if (!current || current === source.takeId || !isObject(takes?.[current])) return clip;
    return { ...clip, source: { ...source, takeId: current } };
  });
}
