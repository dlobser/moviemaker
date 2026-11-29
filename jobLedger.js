// The in-flight job ledger: what the server is doing for a project, written
// down beside it.
//
// A generation is a request that takes minutes and costs money. Until now the
// only record of one in flight was in the page that asked for it. Reload that
// page and the request carried on at the provider and on this server, finished,
// saved its file — and the app, which had marked the job "interrupted by
// reload", never knew. The file sat in assets/ belonging to no shot, and the
// obvious next move was to pay for the same generation again.
//
// So the server keeps its own account. Each generation that arrives with a job
// id gets a line here when it starts, another when the provider names the
// request (an id that can be looked up later), and a last one when it settles:
// the file it wrote, or the error. A page that comes back asks for the ledger
// and finishes its bookkeeping from it.
//
// It also survives the server. A line still "running" when the ledger is next
// opened belongs to a process that is gone, and its outcome is not known: the
// provider may have finished the work or not. Those become "uncertain", with
// the provider's request id kept, rather than "failed", which would be a guess.
//
// One small JSON file, `checkpoints/job-ledger.json`, per project folder.
// Nothing here knows about providers or HTTP; server.js drives it.

'use strict';

const fs = require('fs');
const path = require('path');

const LEDGER_NAME = 'job-ledger.json';
const MAX_ENTRIES = 200;
/** A settled line nobody has collected is dropped after this long. */
const KEEP_SETTLED_MS = 14 * 24 * 60 * 60 * 1000;
/** The most a request's own context may weigh, as JSON. */
const MAX_CONTEXT_CHARS = 200_000;

const SETTLED = new Set(['completed', 'failed', 'cancelled', 'uncertain']);

function ledgerPath(workingRoot) {
  return path.join(workingRoot, 'checkpoints', LEDGER_NAME);
}

class JobLedger {
  /**
   * `file` is where the ledger lives. `now` is injectable for tests.
   * Opening a ledger turns every line left running by an earlier process into
   * an uncertain one; pass `adopt: false` to read without doing that.
   */
  constructor(file, { now = () => Date.now(), adopt = true } = {}) {
    this.file = file;
    this.now = now;
    this.entries = this.read();
    if (adopt) this.adoptOrphans();
  }

  read() {
    try {
      if (!fs.existsSync(this.file)) return {};
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const entries = parsed && typeof parsed.entries === 'object' && !Array.isArray(parsed.entries) ? parsed.entries : {};
      return { ...entries };
    } catch (error) {
      // A ledger that will not parse must not stop a generation. Start again;
      // the worst case is a finished job the app has to be told about by hand.
      console.error(`[ledger] could not read ${this.file}, starting an empty one:`, error.message);
      return {};
    }
  }

