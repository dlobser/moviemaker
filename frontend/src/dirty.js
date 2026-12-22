// Dirty-shot detection: is a shot's selected image/video stale because an
// asset it referenced by <Tag> has changed since the generation ran?
//
// Pure functions over the v2 document, no React — the shot-card badges, the
// batch filters and the pipeline orchestrator all import these instead of
// growing second implementations.
//
// A take records, for every asset its prompt tagged, which look it used and
// that look's revision at the time (`take.assetRevisions`). A look's revision
// counts its shot-visible edits. So the question has a direct answer:
//
//  * the shot now binds a different look of the asset than the take used, or
//  * the look has moved past the revision the take recorded,
//
// and the look's own history names which fields moved in between.
//
// Three older eras still have to read exactly as they always did, because no
// shot may become stale or fresh merely by being migrated:
//
//  * A migrated take whose group carried `meta` has stamps at revision 1 and
//    so does its look. With the revisions level, the v1 comparison decides:
//    the look's `updatedAt` against the take's creation time, then the
//    primary image against the stamped one.
//  * A migrated take from before `meta` has no stamps. The primary is judged
//    against what was actually sent.
//  * A project from before assets carried `updatedAt` at all falls back to
//    recomposition: does the stored composed prompt still contain the asset's
//    current "name (description)" substitution? This misses renames and
//    reverted edits — accepted; the revision path takes over from the first
//    regeneration onward.
//
// Deliberate scope (what does NOT dirty a shot): global pre/post prompt
// changes (that is intentional retuning and would flag every shot at once),
// a look's own artwork prompt and name, asset generation-settings changes,
// prompt-snippet edits. A missing/renamed tag is not dirty either — it
// surfaces separately as `missingTags`.

import { assetPromptText, extractTags, findAssetByTag } from './promptTags.js';
import { lookFor, selectedTake, takeById } from './project/selectors.js';

const CLEAN = () => ({ dirty: false, reasons: [], missingTags: [] });
const list = (value) => (Array.isArray(value) ? value : []);

const FIELD_LABELS = {
  tag: 'tag',
  name: 'name',
  shotDescription: 'description',
  description: 'description',
  images: 'reference images',
  primary: 'primary image',
  enabled: 'ticked images'
};
const IMAGE_FIELDS = new Set(['images', 'primary', 'enabled']);

/** The prompt group that produced the currently selected output, if any. */
export function groupForSelection(groups = [], selectedPath) {
  if (!selectedPath) return null;
  return groups.find(group => (group.outputs || []).some(output => output.path === selectedPath)) || null;
}

/** The look's primary as a shot sees it: the flagged image, else the first in the pool. */
function effectivePrimary(look) {
  const images = list(look?.images);
  return (images.find(image => image?.primary) || images[0] || null)?.mediaId ?? null;
}

/**
 * Which fields of a look moved after `since`, read from its history.
 * `complete` is false when the history does not reach back that far, in
 * which case the caller cannot rule anything out.
 */
function changedSince(look, since) {
  const fields = new Set();
  const seen = new Set();
  for (const entry of list(look.history)) {
    if (!Number.isInteger(entry?.revision) || entry.revision <= since) continue;
    seen.add(entry.revision);
    list(entry.fields).forEach(field => fields.add(field));
  }
  let complete = true;
  for (let revision = since + 1; revision <= look.revision; revision += 1) {
    if (!seen.has(revision)) complete = false;
  }
  return { fields: [...fields], complete };
}

// Always in this order, so a badge reads the same however the edits were made.
const FIELD_ORDER = ['tag', 'name', 'shotDescription', 'description', 'images', 'primary', 'enabled'];

/** What a look's changed fields are called where a person reads them: "description", "reference images", … */
export function fieldLabels(fields) {
  const rank = (field) => (FIELD_ORDER.includes(field) ? FIELD_ORDER.indexOf(field) : FIELD_ORDER.length);
  const ordered = [...list(fields)].sort((a, b) => rank(a) - rank(b));
  return [...new Set(ordered.map(field => FIELD_LABELS[field] || field))];
}

function describeFields(fields) {
  const labels = fieldLabels([...fields]);
  return labels.length > 0 ? labels.join(', ') : null;
}

/**
 * Judge one take against the assets and looks as they are now.
 * `shotId` decides which look of each asset the shot binds.
 */
