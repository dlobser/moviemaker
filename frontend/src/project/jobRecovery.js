// Picking a generation back up after the page that asked for it has gone.
//
// The server keeps a ledger of the generations it is running (jobLedger.js at
// the repository root). Each line carries, besides its status and the file it
// wrote, a `context` the page sent with the request: everything needed to
// record the result as a take without the page that composed it. A page that
// loads a project reads the ledger and finishes that bookkeeping here.
//
// Three questions decide what happens to a line:
//
//   Does the document already know the result?   Then the line is only
//       waiting to be forgotten.
//   Is a page still waiting on it?   A request whose page is alive will be
//       recorded by that page; recording it here too would make two takes of
//       one file.
//   Has it settled?   Completed lines are recorded, failed ones are marked
//       failed, and a line the server itself lost track of (it restarted
//       mid-request) is marked uncertain, with the provider's request id kept,
//       because the provider may well have finished the work.
//
// Everything here is pure: a plan from a document and the ledger's lines, and
// an updater per line. The app does the fetching and the polling.

import * as commands from './commands.js';

/** The kinds of job the server's ledger accounts for. */
export const LEDGER_KINDS = ['image', 'video', 'lipsync'];

const OPEN = ['queued', 'running', 'waiting-provider'];
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const isOpen = (job) => OPEN.includes(job?.status);

/**
 * What a generation request carries so the ledger can hand it back.
 *
 * `take` is what `recordTake` needs apart from the file and what the provider
 * said: the shot, the recipe, what was sent, the look revisions. `asset` is
 * the same for asset artwork, which has no take: the look it belongs to and
 * how it is filed on the board. Exactly one of them is given.
 */
export function ledgerContext({ label = null, target = null, request = null, take = null, asset = null } = {}) {
  return {
    label: typeof label === 'string' ? label : null,
    target: isObject(target) ? target : null,
    request: isObject(request)
      ? {
          model: request.model ?? null,
          providerFamily: request.providerFamily ?? null,
          prompt: typeof request.prompt === 'string' ? request.prompt : '',
          settings: isObject(request.settings) ? request.settings : {}
        }
      : null,
    take: isObject(take) ? take : null,
    asset: isObject(asset) ? asset : null
  };
}

/**
 * A just-loaded document: close the jobs nothing can pick up, keep the ones
 * something can.
 *
 * With a server behind the page, a generation may still be running there or
 * may have finished while the page was away, so those stay open for the
 * ledger to settle. So does a timeline render the encoder can still be asked
 * about. Everything else that was open died with the page, as before.
 */
export function holdForLedger(state, { server = false } = {}, ctx) {
  if (!server) return commands.failOpenJobs(state, undefined, ctx);
  return commands.failOpenJobs(state, {
    keep: job => LEDGER_KINDS.includes(job.kind) || (job.kind === 'render' && Boolean(job.provider?.requestId))
  }, ctx);
}

/** The open generations of a document: the ones a ledger read is expected to account for. */
export function openLedgerJobs(state) {
  return Object.values(state?.jobs || {})
    .filter(job => isObject(job) && isOpen(job) && LEDGER_KINDS.includes(job.kind))
    .map(job => job.id);
}

/** Whether the document already holds what a ledger line produced. */
function resultKnown(state, entry) {
  const job = state.jobs?.[entry.jobId];
  if (job && !isOpen(job)) return true;
  if (job?.resultTakeId) return true;
  return Object.values(state.takes || {}).some(take => take?.jobId === entry.jobId);
}

/**
 * Decide what to do with the ledger's lines.
 *
 *   `owned`      job ids this page has taken responsibility for: the ones open
 *                in the document when it loaded, and any adopted since.
 *   `live`       job ids whose request this very page is still waiting on.
 *   `firstPass`  true for the read made as a project loads. Then every settled
 *                line the document does not know is taken, whoever it was
 *                answered to: the page it was answered to is gone, or it would
 *                have saved the result. Later reads take only what no page
 *                received, since anything else belongs to a page that is
 *                still open.
 *
 * Returns `{ settle, adopt, forget, lost, poll }`: lines to settle now, running
 * lines to show as running and keep an eye on, ids the ledger can drop, owned
 * ids the ledger has never heard of, and whether to look again.
 */
export function planRecovery(state, entries, { owned = new Set(), live = new Set(), firstPass = false } = {}) {
  const plan = { settle: [], adopt: [], forget: [], lost: [], poll: false };
  const seen = new Set();

  for (const entry of list(entries)) {
    if (!isObject(entry) || !entry.jobId) continue;
    seen.add(entry.jobId);
    if (live.has(entry.jobId)) continue;                      // this page's own request settles it

    if (entry.status === 'running') {
      if (owned.has(entry.jobId)) {
        plan.poll = true;
      } else if (entry.attached === false) {
        plan.adopt.push(entry);                               // its page is gone; someone should watch it
        plan.poll = true;
      } else {
        // A page is still attached. On the read made at load this is usually
        // the page that was just closed, not yet noticed gone: look again.
        if (firstPass) plan.poll = true;
      }
      continue;
    }

    if (resultKnown(state, entry)) {
      // Asked to be forgotten only by a page that could have saved the result.
      if (owned.has(entry.jobId) || firstPass || entry.delivered === false) plan.forget.push(entry.jobId);
      continue;
    }
    if (owned.has(entry.jobId) || firstPass || entry.delivered === false) plan.settle.push(entry);
  }

  for (const jobId of owned) {
    if (seen.has(jobId) || live.has(jobId)) continue;
    if (isOpen(state.jobs?.[jobId])) plan.lost.push(jobId);
  }
  return plan;
}

