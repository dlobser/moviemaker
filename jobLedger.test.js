const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { JobLedger, ledgerFor, ledgerPath, MAX_ENTRIES, KEEP_SETTLED_MS } = require('./jobLedger.js');

const T0 = Date.parse('2026-11-29T10:00:00.000Z');

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ledger-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A ledger on a scratch folder with a clock the test moves. */
function open(t, dir = scratch(t)) {
  const clock = { at: T0 };
  const file = ledgerPath(dir);
  const make = () => new JobLedger(file, { now: () => clock.at });
  return { dir, file, clock, make, ledger: make() };
}

const onDisk = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).entries;

test('a request is on the books from the moment it arrives, and on disk', (t) => {
  const { ledger, file } = open(t);
  const entry = ledger.begin({ jobId: 'job_1', kind: 'video', model: 'fal-ai/kling-video', context: { label: 'Shot 1' } });
  assert.deepEqual(
    [entry.status, entry.kind, entry.model, entry.attached, entry.delivered, entry.filePath],
    ['running', 'video', 'fal-ai/kling-video', true, false, null]
  );
  assert.deepEqual(entry.context, { label: 'Shot 1' });
  assert.equal(entry.submittedAt, '2026-11-29T10:00:00.000Z');
  assert.equal(onDisk(file).job_1.status, 'running', 'written before the provider is called');
});

test('a request with no job id cannot be accounted for, and is not', (t) => {
  const { ledger, file } = open(t);
  assert.equal(ledger.begin({ kind: 'image' }), null);
  assert.equal(ledger.begin({ jobId: 42, kind: 'image' }), null);
  assert.deepEqual(ledger.list(), []);
  assert.equal(fs.existsSync(file), false);
  // The calls a route makes afterwards are harmless.
  assert.doesNotThrow(() => { ledger.report(undefined, { requestId: 'r' }); ledger.finish(undefined, { filePath: 'x' }); ledger.fail(undefined, 'e'); });
});

test('the provider’s request id is written down as soon as it is known', (t) => {
  const { ledger, file } = open(t);
  ledger.begin({ jobId: 'job_1', kind: 'image' });
  ledger.report('job_1', { requestId: 'req_7', endpoint: 'fal-ai/flux/schnell', seed: undefined });
  assert.deepEqual(onDisk(file).job_1.provider, { requestId: 'req_7', seed: null, modelVersion: null, endpoint: 'fal-ai/flux/schnell' });
  ledger.report('job_1', { seed: 0 });
  assert.equal(onDisk(file).job_1.provider.seed, 0, 'a seed of 0 is a seed');
});

test('finishing records the file; failing records the error', (t) => {
  const { ledger, clock } = open(t);
  ledger.begin({ jobId: 'job_ok', kind: 'image' });
  ledger.begin({ jobId: 'job_bad', kind: 'image' });
  clock.at = T0 + 5000;
  ledger.finish('job_ok', { filePath: 'assets/a.png', provider: { requestId: 'req_1', seed: 9, modelVersion: null, endpoint: null } });
  ledger.fail('job_bad', new Error('content policy'));

  const ok = ledger.get('job_ok');
  assert.deepEqual([ok.status, ok.filePath, ok.finishedAt, ok.provider.seed, ok.error], ['completed', 'assets/a.png', '2026-11-29T10:00:05.000Z', 9, null]);
  const bad = ledger.get('job_bad');
  assert.deepEqual([bad.status, bad.error, bad.filePath], ['failed', 'content policy', null]);
});

test('whether a page is still waiting, and whether it was answered, are both kept', (t) => {
  const { ledger } = open(t);
  ledger.begin({ jobId: 'job_1', kind: 'image' });
  ledger.detach('job_1');
  assert.equal(ledger.get('job_1').attached, false, 'the page went away mid-request');
  ledger.finish('job_1', { filePath: 'assets/a.png' });
  assert.equal(ledger.get('job_1').delivered, false);

  ledger.begin({ jobId: 'job_2', kind: 'image' });
  ledger.finish('job_2', { filePath: 'assets/b.png' });
  ledger.delivered('job_2');
  assert.deepEqual([ledger.get('job_2').attached, ledger.get('job_2').delivered], [false, true]);
});

