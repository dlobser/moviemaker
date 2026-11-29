import {
  AlertTriangle, Check, Edit2, FolderOpen, Image as ImageIcon, Plus, RefreshCw, Save, Sparkles,
  StopCircle, Trash2, Upload, Users, X, Zap
} from 'lucide-react';
import {
  getImageModel, IMAGE_MODELS, isKnownImageModel, LLM_PROVIDERS, priceLabel, refImageCapacity,
  sizeOptions
} from '../catalog.js';
import { ASSET_TYPES, assetInputImages, assetPrimaryImage, defaultAssetPrompt } from '../promptTags.js';
import { lookUsage } from '../project/assetImpact.js';
import LookTabs from '../looks/LookTabs.jsx';
import AssetImpactNotice from '../looks/AssetImpactNotice.jsx';
import { AssetImage } from '../AssetMedia.jsx';
import CustomModelPath from '../CustomModelPath.jsx';
import { ModelOptions } from './parts.jsx';

/**
 * The Assets workspace: the asset library, the batch dialog that generates artwork for
 * several assets, the asset editor with its looks and its impact notice, and the
 * picker that pulls references off the board into an asset.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function AssetsWorkspace({ studio }) {
  const {
    activeLlm, activeOverlay, assetBatchCandidates, assetBatchDialog, assetEditor, assetEditorModel,
    assetImpact, assetLibrary, assetPostPrompt, assetPrePrompt, assetRefCapacity, assetUploadRef,
    batchRunner, buildAssetPrompt, doc, editorAssetRecord, editorLookUsage, gatherAssetContext,
    handleAddLook, handleAssetImageUpload, handleAutoWriteAssetPrompt, handleCancelBatch,
    handleDeleteAssetEntry, handleDeleteLook, handleGenerateAssetImage, handleImageDoubleClick,
    handleMakeDefaultLook, handleRunAssetBatch, handleSaveAsset, handleSwitchLook, imageModel,
    imageResolution, loadingStates, openAssetEditor, openProjectImageSelector, promptSettings,
    refBoardPicker, referenceImages, setActiveOverlay, setAssetBatchDialog, setAssetEditor,
    setRefBoardPicker, showToast, toggleAssetInputImage
  } = studio;

  return (
    <>
      {/* --- A2. FLOATING OVERLAY: ASSET LIBRARY (<Tag> targets) --- */}
      {activeOverlay === 'assets' && (
        <div className="modal-overlay" onClick={() => setActiveOverlay(null)}>
          <div className="modal-window gallery-modal-window" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><Users size={20} /> Asset Library</h2>
              <div style={{ display: 'flex', gap: '12px' }}>
                {batchRunner ? (
                  <button className="btn btn-danger" onClick={handleCancelBatch}>
                    <StopCircle size={14} /> Stop ({batchRunner.done}/{batchRunner.total})
                  </button>
                ) : (
                  <button
                    className="btn btn-accent"
                    disabled={assetLibrary.length === 0}
                    onClick={() => setAssetBatchDialog({ onlyMissing: true, useLlm: true, rewriteExisting: false })}
                    title="Write prompts and generate references for every asset"
                  >
                    <Zap size={14} /> Batch Generate
                  </button>
                )}
                <button className="btn btn-primary" onClick={() => openAssetEditor()}>
                  <Plus size={14} /> New Asset
                </button>
                <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setActiveOverlay(null)}>
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="modal-body">
              <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '14px', lineHeight: 1.6 }}>
                Give a character, environment, prop or style a <strong>tag</strong>, then write that tag in angle
                brackets inside any prompt — e.g. <code style={{ color: 'var(--primary-hover)' }}>&lt;Ralph&gt; leans against the workbench</code>.
                At generation time the studio swaps in the asset's written description <em>and</em> uploads its
                reference image to any model that accepts image inputs, which is how a character stays consistent
                from shot to shot.
              </div>

              <div className="media-grid">
                {assetLibrary.map(asset => {
                  // A shot uses an asset when its tag is in the prompt being
                  // written or in the prompt that made the take on show: the
                  // same count the editor's look tabs add up to.
                  const usageCount = new Set(
                    Object.values(lookUsage(doc, asset.id)).flat().map(entry => entry.shotId)
                  ).size;

                  return (
                    <div key={asset.id} className="media-card">
                      <div className="media-thumb-container" onDoubleClick={() => asset.primaryImage && handleImageDoubleClick(asset.primaryImage, asset.tag)}>
                        {loadingStates[`asset_gen_${asset.id}`] ? (
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '8px', color: 'var(--primary-hover)', fontSize: '0.78rem' }}>
                            <RefreshCw className="spinner" size={20} />
                            Generating…
                          </div>
                        ) : asset.primaryImage ? (
                          <AssetImage path={asset.primaryImage} alt={asset.tag} />
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-dim)', fontSize: '0.78rem', textAlign: 'center', padding: '10px' }}>
                            No reference image — text substitution only
                          </div>
                        )}
                        <div className="media-badge">&lt;{asset.tag}&gt;</div>
                      </div>
                      <div className="media-info">
                        <strong style={{ fontSize: '0.88rem' }}>{asset.name}</strong>
                        <p className="media-prompt" title={asset.description}>
                          {ASSET_TYPES.find(t => t.id === asset.type)?.label || asset.type}
                          {asset.description ? ` — ${asset.description}` : ''}
                        </p>
                        <span style={{ fontSize: '0.7rem', color: (asset.images?.length || 0) === 0 ? 'var(--accent)' : 'var(--text-dim)' }}>
                          {(asset.images?.length || 0) === 0
                            ? 'No image yet — text only'
                            : `${asset.images.length} image${asset.images.length === 1 ? '' : 's'}`} · used in {usageCount} shot{usageCount === 1 ? '' : 's'}
                          {(asset.looks || []).length > 1 ? ` · ${asset.looks.length} looks` : ''}
                        </span>
                        <div className="media-actions" style={{ display: 'flex', gap: '6px', width: '100%', marginTop: '6px' }}>
                          <button className="btn btn-secondary" style={{ flex: 1, fontSize: '0.75rem', padding: '4px' }} onClick={() => openAssetEditor(asset)}>
                            <Edit2 size={12} /> Edit
                          </button>
                          <button className="btn btn-danger" style={{ padding: '4px 8px' }} onClick={() => handleDeleteAssetEntry(asset.id)}>
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {assetLibrary.length === 0 && (
                  <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: '40px 0', color: 'var(--text-dim)' }}>
                    No assets yet. Create one and tag it in your prompts.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* --- A2b. BATCH ASSET GENERATION DIALOG --- */}
      {assetBatchDialog && (() => {
        const candidates = assetBatchCandidates(assetBatchDialog.onlyMissing);
        const willWrite = assetBatchDialog.useLlm
          ? candidates.filter(a => assetBatchDialog.rewriteExisting || !a.imagePrompt?.trim()).length
          : 0;
        const withContext = candidates.filter(a => gatherAssetContext(a).length > 0).length;
        const model = getImageModel(imageModel);
        const unitPrice = model && typeof model.price === 'number' ? model.price : null;

        return (
          <div className="modal-overlay" onClick={() => setAssetBatchDialog(null)}>
            <div className="modal-window" style={{ maxWidth: '580px' }} onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><Zap size={20} /> Batch Generate Asset References</h2>
                <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setAssetBatchDialog(null)}>
                  <X size={16} />
                </button>
              </div>

              <div className="modal-body">
                <div className="form-group">
                  <label className="form-label">Which assets</label>
                  <select
                    className="select-field"
                    value={assetBatchDialog.onlyMissing ? 'missing' : 'all'}
                    onChange={(e) => setAssetBatchDialog({ ...assetBatchDialog, onlyMissing: e.target.value === 'missing' })}
                  >
                    <option value="missing">Only assets with no image yet ({assetBatchCandidates(true).length})</option>
                    <option value="all">Every asset ({assetLibrary.length}) — adds another variant to each</option>
                  </select>
                </div>

                <div className="form-group">
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.9rem' }}>
                    <input
                      type="checkbox"
                      checked={assetBatchDialog.useLlm}
                      onChange={(e) => setAssetBatchDialog({ ...assetBatchDialog, useLlm: e.target.checked })}
                    />
                    Write each prompt with the LLM first
                  </label>
                  <span className="input-help" style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                    Feeds the asset's description plus every script line that references it to {LLM_PROVIDERS.find(p => p.id === activeLlm)?.label || activeLlm},
                    which infers the visual specifics the script implies but never states. Off = use the auto-built template prompt.
                  </span>
                </div>

                {assetBatchDialog.useLlm && (
                  <div className="form-group" style={{ marginTop: '-6px', paddingLeft: '22px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                      <input
                        type="checkbox"
                        checked={assetBatchDialog.rewriteExisting}
                        onChange={(e) => setAssetBatchDialog({ ...assetBatchDialog, rewriteExisting: e.target.checked })}
                      />
                      Also rewrite prompts I've already written
                    </label>
                  </div>
                )}

                <div className="glass-panel" style={{ padding: '14px', background: 'rgba(139,92,246,0.06)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ fontSize: '0.95rem', fontWeight: 'bold' }}>
                    {candidates.length} asset{candidates.length === 1 ? '' : 's'}, one after the next
                  </div>
                  {assetBatchDialog.useLlm && (
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      {willWrite} LLM prompt{willWrite === 1 ? '' : 's'} to write · {withContext} of {candidates.length} have script references to draw on
                    </div>
                  )}
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    Model: <strong>{model?.label || imageModel}</strong>
                    {model && priceLabel(model, 'img') ? ` — ${priceLabel(model, 'img')}` : ''}
                  </div>
                  {unitPrice !== null && (
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      Estimated image cost: <strong>${(unitPrice * candidates.length).toFixed(3)}</strong> plus LLM tokens
                    </div>
                  )}
                  {withContext < candidates.length && assetBatchDialog.useLlm && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', display: 'flex', alignItems: 'flex-start', gap: '4px' }}>
                      <AlertTriangle size={12} style={{ marginTop: '3px', flexShrink: 0 }} />
                      <span>{candidates.length - withContext} asset(s) aren't referenced by any shot — those get a thinner prompt from name and description alone.</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="modal-footer">
                <button className="btn btn-secondary" onClick={() => setAssetBatchDialog(null)}>Cancel</button>
                <button className="btn btn-primary" onClick={handleRunAssetBatch} disabled={candidates.length === 0}>
                  <Zap size={14} /> Run ({candidates.length})
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* --- A3. ASSET EDITOR --- */}
      {assetEditor && (
        <div className="modal-overlay" onClick={() => setAssetEditor(null)}>
          <div className="modal-window" style={{ maxWidth: '620px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Users size={20} /> {assetEditor.id ? 'Edit Asset' : 'New Asset'}
              </h2>
              <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setAssetEditor(null)}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <div className="control-grid">
                <div className="form-group">
                  <label className="form-label">Tag (used as &lt;Tag&gt; in prompts)</label>
                  <input
                    type="text"
                    className="input-field"
                    value={assetEditor.tag}
                    onChange={(e) => setAssetEditor({ ...assetEditor, tag: e.target.value })}
                    placeholder="Ralph"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Type</label>
                  <select
                    className="select-field"
                    value={assetEditor.type}
                    onChange={(e) => setAssetEditor({ ...assetEditor, type: e.target.value })}
                  >
                    {ASSET_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                  </select>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Display Name</label>
                <input
                  type="text"
                  className="input-field"
                  value={assetEditor.name}
                  onChange={(e) => setAssetEditor({ ...assetEditor, name: e.target.value })}
                  placeholder="Ralph Mercer"
                />
              </div>

              <div className="form-group">
                <label className="form-label">Full description (for generating this asset's own art)</label>
                <textarea
                  className="input-field"
                  style={{ minHeight: '80px' }}
                  value={assetEditor.description}
                  onChange={(e) => setAssetEditor({ ...assetEditor, description: e.target.value })}
                  placeholder="grizzled mechanic in his 60s, oil-stained canvas overalls, close-cropped grey beard, deep crow's feet, a wedding ring worn thin"
                />
                <span className="input-help" style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                  Every detail worth having. This builds the reference art below and is not
                  sent to shots unless the short one is empty.
                </span>
              </div>

              <LookTabs
                looks={editorAssetRecord?.looks || []}
                activeLookId={assetEditor.lookId || null}
                defaultLookId={editorAssetRecord?.defaultLookId || null}
                usage={editorLookUsage}
                name={assetEditor.lookName || ''}
                tag={assetEditor.tag}
                onName={(lookName) => setAssetEditor({ ...assetEditor, lookName })}
                onSwitch={handleSwitchLook}
                onAdd={handleAddLook}
                onMakeDefault={handleMakeDefaultLook}
                onDelete={handleDeleteLook}
              />

              <div className="form-group">
                <label className="form-label">In-shot description (substituted for the tag)</label>
                <textarea
                  className="input-field"
                  style={{ minHeight: '56px' }}
                  value={assetEditor.shotDescription || ''}
                  onChange={(e) => setAssetEditor({ ...assetEditor, shotDescription: e.target.value })}
                  placeholder="grizzled mechanic, grey beard, oil-stained overalls"
                />
                <span className="input-help" style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                  {(() => {
                    const short = (assetEditor.shotDescription || '').trim();
                    const used = short || (assetEditor.description || '').trim();
                    const rendered = [assetEditor.name || assetEditor.tag, used].filter(Boolean).length
                      ? `${assetEditor.name || assetEditor.tag}${used ? ` (${used})` : ''}`
                      : '…';
                    return (
                      <>
                        &lt;{assetEditor.tag || 'Tag'}&gt; becomes: "{rendered}"
                        {!short && ' — falling back to the full description.'}
                      </>
                    );
                  })()}
                </span>
              </div>

              {/* Generate reference art — same iterate-and-pick loop as a shot */}
              {(() => {
                const modelId = assetEditorModel(assetEditor);
                const preview = buildAssetPrompt(assetEditor);
                const capacity = refImageCapacity('image', modelId);
                const picked = assetInputImages(assetEditor).filter(p => (assetEditor.images || []).includes(p));
                const busy = loadingStates[`asset_gen_${assetEditor.id}`];

                return (
                  <div className="glass-panel" style={{ padding: '16px', background: 'rgba(139,92,246,0.06)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <h3 style={{ fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Sparkles size={16} /> Generate Reference Image
                      </h3>
                      <button
                        className="btn btn-accent"
                        style={{ fontSize: '0.75rem', padding: '4px 10px' }}
                        onClick={handleAutoWriteAssetPrompt}
                        disabled={loadingStates.asset_llm}
                      >
                        {loadingStates.asset_llm ? <RefreshCw className="spinner" size={12} /> : <Sparkles size={12} />}
                        Write prompt with LLM
                      </button>
                    </div>

                    <div className="form-group">
                      <label className="form-label">Reference Prompt</label>
                      <textarea
                        className="input-field"
                        style={{ minHeight: '70px', fontSize: '0.85rem' }}
                        value={assetEditor.imagePrompt || ''}
                        onChange={(e) => setAssetEditor({ ...assetEditor, imagePrompt: e.target.value })}
                        placeholder={defaultAssetPrompt(assetEditor, promptSettings) || 'Describe the reference image to generate...'}
                      />
                      <span className="input-help" style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                        Leave blank to use the auto-built {assetEditor.type} reference prompt shown as placeholder.
                        You can tag other assets here, e.g. &lt;Garage&gt;.
                      </span>
                    </div>

                    <div className="control-grid">
                      <div className="form-group">
                        <label className="form-label">Model</label>
                        <select
                          className="select-field"
                          value={isKnownImageModel(modelId) ? modelId : 'custom'}
                          onChange={(e) => setAssetEditor({ ...assetEditor, imageModel: e.target.value === 'custom' ? '' : e.target.value })}
                        >
                          <ModelOptions models={IMAGE_MODELS} unit="img" />
                          <option value="custom">Custom model path…</option>
                        </select>
                      </div>
                      <div className="form-group">
                        <label className="form-label">Aspect Ratio</label>
                        <select
                          className="select-field"
                          value={assetEditor.imageResolution || imageResolution}
                          onChange={(e) => setAssetEditor({ ...assetEditor, imageResolution: e.target.value })}
                        >
                          {sizeOptions('image', modelId, assetEditor.imageResolution).map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                        </select>
                      </div>
                    </div>

                    {!isKnownImageModel(modelId) && (
                      <CustomModelPath
                        label="Custom Model Path"
                        value={assetEditor.imageModel || ''}
                        onChange={(next) => setAssetEditor({ ...assetEditor, imageModel: next })}
                        placeholder="e.g. higgsfield-ai/soul/standard"
                      />
                    )}

                    {/* Three-way rather than a checkbox: reference art usually
                        wants its own neutral wrapper, not the film's grade. The
                        old boolean could only pick between the image pre/post
                        and nothing at all. */}
                    <div className="form-group" style={{ maxWidth: '320px' }}>
                      <label className="form-label">Pre / post prompt to wrap this in</label>
                      <select
                        className="select-field"
                        value={assetEditor.promptWrap || (assetEditor.applyGlobalPrompts ? 'image' : 'asset')}
                        onChange={(e) => setAssetEditor({ ...assetEditor, promptWrap: e.target.value })}
                      >
                        <option value="asset">Asset reference pre/post{assetPrePrompt || assetPostPrompt ? '' : ' (empty — set it in Settings)'}</option>
                        <option value="image">The film's image pre/post</option>
                        <option value="none">None — prompt exactly as written</option>
                      </select>
                    </div>

                    {/* What the model is being shown. Picked below in Reference
                        Images, and topped up by whatever the board aims at this
                        asset. The bulk-select helpers stay available whatever
                        the model does, so a model change never removes controls. */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                      {capacity === 0 ? (
                        <span><strong>{getImageModel(modelId)?.label || modelId}</strong> takes no reference images — prompt only. Your picks below are kept.</span>
                      ) : (
                        <>
                          <span>
                            Sending <strong>{preview.inputImagePaths.length}</strong> of up to <strong>{capacity}</strong> reference image{capacity === 1 ? '' : 's'}
                            {preview.imageSources.some(entry => entry.origin !== 'primary')
                              ? <> — <strong>{Math.min(picked.length, capacity)}</strong> ticked here, <strong>{preview.imageSources.filter(entry => entry.origin !== 'primary').length}</strong> from tagged assets.</>
                              : '.'}
                          </span>
                          {picked.length > capacity && (
                            <span style={{ color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <AlertTriangle size={12} /> This model reads only the first {capacity}; untick the rest.
                            </span>
                          )}
                        </>
                      )}
                      <button
                        className="btn btn-secondary"
                        style={{ fontSize: '0.72rem', padding: '3px 8px' }}
                        disabled={!assetEditor.primaryImage}
                        onClick={() => setAssetEditor({ ...assetEditor, inputImages: assetEditor.primaryImage ? [assetEditor.primaryImage] : [] })}
                      >
                        Just the primary
                      </button>
                      <button
                        className="btn btn-secondary"
                        style={{ fontSize: '0.72rem', padding: '3px 8px' }}
                        disabled={(assetEditor.images || []).length === 0}
                        onClick={() => setAssetEditor({
                          ...assetEditor,
                          inputImages: capacity > 0
                            ? (assetEditor.images || []).slice(0, capacity)
                            : [...(assetEditor.images || [])]
                        })}
                      >
                        Select all
                      </button>
                      <button
                        className="btn btn-secondary"
                        style={{ fontSize: '0.72rem', padding: '3px 8px' }}
                        disabled={picked.length === 0}
                        onClick={() => setAssetEditor({ ...assetEditor, inputImages: [] })}
                      >
                        Clear
                      </button>
                    </div>

                    <div>
                      <label className="form-label" style={{ fontSize: '0.75rem' }}>
                        Effective Prompt
                        <span style={{ marginLeft: '8px', fontWeight: 'normal', color: 'var(--text-dim)' }}>
                          {preview.inputImagePaths.length}/{preview.capacity} reference image{preview.capacity === 1 ? '' : 's'}
                        </span>
                      </label>
                      <div style={{ background: 'rgba(0,0,0,0.28)', border: '1px solid var(--border-light)', borderRadius: '6px', padding: '9px', fontSize: '0.76rem', color: 'var(--text-muted)', whiteSpace: 'pre-wrap', maxHeight: '80px', overflowY: 'auto' }}>
                        {preview.prompt || <em style={{ color: 'var(--text-dim)' }}>Add a description or prompt above.</em>}
                      </div>
                      {preview.missingTags.length > 0 && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--accent)', marginTop: '5px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <AlertTriangle size={11} /> Undefined tag(s): &lt;{preview.missingTags.join('&gt;, &lt;')}&gt;
                        </div>
                      )}

                      {/* Exactly which images go with the generation, in send
                          order: the ticks above and whatever a <Tag> in the
                          prompt drags in. A bare count left the second kind
                          invisible — a style tagged into a prop's description
                          attached its image and nothing in the editor said so. */}
                      {preview.capacity > 0 && preview.imageSources.length > 0 && (
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
                          {preview.imageSources.map((entry, index) => (
                            <div
                              key={entry.path}
                              title={`${entry.origin === 'primary' ? 'Ticked above' : `From ${entry.label}`}${entry.token ? ` — the prompt calls it ${entry.token}` : ''}`}
                              style={{ width: '86px', textAlign: 'center' }}
                            >
                              <div style={{ position: 'relative', height: '58px', borderRadius: '4px', overflow: 'hidden', border: `2px solid ${entry.origin === 'primary' ? 'var(--primary)' : 'var(--warning, #f59e0b)'}`, background: '#000' }}>
                                <AssetImage path={entry.path} alt={entry.label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                <span style={{ position: 'absolute', top: '2px', left: '2px', fontSize: '0.6rem', fontWeight: 'bold', background: entry.token ? 'var(--primary)' : 'rgba(0,0,0,0.75)', color: '#fff', borderRadius: '3px', padding: '0 4px' }}>
                                  {entry.token || index + 1}
                                </span>
                              </div>
                              <div style={{ fontSize: '0.62rem', color: 'var(--text-dim)', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {entry.origin === 'primary' ? 'ticked' : entry.label}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      {preview.droppedImageSources.length > 0 && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--accent)', marginTop: '5px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <AlertTriangle size={11} />
                          {preview.droppedImageSources.length} more did not fit this model's {preview.capacity} slot{preview.capacity === 1 ? '' : 's'}: {preview.droppedImageSources.map(entry => entry.label).join(', ')}
                        </div>
                      )}
                      {preview.taggedAssets.filter(tagged => !assetPrimaryImage(tagged)).length > 0 && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginTop: '5px' }}>
                          {preview.taggedAssets.filter(tagged => !assetPrimaryImage(tagged)).map(tagged => `<${tagged.tag}>`).join(', ')} {preview.taggedAssets.filter(tagged => !assetPrimaryImage(tagged)).length === 1 ? 'has' : 'have'} no reference image yet, so only the description travels.
                        </div>
                      )}
                    </div>

                    <button
                      className="btn btn-primary"
                      style={{ alignSelf: 'flex-start' }}
                      onClick={handleGenerateAssetImage}
                      disabled={busy || !preview.prompt}
                    >
                      {busy ? <><RefreshCw className="spinner" size={14} /> Generating…</> : <><Sparkles size={14} /> {(assetEditor.images || []).length > 0 ? 'Generate Another' : 'Generate'}</>}
                    </button>
                  </div>
                );
              })()}

              {(() => {
                const pool = assetEditor.images || [];
                const capacity = assetRefCapacity(assetEditor);
                const picked = assetInputImages(assetEditor).filter(p => pool.includes(p));

                return (
                  <div className="form-group">
                    <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      Reference Images ({pool.length})
                      <span style={{ fontWeight: 'normal', fontSize: '0.75rem', color: capacity > 0 && picked.length >= capacity ? 'var(--accent)' : 'var(--text-dim)' }}>
                        {capacity > 0
                          ? `${picked.length}/${capacity} ticked to send with the next generation`
                          : `${picked.length} ticked — kept for when you pick a model that reads them`}
                      </span>
                    </label>
                    <span className="input-help" style={{ fontSize: '0.75rem', color: 'var(--text-dim)', display: 'block', marginBottom: '8px' }}>
                      Tick the ones that represent this asset. They are what gets sent — both <em>into</em> this
                      asset's own generation and along with &lt;{assetEditor.tag || 'Tag'}&gt; wherever it is tagged,
                      up to what each model takes. Tick nothing and only the primary travels.
                      Click an image to make it the primary; it leads the order. Double-click to view large.
                    </span>

                    {/* The ticks used to disappear entirely on a model with no
                        image inputs, which reads as the control having been
                        taken away rather than as a fact about the model. Say
                        which model, and keep the choices editable so switching
                        model does not mean re-picking everything. */}
                    {capacity === 0 && pool.length > 0 && (
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', marginBottom: '8px', padding: '7px 9px', borderRadius: '6px', background: 'rgba(244,63,94,0.08)', border: '1px solid rgba(244,63,94,0.25)', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        <AlertTriangle size={13} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: '1px' }} />
                        <span>
                          <strong>{getImageModel(assetEditorModel(assetEditor))?.label || assetEditorModel(assetEditor)}</strong> reads no
                          reference images, so nothing below is uploaded no matter what is ticked. Your ticks are still
                          saved — switch the <em>Model</em> above to one that accepts inputs and they take effect.
                        </span>
                      </div>
                    )}
                    <input type="file" accept="image/*" multiple ref={assetUploadRef} onChange={handleAssetImageUpload} style={{ display: 'none' }} />
                    <div className="generation-reference-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '8px' }}>
                      {pool.map(imagePath => {
                        const isPrimary = assetEditor.primaryImage === imagePath;
                        const isSending = picked.includes(imagePath);
                        return (
                          <div
                            key={imagePath}
                            className={`generation-reference-card ${isPrimary ? 'selected' : ''}`}
                            style={{ position: 'relative', height: '110px', borderRadius: '6px', overflow: 'hidden', border: isSending ? '2px solid var(--primary)' : '1px solid var(--border-light)', cursor: 'pointer' }}
                            onClick={() => setAssetEditor({ ...assetEditor, primaryImage: imagePath })}
                            onDoubleClick={() => handleImageDoubleClick(imagePath, assetEditor.tag || 'asset')}
                            title={isPrimary ? 'Primary reference' : 'Click to make primary, double-click to enlarge'}
                          >
                            <AssetImage path={imagePath} alt="asset reference" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            {isPrimary && <Check size={14} style={{ position: 'absolute', top: '4px', left: '4px', background: 'var(--success)', color: '#fff', borderRadius: '50%', padding: '2px' }} />}
                            {/* Always rendered. A control that vanishes when the
                                model changes is indistinguishable from one that
                                was removed. */}
                            <label
                              onClick={(e) => e.stopPropagation()}
                              title={capacity === 0
                                ? 'Saved, but this model reads no reference images'
                                : (isSending ? 'Sent as a reference with the next generation' : 'Send this image with the next generation')}
                              style={{ position: 'absolute', top: '4px', right: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', width: '20px', height: '20px', borderRadius: '4px', background: 'rgba(0,0,0,0.55)', cursor: 'pointer', opacity: capacity === 0 ? 0.55 : 1 }}
                            >
                              <input
                                type="checkbox"
                                checked={isSending}
                                onChange={() => toggleAssetInputImage(imagePath)}
                                style={{ cursor: 'pointer', margin: 0 }}
                              />
                            </label>
                            <button
                              className="btn btn-danger"
                              style={{ position: 'absolute', bottom: '4px', right: '4px', padding: '3px' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                const remaining = pool.filter(p => p !== imagePath);
                                setAssetEditor({
                                  ...assetEditor,
                                  images: remaining,
                                  primaryImage: isPrimary ? (remaining[0] || null) : assetEditor.primaryImage,
                                  inputImages: picked.filter(p => p !== imagePath)
                                });
                              }}
                            >
                              <X size={10} />
                            </button>
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => assetUploadRef.current?.click()}
                        disabled={loadingStates.asset_upload}
                        style={{ border: '2px dashed var(--border-light)', background: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', color: 'var(--text-muted)', height: '110px', borderRadius: '6px' }}
                      >
                        {loadingStates.asset_upload ? <RefreshCw className="spinner" size={16} /> : <Upload size={16} />}
                        <span style={{ fontSize: '0.68rem' }}>Upload</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRefBoardPicker({ selected: [] })}
                        style={{ border: '2px dashed var(--border-light)', background: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', color: 'var(--text-muted)', height: '110px', borderRadius: '6px' }}
                      >
                        <ImageIcon size={16} />
                        <span style={{ fontSize: '0.68rem', textAlign: 'center' }}>From Reference Board</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openProjectImageSelector('asset')}
                        style={{ border: '2px dashed var(--border-light)', background: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', color: 'var(--text-muted)', height: '110px', borderRadius: '6px' }}
                      >
                        <FolderOpen size={16} />
                        <span style={{ fontSize: '0.68rem' }}>From Project</span>
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>

            <AssetImpactNotice
              impact={assetImpact}
              tag={assetEditor.tag}
              lookName={assetEditor.lookName}
              multipleLooks={(editorAssetRecord?.looks || []).length > 1}
              onSaveAndShow={() => handleSaveAsset('show')}
              onSaveAndRegenerate={() => handleSaveAsset('regenerate')}
            />

            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setAssetEditor(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={() => handleSaveAsset()}><Save size={14} /> Save Asset</button>
            </div>
          </div>
        </div>
      )}

      {/* --- A3b. PULL REFERENCES OFF THE MASTER BOARD INTO AN ASSET --- */}
      {refBoardPicker && assetEditor && (() => {
        const pool = assetEditor.images || [];
        const chosen = refBoardPicker.selected;
        const toggle = (path) => setRefBoardPicker(prev => ({
          ...prev,
          selected: prev.selected.includes(path)
            ? prev.selected.filter(p => p !== path)
            : [...prev.selected, path]
        }));

        return (
          <div className="modal-overlay" onClick={() => setRefBoardPicker(null)}>
            <div className="modal-window" style={{ maxWidth: '760px', width: '92%', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ImageIcon size={20} /> Reference Board → &lt;{assetEditor.tag || 'Asset'}&gt;
                </h2>
                <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setRefBoardPicker(null)}>
                  <X size={16} />
                </button>
              </div>

              <div className="modal-body" style={{ flex: 1, overflowY: 'auto' }}>
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '12px' }}>
                  Pick as many as you like — they join this asset's reference images. You then tick which of them
                  actually ride along with a generation, since the model caps how many it will read.
                </div>

                {referenceImages.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
                    The master reference board is empty. Add images to it from the Reference Imagery panel first.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '10px' }}>
                    {referenceImages.map(ref => {
                      const already = pool.includes(ref.path);
                      const selected = chosen.includes(ref.path);
                      return (
                        <button
                          key={ref.id}
                          type="button"
                          disabled={already}
                          onClick={() => toggle(ref.path)}
                          title={already ? 'Already one of this asset\'s reference images' : ref.name}
                          style={{
                            position: 'relative', padding: 0, borderRadius: '6px', overflow: 'hidden',
                            border: selected ? '2px solid var(--primary)' : '1px solid var(--border-color)',
                            background: 'rgba(255,255,255,0.02)', cursor: already ? 'default' : 'pointer',
                            opacity: already ? 0.45 : 1, display: 'flex', flexDirection: 'column'
                          }}
                        >
                          <div style={{ height: '95px', width: '100%', background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <AssetImage path={ref.path} alt={ref.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                          </div>
                          {selected && <Check size={16} style={{ position: 'absolute', top: '4px', right: '4px', background: 'var(--success)', color: '#fff', borderRadius: '50%', padding: '2px' }} />}
                          <span style={{ fontSize: '0.68rem', padding: '5px 4px', color: 'var(--text-muted)', textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' }}>
                            {already ? `${ref.name} — added` : ref.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="modal-footer">
                <button className="btn btn-secondary" onClick={() => setRefBoardPicker(null)}>Cancel</button>
                <button
                  className="btn btn-primary"
                  disabled={chosen.length === 0}
                  onClick={() => {
                    // Also remember which board records these came from, so
                    // saving the asset links them instead of leaving two
                    // unrelated records pointing at one file.
                    const sourceIds = referenceImages.filter(r => chosen.includes(r.path)).map(r => r.id);
                    let ticked = 0;
                    setAssetEditor(prev => {
                      if (!prev) return prev;
                      const capacityHere = assetRefCapacity(prev);
                      // Pulling an image in is a statement of intent, so it
                      // arrives switched on rather than sitting inert until you
                      // notice a second checkbox. Only up to what the model
                      // reads, so nothing silently overflows.
                      const already = assetInputImages(prev);
                      const room = Math.max(0, capacityHere - already.length);
                      const newlySent = chosen.filter(p => !already.includes(p)).slice(0, room);
                      ticked = newlySent.length;

                      return {
                        ...prev,
                        images: [...(prev.images || []), ...chosen.filter(p => !(prev.images || []).includes(p))],
                        primaryImage: prev.primaryImage || chosen[0],
                        inputImages: [...already, ...newlySent],
                        linkedReferenceIds: [...new Set([...(prev.linkedReferenceIds || []), ...sourceIds])]
                      };
                    });
                    setRefBoardPicker(null);
                    showToast(
                      ticked === chosen.length
                        ? `${chosen.length} reference${chosen.length === 1 ? '' : 's'} added and set to send.`
                        : `${chosen.length} added, ${ticked} set to send — the model takes no more.`,
                      'success'
                    );
                  }}
                >
                  <Plus size={14} /> Add {chosen.length || ''} to asset
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </>
  );
}
