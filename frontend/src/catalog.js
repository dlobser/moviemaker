// Central catalog of every generation model the studio can talk to.
//
// One source of truth so the generation modal, the settings defaults, the batch
// runner and the "Copy LLM Prompt" export never drift apart.
//
// price   - USD per generation when the provider publishes a flat per-unit rate.
// priceNote - shown instead of / next to price when billing is credit based or
//             varies by duration. Never invent a number here; say what it is.
// refImages - how many input/reference images the model accepts (0 = none).
//             Drives which <Tag> assets get uploaded with the request.
//             These are the *host's* documented ceilings, not the underlying
//             model's marketing number — the same model allows a different
//             count depending on who is serving it (Gemini 2.5 Flash Image is
//             3 direct from Google but 8 through Higgsfield). Sources are noted
//             per line; re-check before raising one, an over-count is a request
//             the provider rejects after you have already paid for the tokens.
// refTagStyle - set when the model expects the prompt to *point at* its own
//             reference images by position ("@image1"). See REFERENCE TAGGING
//             below; unset means the model only reads the images it is given.
// refMode   - 'required' when the model cannot run without an input image
//             (img2img editors, i2v-only video endpoints). Unset means
//             'optional' when refImages > 0 and 'none' when it is 0.
// refKinds  - which reference-board kinds are worth sending to this model
//             (e.g. a character-identity model only reads faces). Unset = all.
// refAudio  - how many reference audio clips the model takes (0 = none).
// refVideo  - how many reference video clips the model takes (0 = none). The
//             same positional idea as images and audio: the prompt points at
//             them as @video1..@videoN.
// refVideoMode - 'required' when the model cannot run without a reference
//             video (Wan's reference-to-video endpoints take nothing else).
// lastFrame - set when the endpoint also takes a closing frame: 'optional', or
//             'required' when it cannot run without one. The field name each
//             host uses for it lives in the adapter, not here.
// promptLimit - documented character ceiling on the prompt. Only *verified*
//             numbers belong here (DALL-E 3: 4000, per OpenAI's API docs).
//             Never guess one — the studio warns on overflow, it never trims.

// Venice publishes a per-model aspect list rather than one house set, and the
// lists genuinely differ between siblings - Qwen Image 3 Pro takes 21:9 and
// 4:5, Seedream V5 Pro takes neither. So each entry below carries its own,
// straight from that model's `constraints.aspectRatios` on GET /api/v1/models.
const RATIO_LABELS = {
  '16:9': 'Landscape (16:9)', '9:16': 'Portrait (9:16)', '1:1': 'Square (1:1)',
  '3:2': 'Photo (3:2)', '2:3': 'Portrait photo (2:3)', '21:9': 'Widescreen (21:9)',
  '4:3': 'Standard (4:3)', '3:4': 'Tall (3:4)', '4:5': 'Social (4:5)'
};
const ratioSizes = (...ratios) => ratios.map(value => ({ value, label: RATIO_LABELS[value] || value }));

