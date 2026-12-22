// One provider dispatch for both hosts.
//
// The same code runs in the Node server (via a cached dynamic `import()`) and
// in the browser build. Everything host-specific — transport, credentials,
// file IO — arrives through `ctx`, built by each host:
//
//   ctx = {
//     fetch(url, options, providerLabel), // static wraps CORS proxy + clearer errors
//     credentials,                        // config.json (server) / keyStore (static)
//     readAssetDataUrl(path),             // project asset -> data: URL
//     uploadPublicUrl(path),              // project asset -> publicly fetchable URL (Fal storage)
//     saveRemote(url, prefix, ext),       // remote or data: URL -> project-relative path
//     capabilities: { direct: bool }      // false: no-CORS providers (Runway/Kling) unreachable,
//   }                                     //        and Anthropic needs its browser header
//
// An adapter also says what the provider told it about the request — an id, a
// seed — through `ctx.report`, when the host supplies one (see ./report.js).
// The return value of a generation stays the path of the file.
//
// Per-model facts (limits, counts, required inputs) live in the catalog;
// per-provider request shaping (field aliases, endpoint swaps, retry ladders,
// polling) lives in the adapter files here. Routing is the only logic in this
// file.

import { getVideoModel } from '../../catalog.js';
import { formatModelId, resolveRouting, routesToHiggsfield, routesToFal } from './routing.js';
import * as fal from './fal.js';
import * as higgsfield from './higgsfield.js';
import * as atlas from './atlas.js';
import * as venice from './venice.js';
import * as google from './google.js';
import * as openai from './openai.js';
import * as anthropic from './anthropic.js';
import * as runway from './runway.js';
import * as kling from './kling.js';

export { resolveRouting, routesToHiggsfield, routesToFal, isHiggsfieldModel } from './routing.js';
export { reportProvider, withProviderReport } from './report.js';
export { runLipSync } from './fal.js';
export { GEMINI_TEXT_DEFAULT, GEMINI_FALLBACK_MODELS, resolveGeminiTextModel } from './google.js';

/** Returns the project-relative path of the generated image. */
export async function generateImage({ provider, providerFamily, prompt, resolution, inputImagePaths = [], safetyChecker }, ctx) {
  const { family, path: modelPath } = resolveRouting(provider, providerFamily);
  const req = { modelPath, prompt, resolution, inputImagePaths: (inputImagePaths || []).filter(Boolean), safetyChecker };

  if (family === 'atlas') return atlas.generateImage(req, ctx);
  // Venice splits every image model in two — a generator with no image input
  // and an editor on a different endpoint — so the adapter, not this file,
  // decides which of its endpoints an id belongs to.
  if (family === 'venice') return venice.generateImage(req, ctx);
  if (routesToHiggsfield(family, modelPath)) return higgsfield.generateImage(req, ctx);
  // Both Gemini image ids go to the same adapter; which API model and how
  // many references it takes is decided there, from modelPath.
  if (modelPath === 'google-gemini-image' || modelPath === 'google-gemini-image-pro') {
    return google.generateImage(req, ctx);
  }
  if (modelPath === 'chatgpt') return openai.generateImage(req, ctx);
  if (routesToFal(family, modelPath)) return fal.generateImage(req, ctx);
  throw new Error(`Unsupported image provider: ${provider}`);
}

/**
 * Returns the project-relative path of the generated video.
 *
 * `imageUrls` keeps its historical name (it carries project-relative asset
 * paths, not URLs) because it is part of the /api/video/generate shape.
 * `audioUrls` is the same idea for reference audio, which only Seedance 2.0
 * currently accepts, and `videoUrls` for reference video — clips the model
 * borrows motion, a camera move or a subject from — which the
 * reference-to-video endpoints take.
 */
export async function generateVideo({ provider, providerFamily, videoModel, prompt, imageUrls = [], audioUrls = [], videoUrls = [], lastImageUrl = null, resolution, duration }, ctx) {
  const { family, path: modelPath } = resolveRouting(provider, providerFamily);
  const inputImagePaths = (imageUrls || []).filter(Boolean);
  const inputAudioPaths = (audioUrls || []).filter(Boolean);
  const inputVideoPaths = (videoUrls || []).filter(Boolean);
  const lastImagePath = lastImageUrl || null;
  const req = { modelPath, prompt, resolution, duration, inputImagePaths, inputAudioPaths, inputVideoPaths, lastImagePath };

  // A closing frame no field carries would vanish from the request and still be
  // billed. Only models the catalog says take one are allowed past here.
  if (lastImagePath) {
    const known = getVideoModel(provider) || getVideoModel(formatModelId(family, modelPath)) || getVideoModel(modelPath);
    if (!known?.lastFrame) {
      throw new Error(`${known?.label || modelPath} does not take a last frame. Clear it on this shot, or pick a model marked "first + last frame".`);
    }
    if (inputImagePaths.length === 0) throw new Error('A last frame needs a first frame to start from. Set one on this shot.');
  }

  if (family === 'atlas') return atlas.generateVideo(req, ctx);
  // Everywhere else, audio references would be dropped without a word. Say so
  // instead: the shot asked for something this model cannot do. Seedance 2.0's
  // reference endpoint on Fal is the exception — it takes audio too, and
  // uploads it to Fal storage on the way.
  if (inputAudioPaths.length > 0 && !fal.isFalReferenceEndpoint(modelPath)) {
    throw new Error(
      `${modelPath} does not take reference audio — only the Seedance 2.0 reference-to-video ` +
      `models do, on Atlas or Fal. Remove the audio reference from this shot, or switch the ` +
      `shot's video model.`
    );
  }
  // Reference video has the same rule and one more home: Venice's
  // reference-to-video endpoints document a `reference_video_urls` array.
  if (
    inputVideoPaths.length > 0
    && !fal.isFalReferenceEndpoint(modelPath)
    && !(family === 'venice' && venice.isVeniceReferenceVideo(modelPath))
  ) {
    throw new Error(
      `${modelPath} does not take reference video — only the reference-to-video endpoints do ` +
      `(Seedance 2.0 on Atlas or Fal, Wan 2.6 on Fal). Remove the video reference from this shot, ` +
      `or switch the shot's video model.`
    );
  }
  if (family === 'venice') return venice.generateVideo(req, ctx);
  if (routesToHiggsfield(family, modelPath)) return higgsfield.generateVideo(req, ctx);
  if (modelPath === 'runway') return runway.generateVideo(req, ctx);
  if (modelPath === 'kling') return kling.generateVideo(req, ctx);
  if (routesToFal(family, modelPath)) {
    // The bare 'fal-ai' id may carry the real model in `videoModel`.
    if (modelPath === 'fal-ai' && videoModel) {
      const fallback = resolveRouting(videoModel, providerFamily).path;
      if (fallback) return fal.generateVideo({ ...req, modelPath: fallback }, ctx);
    }
    return fal.generateVideo(req, ctx);
  }
  throw new Error(`Unsupported video provider: ${provider}`);
}

/** Returns the model's text reply. `maxTokens` is honoured where the provider requires an explicit ceiling. */
export async function generateText({ provider, prompt, systemPrompt, model, imagePaths = [], maxTokens }, ctx) {
  const req = { prompt, systemPrompt, model, imagePaths, maxTokens };
  if (provider === 'gemini') return google.generateText(req, ctx);
  if (provider === 'chatgpt') return openai.generateText(req, ctx);
  if (provider === 'claude') return anthropic.generateText(req, ctx);
  throw new Error(`Unsupported LLM provider: ${provider}`);
}
