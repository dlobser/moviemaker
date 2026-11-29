// Which reference images should travel with a <Tag>.
//
// Before this, a tagged asset contributed exactly one image — its primary —
// regardless of how many input slots the model offered, and the reference
// board's carefully collected metadata (kinds, asset links, free tags) never
// affected a generation at all. This module ranks everything the board knows
// about one asset so composeGenerationPrompt can spend spare capacity on it.
//
// It reads resolved shapes, not the document: `asset` is the asset as one
// shot sees it (flattened from the look that shot binds, see
// project/views.js), and each board reference says which looks it belongs to
// through `lookLinks`. A reference with no `lookLinks` is a v1 record and is
// linked by its `assetId`, which is what every test written before looks
// existed still exercises.

import { assetInputImages, assetPrimaryImage, normalizeTag } from './promptTags.js';

/**
 * Ranked reference candidates for one tagged asset.
 *
 * **A ticked look is its own answer.** When the asset editor has images
 * ticked, those are the whole candidate list and nothing is inferred around
 * them — an explicit choice is not a hint to be topped up. Before this,
 * ticking governed only the asset's own artwork, and a shot with spare slots
 * quietly filled them with every board reference that mentioned the asset: a
 * character with six sheets on the board sent all six into a fourteen-slot
 * model, which is not what anyone ticking four boxes meant.
 *
 * With nothing ticked there is no explicit choice to honour, so the board's
 * ranking applies:
 *
 *   1. the look's primary image                        (rank 0 — always first)
 *   2. board images in the look's pool                 ('linked')
 *   3. board images bound to the look, in binding order ('bound')
 *   4. board images whose tags match the asset's tag   ('tag-match')
 *
 * A pool image that is not on the board is the look's iteration history, the
 * rejected takes, and is not offered: sending all of them lets one character
 * with a long history eat every slot.
 *
 * Within each group, refs whose kind the model cares about (`refKinds`) come
 * first; ties keep board order (binding order for group 3). Deduped by path.
 * `capacityHint` caps the list length when given. `operation` ('image' or
 * 'video') leaves out a binding that was restricted to the other one.
 *
 * Returns [{ path, refId?, reason: 'primary'|'ticked'|'linked'|'bound'|'tag-match', kind?, rank }]
 */
export function collectAssetReferences({ asset, references = [], capacityHint = null, refKinds = null, operation = null }) {
  if (!asset) return [];
  const out = [];
  const seen = new Set();
  const push = (entry) => {
    if (!entry.path || seen.has(entry.path)) return;
    seen.add(entry.path);
    out.push({ ...entry, rank: out.length });
  };
  const capped = () => (capacityHint != null && capacityHint >= 0 ? out.slice(0, capacityHint) : out);

  const primary = assetPrimaryImage(asset);

  // The ticks, when there are any. The primary leads if it is among them —
  // it is the asset's identity image and the slot order is load-bearing on
  // models that address their references by position.
  const ticked = assetInputImages(asset);
  if (ticked.length > 0) {
    if (primary && ticked.includes(primary)) push({ path: primary, reason: 'primary' });
    ticked.forEach(path => push({ path, reason: 'ticked' }));
    return capped();
  }

  if (primary) push({ path: primary, reason: 'primary' });

  const kindMatches = (ref) => !Array.isArray(refKinds) || refKinds.includes(ref.kind);
  const byKindPreference = (list) => [
    ...list.filter(kindMatches),
    ...list.filter(ref => !kindMatches(ref))
  ];

  // How a reference belongs to the look this asset was resolved from.
  const linkTo = (ref, via) => (Array.isArray(ref.lookLinks) ? ref.lookLinks : []).find(link => (
    link.lookId === asset.lookId
    && link.via === via
    && link.enabled !== false
    && (!operation || !Array.isArray(link.operations) || link.operations.includes(operation))
  )) || null;
  const legacyLinked = (ref) => !Array.isArray(ref.lookLinks) && Boolean(ref.assetId) && ref.assetId === asset.id;

  const pooled = references.filter(ref => linkTo(ref, 'pool') || legacyLinked(ref));
  byKindPreference(pooled).forEach(ref => push({ path: ref.path, refId: ref.id, reason: 'linked', kind: ref.kind }));

  const bound = references
    .filter(ref => !pooled.includes(ref) && linkTo(ref, 'binding'))
    .sort((a, b) => (linkTo(a, 'binding').order ?? 0) - (linkTo(b, 'binding').order ?? 0));
  byKindPreference(bound).forEach(ref => push({ path: ref.path, refId: ref.id, reason: 'bound', kind: ref.kind }));

  // A reference that belongs to this asset at all, through any of its looks,
  // is never a tag match: another look's artwork carries the same tag and
  // must not leak into this one.
  const tagKey = normalizeTag(asset.tag);
  const tagMatched = references.filter(ref => (
    ref.assetId !== asset.id && (ref.tags || []).some(tag => normalizeTag(tag) === tagKey)
  ));
  byKindPreference(tagMatched).forEach(ref => push({ path: ref.path, refId: ref.id, reason: 'tag-match', kind: ref.kind }));

  return capped();
}

// Explicit beats automatic; a subject reference beats a style one on models
// that read characters. Style-first models invert that.
const ROLE_ORDER_DEFAULT = { subject: 0, style: 1, composition: 2 };
const ROLE_ORDER_STYLE_FIRST = { style: 0, subject: 1, composition: 2 };

/**
 * Order resolved shot-reference entries within one scope by role.
 * Stable: equal roles keep their edge order.
 */
export function orderEntriesByRole(entries, refKinds = null) {
  const styleFirst = Array.isArray(refKinds) && refKinds.length === 1 && refKinds[0] === 'style';
  const order = styleFirst ? ROLE_ORDER_STYLE_FIRST : ROLE_ORDER_DEFAULT;
  return [...entries].sort((a, b) => (order[a.role] ?? 1) - (order[b.role] ?? 1));
}