export const IMAGE_MODELS = [
  // --- Fal.ai ---
  { id: 'fal-ai/flux/schnell', label: 'Flux Schnell (fast)', provider: 'fal-ai', price: 0.003, refImages: 0 },
  { id: 'fal-ai/flux/dev', label: 'Flux Dev (high quality)', provider: 'fal-ai', price: 0.025, refImages: 0 },
  { id: 'fal-ai/flux/schnell/redux', label: 'Flux Schnell Redux (img2img)', provider: 'fal-ai', price: 0.008, refImages: 1, refMode: 'required' },
  { id: 'fal-ai/flux/dev/redux', label: 'Flux Dev Redux (img2img)', provider: 'fal-ai', price: 0.03, refImages: 1, refMode: 'required' },
  { id: 'fal-ai/stable-diffusion-v35-large', label: 'SD 3.5 Large', provider: 'fal-ai', price: 0.035, refImages: 0 },
  { id: 'fal-ai/stable-diffusion-v35-medium', label: 'SD 3.5 Medium', provider: 'fal-ai', price: 0.015, refImages: 0 },

  // --- Google (direct) ---
  // Two different models wear the "Nano Banana" name and they do not have the
  // same reference budget. gemini-3-pro-image-preview (Nano Banana Pro) is
  // documented at up to 14 references — 6 objects, 5 characters, 3 style.
  // The 3 on gemini-2.5-flash-image is the long-standing best-practice figure
  // rather than a documented hard cap: ai.google.dev states no maximum for
  // that model. Left at 3 because more has never composed reliably on it, and
  // Pro is the answer when you need more. Selecting "Nano Banana" and finding that only three references
  // went is the whole reason both are listed separately.
  //
  // Both address their references positionally — see REFERENCE TAGGING. The
  // Google adapter labels each image part "Image N:" on the way out, so the
  // "image 2" a composed prompt contains lands on the picture the studio put
  // in slot 2 rather than on whichever one the model felt was second.
  { id: 'google-gemini-image', label: 'Gemini 2.5 Flash Image (Nano Banana) — 3 refs', provider: 'google', priceNote: 'per Google AI Studio rates', refImages: 3, refTagStyle: 'gemini' },
  { id: 'google-gemini-image-pro', label: 'Gemini 3 Pro Image (Nano Banana Pro) — up to 14 refs', provider: 'google', priceNote: 'per Google AI Studio rates', refImages: 14, refTagStyle: 'gemini' },

  // --- OpenAI (direct) ---
  { id: 'chatgpt', label: 'DALL-E 3', provider: 'openai', price: 0.04, priceNote: 'standard 1024px', refImages: 0, promptLimit: 4000 },

  // --- Higgsfield ---
  // Endpoint paths are POSTed directly to https://platform.higgsfield.ai/{id}.
  // Higgsfield bills in credits rather than a published per-call USD rate, so
  // prices below are the rates Higgsfield/its resellers advertise where known
  // and flagged as approximate everywhere else. Check the Models Gallery at
  // https://cloud.higgsfield.ai for the authoritative number before a big batch.
  // Verified against GET platform.higgsfield.ai/models, which answers with the
  // slugs the calling key can actually reach. Anything Higgsfield markets but
  // does not return there is per-plan, and asking for it gets a 404
  // `model_not_found` that reads like a misspelling rather than a plan limit.
  { id: 'higgsfield-ai/soul/standard', label: 'Higgsfield Soul (flagship t2i)', provider: 'higgsfield', priceNote: '~$0.09-0.12 / image (credits)', refImages: 0 },
  { id: 'higgsfield-ai/soul/v2/standard', label: 'Higgsfield Soul 2', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 0 },
  { id: 'higgsfield-ai/soul/cinema', label: 'Higgsfield Soul Cinema', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 0 },
  { id: 'higgsfield-ai/soul/character', label: 'Higgsfield Soul Character', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 1 },
  { id: 'higgsfield-ai/soul/reference', label: 'Higgsfield Soul Reference', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 1, refMode: 'required' },
  { id: 'higgsfield-ai/popcorn/auto', label: 'Higgsfield Popcorn Auto', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 0 },
  { id: 'soul-id', label: 'Higgsfield Soul ID (character consistency)', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 4, refKinds: ['character'] },
  // The vendor-branded models Higgsfield resells — Nano Banana, Seedream,
  // GPT Image, FLUX.2, Kling, Z-Image, Reve — are gone from this list. They were
  // never reachable on the tested key and answered `model_not_found` on every id
  // spelling. Reach those vendors through Fal or Atlas instead, where the studio
  // already routes to them. If a Higgsfield plan does expose one, a custom
  // model path with the Higgsfield host still sends it.

  // --- Atlas Cloud ---
  // An aggregator: one key, one endpoint, models re-served from many vendors.
  // The `atlas:` prefix is mandatory rather than cosmetic — these ids collide
  // with Fal's and Higgsfield's, so nothing but an explicit host can tell them
  // apart. Ids taken from the model page URLs on atlascloud.ai; the full list
  // lives at atlascloud.ai/models.
  { id: 'atlas:black-forest-labs/flux-dev', label: 'FLUX.1 Dev (Atlas, open weights)', provider: 'atlas', price: 0.012, refImages: 1, sizes: [
    { value: '16:9', label: 'Landscape (16:9)' },
    { value: '9:16', label: 'Portrait (9:16)' },
    { value: '1:1', label: 'Square (1:1)' },
    { value: '4:3', label: 'Standard (4:3)' },
    { value: '3:4', label: 'Tall (3:4)' },
    { value: '3:2', label: 'Photo (3:2)' },
    { value: '2:3', label: 'Portrait photo (2:3)' }
  ] },
  // flux-dev above is the only Atlas image model here that documents an
  // `image` field, and the reason the single-image request shape exists at all.
  // Every one below it is text-to-image and documents no image input — checked
  // field by field against its page on atlascloud.ai. They were all listed at
  // one reference apiece, which was not a harmless over-count: Atlas takes the
  // request, ignores the field it has no schema for, bills the generation and
  // returns a picture that never saw the reference the shot was built around.
  // A wrong picture that cost money is worse than a refusal, so the honest
  // number is zero and the studio now says so before anything is sent.
  { id: 'atlas:qwen/qwen-image-2.0/text-to-image', label: 'Qwen-Image 2.0 (Atlas, open weights)', provider: 'atlas', priceNote: 'see atlascloud.ai/pricing', refImages: 0 },
  { id: 'atlas:z-image/turbo', label: 'Z-Image Turbo (Atlas, open weights)', provider: 'atlas', priceNote: 'see atlascloud.ai/pricing', refImages: 0 },
  { id: 'atlas:bytedance/seedream-v5.0-pro/text-to-image', label: 'Seedream 5.0 Pro (Atlas)', provider: 'atlas', priceNote: 'see atlascloud.ai/pricing', refImages: 0 },
  // Nano Banana Pro on Atlas is two endpoints, not one. /text-to-image has no
  // image input; /edit is the one that takes references, as an `images` array
  // Atlas documents at 1..10. Ten rather than the model's own 14 because the
  // host's ceiling is the one that rejects the request, and `images` is
  // required there — /edit with nothing to edit is not a text-to-image call.
  { id: 'atlas:google/nano-banana-pro/text-to-image', label: 'Nano Banana Pro t2i (Atlas) — no refs', provider: 'atlas', priceNote: 'see atlascloud.ai/pricing', refImages: 0 },
  { id: 'atlas:google/nano-banana-pro/edit', label: 'Nano Banana Pro edit (Atlas) — up to 10 refs', provider: 'atlas', priceNote: 'see atlascloud.ai/pricing', refImages: 10, refMode: 'required', refTagStyle: 'gemini' },

  // Added 2026-12-21 from each model's page on atlascloud.ai. Every family
  // splits the same way as Nano Banana Pro above, and each names its reference
  // and size fields its own way (see ATLAS_IMAGE_SPECS in atlas.js).
  { id: 'atlas:google/nano-banana-2.1/text-to-image', label: 'Nano Banana 2.1 t2i (Atlas), no refs', provider: 'atlas', price: 0.04, refImages: 0 },
  { id: 'atlas:google/nano-banana-2.1/edit', label: 'Nano Banana 2.1 edit (Atlas), up to 14 refs', provider: 'atlas', price: 0.04, refImages: 14, refMode: 'required', refTagStyle: 'gemini' },
  { id: 'atlas:openai/gpt-image-2.6-sunburst/text-to-image', label: 'GPT Image 2.6 Sunburst t2i (Atlas), no refs', provider: 'atlas', price: 0.0551, priceNote: 'medium quality', refImages: 0, promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:openai/gpt-image-2.6-sunburst/edit', label: 'GPT Image 2.6 Sunburst edit (Atlas), up to 16 refs', provider: 'atlas', price: 0.0759, priceNote: 'medium quality', refImages: 16, refMode: 'required', promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  // The same two endpoints at Atlas's other quality tiers. The tier rides in
  // the id after '?' and becomes the documented `quality` field (atlas.js).
  // Only medium has a published per-image price, so the rest say so.
  { id: 'atlas:openai/gpt-image-2.6-sunburst/text-to-image?quality=low', label: 'GPT Image 2.6 Sunburst t2i (Atlas), low quality, no refs', provider: 'atlas', priceNote: 'draft quality, cheaper than medium', refImages: 0, promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:openai/gpt-image-2.6-sunburst/edit?quality=low', label: 'GPT Image 2.6 Sunburst edit (Atlas), low quality, up to 16 refs', provider: 'atlas', priceNote: 'draft quality, cheaper than medium', refImages: 16, refMode: 'required', promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:openai/gpt-image-2.6-sunburst/text-to-image?quality=high', label: 'GPT Image 2.6 Sunburst t2i (Atlas), high quality, no refs', provider: 'atlas', priceNote: 'costs more than medium; see atlascloud.ai', refImages: 0, promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:openai/gpt-image-2.6-sunburst/edit?quality=high', label: 'GPT Image 2.6 Sunburst edit (Atlas), high quality, up to 16 refs', provider: 'atlas', priceNote: 'costs more than medium; see atlascloud.ai', refImages: 16, refMode: 'required', promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:openai/gpt-image-2.6-sunburst/text-to-image?quality=xhigh', label: 'GPT Image 2.6 Sunburst t2i (Atlas), xhigh quality, no refs', provider: 'atlas', priceNote: 'costs more than high; see atlascloud.ai', refImages: 0, promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:openai/gpt-image-2.6-sunburst/edit?quality=xhigh', label: 'GPT Image 2.6 Sunburst edit (Atlas), xhigh quality, up to 16 refs', provider: 'atlas', priceNote: 'costs more than high; see atlascloud.ai', refImages: 16, refMode: 'required', promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:openai/gpt-image-2.6-sunburst/text-to-image?quality=max', label: 'GPT Image 2.6 Sunburst t2i (Atlas), max quality, no refs', provider: 'atlas', priceNote: 'highest tier; see atlascloud.ai', refImages: 0, promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:openai/gpt-image-2.6-sunburst/edit?quality=max', label: 'GPT Image 2.6 Sunburst edit (Atlas), max quality, up to 16 refs', provider: 'atlas', priceNote: 'highest tier; see atlascloud.ai', refImages: 16, refMode: 'required', promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:minimax/h3-image/text-to-image', label: 'MiniMax H3-Image t2i (Atlas), no refs', provider: 'atlas', price: 0.021, refImages: 0, promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:minimax/h3-image/edit', label: 'MiniMax H3-Image edit (Atlas), up to 16 refs', provider: 'atlas', price: 0.0239, refImages: 16, refMode: 'required', refTagStyle: 'gemini', promptLimit: 32000, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:bytedance/seedream-v5.5/text-to-image', label: 'Seedream 5.5 t2i (Atlas), no refs', provider: 'atlas', price: 0.0245, refImages: 0, sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },
  { id: 'atlas:bytedance/seedream-v5.5/edit', label: 'Seedream 5.5 edit (Atlas), up to 10 refs', provider: 'atlas', price: 0.0301, refImages: 10, refMode: 'required', sizes: ratioSizes('16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9') },

  // --- Venice.ai ---
  // The uncensored host. Every model listed here reports `uncensored: true` on
  // GET /api/v1/models, which is the whole reason to route through Venice
  // rather than reach the same weights through an aggregator that moderates.
  //
  // Venice splits each image model into a generator and an editor, and they are
  // *different model ids on different endpoints*: `qwen-image-3-pro` is
  // text-to-image with no image field at all, while `qwen-image-3-pro-edit`
  // takes references through /image/multi-edit. Listing them together as one
  // entry would mean picking a model, attaching references, and having them
  // dropped by an endpoint with nowhere to put them — the same silent drop the
  // Atlas Nano Banana pair above is split to prevent. Hence zero references on
  // the generators, and a separate editor line for each.
  //
  // The reference ceilings are Venice's documented rule, not a guess:
  // `constraints.maxInputImages` where the model publishes one, and otherwise
  // the API's stated default of 3 for a model with `combineImages: true`.
  { id: 'venice:qwen-image-3-pro', label: 'Qwen Image 3 Pro (Venice, uncensored) — no refs', provider: 'venice', price: 0.05, priceNote: '1K; $0.09 at 2K', refImages: 0, promptLimit: 10000, sizes: ratioSizes('16:9', '9:16', '1:1', '3:2', '2:3', '21:9', '3:4', '4:5') },
  { id: 'venice:seedream-v5-pro', label: 'Seedream V5 Pro (Venice, uncensored) — no refs', provider: 'venice', price: 0.06, priceNote: '1K; $0.11 at 2K', refImages: 0, promptLimit: 10000, sizes: ratioSizes('16:9', '9:16', '1:1', '3:2', '2:3', '3:4') },
  { id: 'venice:qwen-edit-uncensored', label: 'Qwen Edit Uncensored (Venice) — up to 3 refs', provider: 'venice', price: 0.04, refImages: 3, refMode: 'required', promptLimit: 1500, sizes: ratioSizes('16:9', '9:16', '1:1', '3:2', '2:3', '21:9', '3:4', '4:5') },
  // The editing halves of the two generators above. Same weights, same
  // uncensored flag; the only way to hand either model a reference image.
  { id: 'venice:qwen-image-3-pro-edit', label: 'Qwen Image 3 Pro edit (Venice) — up to 3 refs', provider: 'venice', price: 0.05, priceNote: '1K; $0.09 at 2K, plus ~$0.003 per input image', refImages: 3, refMode: 'required', promptLimit: 10000, sizes: ratioSizes('16:9', '9:16', '1:1', '3:2', '2:3', '21:9', '3:4', '4:5') },
  { id: 'venice:seedream-v5-pro-edit', label: 'Seedream V5 Pro edit (Venice) — up to 6 refs', provider: 'venice', price: 0.06, priceNote: '1K; $0.11 at 2K, first input image included', refImages: 6, refMode: 'required', promptLimit: 10000, sizes: ratioSizes('16:9', '9:16', '1:1', '3:2', '2:3', '3:4') }
];

// The tiers the newer Atlas video endpoints offer. On a first-frame endpoint the
// output keeps the frame's own shape, so only the height matters there; the
// orientation is still worth naming because reference-to-video does read it.
const ATLAS_720_SIZES = [
  { value: '1280x720', label: 'Landscape 720p (16:9)' },
  { value: '720x1280', label: 'Portrait 720p (9:16)' }
];
const ATLAS_1080_SIZES = [
  { value: '1920x1080', label: 'Landscape 1080p (16:9)' },
  { value: '1080x1920', label: 'Portrait 1080p (9:16)' }
];
const ATLAS_480_SIZES = [
  { value: '854x480', label: 'Landscape 480p (16:9)' },
  { value: '480x854', label: 'Portrait 480p (9:16)' }
];
const secondsRange = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => String(from + index));

