// Bringing one v2 document into another (SCHEMA_V2.md §5.3: "imports migrate
// the incoming document before merging").
//
// Every import ends here: a shot list an assistant wrote, a full project
// export, a project branched from another. The caller migrates what it was
// given to v2 first, so this only ever joins two documents of the same shape.
//
// Two documents made apart share nothing but paths. Their ids were minted
// independently, so an incoming id may already be taken, and the same file
// may be a record in both. So everything incoming is rewritten on the way in:
//
//   media   joined on path. A file the project already knows keeps the
//           project's record and id; the incoming record only adds a place on
//           the board where the project had none.
//   assets  joined on tag. An asset the project already defines keeps its
//           looks and its images; the import may fill in text it lacked and
//           images where it had none. An import never clobbers reference
//           images attached locally.
//   scenes, shots, takes, looks, bindings, clips
//           keep their ids unless one is taken, in which case a new one is
//           minted and every pointer at the old one follows.
//
// Nothing is deleted from the project except, in `replace` mode, its scenes
// and what only they owned (their takes, the references bound to them). The
// files those takes made stay in the library.

import { createIdMinter } from '../schema/ids.js';
import { pathKey } from '../schema/paths.js';
import { deleteScene } from './commands.js';

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const tagKey = (tag) => String(tag || '').trim().toLowerCase();

const sharedMinter = createIdMinter();

/**
 * Merge `incoming` (a v2 document) into `base` (the open project).
 *
 * `mode`     'replace' drops the project's scenes for the incoming ones;
 *            'append' adds the incoming scenes after them.
 * `full`     true for a whole-project import: the incoming edit and compiled
 *            video replace the project's. A shot list carries neither.
 *
 * Returns `{ state, summary }`, where `summary` counts what came in:
 * `{ scenes, shots, assetsAdded, assetsMerged, mediaAdded, mediaJoined,
 *    takes, bindings, remapped }`.
 */
