// The middle of the Shots workspace: one shot's image or video, the composer
// that makes more, and every take so far, filed under the recipe that made it.
//
// The everyday loop happens here without a dialog: write the prompt, pick how
// many, Generate; or press Again on any earlier recipe. Details opens the full
// generator window for references, Auto Prompt and the rest.

import { useEffect, useRef, useState } from 'react';
import {
  Camera, ChevronDown, ChevronUp, FileText, FolderOpen, Maximize2, Music, Pin, RefreshCw, RotateCcw,
  Settings, SlidersHorizontal, Sparkles, Trash2, X
} from 'lucide-react';
import { IMAGE_MODELS, VIDEO_MODELS, durationOptions, modelCapabilities, sizeOptions, snapDuration } from '../catalog.js';
import { isStatic } from '../client.js';
import { AssetImage, AssetVideo } from '../AssetMedia.jsx';
import { firstFrameOf } from '../project/generationPlan.js';
import FrameRibbon from './Frames.jsx';
import { ModelOptions } from './parts.jsx';
import { MAX_TAKES_AT_ONCE, TAKE_COUNTS, cardOfPath, pendingJobs, recipeCards } from './takes.js';

const isSet = (value) => value !== undefined && value !== null && value !== '';
const RECIPES_SHOWN = 8;

export function ShotStage({ studio, shot, type, count = 1, onCount = () => {} }) {
  const {
    dirtyMap, doc, handleAddPathToBoard, handleCaptureVideoFrame, handleDeleteNestedOutput,
    handleGenerateAgain, handleGenerateFromComposer, handleImageDoubleClick, handleRunLipSync, handleUpdateShotField,
    loadingStates, openGenerationModal, openMediaPicker, resolveShotModelSettings, resolveShotPrompt,
    setViewingPromptText, videoDuration
  } = studio;
  const isImage = type === 'image';
  const field = isImage ? 'selectedImage' : 'selectedVideo';
  const draftField = isImage ? 'draftImagePrompt' : 'draftVideoPrompt';
  const selected = shot[field];
  const dirty = dirtyMap.get(shot.id)?.[type];

  const groups = (isImage ? shot.imagePrompts : shot.videoPrompts) || [];
  const cards = recipeCards(type, groups, pendingJobs(doc.jobs, shot.id, type));
  const current = cardOfPath(cards, selected);
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? cards : cards.slice(0, RECIPES_SHOWN);
  const takeCount = cards.reduce((sum, card) => sum + card.takes.length, 0);
  // What the arrow keys step through in the large preview: every take, in the
  // order the cards show them.
  const sequence = cards.flatMap(card => card.takes.map(take => ({
    path: take.path,
    name: [take.name || 'Take', card.number && `Recipe ${card.number}`].filter(Boolean).join(' · ')
  })));
  const zoom = (path, name) => handleImageDoubleClick(path, name, isImage ? { sequence, shotId: shot.id } : {});

  return (
    <div className="stage-body">
      <div className="screen">
        {!selected && (
          <div className="stage-empty">
            <p>{isImage ? 'No image yet. Write what you want below and generate, or choose one you already have.' : 'No video yet. Set where it starts and ends, write the motion, then generate.'}</p>
          </div>
        )}
        {selected && isImage && <AssetImage path={selected} alt={shot.name || 'Selected image'} onDoubleClick={() => zoom(selected, shot.name)} />}
        {selected && !isImage && <AssetVideo path={selected} controls loop />}
      </div>

      <div className="tool-row">
        <button type="button" className="btn btn-secondary" onClick={() => openMediaPicker(shot.id, type)}>
          <FolderOpen size={16} /> {selected ? 'Replace from project' : 'Choose from project'}
        </button>
        {selected && isImage && <button type="button" className="btn btn-quiet" onClick={() => zoom(selected, shot.name)}><Maximize2 size={16} /> Zoom and crop</button>}
        {selected && isImage && <button type="button" className="btn btn-quiet" onClick={() => handleAddPathToBoard(selected, shot.name)}><Pin size={16} /> Add to references</button>}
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

      <Composer
            studio={studio}
            shot={shot}
            type={type}
            count={count}
            onCount={onCount}
            text={resolveShotPrompt(shot, type)}
            onText={(value) => handleUpdateShotField(shot.id, draftField, value)}
            onGenerate={(text) => handleGenerateFromComposer(shot.id, type, text, count)}
            onDetails={() => openGenerationModal(type, shot.id, null, { fromShot: true })}
            resolveShotModelSettings={resolveShotModelSettings}
            videoDuration={videoDuration}
          />

      <section className="recipes" aria-label={`${type} takes`}>
        <div className="recipes-head">
          <h3>Takes</h3>
          <span className="field-note">
            {cards.length === 0
              ? 'Nothing generated yet.'
              : `${takeCount} from ${cards.length} recipe${cards.length === 1 ? '' : 's'}. A recipe is the prompt and settings its takes were made with.`}
          </span>
        </div>
        {shown.map(card => (
          <RecipeCard
            key={card.id}
            card={card}
            type={type}
            current={card === current}
            selected={selected}
            count={count}
            onPick={(path) => handleUpdateShotField(shot.id, field, path)}
            onZoom={(take) => isImage && zoom(take.path, sequence.find(entry => entry.path === take.path)?.name || take.name)}
            onDelete={(take) => handleDeleteNestedOutput(shot.id, type, card.group.id, take.id)}
            onAgain={() => handleGenerateAgain(shot.id, type, card.group.id, count)}
            onUseSettings={() => openGenerationModal(type, shot.id, card.group.id, { fromShot: true })}
            onViewPrompt={() => setViewingPromptText({ prompt: card.group.prompt, type: isImage ? 'Image' : 'Video', model: card.group.model || 'Default', resolution: card.group.resolution || 'Default' })}
          />
        ))}
        {cards.length > RECIPES_SHOWN && (
          <button type="button" className="btn btn-quiet recipes-more" onClick={() => setShowAll(value => !value)}>
            {showAll ? <><ChevronUp size={16} /> Show fewer</> : <><ChevronDown size={16} /> Show {cards.length - RECIPES_SHOWN} older recipe{cards.length - RECIPES_SHOWN === 1 ? '' : 's'}</>}
          </button>
        )}
      </section>
    </div>
  );
}