export const VIDEO_MODELS = [
  // --- Fal.ai ---
  { id: 'fal-ai/kling-video', label: 'Fal.ai - Kling Video', provider: 'fal-ai', priceNote: '~$0.35 / 5s (standard)', refImages: 1 },
  // Veo takes 5s or 8s, never 10 — the request builder has always coerced it,
  // so the studio was offering a length the model cannot produce.
  { id: 'fal-ai/veo3.1', label: 'Fal.ai - Google Veo 3.1', provider: 'fal-ai', priceNote: '~$0.40 / s', refImages: 1, durations: ['5', '8'] },
  { id: 'fal-ai/veo2', label: 'Fal.ai - Google Veo 2', provider: 'fal-ai', priceNote: '~$0.50 / s', refImages: 1, durations: ['5', '8'] },
  { id: 'fal-ai/luma-dream-machine', label: 'Fal.ai - Luma Dream Machine', provider: 'fal-ai', priceNote: '~$0.50 / 5s', refImages: 1 },
  // Seedance 2.0's reference endpoint on Fal rather than Atlas. Same model,
  // and the difference that matters is where the audio lives: Fal uploads it
  // to its own storage and hands the model a fal.media URL, where Atlas
  // forwards whatever string you gave it and ByteDance refuses anything it
  // does not already trust.
  // The `fal:` host is load-bearing twice over. Fal's own id for these carries
  // no `fal-ai/` prefix — it is `bytedance/seedance-2.0/…`, and prefixing it
  // makes falQueueBase read `fal-ai/bytedance` as the app, so the result fetch
  // 404s on the remainder after the generation has already been paid for. But
  // a bare `bytedance/…` is exactly what the prefix heuristic routes to
  // Higgsfield. Only the explicit host gets both right.
  // `refVideo` is the third kind of reference these endpoints take: up to three
  // clips, 2–15 seconds combined, sent as `video_urls` and addressed from the
  // prompt as @video1..@video3. Fal hosts a local file the same way it hosts
  // audio, so a clip from disk works here where Atlas needs a URL.
  { id: 'fal:bytedance/seedance-2.0/reference-to-video', label: 'Seedance 2.0 ref2v (Fal) — up to 9 refs + audio + video', provider: 'fal-ai', priceNote: 'per Fal rates', refImages: 9, refAudio: 3, refVideo: 3, refTagStyle: 'seedance', durations: ['4', '5', '6', '8', '10', '12', '15'] },
  { id: 'fal:bytedance/seedance-2.0/fast/reference-to-video', label: 'Seedance 2.0 Fast ref2v (Fal) — up to 9 refs + audio + video', provider: 'fal-ai', priceNote: 'per Fal rates', refImages: 9, refAudio: 3, refVideo: 3, refTagStyle: 'seedance', durations: ['4', '5', '6', '8', '10', '12', '15'] },
  // Wan 2.6's reference endpoint takes *only* videos — one to three clips of
  // the subjects, 2–30s each, addressed as @Video1..@Video3 — and no images at
  // all, which is why refImages is zero and the video is marked required. Id
  // from fal.ai/models/wan/v2.6/reference-to-video; the `fal:` host is needed
  // for the same reason as Seedance's, a bare `wan/…` would route nowhere.
  // Untested here: listed from the schema page, not from a run.
  { id: 'fal:wan/v2.6/reference-to-video', label: 'Wan 2.6 ref2v (Fal) — 1-3 reference videos, no images, untested', provider: 'fal-ai', priceNote: 'per Fal rates', refImages: 0, refVideo: 3, refVideoMode: 'required', promptLimit: 1500, durations: ['5', '10'] },

  // --- Direct provider APIs ---
  { id: 'runway', label: 'RunwayML Gen-3', provider: 'runway', priceNote: 'per Runway credit rates', refImages: 1 },
  { id: 'kling', label: 'Kling AI Developer API', provider: 'kling', priceNote: 'per Kling credit rates', refImages: 1 },

  // --- Higgsfield ---
  // DoP is what Higgsfield actually serves for video. The `/first-last-frame`
  // pair takes a closing frame as well as an opening one, and needs both.
  { id: 'higgsfield-ai/dop/lite', label: 'Higgsfield DoP Lite', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 1, refMode: 'required' },
  { id: 'higgsfield-ai/dop/standard', label: 'Higgsfield DoP (standard)', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 1, refMode: 'required' },
  { id: 'higgsfield-ai/dop/turbo', label: 'Higgsfield DoP (turbo)', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 1, refMode: 'required' },
  { id: 'higgsfield-ai/dop/lite/first-last-frame', label: 'Higgsfield DoP Lite (first + last frame)', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 1, refMode: 'required', lastFrame: 'required' },
  { id: 'higgsfield-ai/dop/standard/first-last-frame', label: 'Higgsfield DoP Standard (first + last frame)', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 1, refMode: 'required', lastFrame: 'required' },
  { id: 'higgsfield-ai/dop/turbo/first-last-frame', label: 'Higgsfield DoP Turbo (first + last frame)', provider: 'higgsfield', priceNote: 'credit based - see gallery', refImages: 1, refMode: 'required', lastFrame: 'required' },
  // Seedance, Kling, Veo, Sora, Hailuo and Wan used to be listed here as
  // Higgsfield resells. None resolved on the tested key. Seedance and Kling
  // reach the studio through Atlas and Fal already; the rest have no route
  // here and listing them only produced a 404 at generation time.

  // --- Atlas Cloud ---
  // Current generation, each entry read off its own model page on atlascloud.ai
  // on 2026-12-21: id, lengths, resolutions, last-frame support and price.
  // Prices are the page's headline per-second rate; a higher resolution can bill
  // more, so treat them as a floor.
  { id: 'atlas:bytedance/seedance-2.6/image-to-video', label: 'Seedance 2.6 i2v (Atlas), first + last frame', provider: 'atlas', priceNote: 'from $0.2929 / s', refImages: 1, refMode: 'required', lastFrame: 'optional', durations: secondsRange(4, 30), sizes: [...ATLAS_720_SIZES, ...ATLAS_1080_SIZES] },
  { id: 'atlas:bytedance/seedance-2.6/reference-to-video', label: 'Seedance 2.6 ref2v (Atlas), up to 30 refs + audio + video', provider: 'atlas', priceNote: 'from $0.2929 / s', refImages: 30, refAudio: 10, refVideo: 10, refTagStyle: 'venice', durations: secondsRange(4, 30), sizes: [...ATLAS_720_SIZES, ...ATLAS_1080_SIZES] },
  { id: 'atlas:bytedance/seedance-2.5/image-to-video', label: 'Seedance 2.5 i2v (Atlas), first + last frame', provider: 'atlas', priceNote: 'from $0.131 / s', refImages: 1, refMode: 'required', lastFrame: 'optional', durations: secondsRange(4, 30), sizes: [...ATLAS_720_SIZES, ...ATLAS_1080_SIZES, ...ATLAS_480_SIZES] },
  { id: 'atlas:bytedance/seedance-2.5/reference-to-video', label: 'Seedance 2.5 ref2v (Atlas), up to 30 refs + audio + video', provider: 'atlas', priceNote: 'from $0.131 / s', refImages: 30, refAudio: 10, refVideo: 10, refTagStyle: 'venice', durations: secondsRange(4, 30), sizes: [...ATLAS_720_SIZES, ...ATLAS_1080_SIZES, ...ATLAS_480_SIZES] },
  { id: 'atlas:bytedance/seedance-2.5-flash/image-to-video', label: 'Seedance 2.5 Flash i2v (Atlas), first + last frame', provider: 'atlas', priceNote: 'from $0.0787 / s', refImages: 1, refMode: 'required', lastFrame: 'optional', durations: secondsRange(4, 30), sizes: [...ATLAS_720_SIZES, ...ATLAS_480_SIZES] },
  { id: 'atlas:kwaivgi/kling-v4.5-preview/image-to-video', label: 'Kling 4.5 Preview i2v (Atlas), first + last frame, to 45s', provider: 'atlas', priceNote: '$0.0601 / s at 480p, about $0.224 / s at 1080p', refImages: 1, refMode: 'required', lastFrame: 'optional', promptLimit: 52000, durations: secondsRange(3, 45), sizes: [...ATLAS_1080_SIZES, ...ATLAS_480_SIZES] },
  { id: 'atlas:alibaba/wan-3.0/image-to-video', label: 'Wan 3.0 i2v (Atlas), first + last frame', provider: 'atlas', priceNote: 'from $0.04 / s', refImages: 1, refMode: 'required', lastFrame: 'optional', promptLimit: 20000, durations: secondsRange(2, 30), sizes: [...ATLAS_720_SIZES, ...ATLAS_1080_SIZES, ...ATLAS_480_SIZES] },
  { id: 'atlas:minimax/h3-fast/image-to-video', label: 'MiniMax H3 Fast i2v (Atlas), first + last frame, 480p drafts', provider: 'atlas', priceNote: '$0.0437 / s', refImages: 1, refMode: 'required', lastFrame: 'optional', durations: secondsRange(5, 15), sizes: ATLAS_480_SIZES },

  // The previous generation, kept so saved projects still resolve.
  // Atlas publishes each model's ranges on its API tab. Seedance 2.0 documents
  // duration 4-15, Seedance 1.5 documents 4-12 — the sets below are a usable
  // subset of those ranges, not the whole integer span.
  // Seedance 2.0's image count is a property of the *endpoint*, not the model:
  // image-to-video animates one still (it is the first frame), while
  // reference-to-video takes up to 9 and expects the prompt to point at each
  // one by position. Picking i2v and wondering why only one image goes is the
  // whole reason the two are listed separately.
  //
  // `refAudio` is the same idea for sound: Seedance 2.0 will take up to three
  // clips (mp3/wav, 15s combined) and sing, speak or cut to them, addressed
  // from the prompt as @audio1..@audio3.
  //
  // It is on ref2v alone, and that is Atlas's rule rather than a cautious
  // guess: a first-frame image cannot be combined with reference media of any
  // kind in one request (error 1013032). Since i2v exists to animate a first
  // frame, and requires one, audio can never ride along with it — so the two
  // i2v entries declare no audio capacity and the studio refuses the
  // combination locally instead of letting Atlas fail it a second later.
  { id: 'atlas:bytedance/seedance-2.0/image-to-video', label: 'Seedance 2.0 i2v (Atlas) — first + last frame', provider: 'atlas', priceNote: 'from $0.0844 / s', refImages: 1, refMode: 'required', lastFrame: 'optional', refTagStyle: 'seedance', durations: ['4', '5', '6', '8', '10', '12', '15'] },
  { id: 'atlas:bytedance/seedance-2.0-fast/image-to-video', label: 'Seedance 2.0 Fast i2v (Atlas) — first + last frame', provider: 'atlas', priceNote: 'from $0.072 / s', refImages: 1, refMode: 'required', lastFrame: 'optional', refTagStyle: 'seedance', durations: ['4', '5', '6', '8', '10', '12', '15'] },
  //
  // `refVideo` is the same again for clips: Atlas documents `reference_videos`
  // at 1–3 (mp4/mov, 15s total) on the ref2v endpoints, for editing, extension
  // or motion reference. Like audio, a video has to be a URL Atlas can fetch.
  { id: 'atlas:bytedance/seedance-2.0/reference-to-video', label: 'Seedance 2.0 ref2v (Atlas) — up to 9 references + audio + video', provider: 'atlas', priceNote: 'see atlascloud.ai/pricing', refImages: 9, refAudio: 3, refVideo: 3, refTagStyle: 'seedance', durations: ['4', '5', '6', '8', '10', '12', '15'] },
  { id: 'atlas:bytedance/seedance-2.0-fast/reference-to-video', label: 'Seedance 2.0 Fast ref2v (Atlas) — up to 9 references + audio + video', provider: 'atlas', priceNote: 'see atlascloud.ai/pricing', refImages: 9, refAudio: 3, refVideo: 3, refTagStyle: 'seedance', durations: ['4', '5', '6', '8', '10', '12', '15'] },
  { id: 'atlas:bytedance/seedance-2.0/text-to-video', label: 'Seedance 2.0 t2v (Atlas)', provider: 'atlas', priceNote: 'see atlascloud.ai/pricing', refImages: 0, durations: ['4', '5', '6', '8', '10', '12', '15'] },
  // Seedance 1.5 Pro's plain image-to-video, id taken verbatim from the cURL
  // sample on its atlascloud.ai model page. It is also the control for the
  // Spicy variant below: if this one runs on a key and Spicy answers
  // "not found", the id is fine and the *variant* is not reachable.
  { id: 'atlas:bytedance/seedance-v1.5-pro/image-to-video', label: 'Seedance 1.5 Pro i2v (Atlas) — first + last frame', provider: 'atlas', priceNote: 'see atlascloud.ai/pricing', refImages: 1, refMode: 'required', lastFrame: 'optional', durations: ['4', '5', '6', '8', '10', '12'] },
  // Spicy answers `{"code":400,"msg":"not found"}` on the tested key, which is
  // Atlas's reply for a model the caller cannot reach as much as for one that
  // does not exist — the same ambiguity Higgsfield's `model_not_found` has, and
  // the reason those resells were dropped from this list. The id matches the
  // path on atlascloud.ai and the plain i2v id above verified verbatim, so the
  // spelling is not the problem. Gated variants usually need account
  // verification. Left listed, labelled, rather than silently removed.
  { id: 'atlas:bytedance/seedance-v1.5-pro/image-to-video-spicy', label: 'Seedance 1.5 Pro i2v Spicy (Atlas) — may need account verification', provider: 'atlas', priceNote: 'see atlascloud.ai/pricing', refImages: 1, refMode: 'required', durations: ['4', '5', '6', '8', '10', '12'] },

  // --- Venice.ai ---
  // Async like Atlas: queue a job, poll it, take the mp4. What differs is where
  // the images go, and it is decided by the endpoint rather than the vendor.
  //
  // The two Wan entries are `image-to-video`: one still, animated as the first
  // frame, in `image_url`. They publish an *empty* aspect-ratio list because
  // the shape comes from that frame — so the studio's setting picks the
  // resolution tier and nothing else.
  //
  // MiniMax H3 R2V is the other kind: a flat `reference_image_urls` array whose
  // members the prompt addresses as @Image1..@ImageN. Venice publishes no
  // per-model ceiling for it, so 7 is taken from the highest documented flat
  // R2V limit on the host (Grok Imagine R2V, 1-7) rather than from the API-wide
  // maximum of 30. Erring high is deliberate: too many is refused at validation
  // for free, while too few silently drops references from a video that is
  // still billed in full.
  { id: 'venice:wan-2-7-image-to-video', label: 'Wan 2.7 i2v (Venice, uncensored) — 1 first frame', provider: 'venice', priceNote: 'per-second — POST /video/quote for the exact figure', refImages: 1, refMode: 'required', durations: ['5', '10', '15'], sizes: [
    { value: '1280x720', label: 'Landscape 720p (16:9)' },
    { value: '720x1280', label: 'Portrait 720p (9:16)' },
    { value: '1920x1080', label: 'Landscape 1080p (16:9)' },
    { value: '1080x1920', label: 'Portrait 1080p (9:16)' }
  ] },
  // The Enhanced variant is Venice's own re-prompting pass in front of the same
  // model — it is what their docs point you at when a prompt is rejected with
  // a 422. It also generates its own audio, where plain Wan 2.7 instead accepts
  // a music track as input.
  //
  // BROKEN AT VENICE as of 2026-08-26, and measured rather than inferred: run
  // by hand with curl, outside this app, at a quote-validated 5s/720p and a
  // publicly hosted frame, it accepts the job, reports PROCESSING for ~11
  // seconds and then answers every retrieve with 500 "An unknown error
  // occurred". The identical request shape and the identical frame produce a
  // real video on longcat below, so the fault is not in the request. Left
  // listed and labelled rather than deleted — the same treatment as the
  // Seedance Spicy entry above — because this is a provider-side fault that may
  // simply come back. Re-test before trusting it; it bills for every failure.
  { id: 'venice:wan-2-7-enhanced-image-to-video', label: 'Wan 2.7 Enhanced i2v (Venice) — FAILING at Venice, verified 2026-08-26', provider: 'venice', priceNote: 'bills ~$0.64 / 5s even when it fails — re-test before use', refImages: 1, refMode: 'required', durations: ['5', '10', '15'], sizes: [
    { value: '1280x720', label: 'Landscape 720p (16:9)' },
    { value: '720x1280', label: 'Portrait 720p (9:16)' },
    { value: '1920x1080', label: 'Landscape 1080p (16:9)' },
    { value: '1080x1920', label: 'Portrait 1080p (9:16)' }
  ] },
  { id: 'venice:minimax-h3-enhanced-reference-to-video', label: 'MiniMax H3 Enhanced ref2v (Venice, uncensored) — up to 7 references', provider: 'venice', priceNote: 'from ~$0.45 / clip — POST /video/quote for the exact figure', refImages: 7, refMode: 'required', refTagStyle: 'venice', promptLimit: 7000, durations: ['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'], sizes: [
    { value: '1280x720', label: 'Landscape 768P (16:9)' },
    { value: '720x1280', label: 'Portrait 768P (9:16)' },
    { value: '2560x1440', label: 'Landscape 2K (16:9)' },
    { value: '1440x2560', label: 'Portrait 2K (9:16)' },
    { value: '1440x1440', label: 'Square 2K (1:1)' }
  ] },

  // Two more uncensored i2v models, added because Wan 2.7 Enhanced is down and
  // two of the three video models originally wanted here are Wan 2.7.
  //
  // Longcat earns its place as a *smoke test*, not as a camera. It is the only
  // entry in this catalog watched end to end against the live API — queued,
  // polled, and the finished mp4 streamed back from /video/retrieve (6.5MB,
  // 3.1 minutes, $0.09) — which makes it the cheapest way to answer "is Venice
  // video working right now, and is my request shape sound" before spending
  // twenty times as much on a real model. It is a distilled model capped at
  // 720p and it looks it. Do not reach for it to shoot a scene.
  { id: 'venice:longcat-distilled-image-to-video', label: 'Longcat Distilled i2v (Venice) — cheap smoke test, low quality', provider: 'venice', price: 0.09, priceNote: '5s at 720p — distilled, use it to check the pipeline, not for shots', refImages: 1, refMode: 'required', durations: ['5', '10', '15', '20', '30'], sizes: [
    { value: '1280x720', label: 'Landscape 720p (16:9)' },
    { value: '720x1280', label: 'Portrait 720p (9:16)' }
  ] },
  // MiniMax H3's plain image-to-video: the non-Wan escape hatch. Every Wan model
  // tried on this host failed at inference while non-Wan ones ran, so having an
  // uncensored first-frame animator that is not Wan is the difference between
  // being stuck and being able to work. Sibling of the R2V entry above, so the
  // shape and duration vocabulary is already known-good. Untested here.
  { id: 'venice:minimax-h3-image-to-video', label: 'MiniMax H3 i2v (Venice, uncensored) — untested, non-Wan', provider: 'venice', price: 0.50, priceNote: '5s at 768P, per live quote', refImages: 1, refMode: 'required', promptLimit: 7000, durations: ['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'], sizes: [
    { value: '1280x720', label: 'Landscape 768P (16:9)' },
    { value: '720x1280', label: 'Portrait 768P (9:16)' },
    { value: '2560x1440', label: 'Landscape 2K (16:9)' },
    { value: '1440x2560', label: 'Portrait 2K (9:16)' }
  ] },
  // Wan 3.0 is the current generation and a like-for-like replacement for the
  // broken 2.7: same vendor, same uncensored flag, wider duration and
  // resolution range. Untested here — listed on the strength of the models
  // endpoint, priced from a live quote, and not claimed to work.
  { id: 'venice:wan-3-0-image-to-video', label: 'Wan 3.0 i2v (Venice, uncensored) — untested, the current-gen Wan', provider: 'venice', price: 0.55, priceNote: '5s at 720p, per live quote', refImages: 1, refMode: 'required', promptLimit: 20000, durations: ['2', '5', '10', '15', '20', '25', '30'], sizes: [
    { value: '1280x720', label: 'Landscape 720p (16:9)' },
    { value: '720x1280', label: 'Portrait 720p (9:16)' },
    { value: '1920x1080', label: 'Landscape 1080p (16:9)' },
    { value: '1080x1920', label: 'Portrait 1080p (9:16)' },
    { value: '854x480', label: 'Landscape 480p (16:9)' },
    { value: '1080x1080', label: 'Square 1080p (1:1)' }
  ] }
];

