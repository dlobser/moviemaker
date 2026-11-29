// Path identity for the v2 document.
//
// A v1 project joins everything on path strings, and the same file can be
// spelled three ways in one file: `assets/x.png`, `assets\x.png` and, on a
// Windows checkout, `Assets/X.PNG`. The migration folds those into one media
// record, so it needs one rule for "the same path" that the selectors can
// apply too. That rule lives here and nowhere else.
//
// URLs (`https://…`, `asset://…`) are references to things that never lived in
// `assets/`; they are kept byte for byte because a signed URL or an Atlas
// asset id may well be case-sensitive.

import { extensionOf, mediaKindOf } from '../shared/assetPaths.js';

export const EXTERNAL_PATTERN = /^(https?|asset):\/\//i;

// mediaKindOf answers 'image' for anything it does not know, so the image
// extensions are listed here too, to tell "the table says image" from "the
// table has no idea".
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif']);

/**
 * What kind of media a path's extension says it is, or null when the
 * extension says nothing (a URL with no file name, an unknown suffix). The
 * caller then falls back to where the path was found.
 */
export function mediaKindFromPath(path) {
  const clean = String(path ?? '').split(/[?#]/)[0];
  const extension = extensionOf(clean);
  if (!extension) return null;
  const kind = mediaKindOf(clean);
  if (kind !== 'image') return kind;
  return IMAGE_EXTENSIONS.has(extension) ? 'image' : null;
}

/** True for a value that points outside the project folder. */
export function isExternalPath(value) {
  return typeof value === 'string' && EXTERNAL_PATTERN.test(value.trim());
}

/** Forward slashes only, trimmed; URLs untouched; '' for anything that is not a path. */
export function normalizePath(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!text) return '';
  if (isExternalPath(text)) return text;
  return text.split('\\').join('/');
}

/**
 * The identity key of a path: separator- and case-insensitive for local
 * paths (invariant §4.9.3), exact for URLs.
 */
export function pathKey(value) {
  const normalized = normalizePath(value);
  if (!normalized) return '';
  return isExternalPath(normalized) ? normalized : normalized.toLowerCase();
}
