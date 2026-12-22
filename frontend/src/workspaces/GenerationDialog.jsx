import {
  AlertTriangle, Check, ChevronDown, ChevronUp, Film, FolderOpen, Image as ImageIcon, RefreshCw,
  Sparkles, X
} from 'lucide-react';
import {
  durationOptions, IMAGE_MODELS, isKnownImageModel, isKnownVideoModel, modelCapabilities,
  refImageCapacity, sizeOptions, snapDuration, VIDEO_MODELS
} from '../catalog.js';
import { assetPromptText, scanPromptTags } from '../promptTags.js';
import { removeDecoration, undecorate } from '../promptDecorations.js';
import PromptEditor, { EffectivePrompt } from '../PromptEditor.jsx';
import ShotLookChoice from '../looks/ShotLookChoice.jsx';
import { assetLibraryView } from '../project/views.js';
import { AssetImage } from '../AssetMedia.jsx';
import CustomModelPath from '../CustomModelPath.jsx';
import FrameRibbon from './Frames.jsx';
import { preflight } from '../project/generationPlan.js';
import { ModelOptions, ModelPill, SentMediaPanel } from './parts.jsx';
import { MEDIA_REF_KINDS } from './labels.js';

/**
 * The Generate dialog for one shot: the prompt field with its tags and snippets, the
 * look each tagged asset uses in this shot, the images, audio and video that will be
 * sent, the model settings, and the earlier iterations of the group.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
/**
 * With `inline`, the same form is drawn inside the shot's pane rather than over
 * the page: no window, no Cancel, and it stays open after Generate. Its model,
 * size, frames and length are then the shot's own, so they are written to the
 * shot as they change, the same fields the pane's composer shows. `count` is how
 * many takes its Generate asks for.
 */
