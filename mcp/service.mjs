// What the MCP tools do, over the project the MovieMaker server has open.
//
// There is one project file and one owner of it: server.js. This module gets a
// small `host` from it (read, save, run a provider) and never opens the file
// itself. Every change goes through project/commands.js and is validated, so a
// tool and a click leave the same records behind.

import path from 'node:path';
import * as commands from '../frontend/src/project/commands.js';
import { ledgerContext } from '../frontend/src/project/jobRecovery.js';
import { mergeProject } from '../frontend/src/project/merge.js';
import { firstFrameOf, planGeneration } from '../frontend/src/project/generationPlan.js';
import { mediaById, mediaByPath } from '../frontend/src/project/selectors.js';
import { assetLibraryView, scenesView } from '../frontend/src/project/views.js';
import { migrateProjectV2 } from '../frontend/src/schema/migrateV2.js';
import { validateProject } from '../frontend/src/schema/validate.js';
import { buildLlmImportPrompt, extractJsonDocument, normalizeImportedShotList } from '../frontend/src/shotListImport.js';
import { extractTags, findAssetByTag } from '../frontend/src/promptTags.js';
import { promptText, migratePromptSettings } from '../frontend/src/prompts.js';
import {
  IMAGE_MODELS, VIDEO_MODELS, isKnownImageModel, isKnownVideoModel, modelCapabilities, parseModelId,
  priceLabel, setCustomModelOverrides
} from '../frontend/src/catalog.js';

/** Generations one assistant may have in flight. A loop that runs away costs real money. */
const MAX_RUNNING = 4;
const KEEP_JOBS = 100;

const SHOT_FIELDS = {
  name: 'name', setup: 'setup', description: 'description', dialogue: 'dialogue', notes: 'notes',
  imagePrompt: 'draftImagePrompt', videoPrompt: 'draftVideoPrompt',
  imageModel: 'imageModel', imageResolution: 'imageResolution',
  videoModel: 'videoModel', videoResolution: 'videoResolution', videoDuration: 'videoDuration'
};

