// What a change to an asset would do to the shots, worked out before it is made.
//
// An asset is shared: one edit to Ralph's in-shot line, or one new primary
// image, changes what every shot that tags <Ralph> would get if it were
// generated again. The stale badge says so afterwards. This says so first, in
// the asset editor, while the edit can still be reconsidered — and it gives
// the looks their "used by" lists.
//
// Nothing here writes. The preview is a dry run: the same command the save
// will run, applied to the document in hand, and the two stale maps compared.

import { deleteLook, setDefaultLook, setShotAssetLook, upsertAsset } from './commands.js';
import { findAsset, selectedTake } from './selectors.js';
import { buildDirtyMap, fieldLabels, shotsUsingLook } from '../dirty.js';
import { assetInputImages, extractTags, normalizeTag } from '../promptTags.js';

const list = (value) => (Array.isArray(value) ? value : []);
const KINDS = ['image', 'video'];

/**
 * The editor's draft as `upsertAsset` takes it: tag trimmed of its brackets,
 * a primary image when there are images, ticks only for images still in the
 * pool. Saving and previewing a save both start from this, so the preview
 * cannot describe a different edit from the one the save makes.
 */
export function normalizeAssetDraft(draft = {}) {
  const images = list(draft.images);
  return {
    ...draft,
    tag: String(draft.tag || '').trim().replace(/^<|>$/g, ''),
    images,
    primaryImage: draft.primaryImage || images[0] || null,
    inputImages: assetInputImages(draft).filter(path => images.includes(path)),
    promptWrap: draft.promptWrap || (draft.applyGlobalPrompts ? 'image' : 'asset')
  };
}

/**
 * The shots that are stale in `after` and were not in `state`.
 *
 * Returns `[{ shotId, shotName, sceneName, kinds, reasons }]` in story order.
 * `before` may be passed when the caller already holds the stale map of
 * `state`, which the app does.
 */
export function newlyStale(state, after, { before = null } = {}) {
  if (after === state) return [];
  const was = before || buildDirtyMap(state);
  const now = buildDirtyMap(after);
  const out = [];
  for (const scene of list(after?.scenes)) {
    for (const shot of list(scene.shots)) {
      const kinds = KINDS.filter(kind => now.get(shot.id)?.[kind]?.dirty && !was.get(shot.id)?.[kind]?.dirty);
      if (kinds.length === 0) continue;
      out.push({
        shotId: shot.id,
        shotName: shot.name || '',
        sceneName: scene.name || '',
        kinds,
        reasons: [...new Set(kinds.flatMap(kind => now.get(shot.id)[kind].reasons))]
      });
    }
  }
  return out;
}

/**
 * What saving the asset editor's draft would do.
 *
 * `{ changes, revision: { before, after }, fields, shots, alreadyStale }`:
 * whether the save writes anything, the look's revision either side of it,
 * which shot-visible fields moved (named the way a stale badge names them),
 * the shots it would newly flag, and the shots showing a take made with this
 * look that an earlier change had flagged already. A draft that changes
 * nothing a shot can see has no shots and an unmoved revision, however much of
 * the asset's own artwork setup it changes.
 */
export function assetSaveImpact(state, draft, options = {}) {
  const normalized = normalizeAssetDraft(draft);
  const after = upsertAsset(state, normalized);
  const lookOf = (document) => {
    const asset = normalized.id ? findAsset(document, normalized.id) : null;
    if (!asset) return null;
    return list(asset.looks).find(look => look?.id === normalized.lookId)
      || list(asset.looks).find(look => look?.id === asset.defaultLookId)
      || null;
  };
  const lookBefore = lookOf(state);
  const lookAfter = lookOf(after);
  const moved = Boolean(lookBefore && lookAfter && lookAfter.revision !== lookBefore.revision);
  const was = options.before || buildDirtyMap(state);
  const shots = newlyStale(state, after, { before: was });
  const flagged = new Set(shots.map(entry => entry.shotId));
  const alreadyStale = moved
    ? shotsUsingLook(state, normalized.id, lookBefore.id)
      .map(({ shot, sceneName, kinds }) => ({
        shotId: shot.id,
        shotName: shot.name || '',
        sceneName: sceneName || '',
        kinds: kinds.filter(kind => was.get(shot.id)?.[kind]?.dirty)
      }))
      .filter(entry => entry.kinds.length > 0 && !flagged.has(entry.shotId))
    : [];
  return {
    changes: after !== state,
    revision: { before: lookBefore?.revision ?? null, after: lookAfter?.revision ?? null },
    fields: moved ? fieldLabels(list(lookAfter.history).find(entry => entry?.revision === lookAfter.revision)?.fields) : [],
    shots,
    alreadyStale
  };
}

/** The shots that making `lookId` the asset's default would newly flag. */
export function defaultLookImpact(state, assetId, lookId, options = {}) {
  return newlyStale(state, setDefaultLook(state, assetId, lookId), options);
}

/** The shots that deleting a look would newly flag (the ones bound to it fall back to the default). */
export function deleteLookImpact(state, assetId, lookId, options = {}) {
  return newlyStale(state, deleteLook(state, assetId, lookId), options);
}

/** The kinds of a shot that binding it to another look of an asset would newly flag. */
export function shotLookImpact(state, shotId, assetId, lookId, options = {}) {
  const after = setShotAssetLook(state, shotId, assetId, lookId);
  return newlyStale(state, after, options).find(entry => entry.shotId === shotId)?.kinds || [];
}

/**
 * Which shots use which look of an asset.
 *
 * A shot uses an asset when its tag appears in the prompt the shot is working
 * on, or in the prompt that made the take it shows; it uses the look it is
 * bound to, or the asset's default. Returns `{ [lookId]: [{ shotId, shotName,
 * sceneName, bound }] }` with an entry for every look, in story order.
 * `bound` is true where the shot names the look itself rather than taking the
 * default.
 */
export function lookUsage(state, assetId) {
  const asset = findAsset(state, assetId);
  const usage = Object.fromEntries(list(asset?.looks).map(look => [look.id, []]));
  if (!asset) return usage;
  const wanted = normalizeTag(asset.tag);
  const mentions = (text) => extractTags(String(text || '')).some(tag => normalizeTag(tag) === wanted);

  for (const scene of list(state?.scenes)) {
    for (const shot of list(scene.shots)) {
      const tagged = mentions(shot.draftImagePrompt)
        || mentions(shot.draftVideoPrompt)
        || KINDS.some(kind => mentions(selectedTake(state, shot.id, kind)?.recipe?.rawPrompt));
      const boundTo = shot.assetLooks?.[assetId] || null;
      if (!tagged && !boundTo) continue;
      const lookId = boundTo && usage[boundTo] ? boundTo : asset.defaultLookId;
      if (!usage[lookId]) continue;
      usage[lookId].push({
        shotId: shot.id,
        shotName: shot.name || '',
        sceneName: scene.name || '',
        bound: Boolean(boundTo && usage[boundTo])
      });
    }
  }
  return usage;
}

/** A name for a new look that no look of the asset has: "Look 2", "Look 3", … */
export function nextLookName(asset) {
  const taken = new Set(list(asset?.looks).map(look => String(look?.name || '').trim().toLowerCase()));
  for (let n = list(asset?.looks).length + 1; ; n += 1) {
    const name = `Look ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}