/**
 * The quick way to make takes: the prompt this shot will be made from, its model
 * and size, how many, and Generate. Exactly what a batch would send for it.
 */
function Composer({ studio, shot, type, count, onCount, text, onText, onGenerate, onDetails, resolveShotModelSettings, videoDuration }) {
  const { handleUpdateShotField } = studio;
  const isImage = type === 'image';
  const modelField = isImage ? 'imageModel' : 'videoModel';
  const sizeField = isImage ? 'imageResolution' : 'videoResolution';
  const resolved = resolveShotModelSettings(type, shot);
  const caps = modelCapabilities(type, resolved.model);
  const models = isImage ? IMAGE_MODELS : VIDEO_MODELS;
  const length = isSet(shot.videoDuration) ? shot.videoDuration : (resolved.duration || videoDuration || '5');
  const asked = snapDuration(resolved.model, length);

  // The box keeps what is typed, even emptied; it follows the shot only while
  // nobody is typing in it.
  const box = useRef(null);
  const [value, setValue] = useState(text);
  useEffect(() => {
    if (document.activeElement !== box.current) setValue(text);
  }, [text]);

  const generate = () => { if (value.trim()) onGenerate(value); };

  return (
    <div className="composer" data-composer={type}>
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

      <textarea
        ref={box}
        className="composer-prompt"
        rows={3}
        aria-label={`${type} prompt`}
        placeholder={isImage ? 'What the picture shows. <Tags> bring in an asset and its reference image.' : 'What moves, and how the camera moves.'}
        value={value}
        onChange={(e) => { setValue(e.target.value); onText(e.target.value); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); generate(); } }}
      />

      <div className="composer-row">
        <label className="field composer-model">
          <span>Model</span>
          <select value={shot[modelField] || ''} onChange={(e) => handleUpdateShotField(shot.id, modelField, e.target.value || null)}>
            <option value="">{shot[modelField] ? 'Use the default' : `${caps.label} (${resolved.source} default)`}</option>
            {shot[modelField] && !models.some(model => model.id === shot[modelField]) && <option value={shot[modelField]}>{shot[modelField]}</option>}
            <ModelOptions models={models} unit={isImage ? 'img' : 'video'} />
          </select>
        </label>
        <label className="field composer-size">
          <span>{isImage ? 'Shape' : 'Size'}</span>
          <select value={shot[sizeField] || ''} onChange={(e) => handleUpdateShotField(shot.id, sizeField, e.target.value || null)}>
            <option value="">{shot[sizeField] ? 'Use the default' : `${resolved.resolution} (default)`}</option>
            {sizeOptions(type, resolved.model, shot[sizeField]).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label className="field composer-count" title={`How many takes each Generate and Again makes, up to ${MAX_TAKES_AT_ONCE}`}>
          <span>Takes</span>
          <select value={count} onChange={(e) => onCount(Number(e.target.value))}>
            {TAKE_COUNTS.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>

      <div className="composer-actions">
        <button type="button" className="btn btn-quiet" onClick={onDetails} title="References, Auto Prompt, snippets and the exact text sent">
          <SlidersHorizontal size={16} /> Details
        </button>
        <button type="button" className="btn btn-primary" disabled={!value.trim() || !resolved.model} onClick={generate} title="Ctrl+Enter">
          <Sparkles size={17} /> Generate {count > 1 ? `${count} ${type}s` : type}
        </button>
      </div>
    </div>
  );
}