test('lines left running by a process that is gone become uncertain, not failed', (t) => {
  const { ledger, make, clock } = open(t);
  ledger.begin({ jobId: 'job_flying', kind: 'video' });
  ledger.report('job_flying', { requestId: 'req_lost' });
  ledger.begin({ jobId: 'job_done', kind: 'image' });
  ledger.finish('job_done', { filePath: 'assets/a.png' });

  clock.at = T0 + 60_000;
  const reopened = make(); // the server restarted
  const flying = reopened.get('job_flying');
  assert.deepEqual([flying.status, flying.attached, flying.provider.requestId, flying.finishedAt], ['uncertain', false, 'req_lost', '2026-11-29T10:01:00.000Z']);
  assert.match(flying.error, /may have finished it/);
  assert.equal(reopened.get('job_done').status, 'completed', 'settled lines are untouched');
});

test('only settled lines can be forgotten', (t) => {
  const { ledger, file } = open(t);
  ledger.begin({ jobId: 'job_running', kind: 'image' });
  ledger.begin({ jobId: 'job_done', kind: 'image' });
  ledger.finish('job_done', { filePath: 'assets/a.png' });

  assert.equal(ledger.forget(['job_running', 'job_done', 'job_never']), true);
  assert.deepEqual(Object.keys(onDisk(file)), ['job_running']);
  assert.equal(ledger.forget(['job_running']), false);
});

test('lines are listed newest first, or by id', (t) => {
  const { ledger, clock } = open(t);
  ledger.begin({ jobId: 'job_a', kind: 'image' });
  clock.at = T0 + 1000;
  ledger.begin({ jobId: 'job_b', kind: 'image' });
  assert.deepEqual(ledger.list().map(e => e.jobId), ['job_b', 'job_a']);
  assert.deepEqual(ledger.list(['job_a', 'job_zz']).map(e => e.jobId), ['job_a']);
});

test('settled lines nobody collected are dropped after two weeks; running ones never', (t) => {
  const { ledger, clock, make } = open(t);
  ledger.begin({ jobId: 'job_old', kind: 'image' });
  ledger.finish('job_old', { filePath: 'assets/a.png' });
  ledger.begin({ jobId: 'job_recent', kind: 'image' });
  clock.at = T0 + KEEP_SETTLED_MS - 1000;
  ledger.finish('job_recent', { filePath: 'assets/b.png' });

  clock.at = T0 + KEEP_SETTLED_MS + 1000;
  ledger.begin({ jobId: 'job_new', kind: 'image' }); // any write prunes
  assert.deepEqual(ledger.list().map(e => e.jobId).sort(), ['job_new', 'job_recent']);
  assert.deepEqual(make().list().map(e => e.jobId).sort(), ['job_new', 'job_recent']);
});

test('the ledger stays bounded: the oldest settled lines go first', (t) => {
  const { ledger, clock } = open(t);
  for (let n = 0; n < MAX_ENTRIES + 5; n += 1) {
    clock.at = T0 + n * 1000;
    const jobId = `job_${String(n).padStart(4, '0')}`;
    ledger.begin({ jobId, kind: 'image' });
    ledger.finish(jobId, { filePath: `assets/${n}.png` });
  }
  const ids = ledger.list().map(e => e.jobId);
  assert.equal(ids.length, MAX_ENTRIES);
  assert.equal(ids.includes('job_0000'), false);
  assert.equal(ids[0], `job_${String(MAX_ENTRIES + 4).padStart(4, '0')}`);
});

test('an oversized context is dropped rather than bloating the ledger, and the line says so', (t) => {
  const { ledger } = open(t);
  const entry = ledger.begin({ jobId: 'job_big', kind: 'image', context: { prompt: 'x'.repeat(400_000) } });
  assert.deepEqual([entry.context, entry.contextDropped], [null, true]);
  assert.equal(ledger.begin({ jobId: 'job_bad', kind: 'image', context: 'not an object' }).context, null);
});