export function takeDirtiness(state, take, shotId = take?.owner?.shotId ?? null) {
  const result = CLEAN();
  const recipe = take?.recipe;
  if (!take || !recipe) return result;

  const tags = extractTags(recipe.rawPrompt ?? '');
  if (tags.length === 0) return result;

  // A take the migration had to date itself has no known creation time.
  const invented = Boolean(take.legacy) && take.createdAt === state?.migratedFrom?.at;
  const createdAt = invented ? null : (take.createdAt || null);
  const attached = recipe.attachTaggedImages !== false;
  const sent = list(take.inputs).filter(input => input?.role === 'image').map(input => input.mediaId).filter(Boolean);

  for (const tag of tags) {
    const asset = findAssetByTag(state?.assetLibrary, tag);
    if (!asset) {
      result.missingTags.push(tag);
      continue;
    }
    const look = lookFor(state, asset.id, shotId);
    if (!look) continue;
    const stamp = take.assetRevisions?.[asset.id] ?? null;

    // The shot was pointed at a different look since.
    if (stamp?.lookId && stamp.lookId !== look.id) {
      result.reasons.push(`<${asset.tag}> now uses the look "${look.name || 'Default'}"`);
      continue;
    }

    // The look moved on. Its history says which fields, so the badge can too.
    if (stamp && Number.isInteger(stamp.revision) && Number.isInteger(look.revision) && look.revision > stamp.revision) {
      const { fields, complete } = changedSince(look, stamp.revision);
      const visible = attached ? fields : fields.filter(field => !IMAGE_FIELDS.has(field));
      if (!complete || visible.length > 0) {
        const what = describeFields(visible);
        result.reasons.push(what
          ? `<${asset.tag}> changed since this was generated: ${what}`
          : `<${asset.tag}> edited since this was generated`);
      }
      continue;
    }

    // Revisions level, or no stamp at all: the v1 comparisons, unchanged.
    const edited = look.updatedAt || asset.updatedAt || null;
    if (edited && createdAt) {
      if (edited > createdAt) {
        result.reasons.push(`<${asset.tag}> edited since this was generated`);
        continue;
      }
    } else {
      const substitution = assetPromptText({ ...asset, shotDescription: look.shotDescription });
      if (substitution && recipe.prompt && !recipe.prompt.includes(substitution)) {
        result.reasons.push(`<${asset.tag}>'s description no longer matches this prompt`);
        continue;
      }
    }

    // Primary-image drift. Generated files are immutable and timestamp-named,
    // so comparing which file is primary IS comparing content.
    if (attached) {
      const currentPrimary = effectivePrimary(look);
      if (stamp) {
        if ((stamp.primaryMediaId || null) !== (currentPrimary || null)) {
          result.reasons.push(`<${asset.tag}>'s primary image changed`);
        }
      } else if (currentPrimary && sent.length > 0 && !sent.includes(currentPrimary)) {
        result.reasons.push(`<${asset.tag}>'s primary image was not the one sent`);
      }
    }
  }

  result.dirty = result.reasons.length > 0;
  return result;
}

/** Is this shot's selected image stale? */
export function imageDirtiness(state, shot) {
  const take = shot ? selectedTake(state, shot.id, 'image') : null;
  if (!take) return CLEAN();
  return takeDirtiness(state, take, shot.id);
}

/**
 * Is this shot's selected video stale? The union of:
 *  (a) source-image drift — the still that was animated is no longer the
 *      shot's selected image;
 *  (b) the shot's image is itself dirty (regenerating it will then trip (a));
 *  (c) the video take's own tagged assets drifted.
 *
 * A clip no generation of this shot produced (an adopted take) cannot be
 * judged and is never stale.
 */
export function videoDirtiness(state, shot) {
  const take = shot ? selectedTake(state, shot.id, 'video') : null;
  if (!take || take.purpose === 'imported') return CLEAN();

  const own = takeDirtiness(state, take, shot.id);
  const reasons = [...own.reasons];

  const animated = list(take.inputs).find(input => input?.role === 'image')?.mediaId || null;
  // A first frame set on the shot stands in for the selected image.
  const still = shot.firstFrame || takeById(state, shot.selection?.image)?.mediaId || null;
  if (animated && still && animated !== still) {
    reasons.push(shot.firstFrame
      ? 'starts from a different first frame than the one now set'
      : 'animates a different still than the one now selected');
  }
  // Judged only for a clip that ended on a frame, or a shot that now wants one
  // changed: takes from before last frames existed are not stale for lacking it.
  const endedOn = take.recipe?.lastFrameInput || null;
  if (endedOn && endedOn !== (shot.lastFrame || null)) {
    reasons.push('ends on a different last frame than the one now set');
  }

  if (!shot.firstFrame && imageDirtiness(state, shot).dirty) {
    reasons.push('its source image is itself stale');
  }

  return { dirty: reasons.length > 0, reasons, missingTags: own.missingTags };
}

/** Map of shotId -> { image, video } for memoised UI reads. */
export function buildDirtyMap(state) {
  const map = new Map();
  for (const scene of list(state?.scenes)) {
    for (const shot of list(scene.shots)) {
      map.set(shot.id, {
        image: imageDirtiness(state, shot),
        video: videoDirtiness(state, shot)
      });
    }
  }
  return map;
}

// Candidate helpers in the { shot, sceneName } shape the batch runners use —
// and exactly the "re-derive work from project state between stages" shape
// the pipeline orchestrator wants. `shot` is the document's own shot record;
// a caller that needs paths reads them through the selectors.

export function dirtyImageCandidates(state) {
  const out = [];
  for (const scene of list(state?.scenes)) {
    for (const shot of list(scene.shots)) {
      const dirtiness = imageDirtiness(state, shot);
      if (dirtiness.dirty) out.push({ shot, sceneName: scene.name, dirtiness });
    }
  }
  return out;
}

export function dirtyVideoCandidates(state) {
  const out = [];
  for (const scene of list(state?.scenes)) {
    for (const shot of list(scene.shots)) {
      const dirtiness = videoDirtiness(state, shot);
      if (dirtiness.dirty) out.push({ shot, sceneName: scene.name, dirtiness });
    }
  }
  return out;
}

/**
 * Which shots would be flagged if a look moved now (the impact of an edit,
 * before or after it is made): every shot whose selected image or video take
 * recorded this look. Returns `[{ shot, sceneName, kinds: ['image'|'video'],
 * revisions: { image?, video? } }]`.
 */
export function shotsUsingLook(state, assetId, lookId) {
  const out = [];
  for (const scene of list(state?.scenes)) {
    for (const shot of list(scene.shots)) {
      const kinds = [];
      const revisions = {};
      for (const kind of ['image', 'video']) {
        const stamp = selectedTake(state, shot.id, kind)?.assetRevisions?.[assetId];
        if (stamp?.lookId !== lookId) continue;
        kinds.push(kind);
        revisions[kind] = stamp.revision;
      }
      if (kinds.length > 0) out.push({ shot, sceneName: scene.name, kinds, revisions });
    }
  }
  return out;
}