export default function GenerationDialog({ studio, inline = false, count = 1 }) {
  const {
    appendAssetTagToModalPrompt, appendSnippetToModalPrompt, assetLibrary, buildPrompt, doc,
    generationModal, genModalAttachTags, genModalAutoBare, genModalAutoContext,
    genModalAutoInstructions, genModalAutoOpen, genModalCaret, genModalDecorations, genModalDuration,
    genModalEffectiveOpen, genModalExcludedImages, genModalInputImages, genModalInputRef,
    genModalLastFrame, genModalModel, genModalOverride, genModalPrompt, genModalRes, genModalSelection, genModalUsePost,
    genModalUsePre, handleAutoGeneratePromptInModal, handleDeselectSentImage,
    handleExcludeReferenceFromShot, handlePinReferenceToShot, handleSetShotLook, handleUpdateShotField,
    handleTriggerGeneration, inlineAffix, loadingStates, openProjectImageSelector, postPrompt,
    prePrompt, promptSnippets, referenceImages, resolveShotModelSettings, setGenerationModal,
    setGenModalAttachTags, setGenModalAutoBare, setGenModalAutoContext, setGenModalAutoInstructions,
    setGenModalAutoOpen, setGenModalDecorations, setGenModalDuration, setGenModalEffectiveOpen,
    setGenModalExcludedImages, setGenModalInputImages, setGenModalLastFrame, setGenModalModel, setGenModalOverride,
    setGenModalRes, setGenModalUsePost, setGenModalUsePre, setImageModel, setVideoModel, shots,
    showToast, updateModalPrompt, videoPostPrompt, videoPrePrompt
  } = studio;

  return (
    <>
      {/* --- A. GENERATION PROMPT MODAL (IMAGE / VIDEO) --- */}
      {generationModal && (() => {
        // Composed once for the whole modal: the prompt field, the image list
        // and the counters all have to describe the same request.
        const preview = buildPrompt(
          generationModal.type,
          genModalPrompt,
          genModalModel,
          genModalInputImages,
          genModalAttachTags,
          genModalExcludedImages,
          {
            usePrePrompt: genModalUsePre, usePostPrompt: genModalUsePost, promptOverride: genModalOverride,
            shot: shots.find(s => s.id === generationModal.shotId) || null
          }
        );
        const modalPre = genModalUsePre
          ? (generationModal.type === 'image' ? prePrompt : videoPrePrompt)
          : '';
        const modalPost = genModalUsePost
          ? (generationModal.type === 'image' ? postPrompt : videoPostPrompt)
          : '';
        // <Tag> highlighting is derived from the text, not stored: a tag typed
        // by hand and one dropped in by a chip are the same thing.
        // Read with the looks this shot binds, as the composition is.
        const modalShot = shots.find(s => s.id === generationModal.shotId) || null;
        const modalLibrary = modalShot ? assetLibraryView(doc, modalShot.id) : assetLibrary;
        const lookChoices = [...new Set(preview.taggedAssets.map(tagged => tagged.id))]
          .map(id => doc.assetLibrary.find(a => a.id === id))
          .filter(asset => asset && (asset.looks || []).length > 1)
          .map(asset => ({ asset, boundLookId: modalShot?.assetLooks?.[asset.id] || null }));
        const isVideo = generationModal.type === 'video';
        const caps = modelCapabilities(generationModal.type, genModalModel);
        // A model with one image slot starts from that image, so it gets the
        // ribbon as well as the grid. One that reads references as a pile gets
        // the grid alone, unless a last frame is set and has to be answered for.
        // Inline, the pane's own frame band is hidden while this is open, so
        // this one is always there.
        const startsFromFrame = isVideo && (inline || caps.maxRefImages === 1 || caps.lastFrame !== 'none' || Boolean(genModalLastFrame));
        const shotId = generationModal.shotId;
        const modelField = isVideo ? 'videoModel' : 'imageModel';
        const sizeField = isVideo ? 'videoResolution' : 'imageResolution';
        const editingRecipe = Boolean(generationModal.existingPromptId);
        const refusal = genModalModel && preflight({
          type: generationModal.type,
          caps,
          inputImagePaths: preview.inputImagePaths,
          audioRefs: modalShot?.audioRefs || [],
          videoRefs: modalShot?.videoRefs || [],
          lastFramePath: isVideo ? genModalLastFrame : null
        });
        const tagMarks = scanPromptTags(genModalPrompt, modalLibrary).occurrences.map((occurrence, index) => {
          const slot = occurrence.asset
            ? preview.imageSources.findIndex(source => source.asset && source.asset.id === occurrence.asset.id)
            : -1;
          const pointer = preview.usesRefTags && slot >= 0 ? preview.imageSources[slot].token : '';
          return {
            id: `tag_${index}_${occurrence.start}`,
            kind: occurrence.asset ? 'tag' : 'missing-tag',
            start: occurrence.start,
            end: occurrence.end,
            removable: false,
            label: occurrence.asset
              ? `<${occurrence.asset.tag}> → ${pointer || assetPromptText(occurrence.asset)}`
              : `<${occurrence.raw}> — no such asset`
          };
        });

        const body = (
            <div className={inline ? 'generator-body' : 'modal-body'}>
              {startsFromFrame && (
                <FrameRibbon
                  studio={studio}
                  shotId={generationModal.shotId}
                  caps={caps}
                  first={genModalInputImages[0] || null}
                  last={genModalLastFrame}
                  ownFirst={Boolean(genModalInputImages[0])}
                  onChange={(which, path) => {
                    if (inline) handleUpdateShotField(shotId, which, path);
                    if (which === 'lastFrame') { setGenModalLastFrame(path); return; }
                    setGenModalExcludedImages(prev => prev.filter(entry => entry !== path));
                    setGenModalInputImages(path ? [path] : []);
                  }}
                >
                  <label className="length-field">
                    <select className="select-field" aria-label="Length" value={genModalDuration} onChange={(e) => { setGenModalDuration(e.target.value); if (inline) handleUpdateShotField(shotId, 'videoDuration', e.target.value); }}>
                      {durationOptions(genModalModel, genModalDuration).map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                    </select>
                  </label>
                </FrameRibbon>
              )}

              <div className="auto-prompt-bar">
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={handleAutoGeneratePromptInModal}
                  disabled={loadingStates.modal_llm}
                >
                  {loadingStates.modal_llm ? <RefreshCw className="spinner" size={14} /> : <Sparkles size={14} />}
                  Auto Prompt
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ fontSize: '13px' }}
                  onClick={() => setGenModalAutoOpen(open => !open)}
                  title="Steer what Auto Prompt is told"
                >
                  {genModalAutoOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  Auto Prompt options
                  {(genModalAutoInstructions.trim() || genModalAutoContext || genModalAutoBare) && (
                    <span className="auto-prompt-dot" title="Options are set" />
                  )}
                </button>
              </div>

              {genModalAutoOpen && (
                <div className="auto-prompt-panel">
                  <label className="form-label" style={{ fontSize: '13px' }}>Extra instructions for the prompt writer</label>
                  <textarea
                    className="input-field"
                    style={{ minHeight: '64px', fontSize: '13px' }}
                    value={genModalAutoInstructions}
                    onChange={(e) => setGenModalAutoInstructions(e.target.value)}
                    placeholder="e.g. keep it under 40 words, shoot it from below, no dialogue, lean harder on <Rex>"
                  />

                  <label className="auto-prompt-check">
                    <input
                      type="checkbox"
                      checked={genModalAutoContext}
                      onChange={(e) => setGenModalAutoContext(e.target.checked)}
                    />
                    <span>
                      <strong>Include all context</strong>
                      <em>
                        Sends every asset tag and its description, plus the shots either side of this one,
                        so the writer can stay continuous and use tags instead of inventing descriptions.
                      </em>
                    </span>
                  </label>

                  <label className="auto-prompt-check">
                    <input
                      type="checkbox"
                      checked={genModalAutoBare}
                      onChange={(e) => setGenModalAutoBare(e.target.checked)}
                    />
                    <span>
                      <strong>Instructions only</strong>
                      <em>
                        Drops the system prompt and the shot template — the model gets your instructions
                        {genModalAutoContext ? ' and the context above' : ''}, nothing else.
                      </em>
                    </span>
                  </label>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">
                  Prompt
                  <span style={{ marginLeft: '8px', fontWeight: 'normal', color: 'var(--text-dim)', fontSize: '13px' }}>
                    Colours show where each part came from
                  </span>
                </label>
                <PromptEditor
                  value={genModalPrompt}
                  onChange={(next) => updateModalPrompt(next)}
                  decorations={genModalDecorations}
                  marks={tagMarks}
                  prePrompt={modalPre}
                  postPrompt={modalPost}
                  usePre={genModalUsePre && Boolean(modalPre)}
                  usePost={genModalUsePost && Boolean(modalPost)}
                  onTogglePre={() => setGenModalUsePre(false)}
                  onTogglePost={() => setGenModalUsePost(false)}
                  onInlinePre={() => inlineAffix('pre')}
                  onInlinePost={() => inlineAffix('post')}
                  inputRef={genModalInputRef}
                  caretRequest={genModalCaret}
                  onSelectionChange={(selection) => { genModalSelection.current = selection; }}
                  onUndecorate={(id) => setGenModalDecorations(prev => undecorate(prev, id))}
                  onRemoveDecoration={(id) => {
                    const result = removeDecoration(genModalPrompt, genModalDecorations, id);
                    updateModalPrompt(result.text, result.decorations);
                  }}
                  placeholder="Cinematic visual setup description..."
                  footer={(
                    <div className="prompt-editor-footer">
                      <span>{preview.prompt.length} chars</span>
                      {preview.promptOverflow && (
                        <span style={{ color: 'var(--warning, #f59e0b)', fontWeight: 600 }}
                          title={`This model documents a ${preview.promptOverflow.limit}-character prompt limit; the composed prompt is ${preview.promptOverflow.length}. It will be sent as-is — expect the provider to reject or truncate it.`}>
                          ⚠ over the {preview.promptOverflow.limit}-char limit
                        </span>
                      )}
                      <span>
                        {preview.inputImagePaths.length}/{preview.capacity} reference image{preview.capacity === 1 ? '' : 's'}
                      </span>
                      {genModalDecorations.some(d => d.kind === 'snippet') && (
                        <span className="prompt-legend">
                          <span className="prompt-legend-swatch" style={{ background: 'var(--mark-snippet)' }} /> snippet
                        </span>
                      )}
                      {tagMarks.length > 0 && (
                        <span className="prompt-legend">
                          <span className="prompt-legend-swatch" style={{ background: 'var(--mark-tag)' }} />
                          {preview.usesRefTags ? `tag → ${preview.refTagSample}` : 'tag → description'}
                        </span>
                      )}
                      {/* Turned off pre/post is offered back rather than lost. */}
                      {!genModalUsePre && (generationModal.type === 'image' ? prePrompt : videoPrePrompt) && (
                        <button type="button" className="prompt-affix-restore" onClick={() => setGenModalUsePre(true)}>
                          + pre-prompt
                        </button>
                      )}
                      {!genModalUsePost && (generationModal.type === 'image' ? postPrompt : videoPostPrompt) && (
                        <button type="button" className="prompt-affix-restore" onClick={() => setGenModalUsePost(true)}>
                          + post-prompt
                        </button>
                      )}
                    </div>
                  )}
                />

                {/* The result of all of the above, always on screen. The field
                    higher up holds <Sara>; this is the "@image2" the model
                    actually receives, and the two cannot be the same box. */}
                <EffectivePrompt
                  text={preview.prompt}
                  overridden={preview.overridden}
                  expanded={genModalEffectiveOpen}
                  onToggleExpanded={() => setGenModalEffectiveOpen(open => !open)}
                  onEdit={(current) => setGenModalOverride(current)}
                  onChange={(next) => setGenModalOverride(next)}
                  onRevert={() => setGenModalOverride(null)}
                  capacity={preview.capacity}
                  imageCount={preview.inputImagePaths.length}
                />
              </div>

              {/* Asset tags — click to insert <Tag> into the prompt */}
              {assetLibrary.length > 0 && (
                <div className="form-group">
                  <label className="form-label">Insert an asset and its reference image</label>
                  <div className="snippet-chips-container">
                    {assetLibrary.map(asset => (
                      <button
                        key={asset.id}
                        type="button"
                        className="snippet-chip"
                        onClick={() => appendAssetTagToModalPrompt(asset.tag)}
                        title={asset.description || asset.name}
                      >
                        &lt;{asset.tag}&gt;
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Insert a snippet</label>
                <div className="snippet-chips-container">
                  {promptSnippets.map(snip => (
                    <button
                      key={snip.id}
                      type="button"
                      className="snippet-chip"
                      title={snip.text}
                      onClick={() => appendSnippetToModalPrompt(snip.text, snip.name)}
                    >
                      + {snip.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Which images go with the request. The prompt itself is no
                  longer previewed here — it is the field above, in place. */}
              {(
                  <div className="form-group">
                    {preview.missingTags.length > 0 && (
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px', alignItems: 'center' }}>
                        <AlertTriangle size={12} style={{ color: 'var(--accent)' }} />
                        <span style={{ fontSize: '13px', color: 'var(--accent)' }}>
                          Undefined tag{preview.missingTags.length === 1 ? '' : 's'}: &lt;{preview.missingTags.join('&gt;, &lt;')}&gt; — add them in Assets or they go through as plain text.
                        </span>
                      </div>
                    )}

                    {modalShot && (
                      <ShotLookChoice
                        entries={lookChoices}
                        onChange={(assetId, lookId) => handleSetShotLook(modalShot.id, assetId, lookId)}
                      />
                    )}

                    {/* Exactly which images go with the request, in send order. */}
                    <div style={{ marginTop: '12px', border: '1px solid var(--border-light)', borderRadius: '6px', padding: '10px', background: 'rgba(0,0,0,0.18)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '8px' }}>
                        <span style={{ fontSize: '13px', fontWeight: 'bold' }}>
                          Images sent with this request
                          <span style={{ marginLeft: '6px', fontWeight: 'normal', color: 'var(--text-dim)' }}>
                            {preview.imageSources.length} of {preview.capacity} slot{preview.capacity === 1 ? '' : 's'}
                          </span>
                        </span>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', color: 'var(--text-muted)' }}>
                          <input
                            type="checkbox"
                            checked={genModalAttachTags}
                            onChange={(e) => setGenModalAttachTags(e.target.checked)}
                          />
                          Attach tagged images
                        </label>
                      </div>

                      {preview.imageSources.length === 0 ? (
                        <span style={{ fontSize: '13px', color: 'var(--text-dim)' }}>
                          {preview.capacity === 0
                            ? 'This model takes no image input — text only.'
                            : generationModal.type === 'video'
                              ? 'None — this will be text-to-video. Pick a shot image below to animate it instead.'
                              : 'None — this will be generated from the prompt alone.'}
                        </span>
                      ) : (
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {preview.imageSources.map((entry, index) => {
                            const modalShot = shots.find(s => s.id === generationModal.shotId);
                            const originColor = {
                              primary: 'var(--success)',
                              pinned: 'var(--primary)',
                              inherited: '#38bdf8',
                              'auto-tag': 'var(--warning, #f59e0b)',
                              tag: 'var(--warning, #f59e0b)'
                            }[entry.origin] || 'var(--primary)';
                            const boardEntry = Boolean(entry.refId);
                            return (
                            <div key={entry.path} style={{ width: '86px', textAlign: 'center', position: 'relative' }}>
                              <div style={{ position: 'relative', height: '58px', borderRadius: '4px', overflow: 'hidden', border: `2px solid ${originColor}`, background: '#000' }}>
                                <AssetImage path={entry.path} alt={entry.label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                {/* On a pointer model this badge is not
                                    decoration — it is the name the prompt
                                    calls this image by. */}
                                <span style={{ position: 'absolute', top: '2px', left: '2px', fontSize: '13px', fontWeight: 'bold', background: entry.token ? 'var(--primary)' : 'rgba(0,0,0,0.75)', color: '#fff', borderRadius: '3px', padding: '0 4px' }}>
                                  {entry.token || index + 1}
                                </span>
                                {/* Pin: turn an automatic or inherited pick into
                                    a shot-scope edge that survives everything. */}
                                {boardEntry && modalShot && (entry.origin === 'auto-tag' || entry.origin === 'inherited') && (
                                  <button
                                    type="button"
                                    className="btn btn-secondary"
                                    style={{ position: 'absolute', bottom: '2px', left: '2px', padding: '1px 4px', fontSize: '13px', zIndex: 3, cursor: 'pointer' }}
                                    onClick={(e) => { e.stopPropagation(); handlePinReferenceToShot(modalShot.id, entry.refId); }}
                                    title="Pin to this shot"
                                  >
                                    📌
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-danger"
                                  style={{
                                    position: 'absolute',
                                    top: '2px',
                                    right: '2px',
                                    padding: '2px',
                                    borderRadius: '50%',
                                    width: '18px',
                                    height: '18px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    zIndex: 3,
                                    cursor: 'pointer'
                                  }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    // Board-contributed entries opt out per shot
                                    // (persists); recipe-only ones just leave
                                    // this generation.
                                    if (boardEntry && modalShot && entry.origin !== 'primary') {
                                      handleExcludeReferenceFromShot(modalShot, entry.refId);
                                    } else {
                                      handleDeselectSentImage(entry.path, entry.origin);
                                    }
                                  }}
                                  title={`Deselect ${entry.label}`}
                                >
                                  <X size={10} />
                                </button>
                              </div>
                              <span
                                title={`${entry.label} — ${entry.origin}`}
                                style={{ fontSize: '13px', color: originColor, display: 'block', marginTop: '3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                              >
                                {entry.origin === 'primary' ? '' : `${entry.origin} · `}{entry.label}
                              </span>
                            </div>
                          ); })}
                        </div>
                      )}

                      {preview.droppedImageSources.length > 0 && (
                        <div style={{ fontSize: '13px', color: 'var(--accent)', marginTop: '8px', display: 'flex', alignItems: 'flex-start', gap: '4px' }}>
                          <AlertTriangle size={11} style={{ marginTop: '2px', flexShrink: 0 }} />
                          <span>
                            Not sent (model takes {preview.capacity}):{' '}
                            {/* Collapse repeats so eight images from one asset
                                read as "<Sara> ×8" rather than eight entries. */}
                            {Object.entries(
                              preview.droppedImageSources.reduce((acc, entry) => {
                                acc[entry.label] = (acc[entry.label] || 0) + 1;
                                return acc;
                              }, {})
                            ).map(([label, count]) => (count > 1 ? `${label} ×${count}` : label)).join(', ')}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Audio and video go with a video request too, and unlike
                        the images they leave no trace in the prompt preview — so
                        without these panels the only way to know a clip was sent
                        was to watch the result. Capacity is read off the model
                        chosen *here*, not the shot's, because this dropdown is
                        what the request will actually use. */}
                    {generationModal.type === 'video' && (() => {
                      const modalShot = shots.find(s => s.id === generationModal.shotId);
                      const modelLabel = modelCapabilities('video', genModalModel).label;
                      return ['audio', 'video'].map(kind => (
                        <SentMediaPanel
                          key={kind}
                          kind={kind}
                          clips={modalShot?.[MEDIA_REF_KINDS[kind].field] || []}
                          capacity={MEDIA_REF_KINDS[kind].capacity(genModalModel)}
                          modelLabel={modelLabel}
                        />
                      ));
                    })()}
                  </div>
              )}

              <div className="control-grid">
                <div className="form-group">
                  <label className="form-label">Model</label>
                  <select
                    className="select-field"
                    value={(generationModal.type === 'image' ? isKnownImageModel(genModalModel) : isKnownVideoModel(genModalModel)) ? genModalModel : 'custom'}
                    onChange={(e) => {
                      if (e.target.value === 'custom') {
                        setGenModalModel('');
                        return;
                      }
                      const nextModel = e.target.value;
                      setGenModalModel(nextModel);
                      if (inline) handleUpdateShotField(shotId, modelField, nextModel);
                      else if (generationModal.type === 'image') setImageModel(nextModel);
                      else setVideoModel(nextModel);
                      if (isVideo) {
                        // Keep the length on offer: re-snap to what this model takes.
                        setGenModalDuration(prev => snapDuration(nextModel, prev));
                      }
                    }}
                  >
                    <ModelOptions
                      models={generationModal.type === 'image' ? IMAGE_MODELS : VIDEO_MODELS}
                      unit={generationModal.type === 'image' ? 'img' : 'video'}
                    />
                    <option value="custom">Custom model path…</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">{generationModal.type === 'image' ? 'Shape' : 'Size'}</label>
                  <select
                    className="select-field"
                    value={genModalRes}
                    onChange={(e) => { setGenModalRes(e.target.value); if (inline) handleUpdateShotField(shotId, sizeField, e.target.value); }}
                  >
                    {sizeOptions(generationModal.type, genModalModel, genModalRes).map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {!(generationModal.type === 'image' ? isKnownImageModel(genModalModel) : isKnownVideoModel(genModalModel)) && (
                <div style={{ marginTop: '10px' }}>
                  <CustomModelPath
                    label="Custom Model Path"
                    value={genModalModel}
                    onChange={(next) => {
                      setGenModalModel(next);
                      if (inline) handleUpdateShotField(shotId, modelField, next);
                      else if (generationModal.type === 'image') setImageModel(next);
                      else setVideoModel(next);
                    }}
                    placeholder={generationModal.type === 'image' ? 'e.g. fal-ai/flux-lora' : 'e.g. bytedance/seedance-2.0/image-to-video'}
                  />
                </div>
              )}

              {generationModal.type === 'image' && refImageCapacity('image', genModalModel) > 0 && (
                <div className="form-group">
                  <label className="form-label">Input Reference Images ({genModalInputImages.length}/{refImageCapacity('image', genModalModel)})</label>
                  <span className="input-help">Manually picked references. Images pulled in by &lt;Tag&gt;s are added automatically and take priority.</span>
                  <div className="generation-reference-grid">
                    {referenceImages.map(ref => {
                      const selected = genModalInputImages.includes(ref.path) && !genModalExcludedImages.includes(ref.path);
                      return (
                        <button
                          key={ref.id}
                          type="button"
                          className={`generation-reference-card ${selected ? 'selected' : ''}`}
                          onClick={() => {
                            setGenModalExcludedImages(prev => prev.filter(p => p !== ref.path));
                            setGenModalInputImages(prev => {
                              if (prev.includes(ref.path)) return prev.filter(path => path !== ref.path);
                              const capacity = refImageCapacity('image', genModalModel);
                              if (prev.length >= capacity) {
                                showToast(`This model accepts up to ${capacity} input image${capacity === 1 ? '' : 's'}.`, 'warning');
                                return prev;
                              }
                              return [...prev, ref.path];
                            });
                          }}
                          title={selected ? `Remove ${ref.name}` : `Add ${ref.name}`}
                        >
                          <AssetImage path={ref.path} alt={ref.name} />
                          {selected && <Check className="generation-reference-check" size={16} />}
                          <span>{ref.name}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className="generation-reference-upload"
                      onClick={() => openProjectImageSelector('ref')}
                      style={{ border: '2px dashed var(--border-color)', background: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', color: 'var(--text-muted)' }}
                    >
                      <FolderOpen size={18} />
                      <span>Add from Project</span>
                    </button>
                  </div>
                </div>
              )}

              {generationModal.type === 'video' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '10px' }}>
                  {!startsFromFrame && (
                  <div className="form-group" style={{ maxWidth: '200px' }}>
                    <label className="form-label">Duration (seconds)</label>
                    <select
                      className="select-field"
                      value={genModalDuration}
                      onChange={(e) => setGenModalDuration(e.target.value)}
                    >
                      {durationOptions(genModalModel, genModalDuration).map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  )}

                  <div className="form-group">
                    <label className="form-label">
                      Images to choose from ({genModalInputImages.length}/{refImageCapacity('video', genModalModel)})
                    </label>
                    <span className="input-help" style={{ display: 'block', fontSize: '13px', color: 'var(--text-dim)', marginBottom: '8px' }}>
                      {refImageCapacity('video', genModalModel) > 1
                        ? 'Pick as many references as this model takes — order matters, slot 1 is the strongest. Leave empty for text-to-video.'
                        : 'Choose an image to guide video generation, or click Add Reference to select a project asset. Leave unselected for Text-to-Video.'}
                    </span>

                    <div className="generation-reference-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '8px', marginTop: '4px' }}>
                      {(() => {
                        const activeShot = shots.find(s => s.id === generationModal.shotId);
                        const shotVariations = [];
                        if (activeShot) {
                          (activeShot.imagePrompts || []).forEach(promptGroup => {
                            promptGroup.outputs.forEach(out => {
                              shotVariations.push({
                                id: out.id,
                                path: out.path,
                                name: out.name,
                                type: 'var'
                              });
                            });
                          });
                        }

                        const allGridImages = [
                          ...referenceImages.map(r => ({ id: r.id, path: r.path, name: r.name, type: 'ref' })),
                          ...shotVariations
                        ];

                        return (
                          <>
                            {allGridImages.map(img => {
                              const isSelected = genModalInputImages.includes(img.path)
                                && !genModalExcludedImages.includes(img.path);
                              return (
                                <button
                                  key={img.id}
                                  type="button"
                                  className={`generation-reference-card ${isSelected ? 'selected' : ''}`}
                                  onClick={() => {
                                    setGenModalExcludedImages(prev => prev.filter(p => p !== img.path));
                                    setGenModalInputImages(prev => {
                                      if (prev.includes(img.path)) return prev.filter(p => p !== img.path);
                                      const capacity = refImageCapacity('video', genModalModel);
                                      // One slot means picking a second one is a
                                      // swap, not an error — that is what the
                                      // single-select control always did.
                                      if (capacity <= 1) return [img.path];
                                      if (prev.length >= capacity) {
                                        showToast(`This model accepts up to ${capacity} input image${capacity === 1 ? '' : 's'}.`, 'warning');
                                        return prev;
                                      }
                                      return [...prev, img.path];
                                    });
                                  }}
                                  style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--border-color)', borderRadius: '6px', overflow: 'hidden', padding: 0, height: '110px', background: 'rgba(255,255,255,0.02)' }}
                                  title={img.name}
                                >
                                  <div style={{ height: '70px', width: '100%', background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                                    <AssetImage path={img.path} alt={img.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                                  </div>
                                  {isSelected && <Check className="generation-reference-check" size={14} style={{ position: 'absolute', top: '4px', right: '4px', background: 'var(--success)', color: '#fff', borderRadius: '50%', padding: '2px' }} />}
                                  <span style={{ fontSize: '13px', padding: '4px', width: '90%', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', color: 'var(--text-muted)', textAlign: 'center' }}>
                                    <strong style={{ color: img.type === 'ref' ? 'var(--primary)' : 'var(--secondary)' }}>
                                      {img.type === 'ref' ? 'Ref' : 'Var'}
                                    </strong>: {img.name}
                                  </span>
                                </button>
                              );
                            })}
                          </>
                        );
                      })()}

                      <button
                        type="button"
                        className="generation-reference-upload"
                        onClick={() => openProjectImageSelector('ref')}
                        style={{ border: '2px dashed var(--border-color)', background: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', color: 'var(--text-muted)', height: '110px', borderRadius: '6px' }}
                      >
                        <FolderOpen size={16} />
                        <span style={{ fontSize: '13px' }}>Add Reference</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
        );

        const generateLabel = `Generate ${count > 1 ? `${count} ${generationModal.type}s` : generationModal.type}`;

        if (inline) {
          return (
            <section className="generator-inline" aria-label={`${generationModal.type} details`}>
              {editingRecipe && (
                <div className="generator-editing" role="status">
                  <span>Editing a copy of an earlier recipe. Generate makes a new recipe; the old one is unchanged.</span>
                  <button type="button" className="btn btn-quiet" onClick={() => setGenerationModal(null)}>Done</button>
                </div>
              )}
              {body}
              <div className="generator-foot">
                {refusal && <span className="modal-refusal" role="status">{refusal}</span>}
                <button type="button" className="btn btn-quiet" onClick={() => setGenerationModal(null)}>Hide details</button>
                <button type="button" className="btn btn-primary" disabled={Boolean(refusal) || !genModalModel} onClick={() => handleTriggerGeneration(count)}>
                  <Sparkles size={16} /> {generateLabel}
                </button>
              </div>
            </section>
          );
        }

        return (
        <div className="modal-overlay">
          <div className="modal-window generate-window">
            <div className="modal-header">
              <h2 style={{ fontSize: '1.25rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                {generationModal.type === 'image' ? <ImageIcon size={20} /> : <Film size={20} />}
                {generationModal.type === 'image' ? 'New image' : 'New video'} for {modalShot?.name || 'this shot'}
                {(() => {
                  const shot = shots.find(s => s.id === generationModal.shotId);
                  if (!shot) return null;
                  const resolved = resolveShotModelSettings(generationModal.type, shot);
                  // Read-only provenance: the dropdown below is the override.
                  return <ModelPill type={generationModal.type} resolved={resolved} />;
                })()}
              </h2>
              <button className="btn btn-secondary" style={{ borderRadius: '50%' }} onClick={() => setGenerationModal(null)}>
                <X size={16} />
              </button>
            </div>

            {body}

            <div className="modal-footer">
              {refusal && <span className="modal-refusal" role="status">{refusal}</span>}
              <button className="btn btn-secondary" onClick={() => setGenerationModal(null)}>Cancel</button>
              <button className="btn btn-primary" disabled={Boolean(refusal) || !genModalModel} onClick={() => handleTriggerGeneration(1)}>
                <Sparkles size={16} /> {generateLabel}
              </button>
            </div>
          </div>
        </div>
        );
      })()}
    </>
  );
}
