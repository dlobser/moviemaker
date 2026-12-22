import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FolderOpen, Image as ImageIcon, Plus, RefreshCw, Sparkles, X } from 'lucide-react';
import SaveGuardBanner from './SaveGuardBanner.jsx';
import { emptyBaseline, adoptBaseline, saveHeaders } from './saveGuard.js';
import {
  getImageModel, getVideoModel, LLM_PROVIDERS, modelCapabilities, parseModelId, refImageCapacity,
  setCustomModelOverrides, snapDuration
} from './catalog.js';
import {
  ASSET_TYPES,
  assetInputImages,
  assetPrimaryImage,
  assetPromptText,
  buildAutoPromptContext,
  composeGenerationPrompt,
  defaultAssetPrompt,
  droppedTags,
  extractTags,
  findAssetByTag,
  normalizeTag,
  renderPromptTags,
  scanPromptTags,
  tagPreservationRule
} from './promptTags.js';
import { insertIntoPrompt, remapDecorations } from './promptDecorations.js';
import { buildLlmImportPrompt, extractJsonDocument, normalizeImportedShotList } from './shotListImport.js';
import { apiFetch, resolveAssetUrl, detectMode, isStatic } from './client.js';
import { GEMINI_TEXT_DEFAULT, resolveGeminiTextModel } from './shared/providers/google.js';
import { dreamAttachesTags } from './dream.js';
import {
  createAudioTrack, createEmptyEdit, deriveAudioClipsForShots, deriveVideoClips, normalizeEdit
} from './edit/model.js';
import { migrateProjectV2 } from './schema/migrateV2.js';
import { SCHEMA_VERSION, describeProblems, validateProject } from './schema/validate.js';
import { normalizePath } from './schema/paths.js';
import * as commands from './project/commands.js';
import { preflight, videoPrimaryPaths } from './project/generationPlan.js';
import * as jobRecovery from './project/jobRecovery.js';
import {
  assetSaveImpact, defaultLookImpact, deleteLookImpact, lookUsage, nextLookName, normalizeAssetDraft, shotLookImpact
} from './project/assetImpact.js';
import { mergeProject } from './project/merge.js';
import { mergeEdits } from './project/threeWay.js';
import { findShot as findDocShot, lookFor, mediaByPath, mediaPath } from './project/selectors.js';
import {
  assetLibraryView, assetView, assignmentsView, galleryView, jobsView, referencesView, scenesView
} from './project/views.js';
import SchemaUpgradeBanner from './SchemaUpgradeBanner.jsx';
import { makeContext, normalize } from './edit/timing.js';
import { reconcile } from './edit/reconcile.js';
import { createPipelineRun, estimateRun } from './pipeline.js';
import { autoAssignReferences } from './refAutoAssign.js';
import PipelinePanel from './PipelinePanel.jsx';
import EditView from './edit/EditView.jsx';
import { AssetImage, useAssetUrl } from './AssetMedia.jsx';
import * as projectFs from './static/fileSystem.js';
import {
  compactPromptSettings,
  fillTemplate,
  migratePromptSettings,
  promptNumber,
  promptText
} from './prompts.js';
import { enabledReferencePaths, KIND_BY_ASSET_TYPE, resolveShotReferences } from './references.js';
import ReferencePanel from './ReferencePanel.jsx';
import SettingsPanel from './SettingsPanel.jsx';
import { resolveModelSettings } from './modelSettings.js';
import { generateShotListFromIdea } from './scriptGen.js';
import { buildDirtyMap, dirtyImageCandidates, dirtyVideoCandidates, groupForSelection } from './dirty.js';
import DreamDialog from './DreamDialog.jsx';
import {
  DEFAULT_DREAM_SYSTEM_PROMPT,
  buildDreamUserMessage,
  compactDreamSettings,
  createDreamSettings,
  dreamShotName,
  parseDreamReply
} from './dream.js';
import { captureLastFrame } from './dreamFrame.js';
import {
  createHistory, describeChange, redoLabel as historyRedoLabel, undoLabel as historyUndoLabel,
  pushHistory, redoHistory, undoHistory
} from './history.js';
import './reference.css';
import './menu.css';
import './settings.css';
import AppHeader from './workspaces/AppHeader.jsx';
import ShotsWorkspace from './workspaces/ShotsWorkspace.jsx';
import GenerationDialog from './workspaces/GenerationDialog.jsx';
import StoryboardOverlay from './workspaces/StoryboardOverlay.jsx';
import ProjectsOverlay from './workspaces/ProjectsOverlay.jsx';
import AssetsWorkspace from './workspaces/AssetsWorkspace.jsx';
import ShotDialogs from './workspaces/ShotDialogs.jsx';
import ImportDialogs from './workspaces/ImportDialogs.jsx';
import GalleryWorkspace from './workspaces/GalleryWorkspace.jsx';
import SnippetsOverlay from './workspaces/SnippetsOverlay.jsx';
import HelpOverlay from './workspaces/HelpOverlay.jsx';
import JobsOverlay from './workspaces/JobsOverlay.jsx';
import ZoomOverlay from './workspaces/ZoomOverlay.jsx';
import { ModelOptions } from './workspaces/parts.jsx';
import { MEDIA_REF_KINDS } from './workspaces/labels.js';
import { groupSignature } from './schema/groupKey.js';
import { MAX_TAKES_AT_ONCE, readTakeCount, writeTakeCount } from './workspaces/takes.js';

// How the interface's job types map onto the job record's `kind`.
const JOB_KIND_BY_TYPE = {
  image: 'image', video: 'video', lipsync: 'lipsync', prompt: 'llm',
  compile: 'concat', watermark: 'render', render: 'render', export: 'export'
};

/** A project with nothing in it yet, in the shape every loaded project has. */
const emptyDocument = () => ({
  schemaVersion: SCHEMA_VERSION,
  migratedFrom: null,
  scenes: [],
  assetLibrary: [],
  media: {},
  takes: {},
  bindings: [],
  jobs: {},
  runs: [],
  edit: createEmptyEdit(),
  concatenatedVideo: null
});

/** The one scene a project with no scenes is given, so there is something to type into. */
const starterScene = () => commands.createScene({
  name: 'Scene 1',
  number: 1,
  shots: [commands.createShot({
    name: 'Shot 1',
    setup: 'Wide establishing shot of a futuristic cyberpunk city skyline, neon lights reflecting in the rain.',
    description: 'A glowing hover-car slowly flies between towering skyscrapers. Rain streaks the camera lens.',
    dialogue: 'A voiceover says: "Welcome to New Eden, where dreams are manufactured."',
    notes: 'Needs to feel atmospheric and slow.'
  })]
});

/**
 * Whether a v1 file holds work worth asking about before it is rewritten in
 * the new format. The untouched starter project and an empty file are not:
 * converting those costs nobody anything.
 */
const holdsRealWork = (v1) => {
  const shotList = Array.isArray(v1?.scenes) && v1.scenes.length > 0
    ? v1.scenes.flatMap(scene => scene?.shots || [])
    : (Array.isArray(v1?.shots) ? v1.shots : []);
  if ((v1?.assetLibrary || []).length > 0 || (v1?.edit?.video || []).length > 0) return true;
  if ((v1?.imageGallery || []).length > 0 || (v1?.videoGallery || []).length > 0 || (v1?.referenceImages || []).length > 0) return true;
  if (shotList.length > 1) return true;
  return shotList.some(shot => (
    shot?.selectedImage || shot?.selectedVideo
    || (shot?.imagePrompts || []).length > 0 || (shot?.videoPrompts || []).length > 0
  ));
};

