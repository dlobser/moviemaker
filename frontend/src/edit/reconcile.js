// Keeping the edit in step with the shot list as the shot list changes.
//
// A clip that follows its shot needs none of this for content: it resolves
// through the shot every time it is drawn, so a newly selected take is picked
// up for free. A pinned clip holds its take on purpose. What this handles is
// *structure* — shots that appeared, shots that were deleted, shots that were
// reordered — where guessing would destroy work. A clip belongs to a shot
// whether it follows it or is pinned to one of its takes.
//
// So nothing here runs on its own. Each change is offered, counted, and applied
// only when asked, because "the running order changed underneath me while I was
// cutting" is a far worse outcome than "I had to click a button".
//
// The one rule throughout: reordering and inserting must preserve trims,
// transitions and links. Rebuilding from scratch is a separate, deliberate act.

import { clipShotId, createVideoClip, newShotSource, selectedTakeIdOf } from './model.js';
import { normalize } from './timing.js';

const scenesOf = (project) => (Array.isArray(project) ? project : (project?.scenes || []));

/** Every shot in story order that has something to show. */
export function storyOrder(project) {
  const shots = [];
  for (const scene of scenesOf(project)) {
    for (const shot of scene.shots || []) {
      if (!selectedTakeIdOf(shot)) continue;
      shots.push(shot);
    }
  }
  return shots;
}

/**
 * What differs between the shot list and the timeline.
 *
 * `reordered` compares only the shots present in both, so a pending insertion
 * does not also register as a reorder and get counted twice.
 *
 * `project` carries the document's `scenes` and `takes`; a timing context
 * does. A pinned clip whose take is gone belongs to no shot any more, and is
 * an orphan like a follow clip whose shot is gone.
 */
export function diffShots(edit, project) {
  const story = storyOrder(project);
  const storyIds = story.map(shot => shot.id);
  const storySet = new Set(storyIds);

  const placed = [];
  const orphaned = [];
  for (const clip of edit.video || []) {
    const kind = clip.source?.kind;
    if (kind !== 'shot' && kind !== 'take') continue;
    const shotId = clipShotId(clip, project);
    if (shotId && storySet.has(shotId)) placed.push(shotId);
    else orphaned.push(clip.id);
  }

  const placedSet = new Set(placed);
  const added = story.filter(shot => !placedSet.has(shot.id));

  // Compare the shared shots in each order, ignoring anything not in both.
  const timelineShared = placed.filter(id => storySet.has(id));
  const storyShared = storyIds.filter(id => placedSet.has(id));
  const reordered = timelineShared.join('|') !== storyShared.join('|');

  return { added, orphaned, reordered, total: added.length + orphaned.length + (reordered ? 1 : 0) };
}

/**
 * Put new shots where the story says they belong.
 *
 * A shot inserted between two others in the shot list lands between their clips
 * rather than at the end of the timeline, which is almost always what was meant
 * — you added a shot to a scene, not an epilogue. The new clip is pinned to
 * the take the shot shows now, like every clip made after the v2 migration.
 */
export function insertNewShots(edit, scenes, ctx) {
  const { added } = diffShots(edit, ctx);
  if (added.length === 0) return edit;

  const storyIds = storyOrder(ctx).map(shot => shot.id);
  const rank = new Map(storyIds.map((id, index) => [id, index]));
  const video = [...edit.video];

  for (const shot of added) {
    const clip = createVideoClip(newShotSource(shot));
    const target = rank.get(shot.id);

    // Sit after the last clip whose shot comes earlier in the story. Clips for
    // shots no longer in the list are skipped rather than used as landmarks.
    let index = video.length;
    for (let position = 0; position < video.length; position += 1) {
      const otherId = clipShotId(video[position], ctx);
      const otherRank = otherId != null ? rank.get(otherId) : undefined;
      if (otherRank === undefined) continue;
      if (otherRank > target) { index = position; break; }
    }
    video.splice(index, 0, clip);
    rank.set(shot.id, target);
  }

  return normalize({ ...edit, video }, ctx);
}

/** Drop clips whose shot has been deleted, and any audio linked to them. */
export function pruneOrphans(edit, scenes, ctx) {
  const { orphaned } = diffShots(edit, ctx);
  if (orphaned.length === 0) return edit;

  const gone = new Set(orphaned);
  const video = edit.video.filter(clip => !gone.has(clip.id));
  const audio = (edit.audio || []).map(track => ({
    ...track,
    clips: (track.clips || []).filter(clip => !gone.has(clip.link?.clipId))
  }));

  return normalize({ ...edit, video, audio }, ctx);
}

/**
 * Sort the timeline back into story order without losing any work.
 *
 * This is the difference between this and "Match story order", which throws the
 * edit away and reassembles: here every clip keeps its trim, its transition and
 * anything linked to it, and only the running order changes. Clips whose shot
 * has gone stay put relative to the clip they currently follow.
 */
export function matchStoryOrder(edit, scenes, ctx) {
  const rank = new Map(storyOrder(ctx).map((shot, index) => [shot.id, index]));

  // Decorate with the current position so the sort is stable, and so a clip
  // with no story rank keeps the neighbour it already had.
  const decorated = edit.video.map((clip, index) => {
    const shotId = clipShotId(clip, ctx);
    const order = shotId != null && rank.has(shotId) ? rank.get(shotId) : null;
    return { clip, index, order };
  });

  // Unranked clips inherit the rank of the nearest ranked clip before them, so
  // they travel with the part of the edit they were sitting in.
  let carried = -1;
  for (const entry of decorated) {
    if (entry.order === null) entry.order = carried + 0.5;
    else carried = entry.order;
  }

  decorated.sort((a, b) => (a.order - b.order) || (a.index - b.index));
  return normalize({ ...edit, video: decorated.map(entry => entry.clip) }, ctx);
}

/** Apply whichever reconciliations were asked for, in a safe order. */
export function reconcile(edit, scenes, ctx, { add = false, prune = false, reorder = false } = {}) {
  let next = edit;
  if (prune) next = pruneOrphans(next, scenes, ctx);
  if (add) next = insertNewShots(next, scenes, ctx);
  if (reorder) next = matchStoryOrder(next, scenes, ctx);
  return next;
}