export function mergeProject(base, incoming, { mode = 'replace', full = false } = {}, ctx = {}) {
  const ids = ctx.ids || sharedMinter;
  const summary = {
    scenes: 0, shots: 0, assetsAdded: 0, assetsMerged: 0,
    mediaAdded: 0, mediaJoined: 0, takes: 0, bindings: 0, remapped: 0
  };

  // --- what the project keeps -------------------------------------------------

  let kept = base;
  if (mode === 'replace') {
    for (const scene of list(base.scenes)) kept = deleteScene(kept, scene.id);
  }

  const media = { ...(kept.media || {}) };
  const takes = { ...(kept.takes || {}) };
  const assetLibrary = [...list(kept.assetLibrary)];
  const bindings = [...list(kept.bindings)];

  const taken = new Set([
    ...Object.keys(media), ...Object.keys(takes), ...Object.keys(kept.jobs || {}),
    ...bindings.map(binding => binding?.id),
    ...list(kept.runs).map(run => run?.id),
    ...list(kept.scenes).flatMap(scene => [scene?.id, ...list(scene?.shots).map(shot => shot?.id)]),
    ...assetLibrary.flatMap(asset => [asset?.id, ...list(asset?.looks).map(look => look?.id)]),
    ...list(kept.edit?.video).map(clip => clip?.id),
    ...list(kept.edit?.audio).flatMap(track => [track?.id, ...list(track?.clips).map(clip => clip?.id)]),
    ...list(kept.edit?.bin).map(item => item?.id)
  ].filter(Boolean));

  /** Keep an incoming id if it is free; otherwise mint one in its place. */
  const claim = (id, prefix) => {
    let next = typeof id === 'string' && id && !taken.has(id) ? id : null;
    if (!next) {
      do { next = ids.mint(prefix); } while (taken.has(next));
      if (id) summary.remapped += 1;
    }
    taken.add(next);
    return next;
  };

  // --- media: joined on path ----------------------------------------------------

  const mediaByKey = new Map(Object.values(media).filter(isObject).map(record => [pathKey(record.path), record.id]));
  const mediaMap = new Map();
  const addedMedia = new Set();   // ids of records this merge created
  for (const record of Object.values(incoming.media || {})) {
    if (!isObject(record) || !pathKey(record.path)) continue;
    const existingId = mediaByKey.get(pathKey(record.path));
    if (existingId) {
      mediaMap.set(record.id, existingId);
      summary.mediaJoined += 1;
      continue;
    }
    const id = claim(record.id, 'med');
    media[id] = { ...record, id };
    mediaByKey.set(pathKey(record.path), id);
    mediaMap.set(record.id, id);
    addedMedia.add(id);
    summary.mediaAdded += 1;
  }
  const mediaId = (id) => (id ? mediaMap.get(id) ?? null : null);

  // --- ids for everything else, claimed before anything is rewritten -------------

  const sceneMap = new Map();
  const shotMap = new Map();
  for (const scene of list(incoming.scenes)) {
    sceneMap.set(scene.id, claim(scene.id, 'scene'));
    for (const shot of list(scene.shots)) shotMap.set(shot.id, claim(shot.id, 'shot'));
  }
  const takeMap = new Map();
  for (const take of Object.values(incoming.takes || {})) {
    if (isObject(take)) takeMap.set(take.id, claim(take.id, 'take'));
  }
  const takeId = (id) => (id ? takeMap.get(id) ?? null : null);

  // --- assets: joined on tag ------------------------------------------------------

  const assetMap = new Map();
  const lookMap = new Map();
  const mapImages = (images) => list(images)
    .map(image => ({ ...image, mediaId: mediaId(image?.mediaId) }))
    .filter(image => image.mediaId);

  for (const asset of list(incoming.assetLibrary)) {
    if (!isObject(asset)) continue;
    const index = assetLibrary.findIndex(existing => tagKey(existing?.tag) === tagKey(asset.tag));
    const incomingDefault = list(asset.looks).find(look => look?.id === asset.defaultLookId) || list(asset.looks)[0] || null;

    if (index >= 0) {
      const existing = assetLibrary[index];
      const existingDefault = list(existing.looks).find(look => look?.id === existing.defaultLookId) || list(existing.looks)[0];
      assetMap.set(asset.id, existing.id);
      for (const look of list(asset.looks)) lookMap.set(look.id, existingDefault?.id ?? null);

      // Text the project lacked is filled in; images arrive only where the
      // project's own look has none. Anything a shot can see that moved is
      // counted on the look, as any other edit would be.
      const takesImages = existingDefault && list(existingDefault.images).length === 0 && list(incomingDefault?.images).length > 0;
      const takesText = (!existing.description && asset.description) || (!existing.name && asset.name);
      const fillsShotText = existingDefault && !existingDefault.shotDescription && incomingDefault?.shotDescription;
      if (takesImages || takesText || fillsShotText || (asset.type && asset.type !== existing.type)) {
        const at = new Date((ctx.now || Date.now)()).toISOString();
        const fields = [];
        if (!existing.name && asset.name) fields.push('name');
        if (fillsShotText) fields.push('shotDescription');
        else if (!existing.description && asset.description && !existingDefault?.shotDescription) fields.push('description');
        if (takesImages) fields.push('images', 'primary');
        assetLibrary[index] = {
          ...existing,
          type: asset.type || existing.type,
          name: existing.name || asset.name,
          description: existing.description || asset.description || '',
          updatedAt: fields.length > 0 ? at : (existing.updatedAt ?? null),
          looks: list(existing.looks).map(look => {
            if (look.id !== existingDefault.id) return look;
            const next = {
              ...look,
              shotDescription: look.shotDescription || incomingDefault?.shotDescription || '',
              prompt: look.prompt || incomingDefault?.prompt || '',
              images: takesImages ? mapImages(incomingDefault.images) : look.images
            };
            if (fields.length === 0) return next;
            const revision = (Number.isInteger(look.revision) ? look.revision : 1) + 1;
            return { ...next, revision, updatedAt: at, history: [{ revision, at, fields }, ...list(look.history)].slice(0, 20) };
          })
        };
      }
      summary.assetsMerged += 1;
      continue;
    }

    const id = claim(asset.id, 'asset');
    assetMap.set(asset.id, id);
    const looks = list(asset.looks).map(look => {
      const lookId = claim(look.id, 'look');
      lookMap.set(look.id, lookId);
      return { ...look, id: lookId, images: mapImages(look.images) };
    });
    assetLibrary.push({
      ...asset,
      id,
      looks,
      defaultLookId: lookMap.get(asset.defaultLookId) || looks[0]?.id || null
    });
    summary.assetsAdded += 1;
  }

  // --- takes ------------------------------------------------------------------------

  for (const take of Object.values(incoming.takes || {})) {
    if (!isObject(take)) continue;
    const mapped = mediaId(take.mediaId);
    const owner = take.owner?.shotId ? shotMap.get(take.owner.shotId) : null;
    if (!mapped || (take.owner?.shotId && !owner)) {
      takeMap.delete(take.id);
      continue;
    }
    const id = takeMap.get(take.id);
    const recipe = isObject(take.recipe)
      ? {
        ...take.recipe,
        ...(Array.isArray(take.recipe.primaryInputs) ? { primaryInputs: take.recipe.primaryInputs.map(mediaId).filter(Boolean) } : {}),
        ...(Array.isArray(take.recipe.excludedInputs) ? { excludedInputs: take.recipe.excludedInputs.map(mediaId).filter(Boolean) } : {})
      }
      : take.recipe;
    const assetRevisions = isObject(take.assetRevisions)
      ? Object.fromEntries(Object.entries(take.assetRevisions).map(([assetId, stamp]) => [
        assetMap.get(assetId) || assetId,
        { ...stamp, lookId: lookMap.get(stamp?.lookId) ?? stamp?.lookId ?? null, primaryMediaId: mediaId(stamp?.primaryMediaId) }
      ]))
      : take.assetRevisions;
    takes[id] = {
      ...take,
      id,
      owner: owner ? { shotId: owner } : null,
      mediaId: mapped,
      recipe,
      inputs: list(take.inputs).map(input => ({ ...input, mediaId: mediaId(input?.mediaId) })),
      assetRevisions,
      parentTakeId: takeId(take.parentTakeId),
      // The job that made it stayed behind in the other project.
      jobId: null
    };
    summary.takes += 1;
  }
  // Where a file came from points at a take or at another file, and both have
  // new ids here. A record this merge created has its pointers rewritten, or
  // cleared where what they named did not come along. A record the project
  // already had keeps its own history, and gains the incoming take as its
  // maker only where the project knew of none.
  for (const [from, to] of mediaMap) {
    const origin = incoming.media[from]?.origin;
    const record = media[to];
    if (!isObject(origin) || !record) continue;
    const madeBy = origin.takeId && takes[takeId(origin.takeId)] ? takeId(origin.takeId) : null;
    if (addedMedia.has(to)) {
      const source = origin.sourceMediaId && media[mediaId(origin.sourceMediaId)] ? mediaId(origin.sourceMediaId) : null;
      media[to] = { ...record, origin: { ...origin, takeId: madeBy, sourceMediaId: source } };
    } else if (madeBy && !record.origin?.takeId && ['unknown', 'generated'].includes(record.origin?.type)) {
      media[to] = { ...record, origin: { ...record.origin, type: 'generated', takeId: madeBy } };
    }
  }

  // --- scenes and shots ---------------------------------------------------------------

  const incomingScenes = list(incoming.scenes).map(scene => ({
    ...scene,
    id: sceneMap.get(scene.id),
    sceneConcatenatedVideo: mediaId(scene.sceneConcatenatedVideo),
    shots: list(scene.shots).map(shot => {
      const selection = {
        image: takes[takeId(shot.selection?.image)] ? takeId(shot.selection.image) : null,
        video: takes[takeId(shot.selection?.video)] ? takeId(shot.selection.video) : null
      };
      const assetLooks = {};
      for (const [assetId, lookId] of Object.entries(isObject(shot.assetLooks) ? shot.assetLooks : {})) {
        const asset = assetLibrary.find(entry => entry.id === assetMap.get(assetId));
        const mappedLook = lookMap.get(lookId);
        if (asset && mappedLook && mappedLook !== asset.defaultLookId && list(asset.looks).some(look => look.id === mappedLook)) {
          assetLooks[asset.id] = mappedLook;
        }
      }
      summary.shots += 1;
      return {
        ...shot,
        id: shotMap.get(shot.id),
        selection,
        selectionLog: list(shot.selectionLog)
          .map(entry => ({ ...entry, takeId: takeId(entry?.takeId) }))
          .filter(entry => entry.takeId && takes[entry.takeId]),
        lipSyncAudio: mediaId(shot.lipSyncAudio),
        audioRefs: list(shot.audioRefs).map(mediaId).filter(Boolean),
        videoRefs: list(shot.videoRefs).map(mediaId).filter(Boolean),
        firstFrame: mediaId(shot.firstFrame),
        lastFrame: mediaId(shot.lastFrame),
        refExclusions: list(shot.refExclusions).map(mediaId).filter(Boolean),
        assetLooks
      };
    })
  }));
  summary.scenes = incomingScenes.length;
  const scenes = [...list(kept.scenes), ...incomingScenes].map((scene, index) => ({ ...scene, number: index + 1 }));

  // --- the board and its bindings ---------------------------------------------------------

  // A file both documents know, on the board only in the incoming one, goes on
  // the project's board, after what is already there.
  let boardEnd = Math.max(-1, ...Object.values(media).map(record => record?.reference?.order).filter(Number.isFinite));
  const incomingBoard = Object.values(incoming.media || {})
    .filter(record => isObject(record?.reference))
    .sort((a, b) => (a.reference.order ?? 0) - (b.reference.order ?? 0));
  for (const record of incomingBoard) {
    const to = mediaMap.get(record.id);
    if (!to || !media[to]) continue;
    // A file already on the project's board keeps the entry it has.
    if (media[to].reference && !addedMedia.has(to)) continue;
    boardEnd += 1;
    media[to] = { ...media[to], reference: { ...record.reference, order: boardEnd } };
  }

  const targetOf = (binding) => {
    if (binding.scope === 'project') return null;
    if (binding.scope === 'scene') return sceneMap.get(binding.targetId) ?? undefined;
    if (binding.scope === 'shot') return shotMap.get(binding.targetId) ?? undefined;
    return lookMap.get(binding.targetId) ?? undefined;
  };
  for (const binding of list(incoming.bindings)) {
    if (!isObject(binding)) continue;
    const mapped = mediaId(binding.mediaId);
    const targetId = targetOf(binding);
    if (!mapped || targetId === undefined || !media[mapped]?.reference) continue;
    if (binding.scope === 'asset-look') {
      const look = assetLibrary.flatMap(asset => list(asset.looks)).find(entry => entry.id === targetId);
      if (!look || list(look.images).some(image => image.mediaId === mapped)) continue;
    }
    const same = (entry) => entry.mediaId === mapped && entry.scope === binding.scope
      && (binding.scope === 'project' || entry.targetId === targetId);
    if (bindings.some(same)) continue;
    const siblings = bindings.filter(entry => entry.scope === binding.scope && (binding.scope === 'project' || entry.targetId === targetId));
    bindings.push({
      ...binding,
      id: claim(binding.id, 'bind'),
      mediaId: mapped,
      targetId,
      order: siblings.length ? Math.max(...siblings.map(entry => Number(entry.order) || 0)) + 1 : (Number(binding.order) || 0)
    });
    summary.bindings += 1;
  }

  // --- the edit ------------------------------------------------------------------------------

  let edit = kept.edit;
  let concatenatedVideo = kept.concatenatedVideo ?? null;
  if (full) {
    const mapSource = (source) => {
      if (!isObject(source)) return source;
      if (source.kind === 'take') return { ...source, takeId: takeId(source.takeId) };
      if (source.kind === 'media') return { ...source, mediaId: mediaId(source.mediaId) };
      if (source.kind === 'shot') return { ...source, shotId: shotMap.get(source.shotId) ?? source.shotId };
      return source;
    };
    const mapBound = (bound) => {
      if (!isObject(bound)) return null;
      if (bound.takeId) return takeId(bound.takeId) ? { takeId: takeId(bound.takeId) } : null;
      if (bound.mediaId) return mediaId(bound.mediaId) ? { mediaId: mediaId(bound.mediaId) } : null;
      return null;
    };
    const resolves = (source) => !isObject(source)
      || (source.kind === 'take' ? Boolean(takes[source.takeId]) : source.kind === 'media' ? Boolean(media[source.mediaId]) : true);

    if (isObject(incoming.edit)) {
      const clipMap = new Map();
      const video = list(incoming.edit.video)
        .map(clip => {
          const id = claim(clip.id, 'vc');
          clipMap.set(clip.id, id);
          return { ...clip, id, source: mapSource(clip.source), boundTo: mapBound(clip.boundTo) };
        })
        .filter(clip => resolves(clip.source));
      const audio = list(incoming.edit.audio).map(track => ({
        ...track,
        id: claim(track.id, 'at'),
        clips: list(track.clips)
          .map(clip => ({
            ...clip,
            id: claim(clip.id, 'ac'),
            source: mapSource(clip.source),
            boundTo: mapBound(clip.boundTo),
            link: clip.link?.clipId && clipMap.has(clip.link.clipId) ? { ...clip.link, clipId: clipMap.get(clip.link.clipId) } : null,
            detachedFrom: clip.detachedFrom && clipMap.has(clip.detachedFrom) ? clipMap.get(clip.detachedFrom) : null
          }))
          .filter(clip => resolves(clip.source))
      }));
      const durations = {};
      for (const [from, probe] of Object.entries(isObject(incoming.edit.durations) ? incoming.edit.durations : {})) {
        const to = mediaId(from);
        if (to && !(to in durations)) durations[to] = probe;
      }
      edit = {
        ...incoming.edit,
        video,
        audio,
        bin: list(incoming.edit.bin)
          .map(item => ({ ...item, id: claim(item.id, 'bin'), mediaId: mediaId(item.mediaId) }))
          .filter(item => item.mediaId),
        durations
      };
    }
    concatenatedVideo = mediaId(incoming.concatenatedVideo);
  }

  return {
    state: { ...kept, scenes, assetLibrary, media, takes, bindings, edit, concatenatedVideo },
    summary
  };
}
