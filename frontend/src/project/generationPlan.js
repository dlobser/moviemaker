// What one generation of a shot would send, worked out from the document alone.
//
// Two callers: the interface, which uses the frame rules and the preflight, and
// the MCP tools, which have no React state to read and take the whole plan. The
// refusals live here so a tool call and a click are turned down for the same
// reasons, in the same words, before anything is billed.

import { getImageModel, getVideoModel, modelCapabilities, parseModelId, snapDuration } from '../catalog.js';
import { resolveModelSettings } from '../modelSettings.js';
import { assetPrimaryImage, composeGenerationPrompt } from '../promptTags.js';
import { migratePromptSettings, promptText } from '../prompts.js';
import { enabledReferencePaths } from '../references.js';
import { assetLibraryView, assignmentsView, referencesView, scenesView } from './views.js';

/** The image a shot's video starts from: its own first frame, else its selected image. */
export function firstFrameOf(shot) {
  return shot?.firstFrame || shot?.selectedImage || null;
}

/** The hand-picked inputs of a video generation: the first frame, or nothing. */
export function videoPrimaryPaths(shot) {
  const first = firstFrameOf(shot);
  return first ? [first] : [];
}

/** Why this last frame cannot go with this model, or null when it can. */
export function lastFrameProblem(caps, lastFrame, firstFrame) {
  if (caps.lastFrame === 'required' && !lastFrame) {
    return `${caps.label} needs a last frame as well as a first one. Set it on the shot, or pick another model.`;
  }
  if (!lastFrame) return null;
  if (caps.lastFrame === 'none') {
    return `${caps.label} does not take a last frame. Pick a model marked "first + last frame", or clear the last frame on this shot.`;
  }
  if (!firstFrame) return `${caps.label} needs a first frame to go with the last one. Set it, or give the shot an image.`;
  return null;
}

const clips = (count) => `clip${count === 1 ? '' : 's'}`;

/** Every reason a request would be refused or billed for the wrong thing, or null. */
export function preflight({ type, caps, inputImagePaths = [], audioRefs = [], videoRefs = [], lastFramePath = null }) {
  if (caps.refMode === 'required' && inputImagePaths.length === 0) {
    return `${caps.label} requires at least one input reference image. Please add a reference image to this shot first.`;
  }
  if (type !== 'video') return null;
  if (audioRefs.length > (caps.maxRefAudio || 0)) {
    return caps.maxRefAudio
      ? `${caps.label} takes at most ${caps.maxRefAudio} reference audio ${clips(caps.maxRefAudio)}, and this shot has ${audioRefs.length}.`
      : `${caps.label} does not take reference audio, and this shot has ${audioRefs.length}. `
        + 'Only the Seedance reference-to-video models do: an image-to-video endpoint treats your still as a first frame, '
        + 'and will not combine a first frame with reference media. Switch the shot to ref2v, or remove the audio.';
  }
  if (videoRefs.length > (caps.maxRefVideo || 0)) {
    return caps.maxRefVideo
      ? `${caps.label} takes at most ${caps.maxRefVideo} reference video ${clips(caps.maxRefVideo)}, and this shot has ${videoRefs.length}.`
      : `${caps.label} does not take reference video, and this shot has ${videoRefs.length}. `
        + 'Only the reference-to-video endpoints do. Switch the shot to one of those, or remove the clips.';
  }
  if (caps.refVideoMode === 'required' && videoRefs.length === 0) {
    return `${caps.label} generates from reference videos and this shot has none. Add one to three clips to the shot's video refs first.`;
  }
  return lastFrameProblem(caps, lastFramePath, inputImagePaths[0]);
}

/** The prompt a shot would be generated with when nobody has typed one. */
export function shotPrompt(shot, type) {
  const last = (groups) => (groups || [])[(groups || []).length - 1]?.rawPrompt || '';
  if (type === 'image') return shot.draftImagePrompt || last(shot.imagePrompts) || shot.description || '';
  return shot.draftVideoPrompt || last(shot.videoPrompts) || shot.draftImagePrompt || shot.description || '';
}

/**
 * The full request for one generation, from the saved project.
 *
 * `overrides` may name `prompt`, `model`, `resolution`, `duration`, `firstFrame`
 * and `lastFrame` (paths; null for "none"). Returns null for an unknown shot;
 * otherwise `{ problem, request, take, composed, caps, ... }`, where `request`
 * is the body the provider module takes and `take` is what `recordTake` needs
 * besides the finished file.
 */