export const IMAGE_ASPECT_RATIOS = [
  { value: '16:9', label: 'Landscape (16:9)' },
  { value: '9:16', label: 'Portrait (9:16)' },
  { value: '1:1', label: 'Square (1:1)' },
  { value: '4:3', label: 'Standard (4:3)' },
  { value: '3:2', label: 'Photo (3:2)' },
  { value: '21:9', label: 'Widescreen (21:9)' }
];

export const VIDEO_RESOLUTIONS = [
  { value: '1280x720', label: 'Landscape (16:9 - 1280x720)' },
  { value: '720x1280', label: 'Portrait (9:16 - 720x1280)' }
];

export const LLM_PROVIDERS = [
  { id: 'gemini', label: 'Google Gemini' },
  { id: 'chatgpt', label: 'OpenAI ChatGPT' },
  { id: 'claude', label: 'Anthropic Claude' }
];

// --- CUSTOM MODEL PATHS ----------------------------------------------------
//
// Which service a model id belongs to used to be guessed from its prefix, and
// that guess is no longer decidable: the same vendor namespaces exist on both
// hosts. `bytedance/seedance-2.0/image-to-video` is a real Fal id and
// `bytedance/seedance/v1/pro/image-to-video` is a real Higgsfield one.
//
// So a custom path may carry its host explicitly, as `fal:<path>` or
// `higgsfield:<path>`. Nothing in the catalog is written that way and an id
// without a prefix still falls back to the prefix heuristic, so every saved
// project, prompt group and shot list keeps working untouched.

