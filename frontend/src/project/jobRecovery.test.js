import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LEDGER_KINDS, adoptRunning, failLost, holdForLedger, ledgerContext, openLedgerJobs, planRecovery, settleEntry
} from './jobRecovery.js';
import { createContext, deleteShot, recordTake, startJob, updateJob } from './commands.js';
import { findAsset, findShot, lookFor, lookImages, mediaByPath, takesForShot } from './selectors.js';
import { migrateProjectV2 } from '../schema/migrateV2.js';
import { validateProject } from '../schema/validate.js';
import { seededRandom } from '../schema/ids.js';
import { FIXED_NOW, studioProject } from '../schema/fixtures/v1-studio.js';

const LATER = FIXED_NOW + 60_000;
const ctx = (at = LATER) => createContext({ now: () => at, random: seededRandom(23) });
const base = () => migrateProjectV2(studioProject(), { now: () => FIXED_NOW, random: seededRandom(7) }).state;
const sound = (state) => assert.deepEqual(validateProject(state), [], 'still a sound v2 document');

const NEW_IMAGE = 'assets/scenes/01_alley/shot-1/images/shot-1_v09.png';

/** What the page would have sent with an image generation for shot 1. */
const imageContext = (shotId = 'sh_1') => ledgerContext({
  label: 'Shot 1',
  target: { shotId },
  request: { model: 'fal-ai/flux/schnell', providerFamily: 'fal', prompt: 'a wet alley at night' },
  take: {
    shotId,
    kind: 'image',
    prompt: 'a wet alley at night',
    recipe: {
      rawPrompt: 'a wet alley at night', model: 'fal-ai/flux/schnell', resolution: '16:9', duration: null,
      primaryImagePaths: [], attachTaggedImages: true, excludedImagePaths: [],
      usePrePrompt: true, usePostPrompt: true, promptOverride: null
    },
    inputImagePaths: [],
    assetRevisions: {}
  }
});

const line = (overrides = {}) => ({
  jobId: 'job_gone',
  kind: 'image',
  status: 'completed',
  attached: false,
  delivered: false,
  model: 'fal-ai/flux/schnell',
  submittedAt: new Date(FIXED_NOW).toISOString(),
  finishedAt: new Date(FIXED_NOW + 30_000).toISOString(),
  provider: { requestId: 'req_9', seed: 77, modelVersion: null, endpoint: 'fal-ai/flux/schnell' },
  filePath: NEW_IMAGE,
  error: null,
  context: imageContext(),
  ...overrides
});

const withOpenJob = (state, id = 'job_gone', kind = 'image') => startJob(state, {
  id, kind, label: 'Shot 1', target: { shotId: 'sh_1' }, request: { model: 'fal-ai/flux/schnell', prompt: 'a wet alley at night' }
}, ctx());

// --- which jobs stay open across a load ----------------------------------------------------------

test('without a server behind the page, every open job died with it', () => {
  const state = withOpenJob(base());
  const held = holdForLedger(state, { server: false }, ctx());
  assert.deepEqual([held.jobs.job_gone.status, held.jobs.job_gone.error.message], ['failed', 'interrupted by reload']);
});

test('with a server, generations stay open for the ledger; local work that cannot be asked about does not', () => {
  let state = withOpenJob(base(), 'job_img', 'image');
  state = withOpenJob(state, 'job_vid', 'video');
  state = withOpenJob(state, 'job_sync', 'lipsync');
  state = startJob(state, { id: 'job_llm', kind: 'llm' }, ctx());
  state = startJob(state, { id: 'job_concat', kind: 'concat' }, ctx());
  state = updateJob(startJob(state, { id: 'job_render', kind: 'render' }, ctx()), 'job_render', { renderJobId: 'enc_4' }, ctx());
  state = startJob(state, { id: 'job_render_blind', kind: 'render' }, ctx());

  const held = holdForLedger(state, { server: true }, ctx());
  const statusOf = id => held.jobs[id].status;
  assert.deepEqual(['job_img', 'job_vid', 'job_sync'].map(statusOf), ['running', 'running', 'running']);
  assert.equal(statusOf('job_render'), 'running', 'an encoder with an id can still be polled');
  assert.deepEqual(['job_llm', 'job_concat', 'job_render_blind'].map(statusOf), ['failed', 'failed', 'failed']);
  assert.deepEqual(openLedgerJobs(held).sort(), ['job_img', 'job_sync', 'job_vid']);
  assert.deepEqual(LEDGER_KINDS, ['image', 'video', 'lipsync']);
});

// --- the plan ------------------------------------------------------------------------------------