  write() {
    const dir = path.dirname(this.file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const temporary = `${this.file}.tmp${process.pid}`;
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, entries: this.entries }, null, 2), 'utf8');
      fs.renameSync(temporary, this.file);
    } catch (error) {
      console.error(`[ledger] could not write ${this.file}:`, error.message);
      try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); } catch { /* nothing to clean */ }
    }
  }

  iso() {
    return new Date(this.now()).toISOString();
  }

  /** Lines left running by a process that is no longer here: outcome unknown. */
  adoptOrphans() {
    let changed = false;
    for (const entry of Object.values(this.entries)) {
      if (entry.status !== 'running') continue;
      entry.status = 'uncertain';
      entry.attached = false;
      entry.finishedAt = this.iso();
      entry.error = 'The server stopped while this request was in flight. The provider may have finished it.';
      changed = true;
    }
    if (this.prune() || changed) this.write();
  }

  /** Drop settled lines past their keep-by date, then the oldest settled ones over the cap. */
  prune() {
    const before = Object.keys(this.entries).length;
    const cutoff = this.now() - KEEP_SETTLED_MS;
    for (const [id, entry] of Object.entries(this.entries)) {
      if (SETTLED.has(entry.status) && Date.parse(entry.finishedAt || entry.submittedAt || 0) < cutoff) {
        delete this.entries[id];
      }
    }
    const ids = Object.keys(this.entries);
    if (ids.length > MAX_ENTRIES) {
      const settled = ids
        .filter(id => SETTLED.has(this.entries[id].status))
        .sort((a, b) => String(this.entries[a].finishedAt || '').localeCompare(String(this.entries[b].finishedAt || '')));
      for (const id of settled.slice(0, ids.length - MAX_ENTRIES)) delete this.entries[id];
    }
    return Object.keys(this.entries).length !== before;
  }

  /**
   * A request has arrived and is about to go to a provider.
   * `{ jobId, kind, model?, context? }`. Returns the line, or null when the
   * request carried no job id and so cannot be accounted for.
   */
  begin({ jobId, kind, model = null, context = null } = {}) {
    if (!jobId || typeof jobId !== 'string') return null;
    // The context is the page's own note of what the result is for, handed
    // back untouched. It is small (a recipe and some paths); anything that is
    // not is dropped rather than letting one request bloat every later write.
    const usable = context && typeof context === 'object' && !Array.isArray(context);
    const tooBig = usable && JSON.stringify(context).length > MAX_CONTEXT_CHARS;
    this.entries[jobId] = {
      jobId,
      kind: kind || 'image',
      status: 'running',
      model,
      // Whether the page that asked is still waiting on the answer, and
      // whether it got one. A page that reloads reads these to tell a request
      // it should pick up from one another open page is about to record.
      attached: true,
      delivered: false,
      submittedAt: this.iso(),
      finishedAt: null,
      provider: { requestId: null, seed: null, modelVersion: null, endpoint: null },
      filePath: null,
      error: null,
      context: usable && !tooBig ? context : null,
      ...(tooBig ? { contextDropped: true } : {})
    };
    this.prune();
    this.write();
    return this.entries[jobId];
  }

  /** The page that asked went away before it was answered. */
  detach(jobId) {
    const entry = this.entries[jobId];
    if (!entry || entry.attached === false) return;
    entry.attached = false;
    this.write();
  }

  /** The answer reached the page that asked. */
  delivered(jobId) {
    const entry = this.entries[jobId];
    if (!entry) return;
    entry.attached = false;
    entry.delivered = true;
    this.write();
  }

  /** The provider named the request, or said something else worth keeping. Written at once. */
  report(jobId, facts = {}) {
    const entry = this.entries[jobId];
    if (!entry) return;
    let changed = false;
    for (const key of Object.keys(entry.provider)) {
      const value = facts[key];
      if (value === undefined || value === null || value === '' || entry.provider[key] === value) continue;
      entry.provider[key] = value;
      changed = true;
    }
    if (changed) this.write();
  }

  finish(jobId, { filePath, provider = null } = {}) {
    const entry = this.entries[jobId];
    if (!entry) return;
    entry.status = 'completed';
    entry.filePath = filePath || null;
    entry.finishedAt = this.iso();
    entry.error = null;
    if (provider) {
      for (const key of Object.keys(entry.provider)) {
        if (provider[key] !== undefined && provider[key] !== null && provider[key] !== '') entry.provider[key] = provider[key];
      }
    }
    this.write();
  }

  fail(jobId, error) {
    const entry = this.entries[jobId];
    if (!entry) return;
    entry.status = 'failed';
    entry.finishedAt = this.iso();
    entry.error = String(error && error.message ? error.message : error || 'failed');
    this.write();
  }

  get(jobId) {
    return this.entries[jobId] || null;
  }

  /** Every line, newest first; or only the ones asked for by id. */
  list(ids = null) {
    const wanted = Array.isArray(ids) ? new Set(ids) : null;
    return Object.values(this.entries)
      .filter(entry => !wanted || wanted.has(entry.jobId))
      .sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));
  }

  /**
   * The app has recorded these. Only settled lines are forgotten: a request
   * still running stays on the books whoever asks.
   */
  forget(ids = []) {
    let changed = false;
    for (const id of ids) {
      if (this.entries[id] && SETTLED.has(this.entries[id].status)) {
        delete this.entries[id];
        changed = true;
      }
    }
    if (changed) this.write();
    return changed;
  }
}

// One ledger per project folder for the life of the process. A request that
// began under one project finishes on that project's ledger even if another
// project has been opened since, because it holds the ledger it began on.
const open = new Map();

/** The ledger for a project folder, opened (and its orphans adopted) on first use. */
function ledgerFor(workingRoot) {
  const file = ledgerPath(workingRoot);
  if (!open.has(file)) open.set(file, new JobLedger(file));
  return open.get(file);
}

/**
 * Run one piece of work with a ledger keeping account of it.
 *
 * `job` is `{ jobId, kind, model?, context? }`; with no job id (or no ledger)
 * the work simply runs. `res` is the HTTP response the answer will go out on:
 * whether it closes before it is written is how the ledger knows the page that
 * asked has gone. `work(report)` does the job, calling `report(facts)` with
 * whatever the provider says about the request as it learns it, and resolves
 * to `{ filePath, provider }`, which is also what this resolves to.
 *
 * `misfiled(filePath)` may return a sentence when the file did not end up
 * where the ledger's project can use it; the line is then closed as a failure
 * that says so, while the caller still gets its answer.
 */
async function accounted(ledger, res, job, work, { misfiled = () => null } = {}) {
  const jobId = job && typeof job.jobId === 'string' && job.jobId ? job.jobId : null;
  const books = jobId ? ledger : null;
  if (books) {
    books.begin({ jobId, kind: job.kind, model: job.model, context: job.context });
    let gone = false;
    res.on('close', () => { if (!res.writableFinished) { gone = true; books.detach(jobId); } });
    res.on('finish', () => { if (!gone) books.delivered(jobId); });
  }
  try {
    const result = await work(books ? (facts) => books.report(jobId, facts) : null);
    if (books) {
      const problem = misfiled(result.filePath);
      if (problem) books.fail(jobId, problem);
      else books.finish(jobId, result);
    }
    return result;
  } catch (error) {
    if (books) books.fail(jobId, error);
    throw error;
  }
}

module.exports = { JobLedger, ledgerFor, ledgerPath, accounted, LEDGER_NAME, MAX_ENTRIES, KEEP_SETTLED_MS };