export const MODEL_FAMILIES = [
  { id: 'fal-ai', label: 'Fal.ai' },
  { id: 'higgsfield', label: 'Higgsfield' },
  { id: 'atlas', label: 'Atlas Cloud' },
  { id: 'venice', label: 'Venice.ai' }
];

const FAMILY_ALIASES = {
  fal: 'fal-ai',
  'fal-ai': 'fal-ai',
  falai: 'fal-ai',
  higgsfield: 'higgsfield',
  'higgsfield-ai': 'higgsfield',
  hf: 'higgsfield',
  atlas: 'atlas',
  atlascloud: 'atlas',
  'atlas-cloud': 'atlas',
  venice: 'venice',
  'venice-ai': 'venice',
  veniceai: 'venice'
};

/** A family name normalised to a catalog family id, or null. */
export function normalizeFamily(family) {
  return FAMILY_ALIASES[String(family || '').trim().toLowerCase()] || null;
}

/**
 * Split a model id into its declared host and the path the provider expects.
 *
 * The colon must come before any slash, so a path that merely contains one is
 * left alone rather than being read as a host.
 */
export function parseModelId(id) {
  const raw = String(id || '').trim();
  const colon = raw.indexOf(':');
  const slash = raw.indexOf('/');
  if (colon > 0 && (slash === -1 || colon < slash)) {
    const family = normalizeFamily(raw.slice(0, colon));
    if (family) return { family, path: raw.slice(colon + 1).trim() };
  }
  return { family: null, path: raw };
}