test('a generation that finished while the page was away is settled, then forgotten once known', () => {
  const state = withOpenJob(base());
  const owned = new Set(openLedgerJobs(state));
  const plan = planRecovery(state, [line()], { owned, firstPass: true });
  assert.deepEqual([plan.settle.map(e => e.jobId), plan.forget, plan.lost, plan.poll], [['job_gone'], [], [], false]);

  const settled = settleEntry(state, line(), ctx()).state;
  const after = planRecovery(settled, [line()], { owned, firstPass: false });
  assert.deepEqual([after.settle, after.forget], [[], ['job_gone']]);
});

test('a job the page had open and the server never heard of is lost, as it always was', () => {
  const state = withOpenJob(base());
  const plan = planRecovery(state, [], { owned: new Set(['job_gone']), firstPass: true });
  assert.deepEqual(plan.lost, ['job_gone']);
  const failed = failLost(state, plan.lost, ctx());
  assert.deepEqual([failed.jobs.job_gone.status, failed.jobs.job_gone.error.message], ['failed', 'interrupted by reload']);
  assert.equal(failLost(failed, plan.lost, ctx()), failed, 'a job already closed is left alone');
});

test('a request still running on the server keeps being watched', () => {
  const state = withOpenJob(base());
  const running = line({ status: 'running', filePath: null, finishedAt: null });
  const plan = planRecovery(state, [running], { owned: new Set(['job_gone']), firstPass: true });
  assert.deepEqual([plan.settle, plan.adopt, plan.lost, plan.poll], [[], [], [], true]);
});

test('a running request whose page is gone is adopted even if the document never saved its job', () => {
  const state = base();
  const running = line({ status: 'running', filePath: null, finishedAt: null, attached: false });
  const plan = planRecovery(state, [running], { firstPass: true });
  assert.deepEqual([plan.adopt.map(e => e.jobId), plan.poll], [['job_gone'], true]);

  const adopted = adoptRunning(state, running, ctx());
  assert.deepEqual(
    [adopted.jobs.job_gone.status, adopted.jobs.job_gone.label, adopted.jobs.job_gone.target, adopted.jobs.job_gone.request.model],
    ['running', 'Shot 1', { shotId: 'sh_1' }, 'fal-ai/flux/schnell']
  );
  assert.equal(adoptRunning(adopted, running, ctx()), adopted, 'adopting twice changes nothing');
  sound(adopted);
});

test('a request another open page is waiting on is left to that page', () => {
  const state = base();
  const theirs = line({ status: 'running', filePath: null, finishedAt: null, attached: true });
  const atLoad = planRecovery(state, [theirs], { firstPass: true });
  assert.deepEqual([atLoad.adopt, atLoad.settle, atLoad.poll], [[], [], true], 'look again: the page may only just have closed');
  const later = planRecovery(state, [theirs], { firstPass: false });
  assert.deepEqual([later.adopt, later.settle, later.poll], [[], [], false]);

  const delivered = line({ delivered: true });
  assert.deepEqual(planRecovery(state, [delivered], { firstPass: false }).settle, [], 'answered to a page that is still open');
  assert.deepEqual(planRecovery(state, [delivered], { firstPass: true }).settle.length, 1, 'answered to a page that never saved it');
});

test('this page’s own requests are never settled from the ledger', () => {
  const state = withOpenJob(base());
  const plan = planRecovery(state, [line()], { owned: new Set(), live: new Set(['job_gone']), firstPass: true });
  assert.deepEqual([plan.settle, plan.forget, plan.lost, plan.poll], [[], [], [], false]);
  const missing = planRecovery(state, [], { owned: new Set(['job_gone']), live: new Set(['job_gone']), firstPass: true });
  assert.deepEqual(missing.lost, [], 'a request that has not reached the server yet is not lost');
});

// --- settling ------------------------------------------------------------------------------------

test('a finished generation becomes a take on its shot, selected, with what the provider said', () => {
  const state = withOpenJob(base());
  const before = takesForShot(state, 'sh_1', 'image').length;
  const { state: next, outcome, takeId, shotId } = settleEntry(state, line(), ctx());

  assert.deepEqual([outcome, shotId], ['recorded', 'sh_1']);
  const take = next.takes[takeId];
  assert.equal(takesForShot(next, 'sh_1', 'image').length, before + 1);
  assert.equal(findShot(next, 'sh_1').selection.image, takeId, 'you asked for it, so it is shown');
  assert.equal(mediaByPath(next, NEW_IMAGE).id, take.mediaId);
  assert.deepEqual([take.provider.requestId, take.provider.seed, take.jobId], ['req_9', 77, 'job_gone']);
  assert.equal(take.recipe.rawPrompt, 'a wet alley at night');
  assert.deepEqual(
    [next.jobs.job_gone.status, next.jobs.job_gone.resultTakeId, next.jobs.job_gone.resultMediaId],
    ['completed', takeId, take.mediaId]
  );
  sound(next);

  assert.equal(settleEntry(next, line(), ctx()).state, next, 'settling the same line twice changes nothing');
});