/** Make sure the job a ledger line speaks of is in the job log, opening it from the line's context if not. */
function ensureJob(state, entry, ctx) {
  if (state.jobs?.[entry.jobId]) return state;
  const context = isObject(entry.context) ? entry.context : {};
  return commands.startJob(state, {
    id: entry.jobId,
    kind: LEDGER_KINDS.includes(entry.kind) ? entry.kind : 'image',
    status: 'running',
    label: context.label ?? null,
    target: context.target ?? null,
    request: context.request ?? { model: entry.model ?? null }
  }, ctx);
}

/** Show a running line the document did not have as a running job. */
export function adoptRunning(state, entry, ctx) {
  return ensureJob(state, entry, ctx);
}

/** The owned jobs the server has no account of: they did not survive the page. */
export function failLost(state, jobIds, ctx) {
  let next = state;
  for (const jobId of list(jobIds)) {
    if (!isOpen(next.jobs?.[jobId])) continue;
    next = commands.updateJob(next, jobId, { status: 'failed', error: 'interrupted by reload' }, ctx);
  }
  return next;
}

const providerFacts = (entry) => {
  const facts = {};
  for (const [key, value] of Object.entries(isObject(entry.provider) ? entry.provider : {})) {
    if (value !== null && value !== undefined && value !== '') facts[key] = value;
  }
  return Object.keys(facts).length > 0 ? facts : null;
};

/**
 * Settle one ledger line in the document.
 *
 * Returns `{ state, outcome, shotId, kind, takeId }`. `outcome` is
 * `'recorded'` (a take, or asset artwork attached to its look), `'filed'` (the
 * file is in the library but belongs to nothing: its shot or asset is gone, or
 * the line carried no context), `'failed'`, `'uncertain'`, or `'known'` when
 * there was nothing to do.
 */
export function settleEntry(state, entry, ctx) {
  const context = isObject(entry?.context) ? entry.context : {};
  const result = { state, outcome: 'known', shotId: context.take?.shotId ?? context.target?.shotId ?? null, kind: entry?.kind ?? null, takeId: null };
  if (!isObject(entry) || !entry.jobId || entry.status === 'running') return result;
  if (resultKnown(state, entry)) return result;

  let next = ensureJob(state, entry, ctx);
  const provider = providerFacts(entry);

  if (entry.status === 'failed' || entry.status === 'cancelled') {
    next = commands.updateJob(next, entry.jobId, {
      status: entry.status,
      error: entry.error || 'failed',
      ...(provider ? { provider } : {})
    }, ctx);
    return { ...result, state: next, outcome: 'failed' };
  }

  if (entry.status === 'uncertain') {
    const known = provider?.requestId ? ` Provider request ${provider.requestId}.` : '';
    next = commands.updateJob(next, entry.jobId, {
      status: 'uncertain',
      error: `${entry.error || 'The server stopped while this request was in flight.'}${known}`,
      ...(provider ? { provider } : {})
    }, ctx);
    return { ...result, state: next, outcome: 'uncertain' };
  }

  if (entry.status !== 'completed' || !entry.filePath) return result;

  const mediaKind = entry.kind === 'image' ? 'image' : 'video';
  let outcome = 'filed';
  let takeId = null;

  if (isObject(context.take) && context.take.shotId) {
    takeId = commands.newId(next, 'take', ctx);
    const stamp = String(entry.finishedAt || '').replace(/\D/g, '').slice(-4) || '0000';
    const recorded = commands.recordTake(next, {
      name: `Iteration ${stamp}`,
      ...context.take,
      id: takeId,
      path: entry.filePath,
      provider,
      jobId: entry.jobId
    }, ctx);
    if (recorded.takes?.[takeId]) {
      next = recorded;
      outcome = 'recorded';
    } else {
      takeId = null;                                          // its shot was deleted meanwhile
    }
  } else if (isObject(context.asset) && context.asset.assetId) {
    const asset = list(next.assetLibrary).find(candidate => candidate?.id === context.asset.assetId);
    const look = asset
      ? (list(asset.looks).find(candidate => candidate?.id === context.asset.lookId)
        || list(asset.looks).find(candidate => candidate?.id === asset.defaultLookId))
      : null;
    if (look) {
      const filed = commands.ensureMedia(next, {
        path: entry.filePath,
        kind: 'image',
        name: context.asset.name || undefined,
        notes: context.asset.notes || undefined,
        origin: { type: 'generated', note: 'asset artwork' },
        ...(isObject(context.asset.reference) ? { reference: { ...context.asset.reference, position: 'end' } } : {})
      }, ctx);
      next = commands.addLookImage(filed.state, asset.id, look.id, filed.mediaId, {}, ctx);
      outcome = 'recorded';
    }
  }

  if (outcome === 'filed') {
    // Nothing to attach it to. The file is real and was paid for: keep it in
    // the library, and say why it stands alone.
    next = commands.addMedia(next, {
      path: entry.filePath,
      kind: mediaKind,
      origin: { type: 'generated', note: 'finished while the page was away; what it was made for is gone' }
    }, ctx);
  }

  next = commands.updateJob(next, entry.jobId, {
    status: 'completed',
    outputPath: entry.filePath,
    ...(provider ? { provider } : {})
  }, ctx);
  return { ...result, state: next, outcome, takeId };
}
