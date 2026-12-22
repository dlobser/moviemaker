// The MCP face of MovieMaker: names, descriptions and input shapes. What each
// tool does is in service.mjs.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const INSTRUCTIONS = `MovieMaker is a storyboard-to-video studio. A project holds scenes, scenes hold shots, and a shot has takes (generated images and videos), one of each selected.

Start with get_project for the current ids. To turn a script into shots, call get_shot_list_brief, write the JSON it describes yourself, and pass it to import_shot_list, which adds to the project and never replaces it.

A video starts from the shot's first frame, or its selected image when none is set, and can end on a last frame if the model takes one (list_models with lastFrameOnly). Prompts name assets by <Tag>.

generate_image and generate_video spend the user's money at the provider. Call preview_generation first, tell the user the model and price, and generate only what they asked for. They return a job id at once; follow it with get_job. The MovieMaker window updates by itself when a tool changes the project.`;

const READ = { readOnlyHint: true, openWorldHint: false };
const EDIT = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const SPEND = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

const shotId = z.string().describe('Shot id from get_project');
const shotFields = {
  name: z.string().optional(),
  setup: z.string().optional().describe('Camera and visual setup'),
  description: z.string().optional().describe('What happens in the shot'),
  dialogue: z.string().optional(),
  notes: z.string().optional(),
  imagePrompt: z.string().optional().describe('May name assets as <Tag>'),
  videoPrompt: z.string().optional().describe('May name assets as <Tag>'),
  imageModel: z.string().nullable().optional().describe('Id from list_models; null inherits the project default'),
  imageResolution: z.string().nullable().optional().describe('Aspect ratio such as 16:9'),
  videoModel: z.string().nullable().optional().describe('Id from list_models; null inherits the project default'),
  videoResolution: z.string().nullable().optional().describe('Pixels such as 1280x720'),
  videoDuration: z.string().nullable().optional().describe('Seconds')
};
const frame = (what) => z.string().nullable().optional().describe(what);
const generation = {
  shotId,
  prompt: z.string().optional().describe("Instead of the shot's own prompt, for this generation only"),
  model: z.string().optional().describe('Id from list_models, for this generation only'),
  resolution: z.string().optional()
};
const videoGeneration = {
  ...generation,
  duration: z.string().optional().describe('Seconds; rounded up to a length the model offers'),
  firstFrame: frame("Image path or media id to start on, for this generation only"),
  lastFrame: frame('Image path or media id to end on, for this generation only; null for none')
};

export function buildMcpServer(service) {
  const server = new McpServer({ name: 'moviemaker', version: '1.0.0' }, { instructions: INSTRUCTIONS });

  const tool = (name, title, description, inputSchema, annotations, run) => {
    server.registerTool(name, { title, description, inputSchema, annotations: { title, ...annotations } }, async (input) => {
      try {
        const result = await run(input || {});
        if (result?.content) return result;
        return { content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error.message }] };
      }
    });
  };

  tool('list_projects', 'List projects', 'Recent projects and which one is open. Tools always work on the open one.', {}, READ, service.listProjects);
  tool('get_project', 'Get project', 'Scenes, shots, assets and model defaults of the open project, with ids.', {}, READ, service.getProject);
  tool('get_shot', 'Get shot', 'Everything about one shot: text, prompts, frames, model overrides and all takes.', { shotId }, READ, service.getShot);
  tool('list_assets', 'List assets', 'Characters, places and props that prompts refer to by <Tag>.', {}, READ, service.listAssets);
  tool('list_models', 'List models', 'Image or video models with price, limits and last-frame support.', {
    type: z.enum(['image', 'video']),
    provider: z.enum(['atlas', 'fal-ai', 'higgsfield', 'venice', 'google', 'openai', 'runway', 'kling']).optional(),
    lastFrameOnly: z.boolean().optional().describe('Only video models that take a last frame')
  }, READ, service.listModels);
  tool('list_media', 'List media', 'Files in the project, newest first.', {
    kind: z.enum(['image', 'video', 'audio']).optional(), limit: z.number().int().min(1).max(200).optional()
  }, READ, service.listMedia);
  tool('view_media', 'View media', 'Look at a project image, or a frame from the middle of a video.', {
    media: z.string().describe('Media id or project path')
  }, READ, async (input) => {
    const { path, data, mimeType } = await service.viewMedia(input);
    return { content: [{ type: 'image', data, mimeType }, { type: 'text', text: path }] };
  });
  tool('preview_generation', 'Preview generation', 'Exactly what a generation would send: final prompt, images in order, frames, model, price, and any reason it would be refused. Costs nothing.', {
    type: z.enum(['image', 'video']), ...videoGeneration
  }, READ, service.previewGeneration);
  tool('get_shot_list_brief', 'Get shot list brief', 'The JSON format import_shot_list takes, with the models and assets available. Read it before writing a shot list.', {
    sourceMaterial: z.string().optional().describe('Script or treatment to include in the brief')
  }, READ, service.getShotListBrief);
  tool('list_jobs', 'List jobs', 'Generations started from here since the server started.', {}, READ, service.listJobs);
  tool('get_job', 'Get job', 'Status of a generation. waitSeconds holds the answer until it finishes or the time is up.', {
    jobId: z.string(), waitSeconds: z.number().int().min(0).max(45).optional()
  }, READ, service.getJob);

  tool('import_shot_list', 'Import shot list', 'Add scenes, shots and assets from a shot-list document. Adds after what is there; nothing is replaced.', {
    document: z.union([z.string(), z.record(z.string(), z.any())]).describe('The JSON, as text or an object')
  }, EDIT, service.importShotList);
  tool('add_shot', 'Add shot', 'Add one shot, at the end of a scene or after a given shot.', {
    sceneId: z.string().optional().describe('Defaults to the last scene'), afterShotId: z.string().optional(), ...shotFields
  }, EDIT, service.addShot);
  tool('update_shot', 'Update shot', "Change a shot's text, prompts or model settings. Only the fields given change.", { shotId, ...shotFields }, EDIT, service.updateShot);
  tool('set_frames', 'Set first and last frame', "Set the images a shot's video starts and ends on. Leave a field out to keep it, null to clear it.", {
    shotId,
    firstFrame: frame('Image path or media id, or "previous_shot" for the last frame of the previous shot\'s video'),
    lastFrame: frame('Image path or media id, or "next_shot" for the image the next shot starts from')
  }, EDIT, service.setFrames);
  tool('upsert_asset', 'Add or edit asset', 'Create an asset, or edit the one with this tag.', {
    tag: z.string(), name: z.string().optional(),
    type: z.enum(['character', 'environment', 'prop', 'style', 'vehicle']).optional(),
    description: z.string().optional(), shotDescription: z.string().optional().describe('Short text that replaces the tag in prompts')
  }, EDIT, service.upsertAsset);
  tool('select_take', 'Select take', "Make a take the shot's selected image or video.", { shotId, takeId: z.string() }, EDIT, service.selectTake);

  tool('generate_image', 'Generate image', 'Generate an image for a shot. Spends money at the provider. Returns a job id.', generation, SPEND, service.generateImage);
  tool('generate_video', 'Generate video', "Generate a video for a shot from its first (and last) frame. Spends money at the provider. Returns a job id.", videoGeneration, SPEND, service.generateVideo);

  return server;
}
