import test from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_MODELS, VIDEO_MODELS, lastFrameModels, modelCapabilities } from '../catalog.js';
import { buildAtlasImageBodies, buildAtlasVideoBodies } from '../shared/providers/atlas.js';
import { buildHiggsfieldVideoRequest } from '../shared/providers/higgsfield.js';
import { generateVideo } from '../shared/providers/index.js';
import { videoPromptSignature } from '../schema/groupKey.js';
import { migrateProjectV2 } from '../schema/migrateV2.js';
import { validateProject } from '../schema/validate.js';
import { recordTake, setShotFrame } from './commands.js';
import { videoDirtiness } from '../dirty.js';
import { scenesView } from './views.js';
import { planGeneration, preflight } from './generationPlan.js';

const args = { prompt: 'p', resolution: '1920x1080', duration: '8', imageDataUrls: ['first'], lastImageDataUrl: 'last' };
const doc = () => migrateProjectV2({
  videoModel: 'atlas:alibaba/wan-3.0/image-to-video',
  scenes: [{ id: 'sc', shots: [{ id: 'sh', name: 'S', description: 'd', selectedImage: 'assets/a.png' }] }]
}).state;
const shotOf = (state) => scenesView(state)[0].shots[0];

test('catalog ids are unique', () => {
  for (const list of [IMAGE_MODELS, VIDEO_MODELS]) assert.equal(new Set(list.map(m => m.id)).size, list.length);
});

test('every Atlas model marked for a last frame sends it, in every body it might try', () => {
  const models = lastFrameModels().filter(model => model.provider === 'atlas');
  assert.ok(models.length >= 8);
  for (const model of models) {
    for (const body of buildAtlasVideoBodies(model.id.slice('atlas:'.length), args)) {
      assert.equal(body.image, 'first', model.id);
      assert.equal(body.last_image || body.end_image, 'last', model.id);
    }
  }
});

test('each endpoint gets its own field names', () => {
  const [seedance26] = buildAtlasVideoBodies('bytedance/seedance-2.6/image-to-video', args);
  assert.deepEqual([seedance26.aspect_ratio, seedance26.ratio, seedance26.resolution], ['auto', undefined, '1080p']);
  const [seedance25] = buildAtlasVideoBodies('bytedance/seedance-2.5/image-to-video', args);
  assert.equal(seedance25.ratio, 'adaptive');
  const [h3] = buildAtlasVideoBodies('minimax/h3-fast/image-to-video', { ...args, resolution: '854x480' });
  assert.deepEqual([h3.end_image, h3.last_image, h3.resolution], ['last', undefined, '480P']);
  const [refs] = buildAtlasVideoBodies('bytedance/seedance-2.5/reference-to-video', { ...args, lastImageDataUrl: null, resolution: '720x1280', audioAssetRefs: ['a'] });
  assert.deepEqual([refs.reference_images, refs.reference_audios, refs.ratio, refs.image], [['first'], ['a'], '9:16', undefined]);
});

test('the new image models get their own reference and size fields', () => {
  const body = (path) => buildAtlasImageBodies(path, { prompt: 'p', resolution: '16:9', imageDataUrls: ['x', 'y'] })[0];
  assert.deepEqual(body('google/nano-banana-2.1/edit').reference_images, ['x', 'y']);
  assert.equal(body('google/nano-banana-2.1/edit').aspect_ratio, '16:9');
  assert.equal(body('bytedance/seedream-v5.5/edit').size, '2048*1152');
  assert.deepEqual(body('openai/gpt-image-2.6-sunburst/edit').images, ['x', 'y']);
  assert.equal(body('openai/gpt-image-2.6-sunburst/edit').size, '2048x1152');
  assert.equal(body('minimax/h3-image/edit').output_format, 'png');
  assert.equal(body('bytedance/seedream-v5.5/text-to-image').reference_images, undefined);
});

test('Higgsfield first-last-frame is sent the pair in order', () => {
  const { input } = buildHiggsfieldVideoRequest('higgsfield-ai/dop/lite/first-last-frame', { prompt: 'p', duration: 5, imageUrls: ['f'], lastImageUrl: 'l' });
  assert.deepEqual(input.input_images, ['f', 'l']);
});

test('a last frame nobody can carry is refused, never dropped', async () => {
  const ctx = { credentials: {}, fetch: () => { throw new Error('sent'); } };
  await assert.rejects(generateVideo({ provider: 'fal-ai/veo3.1', prompt: 'p', imageUrls: ['a'], lastImageUrl: 'b' }, ctx), /does not take a last frame/);
  await assert.rejects(generateVideo({ provider: 'atlas:bytedance/seedance-2.5/image-to-video', prompt: 'p', imageUrls: [], lastImageUrl: 'b' }, ctx), /needs a first frame/);
  const dop = modelCapabilities('video', 'higgsfield-ai/dop/lite/first-last-frame');
  assert.match(preflight({ type: 'video', caps: dop, inputImagePaths: ['a'] }), /needs a last frame/);
});

test('group keys made before last frames existed are unchanged', () => {
  const group = { rawPrompt: 'p', model: 'm', duration: '5' };
  assert.equal(videoPromptSignature(group), videoPromptSignature({ ...group, lastFramePath: null }));
  assert.notEqual(videoPromptSignature(group), videoPromptSignature({ ...group, lastFramePath: 'assets/z.png' }));
});

test('a first frame on the shot replaces its selected image; frames survive the round trip', () => {
  let state = setShotFrame(doc(), 'sh', 'firstFrame', 'assets/f.png');
  state = setShotFrame(state, 'sh', 'lastFrame', 'assets/l.png');
  assert.deepEqual(validateProject(state), []);
  assert.equal(shotOf(state).lastFrame, 'assets/l.png');
  const plan = planGeneration(state, { shotId: 'sh', type: 'video' });
  assert.equal(plan.problem, null);
  assert.deepEqual([plan.request.imageUrls, plan.request.lastImageUrl], [['assets/f.png'], 'assets/l.png']);

  state = recordTake(state, { ...plan.take, path: 'assets/v.mp4' });
  assert.deepEqual(validateProject(state), []);
  assert.equal(shotOf(state).videoPrompts[0].lastFramePath, 'assets/l.png');
  assert.equal(videoDirtiness(state, state.scenes[0].shots[0]).dirty, false);
  const moved = setShotFrame(state, 'sh', 'lastFrame', 'assets/other.png');
  assert.match(videoDirtiness(moved, moved.scenes[0].shots[0]).reasons.join(), /different last frame/);
  assert.equal(shotOf(setShotFrame(state, 'sh', 'firstFrame', null)).firstFrame, null);
});

test('a GPT Image quality tier in the id becomes the quality field, and Atlas sees only the path', () => {
  const [sent] = buildAtlasImageBodies('openai/gpt-image-2.6-sunburst/edit?quality=high', { prompt: 'p', resolution: '16:9', imageDataUrls: ['x'] });
  assert.equal(sent.model, 'openai/gpt-image-2.6-sunburst/edit');
  assert.equal(sent.quality, 'high');
  assert.deepEqual(sent.images, ['x']);
  const [plain] = buildAtlasImageBodies('openai/gpt-image-2.6-sunburst/text-to-image', { prompt: 'p', resolution: '16:9' });
  assert.equal(plain.quality, undefined);
});