/** Build an id from a host and a path. A null host yields the bare path. */
export function formatModelId(family, path) {
  const clean = String(path || '').trim();
  const normalized = normalizeFamily(family);
  return normalized && clean ? `${normalized}:${clean}` : clean;
}

/** Just the path a provider should be called with. */
export function modelPath(id) {
  return parseModelId(id).path;
}

const byId = (list) => list.reduce((acc, m) => { acc[m.id] = m; return acc; }, {});
const IMAGE_BY_ID = byId(IMAGE_MODELS);
const VIDEO_BY_ID = byId(VIDEO_MODELS);

export function getImageModel(id) {
  return IMAGE_BY_ID[id] || null;
}

export function getVideoModel(id) {
  return VIDEO_BY_ID[id] || null;
}

export function isKnownImageModel(id) {
  return Boolean(IMAGE_BY_ID[id]);
}

export function isKnownVideoModel(id) {
  return Boolean(VIDEO_BY_ID[id]);
}

// --- CAPABILITIES ----------------------------------------------------------
//
// What a model will actually accept, as data rather than as hardcoded <option>
// lists. Before this the studio offered every model the same 5/10 seconds and
// the same six aspect ratios, which was wrong in both directions: Veo cannot
// make a 10 second clip (the request builder quietly coerced it to 8), and
// Seedance will happily make a 15 second one that you could not ask for.
//
// A model with nothing recorded falls back to the studio-wide defaults, so an
// unknown or custom path behaves exactly as it always did.

