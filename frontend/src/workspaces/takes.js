// How a shot's takes are laid out in its pane: one card per recipe (the prompt
// and settings a take was made with), newest first, each holding its takes and
// the ones still on their way.

import { groupSignature } from '../schema/groupKey.js';

/** The most takes one click asks for. */
export const MAX_TAKES_AT_ONCE = 8;

/** The counts the composer and the Again buttons offer. */
export const TAKE_COUNTS = [1, 2, 3, 4, 6, 8];

const OPEN = new Set(['queued', 'running', 'waiting-provider']);

/** Generations of this shot and kind that have not come back yet, oldest first. */
export function pendingJobs(jobs, shotId, type) {
  return Object.values(jobs || {})
    .filter(job => job && OPEN.has(job.status) && job.kind === type && job.target?.shotId === shotId)
    .sort((a, b) => String(a.submittedAt || '').localeCompare(String(b.submittedAt || '')));
}

/**
 * The cards for one shot and kind.
 *
 * `groups` are the shot's prompt groups (each with its `outputs`); `pending`
 * its open jobs. A job lands on the card whose recipe it repeats. One with no
 * such card yet, because its recipe is new, gets a card of its own at the top,
 * built from what the job asked for.
 *
 * Cards are ordered by their latest activity: a pending job or the newest take.
 */
export function recipeCards(type, groups, pending = []) {
  const cards = (groups || []).map((group, index) => {
    const takes = [...(group.outputs || [])]
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return {
      id: group.id,
      number: index + 1,
      group,
      key: groupSignature(type, group),
      takes,
      pending: [],
      latest: takes[0]?.createdAt || ''
    };
  });
  const byKey = new Map(cards.map(card => [card.key, card]));
  const fresh = new Map();
  for (const job of pending) {
    const key = job.target?.recipeKey || `job:${job.id}`;
    const card = byKey.get(key) || fresh.get(key);
    if (card) {
      card.pending.push(job);
    } else {
      fresh.set(key, {
        id: `pending:${job.id}`,
        number: null,
        group: null,
        key,
        prompt: job.target?.rawPrompt || job.request?.prompt || '',
        model: job.request?.model || '',
        takes: [],
        pending: [job]
      });
    }
    const target = byKey.get(key) || fresh.get(key);
    const at = job.submittedAt || '';
    if (at > (target.latest || '')) target.latest = at;
  }
  return [...fresh.values(), ...cards]
    .sort((a, b) => String(b.latest || '').localeCompare(String(a.latest || '')));
}

/** The card holding the take at `path`, if any. */
export function cardOfPath(cards, path) {
  if (!path) return null;
  return cards.find(card => card.takes.some(take => take.path === path)) || null;
}

const COUNT_KEY = 'mm.takes.count';

/** How many takes one click makes, as this browser last left it. */
export function readTakeCount() {
  try {
    const n = Number(globalThis.localStorage?.getItem(COUNT_KEY));
    return TAKE_COUNTS.includes(n) ? n : 1;
  } catch {
    return 1;
  }
}

export function writeTakeCount(n) {
  try { globalThis.localStorage?.setItem(COUNT_KEY, String(n)); } catch { /* not kept */ }
}
