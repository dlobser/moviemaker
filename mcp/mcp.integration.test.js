// End to end for the MCP server: a real server process, a real project file, a
// stand-in for Atlas Cloud, and a real MCP client over both transports.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 3991;
const MCP_PORT = 3992;
const APP = path.join(__dirname, '..');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

let child; let root; let projectPath; let configPath; let token; let client; let atlas; let env;
const atlasBodies = [];

const onDisk = () => JSON.parse(fs.readFileSync(projectPath, 'utf8')).state;
const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.find(part => part.type === 'text')?.text;
  if (result.isError) throw new Error(text);
  try { return JSON.parse(text); } catch { return text; }
};

test.before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-mcp-'));
  const dir = path.join(root, 'Film');
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  for (const name of ['a', 'b']) fs.writeFileSync(path.join(dir, 'assets', `${name}.png`), PNG);

  const { migrateProjectV2 } = await import('../frontend/src/schema/migrateV2.js');
  const { state } = migrateProjectV2({
    videoModel: 'atlas:bytedance/seedance-2.5/image-to-video',
    imageGallery: [{ path: 'assets/a.png', name: 'a' }, { path: 'assets/b.png', name: 'b' }],
    scenes: [{ id: 'scene_1', name: 'One', shots: [
      { id: 'shot_1', name: 'Open', description: 'A door opens', selectedImage: 'assets/a.png' },
      { id: 'shot_2', name: 'Close', description: 'A door closes' }
    ] }]
  });
  projectPath = path.join(dir, 'Film.mmproj.json');
  fs.writeFileSync(projectPath, JSON.stringify({ format: 'moviemaker-project', state }));
  configPath = path.join(root, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ activeProjectPath: projectPath, recentProjects: [{ path: projectPath, name: 'Film' }], atlasKey: 'secret-key' }));

  // The adapters call the real address; a preload in the child points it here.
  atlas = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      if (req.url === '/file.mp4') return res.end('clip');
      if (req.method === 'POST') atlasBodies.push(JSON.parse(body));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: req.method === 'POST'
        ? { id: 'pred_1' }
        : { status: 'completed', outputs: [`http://127.0.0.1:${atlas.address().port}/file.mp4`] } }));
    });
  });
  await new Promise(resolve => atlas.listen(0, '127.0.0.1', resolve));
  const preload = path.join(root, 'preload.cjs');
  fs.writeFileSync(preload, `const real = globalThis.fetch; globalThis.fetch = (url, options) => real(String(url).replace('https://api.atlascloud.ai', 'http://127.0.0.1:${atlas.address().port}'), options);`);

  env = { ...process.env, PORT: String(PORT), MM_MCP_PORT: String(MCP_PORT), MM_CONFIG: configPath, NODE_OPTIONS: `--require "${preload.replace(/\\/g, '/')}"` };
  child = spawn(process.execPath, ['server.js'], { cwd: APP, env, stdio: 'ignore' });
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try { if ((await fetch(`http://127.0.0.1:${MCP_PORT}/health`)).ok) break; } catch { /* not yet */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  token = fs.readFileSync(path.join(root, '.mcp-token'), 'utf8').trim();
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${MCP_PORT}/mcp/${token}`)));
});

test.after(async () => {
  await client?.close();
  child?.kill();
  atlas?.close();
  fs.rmSync(root, { recursive: true, force: true });
});

test('the MCP port serves nothing without the token, and no API routes at all', async () => {
  const base = `http://127.0.0.1:${MCP_PORT}`;
  assert.equal((await fetch(`${base}/mcp/${'0'.repeat(48)}`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${base}/mcp/wrong`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${base}/api/config`)).status, 404);
  assert.equal((await fetch(`${base}/api/state`)).status, 404);
});

test('tools that spend are not marked read-only, and tools that look are', async () => {
  const { tools } = await client.listTools();
  const of = (name) => tools.find(tool => tool.name === name).annotations;
  assert.equal(of('generate_video').readOnlyHint, false);
  assert.equal(of('generate_image').readOnlyHint, false);
  assert.equal(of('preview_generation').readOnlyHint, true);
  assert.ok(client.getInstructions().includes('MovieMaker'));
});