export const DEFAULT_VIDEO_DURATIONS = ['5', '10'];

// Per-project overrides for *custom* model paths, keyed by the id as typed.
// The catalog cannot know how many references a hand-entered Higgsfield path
// accepts, and defaulting to 1 silently starves multi-reference models — so
// the project can say. App.jsx keeps this in sync with project settings.
let customModelOverrides = {};

export function setCustomModelOverrides(map) {
  customModelOverrides = map && typeof map === 'object' ? map : {};
}

/**
 * Everything the UI needs to know about a model, with defaults filled in.
 * `known` is false for a custom path, which is the cue to keep the fallbacks
 * rather than pretend to have checked.
 */
export function modelCapabilities(type, id) {
  const model = type === 'image' ? getImageModel(id) : getVideoModel(id);
  const override = model ? null : customModelOverrides[id];
  const maxRefImages = model
    ? model.refImages
    : (Number.isFinite(override?.refImages) ? override.refImages : 1); // unknown model: assume one input
  // Audio references are rare enough that silence is the right default: a
  // model only takes them if the catalog says so, or the project declares it
  // for a hand-entered path.
  const maxRefAudio = model
    ? (model.refAudio || 0)
    : (Number.isFinite(override?.refAudio) ? override.refAudio : 0);
  // Video references follow the same rule as audio: none unless documented.
  const maxRefVideo = model
    ? (model.refVideo || 0)
    : (Number.isFinite(override?.refVideo) ? override.refVideo : 0);
  return {
    id,
    label: model?.label || id,
    known: Boolean(model),
    maxRefImages,
    maxRefAudio,
    maxRefVideo,
    refTagStyle: model?.refTagStyle || null,
    promptLimit: model?.promptLimit ?? null,
    refMode: model?.refMode ?? (maxRefImages > 0 ? 'optional' : 'none'),
    // 'none' for a custom path too: a closing frame sent to an endpoint that has
    // no field for it is dropped without a word and billed in full.
    lastFrame: (type === 'video' && model?.lastFrame) || 'none',
    refVideoMode: model?.refVideoMode ?? (maxRefVideo > 0 ? 'optional' : 'none'),
    refKinds: model?.refKinds ?? null,
    durations: type === 'video' ? (model?.durations || DEFAULT_VIDEO_DURATIONS) : null,
    sizes: model?.sizes || (type === 'image' ? IMAGE_ASPECT_RATIOS : VIDEO_RESOLUTIONS)
  };
}

/** How many reference images this model will actually accept. */
export function refImageCapacity(type, id) {
  return modelCapabilities(type, id).maxRefImages;
}

/** How many reference audio clips this model will accept — 0 for most. */
export function refAudioCapacity(type, id) {
  return modelCapabilities(type, id).maxRefAudio;
}

/** How many reference video clips this model will accept — 0 for most. */
export function refVideoCapacity(type, id) {
  return modelCapabilities(type, id).maxRefVideo;
}

/** Every video model that takes a closing frame, in catalog order. */
export function lastFrameModels() {
  return VIDEO_MODELS.filter(model => model.lastFrame);
}

// --- REFERENCE TAGGING -----------------------------------------------------
//
// Most models read their reference images as an unlabelled pile and infer what
// each one is for. Seedance 2.0 does not: it numbers the images you send by
// position and the prompt has to name them — "@image1 as the main character" —
// or the extra references are largely ignored. So a shot written as
// "<Rex> crashes through <Lobby>" cannot be sent as prose to those models; the
// tags have to become the pointers the model actually indexes on.
//
// The token is purely positional, which makes the send order in
// composeGenerationPrompt load-bearing: renumber the images and every pointer
// in the prompt silently addresses the wrong picture.
//
// Not every positional model spells the pointer the same way, which is why
// this is a table rather than one function. Seedance invented an @-token;
// Gemini has no such syntax at all and is addressed in plain English by
// ordinal ("use the pose from image 2"), which only resolves because the
// Google adapter numbers the parts it sends. Writing "@image2" to Gemini gets
// a literal at-sign read as prose and a reference nothing points at.