export default function App() {
  // --- CORE STATE ---
  //
  // The project document, in schema v2 (SCHEMA_V2.md): scenes and shots,
  // assets with looks, one media record per file, one take per result,
  // reference bindings, jobs, runs and the edit. It is one object so that a
  // command touching takes, media and a shot's selection lands as one change
  // rather than three renders that briefly disagree.
  //
  // `docRef` is the synchronous truth. `commit` computes the next document
  // from it, so two commands issued in the same tick compose, and a
  // generation that finishes minutes later still writes onto the latest
  // document rather than the one its closure captured.
  const [doc, setDocState] = useState(emptyDocument);
  const docRef = useRef(doc);
  const commit = (update) => {
    const next = typeof update === 'function' ? update(docRef.current) : update;
    if (!next || next === docRef.current) return docRef.current;
    docRef.current = next;
    setDocState(next);
    return next;
  };

  // What the rest of this component reads: views over the document
  // (project/views.js), in the path-based shapes the interface has always
  // drawn. They are derived on every render and cached by identity, so they
  // are cheap. They are for reading only. Every write goes through `commit`
  // and a command from project/commands.js, by id.
  const scenes = scenesView(doc);
  const shots = scenes.flatMap(s => s.shots || []);
  const [activeSceneId, setActiveSceneId] = useState(null);

  // The freshest views, for async runners that outlive a render (the
  // two-stage stale regeneration re-derives its video candidates from state
  // as it stood AFTER the image stage finished). Read through the ref, so
  // they are never a render behind.
  const scenesRef = { get current() { return scenesView(docRef.current); } };
  const assetLibraryRef = { get current() { return assetLibraryView(docRef.current); } };
  const pipelineFnsRef = useRef({});

  /** Plain edits to scenes and shots — text, order, model overrides — over the document's own records. */
  const updateScenes = (update) => commit(d => {
    const next = update(d.scenes);
    return next === d.scenes ? d : { ...d, scenes: next };
  });

  /** The media id a path has, filing the path first if the document has not seen it. */
  const mediaIdFor = (path, facts = {}) => {
    if (!normalizePath(path)) return null;
    commit(d => commands.addMedia(d, { path, ...facts }));
    return mediaByPath(docRef.current, path)?.id || null;
  };

  /** File a path as media (a gallery upload, a captured frame, a crop). Returns its media id. */
  const addToLibrary = (entry) => mediaIdFor(entry.path, entry);

  /** Open a job record and return its id. */
  const openJob = (job) => {
    const id = job.id || commands.newId(docRef.current, 'job');
    commit(d => commands.startJob(d, { ...job, id }));
    return id;
  };
  /** Move a job on: a status, an error, an output path, progress. */
  const patchJob = (jobId, patch) => commit(d => commands.updateJob(d, jobId, patch));

  /** The freshest copy of one shot, as a view, for code that runs long after a render. */
  const freshShot = (shotId) => scenesRef.current.flatMap(s => s.shots || []).find(s => s.id === shotId) || null;

  const [viewingPromptText, setViewingPromptText] = useState(null);
  const [frameCaptureChoice, setFrameCaptureChoice] = useState(null); // { imagePath, imageName, shotId }
  const [promptSnippets, setPromptSnippets] = useState([
    { id: 's1', name: 'Establish', text: 'wide establishing shot, scale detail' },
    { id: 's2', name: 'Close Up', text: 'cinematic macro close up shot, shallow depth of field' },
    { id: 's3', name: 'Cyberpunk', text: 'neon cyberpunk aesthetic, volumetric haze, atmospheric reflections' },
    { id: 's4', name: 'Tracking', text: 'slow smooth tracking shot, camera moving forward' },
    { id: 's5', name: '8K Film', text: 'photorealistic 8k octane render, cinematic lighting, 35mm film grain' }
  ]);
  // The galleries are every file of a kind the document knows, newest first.
  const imageGallery = galleryView(doc, 'image');
  const videoGallery = galleryView(doc, 'video');
  // The reference board. `referenceImages` are the board's entries (media that
  // carry a reference facet; an entry's id is its media id) and
  // `refAssignments` is the edge list saying which of them apply to the
  // project, a scene or a shot. Keeping assignment out of the shot is what
  // makes assigning a dozen images to three shots one operation instead of a
  // nested rewrite of every scene.
  const referenceImages = referencesView(doc);
  const refAssignments = assignmentsView(doc);
  const [referencePanelOpen, setReferencePanelOpen] = useState(false);
  const [apiKeys, setApiKeys] = useState({
    geminiKey: '',
    openaiKey: '',
    claudeKey: '',
    falKey: '',
    runwayKey: '',
    klingKey: '',
    klingSecret: '',
    higgsfieldKey: '',
    higgsfieldSecret: '',
    workingFolder: ''
  });

  // --- ASSET LIBRARY (characters / environments / props, referenced as <Tag>) ---
  // Each asset flattened with its default look, which is what a bare <Tag>
  // means. A generation for a shot composes with `assetLibraryView(doc, shotId)`
  // instead, so a shot bound to another look gets that look.
  const assetLibrary = assetLibraryView(doc);
  const [assetEditor, setAssetEditor] = useState(null); // null | { id?, lookId?, tag, type, name, description, images[], primaryImage, inputImages[] }
  const [assetBatchDialog, setAssetBatchDialog] = useState(null); // { onlyMissing, useLlm, rewriteExisting }
  const [refBoardPicker, setRefBoardPicker] = useState(null); // null | { selected: string[] } — pulling from the master board into an asset
  const assetUploadRef = useRef(null);

  // --- SETTINGS ---
  const [activeLlm, setActiveLlm] = useState('gemini');
  const [llmModel, setLlmModel] = useState(GEMINI_TEXT_DEFAULT);
  const [llmModelsList, setLlmModelsList] = useState([]);

  const [activeImageGenerator, setActiveImageGenerator] = useState('fal-ai');
  const [imageModel, setImageModel] = useState('fal-ai/flux/schnell');
  const [imageResolution, setImageResolution] = useState('16:9');

  const [activeVideoGenerator, setActiveVideoGenerator] = useState('fal-ai');
  const [videoResolution, setVideoResolution] = useState('1280x720');
  const [videoModel, setVideoModel] = useState('fal-ai/kling-video');
  const [videoDuration, setVideoDuration] = useState('5');

  // --- REFERENCE IMAGE ATTACHMENT DEFAULTS ---
  // Images want the tagged character/environment art for consistency. Video is
  // driven by the shot's own still, and most i2v models take a single input —
  // attaching a character portrait there silently replaces the frame you meant
  // to animate, so it is off unless explicitly asked for.
  const [attachTagsForImages, setAttachTagsForImages] = useState(true);
  // Atlas Cloud's open-weight image models expose their safety checker as a
  // request flag. Defaults to the provider's own default (on).
  const [atlasSafetyChecker, setAtlasSafetyChecker] = useState(true);
  const [attachTagsForVideos, setAttachTagsForVideos] = useState(false);
  const [genModalAttachTags, setGenModalAttachTags] = useState(true);

  // Per-project capability overrides for custom model paths, keyed by the id
  // as typed: { 'higgsfield:vendor/model': { refImages: 8 } }. The catalog
  // reads these through a registry so every capacity check sees them.
  const [customModelCaps, setCustomModelCaps] = useState({});
  useEffect(() => { setCustomModelOverrides(customModelCaps); }, [customModelCaps]);

  // Per-asset-type image model defaults, e.g. characters on an
  // identity-preserving model while environments use cheap t2i. Read by
  // resolveModelSettings between an asset's own override and the project default.
  const [assetTypeModels, setAssetTypeModels] = useState({});

  // Whether a <Tag> may spend a model's spare input slots on board references
  // linked to that asset (beyond the primary it always carried). Mirrors
  // attachTagsForImages: a project-level behaviour switch.
  const [autoAttachRefs, setAutoAttachRefs] = useState(true);

  // --- PROMPTS ---
  // Every editable prompt in one bag, keyed by the slot ids in prompts.js. A
  // slot the project has never touched simply isn't present, so a later change
  // to a shipped default still reaches it.
  const [promptSettings, setPromptSettings] = useState({});

  const imageSystemPrompt = promptText(promptSettings, 'imageSystemPrompt');
  const videoSystemPrompt = promptText(promptSettings, 'videoSystemPrompt');
  const prePrompt = promptText(promptSettings, 'prePrompt');
  const postPrompt = promptText(promptSettings, 'postPrompt');
  const videoPrePrompt = promptText(promptSettings, 'videoPrePrompt');
  const videoPostPrompt = promptText(promptSettings, 'videoPostPrompt');
  const assetPrePrompt = promptText(promptSettings, 'assetPrePrompt');
  const assetPostPrompt = promptText(promptSettings, 'assetPostPrompt');

  const setPromptSetting = (slotId, value) => setPromptSettings(prev => ({ ...prev, [slotId]: value }));
  const resetPromptSetting = (slotId) => setPromptSettings(prev => {
    const next = { ...prev };
    delete next[slotId];
    return next;
  });

  // --- THEME STATE ---
  const [theme, setTheme] = useState('dark'); // 'dark' | 'light'

  // --- BATCH MANAGER STATE ---
  // { id, shotId, shotName, type, prompt, status: 'queued'|'running'|'completed'|'failed'|'cancelled', createdAt, error }
  const batchJobs = jobsView(doc);
  const [batchRunner, setBatchRunner] = useState(null); // { total, done, type, label } while a batch sweep is live
  const cancelBatchRef = useRef(false);
  const [batchDialog, setBatchDialog] = useState(null); // { type: 'image'|'video', scope: 'scene'|'all' }
  const [batchOnlyMissing, setBatchOnlyMissing] = useState(true);
  const [batchOnlyDirty, setBatchOnlyDirty] = useState(false);
  // Shot-list display filter: show only shots whose image or video is stale.
  const [showOnlyStale, setShowOnlyStale] = useState(false);
  const [batchConcurrency, setBatchConcurrency] = useState(3);

  // --- UNDO / REDO ---
  // Snapshots of the whole project, taken from the same payload the autosave
  // writes. See history.js for why it is whole-project rather than per-action.
  const [history, setHistory] = useState(createHistory);
  const lastSnapshotRef = useRef(null);   // the state the last snapshot captured
  const skipHistoryRef = useRef(true);    // true while loading, so a load is not a step

  // --- DREAM MODE (self-contained; nothing else reads this) ---
  const [dreamOpen, setDreamOpen] = useState(false);
  const [dreamSettings, setDreamSettings] = useState(() => createDreamSettings());
  const [dreamRun, setDreamRun] = useState(null); // { active, total, clip, completed, phase, log[] }
  const dreamCancelRef = useRef(false);

  // --- PROJECTS (one folder per project) ---
  const [project, setProject] = useState({ path: null, name: 'Loading…', workingFolder: '', isLegacy: true, recent: [] });
  const [newProjectDraft, setNewProjectDraft] = useState(null); // { directory, name }
  const [runtimeMode, setRuntimeMode] = useState(null); // 'server' | 'static'
  const [needsFolderPermission, setNeedsFolderPermission] = useState(false);
  const [folderNoticeDismissed, setFolderNoticeDismissed] = useState(false);

  // --- SHOT LIST IMPORT ---
  const [importReport, setImportReport] = useState(null); // { added, warnings[] }
  const [llmPromptSource, setLlmPromptSource] = useState('');
  const shotListInputRef = useRef(null);
  // Pasting an LLM's reply straight in, as an alternative to saving it to a file
  // first. Same document, same normaliser — only the way it arrives differs.
  const [pasteImport, setPasteImport] = useState(null); // null | { text, mode }

  // Idea → Script: in-app script generation replacing the clipboard round-trip.
  const [scriptGenOpen, setScriptGenOpen] = useState(false);
  const [scriptGenIdea, setScriptGenIdea] = useState('');
  const [scriptGenBusy, setScriptGenBusy] = useState(false);
  const [scriptGenPreview, setScriptGenPreview] = useState(null); // result of generateShotListFromIdea

  // --- PIPELINE (one-button generate) ---
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [pipelineIdea, setPipelineIdea] = useState('');
  const [pipelineSkip, setPipelineSkip] = useState(() => new Set());
  // The last pipeline run's snapshot. It lives in the document's `runs`.
  const pipelineRunState = doc.runs.find(run => run?.kind === 'pipeline') || null;
  const setPipelineRunState = (snapshot) => {
    if (snapshot) commit(d => commands.recordRun(d, { ...snapshot, kind: 'pipeline' }));
  };
  const [pipelineEstimate, setPipelineEstimate] = useState(null);
  const pipelineRunRef = useRef(null); // live controller
  const pipelineIdeaRef = useRef('');
  useEffect(() => { pipelineIdeaRef.current = pipelineIdea; }, [pipelineIdea]);

  // --- UI STATES ---
  const [activeShotId, setActiveShotId] = useState(null);
  const [collapsedShots, setCollapsedShots] = useState({}); // { [shotId]: boolean } (true = collapsed)
  const [activeOverlay, setActiveOverlay] = useState(null); // 'images', 'videos', 'reference', 'snippets', 'settings', 'batch'
  const [loadingStates, setLoadingStates] = useState({});
  const [toast, setToast] = useState(null);
  const [projectImagesSelector, setProjectImagesSelector] = useState(null); // null | { target: 'ref' }
  // Picking a shot's active still or clip from anywhere in the project.
  const [mediaPicker, setMediaPicker] = useState(null); // null | { shotId, kind }
  const [projectImagesList, setProjectImagesList] = useState([]);

  // --- MODALS FOR GENERATION PER SHOT ---
  const [generationModal, setGenerationModal] = useState(null);
  // How many takes one Generate or Again makes: the panes, the shot list and
  // the generator window share it, and this browser remembers it.
  const [takeCount, setTakeCountState] = useState(readTakeCount);
  const setTakeCount = (n) => { setTakeCountState(n); writeTakeCount(n); };
  // { type: 'image'|'video', shotId: string, existingPromptId: string|null }

  const [genModalPrompt, setGenModalPrompt] = useState('');
  const [genModalInputImages, setGenModalInputImages] = useState([]);
  const [genModalLastFrame, setGenModalLastFrame] = useState(null);
  const [genModalDuration, setGenModalDuration] = useState('5');
  const [genModalModel, setGenModalModel] = useState('');
  const [genModalRes, setGenModalRes] = useState('');
  const [genModalExcludedImages, setGenModalExcludedImages] = useState([]);
  // The project's pre/post prompt, per generation. They are wrapped around
  // every prompt by default; turning one off here is how you get a shot out
  // from under the film's global grade without editing the project settings.
  const [genModalUsePre, setGenModalUsePre] = useState(true);
  const [genModalUsePost, setGenModalUsePost] = useState(true);
  // Ranges in genModalPrompt that were inserted rather than typed — snippets
  // and inlined pre/post text. Shown in their own colour so the prompt says
  // where it came from. Purely a composing aid: they live as long as the modal
  // does and are never saved, since the text alone is what gets generated.
  const [genModalDecorations, setGenModalDecorations] = useState([]);
  // Where to put the caret once the next prompt change has rendered.
  const [genModalCaret, setGenModalCaret] = useState(null);
  // A hand-edited effective prompt. null means "compose it from the fields
  // above"; a string means the user took the wheel and it is sent verbatim.
  const [genModalOverride, setGenModalOverride] = useState(null);
  const [genModalEffectiveOpen, setGenModalEffectiveOpen] = useState(false);
  // --- Auto Prompt controls ---
  const [genModalAutoInstructions, setGenModalAutoInstructions] = useState('');
  const [genModalAutoContext, setGenModalAutoContext] = useState(false);
  const [genModalAutoBare, setGenModalAutoBare] = useState(false);
  const [genModalAutoOpen, setGenModalAutoOpen] = useState(false);

  // --- DOUBLE CLICK PREVIEW WITH ZOOM & PAN ---
  const [zoomImage, setZoomImage] = useState(null); // { path: string, name: string }
  const zoomImageUrl = useAssetUrl(zoomImage?.path);
  const [zoomScale, setZoomScale] = useState(1);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });

  // --- CONCATENATED VIDEO PREVIEW ---
  const concatenatedVideo = mediaPath(doc, doc.concatenatedVideo);
  const setConcatenatedVideo = (path) => commit(d => {
    if (!normalizePath(path)) return d.concatenatedVideo ? { ...d, concatenatedVideo: null } : d;
    const filed = commands.ensureMedia(d, { path, kind: 'video', origin: { type: 'render' } });
    return { ...filed.state, concatenatedVideo: filed.mediaId };
  });
  const [checkpoints, setCheckpoints] = useState([]);
  const [checkpointName, setCheckpointName] = useState('');
  // null when the dialog is closed; otherwise { status, summary, preview, ... }
  const [cleanFiles, setCleanFiles] = useState(null);
  // The edit document. Owned here so it autosaves and travels with the project
  // file; every operation on it lives in ./edit/.
  const edit = doc.edit;
  const setEdit = (update) => commit(d => {
    const next = typeof update === 'function' ? update(d.edit) : update;
    return !next || next === d.edit ? d : { ...d, edit: next };
  });
  // 'create' | 'edit'. The editor replaces the whole window rather than sharing
  // it, so nothing about cutting has to fit around the generation UI. ?view=edit
  // also lets it be opened on its own in a second browser tab.
  const [view, setView] = useState(() => (
    new URLSearchParams(window.location.search).get('view') === 'edit' ? 'edit' : 'create'
  ));

  // --- DRAG TO REORDER TIMELINE SHOTS ---
  const [isDraggable, setIsDraggable] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState(null);

  // --- PROMPT GROUP SELECTIONS PER SHOT ---
  const [activeShotImagePromptGroup, setActiveShotImagePromptGroup] = useState({});
  const [activeShotVideoPromptGroup, setActiveShotVideoPromptGroup] = useState({});

  // --- INTERACTIVE IMAGE CROPPER ---
  const [isCropping, setIsCropping] = useState(false);
  const [cropAspectWidth, setCropAspectWidth] = useState(16);
  const [cropAspectHeight, setCropAspectHeight] = useState(9);
  const [cropX, setCropX] = useState(10);
  const [cropY, setCropY] = useState(10);
  const [cropWidthPercent, setCropWidthPercent] = useState(50);
  const [imgNaturalSize, setImgNaturalSize] = useState({ width: 1, height: 1 });
  const [isDraggingCrop, setIsDraggingCrop] = useState(false);
  const [cropDragStart, setCropDragStart] = useState({ x: 0, y: 0, initialX: 0, initialY: 0 });
  const cropImgRef = useRef(null);

  // --- WATERMARK ---
  // The mark travels with the project so a re-compile can be re-stamped with
  // the same image; `drift` wanders continuously, `jump` hops every few seconds.
  const [watermarkImage, setWatermarkImage] = useState(null);
  const [watermarkMotion, setWatermarkMotion] = useState('drift');
  const watermarkInputRef = useRef(null);

  // refs
  const audioInputRefs = useRef({});
  // Half-typed reference URLs, keyed `${kind}:${shotId}` — draft text, never
  // saved with the project.
  const [mediaRefDrafts, setMediaRefDrafts] = useState({});

  // Helper: Toast Alert
  const showToast = (message, type = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  };

  // On Load
  useEffect(() => {
    (async () => {
      const detected = await detectMode();
      setRuntimeMode(detected);

      if (detected === 'static') {
        // Re-adopt last session's folder. The handle survives in IndexedDB but
        // the browser may still want a click before granting access again.
        const restored = await projectFs.restoreActiveProject();
        if (restored?.needsPermission) {
          // Not a gate: the app opens as normal and a banner offers the click.
          // Reading the folder is what has to wait, so the state load does too.
          setNeedsFolderPermission(true);
          await fetchConfig();
          await fetchProject();
          return;
        }
      }

      await fetchConfig();
      await fetchProject();
      await fetchProjectState();
    })();

    // Load theme setting
    const savedTheme = localStorage.getItem('moviemaker-theme') || 'dark';
    setTheme(savedTheme);
    if (savedTheme === 'light') {
      document.body.classList.add('light-theme');
    } else {
      document.body.classList.remove('light-theme');
    }
  }, []);

  const fetchLlmModels = async (provider) => {
    try {
      const res = await apiFetch(`/api/llm/models?provider=${provider}`);
      if (res.ok) {
        const list = await res.json();
        setLlmModelsList(list);
        if (list.length > 0) {
          // If saved selection isn't in the newly fetched list, select first available
          const found = list.some(m => m.id === llmModel);
          if (!found) {
            setLlmModel(list[0].id);
          }
        }
      }
    } catch (e) {
      console.error('Error fetching models:', e);
    }
  };

  useEffect(() => {
    if (activeLlm) {
      fetchLlmModels(activeLlm);
    }
  }, [activeLlm, apiKeys]);

  const fetchConfig = async () => {
    try {
      const res = await apiFetch(`/api/config`);
      if (res.ok) {
        const config = await res.json();
        setApiKeys(config);
      }
    } catch (err) {
      console.error(err);
      showToast('Backend server not connected.', 'error');
    }
  };

  /**
   * Read the project, and remember which version of it we read.
   *
   * The early return on failure is the important line. Falling through to a
   * default project here is what used to arm the disaster: the app would boot
   * the built-in placeholder and then autosave it over the real file the moment
   * the drive came back.
   */
  const fetchProjectState = async ({ quiet = false } = {}) => {
    try {
      const res = await apiFetch(`/api/state`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setSaveBlock({
          reason: data.reason || 'unreadable',
          message: data.error || `Could not read the project (${res.status}).`,
          detail: data
        });
        return false;
      }
      const state = await res.json();
      baselineRef.current = adoptBaseline(baselineRef.current, res, null);
      setSaveBlock(null);
      syncedRef.current = state;
      adoptLoadedFile(state);
      if (!quiet) lastRevisionSeenRef.current = baselineRef.current.revision;
      return true;
    } catch (err) {
      console.error(err);
      return false;
    }
  };

  /**
   * Give every prompt snippet an id on the way in.
   *
   * Snippets are applied straight from the saved blob, so one written before
   * they carried ids — or edited by hand — arrives without one. React reports
   * that as a missing key, but the real damage is in the delete handler:
   * `filter(s => s.id !== snip.id)` with undefined on both sides matches every
   * other id-less snippet, so removing one silently removed them all.
   */
  const withSnippetIds = (snippets) => (
    Array.isArray(snippets)
      ? snippets.map((snip, index) => (snip?.id ? snip : { ...snip, id: `snip_load_${index}` }))
      : null
  );

  /**
   * Push a saved state blob into every piece of studio state.
   *
   * Every door into the app comes through here: opening a project, restoring
   * a checkpoint, importing a backup, and undo. So this is where a document
   * written by an older version is migrated (schema/migrateV2.js): in
   * memory, never touching the file it came from. A v2 document passes
   * through the migration untouched.
   *
   * Returns the migration report when the incoming document was v1, else
   * null, so a caller that just read a project file knows the file on disk is
   * still in the old format.
   *
   * `resetHistory` is on for every real load — opening a project, restoring a
   * checkpoint, importing — because undoing across a project switch would
   * paste one film into another. Undo and redo replay through here too, and
   * pass false so they keep the stack they are walking.
   */
  const applyLoadedState = (incoming, { resetHistory = true, recoverJobs = false } = {}) => {
    const { state, report } = migrateProjectV2(incoming || {});
    const record = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

    let next = {
      schemaVersion: SCHEMA_VERSION,
      migratedFrom: state.migratedFrom ?? null,
      scenes: Array.isArray(state.scenes) ? state.scenes : [],
      assetLibrary: Array.isArray(state.assetLibrary) ? state.assetLibrary : [],
      media: record(state.media),
      takes: record(state.takes),
      bindings: Array.isArray(state.bindings) ? state.bindings : [],
      jobs: record(state.jobs),
      runs: Array.isArray(state.runs) ? state.runs : [],
      // Projects saved before the editor existed simply have no `edit` key.
      edit: normalizeEdit(state.edit),
      concatenatedVideo: state.concatenatedVideo || null
    };
    if (next.scenes.length === 0) next = { ...next, scenes: [starterScene()] };
    next = commands.pruneBindings(next);
    // The job log survives reload; anything mid-flight when the page died is
    // marked so rather than spinning forever. The exception is a project file
    // just read with a server behind the page: the server may still be running
    // a generation, or have finished it, so those stay open for the ledger
    // read that follows the load (see reconcileLedger).
    next = jobRecovery.holdForLedger(next, { server: recoverJobs && !isStatic() });

    if (report) {
      console.info('[schema] migrated a v1 project in memory:', report);
      if (report.problems.length > 0) {
        console.error('[schema] the migrated document has problems:', describeProblems(report.problems), report.problems);
      }
    }

    const loadedScenes = next.scenes;
    commit(() => next);

    setPromptSnippets(withSnippetIds(state.promptSnippets) || promptSnippets);
    setWatermarkImage(state.watermarkImage || null);
    setWatermarkMotion(state.watermarkMotion === 'jump' ? 'jump' : 'drift');
    setActiveLlm(state.activeLlm || 'gemini');
    // A retired Gemini id in a saved project is rewritten to its replacement
    // here, so the picker and every LLM call agree on a model that answers.
    setLlmModel(resolveGeminiTextModel(state.llmModel || GEMINI_TEXT_DEFAULT));
    setActiveImageGenerator(state.activeImageGenerator || 'fal-ai');
    setImageModel(state.imageModel || 'fal-ai/flux/schnell');
    setImageResolution(state.imageResolution || '16:9');
    setActiveVideoGenerator(state.activeVideoGenerator || 'fal-ai');
    setVideoResolution(state.videoResolution || '1280x720');
    setVideoModel(state.videoModel || 'fal-ai/kling-video');
    setVideoDuration(state.videoDuration || '5');
    setBatchConcurrency(state.batchConcurrency || 3);
    setAttachTagsForImages(state.attachTagsForImages !== false);
    setAttachTagsForVideos(state.attachTagsForVideos === true);
    setAtlasSafetyChecker(state.atlasSafetyChecker !== false);
    setCustomModelCaps(state.customModelCaps && typeof state.customModelCaps === 'object' ? state.customModelCaps : {});
    setAssetTypeModels(state.assetTypeModels && typeof state.assetTypeModels === 'object' ? state.assetTypeModels : {});
    setAutoAttachRefs(state.autoAttachRefs !== false);
    // Only the fields a dream saved are stored, so unset ones follow the
    // project's current models rather than a pinned stale one.
    setDreamSettings(createDreamSettings(state.dreamSettings || {}));
    // Folds the flat pre/post and system-prompt fields older projects saved at
    // the top level into the prompt bag.
    setPromptSettings(migratePromptSettings(state));

    // Find or set activeSceneId
    const firstSceneId = loadedScenes[0]?.id;
    setActiveSceneId(state.activeSceneId || firstSceneId);

    // Find and set activeShotId
    let foundShotId = null;
    if (state.activeShotId) {
      const allShots = loadedScenes.flatMap(s => s.shots || []);
      if (allShots.some(sh => sh.id === state.activeShotId)) {
        foundShotId = state.activeShotId;
      }
    }
    if (!foundShotId) {
      foundShotId = loadedScenes[0]?.shots[0]?.id || null;
    }
    setActiveShotId(foundShotId);

    // A load is not an undoable step: the next snapshot becomes the new floor.
    if (resetHistory) setHistory(createHistory());
    skipHistoryRef.current = true;
    return report;
  };

  /**
   * Load what was just read from a project file, and remember which format
   * that file is in.
   *
   * A file written by an older version is converted in memory only. The file
   * itself is left exactly as it is until the conversion is agreed to,
   * because an older build cannot read the new format and would write over
   * it. A file with nothing in it worth asking about is simply saved in the
   * new format.
   */
  const adoptLoadedFile = (state) => {
    const report = applyLoadedState(state || {}, { recoverJobs: true });
    const next = report ? { report, accepted: !holdsRealWork(state), written: false } : null;
    schemaUpgradeRef.current = next;
    setSchemaUpgrade(next);
    beginLedgerRecovery();
    return report;
  };

  /** Start from nothing: a new project, with no file behind it in any older format. */
  const openBlankProject = () => {
    applyLoadedState(emptyDocument());
    schemaUpgradeRef.current = null;
    setSchemaUpgrade(null);
    beginLedgerRecovery();
  };

  // --- generations the server finished, or is still running, without this page ---
  //
  // The server keeps a ledger of the generations it runs (jobLedger.js). A
  // request sends its job id and what the result is for; a page that loads a
  // project reads the ledger and records what finished while no page was
  // there. The decisions are in project/jobRecovery.js; this is the fetching,
  // the polling and the telling.
  const liveJobsRef = useRef(new Set());      // requests this page is waiting on right now
  const ownedJobsRef = useRef(new Set());     // open jobs this page answers for since the load
  const ledgerForgetRef = useRef(new Set());  // settled here; the ledger may drop them once saved
  const ledgerTimerRef = useRef(null);

  /**
   * What a generation request carries for the ledger: the job's id, and enough
   * about what the result is for to record it without this page. The hosted
   * build has no server, and so no ledger.
   */
  const ledgerFields = (jobId, { take = null, asset = null } = {}) => {
    if (isStatic() || !jobId) return {};
    const job = docRef.current.jobs?.[jobId] || {};
    return {
      jobId,
      jobContext: jobRecovery.ledgerContext({ label: job.label, target: job.target, request: job.request, take, asset })
    };
  };
  const beginLiveJob = (jobId) => { liveJobsRef.current.add(jobId); };
  /** The request came back, one way or the other, and the document has the outcome. */
  const endLiveJob = (jobId) => {
    liveJobsRef.current.delete(jobId);
    if (!isStatic()) ledgerForgetRef.current.add(jobId);
  };

  /**
   * After a save: the ledger may drop the lines whose outcome that save wrote
   * down. `saved` is the document that was written; a job still open in it is
   * not settled on disk yet and stays on the books.
   */
  const flushLedgerForget = (saved) => {
    if (isStatic() || ledgerForgetRef.current.size === 0) return;
    const ids = [...ledgerForgetRef.current].filter(id => {
      const job = saved?.jobs?.[id];
      return !job || !['queued', 'running', 'waiting-provider'].includes(job.status);
    });
    if (ids.length === 0) return;
    ids.forEach(id => ledgerForgetRef.current.delete(id));
    apiFetch('/api/jobs/ledger/forget', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids })
    }).catch(() => { /* the ledger prunes itself; a line kept too long is recognised as known */ });
  };

  const reconcileLedger = async ({ firstPass = false, attempt = 0 } = {}) => {
    if (isStatic()) return;
    clearTimeout(ledgerTimerRef.current);
    const target = baselineRef.current.target;
    let entries;
    try {
      const res = await apiFetch('/api/jobs/ledger');
      if (res.status === 404) {
        // A server from before the ledger: what was open is lost, as it always was.
        commit(d => jobRecovery.failLost(d, [...ownedJobsRef.current]));
        ownedJobsRef.current = new Set();
        return;
      }
      if (!res.ok) throw new Error(`the ledger could not be read (${res.status})`);
      entries = (await res.json()).entries || [];
    } catch (error) {
      if (baselineRef.current.target !== target) return;
      if (attempt < 5) {
        ledgerTimerRef.current = setTimeout(() => reconcileLedger({ firstPass, attempt: attempt + 1 }), 5000);
      } else {
        console.warn('[jobs] giving up on the job ledger:', error.message);
        commit(d => jobRecovery.failLost(d, [...ownedJobsRef.current]));
        ownedJobsRef.current = new Set();
      }
      return;
    }
    // Another project was opened while the ledger was being read.
    if (baselineRef.current.target !== target) return;

    const plan = jobRecovery.planRecovery(docRef.current, entries, {
      owned: ownedJobsRef.current,
      live: liveJobsRef.current,
      firstPass
    });

    const count = { recorded: 0, filed: 0, failed: 0, uncertain: 0 };
    const shown = [];
    if (plan.adopt.length + plan.settle.length + plan.lost.length > 0) {
      commit(d => {
        let next = d;
        for (const entry of plan.adopt) next = jobRecovery.adoptRunning(next, entry);
        for (const entry of plan.settle) {
          const result = jobRecovery.settleEntry(next, entry);
          next = result.state;
          if (result.outcome in count) count[result.outcome] += 1;
          if (result.takeId) shown.push(result);
        }
        return jobRecovery.failLost(next, plan.lost);
      });
    }

    // Still this page's to watch: the lines that are running. Everything else
    // it owned has just been settled, or was never the server's.
    const running = new Set(entries.filter(entry => entry.status === 'running').map(entry => entry.jobId));
    ownedJobsRef.current = new Set([
      ...[...ownedJobsRef.current].filter(id => running.has(id)),
      ...plan.adopt.map(entry => entry.jobId)
    ]);
    [...plan.forget, ...plan.settle.map(entry => entry.jobId)].forEach(id => ledgerForgetRef.current.add(id));
    // Known results found at load are already in the file that was just read.
    if (firstPass && plan.settle.length === 0 && plan.adopt.length === 0 && plan.lost.length === 0) {
      flushLedgerForget(docRef.current);
    }

    // Show each recovered take's gallery, as the generation itself would have.
    for (const result of shown) {
      const groups = freshShot(result.shotId)?.[result.kind === 'image' ? 'imagePrompts' : 'videoPrompts'] || [];
      const group = groups.find(entry => (entry.outputs || []).some(output => output.takeId === result.takeId));
      if (!group) continue;
      const setActive = result.kind === 'image' ? setActiveShotImagePromptGroup : setActiveShotVideoPromptGroup;
      setActive(prev => ({ ...prev, [result.shotId]: group.id }));
    }

    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const finished = count.recorded + count.filed;
    if (finished > 0) {
      showToast(`${plural(finished, 'generation')} finished while the page was away and ${finished === 1 ? 'has' : 'have'} been added.`, 'success');
    }
    if (count.failed > 0) {
      showToast(`${plural(count.failed, 'generation')} failed while the page was away. The Batch Manager has the reason.`, 'error');
    }
    if (count.uncertain > 0) {
      showToast(`${plural(count.uncertain, 'generation')} ${count.uncertain === 1 ? 'was' : 'were'} in flight when the server stopped. The provider may have finished ${count.uncertain === 1 ? 'it' : 'them'}; see the Batch Manager.`, 'warning');
    }
    if (firstPass && ownedJobsRef.current.size > 0) {
      showToast(`${plural(ownedJobsRef.current.size, 'generation')} still running on the server. ${ownedJobsRef.current.size === 1 ? 'It' : 'They'} will be added when finished.`, 'info');
    }

    if (plan.poll) ledgerTimerRef.current = setTimeout(() => reconcileLedger(), 5000);
  };

  /** A project has just been loaded: this page now answers for the generations it left open. */
  const beginLedgerRecovery = () => {
    clearTimeout(ledgerTimerRef.current);
    ledgerForgetRef.current = new Set();
    ownedJobsRef.current = new Set(isStatic() ? [] : jobRecovery.openLedgerJobs(docRef.current));
    if (isStatic()) return;
    // After the caller has finished adopting the file's save baseline.
    ledgerTimerRef.current = setTimeout(() => reconcileLedger({ firstPass: true }), 0);
  };
  useEffect(() => () => clearTimeout(ledgerTimerRef.current), []);

  /** Whether the project file on disk is still in the old format, with its conversion not yet agreed to. */
  const upgradePending = () => {
    const pending = schemaUpgradeRef.current;
    return Boolean(pending && !pending.written && !pending.accepted);
  };

  /**
   * The full serialisable project: the v2 document plus the settings that
   * travel with it. Shared by autosave, Save As, checkpoints and undo.
   *
   * `document` defaults to the latest one, read through the ref, so a save
   * issued right after a command writes what that command produced. `extra`
   * carries the two selection ids when they were set in the same tick and
   * React has not re-rendered with them yet.
   */
  const buildStatePayload = (document = docRef.current, extra = {}) => {
    // Capped: the job log is a log, not an archive.
    const capped = commands.pruneJobs(document);
    return {
      schemaVersion: SCHEMA_VERSION,
      migratedFrom: capped.migratedFrom ?? null,
      scenes: capped.scenes,
      assetLibrary: capped.assetLibrary,
      media: capped.media,
      takes: capped.takes,
      bindings: capped.bindings,
      jobs: capped.jobs,
      runs: capped.runs,
      promptSnippets,
      activeLlm,
      llmModel,
      activeImageGenerator,
      imageModel,
      imageResolution,
      activeVideoGenerator,
      videoResolution,
      videoModel,
      videoDuration,
      batchConcurrency,
      attachTagsForImages,
      attachTagsForVideos,
      atlasSafetyChecker,
      customModelCaps,
      assetTypeModels,
      autoAttachRefs,
      dreamSettings: compactDreamSettings(dreamSettings),
      // Only the slots that differ from their defaults are written, so a future
      // change to a default still reaches projects that never edited it.
      promptSettings: compactPromptSettings(promptSettings),
      // Mirrored flat for anything still reading the old shape (shot-list
      // export, older tooling). The prompt bag is the source of truth.
      prePrompt,
      postPrompt,
      videoPrePrompt,
      videoPostPrompt,
      imageSystemPrompt,
      videoSystemPrompt,
      concatenatedVideo: capped.concatenatedVideo ?? null,
      watermarkImage,
      watermarkMotion,
      edit: capped.edit,
      activeSceneId: extra.activeSceneId !== undefined ? extra.activeSceneId : activeSceneId,
      activeShotId: extra.activeShotId !== undefined ? extra.activeShotId : activeShotId
    };
  };

  // --- THE FIRST SAVE IN THE NEW FORMAT -------------------------------------
  //
  // A project file written by an older version is migrated in memory when it
  // is opened and left alone on disk. Older builds cannot read the new format,
  // and one that opened a converted file would write over it, so the file is
  // only rewritten once that has been agreed to here. Until then nothing is
  // saved. On the save that follows, the server (or the browser, in the
  // hosted build) keeps a copy of the old file first.
  //
  // { report, accepted, written } while the file on disk is still v1 or has
  // just been converted; null for a project that was already v2.
  const [schemaUpgrade, setSchemaUpgrade] = useState(null);
  const schemaUpgradeRef = useRef(null);
  schemaUpgradeRef.current = schemaUpgrade;

  // --- AUTOSAVE, AND WHAT IT REFUSES TO DO ----------------------------------
  //
  // Which version of which file the state in this window came from. Every save
  // quotes it back, and the server refuses one that no longer matches what is
  // on disk. `loaded: false` means we have never successfully read the project,
  // so what is in memory is the built-in placeholder — never write that.

  const baselineRef = useRef(emptyBaseline());
  const lastRevisionSeenRef = useRef(null);
  const [saveBlock, setSaveBlock] = useState(null);
  const saveBlockRef = useRef(null);
  saveBlockRef.current = saveBlock;

  /**
   * Write the project.
   *
   * `force` is the user answering the banner: it skips our own gates and tells
   * the server to skip its own, which is the only way to deliberately overwrite
   * a file that moved on. The server copies the old one aside first.
   */
  const saveProjectState = async (document = docRef.current, extra = {}, { force = false, upgrade = false } = {}) => {
    // Nothing to write to yet in the hosted build until a folder is picked —
    // and a folder we have not been re-granted access to would only throw.
    if (isStatic() && (!projectFs.getActiveHandle() || needsFolderPermission)) return false;
    if (!force && !baselineRef.current.loaded) return false;
    if (!force && saveBlockRef.current) return false;
    // The file on disk is still in the old format and converting it has not
    // been agreed to. Hold every save, forced ones included.
    const pending = schemaUpgradeRef.current;
    if (pending && !pending.written && !pending.accepted && !upgrade) return false;
    const converting = Boolean(pending && !pending.written);

    savingRef.current += 1;
    unsavedRef.current = false;
    try {
      const payload = buildStatePayload(document || docRef.current, extra);
      if (import.meta.env?.DEV) {
        // A view spread back into the document, or a command that left a
        // dangling id, shows up here before it reaches the file.
        const problems = validateProject(payload);
        if (problems.length > 0) console.error('[schema] saving a document with problems:', describeProblems(problems), problems);
      }
      const res = await apiFetch(`/api/state`, {
        method: 'POST',
        headers: saveHeaders(baselineRef.current, { force, migrated: converting ? SCHEMA_VERSION : null }),
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        baselineRef.current = adoptBaseline(baselineRef.current, res, data);
        lastRevisionSeenRef.current = baselineRef.current.revision;
        syncedRef.current = payload;
        if (saveBlockRef.current) setSaveBlock(null);
        flushLedgerForget(payload);
        if (converting) {
          const done = { ...pending, accepted: true, written: true, backup: data.backup || null };
          schemaUpgradeRef.current = done;
          setSchemaUpgrade(done);
          // Kept beside the backups, so what the conversion did and what it
          // could not know can be read later.
          apiFetch('/api/state/migration-report', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ report: pending.report })
          }).catch(() => { /* the report is a record, not a requirement */ });
        }
        return true;
      }

      unsavedRef.current = true;
      if (data.reason === 'stale' && !force && !pending && await mergeWithFile()) return true;
      console.warn('[state] save refused:', data);
      setSaveBlock({
        reason: data.reason || 'refused',
        message: data.error || `Save refused (${res.status}).`,
        detail: data
      });
      return false;
    } catch (err) {
      unsavedRef.current = true;
      console.error('Error saving state:', err);
      return false;
    } finally {
      savingRef.current -= 1;
    }
  };

  /**
   * This window and another writer (an MCP tool, usually) both changed the
   * project since they last agreed. Put the two together and save that. Answers
   * false, leaving the banner to ask, when there is no common ancestor to merge
   * from, the result would not be a sound document, or it moved on yet again.
   */
  const mergeWithFile = async () => {
    try {
      const res = await apiFetch('/api/state');
      if (!res.ok) return false;
      const theirs = await res.json();
      const base = syncedRef.current;
      const current = Number(theirs.schemaVersion) === SCHEMA_VERSION && Number(base?.schemaVersion) === SCHEMA_VERSION;
      const baseline = adoptBaseline(baselineRef.current, res, null);
      if (!current || baseline.target !== baselineRef.current.target) return false;

      const merged = mergeEdits(base, buildStatePayload(), theirs);
      if (validateProject(merged).length > validateProject(theirs).length) return false;
      const saved = await apiFetch('/api/state', { method: 'POST', headers: saveHeaders(baseline), body: JSON.stringify(merged) });
      if (!saved.ok) return false;
      baselineRef.current = adoptBaseline(baseline, saved, await saved.json().catch(() => null));
      lastRevisionSeenRef.current = baselineRef.current.revision;
      // Anything typed while that was on its way is merged in once more, and
      // goes out with the next autosave.
      const latest = mergeEdits(base, buildStatePayload(), merged);
      syncedRef.current = merged;
      unsavedRef.current = false;
      const view = { sceneId: activeSceneRef.current, shotId: activeShotRef.current };
      skipHistoryRef.current = true;
      adoptedRef.current = JSON.stringify(latest) === JSON.stringify(merged);
      applyLoadedState(latest, { resetHistory: false, recoverJobs: true });
      setActiveSceneId(view.sceneId);
      setActiveShotId(view.shotId);
      return true;
    } catch (err) {
      console.error('Could not merge with the file:', err);
      return false;
    }
  };

  /** The banner's "overwrite" button: write what is on screen, on purpose. */
  const forceSaveProjectState = async () => {
    const ok = await saveProjectState(docRef.current, {}, { force: true });
    showToast(ok
      ? 'Overwrote the project file. The previous version is in checkpoints/auto-backups.'
      : 'The forced save still failed — check the server log.', ok ? 'success' : 'error');
  };

  /** The upgrade banner's button: rewrite the project file in the new format, keeping a copy of the old one. */
  const acceptSchemaUpgrade = async () => {
    const pending = schemaUpgradeRef.current;
    if (!pending || pending.written) return;
    const accepted = { ...pending, accepted: true };
    schemaUpgradeRef.current = accepted;
    setSchemaUpgrade(accepted);
    const ok = await saveProjectState(docRef.current, {}, { upgrade: true });
    showToast(ok
      ? 'Project converted. A copy of the file as it was is kept with the backups.'
      : 'The project could not be saved in the new format. Nothing on disk was changed.', ok ? 'success' : 'error');
  };

  /** The banner's "reload" button: throw this window away and take the file. */
  const reloadProjectState = async () => {
    skipHistoryRef.current = true;
    const ok = await fetchProjectState();
    await fetchProject();
    if (ok) showToast('Reloaded the project from disk.', 'success');
  };

  /**
   * Notice a project that moved on while this window was in the background.
   *
   * The stale-tab case never reaches the server on its own: the tab sits there
   * holding an old state and only finds out when it writes — by which point it
   * has written. A cheap revision check on focus turns that into a banner
   * before the next keystroke rather than after it.
   */
  const unsavedRef = useRef(false);        // a change here has not reached the file yet
  const savingRef = useRef(0);             // saves on the wire
  const syncedRef = useRef(null);          // the document as this window and the file last agreed on it
  const adoptedRef = useRef(false);        // the next change is a file just read, not an edit

  /**
   * Take what another writer put in the file, when nothing here would be lost.
   *
   * The MCP tools write the same file this window holds. With no edit waiting
   * there is no decision for the user to make, so the change just appears; with
   * one, the banner asks as it always has. The shot being looked at stays put.
   */
  const adoptExternalChange = async () => {
    const seen = { sceneId: activeSceneRef.current, shotId: activeShotRef.current };
    skipHistoryRef.current = true;
    adoptedRef.current = true;
    const ok = await fetchProjectState({ quiet: true });
    if (!ok) { adoptedRef.current = false; return; }
    const scene = (docRef.current.scenes || []).find(entry => (entry.shots || []).some(shot => shot.id === seen.shotId));
    if (scene) {
      setActiveSceneId(scene.id);
      setActiveShotId(seen.shotId);
    }
  };

  const externalCheckRef = useRef();
  externalCheckRef.current = adoptExternalChange;
  const activeSceneRef = useRef(null);
  const activeShotRef = useRef(null);
  activeSceneRef.current = activeSceneId;
  activeShotRef.current = activeShotId;

  useEffect(() => {
    if (isStatic()) return undefined;
    let checking = false;
    const check = async () => {
      if (checking || document.hidden || !baselineRef.current.loaded || saveBlockRef.current) return;
      checking = true;
      try { await look(); } finally { checking = false; }
    };
    const look = async () => {
      try {
        const res = await apiFetch('/api/state/revision');
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          if (data.reason) setSaveBlock({ reason: data.reason, message: data.error || '', detail: data });
          return;
        }
        const data = await res.json();
        if (savingRef.current > 0) return; // our own write, not yet acknowledged
        if (data.revision && data.revision !== baselineRef.current.revision) {
          const upgrade = schemaUpgradeRef.current;
          // An edit waiting here goes out in a moment, and that save merges.
          if (data.target === baselineRef.current.target && unsavedRef.current && !upgrade) return;
          if (data.target === baselineRef.current.target && !(upgrade && !upgrade.written)) {
            await externalCheckRef.current();
            return;
          }
          setSaveBlock({
            reason: data.target !== baselineRef.current.target ? 'target-changed' : 'stale',
            message: 'The project file changed on disk.',
            detail: { current: data.target, revision: data.revision }
          });
        }
      } catch { /* server down; the save path will report it */ }
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 1500);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  // Autosave is debounced: typing in a shot textarea used to fire one POST per
  // keystroke (and a second from the effect below), which made the timeline
  // stutter on long projects.
  // Refresh the checkpoint list whenever the Projects panel is opened, so it
  // reflects anything written by another window or by hand on disk.
  useEffect(() => {
    if (activeOverlay === 'projects') loadCheckpoints();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOverlay]);

  // The docked panel overlays the page rather than reflowing it, so the app
  // needs a right gutter while it is open or the timeline sits underneath.
  useEffect(() => {
    document.body.classList.toggle('reference-docked', referencePanelOpen);
    return () => document.body.classList.remove('reference-docked');
  }, [referencePanelOpen]);

  /**
   * Capture the state that existed *before* the change we just settled on.
   *
   * Sharing the autosave's debounce is deliberate: it means a burst of typing
   * becomes one undo step rather than sixty, and that what undo restores is
   * always something that was also written to disk.
   */
  const recordHistory = () => {
    const snapshot = buildStatePayload();
    if (skipHistoryRef.current) {
      // The change came from a load or from undo itself — take it as the new
      // baseline without recording a step.
      skipHistoryRef.current = false;
      lastSnapshotRef.current = snapshot;
      return;
    }
    const previous = lastSnapshotRef.current;
    lastSnapshotRef.current = snapshot;
    if (!previous) return;
    setHistory(prev => pushHistory(prev, {
      state: previous,
      label: describeChange(previous, snapshot),
      at: Date.now()
    }));
  };

  const saveStateRef = useRef();
  saveStateRef.current = () => { saveProjectState(); recordHistory(); };
  useEffect(() => {
    // Two gates, not one. An empty scene list has nothing to write; a project
    // we have never successfully read has something to write and no business
    // writing it — that state is the built-in placeholder, not this film.
    if (doc.scenes.length === 0) return undefined;
    if (!baselineRef.current.loaded) return undefined;
    // A file just read in from another writer is not an edit. Saving it back
    // would move the revision, and two open windows would then take turns
    // reloading each other's copy for ever.
    if (adoptedRef.current) {
      adoptedRef.current = false;
      recordHistory();
      return undefined;
    }
    unsavedRef.current = true;
    const timer = setTimeout(() => saveStateRef.current(), 600);
    return () => clearTimeout(timer);
    // The job log and the run snapshots are deliberately absent: they ride
    // along with whatever else triggers a save.
  }, [doc.scenes, doc.assetLibrary, doc.media, doc.takes, doc.bindings, doc.edit, doc.concatenatedVideo, promptSnippets, activeLlm, llmModel, activeImageGenerator, imageModel, imageResolution, activeVideoGenerator, videoResolution, videoModel, videoDuration, batchConcurrency, attachTagsForImages, attachTagsForVideos, atlasSafetyChecker, customModelCaps, assetTypeModels, autoAttachRefs, promptSettings, edit, dreamSettings]);

  // --- UNDO / REDO ----------------------------------------------------------

  const undoBusyReason = () => {
    if (batchRunner) return 'a batch is running';
    if (dreamRun?.active) return 'a dream is running';
    return null;
  };

  /**
   * Step the whole project back one state.
   *
   * Refused mid-batch and mid-dream: those write results in asynchronously, so
   * rolling the project back underneath them would drop whatever landed next
   * into a project that no longer expects it.
   */
  const handleUndo = () => {
    const busy = undoBusyReason();
    if (busy) {
      showToast(`Cannot undo while ${busy}. Stop it first.`, 'warning');
      return;
    }
    const label = historyUndoLabel(history);
    const step = undoHistory(history, { state: buildStatePayload(), label, at: Date.now() });
    if (!step) {
      showToast('Nothing left to undo.', 'info');
      return;
    }
    applyLoadedState(step.entry.state, { resetHistory: false });
    setHistory(step.history);
    showToast(`Undid ${step.entry.label}.`);
  };

  const handleRedo = () => {
    const busy = undoBusyReason();
    if (busy) {
      showToast(`Cannot redo while ${busy}. Stop it first.`, 'warning');
      return;
    }
    const label = historyRedoLabel(history);
    const step = redoHistory(history, { state: buildStatePayload(), label, at: Date.now() });
    if (!step) {
      showToast('Nothing left to redo.', 'info');
      return;
    }
    applyLoadedState(step.entry.state, { resetHistory: false });
    setHistory(step.history);
    showToast(`Redid ${label || 'change'}.`);
  };

  // Kept in refs so the key listener can be bound once rather than rebound on
  // every history change.
  const undoRef = useRef();
  const redoRef = useRef();
  undoRef.current = handleUndo;
  redoRef.current = handleRedo;

  useEffect(() => {
    const onKey = (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;

      // A text field has its own undo stack and the browser's is better than
      // ours inside one — stepping the whole project back mid-sentence is not
      // what Ctrl+Z means while the caret is in a textarea.
      const target = event.target;
      if (target?.isContentEditable) return;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      event.preventDefault();
      if (key === 'y' || event.shiftKey) redoRef.current();
      else undoRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Save Credentials
  const saveConfig = async (newKeys) => {
    try {
      const res = await apiFetch(`/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newKeys)
      });
      if (res.ok) {
        setApiKeys(newKeys);
        showToast('API Credentials & Folder Path saved.', 'success');
        // Reload project state to fetch the project state from the new working folder path
        fetchProjectState();
      }
    } catch (err) {
      console.error(err);
      showToast('Failed to save config.', 'error');
    }
  };

  // --- THEME TOGGLE ---
  const handleToggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    localStorage.setItem('moviemaker-theme', nextTheme);
    if (nextTheme === 'light') {
      document.body.classList.add('light-theme');
    } else {
      document.body.classList.remove('light-theme');
    }
    showToast(`Switched to ${nextTheme} theme.`);
  };

  // --- COLLAPSE TOGGLES ---
  const toggleShotCollapse = (shotId, e) => {
    e.stopPropagation();
    setCollapsedShots(prev => ({
      ...prev,
      [shotId]: prev[shotId] === undefined ? false : !prev[shotId]
    }));
  };

  const isShotCollapsed = (shotId) => {
    return collapsedShots[shotId] !== false; // collapsed by default
  };

  // --- SCENE MANIPULATION ---
  const handleAddScene = () => {
    const newSceneNum = scenes.length + 1;
    const firstShot = commands.createShot({ name: 'Shot 1' });
    const newScene = commands.createScene({ name: `Scene ${newSceneNum}`, number: newSceneNum, shots: [firstShot] });
    const newSceneId = newScene.id;

    updateScenes(list => [...list, newScene]);
    setActiveSceneId(newSceneId);
    setActiveShotId(firstShot.id);
    saveProjectState(docRef.current, { activeSceneId: newSceneId, activeShotId: firstShot.id });
    showToast(`Scene ${newSceneNum} added.`, 'success');
  };

  const handleDeleteScene = (sceneId, e) => {
    if (e) e.stopPropagation();
    if (scenes.length <= 1) {
      showToast('Cannot delete the only scene.', 'warning');
      return;
    }
    // The scene's shots go with it, and with them their takes and the
    // references bound to any of them. The files stay in the library.
    const next = commit(d => {
      const removed = commands.deleteScene(d, sceneId);
      return { ...removed, scenes: removed.scenes.map((s, idx) => ({ ...s, number: idx + 1 })) };
    });
    const reindexed = next.scenes;

    if (activeSceneId === sceneId) {
      const nextActiveScene = reindexed[0];
      setActiveSceneId(nextActiveScene.id);
      setActiveShotId(nextActiveScene.shots[0]?.id || null);
      saveProjectState(next, { activeSceneId: nextActiveScene.id, activeShotId: nextActiveScene.shots[0]?.id || null });
    } else {
      saveProjectState(next);
    }
    showToast('Scene deleted.', 'success');
  };

  /** Write one field on a scene (null clears it back to inherit). */
  const handleUpdateSceneField = (sceneId, field, value) => {
    saveProjectState(updateScenes(list => list.map(s => (s.id === sceneId ? { ...s, [field]: value } : s))));
  };

  const handleRenameScene = (sceneId, newName) => {
    saveProjectState(updateScenes(list => list.map(s => (s.id === sceneId ? { ...s, name: newName } : s))));
  };

  // --- SHOT MANIPULATION ---
  const handleAddShot = () => {
    const activeScene = scenes.find(s => s.id === activeSceneId);
    if (!activeScene) return;

    const newShot = commands.createShot({ name: `Shot ${(activeScene.shots || []).length + 1}` });
    const newId = newShot.id;

    const newCollapseState = { ...collapsedShots };
    shots.forEach(s => {
      newCollapseState[s.id] = true;
    });
    newCollapseState[newId] = false;
    setCollapsedShots(newCollapseState);

    const next = updateScenes(list => list.map(s => (
      s.id === activeSceneId ? { ...s, shots: [...(s.shots || []), newShot] } : s
    )));
    setActiveShotId(newId);
    saveProjectState(next, { activeShotId: newId });
    showToast(`Added ${newShot.name}`);
  };

  const handleDeleteShot = (shotId, e) => {
    if (e) e.stopPropagation();
    // Its takes and the references bound to it go with it; its files stay in
    // the library, and any clip of it stays in the edit for the reconcile
    // panel to offer to remove.
    const next = commit(d => commands.deleteShot(d, shotId));

    const allRemainingShots = next.scenes.flatMap(s => s.shots || []);
    if (activeShotId === shotId) {
      const nextId = allRemainingShots[0]?.id || null;
      setActiveShotId(nextId);
      saveProjectState(next, { activeShotId: nextId });
    } else {
      saveProjectState(next);
    }
    showToast('Shot deleted');
  };

  // No explicit save here — the debounced autosave effect picks the change up.
  //
  // `field` is named the way the interface thinks of a shot. The fields that
  // are really selections or files (`selectedImage`, `selectedVideo`,
  // `lipSyncAudio`, `audioRefs`, `videoRefs`) are routed to the command that
  // owns them, which is given a path and files it as media itself.
  const handleUpdateShotField = (shotId, field, value) => {
    commit(d => commands.setShotField(d, shotId, field, value));
  };

  const moveShot = (index, direction, e) => {
    if (e) e.stopPropagation();
    const activeScene = scenes.find(s => s.id === activeSceneId);
    if (!activeScene) return;

    const newIndex = direction === 'up' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= (activeScene.shots || []).length) return;

    saveProjectState(updateScenes(list => list.map(s => {
      if (s.id !== activeSceneId) return s;
      const newShots = [...(s.shots || [])];
      const temp = newShots[index];
      newShots[index] = newShots[newIndex];
      newShots[newIndex] = temp;
      return { ...s, shots: newShots };
    })));
  };

  // --- MODEL SETTINGS RESOLUTION ---
  // Every "which model does this generation use?" question funnels through
  // resolveModelSettings so shot overrides, scene defaults, asset-type
  // defaults and project defaults agree everywhere (modal, batch, asset gen).
  const projectModelDefaults = {
    imageModel, imageResolution, videoModel, videoResolution, videoDuration, assetTypeModels
  };

  const sceneOfShot = (shotId) => scenes.find(sc => (sc.shots || []).some(s => s.id === shotId)) || null;

  const resolveShotModelSettings = (type, shot) => resolveModelSettings({
    type,
    project: projectModelDefaults,
    scene: shot ? sceneOfShot(shot.id) : null,
    shot
  });

  const resolveAssetModelSettings = (asset) => resolveModelSettings({
    type: 'image',
    project: projectModelDefaults,
    asset
  });

  // --- OPEN GENERATION MODALS ---
  // `fromShot`: opened from the shot's own pane, so its model, size and frames
  // are the shot's, and what Generate makes shows up there as it is made.
  const openGenerationModal = (type, shotId, existingPromptId = null, { fromShot = false } = {}) => {
    const shot = shots.find(s => s.id === shotId);
    if (!shot) return;

    setGenerationModal({ type, shotId, existingPromptId, fromShot });
    setGenModalPrompt('');
    const resolved = resolveShotModelSettings(type, shot);
    const startingModel = resolved.model;
    // Image: everything this shot is set to send — its own references first,
    // then the ones it inherits from its scene and the project, minus anything
    // held back. Video: the shot's own still, which is what a video model has
    // always been handed. Both are trimmed to the model's capacity so the
    // preview never promises more than will be uploaded.
    setGenModalInputImages((type === 'image'
      ? shotReferencePaths(shot)
      : videoPrimaryPaths(shot)
    ).slice(0, refImageCapacity(type, startingModel)));
    setGenModalLastFrame(type === 'video' ? shot.lastFrame || null : null);
    setGenModalDuration(videoDuration);
    setGenModalExcludedImages([]);
    setGenModalUsePre(true);
    setGenModalUsePost(true);
    setGenModalDecorations([]);
    setGenModalCaret(null);
    setGenModalOverride(null);
    setGenModalEffectiveOpen(false);
    setGenModalAutoInstructions('');
    setGenModalAutoContext(false);
    setGenModalAutoBare(false);
    setGenModalAutoOpen(false);

    setGenModalAttachTags(type === 'image' ? attachTagsForImages : attachTagsForVideos);

    // Shot overrides > scene defaults > project defaults, via the resolver.
    setGenModalModel(resolved.model);
    setGenModalRes(resolved.resolution);
    // The shot's length, rounded up to the closest length this model offers —
    // the dropdown shows what will actually be asked for.
    if (type === 'video') setGenModalDuration(snapDuration(resolved.model, resolved.duration || videoDuration));

    let initialPromptText = '';
    if (existingPromptId) {
      // "Add Iteration" must reproduce the group exactly — prompt *and* every
      // setting — or the result lands in a new group instead of this gallery.
      const promptList = (type === 'image' ? shot.imagePrompts : shot.videoPrompts) || [];
      const found = promptList.find(p => p.id === existingPromptId);
      if (found) {
        // Reload the RAW prompt. `found.prompt` is the composed text with the
        // global pre/post already baked in — feeding that back would apply them
        // twice and fork a new group instead of adding to this one.
        // Older groups predate rawPrompt, so fall back to the composed text.
        initialPromptText = found.rawPrompt ?? found.prompt ?? '';
        if (found.model) setGenModalModel(found.model);
        if (found.resolution) setGenModalRes(found.resolution);
        if (found.attachTaggedImages !== undefined) setGenModalAttachTags(found.attachTaggedImages !== false);
        setGenModalExcludedImages(found.excludedImagePaths || []);
        setGenModalUsePre(found.usePrePrompt !== false);
        setGenModalUsePost(found.usePostPrompt !== false);
        setGenModalOverride(typeof found.promptOverride === 'string' ? found.promptOverride : null);
        if (type === 'video' && found.duration) setGenModalDuration(found.duration);
        // Video groups saved before video took more than one image carry a lone
        // `imageInput`; reading it as a one-element list reproduces them exactly.
        const savedInputs = found.primaryImagePaths
          || found.inputImagePaths
          || (found.imageInput ? [found.imageInput] : []);
        // Groups from before the last frame had a slot of its own carry the
        // pair as two plain inputs.
        const pair = type === 'video' && !found.lastFramePath && savedInputs.length === 2
          && modelCapabilities('video', found.model).lastFrame === 'required';
        setGenModalInputImages(pair ? savedInputs.slice(0, 1) : savedInputs);
        setGenModalLastFrame(pair ? savedInputs[1] : found.lastFramePath || null);
      }
    } else {
      // The same text the shot's composer shows and a batch would send.
      initialPromptText = resolveShotPrompt(shot, type);
    }

    setGenModalPrompt(initialPromptText);
  };

  const updateDraftPrompt = (val) => {
    if (generationModal) {
      const { type, shotId, existingPromptId } = generationModal;
      if (shotId && !existingPromptId) {
        const field = type === 'image' ? 'draftImagePrompt' : 'draftVideoPrompt';
        handleUpdateShotField(shotId, field, val);
      }
    }
  };

  // What "at the cursor" is measured against. Read straight off the element:
  // a blurred textarea still remembers its selection, where React's onSelect
  // does not fire for every way a caret can move.
  const genModalInputRef = useRef(null);
  const genModalSelection = useRef({ start: 0, end: 0 });
  const modalCaret = () => {
    const el = genModalInputRef.current;
    return el ? { start: el.selectionStart, end: el.selectionEnd } : genModalSelection.current;
  };

  /** One place for "the prompt changed": text, decorations and the shot draft. */
  const updateModalPrompt = (nextText, nextDecorations) => {
    setGenModalDecorations(nextDecorations !== undefined
      ? nextDecorations
      : remapDecorations(genModalDecorations, genModalPrompt, nextText));
    setGenModalPrompt(nextText);
    updateDraftPrompt(nextText);
  };

  /**
   * Drop text in at the caret and mark it as inserted.
   *
   * Inserting always used to append to the end, which made a snippet or a tag
   * useless for anything but the tail of a prompt — you wrote the sentence, hit
   * the chip, then cut and pasted it into place.
   */
  const insertIntoModalPrompt = (text, options) => {
    const result = insertIntoPrompt(genModalPrompt, genModalDecorations, modalCaret(), text, options);
    genModalSelection.current = { start: result.cursor, end: result.cursor };
    updateModalPrompt(result.text, result.decorations);
    // Hand the caret back so you can keep typing where the insert left off,
    // rather than having to click into the field again after every chip.
    setGenModalCaret({ pos: result.cursor, nonce: Date.now() });
  };

  const appendSnippetToModalPrompt = (snippetText, name) => {
    insertIntoModalPrompt(snippetText, { kind: 'snippet', label: name || 'snippet', joiner: ', ' });
  };

  /**
   * Fold a global pre/post prompt into this prompt so it can be edited here.
   *
   * It stops being applied globally for this generation at the same moment —
   * otherwise clicking it to tweak a word would send it twice.
   */
  const inlineAffix = (side) => {
    const text = generationModal?.type === 'image'
      ? (side === 'pre' ? prePrompt : postPrompt)
      : (side === 'pre' ? videoPrePrompt : videoPostPrompt);
    if (!text) return;
    const at = side === 'pre' ? 0 : genModalPrompt.length;
    const result = insertIntoPrompt(genModalPrompt, genModalDecorations, { start: at, end: at }, text, {
      kind: 'affix',
      label: `${side === 'pre' ? 'pre' : 'post'}-prompt`,
      joiner: ', '
    });
    if (side === 'pre') setGenModalUsePre(false); else setGenModalUsePost(false);
    updateModalPrompt(result.text, result.decorations);
  };

  // --- AUTO-GENERATE PROMPT FROM SHOT VIA LLM ---

  /**
   * Write one shot's image or video prompt via the LLM.
   *
   * Stage-shaped — shot in, `{ ok, text?, error?, lostTags }` out, no UI
   * coupling — so the modal button, the "write all prompts" batch and the
   * pipeline orchestrator all share one implementation. Resolves, never
   * rejects.
   */
  const writeShotPrompt = async (shot, type, { instructions = '', bare = false, withContext = false } = {}) => {
    const isImage = type === 'image';
    // Without the shot template there is nothing to write *from* except the
    // instructions, so those become the requirement instead of the description.
    if (bare && !instructions) return { ok: false, error: 'Instructions-only mode sends nothing else — write the instructions first.', lostTags: [] };
    if (!bare && !shot?.description) return { ok: false, error: 'No visual description to write from.', lostTags: [] };
    if (!shot) return { ok: false, error: 'Shot not found.', lostTags: [] };

    const systemPrompt = bare ? '' : (isImage ? imageSystemPrompt : videoSystemPrompt);
    const shotScene = sceneOfShot(shot.id);
    // Whatever the writer is shown is what it can preserve, so the tags are
    // collected from exactly the fields the template can send.
    const shotText = [shot.description, shot.setup, shot.notes, shot.dialogue].filter(Boolean).join(' ');

    const sections = [];

    // Context first: the writer needs to know what exists before it is asked to
    // write about it, and the tag list is only useful ahead of the request.
    if (withContext) {
      const index = shots.findIndex(s => s.id === shot.id);
      const context = buildAutoPromptContext({
        assetLibrary,
        previousShot: index > 0 ? shots[index - 1] : null,
        nextShot: index >= 0 && index < shots.length - 1 ? shots[index + 1] : null
      });
      if (context) sections.push(`${promptText(promptSettings, 'autoContextIntro')}\n\n${context}`);
    }

    if (!bare) {
      sections.push(fillTemplate(
        promptText(promptSettings, isImage ? 'imageUserTemplate' : 'videoUserTemplate'),
        {
          description: shot.description,
          setup: shot.setup,
          notes: shot.notes,
          dialogue: shot.dialogue,
          name: shot.name,
          sceneName: shotScene?.name || '',
          tags: tagPreservationRule(shotText)
        }
      ));
    }

    // Last, so they are the freshest thing in the window and read as the final
    // word when they contradict the template.
    if (instructions) {
      sections.push(bare
        ? instructions
        : `=== EXTRA INSTRUCTIONS (these override anything above) ===\n${instructions}`);
    }

    try {
      const res = await apiFetch(`/api/llm/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: activeLlm,
          prompt: sections.filter(Boolean).join('\n\n'),
          systemPrompt,
          model: llmModel
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed prompt generation');
      if (!data.text?.trim()) throw new Error('The model returned an empty prompt.');

      // A dropped tag is invisible until the generation comes back without the
      // character in it — report them. Only meaningful when the writer was
      // shown the shot; in instructions-only mode it never saw the tags.
      return { ok: true, text: data.text, lostTags: bare ? [] : droppedTags(shotText, data.text) };
    } catch (err) {
      console.error(err);
      return { ok: false, error: err.message, lostTags: [] };
    }
  };

  const handleAutoGeneratePromptInModal = async () => {
    const { shotId } = generationModal;
    const shot = shots.find(s => s.id === shotId);

    setLoadingStates(prev => ({ ...prev, modal_llm: true }));
    const result = await writeShotPrompt(shot, generationModal.type, {
      instructions: genModalAutoInstructions.trim(),
      bare: genModalAutoBare,
      withContext: genModalAutoContext
    });
    setLoadingStates(prev => ({ ...prev, modal_llm: false }));

    if (!result.ok) {
      const preflight = result.error.includes('write the instructions') || result.error.includes('No visual description');
      showToast(preflight ? result.error : `Prompt failed: ${result.error}`, preflight ? 'warning' : 'error');
      return;
    }

    // A wholly new prompt keeps none of the old one's inserted blocks — the
    // text they marked is gone.
    updateModalPrompt(result.text, []);

    if (result.lostTags.length > 0) {
      showToast(
        `Prompt written, but the writer dropped <${result.lostTags.join('>, <')}> — add ${result.lostTags.length === 1 ? 'it' : 'them'} back or its reference art will not be sent.`,
        'warning'
      );
    } else {
      showToast('Prompt generated via LLM!', 'success');
    }
  };

  // The identity of a prompt group — the signature of the raw recipe — lives
  // in schema/groupKey.js. `recordTake` computes it when a generation lands,
  // so a rerun of a recipe joins the takes it repeats.

  /**
   * Let a hand-edited effective prompt stand in for the composed text.
   *
   * Deliberately the *last* step and deliberately text-only. The images were
   * already decided by the tags and the thumbnails, and they stay decided:
   * deleting "@image3" from the override unbinds that image from the prompt
   * without unsending it, which is the honest reading — the picture really is
   * still in the request. Taking it out is what the thumbnail's ✕ is for.
   */
  const applyPromptOverride = (composed, override) => (
    typeof override === 'string'
      ? { ...composed, prompt: override, overridden: true }
      : { ...composed, overridden: false }
  );

  // --- PROMPT COMPOSITION ---
  // The single place where a raw shot prompt becomes the string a model sees:
  // global pre/post prompt + <Tag> substitution + reference image resolution.
  // `wrap.shot` wires the reference board in: with it, tags auto-attach their
  // linked board references and the shot's pinned/inherited edges resolve at
  // generation time, all under the model's capacity.
  const buildPrompt = (type, rawPrompt, modelId, primaryImagePaths = [], attachTaggedImages = null, excludedImagePaths = [], wrap = {}) => applyPromptOverride(composeGenerationPrompt({
    prompt: rawPrompt,
    // The pre/post prompt is on unless this particular generation turned it
    // off, so every existing caller and every saved group behaves as before.
    prePrompt: wrap.usePrePrompt === false ? '' : (type === 'image' ? prePrompt : videoPrePrompt),
    postPrompt: wrap.usePostPrompt === false ? '' : (type === 'image' ? postPrompt : videoPostPrompt),
    // A shot may bind an asset to a look other than its default, so the
    // library is flattened for that shot: its tags expand to that look's text
    // and bring that look's images.
    assetLibrary: wrap.shot ? assetLibraryView(docRef.current, wrap.shot.id) : assetLibraryRef.current,
    primaryImagePaths,
    attachTaggedImages: attachTaggedImages === null
      ? (type === 'image' ? attachTagsForImages : attachTagsForVideos)
      : attachTaggedImages,
    excludedImagePaths,
    type,
    modelId,
    references: referencesView(docRef.current),
    assignments: assignmentsView(docRef.current),
    shot: wrap.shot || null,
    scene: wrap.shot ? sceneOfShot(wrap.shot.id) : null,
    autoAttachRefs
  }), wrap.promptOverride);

  const handleDeselectSentImage = (imagePath, origin) => {
    if (origin === 'primary') {
      setGenModalInputImages(prev => prev.filter(p => p !== imagePath));
    }
    setGenModalExcludedImages(prev => [...prev, imagePath]);
  };

  // --- BACKGROUND GENERATION SUBMISSION ---
  const handleTriggerGeneration = (count = 1) => {
    const { type, shotId, existingPromptId, fromShot } = generationModal;
    const shot = shots.find(s => s.id === shotId);
    const shotName = shot ? shot.name : 'Unknown Shot';
    const times = Math.max(1, Math.min(MAX_TAKES_AT_ONCE, Number(count) || 1));

    // Opened from the shot's pane, the takes appear there as they are made, so
    // there is nothing to announce.
    setGenerationModal(null);
    if (!fromShot) showToast(`Background ${type} generation submitted for ${shotName}.`, 'info');

    for (let i = 0; i < times; i += 1) submitGenerationJob({
      type,
      shotId,
      shotName,
      existingPromptId,
      rawPrompt: genModalPrompt,
      model: genModalModel,
      resolution: genModalRes,
      duration: genModalDuration,
      primaryImagePaths: genModalInputImages,
      lastFramePath: genModalLastFrame,
      attachTaggedImages: genModalAttachTags,
      excludedImagePaths: genModalExcludedImages,
      usePrePrompt: genModalUsePre,
      usePostPrompt: genModalUsePost,
      promptOverride: genModalOverride
    });
  };

  /**
   * Queue one generation. Used by the modal and by the batch runner alike, so
   * both go through identical prompt composition and identical result handling.
   * Resolves (never rejects) once the job settles.
   */
  const submitGenerationJob = async ({
    type, shotId, shotName,
    // existingPromptId is no longer needed: groups are matched by their recipe,
    // so a generation lands in the right gallery regardless of where it started.
    rawPrompt, model, resolution, duration: requestedDuration,
    primaryImagePaths = [], attachTaggedImages = null,
    excludedImagePaths = [], usePrePrompt = true, usePostPrompt = true, promptOverride = null,
    // Left out, a video ends on whatever last frame its shot has set.
    lastFramePath: requestedLastFrame
  }) => {
    // Read fresh: a batch or a dream calls this long after the render whose
    // closure it was created in.
    const shotNow = freshShot(shotId);
    const composed = buildPrompt(type, rawPrompt, model, primaryImagePaths, attachTaggedImages, excludedImagePaths, {
      usePrePrompt, usePostPrompt, promptOverride,
      shot: shotNow
    });
    const providerFamily = parseModelId(model).family
      || (type === 'image' ? getImageModel(model) : getVideoModel(model))?.provider
      || null;

    // The signature of the group this generation will join, worked out the same
    // way recordTake works it out. The job carries it so the shot's pane can
    // put the take that is still on its way under the recipe it belongs to.
    const recipeKey = groupSignature(type, {
      rawPrompt: rawPrompt || '',
      model,
      resolution,
      duration: type === 'video' ? snapDuration(model, requestedDuration) : requestedDuration,
      primaryImagePaths,
      attachTaggedImages: composed.attachTaggedImages,
      excludedImagePaths,
      usePrePrompt,
      usePostPrompt,
      promptOverride,
      lastFramePath: type === 'video'
        ? (requestedLastFrame !== undefined ? requestedLastFrame : shotNow?.lastFrame) || null
        : null
    });

    // The request is frozen on the job at submission: what was asked for, of
    // which model, before anything came back.
    const jobId = openJob({
      kind: type === 'image' ? 'image' : 'video',
      label: shotName,
      // rawPrompt: what was typed, for the card a new recipe shows while it is made.
      target: { shotId, recipeKey, rawPrompt: rawPrompt || '' },
      request: {
        model,
        providerFamily,
        prompt: composed.prompt,
        settings: { jobType: type, resolution, taggedAssets: composed.taggedAssets.map(a => a.tag) }
      }
    });

    if (composed.missingTags.length > 0) {
      showToast(`Unknown asset tag${composed.missingTags.length === 1 ? '' : 's'}: <${composed.missingTags.join('>, <')}> — sent as literal text.`, 'warning');
    }

    const caps = modelCapabilities(type, model);

    // Warn, never silently truncate: an over-limit prompt is still sent, and
    // whatever the provider does with it happens in the open.
    if (composed.promptOverflow) {
      showToast(`Prompt is ${composed.promptOverflow.length} characters — ${caps.label} documents a limit of ${composed.promptOverflow.limit}. Sent anyway; expect the provider to reject or truncate it.`, 'warning');
    }

    // Reference audio and video belong to the shot rather than to a prompt
    // recipe: they are part of what the shot is, so every video generation of
    // it carries them. The last frame is the recipe's, because moving it makes
    // a different clip.
    const audioRefs = type === 'video' ? ((shotNow || {}).audioRefs || []).filter(Boolean) : [];
    const videoRefs = type === 'video' ? ((shotNow || {}).videoRefs || []).filter(Boolean) : [];
    const lastFramePath = type === 'video'
      ? (requestedLastFrame !== undefined ? requestedLastFrame : shotNow?.lastFrame) || null
      : null;

    // Everything that would be refused, or billed for the wrong thing, fails
    // here before a request goes out. Shared with the MCP tools.
    const refusal = preflight({ type, caps, inputImagePaths: composed.inputImagePaths, audioRefs, videoRefs, lastFramePath });
    if (refusal) {
      patchJob(jobId, { status: 'failed', error: refusal });
      showToast(refusal, 'error');
      return { ok: false, error: refusal };
    }

    // The shot's length is the director's number; the model offers what it
    // offers. A video request rounds up to the closest length the model does
    // offer and says so. The recipe records the length actually asked for, so
    // reopening the group reproduces the generation rather than the wish.
    let duration = requestedDuration;
    if (type === 'video') {
      duration = snapDuration(model, requestedDuration);
      const wanted = Number(requestedDuration);
      if (Number.isFinite(wanted) && wanted > 0 && String(duration) !== String(wanted)) {
        showToast(`${caps.label} does not offer ${wanted}s — requesting ${duration}s, the closest it does.`, 'info');
      }
    }

    // What the group is keyed on: exactly what the user chose, so reopening it
    // reproduces this generation byte for byte.
    const recipe = {
      rawPrompt: rawPrompt || '',
      model,
      resolution,
      duration,
      primaryImagePaths,
      attachTaggedImages: composed.attachTaggedImages,
      excludedImagePaths,
      usePrePrompt,
      usePostPrompt,
      promptOverride,
      providerFamily,
      ...(lastFramePath ? { lastFramePath } : {})
    };

    // Which look of every tagged asset this generation used, and that look's
    // revision at this moment. It is written onto the take, beside the recipe
    // (never inside it — the signature must not fork groups over it), and it
    // is what stale-shot detection compares the look's current revision
    // against. Unlike the v1 group snapshot, a rerun does not overwrite it:
    // each take keeps its own.
    const meta = Object.fromEntries(composed.taggedAssets.map(a => [
      a.id, {
        lookId: a.lookId ?? null,
        revision: a.revision ?? 1,
        updatedAt: a.lookUpdatedAt ?? a.updatedAt ?? null,
        primaryPath: assetPrimaryImage(a)
      }
    ]));
    if (type === 'image') {
      return runAsyncImageJob(jobId, shotId, composed.prompt, composed.inputImagePaths, recipe, meta);
    }
    return runAsyncVideoJob(jobId, shotId, composed.prompt, composed.inputImagePaths, recipe, meta, audioRefs, videoRefs);
  };

  /**
   * Record a finished generation as a take on its shot, and say which prompt
   * group it joined. If the shot was deleted while the request was out, the
   * file is still filed in the library rather than lost.
   */
  const recordGeneration = (take) => {
    const takeId = commands.newId(docRef.current, 'take');
    commit(d => commands.recordTake(d, { ...take, id: takeId }));
    const recorded = docRef.current.takes[takeId];
    if (!recorded) {
      commit(d => commands.addMedia(d, {
        path: take.path,
        kind: take.kind,
        name: take.name,
        origin: { type: 'generated', note: 'its shot was deleted before the generation finished' }
      }));
      return null;
    }
    const group = (freshShot(take.shotId)?.[take.kind === 'image' ? 'imagePrompts' : 'videoPrompts'] || [])
      .find(entry => entry.groupKey === recorded.groupKey);
    return group?.id || null;
  };

  /**
   * Where a generation's output should be filed.
   *
   * A descriptor describes rather than points: it carries the scene and shot
   * names rather than an id to look up. The host resolving an id would be
   * reading whatever the last autosave wrote, so a shot generated seconds after
   * it was created would resolve to nothing and the file would land in the bin.
   *
   * Nothing here reaches a folder name unslugified — see shared/assetPaths.js.
   */
  const shotDestination = (shotId, media) => {
    const list = scenesRef.current?.length ? scenesRef.current : scenes;
    for (let sceneIndex = 0; sceneIndex < list.length; sceneIndex += 1) {
      const shots = list[sceneIndex]?.shots || [];
      const shotIndex = shots.findIndex(shot => shot.id === shotId);
      if (shotIndex < 0) continue;
      const scene = list[sceneIndex];
      return {
        kind: 'shot',
        media,
        scene: { index: sceneIndex, name: scene.name, number: scene.number },
        shot: { index: shotIndex, name: shots[shotIndex].name }
      };
    }
    return null; // unknown shot: the host files it in the bin rather than failing
  };

  /** The same idea for an asset's own generations. */
  const assetDestination = (asset) => (
    asset ? { kind: 'asset', asset: { type: asset.type, tag: asset.tag, name: asset.name } } : null
  );

  const runAsyncImageJob = async (jobId, shotId, promptText, inputImagePaths = [], recipe = {}, meta = null) => {
    const { model, resolution: resOption } = recipe;
    // One take: the recipe it is made with, exactly what is sent, and the
    // asset looks it uses. It goes with the request too, so the server's
    // ledger can hand it back if this page is gone when the file arrives.
    const take = {
      shotId,
      kind: 'image',
      prompt: promptText,          // composed, for display
      recipe: { ...recipe, extra: { safetyChecker: atlasSafetyChecker } },
      inputImagePaths,             // what actually goes to the model
      assetRevisions: meta
    };
    beginLiveJob(jobId);
    try {
      const res = await apiFetch(`/api/image/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: model,
          // A custom path may declare its host as `fal:` / `higgsfield:`;
          // a catalog model carries its provider in the catalog itself.
          providerFamily: parseModelId(model).family || getImageModel(model)?.provider || null,
          prompt: promptText,
          resolution: resOption,
          inputImagePaths,
          safetyChecker: atlasSafetyChecker,
          destination: shotDestination(shotId, 'image'),
          ...ledgerFields(jobId, { take })
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Image API request failed');

      // A take joins the group whose recipe it repeats — matched on the
      // settings themselves, across every group, not just the one this
      // generation was launched from — and is selected: you asked for it, so
      // show it. The file is in the gallery by virtue of being media.
      const groupId = recordGeneration({
        ...take,
        path: data.filePath,
        name: `Iteration ${Date.now().toString().slice(-4)}`,
        provider: data.provider || null,
        jobId
      });

      // Show the gallery the new image landed in.
      if (groupId) setActiveShotImagePromptGroup(prev => ({ ...prev, [shotId]: groupId }));

      patchJob(jobId, { status: 'completed', outputPath: data.filePath, provider: data.provider || null });
      showToast(`Image iteration ready for ${freshShot(shotId)?.name || 'Shot'}!`, 'success');
      return { ok: true, path: data.filePath };

    } catch (err) {
      console.error(err);
      patchJob(jobId, { status: 'failed', error: err.message });
      showToast(`Generation failed: ${err.message}`, 'error');
      return { ok: false, error: err.message };
    } finally {
      endLiveJob(jobId);
    }
  };

  // `imageInputs` is every reference the composition decided to send, in slot
  // order. It used to be a single path, which was fine while every video model
  // took one image and quietly wrong once Seedance 2.0's reference endpoint
  // took nine — the prompt pointed at @image3 and only @image1 was ever sent.
  const runAsyncVideoJob = async (jobId, shotId, promptText, imageInputs = [], recipe = {}, meta = null, audioInputs = [], videoInputs = []) => {
    const { model, resolution: resOption, duration } = recipe;
    const imageUrlsToSend = Array.isArray(imageInputs) ? imageInputs.filter(Boolean) : [imageInputs].filter(Boolean);
    // Same rule as images. A video take also records the audio and video
    // references that go with it, which the v1 group never did.
    const take = {
      shotId,
      kind: 'video',
      prompt: promptText,          // composed, for display
      recipe,
      inputImagePaths: imageUrlsToSend,
      audioInputs,
      videoInputs,
      lastFramePath: recipe.lastFramePath || null,
      assetRevisions: meta
    };
    beginLiveJob(jobId);
    try {
      const res = await apiFetch(`/api/video/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: model,
          providerFamily: parseModelId(model).family || getVideoModel(model)?.provider || null,
          videoModel: model,
          prompt: promptText,
          imageUrls: imageUrlsToSend,
          audioUrls: audioInputs,
          videoUrls: videoInputs,
          lastImageUrl: recipe.lastFramePath || null,
          resolution: resOption,
          duration: duration,
          destination: shotDestination(shotId, 'video'),
          ...ledgerFields(jobId, { take })
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Video API request failed');

      // Identical settings share one gallery.
      const groupId = recordGeneration({
        ...take,
        path: data.filePath,
        name: `Iteration ${Date.now().toString().slice(-4)}`,
        provider: data.provider || null,
        jobId
      });

      if (groupId) setActiveShotVideoPromptGroup(prev => ({ ...prev, [shotId]: groupId }));

      patchJob(jobId, { status: 'completed', outputPath: data.filePath, provider: data.provider || null });
      showToast(`Video iteration ready for ${freshShot(shotId)?.name || 'Shot'}!`, 'success');
      return { ok: true, path: data.filePath };

    } catch (err) {
      console.error(err);
      patchJob(jobId, { status: 'failed', error: err.message });
      showToast(`Video generation failed: ${err.message}`, 'error');
      return { ok: false, error: err.message };
    } finally {
      endLiveJob(jobId);
    }
  };

  const handleClearBatchLog = () => {
    // Keep only the jobs still in flight.
    commit(d => commands.clearFinishedJobs(d));
    showToast('Cleared completed and failed batch history.');
  };

  /**
   * Put a local ffmpeg run in the same queue the generations use.
   *
   * A compile or a render is the longest thing this app does and, until now, the
   * only thing it did with no entry anywhere: a spinner on the button that
   * vanished on reload, so a run that died while you were elsewhere looked
   * exactly like one that never started. It is a job like any other — it takes
   * minutes, it can fail, and the answer should stay put.
   *
   * Returns the id to hand to `finishJob`.
   */
  const startJob = ({ type, shotId = null, shotName, prompt, model = 'ffmpeg (local)' }) => openJob({
    kind: JOB_KIND_BY_TYPE[type] || 'render',
    label: shotName,
    target: shotId ? { shotId } : null,
    // `jobType` keeps the finer name the Batch Manager shows (a compile and a
    // watermark pass are both local renders to the record).
    request: { model, prompt, settings: { jobType: type } }
  });

  const finishJob = (jobId, patch) => {
    patchJob(jobId, patch);
  };

  /**
   * Follow a timeline render to the end from the queue rather than the editor.
   *
   * The encoder outlives the view that started it: leaving the editor for the
   * shot list does not stop ffmpeg, so the thing that watches it cannot be a
   * panel inside the editor. The queue holds the encoder's own job id and polls
   * the backend directly, which is also what makes the render visible from the
   * side of the app where you spend the wait.
   */
  const renderProgressRef = useRef({});
  const trackedRenders = batchJobs
    .filter(job => job.type === 'render' && job.status === 'running' && job.renderJobId)
    .map(job => `${job.id}|${job.renderJobId}`)
    .join(',');

  useEffect(() => {
    if (!trackedRenders) return undefined;
    const tracked = trackedRenders.split(',').map(entry => {
      const [id, renderJobId] = entry.split('|');
      return { id, renderJobId };
    });
    let cancelled = false;

    const timer = setInterval(async () => {
      for (const job of tracked) {
        try {
          const res = await apiFetch(`/api/render/${job.renderJobId}`);
          const data = await res.json();
          if (cancelled) return;
          if (!res.ok) throw new Error(data.error || 'the backend lost track of this render');

          if (data.state === 'done') {
            delete renderProgressRef.current[job.id];
            finishJob(job.id, { status: 'completed', progress: 1, outputPath: data.filePath });
          } else if (data.state === 'error') {
            delete renderProgressRef.current[job.id];
            finishJob(job.id, { status: 'failed', error: data.error });
          } else {
            // Whole steps only. The editor's own bar is the place for 2Hz; every
            // update here re-renders the app around it.
            const percent = Math.round((data.progress || 0) * 100);
            if (percent >= (renderProgressRef.current[job.id] ?? 0)) {
              renderProgressRef.current[job.id] = percent + 5;
              finishJob(job.id, { progress: data.progress || 0 });
            }
          }
        } catch (error) {
          if (!cancelled) finishJob(job.id, { status: 'failed', error: error.message });
        }
      }
    }, 1000);

    return () => { cancelled = true; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedRenders]);

  // --- BATCH GENERATION -----------------------------------------------------

  /** The prompt a batch run uses for a shot, before pre/post and tag expansion. */
  // No raw-description fallback any more: sending an unwritten description as
  // a prompt was a silent quality trap, and the write-all-prompts stage (or
  // button) supersedes it — promptless shots are skipped by the candidate
  // predicates instead.
  // What a shot will be generated from when nobody opens anything: its draft,
  // else the last prompt it was made with, else what the shot is about. The
  // shot's composer shows this text and a batch sends it, so the two agree.
  // The last group gives back its raw prompt: the composed one has the global
  // pre/post already in it, and composing it again would add them twice.
  const resolveShotPrompt = (shot, type) => {
    const lastRaw = (groups) => {
      const last = (groups || [])[(groups || []).length - 1];
      return last ? (last.rawPrompt ?? last.prompt ?? '') : '';
    };
    if (type === 'image') {
      return shot.draftImagePrompt || lastRaw(shot.imagePrompts) || shot.description || '';
    }
    return shot.draftVideoPrompt || lastRaw(shot.videoPrompts) || shot.draftImagePrompt || shot.description || '';
  };

  const shotsForScope = (scope) => {
    if (scope === 'scene') {
      const scene = scenes.find(s => s.id === activeSceneId);
      return (scene?.shots || []).map(shot => ({ shot, sceneName: scene.name }));
    }
    return scenes.flatMap(scene => (scene.shots || []).map(shot => ({ shot, sceneName: scene.name })));
  };

  // Which shots are stale, recomputed whenever the shot list or an asset
  // changes. String ops over shots × tags — trivial at personal-project scale.
  const dirtyMap = useMemo(() => buildDirtyMap(doc), [doc.scenes, doc.takes, doc.assetLibrary]);

  // What saving the asset in the editor would do to the shots, worked out as
  // it is edited: a dry run of the save against the document in hand. It
  // trails the typing by a beat (the deferred value) rather than holding it up.
  const deferredAssetDraft = useDeferredValue(assetEditor);
  const assetImpact = useMemo(
    () => (deferredAssetDraft ? assetSaveImpact(doc, deferredAssetDraft, { before: dirtyMap }) : null),
    [doc, deferredAssetDraft, dirtyMap]
  );
  /** The document's own record of the asset in the editor (its looks are on it); null for one not saved yet. */
  const editorAssetRecord = assetEditor?.id ? doc.assetLibrary.find(a => a.id === assetEditor.id) || null : null;
  const editorLookUsage = useMemo(
    () => (editorAssetRecord ? lookUsage(doc, editorAssetRecord.id) : {}),
    [doc, editorAssetRecord]
  );

  /** Shots a batch would actually act on, given the current dialog options. */
  const batchCandidates = (type, scope, onlyMissing, onlyDirty = false) => shotsForScope(scope)
    .filter(({ shot }) => {
      if (onlyDirty) return Boolean(dirtyMap.get(shot.id)?.[type]?.dirty);
      if (!resolveShotPrompt(shot, type).trim()) return false;
      if (!onlyMissing) return true;
      // "Only shots without a result yet" — the point of a first full sweep.
      return type === 'image'
        ? !(shot.imagePrompts || []).some(p => (p.outputs || []).length > 0)
        : !(shot.videoPrompts || []).some(p => (p.outputs || []).length > 0);
    });

  /**
   * The worker-pool body every generation batch shares: run `submitFor` over
   * the candidates with bounded concurrency, driving the runner UI. Returns
   * { completed, failed, cancelled }.
   */
  const runBatchOver = async (candidates, type, submitFor, { label } = {}) => {
    cancelBatchRef.current = false;
    setBatchRunner({ total: candidates.length, done: 0, type, label: label || `${type} × ${candidates.length}` });

    // Fixed-size worker pool so we do not slam the provider with N parallel
    // requests; each worker pulls the next candidate off the shared cursor.
    let cursor = 0;
    let completed = 0;
    let failed = 0;
    const workerCount = Math.max(1, Math.min(batchConcurrency, candidates.length));

    const worker = async () => {
      while (true) {
        if (cancelBatchRef.current) return;
        const index = cursor;
        cursor += 1;
        if (index >= candidates.length) return;

        const result = await submitFor(candidates[index]);
        if (result?.ok) completed += 1; else failed += 1;
        setBatchRunner(prev => (prev ? { ...prev, done: completed + failed } : prev));
      }
    };

    await Promise.all(Array.from({ length: workerCount }, worker));
    setBatchRunner(null);
    const cancelled = cancelBatchRef.current;
    cancelBatchRef.current = false;
    return { completed, failed, cancelled, total: candidates.length };
  };

  /** The standard per-shot submission a scope batch performs. */
  const submitForShot = (type) => ({ shot, rawPrompt = null }) => {
    const isImage = type === 'image';
    const resolved = resolveShotModelSettings(type, shot);

    // Video batches animate the shot's own selected still. That image is
    // the primary input and must never be displaced by a tagged asset.
    //
    // Image batches use the same resolution the generation modal shows, so
    // a reference you unticked on a shot stays unticked when the batch runs
    // — previously the modal's choices were session-only and a sweep sent
    // everything regardless.
    const primaryImagePaths = isImage
      ? shotReferencePaths(shot)
      : videoPrimaryPaths(shot);

    return submitGenerationJob({
      type,
      shotId: shot.id,
      shotName: shot.name,
      rawPrompt: rawPrompt ?? resolveShotPrompt(shot, type),
      model: resolved.model,
      resolution: resolved.resolution,
      duration: resolved.duration || videoDuration,
      primaryImagePaths,
      attachTaggedImages: isImage ? attachTagsForImages : attachTagsForVideos
    });
  };

  const handleRunBatch = async () => {
    if (!batchDialog) return;
    const { type, scope } = batchDialog;
    const candidates = batchCandidates(type, scope, batchOnlyMissing, batchOnlyDirty);

    if (candidates.length === 0) {
      showToast(batchOnlyDirty
        ? 'No stale shots in this scope.'
        : 'No shots match — every shot either has no prompt or already has output.', 'warning');
      return;
    }

    setBatchDialog(null);
    setActiveOverlay('batch');

    const scopeLabel = scope === 'scene' ? `scene "${scenes.find(s => s.id === activeSceneId)?.name}"` : 'all scenes';
    showToast(`Batch started: ${candidates.length} ${type} generation${candidates.length === 1 ? '' : 's'}.`, 'info');

    // A dirtiness-selected candidate regenerates from its producing recipe,
    // not from the draft prompt — the whole point is reproducing the original
    // request with the asset's fresh material.
    const submitFor = batchOnlyDirty
      ? ({ shot }) => submitFromProducingGroup(shot, type)
      : submitForShot(type);

    const { completed, failed, cancelled, total } = await runBatchOver(
      candidates, type, submitFor,
      { label: `${type} × ${candidates.length} in ${scopeLabel}` }
    );

    if (cancelled) {
      showToast(`Batch stopped. ${completed} finished, ${failed} failed, ${total - completed - failed} skipped.`, 'warning');
    } else if (failed > 0) {
      showToast(`Batch done: ${completed} succeeded, ${failed} failed. See the Batch Manager for errors.`, 'warning');
    } else {
      showToast(`Batch complete — ${completed} ${type}${completed === 1 ? '' : 's'} generated.`, 'success');
    }
  };

  // Stops dispatching new jobs; requests already in flight are left to finish.
  const handleCancelBatch = () => {
    cancelBatchRef.current = true;
    showToast('Batch will stop after the in-flight generations finish.', 'warning');
  };

  // --- MORE TAKES, NO DIALOG -------------------------------------------------

  /**
   * The exact request a prompt group was made with, ready for
   * submitGenerationJob: reruns land in the same group. Mirrors what opening
   * the group in the generator loads, without the dialog.
   */
  const recipeArgs = (shot, type, group) => {
    const saved = group.primaryImagePaths || group.inputImagePaths || (group.imageInput ? [group.imageInput] : []);
    // Groups from before the last frame had a slot of its own carry the pair
    // as two plain inputs.
    const pair = type === 'video' && !group.lastFramePath && saved.length === 2
      && modelCapabilities('video', group.model).lastFrame === 'required';
    return {
      type,
      shotId: shot.id,
      shotName: shot.name,
      rawPrompt: group.rawPrompt ?? group.prompt ?? '',
      model: group.model || resolveShotModelSettings(type, shot).model,
      resolution: group.resolution || resolveShotModelSettings(type, shot).resolution,
      duration: group.duration || resolveShotModelSettings(type, shot).duration || videoDuration,
      primaryImagePaths: pair ? saved.slice(0, 1) : saved,
      attachTaggedImages: group.attachTaggedImages !== false,
      excludedImagePaths: group.excludedImagePaths || [],
      usePrePrompt: group.usePrePrompt !== false,
      usePostPrompt: group.usePostPrompt !== false,
      promptOverride: typeof group.promptOverride === 'string' ? group.promptOverride : null,
      ...(type === 'video' ? { lastFramePath: pair ? saved[1] : group.lastFramePath || null } : {})
    };
  };

  /** "Again": `count` more takes of one recipe, sent at once. */
  const handleGenerateAgain = (shotId, type, groupId, count = 1) => {
    const shot = freshShot(shotId);
    const group = ((type === 'image' ? shot?.imagePrompts : shot?.videoPrompts) || []).find(entry => entry.id === groupId);
    if (!shot || !group) return;
    const times = Math.max(1, Math.min(MAX_TAKES_AT_ONCE, Number(count) || 1));
    for (let i = 0; i < times; i += 1) submitGenerationJob(recipeArgs(shot, type, group));
  };

  /**
   * The composer's Generate: `count` takes of this shot from `text`, with the
   * shot's own model, size, frames and references. Exactly what a batch sends.
   */
  const handleGenerateFromComposer = (shotId, type, text, count = 1) => {
    const shot = freshShot(shotId);
    if (!shot || !String(text || '').trim()) return;
    const times = Math.max(1, Math.min(MAX_TAKES_AT_ONCE, Number(count) || 1));
    const submit = submitForShot(type);
    for (let i = 0; i < times; i += 1) submit({ shot, rawPrompt: text });
  };

  /**
   * Several shots at once: `count` takes of each, through the batch runner so
   * the provider is not hit with everything together and the Batch Manager
   * shows the progress. Each shot sends what its composer shows.
   */
  const handleGenerateForShots = async (shotIds, type, count = 1) => {
    const times = Math.max(1, Math.min(MAX_TAKES_AT_ONCE, Number(count) || 1));
    const chosen = shotIds.map(freshShot).filter(Boolean);
    const ready = chosen.filter(shot => resolveShotPrompt(shot, type).trim());
    const skipped = chosen.length - ready.length;
    if (ready.length === 0) {
      showToast(`None of those shots has a ${type} prompt or a description yet.`, 'warning');
      return;
    }
    if (skipped > 0) showToast(`${skipped} shot${skipped === 1 ? ' has' : 's have'} nothing to generate from and ${skipped === 1 ? 'was' : 'were'} left out.`, 'warning');
    const candidates = ready.flatMap(shot => Array.from({ length: times }, () => ({ shot })));
    const { failed, cancelled } = await runBatchOver(candidates, type, submitForShot(type), {
      label: `${type} × ${times} for ${ready.length} shot${ready.length === 1 ? '' : 's'}`
    });
    if (cancelled) showToast('Stopped. Generations already sent will still arrive.', 'warning');
    else if (failed > 0) showToast(`${failed} of ${candidates.length} failed. The Batch Manager has the reasons.`, 'warning');
  };

  // --- STALE REGENERATION ---------------------------------------------------

  /**
   * Regenerate from the recipe that produced the current selection — raw
   * prompt, model, exclusions and all — not from the draft prompt. Tags
   * resolve at compose time, so fresh asset text and images attach
   * automatically; the signature match lands the output in the same group and
   * refreshes its stamps, which is what clears the dirty state.
   *
   * Videos animate the CURRENT shot.selectedImage, not the recorded one.
   */
  const submitFromProducingGroup = (shot, type) => {
    const groups = type === 'image' ? shot.imagePrompts : shot.videoPrompts;
    const selected = type === 'image' ? shot.selectedImage : shot.selectedVideo;
    const group = groupForSelection(groups || [], selected);
    if (!group) {
      return Promise.resolve({ ok: false, error: 'No producing group for the current selection.' });
    }

    return submitGenerationJob({
      type,
      shotId: shot.id,
      shotName: shot.name,
      rawPrompt: group.rawPrompt ?? group.prompt ?? '',
      model: group.model,
      resolution: group.resolution,
      duration: group.duration,
      primaryImagePaths: type === 'video'
        ? videoPrimaryPaths(shot)
        : (group.primaryImagePaths || []),
      attachTaggedImages: group.attachTaggedImages !== false,
      excludedImagePaths: group.excludedImagePaths || [],
      usePrePrompt: group.usePrePrompt !== false,
      usePostPrompt: group.usePostPrompt !== false,
      promptOverride: typeof group.promptOverride === 'string' ? group.promptOverride : null
    });
  };

  /**
   * One button: stale images first, then — judged against the state those
   * regenerations produced — the stale videos. The order matters: a
   * regenerated image flips its video to dirty via the source-image rule.
   */
  const handleRegenerateStale = async (onlyShots = null) => {
    // Called with a set of shot ids, only those shots are swept (the asset
    // editor's "save and regenerate" passes the ones its save flagged).
    const only = onlyShots instanceof Set ? onlyShots : null;
    const wanted = (candidates) => (only ? candidates.filter(({ shot }) => only.has(shot.id)) : candidates);
    // The candidates name the document's own shot records; the runners read
    // each shot fresh, as a view, when its turn comes.
    const imageCandidates = wanted(dirtyImageCandidates(docRef.current));
    if (imageCandidates.length > 0) {
      showToast(`Regenerating ${imageCandidates.length} stale image${imageCandidates.length === 1 ? '' : 's'}…`, 'info');
      setActiveOverlay('batch');
      const { cancelled } = await runBatchOver(
        imageCandidates, 'image',
        ({ shot }) => submitFromProducingGroup(freshShot(shot.id) || shot, 'image'),
        { label: `stale images × ${imageCandidates.length}` }
      );
      if (cancelled) return;
    }

    // Re-derive from the freshest state: the image stage changed selections.
    const videoCandidates = wanted(dirtyVideoCandidates(docRef.current));
    if (videoCandidates.length === 0) {
      showToast(imageCandidates.length > 0 ? 'Stale images regenerated; no stale videos.' : 'Nothing is stale.', 'success');
      return;
    }
    showToast(`Now regenerating ${videoCandidates.length} stale video${videoCandidates.length === 1 ? '' : 's'}…`, 'info');
    const { completed, failed } = await runBatchOver(
      videoCandidates, 'video',
      ({ shot: staleShot }) => {
        // Read the freshest copy — the image stage may have re-selected.
        return submitFromProducingGroup(freshShot(staleShot.id) || staleShot, 'video');
      },
      { label: `stale videos × ${videoCandidates.length}` }
    );
    showToast(`Stale sweep done: ${completed} regenerated${failed ? `, ${failed} failed` : ''}.`, failed ? 'warning' : 'success');
  };

  // --- WRITE ALL PROMPTS (LLM batch) ---------------------------------------

  /** Shots with a description but no draft prompt of this type — the natural
      candidate predicate, so LLM-scripted projects that already carry drafts
      skip this stage entirely. */
  const shotsMissingPrompts = (type, scope = 'all') => shotsForScope(scope).filter(({ shot }) => {
    const field = type === 'image' ? 'draftImagePrompt' : 'draftVideoPrompt';
    return !String(shot[field] || '').trim() && String(shot.description || '').trim();
  });

  /**
   * Fill every empty draft prompt via the LLM. Stage-shaped like the
   * generation batches, but with a small fixed pool — LLM providers
   * rate-limit harder than image hosts.
   */
  const handleWriteAllPrompts = async (type, scope = 'all') => {
    const candidates = shotsMissingPrompts(type, scope);
    if (candidates.length === 0) {
      showToast(`Every shot with a description already has a ${type} prompt.`, 'info');
      return;
    }

    cancelBatchRef.current = false;
    setBatchRunner({ total: candidates.length, done: 0, type: 'prompt', label: `${type} prompts × ${candidates.length}` });
    showToast(`Writing ${candidates.length} ${type} prompt${candidates.length === 1 ? '' : 's'}…`, 'info');

    let cursor = 0;
    let completed = 0;
    let failed = 0;
    const lostTagShots = [];

    const worker = async () => {
      while (true) {
        if (cancelBatchRef.current) return;
        const index = cursor;
        cursor += 1;
        if (index >= candidates.length) return;

        const { shot } = candidates[index];
        const result = await writeShotPrompt(shot, type, { withContext: true });
        if (result.ok) {
          handleUpdateShotField(shot.id, type === 'image' ? 'draftImagePrompt' : 'draftVideoPrompt', result.text);
          if (result.lostTags.length > 0) lostTagShots.push(`${shot.name} (<${result.lostTags.join('>, <')}>)`);
          completed += 1;
        } else {
          failed += 1;
        }
        setBatchRunner(prev => (prev ? { ...prev, done: completed + failed } : prev));
      }
    };

    await Promise.all(Array.from({ length: Math.min(2, candidates.length) }, worker));

    setBatchRunner(null);
    if (cancelBatchRef.current) {
      showToast(`Stopped. ${completed} written, ${failed} failed.`, 'warning');
    } else if (failed > 0) {
      showToast(`Prompts written: ${completed}; failed: ${failed}.`, 'warning');
    } else {
      showToast(`All ${completed} ${type} prompt${completed === 1 ? '' : 's'} written.`, 'success');
    }
    if (lostTagShots.length > 0) {
      showToast(`The writer dropped tags on: ${lostTagShots.join('; ')} — check those prompts.`, 'warning');
    }
    cancelBatchRef.current = false;
  };

  // --- DREAM MODE -----------------------------------------------------------
  //
  // One continuous shot, made a clip at a time: generate, capture the clip's
  // last frame, show that frame to the LLM, let it decide what happens next,
  // animate the frame with that answer, repeat.
  //
  // Everything it touches is ordinary studio state — it creates ordinary shots
  // and queues ordinary generation jobs through submitGenerationJob — so the
  // result behaves like a hand-built sequence everywhere else in the app, and
  // nothing outside this block and DreamDialog.jsx knows dreams exist.

  const dreamLog = (text, level = 'info') => {
    setDreamRun(prev => (prev ? { ...prev, log: [...prev.log, { text, level }] } : prev));
  };

  const dreamPhase = (clip, phase) => {
    setDreamRun(prev => (prev ? { ...prev, clip, phase } : prev));
  };

  /**
   * Open a new shot immediately after `afterShotId`, already holding the frame
   * the previous clip ended on. Returns its id.
   */
  const appendDreamShot = (afterShotId, patch) => {
    const newId = `shot_dream_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    // The frame the shot opens on is a selection, not a field: it is applied
    // by its own command once the shot exists.
    const { selectedImage = null, selectedVideo = null, ...fields } = patch || {};
    const dreamShot = commands.createShot({ id: newId, name: 'Dream', ...fields });

    commit(d => {
      let placed = false;
      let scenesNext = d.scenes.map(scene => {
        const index = (scene.shots || []).findIndex(s => s.id === afterShotId);
        if (index === -1) return scene;
        placed = true;
        const shotList = [...scene.shots];
        shotList.splice(index + 1, 0, dreamShot);
        return { ...scene, shots: shotList };
      });
      // The shot we were following got deleted mid-dream — land in the active
      // scene rather than dropping the clip on the floor.
      if (!placed) {
        scenesNext = scenesNext.map(scene => (
          scene.id === activeSceneId ? { ...scene, shots: [...(scene.shots || []), dreamShot] } : scene
        ));
      }
      let next = { ...d, scenes: scenesNext };
      if (selectedImage) next = commands.selectPath(next, newId, 'image', selectedImage);
      if (selectedVideo) next = commands.selectPath(next, newId, 'video', selectedVideo);
      return next;
    });

    // A dream can add dozens of shots; leaving them all expanded buries the
    // rest of the timeline.
    setCollapsedShots(prev => ({ ...prev, [newId]: true }));
    return newId;
  };

  /**
   * Show the LLM a frame and get a clip back.
   *
   * `opening` marks the one call where the frame is the shot's own still rather
   * than something captured off a previous clip, so the model is not told to
   * continue from a clip that does not exist.
   */
  const askDreamForClip = async ({ settings, framePath, clip, total, history, opening = false }) => {
    const res = await apiFetch('/api/llm/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: activeLlm,
        model: llmModel,
        systemPrompt: settings.systemPrompt || DEFAULT_DREAM_SYSTEM_PROMPT,
        prompt: buildDreamUserMessage({
          instructions: settings.instructions,
          assetLibrary,
          history,
          clipNumber: clip,
          totalClips: total,
          hasFrame: true,
          opening,
          historyDepth: settings.historyDepth
        }),
        imagePaths: [framePath]
      })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'The LLM call failed.');
    return parseDreamReply(data.text);
  };

  /**
   * The shots a chain run will walk: the start shot and everything after it, in
   * timeline order, capped at the requested count.
   */
  const dreamChainShots = (startShotId, count) => {
    const startIndex = shots.findIndex(s => s.id === startShotId);
    if (startIndex === -1) return [];
    return shots.slice(startIndex, startIndex + Math.max(1, count));
  };

  const handleRunDream = async () => {
    const settings = dreamSettings;
    const chaining = settings.mode === 'chain';
    const startShot = shots.find(s => s.id === settings.startShotId);

    if (!startShot) {
      showToast('Pick a shot to start the dream from.', 'warning');
      return;
    }

    // Chaining can never run past the last shot — there is nothing to hand the
    // next frame to, and inventing one is the other mode's job.
    const chainShots = chaining ? dreamChainShots(startShot.id, Number(settings.iterations) || 1) : [];
    const total = chaining
      ? chainShots.length
      : Math.max(1, Math.min(60, Number(settings.iterations) || 1));

    if (chaining && total === 0) {
      showToast('There are no shots after that one to chain through.', 'warning');
      return;
    }

    const imageModelId = settings.imageModel || imageModel;
    const imageRes = settings.imageResolution || imageResolution;
    const videoModelId = settings.videoModel || videoModel;
    const videoRes = settings.videoResolution || videoResolution;
    const duration = settings.videoDuration || videoDuration;
    // The dream's own choice, falling back to the project switch.
    const attachTags = dreamAttachesTags(settings, attachTagsForVideos);

    dreamCancelRef.current = false;
    setDreamRun({ active: true, total, clip: 1, completed: 0, phase: 'starting', log: [], stopped: false, failed: false });

    // What the LLM is told it has already dreamt.
    const history = [];
    let shotId = startShot.id;
    let shotName = startShot.name || 'Shot';
    let currentImage = startShot.selectedImage;
    let currentVideo = startShot.selectedVideo;
    let currentVideoPrompt = resolveShotPrompt(startShot, 'video');
    let previousVideo = null;
    let failure = null;

    try {
      for (let clip = 1; clip <= total; clip++) {
        if (dreamCancelRef.current) break;

        if (clip > 1) {
          dreamPhase(clip, 'capturing the last frame');
          const framePath = await captureLastFrame(previousVideo);
          // A captured frame knows what it was captured from.
          addToLibrary({
            path: framePath,
            kind: 'image',
            name: `Dream frame ${clip - 1}`,
            notes: `Dream clip ${clip - 1} — final frame`,
            origin: { type: 'captured', sourceMediaId: mediaByPath(docRef.current, previousVideo)?.id || null }
          });

          if (dreamCancelRef.current) break;

          if (chaining) {
            // Nothing is written here: the shot keeps the prompt it already has
            // and only its opening still is replaced by the frame we captured.
            const nextShot = chainShots[clip - 1];
            shotId = nextShot.id;
            shotName = nextShot.name || `Shot ${clip}`;
            currentVideoPrompt = resolveShotPrompt(nextShot, 'video');
            if (!currentVideoPrompt.trim()) {
              throw new Error(`${shotName} has no video prompt or description of its own to chain from.`);
            }
            handleUpdateShotField(shotId, 'selectedImage', framePath);
            history.push(nextShot.description || currentVideoPrompt);
            dreamLog(`${clip}. ${shotName} — continuing from the previous frame`);
          } else {
            dreamPhase(clip, 'asking the LLM what happens next');
            const next = await askDreamForClip({ settings, framePath, clip, total, history });

            shotName = dreamShotName(clip);
            shotId = appendDreamShot(shotId, {
              name: shotName,
              description: next.description,
              draftVideoPrompt: next.videoPrompt,
              selectedImage: framePath,
              videoModel: videoModelId,
              videoResolution: videoRes,
              videoDuration: duration
            });
            currentVideoPrompt = next.videoPrompt;
            history.push(next.description || next.videoPrompt);
            dreamLog(`${clip}. ${next.description || next.videoPrompt.slice(0, 100)}`);
          }

          currentImage = framePath;
          currentVideo = null;
        }

        if (dreamCancelRef.current) break;

        // --- opening shot only: fill in whatever it is missing ---------------
        // Everything after clip 1 arrives with a still already captured off the
        // previous clip, so none of this can apply to it.

        // No still and no clip: draw one from whatever the shot has written.
        if (!currentImage && !currentVideo) {
          const openingPrompt = resolveShotPrompt(startShot, 'image');
          if (!openingPrompt.trim()) {
            throw new Error(`${shotName} has no image, and no description to generate one from.`);
          }
          dreamPhase(clip, 'generating the opening image');
          const result = await submitGenerationJob({
            type: 'image',
            shotId,
            shotName,
            rawPrompt: openingPrompt,
            model: imageModelId,
            resolution: imageRes,
            primaryImagePaths: shotReferencePaths(startShot),
            attachTaggedImages: attachTagsForImages
          });
          if (!result?.ok) throw new Error(result?.error || 'The opening image failed to generate.');
          currentImage = result.path;
          dreamLog('1. opening image ready');
        }

        // A still but nothing written to animate it with. This is the common
        // way in — a frame grabbed off another clip, dropped on an empty shot —
        // so read the image and write the opening clip rather than refusing.
        if (clip === 1 && !currentVideo && !currentVideoPrompt.trim()) {
          if (!currentImage) {
            throw new Error(`${shotName} has nothing to start from — give it an image or a description.`);
          }
          dreamPhase(1, 'writing the opening clip from the image');
          const opening = await askDreamForClip({
            settings, framePath: currentImage, clip: 1, total, history: [], opening: true
          });
          currentVideoPrompt = opening.videoPrompt;
          // Write them onto the shot so the run leaves a shot you can re-roll
          // by hand, exactly like every shot the invent mode creates.
          handleUpdateShotField(shotId, 'draftVideoPrompt', opening.videoPrompt);
          if (opening.description && !String(startShot.description || '').trim()) {
            handleUpdateShotField(shotId, 'description', opening.description);
          }
          dreamLog(`1. ${opening.description || opening.videoPrompt.slice(0, 100)}`);
        }

        if (clip === 1) {
          history.push(startShot.description || currentVideoPrompt || '');
        }

        if (!currentVideo) {
          if (!String(currentVideoPrompt || '').trim()) {
            throw new Error(`${shotName} has no video prompt to work from.`);
          }
          dreamPhase(clip, 'generating the clip');
          const result = await submitGenerationJob({
            type: 'video',
            shotId,
            shotName,
            rawPrompt: currentVideoPrompt,
            model: videoModelId,
            resolution: videoRes,
            duration,
            primaryImagePaths: currentImage ? [currentImage] : [],
            attachTaggedImages: attachTags
          });
          if (!result?.ok) throw new Error(result?.error || 'The clip failed to generate.');
          currentVideo = result.path;
        } else {
          dreamLog(`${clip}. reusing ${shotName}'s existing clip`);
        }

        previousVideo = currentVideo;
        setDreamRun(prev => (prev ? { ...prev, completed: clip } : prev));
      }
    } catch (error) {
      console.error('Dream failed:', error);
      failure = error.message || String(error);
      dreamLog(`Stopped: ${failure}`, 'error');
    }

    const stopped = dreamCancelRef.current;
    setDreamRun(prev => (prev ? { ...prev, active: false, phase: '', stopped, failed: Boolean(failure) } : prev));
    dreamCancelRef.current = false;

    // No explicit save: this closure captured `scenes` as they were before the
    // dream added anything, so writing them here would overwrite the run. The
    // debounced autosave already fired on every clip.

    if (failure) {
      showToast(`Dream ended early: ${failure}`, 'error');
    } else if (stopped) {
      showToast('Dream stopped. Everything generated so far is in your shot list.', 'warning');
    } else {
      showToast(`Dream complete — ${total} clip${total === 1 ? '' : 's'}.`, 'success');
    }
  };

  const handleStopDream = () => {
    dreamCancelRef.current = true;
    dreamLog('Stopping after the clip in flight…', 'info');
    showToast('Dream will stop once the current clip finishes.', 'warning');
  };

  // --- ASSET LIBRARY --------------------------------------------------------

  const openAssetEditor = (asset = null) => {
    setAssetEditor(asset
      ? { ...asset, images: [...(asset.images || [])], inputImages: assetInputImages(asset) }
      : {
        tag: '', type: 'character', name: '', description: '',
        images: [], primaryImage: null, inputImages: [],
        imagePrompt: '', imageModel: null, imageResolution: null,
        applyGlobalPrompts: false
      });
  };

  /** The model the asset editor will generate with, and how many refs it takes. */
  const assetEditorModel = (draft) => resolveAssetModelSettings(draft || {}).model;
  const assetRefCapacity = (draft) => refImageCapacity('image', assetEditorModel(draft));

  /**
   * Toggle one of an asset's reference images in or out of the set sent with
   * the next generation, refusing to overfill the model.
   */
  const toggleAssetInputImage = (imagePath) => {
    setAssetEditor(prev => {
      if (!prev) return prev;
      const selected = assetInputImages(prev);
      if (selected.includes(imagePath)) {
        return { ...prev, inputImages: selected.filter(p => p !== imagePath) };
      }
      const capacity = assetRefCapacity(prev);
      // A model with no image inputs must not block the choice — the panel says
      // the ticks are kept for when you switch models, so it has to keep them.
      if (capacity <= 0) {
        return { ...prev, inputImages: [...selected, imagePath] };
      }
      if (selected.length >= capacity) {
        showToast(`This model accepts up to ${capacity} reference image${capacity === 1 ? '' : 's'}. Deselect one first.`, 'warning');
        return { ...prev, inputImages: selected };
      }
      return { ...prev, inputImages: [...selected, imagePath] };
    });
  };

  /** The asset editor's prompt, falling back to one derived from the description. */
  const effectiveAssetPrompt = (draft) => (
    draft?.imagePrompt?.trim() ? draft.imagePrompt : defaultAssetPrompt(draft, promptSettings)
  );

  /**
   * Compose an asset's generation prompt. Other assets' <Tag>s resolve the way
   * they do in a shot — an environment can reference a character, and drags
   * that character's images along. The asset's *own* tag is handled first and
   * differently: it becomes the asset's name (and, in a hand-written prompt,
   * its description) as plain text, and never pulls in images — the ticked
   * inputs above are the user's explicit answer to that. Left to the composer
   * it would either recurse (<Ralph> inside Ralph) or, excluded from the
   * library as it used to be, go out to the model as a literal "<Ralph>" and
   * be flagged as an undefined tag.
   */
  const buildAssetPrompt = (draft) => {
    const others = assetLibrary.filter(a => a.id !== draft.id);
    const modelId = assetEditorModel(draft);
    const self = { ...draft, tag: String(draft.tag || '').trim().replace(/^<|>$/g, '') };
    const rawPrompt = effectiveAssetPrompt(draft);
    // A written prompt wants the whole subject where its tag sits; the fallback
    // prompt is already built from the description, so there the tag is only
    // the name — expanding it would repeat the description inside itself.
    const selfText = draft.imagePrompt?.trim() ? assetPromptText(self) : (self.name || self.tag);
    const selfScan = self.tag ? scanPromptTags(rawPrompt, [self]) : { occurrences: [] };
    const prompt = renderPromptTags(rawPrompt, selfScan.occurrences, occurrence => (occurrence.asset ? selfText : null));
    // Only images still in the asset's pool can be sent — one deleted from the
    // grid must not keep riding along invisibly in the saved selection.
    const pool = draft.images || [];
    const picked = assetInputImages(draft).filter(p => pool.includes(p));

    // Three-way, because reference art and film frames want opposite treatment.
    // 'asset' is the default: the dedicated asset pre/post, which is usually
    // neutral. 'image' borrows the film's own grade language, which is only
    // right when you want the reference to match the look. 'none' sends the
    // prompt bare.
    const wrap = draft.promptWrap || (draft.applyGlobalPrompts ? 'image' : 'asset');
    const wraps = {
      none: ['', ''],
      image: [prePrompt, postPrompt],
      asset: [assetPrePrompt, assetPostPrompt]
    }[wrap] || ['', ''];

    return composeGenerationPrompt({
      prompt,
      prePrompt: wraps[0],
      postPrompt: wraps[1],
      assetLibrary: others,
      primaryImagePaths: picked,
      attachTaggedImages: true,
      type: 'image',
      modelId
    });
  };

  /**
   * Stamp an asset as edited in a way *shots can see* — tag, name, description
   * or primary image. The stamp is what dirty-shot detection (Phase C) compares
   * against each generation's recorded snapshot, so it must NOT move on edits
   * that only affect the asset's own artwork generation (inputImages, models,
   * promptWrap): those would flag every shot for changes no shot can observe.
   */
  //
  // In the document this is the look's revision, a counter, and the commands
  // in project/commands.js move it: `upsertAsset`, `addLookImage`, `setPrimary`
  // and the rest each compare what a shot could see before and after.

  /**
   * Attach a freshly generated image to one look of an asset (its default when
   * none is named), in the library and the open editor. The first image of an
   * empty look becomes its primary.
   */
  const attachImageToAsset = (assetId, imagePath, lookId = null) => {
    commit(d => {
      const target = lookId || lookFor(d, assetId)?.id;
      if (!target) return d;
      const filed = commands.ensureMedia(d, { path: imagePath, kind: 'image' });
      return commands.addLookImage(filed.state, assetId, target, filed.mediaId);
    });
    // Keep the editor in sync if it is still open on this asset and look.
    setAssetEditor(prev => {
      if (!prev || prev.id !== assetId) return prev;
      if (lookId && prev.lookId && prev.lookId !== lookId) return prev;
      return {
        ...prev,
        images: [...(prev.images || []), imagePath],
        primaryImage: prev.primaryImage || imagePath
      };
    });
  };

  /** Generate one reference image for a saved asset. Resolves, never rejects. */
  const generateAssetImage = async (asset, promptOverride = null) => {
    const resolvedAsset = resolveAssetModelSettings(asset);
    const model = resolvedAsset.model;
    const resolution = resolvedAsset.resolution || imageResolution;
    const composed = promptOverride
      ? buildAssetPrompt({ ...asset, imagePrompt: promptOverride })
      : buildAssetPrompt(asset);

    if (!composed.prompt.trim()) {
      return { ok: false, error: 'No prompt or description to generate from.' };
    }

    const jobId = openJob({
      kind: 'image',
      label: `Asset <${asset.tag}>`,
      target: { assetId: asset.id, lookId: asset.lookId ?? null },
      request: {
        model,
        providerFamily: parseModelId(model).family || getImageModel(model)?.provider || null,
        prompt: composed.prompt,
        settings: { jobType: 'image', resolution, taggedAssets: composed.taggedAssets.map(a => a.tag) }
      }
    });

    // How the finished image is filed. The board indexes everything the
    // resolver can auto-attach, so a generated asset image registers itself —
    // kinded, tagged, and at the back of the board. Being in the look's pool
    // is what links it to the asset. Shot outputs deliberately do not
    // register (they would flood the board with takes); the gallery's "Add to
    // ref board" action covers those. The prompt it was made with is kept on
    // the file, since asset artwork has no take to carry a recipe.
    const filing = {
      assetId: asset.id,
      lookId: asset.lookId ?? null,
      name: `${asset.name || asset.tag} ${(asset.images || []).length + 1}`,
      notes: composed.prompt,
      reference: {
        kind: KIND_BY_ASSET_TYPE[asset.type] || 'other',
        tags: asset.tag ? [asset.tag] : []
      }
    };

    setLoadingStates(prev => ({ ...prev, [`asset_gen_${asset.id}`]: true }));
    beginLiveJob(jobId);
    try {
      const res = await apiFetch(`/api/image/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: model,
          // A custom path may declare its host as `fal:` / `higgsfield:`;
          // a catalog model carries its provider in the catalog itself.
          providerFamily: parseModelId(model).family || getImageModel(model)?.provider || null,
          prompt: composed.prompt,
          resolution,
          inputImagePaths: composed.inputImagePaths,
          safetyChecker: atlasSafetyChecker,
          destination: assetDestination(asset),
          ...ledgerFields(jobId, { asset: filing })
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Image API request failed');

      addToLibrary({
        path: data.filePath,
        kind: 'image',
        name: filing.name,
        notes: filing.notes,
        origin: { type: 'generated', note: 'asset artwork' },
        reference: { ...filing.reference, position: 'end' }
      });
      attachImageToAsset(asset.id, data.filePath, asset.lookId || null);

      patchJob(jobId, { status: 'completed', outputPath: data.filePath, provider: data.provider || null });
      return { ok: true, path: data.filePath };
    } catch (err) {
      console.error(err);
      patchJob(jobId, { status: 'failed', error: err.message });
      return { ok: false, error: err.message };
    } finally {
      endLiveJob(jobId);
      setLoadingStates(prev => ({ ...prev, [`asset_gen_${asset.id}`]: false }));
    }
  };

  const handleGenerateAssetImage = async () => {
    if (!assetEditor) return;
    if (!effectiveAssetPrompt(assetEditor).trim()) {
      showToast('Add a description or a prompt before generating.', 'warning');
      return;
    }
    // The job outlives the editor, so the asset needs a committed id first.
    const saved = commitAssetDraft();
    if (!saved) return;

    const result = await generateAssetImage(saved);
    showToast(
      result.ok ? `New reference generated for <${saved.tag}>.` : `Asset generation failed: ${result.error}`,
      result.ok ? 'success' : 'error'
    );
  };

  /**
   * Everything the script says about an asset.
   *
   * Script-imported assets often carry a one-line description, but the shots
   * that reference them are full of usable detail. Feeding those lines to the
   * LLM is what lets it fill the gaps instead of padding with invention.
   */
  const gatherAssetContext = (asset) => {
    const tagKey = normalizeTag(asset.tag);
    const nameNeedle = (asset.name || '').trim().toLowerCase();
    const lines = [];

    scenes.forEach(scene => (scene.shots || []).forEach(shot => {
      const fields = [shot.setup, shot.description, shot.dialogue, shot.notes, shot.draftImagePrompt, shot.draftVideoPrompt];
      const blob = fields.filter(Boolean).join('\n');
      if (!blob) return;

      const taggedHere = extractTags(blob).some(t => normalizeTag(t) === tagKey);
      const namedHere = nameNeedle.length > 2 && blob.toLowerCase().includes(nameNeedle);
      if (!taggedHere && !namedHere) return;

      const detail = [shot.setup, shot.description, shot.notes].filter(Boolean).join(' ');
      if (detail) lines.push(`- [${scene.name} / ${shot.name}] ${detail}`);
    }));

    // How many lines is a settings slot now — more is more faithful and more
    // expensive, and 12 was only ever a guess baked into the source.
    return lines.slice(0, promptNumber(promptSettings, 'assetContextLimit'));
  };

  /**
   * Ask the LLM for a reference-image prompt (and a fuller description).
   * Prefers JSON, but a plain-text reply is treated as the prompt so a chatty
   * model still produces something usable.
   */
  const writeAssetPromptWithLlm = async (asset) => {
    const context = gatherAssetContext(asset);
    const styleHint = [prePrompt, postPrompt].filter(Boolean).join(' … ');

    const systemPrompt = promptText(promptSettings, 'assetWriterSystem');

    // Tags the user put in the asset's own description are deliberate —
    // "dozens of girls identical to <EGirl>" — and the only way the written
    // prompt ends up carrying EGirl's description and images is if the tag
    // survives the rewrite, the same rule the shot writer works under. Script
    // lines are not a source: they name whatever shares a shot with this
    // subject, and reference art wants the subject alone. The asset's own tag
    // is left out too; a subject need not point at itself.
    const ownTag = normalizeTag(asset.tag);
    const keptTags = extractTags(asset.description || '').filter(tag => normalizeTag(tag) !== ownTag);
    const tagSource = keptTags.map(tag => `<${tag}>`).join(' ');
    const tagRule = tagPreservationRule(tagSource);

    const template = promptText(promptSettings, 'assetWriterUser');
    let userPrompt = fillTemplate(template, {
      type: asset.type || 'character',
      tag: asset.tag || '',
      name: asset.name || asset.tag,
      description: asset.description?.trim() || '(none — infer it)',
      context: context.length > 0
        ? `\nScript lines referencing this subject:\n${context.join('\n')}`
        : '\n(This subject is not referenced in any shot yet — work from the name and description alone.)',
      styleHint: styleHint
        ? `\nProject look, for tone only — do NOT copy this into the reference prompt: ${styleHint}`
        : '',
      tags: tagRule
    });
    // A template saved before {tags} existed still gets the rule.
    if (tagRule && !template.includes('{tags}')) userPrompt = `${userPrompt}\n\n${tagRule}`;

    const res = await apiFetch(`/api/llm/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: activeLlm, model: llmModel, systemPrompt, prompt: userPrompt })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Prompt generation failed');

    const text = (data.text || '').trim();
    // An instruction is not a guarantee: a tag the writer paraphrased away is
    // reported, because losing it is invisible until the art comes back
    // without the character in it.
    const result = (imagePrompt, description) => ({
      description, imagePrompt, lostTags: droppedTags(tagSource, imagePrompt)
    });
    try {
      const parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
      if (parsed.imagePrompt) return result(parsed.imagePrompt, parsed.description || '');
    } catch {
      // Not JSON — fall through and use the raw reply.
    }
    return result(text, '');
  };

  const handleAutoWriteAssetPrompt = async () => {
    if (!assetEditor) return;
    setLoadingStates(prev => ({ ...prev, asset_llm: true }));
    try {
      const { description, imagePrompt, lostTags } = await writeAssetPromptWithLlm(assetEditor);
      setAssetEditor(prev => (prev ? {
        ...prev,
        imagePrompt,
        // Only fill an empty description — never overwrite what you wrote.
        description: prev.description?.trim() ? prev.description : (description || prev.description)
      } : prev));
      const used = gatherAssetContext(assetEditor).length;
      showToast(`Reference prompt written${used ? ` from ${used} script reference${used === 1 ? '' : 's'}` : ''}.`, 'success');
      if (lostTags.length > 0) {
        showToast(`The writer dropped <${lostTags.join('>, <')}> from the prompt — put ${lostTags.length === 1 ? 'it' : 'them'} back or that asset's description and images will not travel.`, 'warning');
      }
    } catch (err) {
      console.error(err);
      showToast(`Prompt failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, asset_llm: false }));
    }
  };

  // --- BATCH ASSET GENERATION ------------------------------------------------
  // Runs strictly one asset at a time: write the prompt, generate, next. Each
  // asset's LLM pass can see assets generated before it, and serial execution
  // keeps both the LLM and image providers well inside rate limits.

  const assetBatchCandidates = (onlyMissing) => assetLibrary.filter(asset => (
    onlyMissing ? (asset.images || []).length === 0 : true
  ));

  const handleRunAssetBatch = async () => {
    if (!assetBatchDialog) return;
    const { onlyMissing, useLlm, rewriteExisting } = assetBatchDialog;
    const candidates = assetBatchCandidates(onlyMissing);

    if (candidates.length === 0) {
      showToast('No assets match — every asset already has an image.', 'warning');
      return;
    }

    setAssetBatchDialog(null);
    cancelBatchRef.current = false;
    setBatchRunner({ total: candidates.length, done: 0, type: 'image', label: `assets × ${candidates.length}` });
    showToast(`Generating ${candidates.length} asset reference${candidates.length === 1 ? '' : 's'}, one at a time.`, 'info');

    let completed = 0;
    let failed = 0;

    for (const candidate of candidates) {
      if (cancelBatchRef.current) break;

      // Re-read from the library so this asset sees edits made by earlier steps.
      let asset = assetLibrary.find(a => a.id === candidate.id) || candidate;
      let promptOverride = null;

      const needsPrompt = rewriteExisting || !asset.imagePrompt?.trim();
      if (useLlm && needsPrompt) {
        try {
          const { description, imagePrompt, lostTags } = await writeAssetPromptWithLlm(asset);
          if (lostTags.length > 0) {
            showToast(`<${asset.tag}>: the writer dropped <${lostTags.join('>, <')}> — that asset's description and images will not travel.`, 'warning');
          }
          promptOverride = imagePrompt;
          const filledDescription = asset.description?.trim() ? asset.description : (description || asset.description);
          const descriptionChanged = (filledDescription || '') !== (asset.description || '');
          asset = { ...asset, imagePrompt, description: filledDescription };
          // The artwork prompt belongs to the look and moves nothing a shot
          // sees. The description does when the look has no short one of its
          // own, and `updateAsset` works that out.
          commit(d => {
            const described = descriptionChanged
              ? commands.updateAsset(d, asset.id, { description: filledDescription })
              : d;
            const lookId = asset.lookId || lookFor(described, asset.id)?.id;
            return lookId ? commands.updateLook(described, asset.id, lookId, { prompt: imagePrompt }) : described;
          });
        } catch (err) {
          console.error(err);
          showToast(`<${asset.tag}>: prompt failed (${err.message}) — using the auto-built one.`, 'warning');
        }
      }

      if (cancelBatchRef.current) break;

      const result = await generateAssetImage(asset, promptOverride);
      if (result.ok) completed += 1; else failed += 1;
      setBatchRunner(prev => (prev ? { ...prev, done: completed + failed } : prev));
    }

    setBatchRunner(null);
    if (cancelBatchRef.current) {
      showToast(`Stopped. ${completed} generated, ${failed} failed, ${candidates.length - completed - failed} skipped.`, 'warning');
    } else if (failed > 0) {
      showToast(`Done: ${completed} generated, ${failed} failed. See the Batch Manager.`, 'warning');
    } else {
      showToast(`All ${completed} asset reference${completed === 1 ? '' : 's'} generated.`, 'success');
    }
    cancelBatchRef.current = false;
  };

  /**
   * Validate the editor draft and write it into the library.
   * Returns the saved record (so callers have its id), or null if invalid.
   */
  const commitAssetDraft = () => {
    if (!assetEditor) return null;
    const tag = (assetEditor.tag || '').trim().replace(/^<|>$/g, '');
    if (!tag) {
      showToast('An asset needs a tag — that is what you type between < > in a prompt.', 'warning');
      return null;
    }
    if (/[^A-Za-z0-9 _-]/.test(tag)) {
      showToast('Tags may only contain letters, digits, spaces, hyphens and underscores.', 'warning');
      return null;
    }
    const clash = assetLibrary.find(a => normalizeTag(a.tag) === normalizeTag(tag) && a.id !== assetEditor.id);
    if (clash) {
      showToast(`Tag <${tag}> is already used by "${clash.name || clash.tag}".`, 'warning');
      return null;
    }

    const assetId = assetEditor.id || commands.newId(docRef.current, 'asset');
    // The editor's draft is flat: the asset's own fields and the fields of the
    // one look it was opened on, side by side. `upsertAsset` puts each where it
    // belongs, files the image paths as media, and moves the look's revision
    // only when something a shot can *see* moved — the tag, the name, the
    // text a tag expands to, the image set, the primary, the ticks. Rewriting
    // the full description to get better reference art is not a reason to
    // flag every shot, so long as the in-shot line is unchanged; it still
    // counts when there is no short one, because then shots really did change.
    // (`normalizeAssetDraft` is shared with the impact preview, so what the
    // editor said a save would do is what this save does.)
    commit(d => commands.upsertAsset(d, { ...normalizeAssetDraft(assetEditor), id: assetId }));

    // Read it back as the editor and the generators see it: flattened with
    // the look that was being edited.
    const saved = docRef.current.assetLibrary.find(a => a.id === assetId);
    if (!saved) return null;
    const look = (saved.looks || []).find(entry => entry.id === assetEditor.lookId) || null;
    const record = assetView(docRef.current, saved, look);

    // An asset built from a board selection links back to those references, so
    // the board can show which asset each one belongs to and the two never
    // drift into being separate copies of the same file.
    if (assetEditor.linkedReferenceIds?.length) {
      handleUpdateReferences(assetEditor.linkedReferenceIds, { assetId: record.id });
    }
    // Carry the id back so repeat generations update this asset instead of forking a new one.
    setAssetEditor(prev => (prev ? {
      ...prev, ...record, images: [...record.images], inputImages: [...record.inputImages], linkedReferenceIds: undefined
    } : prev));
    return record;
  };

  /**
   * Save the asset in the editor and close it.
   *
   * `followUp` is what to do about the shots the save flags: nothing (their
   * takes are kept as they are, stale badge and all), `'show'` them in the
   * timeline, or `'regenerate'` them. The shots are the ones the editor's
   * impact notice listed, worked out again here against the document as it is
   * at the click.
   */
  const handleSaveAsset = (followUp = null) => {
    const flagged = followUp === 'show' || followUp === 'regenerate'
      ? assetSaveImpact(docRef.current, assetEditor || {}).shots
      : [];
    const saved = commitAssetDraft();
    if (!saved) return;
    setAssetEditor(null);

    if (flagged.length === 0) {
      showToast(`Asset <${saved.tag}> saved.`, 'success');
      return;
    }
    const count = `${flagged.length} shot${flagged.length === 1 ? '' : 's'}`;
    if (followUp === 'regenerate') {
      showToast(`Asset <${saved.tag}> saved. Regenerating ${count}.`, 'info');
      handleRegenerateStale(new Set(flagged.map(entry => entry.shotId)));
      return;
    }
    // Show them: the timeline, on a scene that has one, filtered to stale shots.
    const ids = new Set(flagged.map(entry => entry.shotId));
    const inActive = scenesRef.current.find(scene => scene.id === activeSceneId)?.shots?.some(shot => ids.has(shot.id));
    if (!inActive) {
      const scene = scenesRef.current.find(candidate => (candidate.shots || []).some(shot => ids.has(shot.id)));
      if (scene) setActiveSceneId(scene.id);
    }
    setShowOnlyStale(true);
    setActiveOverlay(null);
    showToast(`Asset <${saved.tag}> saved. ${count} now stale; the timeline is showing stale shots only.`, 'info');
  };

  // --- looks ---------------------------------------------------------------
  //
  // An asset has one identity and one or more looks. The editor works on one
  // look at a time; these move between them. Moving always saves the look on
  // screen first, so there is never an unsaved look behind a tab.

  /** Open one look of a saved asset in the editor. */
  const openAssetLook = (assetId, lookId) => {
    const asset = docRef.current.assetLibrary.find(a => a.id === assetId);
    const look = (asset?.looks || []).find(entry => entry.id === lookId)
      || (asset?.looks || []).find(entry => entry.id === asset.defaultLookId);
    if (!asset || !look) return;
    const record = assetView(docRef.current, asset, look);
    setAssetEditor({ ...record, images: [...record.images], inputImages: assetInputImages(record) });
  };

  const handleSwitchLook = (lookId) => {
    if (!assetEditor || lookId === assetEditor.lookId) return;
    const saved = commitAssetDraft();
    if (saved) openAssetLook(saved.id, lookId);
  };

  /** Start another look as a copy of the one on screen: same text, same images, its own revision. */
  const handleAddLook = () => {
    const saved = commitAssetDraft();
    if (!saved) return;
    const asset = docRef.current.assetLibrary.find(a => a.id === saved.id);
    const name = nextLookName(asset);
    const lookId = commands.newId(docRef.current, 'look');
    commit(d => commands.addLook(d, saved.id, { id: lookId, name, copyFrom: saved.lookId }));
    openAssetLook(saved.id, lookId);
    showToast(`Added "${name}" to <${saved.tag}> as a copy of "${saved.lookName}". Shots keep the look they had; pick this one per shot in the Generate dialog.`, 'info');
  };

  const handleMakeDefaultLook = () => {
    const saved = commitAssetDraft();
    if (!saved) return;
    const flagged = defaultLookImpact(docRef.current, saved.id, saved.lookId);
    commit(d => commands.setDefaultLook(d, saved.id, saved.lookId));
    showToast(
      `"${saved.lookName}" is now what a bare <${saved.tag}> means.`
      + (flagged.length > 0 ? ` ${flagged.length} shot${flagged.length === 1 ? '' : 's'} made with the old default ${flagged.length === 1 ? 'is' : 'are'} now stale.` : ''),
      flagged.length > 0 ? 'warning' : 'success'
    );
  };

  const handleDeleteLook = () => {
    const asset = editorAssetRecord;
    const look = (asset?.looks || []).find(entry => entry.id === assetEditor?.lookId);
    if (!asset || !look || asset.looks.length <= 1) return;
    const users = lookUsage(docRef.current, asset.id)[look.id] || [];
    const bound = users.filter(entry => entry.bound).length;
    if (!window.confirm(
      `Delete the look "${look.name}" of <${asset.tag}>?`
      + (bound > 0 ? `\n\n${bound} shot${bound === 1 ? '' : 's'} chose it and will go back to the default look.` : '')
      + '\n\nIts image files stay in the library.'
    )) return;
    const flagged = deleteLookImpact(docRef.current, asset.id, look.id);
    commit(d => commands.deleteLook(d, asset.id, look.id));
    openAssetLook(asset.id, null);
    showToast(
      `Deleted the look "${look.name}".`
      + (flagged.length > 0 ? ` ${flagged.length} shot${flagged.length === 1 ? '' : 's'} that used it ${flagged.length === 1 ? 'is' : 'are'} now stale.` : ''),
      'warning'
    );
  };

  /** Bind a shot to one look of an asset (null: the asset's default). */
  const handleSetShotLook = (shotId, assetId, lookId) => {
    const asset = docRef.current.assetLibrary.find(a => a.id === assetId);
    const kinds = shotLookImpact(docRef.current, shotId, assetId, lookId);
    saveProjectState(commit(d => commands.setShotAssetLook(d, shotId, assetId, lookId)));
    const look = (asset?.looks || []).find(entry => entry.id === (lookId || asset?.defaultLookId));
    if (kinds.length > 0) {
      showToast(`This shot now uses "${look?.name || 'Default'}" for <${asset?.tag}>. Its current ${kinds.join(' and ')} ${kinds.length === 1 ? 'was' : 'were'} made with the other look and ${kinds.length === 1 ? 'is' : 'are'} marked stale.`, 'info');
    }
  };

  const handleDeleteAssetEntry = (assetId) => {
    const asset = assetLibrary.find(a => a.id === assetId);
    commit(d => commands.deleteAsset(d, assetId));
    showToast(`Asset <${asset?.tag || '?'}> deleted. Prompts still referencing it will send the literal tag.`, 'warning');
  };

  const handleAssetImageUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !assetEditor) return;

    setLoadingStates(prev => ({ ...prev, asset_upload: true }));
    try {
      const paths = await Promise.all(files.map(async (file) => {
        const formData = new FormData();
        formData.append('file', file);
        const res = await apiFetch(`/api/upload`, { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Upload failed');
        return data.filePath;
      }));

      setAssetEditor(prev => ({
        ...prev,
        images: [...(prev.images || []), ...paths],
        primaryImage: prev.primaryImage || paths[0]
      }));
      showToast(`${paths.length} image${paths.length === 1 ? '' : 's'} added to asset.`, 'success');
    } catch (err) {
      console.error(err);
      showToast(`Upload failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, asset_upload: false }));
    }
  };

  /**
   * Insert <Tag> at the caret in the generation modal prompt.
   *
   * No decoration: a tag is highlighted wherever it appears, whether it was
   * typed or inserted, because it is the text itself that is special.
   */
  const appendAssetTagToModalPrompt = (tag) => {
    insertIntoModalPrompt(`<${tag}>`, { decorate: false, joiner: ' ' });
  };

  // --- PROJECTS -------------------------------------------------------------

  const fetchProject = async () => {
    try {
      if (isStatic()) {
        const name = projectFs.getActiveName();
        setProject({
          path: name,
          name: name || 'No project folder',
          workingFolder: name || '',
          isLegacy: false,
          needsFolder: !name,
          recent: (await projectFs.listRecentProjects()).map(entry => ({
            path: entry.name, name: entry.name, handle: entry.handle, lastOpened: entry.lastOpened
          }))
        });
        return;
      }
      const res = await apiFetch(`/api/project`);
      if (res.ok) setProject(await res.json());
    } catch (err) {
      console.error(err);
    }
  };

  /** Static build: adopt a folder from the picker or the recents list. */
  const adoptStaticProject = async (handle = null) => {
    // Whatever is on screen right now and has never been written anywhere.
    // Since the app opens without a folder, this is the normal way a project
    // starts: poke around, make something, then say where it lives.
    const unsavedWork = !projectFs.getActiveHandle() && (
      scenes.length > 0 || imageGallery.length > 0 || videoGallery.length > 0 || assetLibrary.length > 0
    );

    setLoadingStates(prev => ({ ...prev, project: true }));
    try {
      const result = handle
        ? await projectFs.openRecentProject(handle)
        : await projectFs.pickProjectFolder();

      projectFs.clearAssetUrlCache(); // old blob: URLs point at the previous folder
      const state = await projectFs.readProjectState();

      if (!state) {
        // An empty folder becomes the home of what is already open, rather
        // than resetting it — otherwise picking a folder late would throw away
        // the very work that made you pick one.
        await projectFs.writeProjectState(buildStatePayload());
      } else if (unsavedWork && !window.confirm(
        `"${result.name}" already holds a project. Opening it replaces what you have on screen, ` +
        `which has never been saved. Open it anyway?`
      )) {
        // Backing out has to un-adopt the folder as well, or autosave would
        // quietly write the scratch work over the project we just declined.
        await projectFs.clearActiveProject();
        showToast('Kept what you had. Pick an empty folder to save it into.', 'info');
        return;
      } else {
        adoptLoadedFile(state);
      }

      await fetchProject();
      setNeedsFolderPermission(false);
      setFolderNoticeDismissed(false);
      setActiveOverlay(null);
      showToast(`Project folder "${result.name}" ready.`, 'success');
    } catch (err) {
      console.error(err);
      // Cancelling the OS picker is not an error worth shouting about.
      if (err.name !== 'AbortError') showToast(err.message, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, project: false }));
    }
  };

  /** Re-grant access to the folder remembered from last session. */
  const handleReconnectFolder = async () => {
    try {
      if (await projectFs.reconnectProject()) {
        const state = await projectFs.readProjectState();
        // Nothing was saved while the folder was out of reach, so anything on
        // screen would vanish under the project we are about to load.
        if (state && scenes.length > 0 && !window.confirm(
          `Loading "${projectFs.getActiveName()}" replaces what you have on screen, which has not been saved. Continue?`
        )) return;

        setNeedsFolderPermission(false);
        projectFs.clearAssetUrlCache();
        if (state) applyLoadedState(state);
        await fetchProject();
        showToast('Project folder reconnected.', 'success');
      } else {
        showToast('Permission declined.', 'warning');
      }
    } catch (err) {
      console.error(err);
      showToast(err.message, 'error');
    }
  };

  /** Ask the backend to open a native Windows dialog. Returns a path or null. */
  const browseForPath = async (mode, defaultName = '') => {
    setLoadingStates(prev => ({ ...prev, browse: true }));
    try {
      const res = await apiFetch(`/api/project/browse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, defaultName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Picker failed');
      return data.path;
    } catch (err) {
      console.error(err);
      showToast(err.message, 'error');
      return null;
    } finally {
      setLoadingStates(prev => ({ ...prev, browse: false }));
    }
  };

  // Flush pending edits before switching away, so nothing typed in the last
  // half-second is lost to the debounce when the project file changes.
  const flushSave = async () => {
    await saveProjectState();
  };

  const handleOpenProject = async (explicitPath = null, handle = null) => {
    if (isStatic()) {
      await flushSave();
      await adoptStaticProject(handle);
      return;
    }

    const projectPath = explicitPath || await browseForPath('open');
    if (!projectPath) return;

    await flushSave();
    setLoadingStates(prev => ({ ...prev, project: true }));
    try {
      const res = await apiFetch(`/api/project/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: projectPath })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not open project');

      baselineRef.current = adoptBaseline(baselineRef.current, res, data);
      lastRevisionSeenRef.current = baselineRef.current.revision;
      setSaveBlock(null);
      adoptLoadedFile(data.state || {});
      await fetchProject();
      setActiveOverlay(null);
      showToast(`Opened "${data.name}".`, 'success');
      if (data.relocatedFrom) {
        showToast(`Project folder moved — media now resolves from ${data.workingFolder}.`, 'info');
      }
    } catch (err) {
      console.error(err);
      showToast(`Open failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, project: false }));
    }
  };

  const handleSaveProjectAs = async () => {
    if (isStatic()) {
      // Pick an empty destination folder; state and media are copied into it.
      setLoadingStates(prev => ({ ...prev, project: true }));
      try {
        const sourceHandle = projectFs.getActiveHandle();
        const assetPaths = collectReferencedAssetPaths();
        await projectFs.pickProjectFolder('new');
        const mapping = sourceHandle ? await projectFs.copyAssetsFrom(sourceHandle, assetPaths) : new Map();
        const remapped = remapStateAssetPaths(buildStatePayload(), mapping);
        await projectFs.writeProjectState(remapped);
        projectFs.clearAssetUrlCache();
        // The branch is a new file, written in the current format.
        adoptLoadedFile(remapped);
        await fetchProject();
        showToast(`Branched into "${projectFs.getActiveName()}" — ${mapping.size} media file(s) copied.`, 'success');
      } catch (err) {
        console.error(err);
        if (err.name !== 'AbortError') showToast(`Save As failed: ${err.message}`, 'error');
      } finally {
        setLoadingStates(prev => ({ ...prev, project: false }));
      }
      return;
    }

    const chosen = await browseForPath('saveAs', `${project.name || 'Untitled'}.mmproj.json`);
    if (!chosen) return;

    setLoadingStates(prev => ({ ...prev, project: true }));
    try {
      const res = await apiFetch(`/api/project/save-as`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: chosen, state: buildStatePayload() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed');

      // Autosave writes to the branch from here on, so this window's baseline
      // is the branch. It is a new file in the current format, whatever the
      // file it was branched from is.
      baselineRef.current = adoptBaseline(baselineRef.current, res, data);
      lastRevisionSeenRef.current = baselineRef.current.revision;
      schemaUpgradeRef.current = null;
      setSchemaUpgrade(null);
      await fetchProject();
      showToast(`Branched to "${data.name}" — ${data.copiedAssets} media file(s) copied. Autosave now writes here.`, 'success');
    } catch (err) {
      console.error(err);
      showToast(`Save As failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, project: false }));
    }
  };

  /** Every assets/ path the current project state points at. */
  const collectReferencedAssetPaths = () => {
    const paths = new Set();
    const add = (p) => { if (typeof p === 'string' && p.startsWith('assets/')) paths.add(p); };

    // The watermark is a real file in the project, so Save As has to carry it.
    add(watermarkImage);

    // Every file the project knows is one media record, so this is one walk.
    // Links (https://, asset://) are not files to copy, and `add` ignores them.
    Object.values(docRef.current.media).forEach(record => add(record?.path));
    return [...paths];
  };

  /** Rewrite every assets/ path in a state blob through a copy mapping. */
  const remapStateAssetPaths = (state, mapping) => {
    if (mapping.size === 0) return state;
    const swap = (value) => (typeof value === 'string' && mapping.has(value) ? mapping.get(value) : value);
    const walk = (node) => {
      if (Array.isArray(node)) return node.map(walk);
      if (node && typeof node === 'object') {
        return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, walk(value)]));
      }
      return swap(node);
    };
    return walk(state);
  };

  // --- CLEAN FILES ----------------------------------------------------------
  //
  // Two round trips, deliberately. The first plans and reports; nothing on disk
  // moves until the count has been shown and agreed to. The second carries it
  // out and hands back what *actually* moved — the mapping is built from the
  // renames that succeeded, never from the plan, so a file that could not be
  // moved keeps a path that still points at it.

  const organizeRequest = (apply) => apiFetch('/api/assets/organize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: buildStatePayload(), apply })
  });

  const handlePlanCleanFiles = async () => {
    // Filing moves files on disk and rewrites the project to match. While the
    // project file is still in the old format and unconverted, nothing here
    // is being saved, so the file on disk would be left pointing at paths that
    // no longer exist.
    if (upgradePending()) {
      showToast('Convert the project to the new format first: Clean Files moves files and has to save where they went.', 'warning');
      return;
    }
    setCleanFiles({ status: 'planning' });
    try {
      // Save first. Planning against a shot list the disk has not seen yet
      // would file this session's generations as strays.
      await flushSave();
      const res = await organizeRequest(false);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not read the project folder.');
      setCleanFiles({ status: 'preview', ...data });
    } catch (err) {
      setCleanFiles(null);
      showToast(`Clean Files failed: ${err.message}`, 'error');
    }
  };

  const handleApplyCleanFiles = async () => {
    setCleanFiles(prev => ({ ...prev, status: 'working' }));
    try {
      const res = await organizeRequest(true);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not move the files.');

      // A file's path lives in one place, its media record, so moving files
      // is one command. The watermark is the exception: it is a setting that
      // holds a path, and the organiser leaves it where it is.
      const mapping = new Map(data.mapping || []);
      commit(d => commands.relinkMedia(d, Object.fromEntries(mapping)));
      if (isStatic()) projectFs.clearAssetUrlCache();
      await saveProjectState(docRef.current, {}, { force: true });

      setCleanFiles(null);
      const failures = (data.failed || []).length;
      showToast(
        `Filed ${data.moved} file${data.moved === 1 ? '' : 's'}` +
        (failures ? ` — ${failures} could not be moved and were left where they are.` : '.'),
        failures ? 'warning' : 'success'
      );
    } catch (err) {
      setCleanFiles(null);
      showToast(`Clean Files failed: ${err.message}`, 'error');
    }
  };

  /**
   * What Clean Files is about to do, before it does any of it.
   *
   * The preview is capped server-side — a first run on a real project is
   * thousands of rows, and nobody reads row eight hundred. The counts are the
   * part that matters; the sample is there to make the naming concrete.
   */
  const renderCleanFilesDialog = () => {
    if (!cleanFiles || cleanFiles.status === 'planning') return null;
    const { summary = {}, preview = [], moves = 0, status } = cleanFiles;
    const busy = status === 'working';

    return (
      <div className="modal-overlay" onClick={() => (busy ? null : setCleanFiles(null))}>
        <div className="modal-window" style={{ maxWidth: '720px' }} onClick={(e) => e.stopPropagation()}>
          <div className="modal-header">
            <h2 style={{ fontSize: '1.25rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FolderOpen size={20} /> Clean Files
            </h2>
            {!busy && (
              <button className="btn btn-secondary" onClick={() => setCleanFiles(null)}><X size={16} /></button>
            )}
          </div>

          <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {moves === 0 ? (
              <p style={{ margin: 0, fontSize: '0.85rem' }}>
                Everything is already where it belongs — {summary.total || 0} file
                {summary.total === 1 ? '' : 's'} checked, nothing to move.
              </p>
            ) : (
              <>
                <p style={{ margin: 0, fontSize: '0.85rem', lineHeight: 1.6 }}>
                  <strong>{moves}</strong> of {summary.total} file{summary.total === 1 ? '' : 's'} will move.
                  {summary.binned > 0 && (
                    <> <strong>{summary.binned}</strong> nothing in the project points at will go to{' '}
                    <code>assets/bin/</code> rather than being deleted.</>
                  )}
                  {summary.alreadyPlaced > 0 && <> {summary.alreadyPlaced} are already in place.</>}
                </p>
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                  Files are moved, never copied or deleted, and a forwarding record is kept — so
                  checkpoints and auto-backups taken before this still open with their images intact.
                </p>

                <div style={{ maxHeight: '260px', overflowY: 'auto', border: '1px solid var(--border)', borderRadius: '8px' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', fontFamily: 'monospace' }}>
                    <tbody>
                      {preview.map(move => (
                        <tr key={move.from} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td style={{ padding: '6px 10px', color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{move.from}</td>
                          <td style={{ padding: '6px 4px', color: 'var(--text-dim)' }}>→</td>
                          <td style={{ padding: '6px 10px', wordBreak: 'break-all' }}>{move.to}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {moves > preview.length && (
                  <span style={{ fontSize: '13px', color: 'var(--text-dim)' }}>
                    …and {moves - preview.length} more.
                  </span>
                )}
              </>
            )}
          </div>

          <div className="modal-footer">
            <button className="btn btn-secondary" onClick={() => setCleanFiles(null)} disabled={busy}>
              {moves === 0 ? 'Close' : 'Cancel'}
            </button>
            {moves > 0 && (
              <button className="btn btn-primary" onClick={handleApplyCleanFiles} disabled={busy}>
                {busy ? <RefreshCw className="spinner" size={14} /> : <FolderOpen size={14} />}
                {busy ? ' Moving…' : ` Move ${moves} file${moves === 1 ? '' : 's'}`}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const handleCreateProject = async () => {
    if (isStatic()) {
      await flushSave();
      setLoadingStates(prev => ({ ...prev, project: true }));
      try {
        await projectFs.pickProjectFolder('new');
        projectFs.clearAssetUrlCache();
        openBlankProject();
        await projectFs.writeProjectState(buildStatePayload());
        await fetchProject();
        setNewProjectDraft(null);
        setActiveOverlay(null);
        showToast(`New project in "${projectFs.getActiveName()}".`, 'success');
      } catch (err) {
        console.error(err);
        if (err.name !== 'AbortError') showToast(`Create failed: ${err.message}`, 'error');
      } finally {
        setLoadingStates(prev => ({ ...prev, project: false }));
      }
      return;
    }

    if (!newProjectDraft?.directory || !newProjectDraft?.name?.trim()) {
      showToast('Pick a parent folder and give the project a name.', 'warning');
      return;
    }

    await flushSave();
    setLoadingStates(prev => ({ ...prev, project: true }));
    try {
      const res = await apiFetch(`/api/project/new`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newProjectDraft)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create project');

      // The new file is what this window saves to from here on.
      baselineRef.current = adoptBaseline(baselineRef.current, res, data);
      lastRevisionSeenRef.current = baselineRef.current.revision;
      setSaveBlock(null);
      openBlankProject();
      await fetchProject();
      setNewProjectDraft(null);
      setActiveOverlay(null);
      showToast(`Created "${data.name}" in ${data.workingFolder}.`, 'success');
    } catch (err) {
      console.error(err);
      showToast(`Create failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, project: false }));
    }
  };

  /**
   * Add assets that arrive flat — tag, text, and image paths already copied
   * into this project — each as a new asset with one look. A tag this project
   * already defines is skipped rather than duplicated. Returns how many were.
   */
  const importFlatAssets = (incoming) => {
    let skipped = 0;
    commit(d => {
      let next = d;
      for (const asset of incoming) {
        const clash = next.assetLibrary.some(existing => normalizeTag(existing.tag) === normalizeTag(asset.tag));
        if (clash) { skipped += 1; continue; }
        next = commands.upsertAsset(next, { ...asset, id: undefined, lookId: undefined });
      }
      return next;
    });
    return skipped;
  };

  const handleImportAssetsFromProject = async () => {
    if (isStatic()) {
      setLoadingStates(prev => ({ ...prev, project: true }));
      try {
        // Pick the OTHER project's folder, read its library, copy its images here.
        const sourceHandle = await window.showDirectoryPicker({ id: 'moviemaker-import', mode: 'read' });
        const fileHandle = await projectFs.findProjectFileHandle(sourceHandle);
        if (!fileHandle) throw new Error(`No MovieMaker project file found in "${sourceHandle.name}".`);
        const raw = JSON.parse(await (await fileHandle.getFile()).text());
        const sourceState = raw.state && typeof raw.state === 'object' ? raw.state : raw;
        // The other project may be in either format; read it as the current
        // one, and take each asset as its default look shows it.
        const incoming = assetLibraryView(migrateProjectV2(sourceState).state);

        if (incoming.length === 0) {
          showToast(`"${sourceHandle.name}" has no assets to import.`, 'warning');
          return;
        }

        const allImages = incoming.flatMap(a => a.images || []);
        const mapping = await projectFs.copyAssetsFrom(sourceHandle, allImages);

        const skipped = importFlatAssets(incoming.map(asset => {
          const images = (asset.images || []).map(p => mapping.get(p)).filter(Boolean);
          return {
            ...asset,
            images,
            primaryImage: mapping.get(asset.primaryImage) || images[0] || null,
            inputImages: assetInputImages(asset).map(p => mapping.get(p)).filter(Boolean)
          };
        }));

        showToast(`Imported ${incoming.length - skipped} asset(s) from "${sourceHandle.name}"${skipped ? `, skipped ${skipped} duplicate tag(s)` : ''}.`, 'success');
      } catch (err) {
        console.error(err);
        if (err.name === 'NotFoundError') showToast('That folder has no project file in it.', 'error');
        else if (err.name !== 'AbortError') showToast(`Asset import failed: ${err.message}`, 'error');
      } finally {
        setLoadingStates(prev => ({ ...prev, project: false }));
      }
      return;
    }

    const sourcePath = await browseForPath('open');
    if (!sourcePath) return;

    setLoadingStates(prev => ({ ...prev, project: true }));
    try {
      const res = await apiFetch(`/api/project/import-assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: sourcePath })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');

      const incoming = data.assets || [];
      if (incoming.length === 0) {
        showToast(`"${data.sourceName}" has no assets to import.`, 'warning');
        return;
      }

      // Skip tags this project already defines rather than creating duplicates.
      const skipped = importFlatAssets(incoming);

      showToast(`Imported ${incoming.length - skipped} asset(s) from "${data.sourceName}"${skipped ? `, skipped ${skipped} duplicate tag(s)` : ''}.`, 'success');
    } catch (err) {
      console.error(err);
      showToast(`Asset import failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, project: false }));
    }
  };

  // --- SHOT LIST IMPORT / LLM PROMPT ---------------------------------------

  // --- IDEA → SCRIPT (in-app) ----------------------------------------------

  const handleGenerateScript = async () => {
    setScriptGenBusy(true);
    setScriptGenPreview(null);
    try {
      const result = await generateShotListFromIdea({
        idea: scriptGenIdea,
        assetLibrary,
        llm: { provider: activeLlm, model: llmModel },
        apiFetch,
        intro: promptText(promptSettings, 'importIntro')
      });
      setScriptGenPreview(result);
    } catch (err) {
      console.error(err);
      showToast(`Script generation failed: ${err.message}`, 'error');
    } finally {
      setScriptGenBusy(false);
    }
  };

  /** Commit the previewed document through the same path a pasted reply takes. */
  const handleApplyGeneratedScript = (mode) => {
    if (!scriptGenPreview?.raw) return;
    try {
      applyImportedDocument(scriptGenPreview.raw, mode);
      setScriptGenOpen(false);
      setScriptGenPreview(null);
    } catch (err) {
      showToast(`Import failed: ${err.message}`, 'error');
    }
  };

  // --- PIPELINE STAGES -------------------------------------------------------
  // Everything a long-lived run touches goes through pipelineFnsRef (updated
  // every render) and scenesRef/assetLibraryRef, because the closures captured
  // when the run started go stale the moment the script stage replaces the
  // project.

  // No dependency array on purpose: refreshed after EVERY render so a running
  // pipeline always calls the newest closures. (An inline render assignment
  // would hit the temporal dead zone — applyImportedDocument is declared
  // further down the component.)
  useEffect(() => {
    pipelineFnsRef.current = {
      submitGenerationJob,
      writeShotPrompt,
      generateAssetImage,
      applyImportedDocument,
      handleUpdateShotField,
      submitFromProducingGroup,
      resolveShotPrompt
    };
  });

  const freshShots = () => scenesRef.current.flatMap(s => (s.shots || []).map(shot => ({ shot, sceneName: s.name })));

  /**
   * The stage list is a straight line with skippable nodes — no DAG machinery.
   * Candidate predicates re-derive work from live state, so a rerun after a
   * stop (or a reload) only does what is still missing, and the dirty stages
   * import their predicates from dirty.js rather than growing a second
   * dirtiness implementation.
   */
  const buildPipelineStages = () => {
    const fns = () => pipelineFnsRef.current;
    const submitShot = (type) => ({ shot }) => {
      const scene = scenesRef.current.find(sc => (sc.shots || []).some(s => s.id === shot.id)) || null;
      const resolved = resolveModelSettings({ type, project: projectModelDefaults, scene, shot });
      const isImage = type === 'image';
      return fns().submitGenerationJob({
        type,
        shotId: shot.id,
        shotName: shot.name,
        rawPrompt: fns().resolveShotPrompt(shot, type),
        model: resolved.model,
        resolution: resolved.resolution,
        duration: resolved.duration || videoDuration,
        primaryImagePaths: isImage ? shotReferencePaths(shot) : videoPrimaryPaths(shot),
        attachTaggedImages: isImage ? attachTagsForImages : attachTagsForVideos
      });
    };

    return [
      {
        id: 'script',
        label: 'Generate script',
        candidates: () => (
          freshShots().length === 0 && pipelineIdeaRef.current.trim() ? [{ id: 'script' }] : []
        ),
        run: async () => {
          const result = await generateShotListFromIdea({
            idea: pipelineIdeaRef.current,
            assetLibrary: assetLibraryRef.current,
            llm: { provider: activeLlm, model: llmModel },
            apiFetch,
            intro: promptText(promptSettings, 'importIntro')
          });
          fns().applyImportedDocument(result.raw, 'replace');
          // Let React commit the new scenes before the next stage derives from them.
          await new Promise(resolve => setTimeout(resolve, 50));
        },
        concurrency: 1
      },
      {
        id: 'assetImages',
        label: 'Asset reference images',
        candidates: () => assetLibraryRef.current
          .filter(asset => (asset.images || []).length === 0
            && (String(asset.description || '').trim() || String(asset.imagePrompt || '').trim()))
          .map(asset => ({ id: asset.id, asset })),
        run: ({ asset }) => {
          const fresh = assetLibraryRef.current.find(a => a.id === asset.id) || asset;
          return fns().generateAssetImage(fresh);
        },
        concurrency: 1 // strictly serial, like the existing asset batch
      },
      {
        id: 'shotPrompts',
        label: 'Write shot prompts',
        candidates: () => {
          const out = [];
          for (const { shot } of freshShots()) {
            if (!String(shot.description || '').trim()) continue;
            if (!String(shot.draftImagePrompt || '').trim()) out.push({ id: `${shot.id}_img`, shot, type: 'image' });
            if (!String(shot.draftVideoPrompt || '').trim()) out.push({ id: `${shot.id}_vid`, shot, type: 'video' });
          }
          return out;
        },
        run: async ({ shot, type }) => {
          const result = await fns().writeShotPrompt(shot, type, { withContext: true });
          if (result.ok) {
            fns().handleUpdateShotField(shot.id, type === 'image' ? 'draftImagePrompt' : 'draftVideoPrompt', result.text);
          }
          return result;
        },
        concurrency: 2 // LLM providers rate-limit harder than image hosts
      },
      {
        id: 'shotImages',
        label: 'Generate shot images',
        candidates: () => freshShots().filter(({ shot }) => (
          pipelineFnsRef.current.resolveShotPrompt(shot, 'image').trim()
          && !(shot.imagePrompts || []).some(p => (p.outputs || []).length > 0)
        )),
        run: submitShot('image'),
        concurrency: batchConcurrency
      },
      {
        id: 'select',
        label: 'Select stills',
        candidates: () => freshShots().filter(({ shot }) => (
          !shot.selectedImage && (shot.imagePrompts || []).some(p => (p.outputs || []).length > 0)
        )),
        run: ({ shot }) => {
          const outputs = (shot.imagePrompts || []).flatMap(p => p.outputs || []);
          const newest = [...outputs].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
          if (newest) fns().handleUpdateShotField(shot.id, 'selectedImage', newest.path);
          return { ok: Boolean(newest) };
        },
        concurrency: 1
      },
      {
        id: 'dirtyImages',
        label: 'Regenerate stale images',
        candidates: () => dirtyImageCandidates(docRef.current),
        run: ({ shot }) => fns().submitFromProducingGroup(freshShot(shot.id) || shot, 'image'),
        concurrency: batchConcurrency
      },
      {
        id: 'shotVideos',
        label: 'Generate shot videos',
        candidates: () => freshShots().filter(({ shot }) => (
          pipelineFnsRef.current.resolveShotPrompt(shot, 'video').trim()
          && (shot.selectedImage || shot.firstFrame)
          && !(shot.videoPrompts || []).some(p => (p.outputs || []).length > 0)
        )),
        run: submitShot('video'),
        concurrency: Math.min(2, batchConcurrency)
      },
      {
        id: 'dirtyVideos',
        label: 'Regenerate stale videos',
        candidates: () => dirtyVideoCandidates(docRef.current),
        run: ({ shot }) => fns().submitFromProducingGroup(freshShot(shot.id) || shot, 'video'),
        concurrency: Math.min(2, batchConcurrency)
      },
      {
        id: 'timeline',
        label: 'Build timeline',
        candidates: () => (freshShots().some(({ shot }) => shot.selectedVideo || shot.selectedImage) ? [{ id: 'timeline' }] : []),
        run: () => {
          setEdit(previous => {
            // The edit resolves clips through the document's own records.
            const project = docRef.current;
            const ctx = makeContext(project, previous.durations, Number(videoDuration) || 5);
            if ((previous.video || []).length === 0) {
              const clips = deriveVideoClips(project);
              const audioClips = deriveAudioClipsForShots(project, clips);
              const audio = audioClips.length > 0
                ? [...(previous.audio || []), { ...createAudioTrack('Dialogue'), clips: audioClips }]
                : (previous.audio || []);
              return normalize({ ...previous, video: clips, audio }, ctx);
            }
            // An existing cut is real work: reconcile keeps trims, transitions
            // and linked audio, only updating the running order.
            return reconcile(previous, project.scenes, ctx, { add: true, prune: true, reorder: true });
          });
          return { ok: true };
        },
        concurrency: 1
      }
    ];
  };

  /** Known catalog prices per candidate; null = credit-priced. LLM calls count as free. */
  const pipelinePriceFor = (stage, candidate) => {
    const modelPrice = (type, model) => {
      const record = type === 'image' ? getImageModel(model) : getVideoModel(model);
      return { price: typeof record?.price === 'number' ? record.price : null };
    };
    if (stage.id === 'assetImages') {
      return modelPrice('image', resolveAssetModelSettings(candidate.asset).model);
    }
    if (stage.id === 'shotImages' || stage.id === 'dirtyImages') {
      return modelPrice('image', resolveShotModelSettings('image', candidate.shot).model);
    }
    if (stage.id === 'shotVideos' || stage.id === 'dirtyVideos') {
      return modelPrice('video', resolveShotModelSettings('video', candidate.shot).model);
    }
    return { price: 0 };
  };

  // The panel's live counts + cost estimate, recomputed while it is open.
  useEffect(() => {
    if (!pipelineOpen) return undefined;
    let cancelled = false;
    estimateRun({ stages: buildPipelineStages(), skip: pipelineSkip, priceFor: pipelinePriceFor })
      .then(rows => { if (!cancelled) setPipelineEstimate(rows); })
      .catch(() => { if (!cancelled) setPipelineEstimate(null); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pipelineOpen, pipelineSkip, scenes, assetLibrary, pipelineIdea]);

  const handleRunPipeline = () => {
    if (pipelineRunRef.current) return;
    const run = createPipelineRun({
      stages: buildPipelineStages(),
      options: {
        skip: pipelineSkip,
        concurrency: batchConcurrency,
        retry: { attempts: 2, backoffMs: 2000 }
      }
    });
    pipelineRunRef.current = run;
    run.subscribe(setPipelineRunState);
    run.start().then(finalState => {
      pipelineRunRef.current = null;
      const failed = Object.values(finalState.stageStates).reduce((sum, s) => sum + (s.failed?.length || 0), 0);
      showToast(
        finalState.status === 'cancelled'
          ? 'Pipeline stopped. Rerun to pick up where it left off.'
          : failed > 0
            ? `Pipeline finished with ${failed} failure${failed === 1 ? '' : 's'} — rerun to retry just those.`
            : 'Pipeline complete.',
        finalState.status === 'cancelled' || failed > 0 ? 'warning' : 'success'
      );
    });
  };

  const handleCopyLlmPrompt = async () => {
    const text = buildLlmImportPrompt({ assetLibrary, sourceMaterial: llmPromptSource, intro: promptText(promptSettings, 'importIntro') });
    try {
      await navigator.clipboard.writeText(text);
      showToast('LLM prompt copied. Paste it into any chat model with your script.', 'success');
    } catch (err) {
      console.error(err);
      showToast('Clipboard blocked by the browser — select the text and copy manually.', 'error');
    }
  };

  const handleImportShotList = (e, mode = 'replace') => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      let parsed;
      try {
        parsed = JSON.parse(evt.target.result);
      } catch (err) {
        showToast(`JSON parse error: ${err.message}`, 'error');
        return;
      }
      try {
        applyImportedDocument(parsed, mode);
      } catch (err) {
        showToast(`Import failed: ${err.message}`, 'error');
      }
    };
    reader.readAsText(file);
  };

  /** The same import, from the paste box rather than a file on disk. */
  const handleImportPastedShotList = () => {
    if (!pasteImport) return;
    let parsed;
    try {
      parsed = extractJsonDocument(pasteImport.text);
    } catch (err) {
      showToast(`JSON parse error: ${err.message}`, 'error');
      return;
    }
    try {
      applyImportedDocument(parsed, pasteImport.mode);
      setPasteImport(null);
    } catch (err) {
      showToast(`Import failed: ${err.message}`, 'error');
    }
  };

  /**
   * Load an imported document into the studio.
   *
   * Handles both shapes: the shot-list schema (`assets`, per-shot `imagePrompt`,
   * nested `project` block) and a full state export (`assetLibrary`, galleries,
   * flat settings). Throws with a readable message if the document is unusable.
   */
  const applyImportedDocument = (parsed, mode = 'replace', { restoreGalleries = false } = {}) => {
    const normalised = normalizeImportedShotList(parsed);
    const { project, assets, promptSnippets: importedSnippets, warnings, legacyShotRefs } = normalised;
    // A whole project — an export of this app, in the current format or the
    // older one — carries its own media, takes, board and edit. Anything else
    // is a shot list: scenes, shots and perhaps some assets.
    const wholeProject = restoreGalleries || Number(parsed?.schemaVersion) >= SCHEMA_VERSION;

    // Project-level settings.
    //
    // The pre/post and system prompts have no state of their own any more —
    // they are slots in `promptSettings`. Writing them through the setters they
    // used to have threw a ReferenceError that the import handlers caught and
    // reported as a plain "Import failed", so any document carrying a pre-prompt
    // could not be imported at all.
    const importedSlots = {};
    [
      'prePrompt', 'postPrompt', 'videoPrePrompt', 'videoPostPrompt',
      'imageSystemPrompt', 'videoSystemPrompt'
    ].forEach(slot => {
      if (typeof project[slot] === 'string') importedSlots[slot] = project[slot];
    });
    // A full state export carries the whole bag, including the slots that have
    // no flat mirror (asset templates, the import intro). The flat six win, so a
    // hand-written shot list still overrides what the bag happens to hold.
    const importedBag = parsed.promptSettings && typeof parsed.promptSettings === 'object'
      ? parsed.promptSettings
      : {};
    if (Object.keys(importedSlots).length > 0 || Object.keys(importedBag).length > 0) {
      setPromptSettings(prev => ({ ...prev, ...importedBag, ...importedSlots }));
    }

    if (project.activeLlm) setActiveLlm(project.activeLlm);
    if (project.llmModel) setLlmModel(resolveGeminiTextModel(project.llmModel));
    if (project.imageModel) setImageModel(project.imageModel);
    if (project.imageResolution) setImageResolution(project.imageResolution);
    if (project.videoModel) setVideoModel(project.videoModel);
    if (project.videoResolution) setVideoResolution(project.videoResolution);
    if (project.videoDuration) setVideoDuration(project.videoDuration);

    // The incoming document is brought to the current format first, whatever
    // it was written in, and only then joined to the open project
    // (project/merge.js). A whole project is migrated as it stands, so its
    // galleries, board, assignments, takes and edit all come through the same
    // migration a project file does. A shot list is its normalised scenes and
    // assets.
    //
    // The join is on what two documents made apart can share. Files are
    // matched by path, so a file both know is one record. Assets are matched
    // by tag: an imported asset never clobbers reference images you have
    // already attached locally. Every other id is kept unless it is taken.
    const incoming = wholeProject
      ? migrateProjectV2(parsed).state
      : migrateProjectV2({ scenes: normalised.scenes, assetLibrary: assets }).state;
    const { state: merged, summary } = mergeProject(docRef.current, incoming, { mode, full: wholeProject });
    commit(() => merged);

    const dropped = wholeProject ? [] : legacyShotRefs;
    if (importedSnippets.length > 0) {
      setPromptSnippets(prev => [
        ...prev,
        ...importedSnippets.filter(s => !prev.some(p => p.name === s.name))
      ]);
    }

    const importedScenes = merged.scenes.slice(merged.scenes.length - summary.scenes);
    setActiveSceneId(importedScenes[0]?.id || merged.scenes[0]?.id || null);
    setActiveShotId(importedScenes[0]?.shots?.[0]?.id || merged.scenes[0]?.shots?.[0]?.id || null);

    const shotCount = summary.shots;
    const assetCount = summary.assetsAdded + summary.assetsMerged;
    const undefinedTags = collectUndefinedTags(importedScenes);
    setImportReport({
      sceneCount: importedScenes.length,
      shotCount,
      assetCount,
      mode,
      undefinedTags,
      warnings: [
        ...warnings,
        // A shot list written against an older export could name board
        // references by ids this project never had.
        ...(dropped.length > 0
          ? [`${dropped.length} shot${dropped.length === 1 ? '' : 's'} named reference images by ids from another project. Those could not be matched; assign them again from the reference board.`]
          : []),
        ...(undefinedTags.length > 0
          ? [`Prompts reference undefined asset tag(s): <${undefinedTags.join('>, <')}>. Create them below, or they will be sent through as literal text.`]
          : [])
      ]
    });
    showToast(`Imported ${importedScenes.length} scene${importedScenes.length === 1 ? '' : 's'} / ${shotCount} shots / ${assetCount} asset${assetCount === 1 ? '' : 's'}.`, 'success');
  };

  /** <Tags> used in imported prompts that no asset defines. */
  const collectUndefinedTags = (importedScenes) => {
    const known = assetLibraryRef.current;
    const missing = new Set();
    importedScenes.forEach(scene => (scene.shots || []).forEach(shot => {
      [shot.draftImagePrompt, shot.draftVideoPrompt].forEach(text => {
        extractTags(text).forEach(tag => {
          if (!findAssetByTag(known, tag)) missing.add(tag);
        });
      });
    }));
    return [...missing];
  };

  /** Create empty assets for tags a prompt uses but nothing defines. */
  const handleCreateMissingAssets = (tags) => {
    const additions = tags.filter(tag => !findAssetByTag(assetLibraryRef.current, tag));
    if (additions.length === 0) return;
    commit(d => additions.reduce((next, tag) => commands.upsertAsset(next, {
      tag, type: 'character', name: tag, description: '', images: []
    }), d));
    setImportReport(prev => (prev ? { ...prev, undefinedTags: [], assetCount: prev.assetCount + additions.length } : prev));
    showToast(`Created ${additions.length} asset${additions.length === 1 ? '' : 's'}. Add descriptions, then Batch Generate.`, 'success');
  };

  // Delete nested variation prompt output
  const handleDeleteNestedOutput = (shotId, type, promptId, outputId) => {
    // An output row is a take. Deleting it removes the take from its shot;
    // its file stays in the library, and a shot that was showing it goes on
    // showing the same file.
    const groups = freshShot(shotId)?.[type === 'image' ? 'imagePrompts' : 'videoPrompts'] || [];
    const output = (groups.find(p => p.id === promptId)?.outputs || []).find(out => out.id === outputId);
    if (!output?.takeId) return;
    saveProjectState(commit(d => commands.deleteTake(d, output.takeId)));
    showToast('Iteration deleted');
  };

  // --- DOUBLE CLICK ZOOM SYSTEM ---
  /**
   * Open the large preview. `sequence` ([{ path, name }]) is what the arrow
   * keys step through, a shot's takes; `shotId` lets the preview put the one
   * on screen to use for that shot.
   */
  const handleImageDoubleClick = (path, name, { sequence = null, shotId = null } = {}) => {
    setZoomImage({ path, name, sequence, shotId });
    setZoomScale(1);
    setPanOffset({ x: 0, y: 0 });
  };

  const handleZoom = (direction) => {
    setZoomScale(prev => {
      const next = direction === 'in' ? prev + 0.25 : prev - 0.25;
      return Math.max(0.5, Math.min(4.0, next));
    });
  };

  const handleWheelZoom = (e) => {
    e.preventDefault();
    setZoomScale(prev => {
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      return Math.max(0.5, Math.min(4.0, prev + delta));
    });
  };

  // Pan dragging
  const handleDragStart = (e) => {
    setIsDragging(true);
    setDragStart({ x: e.clientX - panOffset.x, y: e.clientY - panOffset.y });
  };

  const handleDragMove = (e) => {
    if (!isDragging) return;
    setPanOffset({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y
    });
  };

  const handleDragEnd = () => {
    setIsDragging(false);
  };

  // Reveal File on Disk
  const handleRevealInExplorer = async (filePath) => {
    try {
      const res = await apiFetch(`/api/reveal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath })
      });
      if (res.ok) {
        showToast('Revealed file in Windows Explorer.');
      } else {
        const data = await res.json();
        showToast(`Failed reveal: ${data.error}`, 'error');
      }
    } catch (err) {
      console.error(err);
      showToast('Reveal failed.', 'error');
    }
  };

  // --- IMAGE CROPPING HANDLER ---
  const handleExecuteCrop = async () => {
    if (!cropImgRef.current || !zoomImage) return;

    // Calculate aspect bounds
    const imgAspect = imgNaturalSize.width / imgNaturalSize.height;
    const targetAspect = cropAspectWidth / cropAspectHeight;
    const maxCropWidthPercent = Math.min(100, 100 * (targetAspect / imgAspect));
    const activeCropW = Math.min(cropWidthPercent, maxCropWidthPercent);
    const activeCropH = activeCropW * (imgAspect / targetAspect);

    const maxCropX = 100 - activeCropW;
    const maxCropY = 100 - activeCropH;
    const constrainedX = Math.max(0, Math.min(cropX, maxCropX));
    const constrainedY = Math.max(0, Math.min(cropY, maxCropY));

    // Pixel coordinates
    const pixelX = (constrainedX / 100) * imgNaturalSize.width;
    const pixelY = (constrainedY / 100) * imgNaturalSize.height;
    const pixelW = (activeCropW / 100) * imgNaturalSize.width;
    const pixelH = (activeCropH / 100) * imgNaturalSize.height;

    try {
      showToast('Cropping image...', 'info');

      const canvas = document.createElement('canvas');
      canvas.width = pixelW;
      canvas.height = pixelH;
      const ctx = canvas.getContext('2d');

      const imgElement = new Image();
      imgElement.crossOrigin = 'anonymous';
      imgElement.src = zoomImageUrl || await resolveAssetUrl(zoomImage.path);

      imgElement.onload = async () => {
        try {
          ctx.drawImage(imgElement, pixelX, pixelY, pixelW, pixelH, 0, 0, pixelW, pixelH);
          const dataUrl = canvas.toDataURL('image/png');

          // Convert dataUrl to blob
          const blob = await (await fetch(dataUrl)).blob();
          const formData = new FormData();
          formData.append('file', blob, `crop_${Date.now()}.png`);

          const res = await apiFetch(`/api/upload`, {
            method: 'POST',
            body: formData
          });
          const uploadData = await res.json();

          if (!res.ok) throw new Error(uploadData.error || 'Upload failed');

          // File it in the library, as a file derived from the one it was cut from.
          addToLibrary({
            path: uploadData.filePath,
            kind: 'image',
            name: `crop_${zoomImage.name}`,
            notes: `Crop of ${zoomImage.name}`,
            origin: { type: 'derived', sourceMediaId: mediaByPath(docRef.current, zoomImage.path)?.id || null }
          });
          saveProjectState();
          showToast('Image cropped and saved to master library!', 'success');
          setIsCropping(false);
          setZoomImage(null); // close zoom viewport
        } catch (err) {
          console.error(err);
          showToast(`Cropping failed: ${err.message}`, 'error');
        }
      };

      imgElement.onerror = () => {
        showToast('Failed to load image for cropping due to CORS or network error.', 'error');
      };

    } catch (err) {
      console.error(err);
      showToast(`Cropping failed: ${err.message}`, 'error');
    }
  };

  /** Say plainly how much of a compile was real footage vs held stills. */
  const describeCompile = (data) => {
    const parts = [];
    if (data.videoCount) parts.push(`${data.videoCount} video${data.videoCount === 1 ? '' : 's'}`);
    if (data.stillCount) parts.push(`${data.stillCount} still${data.stillCount === 1 ? '' : 's'} held as placeholders`);
    const sound = data.audioCount ? ` ${data.audioCount} shot(s) carried sound.` : ' Nothing had sound to carry.';
    // A shot whose audio file has gone missing compiles silent, which is easy to
    // mistake for "there was never any sound there".
    const lost = data.missingAudio?.length ? ` Audio missing for: ${data.missingAudio.slice(0, 3).join(', ')}.` : '';
    const skipped = data.skipped?.length ? ` ${data.skipped.length} shot(s) skipped (no media).` : '';
    return `Compiled ${parts.join(' + ') || 'timeline'}.${sound}${lost}${skipped}`;
  };

  /**
   * Grab the frame a <video> is currently showing and save it as a project
   * image, so you can continue a shot from an exact moment.
   *
   * Reads straight from the element rather than re-fetching, so it captures the
   * frame you are actually looking at. Needs the video to be CORS-clean or the
   * canvas is tainted and toBlob() throws.
   */
  const handleCaptureVideoFrame = async (videoEl, shotId, label = 'frame') => {
    if (!videoEl || !videoEl.videoWidth) {
      showToast('Let the video load a frame first.', 'warning');
      return;
    }
    const at = videoEl.currentTime;
    setLoadingStates(prev => ({ ...prev, capture: true }));
    try {
      const canvas = document.createElement('canvas');
      canvas.width = videoEl.videoWidth;
      canvas.height = videoEl.videoHeight;
      canvas.getContext('2d').drawImage(videoEl, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise((resolve, reject) => {
        try {
          canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Frame capture produced no data.'))), 'image/png');
        } catch (err) {
          reject(err);
        }
      });

      const formData = new FormData();
      formData.append('file', blob, `frame_${Math.round(at * 1000)}.png`);
      const res = await apiFetch(`/api/upload`, { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save the frame.');

      const name = `${label} @ ${at.toFixed(2)}s`;
      // A captured frame records the video it came from and where in it, when
      // the player's source is a project file (in the hosted build it is a
      // blob: URL and the source is not recoverable from the element).
      let sourceMediaId = null;
      try {
        const sourcePath = decodeURIComponent(new URL(videoEl.currentSrc || videoEl.src).pathname).replace(/^\/+/, '');
        sourceMediaId = mediaByPath(docRef.current, sourcePath)?.id || null;
      } catch { /* no usable source address */ }
      addToLibrary({
        path: data.filePath,
        kind: 'image',
        name,
        notes: `Frame captured at ${at.toFixed(2)}s`,
        origin: { type: 'captured', sourceMediaId, atSec: at }
      });

      // Always lands in the gallery; ask what (if anything) to do with a shot
      // rather than silently overwriting the shot currently being viewed.
      if (shotId) {
        setFrameCaptureChoice({ imagePath: data.filePath, imageName: name, shotId });
      } else {
        showToast(`Captured ${name} — saved to the image gallery.`, 'success');
      }
    } catch (err) {
      console.error(err);
      showToast(
        /tainted|SecurityError/i.test(err.message || err.name)
          ? 'The browser blocked reading this video (CORS). Reload the page and try again.'
          : `Frame capture failed: ${err.message}`,
        'error'
      );
    } finally {
      setLoadingStates(prev => ({ ...prev, capture: false }));
    }
  };

  /** Whichever shot immediately follows contextShotId, scene boundaries included. */
  const getNextShot = (contextShotId) => {
    const idx = shots.findIndex(s => s.id === contextShotId);
    if (idx === -1 || idx === shots.length - 1) return null;
    return shots[idx + 1];
  };

  // Resolve the three "Capture Frame" choices. The captured image is already
  // in the gallery by this point — these only decide what else happens to it.
  const handleFrameChoiceNextShot = () => {
    if (!frameCaptureChoice) return;
    const { imagePath, imageName, shotId } = frameCaptureChoice;
    const next = getNextShot(shotId);
    if (!next) {
      showToast('There is no next shot to set — it stayed in the image gallery.', 'warning');
      setFrameCaptureChoice(null);
      return;
    }
    handleUpdateShotField(next.id, 'selectedImage', imagePath);
    showToast(`${imageName} is now ${next.name || 'the next shot'}'s image.`, 'success');
    setFrameCaptureChoice(null);
  };

  const handleFrameChoiceInsertShot = () => {
    if (!frameCaptureChoice) return;
    const { imagePath, imageName, shotId } = frameCaptureChoice;
    const scene = scenes.find(s => (s.shots || []).some(sh => sh.id === shotId));
    if (!scene) {
      setFrameCaptureChoice(null);
      return;
    }
    const insertAt = scene.shots.findIndex(sh => sh.id === shotId) + 1;
    const newShot = commands.createShot({ name: `Shot ${scene.shots.length + 1}` });
    const newId = newShot.id;

    const newCollapseState = { ...collapsedShots };
    shots.forEach(s => { newCollapseState[s.id] = true; });
    newCollapseState[newId] = false;
    setCollapsedShots(newCollapseState);

    // Place the shot, then give it the frame as its still: the shot adopts
    // the captured file through a take of its own.
    const next = commit(d => {
      const placed = {
        ...d,
        scenes: d.scenes.map(s => {
          if (s.id !== scene.id) return s;
          const newShots = [...(s.shots || [])];
          newShots.splice(insertAt, 0, newShot);
          return { ...s, shots: newShots };
        })
      };
      return commands.selectPath(placed, newId, 'image', imagePath);
    });
    setActiveSceneId(scene.id);
    setActiveShotId(newId);
    saveProjectState(next, { activeShotId: newId });
    showToast(`Inserted new shot with ${imageName} as its image.`, 'success');
    setFrameCaptureChoice(null);
  };

  const handleFrameChoiceLibraryOnly = () => {
    if (!frameCaptureChoice) return;
    showToast(`${frameCaptureChoice.imageName} saved to the image gallery.`, 'success');
    setFrameCaptureChoice(null);
  };

  // --- FFMEG COMPILATION ---

  /**
   * What a shot contributes to a compile.
   *
   * Shots with no video contribute their still, so a partly generated edit still
   * plays end to end as an animatic. Its audio file goes along with it: the
   * compile mixes the clip's own soundtrack and the shot's audio together, the
   * same way the editor does, so a narrated animatic is watchable without going
   * through the timeline first.
   */
  const compileItems = (shotList) => (shotList || []).map(sh => ({
    video: sh.selectedVideo || null,
    image: sh.selectedImage || null,
    audio: sh.lipSyncAudio || null,
    duration: Number(sh.videoDuration || videoDuration) || 5,
    name: sh.name
  })).filter(entry => entry.video || entry.image);

  /** One line for the queue saying what this compile is made of. */
  const compileSummary = (timeline, label) => {
    const withAudio = timeline.filter(entry => entry.audio).length;
    return `Compile ${label} — ${timeline.length} shot${timeline.length === 1 ? '' : 's'}`
      + (withAudio ? `, ${withAudio} with its own audio` : '');
  };

  const handleStitchCompilation = async () => {
    const timeline = compileItems(scenes.flatMap(s => s.shots || []));

    if (timeline.length === 0) {
      showToast('No shot has a video or an image to compile.', 'warning');
      return;
    }

    setLoadingStates(prev => ({ ...prev, compilation: true }));
    const jobId = startJob({
      type: 'compile',
      shotName: 'Full film',
      prompt: compileSummary(timeline, 'the whole film')
    });
    try {
      const res = await apiFetch(`/api/concatenate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: timeline })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'FFmpeg failed');

      window.open(await resolveAssetUrl(data.filePath), '_blank');
      setConcatenatedVideo(data.filePath);
      saveProjectState();
      finishJob(jobId, { status: 'completed', outputPath: data.filePath });
      showToast(describeCompile(data), 'success');
    } catch (err) {
      console.error(err);
      finishJob(jobId, { status: 'failed', error: err.message });
      showToast(`Compilation failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, compilation: false }));
    }
  };

  const handleConcatenateScene = async (sceneId) => {
    const targetScene = scenes.find(s => s.id === sceneId);
    if (!targetScene) return;

    const timeline = compileItems(targetScene.shots);

    if (timeline.length === 0) {
      showToast('No shot in this scene has a video or an image.', 'warning');
      return;
    }

    setLoadingStates(prev => ({ ...prev, compilation: true }));
    const jobId = startJob({
      type: 'compile',
      shotName: targetScene.name || 'Scene',
      prompt: compileSummary(timeline, targetScene.name || 'this scene')
    });
    try {
      const res = await apiFetch(`/api/concatenate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: timeline })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'FFmpeg failed');

      window.open(await resolveAssetUrl(data.filePath), '_blank');

      // The compile is a rendered file; the scene names it by its media id.
      saveProjectState(commit(d => {
        const filed = commands.ensureMedia(d, { path: data.filePath, kind: 'video', origin: { type: 'render' } });
        return {
          ...filed.state,
          scenes: filed.state.scenes.map(s => (s.id === sceneId ? { ...s, sceneConcatenatedVideo: filed.mediaId } : s))
        };
      }));
      finishJob(jobId, { status: 'completed', outputPath: data.filePath });
      showToast(describeCompile(data), 'success');
    } catch (err) {
      console.error(err);
      finishJob(jobId, { status: 'failed', error: err.message });
      showToast(`Scene compilation failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, compilation: false }));
    }
  };

  // --- AUDIO SYNCS & LIPSYNC ---
  const handleAudioUpload = async (shotId, e) => {
    const file = e.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    const key = `audio_${shotId}`;
    setLoadingStates(prev => ({ ...prev, [key]: true }));

    try {
      const res = await apiFetch(`/api/upload`, { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');

      handleUpdateShotField(shotId, 'lipSyncAudio', data.filePath);
      showToast('Audio uploaded to shot.');
    } catch (err) {
      console.error(err);
      showToast(`Upload failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, [key]: false }));
    }
  };

  /**
   * Attach reference audio to a shot, as a URL you host yourself.
   *
   * Deliberately not the same field as `lipSyncAudio`: that one is a track to
   * sync an *already generated* video against, while these are inputs the model
   * generates *from* — Seedance 2.0 will sing to them, speak to them or cut to
   * their beat, addressed from the prompt as @audio1..@audio3.
   *
   * A URL rather than an upload because Atlas has to fetch the file itself.
   * The studio briefly relayed local files through Fal storage to manufacture
   * one; that needed a second API key, sent your audio to a provider that was
   * not generating anything, and still depended on an Atlas endpoint that
   * refused API keys. Hosting it yourself is fewer moving parts than any of it.
   */
  /** Room left for another clip of this kind on this shot, by its resolved video model. */
  const mediaRefRoom = (kind, shot) => {
    const spec = MEDIA_REF_KINDS[kind];
    return spec.capacity(resolveShotModelSettings('video', shot).model) - (shot?.[spec.field] || []).length;
  };

  /**
   * Attach clips to a shot's slots of one kind — audio or video — in a single
   * state update. One update rather than one per clip because a batch of
   * uploads attached one at a time from the same stale closure kept only the
   * last file: each write started from a list that did not yet hold the
   * previous one.
   */
  const attachMediaRefs = (kind, shotId, refs) => {
    const spec = MEDIA_REF_KINDS[kind];
    const shot = shots.find(s => s.id === shotId);
    const existing = shot?.[spec.field] || [];
    const capacity = spec.capacity(resolveShotModelSettings('video', shot).model);
    const fresh = refs.filter((ref, index) => ref && !existing.includes(ref) && refs.indexOf(ref) === index);
    if (fresh.length === 0) {
      showToast('That clip is already on this shot.', 'warning');
      return false;
    }
    const room = capacity - existing.length;
    if (room <= 0) {
      showToast(`This shot already has the ${capacity} reference ${kind} clip${capacity === 1 ? '' : 's'} the model accepts.`, 'warning');
      return false;
    }
    const accepted = fresh.slice(0, room);
    // The shot holds these as media ids; the command files each path or URL.
    const current = freshShot(shotId)?.[spec.field] || [];
    commit(d => commands.setShotMediaRefs(d, shotId, spec.field, [
      ...current, ...accepted.filter(ref => !current.includes(ref))
    ]));
    const slots = accepted.map((ref, index) => `@${spec.token}${existing.length + index + 1}`).join(', ');
    const left = fresh.length - accepted.length;
    showToast(`Attached as ${slots}.${left ? ` ${left} more did not fit.` : ''}`, 'success');
    return true;
  };

  const handleAddMediaRef = (kind, shotId) => {
    const key = `${kind}:${shotId}`;
    const url = String(mediaRefDrafts[key] || '').trim();
    if (!url) return;
    // Either a link the model host can fetch, or an id for a clip already
    // uploaded to Atlas's own Asset Library.
    if (!/^(https?|asset):\/\//i.test(url)) {
      showToast('Needs a full https:// URL, or an asset:// id from the Atlas Asset Library.', 'warning');
      return;
    }
    if (attachMediaRefs(kind, shotId, [url])) setMediaRefDrafts(prev => ({ ...prev, [key]: '' }));
  };

  /**
   * Attach clips from disk. Only Fal can use one: it uploads the file to its
   * own storage and hands the model that address, where Atlas forwards the
   * string untouched and needs somewhere already reachable.
   */
  const handleMediaRefUpload = async (kind, shotId, e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    const room = mediaRefRoom(kind, shots.find(s => s.id === shotId));
    if (room <= 0) {
      showToast('No slots left for another clip on this shot.', 'warning');
      return;
    }

    const key = `${kind}ref_${shotId}`;
    setLoadingStates(prev => ({ ...prev, [key]: true }));
    try {
      const uploaded = [];
      for (const file of files.slice(0, room)) {
        const formData = new FormData();
        formData.append('file', file);
        const res = await apiFetch(`/api/upload`, { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Upload failed');
        uploaded.push(data.filePath);
      }
      attachMediaRefs(kind, shotId, uploaded);
    } catch (err) {
      console.error(err);
      showToast(`Upload failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, [key]: false }));
    }
  };

  // Removal renumbers everything after it, so a prompt pointing at @audio2
  // starts addressing a different clip. Worth saying out loud.
  const handleRemoveMediaRef = (kind, shotId, path) => {
    const spec = MEDIA_REF_KINDS[kind];
    const shot = shots.find(s => s.id === shotId);
    const remaining = (shot?.[spec.field] || []).filter(p => p !== path);
    handleUpdateShotField(shotId, spec.field, remaining);
    if (remaining.length > 0) {
      showToast(`Removed — the clips after it have shifted up a slot, so check any @${spec.token} pointers in the prompt.`, 'info');
    }
  };

  /**
   * Write the project out as a readable folder tree.
   *
   * Flushes first: the export reads the saved state from disk, so anything
   * typed in the last half-second would otherwise be missing from a file that
   * looks complete.
   */
  const handleExportProject = async () => {
    setLoadingStates(prev => ({ ...prev, export: true }));
    try {
      await flushSave();
      const res = await apiFetch(`/api/export`, { method: 'POST' });
      const data = await readJsonResponse(res);
      if (!res.ok) throw new Error(data.error || 'Export failed');

      const missing = (data.missing || []).length;
      showToast(
        `Exported ${data.files} file${data.files === 1 ? '' : 's'} and ${data.sheets} sheet${data.sheets === 1 ? '' : 's'} to export/.`
        + (missing > 0 ? ` ${missing} referenced file${missing === 1 ? ' was' : 's were'} missing from disk.` : ''),
        missing > 0 ? 'warning' : 'success'
      );
      if (missing > 0) console.warn('Export: missing files', data.missing);
    } catch (err) {
      console.error(err);
      showToast(`Export failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, export: false }));
    }
  };

  // --- WATERMARK PASS ---------------------------------------------------------

  const handleWatermarkUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLoadingStates(prev => ({ ...prev, watermark: true }));
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(`/api/upload`, { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      setWatermarkImage(data.filePath);
      showToast(`Watermark set to ${file.name}. Click Render Watermark to stamp it on.`, 'success');
    } catch (err) {
      console.error(err);
      showToast(`Upload failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, watermark: false }));
    }
  };

  /**
   * Stamp the mark onto the compiled video.
   *
   * The result replaces the preview but not the file: the clean master stays on
   * disk under its own name, so a marked cut is something you made rather than
   * something that happened to the only copy.
   */
  const handleRenderWatermark = async () => {
    if (!concatenatedVideo || !watermarkImage) return;
    setLoadingStates(prev => ({ ...prev, watermark: true }));
    const jobId = startJob({
      type: 'watermark',
      shotName: 'Master',
      prompt: `Stamp ${pathBaseName(watermarkImage)} onto ${pathBaseName(concatenatedVideo)} (${watermarkMotion})`
    });
    try {
      const res = await apiFetch(`/api/watermark`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoPath: concatenatedVideo, markPath: watermarkImage, motion: watermarkMotion })
      });
      const data = await readJsonResponse(res);
      if (!res.ok) throw new Error(data.error || 'Watermark failed');

      addToLibrary({
        path: data.filePath,
        kind: 'video',
        name: `Marked_${Date.now().toString().slice(-4)}`,
        notes: `Watermarked with ${pathBaseName(watermarkImage)}`,
        origin: { type: 'render', sourceMediaId: mediaByPath(docRef.current, concatenatedVideo)?.id || null }
      });
      setConcatenatedVideo(data.filePath);
      finishJob(jobId, { status: 'completed', outputPath: data.filePath });
      showToast('Watermarked. The clean master is still in your project folder.', 'success');
    } catch (err) {
      console.error(err);
      finishJob(jobId, { status: 'failed', error: err.message });
      showToast(`Watermark failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, watermark: false }));
    }
  };

  const handleRunLipSync = async (shotId) => {
    const shot = shots.find(s => s.id === shotId);
    if (!shot || !shot.selectedVideo || !shot.lipSyncAudio) {
      showToast('Select a video and upload audio first.', 'warning');
      return;
    }

    const key = `sync_${shotId}`;
    setLoadingStates(prev => ({ ...prev, [key]: true }));

    // Lipsync is a minutes-long remote job like any generation, but it used to
    // report only through a word on a tiny button and a toast that clears
    // itself — so a run in progress and a run that failed while you looked away
    // were indistinguishable from nothing having happened. It gets a job entry
    // for the same reason generations do: somewhere the answer stays put.
    const jobId = startJob({
      type: 'lipsync',
      shotId,
      shotName: shot.name || 'Shot',
      model: 'fal-ai/sync-lipsync',
      prompt: `Lipsync ${pathBaseName(shot.selectedVideo)} to ${pathBaseName(shot.lipSyncAudio)}`
    });
    showToast('Lip-sync started — track it in the Batch Manager.', 'info');

    // A lip-sync is a take of its own: made from the video take that was
    // selected and the shot's audio, both recorded as its inputs, and
    // selected in its place.
    const take = {
      shotId,
      kind: 'video',
      purpose: 'lipsync',
      name: `Lipsynced_${Date.now().toString().slice(-4)}`,
      prompt: `Lipsync synced with: ${pathBaseName(shot.lipSyncAudio)}`,
      inputs: [
        { role: 'video', path: shot.selectedVideo, via: 'selection' },
        { role: 'audio', path: shot.lipSyncAudio, via: 'explicit' }
      ],
      parentTakeId: findDocShot(docRef.current, shotId)?.selection?.video || null
    };

    beginLiveJob(jobId);
    try {
      const res = await apiFetch(`/api/lipsync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoPath: shot.selectedVideo,
          audioPath: shot.lipSyncAudio,
          ...ledgerFields(jobId, { take })
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync failed');

      recordGeneration({ ...take, path: data.filePath, provider: data.provider || null, jobId });

      finishJob(jobId, { status: 'completed', outputPath: data.filePath });
      showToast('Lip-sync complete! Output added and selected.', 'success');
    } catch (err) {
      console.error(err);
      finishJob(jobId, { status: 'failed', error: err.message });
      showToast(`Lip sync failed: ${err.message}`, 'error');
    } finally {
      endLiveJob(jobId);
      setLoadingStates(prev => ({ ...prev, [key]: false }));
    }
  };

  /**
   * A response body, whether or not it turned out to be JSON.
   *
   * `await res.json()` on an Express 404 throws `Unexpected token '<'`, because
   * the body is an HTML error page — which says nothing about the actual
   * problem. And the actual problem is almost always the same one: the route
   * exists in the source but not in the process still running from before the
   * edit. Node caches modules; the backend has to be restarted.
   */
  const readJsonResponse = async (res) => {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      if (res.status === 404) {
        return { error: 'The backend does not have this endpoint — it is still running the build from before this change. Restart it with "node server.js".' };
      }
      return { error: `The backend replied with ${res.status} and no JSON: ${text.slice(0, 160)}` };
    }
  };

  const pathBaseName = (p) => {
    if (!p) return '';
    return p.split('/').pop().split('\\').pop();
  };


  // --- EXTERNAL FILE UPLOADS TO GALLERY OVERLAYS ---
  const handleGalleryImageUpload = async (e, dest = 'gallery') => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    const key = dest === 'ref' ? 'ref_upload' : 'img_upload';
    setLoadingStates(prev => ({ ...prev, [key]: true }));

    try {
      const uploaded = await Promise.all(files.map(async (file, index) => {
        const formData = new FormData();
        formData.append('file', file);
        const res = await apiFetch(`/api/upload`, { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Upload failed');
        return { file, data, index };
      }));

      if (dest === 'ref') {
        // Each new entry goes to the front of the board, so they are added
        // last to first to land in the order they were picked.
        [...uploaded].reverse().forEach(({ file, data }) => addToLibrary({
          path: data.filePath,
          kind: 'image',
          name: file.name.replace(/\.[^.]+$/, ''),
          origin: { type: 'imported' },
          reference: { kind: 'other' }
        }));
        const newPaths = uploaded.map(({ data }) => data.filePath);
        if (generationModal?.type === 'image') {
          const capacity = refImageCapacity('image', genModalModel);
          setGenModalInputImages(prev => [...prev, ...newPaths].slice(0, capacity));
        }
        showToast(`${newPaths.length} reference image${newPaths.length === 1 ? '' : 's'} added.`, 'success');
      } else {
        uploaded.forEach(({ file, data }) => addToLibrary({
          path: data.filePath,
          kind: 'image',
          name: file.name,
          notes: 'Uploaded asset',
          origin: { type: 'imported' }
        }));
        showToast(`${uploaded.length} image${uploaded.length === 1 ? '' : 's'} added to gallery.`, 'success');
      }
    } catch (err) {
      console.error(err);
      showToast(`Upload failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, [key]: false }));
    }
  };

  const handleGalleryVideoUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);
    setLoadingStates(prev => ({ ...prev, vid_upload: true }));

    try {
      const res = await apiFetch(`/api/upload`, { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');

      addToLibrary({
        path: data.filePath,
        kind: 'video',
        name: file.name,
        notes: 'Uploaded asset',
        origin: { type: 'imported' }
      });
      showToast('Video added to gallery.', 'success');
    } catch (err) {
      console.error(err);
      showToast(`Upload failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, vid_upload: false }));
    }
  };

  /**
   * Re-read the project's assets folder.
   *
   * This is the catch-all image source — captured frames, hand-copied files,
   * anything the named galleries never learned about. Split out from the
   * selector below so the shot picker can refresh it without also opening a
   * different dialog. Resolves either way; a failure just means the picker
   * shows the sources it does know about.
   */
  const fetchProjectImages = async () => {
    setLoadingStates(prev => ({ ...prev, project_images: true }));
    try {
      const res = await apiFetch(`/api/project-images`);
      if (!res.ok) {
        showToast('Failed to load project images', 'error');
        return false;
      }
      setProjectImagesList(await res.json());
      return true;
    } catch (err) {
      console.error(err);
      showToast('Error loading project images', 'error');
      return false;
    } finally {
      setLoadingStates(prev => ({ ...prev, project_images: false }));
    }
  };

  const openProjectImageSelector = async (target) => {
    if (await fetchProjectImages()) setProjectImagesSelector({ target });
  };

  const selectProjectImage = (image) => {
    if (projectImagesSelector.target === 'asset') {
      setAssetEditor(prev => {
        if (!prev) return prev;
        if ((prev.images || []).includes(image.path)) return prev;
        return {
          ...prev,
          images: [...(prev.images || []), image.path],
          primaryImage: prev.primaryImage || image.path
        };
      });
      setProjectImagesSelector(null);
      return;
    }
    if (projectImagesSelector.target === 'ref') {
      if (referenceImages.some(r => r.path === image.path)) {
        showToast('This image is already on the reference board.', 'warning');
        setProjectImagesSelector(null);
        return;
      }
      // A file already in the project folder: it goes on the board as the
      // media it is, keeping whatever the document already knows about it.
      const newRef = { name: image.name.replace(/\.[^.]+$/, '') };
      addToLibrary({ path: image.path, kind: 'image', name: newRef.name, reference: { kind: 'other' } });

      // Adding from inside the generation modal means "use this now", so it goes
      // straight into the inputs — trimmed to what the model will actually read.
      if (generationModal?.type === 'image' || generationModal?.type === 'video') {
        const capacity = refImageCapacity(generationModal.type, genModalModel);
        setGenModalInputImages(prev => [...prev, image.path].slice(0, capacity));
      }

      // Adding from the board itself does not silently attach to whatever shot
      // happens to be active — that hidden side effect is why references used to
      // turn up on shots nobody assigned them to. Use the panel's Assign for it.
      showToast(`Added ${newRef.name} to the reference board.`, 'success');
    }
    setProjectImagesSelector(null);
  };

  // --- REFERENCE BOARD ------------------------------------------------------

  /**
   * Apply the assign dialog's result: attach where a target was ticked, detach
   * where one was unticked. Both halves in one state update so a single edit
   * cannot half-apply.
   */
  const handleApplyAssignments = (refIds, toAssign, toUnassign, options) => {
    // A reference's id is its media id, so these are bindings of media.
    commit(d => {
      let next = d;
      if (toUnassign.length > 0) next = commands.unbindMedia(next, refIds, toUnassign);
      if (toAssign.length > 0) next = commands.bindMedia(next, refIds, toAssign, options || {});
      return next;
    });

    const parts = [];
    if (toAssign.length) parts.push(`attached to ${toAssign.length}`);
    if (toUnassign.length) parts.push(`detached from ${toUnassign.length}`);
    showToast(
      `${refIds.length} reference${refIds.length === 1 ? '' : 's'} ${parts.join(' and ')}${options?.enabled === false ? ' — held back until you switch them on' : ''}.`,
      'success'
    );
  };

  /** Detach from specific targets, or from everywhere when targets is null. */
  const handleUnassignReferences = (refIds, targets) => {
    commit(d => commands.unbindMedia(d, refIds, targets));
    showToast(targets ? 'Reference detached.' : `${refIds.length} reference${refIds.length === 1 ? '' : 's'} detached everywhere.`);
  };

  /**
   * Patch a set of references. `patch` may be an object applied to all of them,
   * or a function of the reference for per-item values such as merging tags.
   */
  /**
   * Link unassigned references to assets by reading their filenames.
   *
   * Proposes rather than applies. A wrong link is invisible — it rides along
   * with every future generation of that character and only shows up in an
   * output — so the guesses go in front of you first, with the near-ties
   * flagged.
   */
  const handleAutoAssignReferences = () => {
    if (assetLibrary.length === 0) {
      showToast('No assets to match against — define some first.', 'warning');
      return null;
    }
    const proposals = autoAssignReferences({ references: referenceImages, assetLibrary });
    if (proposals.length === 0) {
      showToast('No filenames matched an asset tag or name.', 'info');
      return null;
    }
    return proposals;
  };

  const handleApplyRefProposals = (proposals) => {
    const byAsset = new Map();
    proposals.forEach(({ refId, assetId }) => {
      if (!byAsset.has(assetId)) byAsset.set(assetId, []);
      byAsset.get(assetId).push(refId);
    });
    byAsset.forEach((refIds, assetId) => handleUpdateReferences(refIds, { assetId }));
    showToast(`Linked ${proposals.length} reference${proposals.length === 1 ? '' : 's'}.`, 'success');
  };

  const handleUpdateReferences = (refIds, patch) => {
    // `patch` is in the panel's terms (name, kind, tags, notes, assetId) and
    // `updateReference` puts each on the media record or its board entry, or
    // turns an asset link into a binding on that asset's look.
    commit(d => refIds.reduce((next, id) => {
      const entry = typeof patch === 'function'
        ? patch(referencesView(next).find(ref => ref.id === id) || { id })
        : patch;
      return commands.updateReference(next, id, entry || {});
    }, d));
  };

  const handleLinkReferencesToAsset = (refIds, assetId) => {
    handleUpdateReferences(refIds, { assetId });
    showToast(assetId ? 'Linked to asset.' : 'Unlinked.');
  };

  /**
   * Turn a selection into a new asset.
   *
   * The images are *linked*, not copied: the asset's own pool used to receive
   * duplicate paths off the board, leaving two records for one file that then
   * drifted apart. Here the reference stays the single record and the asset
   * points at it.
   */
  const handleCreateAssetFromReferences = (refs) => {
    if (refs.length === 0) return;
    const paths = refs.map(ref => ref.path);
    const suggestedTag = (refs[0].name || 'Asset').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9]/g, '') || 'Asset';

    setAssetEditor({
      tag: suggestedTag,
      type: refs[0].kind === 'scenery' ? 'environment' : (ASSET_TYPES.some(t => t.id === refs[0].kind) ? refs[0].kind : 'character'),
      name: refs[0].name || '',
      description: refs.map(ref => ref.notes).filter(Boolean).join('; '),
      images: paths,
      primaryImage: paths[0],
      inputImages: [],
      imagePrompt: '',
      imageModel: null,
      imageResolution: null,
      applyGlobalPrompts: false,
      // Remembered so saving the asset can stamp its id back onto the sources.
      linkedReferenceIds: refs.map(ref => ref.id)
    });
    setReferencePanelOpen(false);
  };

  const handleDeleteReferences = (refIds) => {
    // Off the board, along with every assignment that used it. The file
    // itself stays in the library.
    commit(d => refIds.reduce((next, id) => commands.setReference(next, id, null), d));
    showToast(`${refIds.length} reference${refIds.length === 1 ? '' : 's'} removed from the board.`);
  };

  /** Flip whether one resolved entry is uploaded with this shot's generations. */
  const toggleShotReferenceEntry = (shot, entry) => {
    if (entry.inherited) {
      // An inherited reference is switched per shot, so the scene keeps it for
      // every other shot that wants it.
      const current = shot.refExclusions || [];
      const next = current.includes(entry.ref.id)
        ? current.filter(id => id !== entry.ref.id)
        : [...current, entry.ref.id];
      handleUpdateShotField(shot.id, 'refExclusions', next);
      return;
    }
    commit(d => commands.setBindingEnabled(d, entry.edge.id, !entry.enabled));
  };

  /**
   * One-click "Add to ref board" for gallery stills. Shot outputs are never
   * auto-registered (they would flood the board with takes); this is the
   * deliberate opt-in for the keepers.
   */
  const handleAddPathToBoard = (path, name = '') => {
    if (!path) return;
    if (referenceImages.some(r => r.path === path)) {
      showToast('Already on the reference board.', 'warning');
      return;
    }
    addToLibrary({
      path,
      kind: 'image',
      name: String(name).replace(/\.[^.]+$/, '') || 'Still',
      reference: { kind: 'other' }
    });
    showToast('Added to the reference board.', 'success');
  };

  /** Promote an auto/inherited reference to a shot-scope edge — it survives model swaps and batches. */
  const handlePinReferenceToShot = (shotId, refId) => {
    commit(d => commands.bindMedia(d, [refId], [{ scope: 'shot', targetId: shotId }]));
    showToast('Reference pinned to this shot.', 'success');
  };

  /** Opt this shot out of a board-contributed reference (auto-attached or inherited). */
  const handleExcludeReferenceFromShot = (shot, refId) => {
    const current = shot.refExclusions || [];
    if (!current.includes(refId)) {
      handleUpdateShotField(shot.id, 'refExclusions', [...current, refId]);
    }
  };

  const toggleSceneReferenceEntry = (entry) => {
    // A project-wide reference is only shown here for context. Toggling it from
    // a scene header would quietly switch it off for the whole film, which is
    // never what the click meant — that decision belongs to the board.
    if (entry.inherited) {
      showToast('That one is assigned to the whole project — change it in the reference board.', 'warning');
      return;
    }
    commit(d => commands.setBindingEnabled(d, entry.edge.id, !entry.enabled));
  };

  /** Everything in play for a shot, with provenance and send state. */
  const shotReferenceEntries = (shot) => resolveShotReferences({
    shot,
    scene: scenes.find(s => (s.shots || []).some(sh => sh.id === shot.id)),
    references: referenceImages,
    assignments: refAssignments
  });

  /** Just the paths a generation for this shot should receive, in send order. */
  const shotReferencePaths = (shot) => enabledReferencePaths({
    shot,
    scene: scenes.find(s => (s.shots || []).some(sh => sh.id === shot.id)),
    references: referenceImages,
    assignments: refAssignments
  });

  /**
   * Copy board references into assets' own image pools, ticked to send.
   *
   * A push, not a link. Once the paths are in the asset's `images` it owns
   * them — the existing per-image checkbox unticks one, the ✕ deletes it — with
   * no trip back to the board. Re-running it on images an asset already has
   * simply re-ticks them, which makes it double as "switch these back on".
   */
  const handleAddReferencesToAssets = (refIds, assetIds) => {
    const paths = referenceImages.filter(r => refIds.includes(r.id)).map(r => r.path).filter(Boolean);
    if (paths.length === 0) return;

    const targets = new Set(assetIds);
    const applyTo = (asset) => {
      const images = [...new Set([...(asset.images || []), ...paths])];
      return {
        ...asset,
        images,
        primaryImage: asset.primaryImage || images[0] || null,
        // Ticked on arrival. Capacity is not clamped here: the asset editor
        // already flags an over-full selection and shows where the model's cut
        // falls, and silently dropping some of what you just added would be
        // less obvious than showing it and saying so.
        inputImages: [...new Set([...assetInputImages(asset), ...paths])]
      };
    };

    // Into each asset's default look, ticked to send, as the editor would.
    commit(d => {
      let next = d;
      for (const assetId of assetIds) {
        const look = lookFor(next, assetId);
        if (!look) continue;
        for (const mediaId of refIds) {
          next = commands.addLookImage(next, assetId, look.id, mediaId, { enabled: true });
          next = commands.setEnabled(next, assetId, look.id, mediaId, true);
        }
      }
      return next;
    });
    // Keep an open editor in step rather than letting it save over the change.
    setAssetEditor(prev => (prev && targets.has(prev.id) ? applyTo(prev) : prev));

    showToast(
      `${paths.length} image${paths.length === 1 ? '' : 's'} added to ${assetIds.length} asset${assetIds.length === 1 ? '' : 's'}, ticked to send.`,
      'success'
    );
  };

  const handleRenameAsset = (galleryType, id, newName) => {
    if (!newName.trim()) return;
    // A gallery entry and a board entry are both a media record, and a file
    // has one name wherever it is shown.
    commit(d => commands.updateMedia(d, id, { name: newName }));
    showToast('Asset renamed');
  };

  const handleDeleteAsset = (galleryType, id) => {
    if (galleryType === 'images' || galleryType === 'videos') {
      // Taking a file out of the gallery archives its record and clears any
      // shot that was showing it. The takes that made it stay in their
      // shots, and the file stays on disk.
      saveProjectState(commit(d => commands.archiveMedia(d, id)));
    } else if (galleryType === 'reference') {
      handleDeleteReferences([id]);
      return;
    }
    showToast('Asset deleted');
  };

  /**
   * Open the picker, and refresh the assets-folder listing while it loads.
   *
   * That listing is the catch-all source — captured frames, hand-copied files,
   * anything the named galleries never learned about — so it has to be current
   * rather than whatever was fetched the last time some other dialog needed it.
   */
  const openMediaPicker = (shotId, kind, { field = null, current = null, onPick = null } = {}) => {
    setMediaPicker({ shotId, kind, field, current, onPick });
    if (kind === 'image') fetchProjectImages();
  };

  const handlePickShotMedia = (path) => {
    if (!mediaPicker) return;
    const { shotId, kind, onPick } = mediaPicker;
    if (onPick) {
      onPick(path);
      setMediaPicker(null);
      return;
    }
    const field = mediaPicker.field || (kind === 'video' ? 'selectedVideo' : 'selectedImage');
    handleUpdateShotField(shotId, field, path);
    setMediaPicker(null);
    showToast(`${kind === 'video' ? 'Clip' : 'Image'} set${path ? '' : ' — slot cleared'}.`, 'success');
  };

  /**
   * The frame the neighbouring shot offers, so two shots meet on one image: the
   * end of the previous clip for a first frame, the start of the next shot for
   * a last frame. Resolves to a project path, or null after saying why not.
   */
  const neighbourFrame = async (shotId, field) => {
    const index = shots.findIndex(s => s.id === shotId);
    const other = shots[field === 'firstFrame' ? index - 1 : index + 1];
    if (index < 0 || !other) {
      showToast(field === 'firstFrame' ? 'There is no shot before this one.' : 'There is no shot after this one.', 'warning');
      return null;
    }
    if (field === 'lastFrame') {
      const start = other.firstFrame || other.selectedImage;
      if (!start) showToast(`${other.name || 'The next shot'} has no image to end on yet.`, 'warning');
      return start || null;
    }
    if (!other.selectedVideo) {
      if (!other.lastFrame) showToast(`${other.name || 'The previous shot'} has no clip or last frame yet.`, 'warning');
      return other.lastFrame || null;
    }
    setLoadingStates(prev => ({ ...prev, capture: true }));
    try {
      const path = await captureLastFrame(other.selectedVideo);
      addToLibrary({
        path, kind: 'image', name: `${other.name || 'Shot'} last frame`, notes: '',
        origin: { type: 'captured', sourceMediaId: mediaByPath(docRef.current, other.selectedVideo)?.id || null, atSec: null }
      });
      return path;
    } catch (err) {
      showToast(`Could not read the end of that clip: ${err.message}`, 'error');
      return null;
    } finally {
      setLoadingStates(prev => ({ ...prev, capture: false }));
    }
  };

  /** Bring an image from disk into the project; resolves to its path, or null after saying why not. */
  const uploadFrame = async (file) => {
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch('/api/upload', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'the upload was refused');
      addToLibrary({ path: data.filePath, kind: 'image', name: file.name.replace(/\.[^.]+$/, ''), notes: '', origin: { type: 'imported' } });
      return data.filePath;
    } catch (err) {
      showToast(`Could not add that image: ${err.message}`, 'error');
      return null;
    }
  };

  const handleSetSelect = (galleryType, assetPath) => {
    if (!activeShotId) {
      showToast('Please select a shot first.', 'warning');
      return;
    }
    if (galleryType === 'images') {
      handleUpdateShotField(activeShotId, 'selectedImage', assetPath);
      showToast('Image set as active select');
      setActiveOverlay(null);
    } else if (galleryType === 'videos') {
      handleUpdateShotField(activeShotId, 'selectedVideo', assetPath);
      showToast('Video set as active select');
      setActiveOverlay(null);
    }
  };

  // --- CHECKPOINTS ---
  // Named snapshots of everything — shot list, settings, galleries, the edit —
  // kept beside the project. Cheap enough to take freely because they share the
  // project's media rather than copying it.

  const loadCheckpoints = async () => {
    try {
      const res = await apiFetch('/api/checkpoints');
      const data = await res.json();
      if (res.ok) setCheckpoints(data.checkpoints || []);
    } catch (err) {
      console.error('Could not list checkpoints:', err);
    }
  };

  const saveCheckpoint = async (name, { quiet = false } = {}) => {
    const res = await apiFetch('/api/checkpoints', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, state: buildStatePayload() })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not save the checkpoint.');
    if (!quiet) showToast(`Checkpoint "${data.checkpoint.name}" saved.`, 'success');
    return data.checkpoint;
  };

  const handleSaveCheckpoint = async () => {
    setLoadingStates(prev => ({ ...prev, checkpoint: true }));
    try {
      await saveCheckpoint(checkpointName);
      setCheckpointName('');
      await loadCheckpoints();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, checkpoint: false }));
    }
  };

  /**
   * Load a checkpoint back over the current state.
   *
   * The current state is snapshotted first, so this can never lose work and
   * does not need a scary confirmation — if it was the wrong checkpoint, the
   * one above it in the list is where you just were.
   */
  const handleRestoreCheckpoint = async (checkpoint) => {
    setLoadingStates(prev => ({ ...prev, checkpoint: true }));
    try {
      await saveCheckpoint(`Before restoring "${checkpoint.name}"`, { quiet: true });

      const res = await apiFetch(`/api/checkpoints/${checkpoint.id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not read the checkpoint.');

      // A checkpoint saved by an older version is migrated in memory as it is
      // loaded; its file is left as it was.
      applyLoadedState(data.checkpoint.state || {});
      await saveProjectState();
      await loadCheckpoints();
      setActiveOverlay(null);
      showToast(`Restored "${checkpoint.name}". Your previous state was saved as a checkpoint first.`, 'success');
    } catch (err) {
      showToast(`Restore failed: ${err.message}`, 'error');
    } finally {
      setLoadingStates(prev => ({ ...prev, checkpoint: false }));
    }
  };

  const handleDeleteCheckpoint = async (checkpoint) => {
    try {
      const res = await apiFetch(`/api/checkpoints/${checkpoint.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json()).error || 'Delete failed');
      setCheckpoints(prev => prev.filter(entry => entry.id !== checkpoint.id));
    } catch (err) {
      showToast(`Could not delete: ${err.message}`, 'error');
    }
  };

  // --- STATE IMPORT/EXPORT ---
  const handleExportState = () => {
    // Built by the same function autosave and Save As use. It used to list the
    // fields by hand, which meant anything added later — the edit, the tag
    // flags — quietly failed to export.
    const payload = buildStatePayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'project_state.json';
    link.click();
    URL.revokeObjectURL(url);
    showToast('Project State JSON exported.');
  };

  // Both import buttons run the same normaliser, so a shot-list document works
  // through "Import State JSON" and a full export works through "Import Shot
  // List". Previously the legacy path only understood `assetLibrary`, so an
  // LLM-authored file's `assets` were silently discarded.
  const handleImportState = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      let parsed;
      try {
        parsed = JSON.parse(evt.target.result);
      } catch (err) {
        showToast('JSON Parse Error: ' + err.message, 'error');
        return;
      }
      try {
        applyImportedDocument(parsed, 'replace', { restoreGalleries: true });
        showToast('Project state imported.', 'success');
      } catch (err) {
        showToast('Import failed: ' + err.message, 'error');
      }
    };
    reader.readAsText(file);
  };

  // Filter batch jobs active count
  const activeJobsCount = batchJobs.filter(j => j.status === 'running').length;

  const activeScene = scenes.find(s => s.id === activeSceneId) || scenes[0];
  const activeSceneShots = activeScene ? (activeScene.shots || []) : [];

  // Hosted build, no usable folder yet. This used to gate the whole app behind
  // a folder picker on first paint, which meant you had to commit to a place on
  // disk before you could even look around. Nothing here needs a folder until
  // something is written, so it is a banner now — the picker comes when the
  // work does.
  const folderNotice = runtimeMode !== 'static' || folderNoticeDismissed ? null
    : !projectFs.isFileSystemAccessSupported() ? 'unsupported'
    : needsFolderPermission ? 'reconnect'
    : project.needsFolder ? 'none'
    : null;

  // The editor is a separate view, not an overlay: it unmounts the creation UI
  // entirely so the two never have to share layout or keyboard shortcuts.
  if (view === 'edit') {
    return (
      <EditView
        project={doc}
        edit={edit}
        setEdit={setEdit}
        onAddMedia={mediaIdFor}
        videoDuration={videoDuration}
        onToast={showToast}
        onJobStart={startJob}
        onJobUpdate={finishJob}
        onClose={() => setView('create')}
        banner={(
          <>
            <SaveGuardBanner
              block={saveBlock}
              onReload={reloadProjectState}
              onForce={forceSaveProjectState}
            />
            <SchemaUpgradeBanner
              upgrade={schemaUpgrade}
              onAccept={acceptSchemaUpgrade}
              onDismiss={() => setSchemaUpgrade(null)}
            />
          </>
        )}
      />
    );
  }

  // What the workspace files read. The render tree lives in src/workspaces/, one
  // file per part of the interface; each is handed this and takes from it the
  // state and handlers it uses. A name they read has to be listed here.
  const studio = {
    activeJobsCount, activeLlm, activeOverlay, activeScene, activeSceneId, activeSceneShots,
    activeShotId, activeShotImagePromptGroup, activeShotVideoPromptGroup,
    appendAssetTagToModalPrompt, appendSnippetToModalPrompt, assetBatchCandidates, assetBatchDialog,
    assetEditor, assetEditorModel, assetImpact, assetLibrary, assetPostPrompt, assetPrePrompt,
    assetRefCapacity, assetUploadRef, attachTagsForImages, attachTagsForVideos, audioInputRefs,
    batchCandidates, batchConcurrency, batchDialog, batchJobs, batchOnlyDirty, batchOnlyMissing,
    batchRunner, browseForPath, buildAssetPrompt, buildPrompt, checkpointName, checkpoints,
    cleanFiles, concatenatedVideo, cropAspectHeight, cropAspectWidth, cropDragStart, cropImgRef,
    cropWidthPercent, cropX, cropY, dirtyMap, doc, draggedIndex, dreamRun, editorAssetRecord,
    editorLookUsage, gatherAssetContext, generationModal, genModalAttachTags, genModalAutoBare,
    genModalAutoContext, genModalAutoInstructions, genModalAutoOpen, genModalCaret,
    genModalDecorations, genModalDuration, genModalEffectiveOpen, genModalExcludedImages,
    genModalInputImages, genModalInputRef, genModalLastFrame, setGenModalLastFrame, neighbourFrame, uploadFrame, genModalModel, genModalOverride, genModalPrompt,
    genModalRes, genModalSelection, genModalUsePost, genModalUsePre, handleAddLook,
    handleAddMediaRef, handleAddPathToBoard, handleAddScene, handleAddShot,
    handleApplyGeneratedScript, handleAssetImageUpload, handleAudioUpload,
    handleAutoGeneratePromptInModal, handleAutoWriteAssetPrompt, handleCancelBatch,
    handleCaptureVideoFrame, handleClearBatchLog, handleConcatenateScene, handleCopyLlmPrompt,
    handleCreateMissingAssets, handleCreateProject, handleDeleteAsset, handleDeleteAssetEntry,
    handleDeleteCheckpoint, handleDeleteLook, handleDeleteNestedOutput, handleDeleteScene,
    handleDeleteShot, handleDeselectSentImage, handleDragEnd, handleDragMove, handleDragStart,
    handleExcludeReferenceFromShot, handleExecuteCrop, handleExportProject, handleGalleryImageUpload,
    handleGalleryVideoUpload, handleGenerateAgain, handleGenerateAssetImage, handleGenerateForShots,
    handleGenerateFromComposer, handleGenerateScript, handleImageDoubleClick,
    handleImportAssetsFromProject, handleImportPastedShotList, handleImportShotList,
    handleMakeDefaultLook, handleMediaRefUpload, handleOpenProject, handlePickShotMedia,
    handlePinReferenceToShot, handlePlanCleanFiles, handleRedo, handleRegenerateStale,
    handleRemoveMediaRef, handleRenameAsset, handleRenameScene, handleRenderWatermark,
    handleRestoreCheckpoint, handleRevealInExplorer, handleRunAssetBatch, handleRunBatch,
    handleRunLipSync, handleSaveAsset, handleSaveCheckpoint, handleSaveProjectAs, handleSetShotLook,
    handleStitchCompilation, handleSwitchLook, handleTriggerGeneration, handleUndo,
    handleUpdateSceneField, handleUpdateShotField, handleWatermarkUpload, handleWheelZoom,
    handleWriteAllPrompts, handleZoom, history, imageGallery, imageModel, imageResolution,
    imgNaturalSize, importReport, inlineAffix, isCropping, isDraggable, isDraggingCrop,
    isShotCollapsed, llmModel, llmModelsList, llmPromptSource, loadingStates, mediaPicker,
    mediaRefDrafts, moveShot, newProjectDraft, openAssetEditor, openGenerationModal, openMediaPicker,
    openProjectImageSelector, panOffset, pasteImport, pathBaseName, pipelineRunRef, postPrompt,
    prePrompt, project, projectImagesList, projectModelDefaults, promptSettings, promptSnippets,
    refAssignments, refBoardPicker, referenceImages, referencePanelOpen, resolveShotModelSettings,
    resolveShotPrompt, runtimeMode, saveProjectState, scenes, scriptGenBusy, scriptGenIdea,
    scriptGenOpen, scriptGenPreview, setActiveLlm, setActiveOverlay, setActiveSceneId,
    setActiveShotId, setActiveShotImagePromptGroup, setActiveShotVideoPromptGroup,
    setAssetBatchDialog, setAssetEditor, setBatchConcurrency, setBatchDialog, setBatchOnlyDirty,
    setBatchOnlyMissing, setCheckpointName, setCollapsedShots, setConcatenatedVideo,
    setCropAspectHeight, setCropAspectWidth, setCropDragStart, setCropWidthPercent, setCropX,
    setCropY, setDraggedIndex, setDreamOpen, setGenerationModal, setGenModalAttachTags,
    setGenModalAutoBare, setGenModalAutoContext, setGenModalAutoInstructions, setGenModalAutoOpen,
    setGenModalDecorations, setGenModalDuration, setGenModalEffectiveOpen, setGenModalExcludedImages,
    setGenModalInputImages, setGenModalModel, setGenModalOverride, setGenModalRes,
    setGenModalUsePost, setGenModalUsePre, setImageModel, setImgNaturalSize, setImportReport,
    setIsCropping, setIsDraggable, setIsDraggingCrop, setLlmModel, setLlmPromptSource,
    setMediaPicker, setMediaRefDrafts, setNewProjectDraft, setPasteImport, setPipelineOpen,
    setPromptSnippets, setRefBoardPicker, setReferencePanelOpen, setScriptGenIdea, setScriptGenOpen,
    setShowOnlyStale, setTakeCount, setVideoModel, setView, setViewingPromptText, setZoomImage, shotListInputRef,
    shotReferenceEntries, shotReferencePaths, shots, shotsForScope, showOnlyStale, showToast, takeCount,
    toggleAssetInputImage, toggleSceneReferenceEntry, toggleShotCollapse, toggleShotReferenceEntry,
    updateModalPrompt, updateScenes, videoDuration, videoGallery, videoModel, videoPostPrompt,
    videoPrePrompt, watermarkImage, watermarkInputRef, zoomImage, zoomImageUrl, zoomScale
  };

  return (
    <div className="app-container">
      {/* Autosave has stopped. Above everything, because everything below it is
          no longer being written to disk. */}
      <SaveGuardBanner
        block={saveBlock}
        onReload={reloadProjectState}
        onForce={forceSaveProjectState}
      />
      {/* The project file is still in the older format, or was just converted. */}
      <SchemaUpgradeBanner
        upgrade={schemaUpgrade}
        onAccept={acceptSchemaUpgrade}
        onDismiss={() => setSchemaUpgrade(null)}
      />

      {/* Toast Warning/Notifications */}
      {toast && (
        <div className="toast">
          <Sparkles size={16} />
          <span>{toast.message}</span>
        </div>
      )}

      <AppHeader studio={studio} />

      {/* Hosted build, folder not settled yet. Informational, never blocking:
          look around all you like, the picker is one click away when you have
          something worth keeping. */}
      {folderNotice && (
        <div
          className="glass-panel"
          style={{
            margin: '12px 24px 0', padding: '10px 14px', display: 'flex', alignItems: 'center',
            gap: '12px', flexWrap: 'wrap', background: 'var(--mark-soft)',
            border: '1px solid var(--border-light)'
          }}
        >
          <AlertTriangle size={15} style={{ flexShrink: 0, color: 'var(--accent)' }} />
          <span style={{ flex: 1, minWidth: '260px', fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
            {folderNotice === 'unsupported' ? (
              <>
                This browser can't open local folders, so nothing can be saved. MovieMaker keeps projects as
                real files on your disk via the File System Access API — Chrome, Edge and other Chromium
                browsers. Open this page there when you're ready to work for real.
              </>
            ) : folderNotice === 'reconnect' ? (
              <>
                <strong style={{ color: 'var(--text-main)' }}>{projectFs.getActiveName()}</strong> is waiting —
                your browser needs one click to re-grant access before it loads and saves again.
              </>
            ) : (
              <>
                Nothing is being saved yet. Choose a folder when you're ready — the project file and every
                generated image and video are written straight into it, with nothing uploaded to this site.
              </>
            )}
          </span>
          {folderNotice === 'reconnect' && (
            <button className="btn btn-primary" style={{ fontSize: '13px', }} onClick={handleReconnectFolder}>
              <FolderOpen size={13} /> Reconnect
            </button>
          )}
          {folderNotice !== 'unsupported' && (
            <button
              className={folderNotice === 'reconnect' ? 'btn btn-secondary' : 'btn btn-primary'}
              style={{ fontSize: '13px', padding: '5px 12px' }}
              disabled={loadingStates.project}
              onClick={() => adoptStaticProject()}
            >
              {loadingStates.project ? <RefreshCw className="spinner" size={13} /> : <FolderOpen size={13} />}
              {folderNotice === 'reconnect' ? 'Different folder…' : 'Choose project folder…'}
            </button>
          )}
          <button
            className="btn btn-secondary"
            title="Hide this — the project name in the header always says where you stand"
            style={{ padding: '5px', borderRadius: '50%' }}
            onClick={() => setFolderNoticeDismissed(true)}
          >
            <X size={13} />
          </button>
        </div>
      )}

      <ShotsWorkspace studio={studio} />

      <GenerationDialog studio={studio} />

      <StoryboardOverlay studio={studio} />

      <ProjectsOverlay studio={studio} />

      <AssetsWorkspace studio={studio} />

      <ShotDialogs studio={studio} />

      {/* --- A4b. DREAM --- */}
      {dreamOpen && (
        <DreamDialog
          settings={dreamSettings}
          onChange={setDreamSettings}
          scenes={scenes}
          assetLibrary={assetLibrary}
          defaults={{ imageModel, imageResolution, videoModel, videoResolution, videoDuration, attachTagsForVideos }}
          run={dreamRun}
          onRun={handleRunDream}
          onStop={handleStopDream}
          onClose={() => setDreamOpen(false)}
        />
      )}

      {/* --- A4b1. PIPELINE --- */}
      {pipelineOpen && (
        <PipelinePanel
          stages={buildPipelineStages().map(stage => ({ id: stage.id, label: stage.label }))}
          estimate={pipelineEstimate}
          skip={pipelineSkip}
          onToggleSkip={(stageId) => setPipelineSkip(prev => {
            const next = new Set(prev);
            if (next.has(stageId)) next.delete(stageId); else next.add(stageId);
            return next;
          })}
          runState={pipelineRunState}
          running={Boolean(pipelineRunRef.current)}
          idea={pipelineIdea}
          onIdeaChange={setPipelineIdea}
          showIdeaBox={shots.length === 0}
          llmControls={(
            <div style={{ display: 'flex', gap: '10px', marginTop: '6px' }}>
              <select className="select-field" value={activeLlm} onChange={(e) => setActiveLlm(e.target.value)}>
                {LLM_PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
              <select className="select-field" value={llmModel} onChange={(e) => setLlmModel(e.target.value)}>
                {llmModelsList.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </div>
          )}
          onRun={handleRunPipeline}
          onPause={() => pipelineRunRef.current?.pause()}
          onResume={() => pipelineRunRef.current?.resume()}
          onCancel={() => pipelineRunRef.current?.cancel()}
          onClose={() => setPipelineOpen(false)}
        />
      )}

      <ImportDialogs studio={studio} />

      <GalleryWorkspace studio={studio} />

      {/* --- REFERENCE BOARD (docked panel, not a modal — see ReferencePanel) --- */}
      {referencePanelOpen && (
        <ReferencePanel
          references={referenceImages}
          assignments={refAssignments}
          scenes={scenes}
          assetLibrary={assetLibrary}
          activeSceneId={activeSceneId}
          activeShotId={activeShotId}
          busy={loadingStates.ref_upload || loadingStates.project_images}
          onClose={() => setReferencePanelOpen(false)}
          onApplyAssignments={handleApplyAssignments}
          onAddToAssets={handleAddReferencesToAssets}
          onUnassign={handleUnassignReferences}
          onUpdateReferences={handleUpdateReferences}
          onAutoAssign={handleAutoAssignReferences}
          onApplyAutoAssign={handleApplyRefProposals}
          onDeleteReferences={handleDeleteReferences}
          onLinkToAsset={handleLinkReferencesToAsset}
          onCreateAssetFrom={handleCreateAssetFromReferences}
          onUpload={(files) => handleGalleryImageUpload({ target: { files } }, 'ref')}
          onAddFromProject={() => openProjectImageSelector('ref')}
          onPreview={(ref) => handleImageDoubleClick(ref.path, ref.name)}
        />
      )}

      {projectImagesSelector && (
        <div className="modal-overlay" onClick={() => setProjectImagesSelector(null)}>
          <div className="modal-window" style={{ maxWidth: '600px', width: '90%', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><FolderOpen size={20} /> Select Image from Project Assets</h2>
              <button className="btn btn-secondary" style={{ borderRadius: '50%' }} onClick={() => setProjectImagesSelector(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ flex: 1, overflowY: 'auto', padding: '16px' }}>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '12px' }}>
                Select an image file from the project's <code>assets/</code> folder to associate as reference.
              </div>
              {projectImagesList.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
                  No images found in the <code>assets/</code> directory. Copy some image files there first.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '12px' }}>
                  {projectImagesList.map((img) => (
                    <div
                      key={img.path}
                      className="media-card"
                      onClick={() => selectProjectImage(img)}
                      style={{ cursor: 'pointer', border: '1px solid var(--border-color)', borderRadius: '6px', overflow: 'hidden', display: 'flex', flexDirection: 'column', background: 'rgba(255,255,255,0.02)' }}
                    >
                      <div className="media-thumb-container" style={{ height: '90px', background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <AssetImage path={img.path} alt={img.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                      </div>
                      <div className="media-info" style={{ padding: '6px', fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'center' }} title={img.name}>
                        {img.name}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <SnippetsOverlay studio={studio} />

      {/* --- SETTINGS (tabbed — see SettingsPanel) --- */}
      {activeOverlay === 'settings' && (
        <SettingsPanel
          apiKeys={apiKeys}
          setApiKeys={setApiKeys}
          onSaveCredentials={saveConfig}
          isStatic={isStatic()}
          activeLlm={activeLlm} setActiveLlm={setActiveLlm}
          llmModel={llmModel} setLlmModel={setLlmModel}
          llmModelsList={llmModelsList}
          imageModel={imageModel} setImageModel={setImageModel}
          imageResolution={imageResolution} setImageResolution={setImageResolution}
          videoModel={videoModel} setVideoModel={setVideoModel}
          videoResolution={videoResolution} setVideoResolution={setVideoResolution}
          videoDuration={videoDuration} setVideoDuration={setVideoDuration}
          batchConcurrency={batchConcurrency} setBatchConcurrency={setBatchConcurrency}
          customModelCaps={customModelCaps}
          setCustomModelCap={(id, refImages) => setCustomModelCaps(prev => {
            if (!id) return prev;
            if (refImages === null || refImages === undefined) {
              const { [id]: _, ...rest } = prev;
              return rest;
            }
            return { ...prev, [id]: { ...prev[id], refImages } };
          })}
          assetTypeModels={assetTypeModels}
          setAssetTypeModel={(typeId, model) => setAssetTypeModels(prev => {
            if (!model) {
              const { [typeId]: _, ...rest } = prev;
              return rest;
            }
            return { ...prev, [typeId]: model };
          })}
          attachTagsForImages={attachTagsForImages} setAttachTagsForImages={setAttachTagsForImages}
          attachTagsForVideos={attachTagsForVideos} setAttachTagsForVideos={setAttachTagsForVideos}
          autoAttachRefs={autoAttachRefs} setAutoAttachRefs={setAutoAttachRefs}
          atlasSafetyChecker={atlasSafetyChecker} setAtlasSafetyChecker={setAtlasSafetyChecker}
          theme={theme} onToggleTheme={handleToggleTheme}
          promptSettings={promptSettings}
          setPromptSetting={setPromptSetting}
          resetPromptSetting={resetPromptSetting}
          onImportState={handleImportState}
          onExportState={handleExportState}
          ModelOptions={ModelOptions}
          onClose={() => setActiveOverlay(null)}
        />
      )}

      <HelpOverlay studio={studio} />

      {/* --- J. VIEW PROMPT TEXT OVERLAY MODAL --- */}
      {viewingPromptText && (
        <div className="modal-overlay" onClick={() => setViewingPromptText(null)}>
          <div className="modal-window" style={{ maxWidth: '600px', width: '95%' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>View {viewingPromptText.type} Generation Prompt</h2>
              <button className="btn btn-secondary" style={{ borderRadius: '50%' }} onClick={() => setViewingPromptText(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label className="form-label" style={{ fontWeight: 'bold' }}>Prompt Text</label>
                <div style={{ background: 'rgba(0,0,0,0.3)', padding: '12px', borderRadius: '6px', fontSize: '0.9rem', color: '#fff', border: '1px solid var(--border-light)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: '200px', overflowY: 'auto', userSelect: 'text' }}>
                  {viewingPromptText.prompt}
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label className="form-label" style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Model / Provider</label>
                  <div style={{ fontSize: '0.85rem', color: '#fff' }}>{viewingPromptText.model}</div>
                </div>
                <div>
                  <label className="form-label" style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Resolution</label>
                  <div style={{ fontSize: '0.85rem', color: '#fff' }}>{viewingPromptText.resolution}</div>
                </div>
              </div>
            </div>
            <div className="modal-footer" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button
                className="btn btn-primary"
                onClick={() => {
                  navigator.clipboard.writeText(viewingPromptText.prompt);
                  showToast('Prompt copied to clipboard!', 'success');
                }}
              >
                Copy Prompt
              </button>
              <button className="btn btn-secondary" onClick={() => setViewingPromptText(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- K. CAPTURE FRAME CHOICE MODAL --- */}
      {frameCaptureChoice && (
        <div className="modal-overlay" onClick={handleFrameChoiceLibraryOnly}>
          <div className="modal-window" style={{ maxWidth: '440px', width: '95%' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Frame Captured</h2>
              <button className="btn btn-secondary" style={{ borderRadius: '50%' }} onClick={handleFrameChoiceLibraryOnly}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', margin: 0 }}>
                {frameCaptureChoice.imageName} is saved to the image gallery. What else should it do?
              </p>
              <button className="btn btn-primary" style={{ justifyContent: 'flex-start' }} onClick={handleFrameChoiceNextShot}>
                <ImageIcon size={14} /> Set as next shot's image
              </button>
              <button className="btn btn-primary" style={{ justifyContent: 'flex-start' }} onClick={handleFrameChoiceInsertShot}>
                <Plus size={14} /> Insert new shot with this image
              </button>
              <button className="btn btn-secondary" style={{ justifyContent: 'flex-start' }} onClick={handleFrameChoiceLibraryOnly}>
                Just keep it in the asset library
              </button>
            </div>
          </div>
        </div>
      )}

      <JobsOverlay studio={studio} />

      <ZoomOverlay studio={studio} />

      {renderCleanFilesDialog()}
    </div>
  );
}