test('an edit reaches the file through the validated commands', async () => {
  await call('update_shot', { shotId: 'shot_2', videoPrompt: 'The door swings shut' });
  assert.equal(onDisk().scenes[0].shots[1].draftVideoPrompt, 'The door swings shut');
  const added = await call('add_shot', { afterShotId: 'shot_1', description: 'Middle' });
  assert.equal(onDisk().scenes[0].shots[1].id, added.id);
});

test('a bad id, model or file is refused with a reason', async () => {
  await assert.rejects(call('update_shot', { shotId: 'nope', name: 'x' }), /no shot nope/);
  await assert.rejects(call('update_shot', { shotId: 'shot_1', videoModel: 'made-up' }), /Unknown video model/);
  await assert.rejects(call('set_frames', { shotId: 'shot_1', lastFrame: '../../config.json' }), /not in this project's media/);
});

test('frames set by a tool are what the request carries, and the result is filed as a take', async () => {
  await call('set_frames', { shotId: 'shot_1', lastFrame: 'assets/b.png' });
  const preview = await call('preview_generation', { type: 'video', shotId: 'shot_1' });
  assert.equal(preview.ready, true);
  assert.equal(preview.lastFrame, 'assets/b.png');
  assert.equal(atlasBodies.length, 0, 'a preview sends nothing');

  const { jobId } = await call('generate_video', { shotId: 'shot_1' });
  const job = await call('get_job', { jobId, waitSeconds: 20 });
  assert.equal(job.status, 'completed', job.error);
  const [body] = atlasBodies;
  assert.equal(body.model, 'bytedance/seedance-2.5/image-to-video');
  assert.equal(body.ratio, 'adaptive');
  assert.match(body.image, /^data:image\/png/);
  assert.match(body.last_image, /^data:image\/png/);
  const state = onDisk();
  assert.equal(state.scenes[0].shots[0].selection.video, job.takeId);
  assert.ok(state.takes[job.takeId].recipe.lastFrameInput);
  assert.equal(state.takes[job.takeId].provider.requestId, 'pred_1');
});

test('a model with no last frame refuses before anything is sent', async () => {
  const sent = atlasBodies.length;
  await assert.rejects(call('generate_video', { shotId: 'shot_1', model: 'fal-ai/kling-video' }), /does not take a last frame/);
  assert.equal(atlasBodies.length, sent);
});

test('a shot list is added after what is there', async () => {
  const before = onDisk().scenes.length;
  const result = await call('import_shot_list', { document: { assets: [{ tag: 'Vera', name: 'Vera' }], scenes: [{ name: 'Two', shots: [{ name: 'S', imagePrompt: '<Vera> and <Pig>' }] }] } });
  assert.equal(onDisk().scenes.length, before + 1);
  assert.deepEqual(result.undefinedTags, ['Pig']);
});

test('an older project file is readable and is not converted behind your back', async () => {
  const saved = fs.readFileSync(projectPath);
  fs.writeFileSync(projectPath, JSON.stringify({ state: { scenes: [{ id: 's', name: 'Old', shots: [{ id: 'old', name: 'Old shot' }] }] } }));
  assert.equal((await call('get_project')).scenes[0].shots[0].id, 'old');
  await assert.rejects(call('update_shot', { shotId: 'old', name: 'x' }), /older file format/);
  fs.writeFileSync(projectPath, saved);
});

test('the stdio entry passes calls through to the running server', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const local = new Client({ name: 'stdio-test', version: '1' });
  await local.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, 'stdio.mjs')], env: { ...env, NODE_OPTIONS: '' } }));
  const { tools } = await local.listTools();
  assert.ok(tools.length >= 18);
  const result = await local.callTool({ name: 'get_shot', arguments: { shotId: 'shot_1' } });
  assert.equal(JSON.parse(result.content[0].text).name, 'Open');
  await local.close();
});