export function planGeneration(state, { shotId, type, ...overrides }) {
  const scenes = scenesView(state);
  const sceneIndex = scenes.findIndex(entry => (entry.shots || []).some(shot => shot.id === shotId));
  if (sceneIndex < 0) return null;
  const scene = scenes[sceneIndex];
  const shotIndex = scene.shots.findIndex(entry => entry.id === shotId);
  const shot = scene.shots[shotIndex];
  const isImage = type === 'image';

  const settings = resolveModelSettings({
    type,
    project: {
      imageModel: state.imageModel || 'fal-ai/flux/schnell',
      imageResolution: state.imageResolution || '16:9',
      videoModel: state.videoModel || 'fal-ai/kling-video',
      videoResolution: state.videoResolution || '1280x720',
      videoDuration: state.videoDuration || '5',
      assetTypeModels: state.assetTypeModels || {}
    },
    scene,
    shot
  });
  const model = overrides.model || settings.model;
  const resolution = overrides.resolution || settings.resolution;
  const duration = isImage ? undefined : snapDuration(model, overrides.duration || settings.duration);
  const caps = modelCapabilities(type, model);

  const references = referencesView(state);
  const assignments = assignmentsView(state);
  const framed = {
    ...shot,
    firstFrame: overrides.firstFrame !== undefined ? overrides.firstFrame : shot.firstFrame,
    lastFrame: overrides.lastFrame !== undefined ? overrides.lastFrame : shot.lastFrame
  };
  const primaryImagePaths = isImage
    ? enabledReferencePaths({ shot, scene, references, assignments })
    : videoPrimaryPaths(framed);
  const lastFramePath = isImage ? null : framed.lastFrame || null;

  const rawPrompt = overrides.prompt || shotPrompt(shot, type);
  const settingsBag = migratePromptSettings(state);
  const composed = composeGenerationPrompt({
    prompt: rawPrompt,
    prePrompt: promptText(settingsBag, isImage ? 'prePrompt' : 'videoPrePrompt'),
    postPrompt: promptText(settingsBag, isImage ? 'postPrompt' : 'videoPostPrompt'),
    assetLibrary: assetLibraryView(state, shot.id),
    primaryImagePaths,
    attachTaggedImages: isImage ? state.attachTagsForImages !== false : state.attachTagsForVideos === true,
    type,
    modelId: model,
    references,
    assignments,
    shot,
    scene,
    autoAttachRefs: state.autoAttachRefs !== false
  });

  const audioRefs = isImage ? [] : (shot.audioRefs || []).filter(Boolean);
  const videoRefs = isImage ? [] : (shot.videoRefs || []).filter(Boolean);
  const problem = !rawPrompt.trim()
    ? 'This shot has no prompt and no description to generate from.'
    : preflight({ type, caps, inputImagePaths: composed.inputImagePaths, audioRefs, videoRefs, lastFramePath });

  const catalogModel = isImage ? getImageModel(model) : getVideoModel(model);
  const providerFamily = parseModelId(model).family || catalogModel?.provider || null;
  const recipe = {
    rawPrompt, model, resolution, duration, primaryImagePaths,
    attachTaggedImages: composed.attachTaggedImages, excludedImagePaths: [],
    usePrePrompt: true, usePostPrompt: true, promptOverride: null, providerFamily,
    ...(lastFramePath ? { lastFramePath } : {})
  };
  const assetRevisions = Object.fromEntries(composed.taggedAssets.map(asset => [asset.id, {
    lookId: asset.lookId ?? null,
    revision: asset.revision ?? 1,
    updatedAt: asset.lookUpdatedAt ?? asset.updatedAt ?? null,
    primaryPath: assetPrimaryImage(asset)
  }]));
  const destination = {
    kind: 'shot',
    media: type,
    scene: { index: sceneIndex, name: scene.name, number: scene.number },
    shot: { index: shotIndex, name: shot.name }
  };
  const common = { provider: model, providerFamily, prompt: composed.prompt, resolution, destination };

  return {
    shot, scene, caps, composed, settings, model, resolution, duration, problem, audioRefs, videoRefs, lastFramePath,
    price: { usd: typeof catalogModel?.price === 'number' ? catalogModel.price : null, note: catalogModel?.priceNote || null },
    request: isImage
      ? { ...common, inputImagePaths: composed.inputImagePaths, safetyChecker: state.atlasSafetyChecker !== false }
      : {
        ...common, videoModel: model, imageUrls: composed.inputImagePaths, audioUrls: audioRefs,
        videoUrls: videoRefs, lastImageUrl: lastFramePath, duration
      },
    take: {
      shotId, kind: type, prompt: composed.prompt,
      recipe: isImage ? { ...recipe, extra: { safetyChecker: state.atlasSafetyChecker !== false } } : recipe,
      inputImagePaths: composed.inputImagePaths,
      ...(isImage ? {} : { audioInputs: audioRefs, videoInputs: videoRefs, lastFramePath }),
      assetRevisions
    }
  };
}
