import test from 'node:test';
import assert from 'node:assert/strict';
import { groupSignature } from '../schema/groupKey.js';
import { cardOfPath, pendingJobs, recipeCards } from './takes.js';

const group = (id, rawPrompt, outputs) => ({ id, rawPrompt, model: 'm', resolution: '16:9', outputs });
const take = (id, at) => ({ id, path: `${id}.png`, createdAt: at });

test('only open jobs of this shot and kind count as pending', () => {
  const jobs = {
    a: { id: 'a', kind: 'image', status: 'running', target: { shotId: 's1' }, submittedAt: '2' },
    b: { id: 'b', kind: 'image', status: 'completed', target: { shotId: 's1' } },
    c: { id: 'c', kind: 'video', status: 'running', target: { shotId: 's1' } },
    d: { id: 'd', kind: 'image', status: 'queued', target: { shotId: 's2' } },
    e: { id: 'e', kind: 'image', status: 'waiting-provider', target: { shotId: 's1' }, submittedAt: '1' }
  };
  assert.deepEqual(pendingJobs(jobs, 's1', 'image').map(job => job.id), ['e', 'a']);
});

test('takes sit under the recipe that made them, and cards run newest first', () => {
  const old = group('g1', 'a cat', [take('t1', '2026-01-01'), take('t2', '2026-01-03')]);
  const recent = group('g2', 'a dog', [take('t3', '2026-01-05')]);
  const cards = recipeCards('image', [old, recent]);
  assert.deepEqual(cards.map(card => card.id), ['g2', 'g1']);
  assert.deepEqual(cards[1].takes.map(entry => entry.id), ['t2', 't1']);
  assert.equal(cards[1].number, 1);
  assert.equal(cardOfPath(cards, 't1.png').id, 'g1');
  assert.equal(cardOfPath(cards, 'nope.png'), null);
});

test('a job repeating a recipe waits on that card and lifts it to the top', () => {
  const g1 = group('g1', 'a cat', [take('t1', '2026-01-01')]);
  const g2 = group('g2', 'a dog', [take('t2', '2026-01-05')]);
  const job = { id: 'j1', status: 'running', submittedAt: '2026-01-09', target: { shotId: 's', recipeKey: groupSignature('image', g1) } };
  const cards = recipeCards('image', [g1, g2], [job]);
  assert.equal(cards[0].id, 'g1');
  assert.deepEqual(cards[0].pending.map(entry => entry.id), ['j1']);
});

test('jobs with a new recipe share one card of their own, built from the request', () => {
  const g1 = group('g1', 'a cat', [take('t1', '2026-01-01')]);
  const jobs = ['j1', 'j2'].map(id => ({ id, status: 'running', submittedAt: '2026-01-09', request: { prompt: 'a bird', model: 'x' }, target: { recipeKey: 'new' } }));
  const cards = recipeCards('image', [g1], jobs);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].group, null);
  assert.equal(cards[0].prompt, 'a bird');
  assert.equal(cards[0].pending.length, 2);
});