export function createService(host) {
  const jobs = new Map();

  // --- reading and writing ----------------------------------------------------

  function read() {
    const { state, revision } = host.read();
    if (!state) throw new Error('No project is open in MovieMaker. Open one there first.');
    const migrated = Number(state.schemaVersion) >= 2 ? state : migrateProjectV2(state).state;
    setCustomModelOverrides(migrated.customModelCaps || {});
    return { state: migrated, revision, onDiskV1: migrated !== state };
  }

  /** Apply `change(state)` and save. Synchronous throughout, so nothing can write in between. */
  function mutate(change) {
    const { state, revision, onDiskV1 } = read();
    if (onDiskV1) {
      throw new Error('This project is still in the older file format. Open it in MovieMaker and accept the conversion once; after that it can be edited from here.');
    }
    const next = change(state);
    if (next === state) return state;
    const known = new Set(validateProject(state).map(problem => `${problem.code} ${problem.at}`));
    const fresh = validateProject(next).filter(problem => !known.has(`${problem.code} ${problem.at}`));
    if (fresh.length > 0) throw new Error(`That change would leave the project inconsistent: ${fresh[0].message}`);
    host.save(next, revision);
    return next;
  }

  const allShots = (state) => scenesView(state).flatMap((scene, sceneIndex) => (
    (scene.shots || []).map((shot, index) => ({ scene, sceneIndex, shot, index }))
  ));

  function locate(state, shotId) {
    const found = allShots(state).find(entry => entry.shot.id === shotId);
    if (!found) throw new Error(`There is no shot ${shotId}. Call get_project for the current ids.`);
    return found;
  }

  function resolveImage(state, value) {
    const record = mediaById(state, value) || mediaByPath(state, value);
    if (!record) throw new Error(`"${value}" is not in this project's media. Call list_media for what is.`);
    if (record.kind !== 'image') throw new Error(`"${value}" is a ${record.kind}, not an image.`);
    return record.path;
  }

  const checkModel = (type, id) => {
    if (!id) return;
    const known = type === 'image' ? isKnownImageModel(id) : isKnownVideoModel(id);
    if (!known && !parseModelId(id).family) {
      throw new Error(`Unknown ${type} model "${id}". Call list_models, or give a custom path with its host, like "atlas:vendor/model".`);
    }
  };

  // --- shapes the tools answer with --------------------------------------------

  const shotSummary = ({ shot, index }) => ({
    id: shot.id,
    number: index + 1,
    name: shot.name,
    description: shot.description,
    hasImage: Boolean(shot.selectedImage),
    hasVideo: Boolean(shot.selectedVideo),
    firstFrame: firstFrameOf(shot),
    lastFrame: shot.lastFrame || null
  });

  const takesOf = (groups) => (groups || []).flatMap(group => group.outputs.map(output => ({
    takeId: output.takeId, path: output.path, name: output.name, createdAt: output.createdAt,
    model: group.model || null, prompt: group.rawPrompt ?? group.prompt ?? ''
  })));

  const describePlan = (plan) => ({
    ready: !plan.problem,
    problem: plan.problem,
    model: plan.model,
    modelLabel: plan.caps.label,
    modelSetBy: plan.settings.source,
    resolution: plan.resolution,
    ...(plan.duration !== undefined ? { durationSeconds: plan.duration } : {}),
    price: { usdPerGeneration: plan.price.usd, note: plan.price.note || (plan.price.usd === null ? 'unknown' : null) },
    prompt: plan.composed.prompt,
    images: plan.composed.imageSources.map(source => ({ path: source.path, token: source.token || null, from: source.origin, label: source.label })),
    notSent: plan.composed.droppedImageSources.map(source => ({ path: source.path, label: source.label, reason: `the model takes ${plan.composed.capacity}` })),
    lastFrame: plan.lastFramePath,
    audio: plan.audioRefs,
    video: plan.videoRefs,
    unknownTags: plan.composed.missingTags
  });

  const publicJob = ({ running: _running, ...job }) => job;

  // --- generation ----------------------------------------------------------------

  function generate(type, { shotId, ...overrides }) {
    const { state, onDiskV1 } = read();
    if (onDiskV1) mutate(document => document); // says why, before anything is billed
    checkModel(type, overrides.model);
    for (const field of ['firstFrame', 'lastFrame']) {
      if (overrides[field]) overrides[field] = resolveImage(state, overrides[field]);
    }
    const plan = planGeneration(state, { shotId, type, ...overrides });
    if (!plan) locate(state, shotId);
    if (plan.problem) throw new Error(plan.problem);
    if ([...jobs.values()].filter(job => job.status === 'running').length >= MAX_RUNNING) {
      throw new Error(`${MAX_RUNNING} generations are already running. Wait for one with get_job before starting another.`);
    }

    const jobId = `job_mcp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const root = host.workingRoot();
    const ledger = host.ledger();
    const job = {
      jobId, type, shotId, shot: plan.shot.name, model: plan.model, status: 'running',
      startedAt: new Date().toISOString(), finishedAt: null, path: null, takeId: null, error: null
    };
    jobs.set(jobId, job);
    for (const id of jobs.keys()) {
      if (jobs.size <= KEEP_JOBS) break;
      if (jobs.get(id).status !== 'running') jobs.delete(id);
    }
    // On the server's books like any other generation: if this process dies the
    // app finds the line, with what the result was for, the next time it loads.
    ledger.begin({
      jobId, kind: type, model: plan.model,
      context: ledgerContext({
        label: plan.shot.name, target: { shotId },
        request: { model: plan.model, providerFamily: plan.request.providerFamily, prompt: plan.request.prompt, settings: { jobType: type, resolution: plan.resolution } },
        take: plan.take
      })
    });

    job.running = (async () => {
      let finished = null;
      try {
        finished = await host.run(type, plan.request, facts => ledger.report(jobId, facts));
        if (host.workingRoot() !== root) throw new Error(`Another project was opened while this ran. The file is in that project's folder: ${finished.filePath}`);
        let takeId = null;
        mutate(document => {
          takeId = commands.newId(document, 'take');
          return commands.recordTake(document, {
            ...plan.take, id: takeId, path: finished.filePath, name: `Iteration ${Date.now().toString().slice(-4)}`, provider: finished.provider
          });
        });
        ledger.finish(jobId, finished);
        ledger.forget([jobId]);
        Object.assign(job, { status: 'completed', path: finished.filePath, takeId });
      } catch (error) {
        ledger.fail(jobId, error);
        Object.assign(job, { status: 'failed', path: finished?.filePath || null, error: error.message });
      }
      job.finishedAt = new Date().toISOString();
    })();

    return { ...publicJob(job), price: describePlan(plan).price };
  }

  // --- the tools -------------------------------------------------------------------

  return {
    listProjects: () => host.projects(),

    getProject() {
      const { state } = read();
      const assets = assetLibraryView(state);
      return {
        project: host.projects().find(entry => entry.active)?.name || null,
        defaults: {
          imageModel: state.imageModel, imageResolution: state.imageResolution,
          videoModel: state.videoModel, videoResolution: state.videoResolution, videoDuration: state.videoDuration
        },
        scenes: scenesView(state).map((scene, sceneIndex) => ({
          id: scene.id, number: sceneIndex + 1, name: scene.name,
          shots: (scene.shots || []).map((shot, index) => shotSummary({ shot, index }))
        })),
        assets: assets.map(asset => ({ id: asset.id, tag: asset.tag, type: asset.type, name: asset.name, images: (asset.images || []).length }))
      };
    },

    getShot({ shotId }) {
      const { state } = read();
      const { shot, scene, index } = locate(state, shotId);
      return {
        ...shotSummary({ shot, index }),
        scene: { id: scene.id, name: scene.name },
        setup: shot.setup, dialogue: shot.dialogue, notes: shot.notes,
        imagePrompt: shot.draftImagePrompt || '', videoPrompt: shot.draftVideoPrompt || '',
        overrides: Object.fromEntries(['imageModel', 'imageResolution', 'videoModel', 'videoResolution', 'videoDuration'].map(key => [key, shot[key] || null])),
        selectedImage: shot.selectedImage, selectedVideo: shot.selectedVideo,
        imageTakes: takesOf(shot.imagePrompts), videoTakes: takesOf(shot.videoPrompts)
      };
    },

    listAssets() {
      const { state } = read();
      return assetLibraryView(state).map(asset => ({
        id: asset.id, tag: asset.tag, type: asset.type, name: asset.name, description: asset.description,
        shotDescription: asset.shotDescription || '', images: asset.images || [], primaryImage: asset.primaryImage || null
      }));
    },

    listModels({ type, provider, lastFrameOnly }) {
      read();
      const list = type === 'image' ? IMAGE_MODELS : VIDEO_MODELS;
      return list
        .filter(model => !provider || model.provider === provider)
        .filter(model => !lastFrameOnly || model.lastFrame)
        .map(model => {
          const caps = modelCapabilities(type, model.id);
          return {
            id: model.id, label: model.label, provider: model.provider,
            price: priceLabel(model, type === 'image' ? 'image' : 'clip') || 'unknown',
            referenceImages: caps.maxRefImages, needsImage: caps.refMode === 'required',
            ...(type === 'video' ? { lastFrame: caps.lastFrame, referenceAudio: caps.maxRefAudio, referenceVideo: caps.maxRefVideo, durations: caps.durations } : {}),
            sizes: caps.sizes.map(size => size.value)
          };
        });
    },

    listMedia({ kind, limit = 50 }) {
      const { state } = read();
      return Object.values(state.media || {})
        .filter(record => !kind || record.kind === kind)
        .filter(record => !record.archived)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, limit)
        .map(record => ({ id: record.id, kind: record.kind, name: record.name || path.posix.basename(record.path), path: record.path, createdAt: record.createdAt || null }));
    },

    async viewMedia({ media }) {
      const { state } = read();
      const record = mediaById(state, media) || mediaByPath(state, media);
      if (!record) throw new Error(`"${media}" is not in this project's media. Call list_media for what is.`);
      if (record.external) throw new Error('That one lives at a web address, not in the project folder.');
      return { path: record.path, ...(await host.thumbnail(record.path, record.kind)) };
    },

    previewGeneration({ type, shotId, ...overrides }) {
      const { state } = read();
      checkModel(type, overrides.model);
      const plan = planGeneration(state, { shotId, type, ...overrides });
      if (!plan) locate(state, shotId);
      return describePlan(plan);
    },

    getShotListBrief({ sourceMaterial = '' }) {
      const { state } = read();
      return buildLlmImportPrompt({
        assetLibrary: assetLibraryView(state), sourceMaterial, intro: promptText(migratePromptSettings(state), 'importIntro')
      });
    },

    importShotList({ document }) {
      const parsed = typeof document === 'string' ? extractJsonDocument(document) : document;
      const normalised = normalizeImportedShotList(parsed);
      const incoming = migrateProjectV2({ scenes: normalised.scenes, assetLibrary: normalised.assets }).state;
      let summary;
      const next = mutate(state => {
        const merged = mergeProject(state, incoming, { mode: 'append' });
        summary = merged.summary;
        return merged.state;
      });
      const added = scenesView(next).slice(-summary.scenes);
      const assets = assetLibraryView(next);
      const undefinedTags = [...new Set(added.flatMap(scene => scene.shots)
        .flatMap(shot => [shot.draftImagePrompt, shot.draftVideoPrompt].flatMap(extractTags))
        .filter(tag => !findAssetByTag(assets, tag)))];
      return {
        scenesAdded: summary.scenes, shotsAdded: summary.shots, assetsAdded: summary.assetsAdded, assetsMerged: summary.assetsMerged,
        warnings: normalised.warnings, undefinedTags,
        scenes: added.map(scene => ({ id: scene.id, name: scene.name, shots: scene.shots.map(shot => ({ id: shot.id, name: shot.name })) }))
      };
    },

    addShot({ sceneId, afterShotId, ...fields }) {
      checkModel('image', fields.imageModel);
      checkModel('video', fields.videoModel);
      let id;
      const next = mutate(state => {
        const scenes = state.scenes || [];
        const scene = afterShotId
          ? scenes.find(entry => (entry.shots || []).some(shot => shot.id === afterShotId))
          : sceneId ? scenes.find(entry => entry.id === sceneId) : scenes[scenes.length - 1];
        if (!scene) throw new Error('No such scene. Call get_project for the current ids.');
        const shots = [...(scene.shots || [])];
        const patch = Object.fromEntries(Object.entries(fields).filter(([key, value]) => SHOT_FIELDS[key] && value !== undefined).map(([key, value]) => [SHOT_FIELDS[key], value]));
        const shot = commands.createShot({ name: `Shot ${shots.length + 1}`, ...patch });
        id = shot.id;
        shots.splice(afterShotId ? shots.findIndex(entry => entry.id === afterShotId) + 1 : shots.length, 0, shot);
        return { ...state, scenes: scenes.map(entry => (entry.id === scene.id ? { ...entry, shots } : entry)) };
      });
      return shotSummary(locate(next, id));
    },

    updateShot({ shotId, ...fields }) {
      checkModel('image', fields.imageModel);
      checkModel('video', fields.videoModel);
      const next = mutate(state => {
        locate(state, shotId);
        const patch = Object.fromEntries(Object.entries(fields).filter(([key, value]) => SHOT_FIELDS[key] && value !== undefined).map(([key, value]) => [SHOT_FIELDS[key], value]));
        return commands.updateShot(state, shotId, patch);
      });
      return shotSummary(locate(next, shotId));
    },

    async setFrames({ shotId, firstFrame, lastFrame }) {
      const { state } = read();
      const here = allShots(state).findIndex(entry => entry.shot.id === shotId);
      if (here < 0) locate(state, shotId);
      const neighbour = (offset) => allShots(state)[here + offset]?.shot;
      const resolve = async (value, field) => {
        if (value === undefined || value === null) return value;
        if (value === 'previous_shot') {
          const shot = neighbour(-1);
          if (!shot?.selectedVideo) throw new Error('The previous shot has no selected video to take a frame from.');
          return host.lastFrameOf(shot.selectedVideo);
        }
        if (value === 'next_shot') {
          const start = firstFrameOf(neighbour(1));
          if (!start) throw new Error('The next shot has no image yet.');
          return start;
        }
        return field && resolveImage(state, value);
      };
      const first = await resolve(firstFrame, 'firstFrame');
      const last = await resolve(lastFrame, 'lastFrame');
      const next = mutate(document => {
        let out = document;
        if (first !== undefined) out = commands.setShotFrame(out, shotId, 'firstFrame', first);
        if (last !== undefined) out = commands.setShotFrame(out, shotId, 'lastFrame', last);
        return out;
      });
      const plan = planGeneration(next, { shotId, type: 'video' });
      return { ...shotSummary(locate(next, shotId)), videoModel: plan.model, problem: plan.problem };
    },

    upsertAsset({ tag, ...fields }) {
      const clean = String(tag || '').trim().replace(/^<|>$/g, '');
      if (!/^[\w-]+$/.test(clean)) throw new Error('A tag is a single word: letters, digits, _ or -.');
      const next = mutate(state => {
        const existing = findAssetByTag(assetLibraryView(state), clean);
        return commands.upsertAsset(state, existing
          ? { ...existing, lookId: existing.lookId, ...fields }
          : { tag: clean, name: clean, type: 'character', images: [], ...fields });
      });
      const asset = findAssetByTag(assetLibraryView(next), clean);
      return { id: asset.id, tag: asset.tag, type: asset.type, name: asset.name, description: asset.description };
    },

    selectTake({ shotId, takeId }) {
      const next = mutate(state => {
        const take = state.takes?.[takeId];
        if (!take || take.owner?.shotId !== shotId) throw new Error('That take does not belong to that shot. Call get_shot for its takes.');
        return commands.selectTake(state, shotId, take.kind, takeId);
      });
      return shotSummary(locate(next, shotId));
    },

    generateImage: (input) => generate('image', input),
    generateVideo: (input) => generate('video', input),

    async getJob({ jobId, waitSeconds = 0 }) {
      const job = jobs.get(jobId);
      if (!job) throw new Error(`No job ${jobId} since the server started. Finished generations are on their shot: call get_shot.`);
      if (job.status === 'running' && waitSeconds > 0) {
        let timer;
        await Promise.race([job.running, new Promise(resolve => { timer = setTimeout(resolve, waitSeconds * 1000); })]);
        clearTimeout(timer);
      }
      return publicJob(job);
    },
    listJobs: () => [...jobs.values()].reverse().map(publicJob)
  };
}