test('a ledger that will not parse does not stop a generation', (t) => {
  const { file, make } = open(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{ not json', 'utf8');
  const quiet = t.mock.method(console, 'error', () => {});
  const ledger = make();
  assert.equal(quiet.mock.callCount(), 1);
  assert.deepEqual(ledger.list(), []);
  assert.equal(ledger.begin({ jobId: 'job_1', kind: 'image' }).status, 'running');
  assert.equal(onDisk(file).job_1.status, 'running');
});

test('one ledger per project folder for the life of the process', (t) => {
  const first = scratch(t);
  const second = scratch(t);
  assert.equal(ledgerFor(first), ledgerFor(first));
  assert.notEqual(ledgerFor(first), ledgerFor(second));
  assert.equal(ledgerFor(first).file, path.join(first, 'checkpoints', 'job-ledger.json'));
});

// --- running work with the ledger keeping account -------------------------------------------------

const { EventEmitter } = require('events');
const { accounted } = require('./jobLedger.js');

/** The part of an HTTP response the ledger listens to. */
function response() {
  const res = new EventEmitter();
  res.writableFinished = false;
  res.send = () => { res.writableFinished = true; res.emit('finish'); res.emit('close'); };
  res.hangUp = () => { res.emit('close'); };
  return res;
}

test('work that is answered is finished and delivered', async (t) => {
  const { ledger } = open(t);
  const res = response();
  const result = await accounted(ledger, res, { jobId: 'job_1', kind: 'image', model: 'm', context: { label: 'Shot 1' } }, async (report) => {
    assert.equal(ledger.get('job_1').status, 'running', 'on the books before the work starts');
    report({ requestId: 'req_1' });
    assert.equal(ledger.get('job_1').provider.requestId, 'req_1', 'the id is kept the moment it is known');
    return { filePath: 'assets/a.png', provider: { requestId: 'req_1', seed: 3, modelVersion: null, endpoint: null } };
  });
  assert.equal(result.filePath, 'assets/a.png');
  assert.deepEqual([ledger.get('job_1').status, ledger.get('job_1').attached, ledger.get('job_1').delivered], ['completed', true, false]);
  res.send();
  const line = ledger.get('job_1');
  assert.deepEqual([line.attached, line.delivered, line.filePath, line.provider.seed, line.context], [false, true, 'assets/a.png', 3, { label: 'Shot 1' }]);
});

test('work whose page went away is finished all the same, and marked undelivered', async (t) => {
  const { ledger } = open(t);
  const res = response();
  let release;
  const pending = accounted(ledger, res, { jobId: 'job_1', kind: 'video' }, () => new Promise((resolve) => { release = resolve; }));
  await new Promise(resolve => setImmediate(resolve));
  res.hangUp(); // the page reloaded mid-request
  assert.deepEqual([ledger.get('job_1').status, ledger.get('job_1').attached], ['running', false]);
  release({ filePath: 'assets/v.mp4', provider: null });
  await pending;
  assert.deepEqual([ledger.get('job_1').status, ledger.get('job_1').delivered, ledger.get('job_1').filePath], ['completed', false, 'assets/v.mp4']);
});

test('work that throws is recorded as failed, and still throws', async (t) => {
  const { ledger } = open(t);
  const res = response();
  await assert.rejects(accounted(ledger, res, { jobId: 'job_1', kind: 'image' }, async () => { throw new Error('content policy'); }), /content policy/);
  res.send();
  assert.deepEqual([ledger.get('job_1').status, ledger.get('job_1').error, ledger.get('job_1').delivered], ['failed', 'content policy', true]);
});

test('a file that landed in another project is not offered as this project’s result', async (t) => {
  const { ledger } = open(t);
  const result = await accounted(ledger, response(), { jobId: 'job_1', kind: 'image' }, async () => ({ filePath: 'assets/a.png', provider: null }), {
    misfiled: filePath => `saved elsewhere: ${filePath}`
  });
  assert.equal(result.filePath, 'assets/a.png', 'the page that asked is still answered');
  assert.deepEqual([ledger.get('job_1').status, ledger.get('job_1').error, ledger.get('job_1').filePath], ['failed', 'saved elsewhere: assets/a.png', null]);
});

test('work with no job id runs unaccounted', async (t) => {
  const { ledger } = open(t);
  const result = await accounted(ledger, response(), { kind: 'image' }, async (report) => {
    assert.equal(report, null);
    return { filePath: 'assets/a.png', provider: null };
  });
  assert.equal(result.filePath, 'assets/a.png');
  assert.deepEqual(ledger.list(), []);
});