test('a finished generation the document has no job for still becomes a take, and gets its job', () => {
  const { state: next, outcome, takeId } = settleEntry(base(), line(), ctx());
  assert.equal(outcome, 'recorded');
  assert.deepEqual([next.jobs.job_gone.status, next.jobs.job_gone.label, next.jobs.job_gone.resultTakeId], ['completed', 'Shot 1', takeId]);
  sound(next);
});

test('a take recorded by the page before it went is not recorded again', () => {
  let state = withOpenJob(base());
  state = recordTake(state, { ...imageContext().take, id: 'take_first', path: NEW_IMAGE, jobId: 'job_gone' }, ctx());
  const count = Object.keys(state.takes).length;
  const plan = planRecovery(state, [line({ delivered: true })], { owned: new Set(['job_gone']), firstPass: true });
  assert.deepEqual([plan.settle, plan.forget], [[], ['job_gone']]);
  assert.equal(Object.keys(settleEntry(state, line(), ctx()).state.takes).length, count);
});

test('a file whose shot was deleted meanwhile is kept in the library and says why', () => {
  const state = deleteShot(withOpenJob(base()), 'sh_1', ctx());
  const { state: next, outcome, takeId } = settleEntry(state, line(), ctx());
  assert.deepEqual([outcome, takeId], ['filed', null]);
  assert.match(mediaByPath(next, NEW_IMAGE).origin.note, /finished while the page was away/);
  assert.equal(next.jobs.job_gone.status, 'completed');
  sound(next);
});

test('a line with no context files the result rather than losing it', () => {
  const { state: next, outcome } = settleEntry(base(), line({ context: null, kind: 'video', filePath: 'assets/orphan.mp4' }), ctx());
  assert.equal(outcome, 'filed');
  assert.equal(mediaByPath(next, 'assets/orphan.mp4').kind, 'video');
  sound(next);
});

test('finished asset artwork joins the look it was made for, and the board', () => {
  const state = base();
  const asset = state.assetLibrary[0];
  const look = lookFor(state, asset.id);
  const path = 'assets/library/characters/ralph/ralph_09.png';
  const before = lookImages(state, asset.id).length;
  const entry = line({
    filePath: path,
    context: ledgerContext({
      label: `Asset <${asset.tag}>`,
      target: { assetId: asset.id, lookId: look.id },
      request: { model: 'fal-ai/flux/schnell', prompt: 'ralph, full body' },
      asset: { assetId: asset.id, lookId: look.id, name: 'Ralph 9', notes: 'ralph, full body', reference: { kind: 'character', tags: [asset.tag] } }
    })
  });

  const { state: next, outcome } = settleEntry(state, entry, ctx());
  assert.equal(outcome, 'recorded');
  assert.equal(lookImages(next, asset.id).length, before + 1);
  const media = mediaByPath(next, path);
  assert.deepEqual([media.reference.tags, media.origin.type, media.notes], [[asset.tag], 'generated', 'ralph, full body']);
  assert.deepEqual([next.jobs.job_gone.status, next.jobs.job_gone.target.assetId], ['completed', asset.id]);
  assert.equal(findAsset(next, asset.id).id, asset.id);
  sound(next);

  const gone = { ...state, assetLibrary: state.assetLibrary.slice(1) };
  assert.equal(settleEntry(gone, { ...entry, context: { ...entry.context, target: null } }, ctx()).outcome, 'filed', 'its asset was deleted meanwhile');
});

test('a failure the page never saw is recorded as the failure it was', () => {
  const state = withOpenJob(base());
  const failed = line({ status: 'failed', filePath: null, error: 'content policy' });
  const { state: next, outcome } = settleEntry(state, failed, ctx());
  assert.equal(outcome, 'failed');
  assert.deepEqual([next.jobs.job_gone.status, next.jobs.job_gone.error.message, next.jobs.job_gone.provider.requestId], ['failed', 'content policy', 'req_9']);
  assert.equal(mediaByPath(next, NEW_IMAGE), null);
});

test('a request the server lost track of is uncertain, not failed, and keeps the provider’s id', () => {
  const state = withOpenJob(base());
  const uncertain = line({ status: 'uncertain', filePath: null, error: 'The server stopped while this request was in flight. The provider may have finished it.' });
  const { state: next, outcome } = settleEntry(state, uncertain, ctx());
  assert.equal(outcome, 'uncertain');
  assert.equal(next.jobs.job_gone.status, 'uncertain');
  assert.match(next.jobs.job_gone.error.message, /may have finished it\. Provider request req_9\./);
  assert.equal(next.jobs.job_gone.provider.requestId, 'req_9');
  assert.ok(next.jobs.job_gone.finishedAt, 'it is closed: nothing is still watching it');
  sound(next);
});

test('a line still running is not settled', () => {
  const state = withOpenJob(base());
  const result = settleEntry(state, line({ status: 'running', filePath: null }), ctx());
  assert.deepEqual([result.state, result.outcome], [state, 'known']);
});