/**
 * One recipe, rolled up: a row of its takes with Again beside them. The gear
 * opens what made them (the prompt, model, size and inputs) and the bigger
 * takes, with the way to start a new recipe from this one.
 */
function RecipeCard({ card, type, current, selected, count, onPick, onZoom, onDelete, onAgain, onUseSettings, onViewPrompt }) {
  const isImage = type === 'image';
  const { group } = card;
  const [open, setOpen] = useState(false);
  const text = group ? (group.rawPrompt ?? group.prompt ?? '') : card.prompt;
  const model = group ? group.model : card.model;
  const inputs = group ? (group.primaryImagePaths || group.inputImagePaths || []) : [];
  const flags = group ? [
    group.usePrePrompt === false && 'no pre-prompt',
    group.usePostPrompt === false && 'no post-prompt',
    group.attachTaggedImages === false && 'tag images off',
    typeof group.promptOverride === 'string' && 'sent text edited by hand'
  ].filter(Boolean) : [];
  const made = card.takes.length;
  const making = card.pending.length;
  const label = [
    card.number ? `Recipe ${card.number}` : 'New recipe',
    made > 0 && `${made} take${made === 1 ? '' : 's'}`,
    making > 0 && `making ${making}`
  ].filter(Boolean).join(' · ');

  return (
    <article className={`recipe ${open ? 'open' : 'rolled'} ${current ? 'current' : ''}`}>
      <div className="recipe-bar">
        <span className="recipe-label" title={text}>{label}{current && <em> · in use</em>}</span>
        {group && (
          <button
            type="button"
            className="btn btn-secondary btn-icon"
            onClick={onAgain}
            aria-label={`Again: make ${count} more with this recipe`}
            title={`Again: make ${count} more with exactly this prompt and these settings`}
          >
            <RotateCcw size={16} />{count > 1 && <span className="btn-icon-count">{count}</span>}
          </button>
        )}
        <button
          type="button"
          className="btn btn-quiet btn-icon recipe-toggle"
          aria-expanded={open}
          aria-label="Settings"
          title={open ? 'Hide the settings' : 'Settings: the prompt, model and inputs these takes were made with'}
          onClick={() => setOpen(value => !value)}
        >
          <Settings size={17} />
        </button>
      </div>

      {open && (
        <div className="recipe-settings">
          <p className="recipe-prompt">{text || <em>No prompt</em>}</p>
          <div className="recipe-meta">
            {model && <span>{modelCapabilities(type, model).label}</span>}
            {group?.resolution && <span>{group.resolution}</span>}
            {!isImage && group?.duration && <span>{group.duration}s</span>}
            {flags.map(flag => <span key={flag} className="recipe-flag">{flag}</span>)}
            {inputs.length > 0 && (
              <span className="recipe-inputs" title={`${inputs.length} image${inputs.length === 1 ? '' : 's'} chosen by hand${!isImage ? ' (the first frame first)' : ''}`}>
                {inputs.slice(0, 4).map(path => <AssetImage key={path} path={path} alt="" />)}
                {group?.lastFramePath && <><span aria-hidden="true">→</span><AssetImage path={group.lastFramePath} alt="Last frame" /></>}
              </span>
            )}
          </div>
          {group && (
            <div className="recipe-actions">
              <button type="button" className="btn btn-secondary" onClick={onUseSettings} title="Opens the generator with this prompt and these settings, to change and generate from. This card stays as it is; what you make gets a card of its own.">
                <SlidersHorizontal size={15} /> Use these settings
              </button>
              <button type="button" className="btn btn-quiet" onClick={onViewPrompt} title="The full text that went to the model, pre- and post-prompt included"><FileText size={15} /> Text sent</button>
            </div>
          )}
        </div>
      )}

      <div className={open ? 'takes-strip' : 'takes-row'}>
        {card.pending.map(job => (
          <div key={job.id} className="take take-pending" role="status" title={`${job.status === 'queued' ? 'Queued' : 'Making'}: ${modelCapabilities(type, job.request?.model || model).label}`}>
            <span className="take-pending-box"><RefreshCw className="spinning" size={18} /></span>
            {open && <span className="take-name">{job.status === 'queued' ? 'Queued' : 'Making…'}</span>}
          </div>
        ))}
        {card.takes.map(take => (
          <div key={take.id} className="take-wrap">
            <button
              type="button"
              className="take"
              aria-pressed={take.path === selected}
              title={take.path === selected ? 'In use for this shot' : 'Use this take for the shot'}
              onClick={() => onPick(take.path)}
              onDoubleClick={() => onZoom(take)}
            >
              {isImage ? <AssetImage path={take.path} alt="" /> : <AssetVideo path={take.path} muted preload="metadata" />}
              {open && <span className="take-name">{take.path === selected ? 'In use' : take.name || 'Take'}</span>}
            </button>
            <button type="button" className="take-delete" aria-label={`Delete ${take.name || 'take'}`} title="Delete this take" onClick={() => onDelete(take)}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </article>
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