// `keepsDescription` is the difference between a pointer that *replaces* what
// the tag said and one that *annotates* it, and it is not a style choice.
//
// Seedance indexes on the token. "@image1 crashes through @image2" is the whole
// instruction, and repeating the description alongside it competes with the
// image rather than reinforcing it.
//
// Gemini has no token to index on. It reads the prompt as English, so throwing
// away "Ralph (grizzled mechanic)" to say "image 1" loses everything the model
// could have used and gains nothing — the number only means something because
// the adapter labelled the parts. Both together is what it wants:
// "Ralph (grizzled mechanic) (image 1)".
// One asset can occupy several slots — four ticked images of a character are
// four references, all of them hers — so a format lists indices rather than
// formatting one. A tag that named only the first slot left the other three
// unaddressed, which on these models means largely unused: they were paid for,
// sent, and then ignored because nothing in the prompt referred to them.
const REF_TAG_FORMATS = {
  // @image1 … @image9. Both cases appear in ByteDance's own material; lower
  // case is what the English-language docs standardise on. Several are simply
  // juxtaposed — there is no list syntax, and a comma would be read as prose.
  seedance: {
    sample: '@imageN',
    list: (indices) => indices.map(index => `@image${index + 1}`).join(' ')
  },
  // Venice's flat reference-to-video models (MiniMax H3 R2V here). Same idea as
  // Seedance and a different spelling: Venice's docs capitalise the token as
  // @Image1, and the tag is positional in upload order. Omitting the tags
  // entirely is legal there — the backend then prepends a reference to every
  // image — but that gives up saying *which* image is which, which is the
  // whole point of having several.
  venice: {
    sample: '@ImageN',
    list: (indices) => indices.map(index => `@Image${index + 1}`).join(' ')
  },
  // Gemini image models (Nano Banana, Nano Banana Pro). This one is measured
  // rather than reasoned, and the measurement went against the documentation.
  //
  // ai.google.dev addresses inputs by ordinal — "the blue floral dress from the
  // first image" — so that phrasing was tried first and it made character
  // identity markedly worse. The docs' example is *composing one subject out of
  // several different ones*, which is the opposite of holding one likeness
  // across several views of it. Bare juxtaposed tokens hold the character; an
  // English list of ordinals does not. No @: that is Seedance's marker and
  // Gemini reads it as literal punctuation.
  //
  // `withDescription` is what keeps the prose. The description says who this
  // is, the tokens say which pictures show her, and dropping either one costs
  // the model something it was using.
  gemini: {
    sample: 'imageN',
    list: (indices) => indices.map(index => `image${index + 1}`).join(' '),
    withDescription: (description, token) => `${description} ${token}`
  }
};

/** Whether this model wants its references pointed at from inside the prompt. */
export function usesRefTags(type, id) {
  return Boolean(REF_TAG_FORMATS[modelCapabilities(type, id).refTagStyle]);
}

/**
 * The token that addresses the image in slot `index` (0-based), or '' when the
 * model has no such convention.
 */
export function refTagToken(type, id, index) {
  return refTagTokens(type, id, [index]);
}

/**
 * The token that addresses *every* slot in `indices` at once — "images 1, 2
 * and 4". Empty when the model has no such convention.
 *
 * How several are joined is the model's business, not the caller's: Seedance
 * juxtaposes bare tokens, Gemini needs something that reads as a sentence.
 */
export function refTagTokens(type, id, indices) {
  const format = REF_TAG_FORMATS[modelCapabilities(type, id).refTagStyle];
  const slots = (indices || []).filter(index => Number.isInteger(index));
  return format && slots.length ? format.list(slots) : '';
}

/**
 * What this model's pointers look like, for the UI to show ('@imageN'), or ''
 * when the model has no such convention. Never build a real pointer from it.
 */
export function refTagSample(type, id) {
  const format = REF_TAG_FORMATS[modelCapabilities(type, id).refTagStyle];
  return format ? format.sample : '';
}

/**
 * The finished replacement for one tag: the pointer, joined to the description
 * the way this model wants it.
 *
 * A model with no `withDescription` indexes on the token alone and the prose
 * only competes with it — that is Seedance. One that has it wants both.
 */
export function refTagReplacement(type, id, indices, description) {
  const format = REF_TAG_FORMATS[modelCapabilities(type, id).refTagStyle];
  const token = refTagTokens(type, id, indices);
  if (!token) return description;
  return format.withDescription ? format.withDescription(description, token) : token;
}

/**
 * Keep a saved value selectable even when the model does not list it.
 *
 * A shot saved at 10 seconds that is later pointed at Veo would otherwise show
 * a blank dropdown and silently submit whatever happened to be first. Marking
 * it rather than dropping it keeps the project honest about what it holds.
 */
function withSelected(options, selected) {
  const value = selected === null || selected === undefined ? '' : String(selected);
  if (!value || options.some(option => option.value === value)) return options;
  return [...options, { value, label: `${value} — as saved, not offered by this model` }];
}

/** The length options for a video model, as {value,label}. */
export function durationOptions(id, selected) {
  const { durations } = modelCapabilities('video', id);
  const options = (durations || DEFAULT_VIDEO_DURATIONS)
    .map(value => ({ value: String(value), label: `${value} seconds` }));
  return withSelected(options, selected);
}

/**
 * The length this model should actually be asked for, given the length the
 * shot wants.
 *
 * A shot's length is the director's number — seven seconds because that is
 * how long the beat takes — and no model offers every integer. The rule is
 * "the closest the model offers, rounding up": 7 becomes 8 on Seedance and
 * Veo, 10 on Kling and Wan. Up rather than nearest because a clip that runs a
 * second long can be trimmed on the timeline and a clip that runs short cannot
 * be stretched. Past the model's longest option the longest is all there is.
 *
 * A model the catalog does not know has no list to snap to, so the request
 * carries the shot's own number and the provider says whether it takes it —
 * the same thing a custom path has always done.
 *
 * Returns a string, because that is how durations are stored everywhere else.
 */
export function snapDuration(id, requested) {
  const wanted = Number(requested);
  const caps = modelCapabilities('video', id);
  if (!Number.isFinite(wanted) || wanted <= 0) {
    return caps.known ? snapDuration(id, 5) : '5';
  }
  if (!caps.known) return String(requested);
  const offered = (caps.durations || DEFAULT_VIDEO_DURATIONS)
    .map(Number)
    .filter(value => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  if (offered.length === 0) return String(requested);
  const roundedUp = offered.find(value => value >= wanted);
  return String(roundedUp ?? offered[offered.length - 1]);
}

/** The aspect (image) or resolution (video) options for a model. */
export function sizeOptions(type, id, selected) {
  return withSelected(modelCapabilities(type, id).sizes, selected);
}

/** Human readable price for a model, e.g. "$0.003 / img". */
export function priceLabel(model, unit) {
  if (!model) return '';
  if (typeof model.price === 'number') {
    const base = `$${model.price} / ${unit}`;
    return model.priceNote ? `${base} (${model.priceNote})` : base;
  }
  return model.priceNote || '';
}

/** Options for a <select>, grouped by provider. */
export function groupedModelOptions(list) {
  const groups = [];
  const seen = new Map();
  list.forEach(model => {
    if (!seen.has(model.provider)) {
      const group = { provider: model.provider, models: [] };
      seen.set(model.provider, group);
      groups.push(group);
    }
    seen.get(model.provider).models.push(model);
  });
  return groups;
}

export const PROVIDER_LABELS = {
  'fal-ai': 'Fal.ai',
  google: 'Google',
  openai: 'OpenAI',
  higgsfield: 'Higgsfield',
  runway: 'RunwayML',
  kling: 'Kling AI',
  atlas: 'Atlas Cloud',
  venice: 'Venice.ai'
};
