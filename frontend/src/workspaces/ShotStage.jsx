// The middle of the Shots workspace: one shot's image or video, everything that
// goes into making it, and every take made so far. Actions apply to the take
// that is selected, so none has to be squeezed onto a thumbnail.

import { useMemo } from 'react';
import {
  Camera, FileText, FolderOpen, Maximize2, Music, Pin, RefreshCw, RotateCcw, Sparkles, Trash2, X
} from 'lucide-react';
import { IMAGE_MODELS, VIDEO_MODELS, durationOptions, modelCapabilities, sizeOptions, snapDuration } from '../catalog.js';
import { isStatic } from '../client.js';
import { AssetImage, AssetVideo } from '../AssetMedia.jsx';
import { firstFrameOf } from '../project/generationPlan.js';
import FrameRibbon from './Frames.jsx';
import { ModelOptions } from './parts.jsx';

const isSet = (value) => value !== undefined && value !== null && value !== '';

export function ShotStage({ studio, shot, type }) {
  const {
    activeShotImagePromptGroup, activeShotVideoPromptGroup, dirtyMap, handleAddPathToBoard, handleCaptureVideoFrame,
    handleDeleteNestedOutput, handleImageDoubleClick, handleRunLipSync, handleUpdateShotField, loadingStates,
    openGenerationModal, openMediaPicker, resolveShotModelSettings, setActiveShotImagePromptGroup,
    setActiveShotVideoPromptGroup, setViewingPromptText, videoDuration
  } = studio;
  const isImage = type === 'image';
  const field = isImage ? 'selectedImage' : 'selectedVideo';
  const modelField = isImage ? 'imageModel' : 'videoModel';
  const sizeField = isImage ? 'imageResolution' : 'videoResolution';
  const selected = shot[field];
  const resolved = resolveShotModelSettings(type, shot);
  const caps = modelCapabilities(type, resolved.model);
  const dirty = dirtyMap.get(shot.id)?.[type];
  const models = isImage ? IMAGE_MODELS : VIDEO_MODELS;
  const length = isSet(shot.videoDuration) ? shot.videoDuration : (resolved.duration || videoDuration || '5');
  const asked = snapDuration(resolved.model, length);

  const groups = (isImage ? shot.imagePrompts : shot.videoPrompts) || [];
  const chosenGroup = (isImage ? activeShotImagePromptGroup : activeShotVideoPromptGroup)[shot.id];
  const setGroup = isImage ? setActiveShotImagePromptGroup : setActiveShotVideoPromptGroup;
  const filter = groups.some(group => group.id === chosenGroup) ? chosenGroup : 'all';
  const takes = useMemo(() => groups
    .flatMap(group => (group.outputs || []).map(output => ({ ...output, group })))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))), [groups]);
  const visible = filter === 'all' ? takes : takes.filter(take => take.group.id === filter);
  const current = takes.find(take => take.path === selected) || null;
  // What "Generate again" and "View prompt" speak about: the group picked in the
  // list, or the one that made the selected take.
  const group = groups.find(entry => entry.id === filter) || current?.group || null;

  return (
    <div className="stage-body">
      <div className="screen">
        {!selected && (
          <div className="stage-empty">
            <p>{isImage ? 'No image yet. Generate one, or choose one you already have.' : 'No video yet. Set where it starts and ends below, then generate it.'}</p>
          </div>
        )}
        {selected && isImage && <AssetImage path={selected} alt={shot.name || 'Selected image'} onDoubleClick={() => handleImageDoubleClick(selected, shot.name)} />}
        {selected && !isImage && <AssetVideo path={selected} controls loop />}
      </div>

      <div className="tool-row">
        <button type="button" className="btn btn-secondary" onClick={() => openMediaPicker(shot.id, type)}>
          <FolderOpen size={16} /> {selected ? 'Replace from project' : 'Choose from project'}
        </button>
        {selected && isImage && <button type="button" className="btn btn-quiet" onClick={() => handleImageDoubleClick(selected, shot.name)}><Maximize2 size={16} /> Zoom and crop</button>}
        {selected && isImage && <button type="button" className="btn btn-quiet" onClick={() => handleAddPathToBoard(selected, `${shot.name} ${current?.name || ''}`.trim())}><Pin size={16} /> Add to references</button>}
        {selected && !isImage && (
          <button
            type="button"
            className="btn btn-quiet"
            disabled={loadingStates.capture}
            title="Save the frame at the playhead as an image"
            onClick={(e) => handleCaptureVideoFrame(e.currentTarget.closest('.stage-body')?.querySelector('.screen video'), shot.id, shot.name || 'Frame')}
          >
            <Camera size={16} /> Capture frame
          </button>
        )}
        {!isImage && shot.lipSyncAudio && (
          <button
            type="button"
            className="btn btn-quiet"
            disabled={!selected || loadingStates[`sync_${shot.id}`]}
            title={selected ? 'Re-animate the mouth to the dialogue audio' : 'Select a video first'}
            onClick={() => handleRunLipSync(shot.id)}
          >
            {loadingStates[`sync_${shot.id}`] ? <RefreshCw className="spinning" size={16} /> : <Music size={16} />} Sync lips
          </button>
        )}
        {selected && <button type="button" className="btn btn-quiet" onClick={() => handleUpdateShotField(shot.id, field, null)}><X size={16} /> Clear</button>}
      </div>

      {dirty?.dirty && <div className="notice" role="status"><span>Out of date: {dirty.reasons.join('; ')}.</span></div>}

      {!isImage && (
        <FrameRibbon
          studio={studio}
          shotId={shot.id}
          caps={caps}
          first={firstFrameOf(shot)}
          last={shot.lastFrame}
          ownFirst={Boolean(shot.firstFrame)}
          onChange={(which, path) => handleUpdateShotField(shot.id, which, path)}
          onUseModel={(id) => handleUpdateShotField(shot.id, 'videoModel', id)}
        >
          <label className="length-field" title={`This model offers ${durationOptions(resolved.model).map(option => option.value).join(', ')} seconds. Clear the box to use the default.`}>
            <input
              type="number"
              min="1"
              step="1"
              aria-label="Shot length in seconds"
              value={length}
              onChange={(e) => handleUpdateShotField(shot.id, 'videoDuration', e.target.value === '' ? null : e.target.value)}
            />
            <span>sec</span>
          </label>
          {String(asked) !== String(length) && <span className="length-note">Model makes {asked}s</span>}
        </FrameRibbon>
      )}

      <div className="make">
        <label className="field">
          <span>Model</span>
          <select value={shot[modelField] || ''} onChange={(e) => handleUpdateShotField(shot.id, modelField, e.target.value || null)}>
            <option value="">{shot[modelField] ? 'Use the default' : `${caps.label} (${resolved.source} default)`}</option>
            {shot[modelField] && !models.some(model => model.id === shot[modelField]) && <option value={shot[modelField]}>{shot[modelField]}</option>}
            <ModelOptions models={models} unit={isImage ? 'img' : 'video'} />
          </select>
        </label>
        <label className="field">
          <span>{isImage ? 'Shape' : 'Size'}</span>
          <select value={shot[sizeField] || ''} onChange={(e) => handleUpdateShotField(shot.id, sizeField, e.target.value || null)}>
            <option value="">{shot[sizeField] ? 'Use the default' : `${resolved.resolution} (default)`}</option>
            {sizeOptions(type, resolved.model, shot[sizeField]).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-primary btn-large" onClick={() => openGenerationModal(type, shot.id)}>
          <Sparkles size={17} /> Generate {type}
        </button>
      </div>

      <section className="takes" aria-label={`${type} takes`}>
        <div className="takes-head">
          <h3>Takes</h3>
          {groups.length > 0 && (
            <select
              className="select-field takes-filter"
              aria-label="Show takes from"
              value={filter}
              onChange={(e) => setGroup(prev => ({ ...prev, [shot.id]: e.target.value }))}
            >
              <option value="all">All prompts ({takes.length})</option>
              {groups.map((entry, index) => {
                const text = entry.rawPrompt || entry.prompt || '';
                return <option key={entry.id} value={entry.id}>{`Prompt ${index + 1} (${(entry.outputs || []).length}): ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`}</option>;
              })}
            </select>
          )}
          {group && (
            <div className="tool-row">
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => setViewingPromptText({ prompt: group.prompt, type: isImage ? 'Image' : 'Video', model: group.model || 'Default', resolution: group.resolution || 'Default' })}
              >
                <FileText size={16} /> View prompt
              </button>
              <button type="button" className="btn btn-quiet" title="Open the generator with this prompt and its settings" onClick={() => openGenerationModal(type, shot.id, group.id)}><RotateCcw size={16} /> Generate again</button>
              {current && <button type="button" className="btn btn-quiet danger" onClick={() => handleDeleteNestedOutput(shot.id, type, current.group.id, current.id)}><Trash2 size={16} /> Delete take</button>}
            </div>
          )}
        </div>
        {visible.length === 0 && <p className="field-note">Nothing generated yet.</p>}
        <div className="takes-strip">
          {visible.map(take => (
            <button
              key={take.id}
              type="button"
              className="take"
              aria-pressed={take.path === selected}
              title={take.group.rawPrompt || take.group.prompt || take.name}
              onClick={() => handleUpdateShotField(shot.id, field, take.path)}
              onDoubleClick={() => isImage && handleImageDoubleClick(take.path, take.name)}
            >
              {isImage ? <AssetImage path={take.path} alt="" /> : <AssetVideo path={take.path} muted preload="metadata" />}
              <span className="take-name">{take.name || 'Take'}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

/** A compiled cut, of the scene or the whole film. */
export function CutStage({ studio, whole }) {
  const {
    activeScene, concatenatedVideo, handleCaptureVideoFrame, handleRenderWatermark, handleWatermarkUpload, loadingStates,
    pathBaseName, saveProjectState, setConcatenatedVideo, updateScenes, watermarkImage, watermarkInputRef
  } = studio;
  const path = whole ? concatenatedVideo : activeScene.sceneConcatenatedVideo;
  const clear = () => (whole
    ? setConcatenatedVideo(null)
    : saveProjectState(updateScenes(list => list.map(scene => (scene.id === activeScene.id ? { ...scene, sceneConcatenatedVideo: null } : scene)))));
  return (
    <div className="stage-body">
      <div className="screen tall"><AssetVideo path={path} controls /></div>
      <div className="tool-row">
        <button type="button" className="btn btn-secondary" disabled={loadingStates.capture} onClick={(e) => handleCaptureVideoFrame(e.currentTarget.closest('.stage-body')?.querySelector('video'), null, whole ? 'Compiled frame' : 'Scene frame')}><Camera size={16} /> Capture frame</button>
        {whole && (
          <>
            <input type="file" accept="image/*" ref={watermarkInputRef} onChange={handleWatermarkUpload} hidden />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={loadingStates.watermark || isStatic()}
              title={isStatic() ? 'Needs the local server' : undefined}
              onClick={() => (watermarkImage ? handleRenderWatermark() : watermarkInputRef.current?.click())}
            >
              {loadingStates.watermark ? <><RefreshCw className="spinning" size={16} /> Adding watermark</> : 'Render watermark'}
            </button>
            {watermarkImage && <button type="button" className="btn btn-quiet" onClick={() => watermarkInputRef.current?.click()}>Change {pathBaseName(watermarkImage)}</button>}
          </>
        )}
        <button type="button" className="btn btn-quiet" onClick={clear}><X size={16} /> Clear preview</button>
      </div>
    </div>
  );
}
