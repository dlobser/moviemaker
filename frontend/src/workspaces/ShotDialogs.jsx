import { AlertTriangle, X, Zap } from 'lucide-react';
import { getImageModel, getVideoModel, priceLabel } from '../catalog.js';
import MediaPickerDialog from '../MediaPickerDialog.jsx';
import { collectShotMedia } from '../imagePicker.js';

/**
 * Dialogs that act on shots: batch generation across a scope, and the picker that
 * chooses a project file as a shot’s image or video.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function ShotDialogs({ studio }) {
  const {
    activeSceneId, assetLibrary, attachTagsForImages, attachTagsForVideos, batchCandidates,
    batchConcurrency, batchDialog, batchOnlyDirty, batchOnlyMissing, handlePickShotMedia,
    handleRunBatch, imageGallery, imageModel, mediaPicker, projectImagesList, referenceImages,
    resolveShotPrompt, scenes, setBatchConcurrency, setBatchDialog, setBatchOnlyDirty,
    setBatchOnlyMissing, setMediaPicker, shotReferencePaths, shots, shotsForScope, videoGallery,
    videoModel
  } = studio;

  return (
    <>
      {/* --- A4. BATCH GENERATION DIALOG --- */}
      {batchDialog && (() => {
        const candidates = batchCandidates(batchDialog.type, batchDialog.scope, batchOnlyMissing, batchOnlyDirty);
        const allInScope = shotsForScope(batchDialog.scope);
        const noPrompt = allInScope.filter(({ shot }) => !resolveShotPrompt(shot, batchDialog.type).trim()).length;
        const model = batchDialog.type === 'image' ? getImageModel(imageModel) : getVideoModel(videoModel);
        const unitPrice = model && typeof model.price === 'number' ? model.price : null;

        return (
          <div className="modal-overlay" onClick={() => setBatchDialog(null)}>
            <div className="modal-window" style={{ maxWidth: '560px' }} onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Zap size={20} /> Batch Generate {batchDialog.type === 'image' ? 'Images' : 'Videos'}
                </h2>
                <button className="btn btn-secondary" style={{ borderRadius: '50%' }} onClick={() => setBatchDialog(null)}>
                  <X size={16} />
                </button>
              </div>

              <div className="modal-body">
                <div className="form-group">
                  <label className="form-label">Scope</label>
                  <select className="select-field" value={batchDialog.scope} onChange={(e) => setBatchDialog({ ...batchDialog, scope: e.target.value })}>
                    <option value="scene">Active scene — {scenes.find(s => s.id === activeSceneId)?.name}</option>
                    <option value="all">All scenes ({scenes.length})</option>
                  </select>
                </div>

                <div className="form-group">
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.9rem' }}>
                    <input type="checkbox" checked={batchOnlyMissing} disabled={batchOnlyDirty} onChange={(e) => setBatchOnlyMissing(e.target.checked)} />
                    Skip shots that already have output
                  </label>
                  <span className="input-help" style={{ fontSize: '13px', color: 'var(--text-dim)' }}>
                    Leave this on for the first sweep, turn it off to re-roll everything.
                  </span>
                </div>

                <div className="form-group">
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.9rem' }}>
                    <input type="checkbox" checked={batchOnlyDirty} onChange={(e) => setBatchOnlyDirty(e.target.checked)} />
                    Only stale shots
                  </label>
                  <span className="input-help" style={{ fontSize: '13px', color: 'var(--text-dim)' }}>
                    Shots whose tagged assets changed since their selected {batchDialog.type} was made.
                    Regenerates from the original recipe with the fresh asset material.
                  </span>
                </div>

                <div className="form-group" style={{ maxWidth: '220px' }}>
                  <label className="form-label">Parallel requests</label>
                  <select className="select-field" value={batchConcurrency} onChange={(e) => setBatchConcurrency(Number(e.target.value))}>
                    {[1, 2, 3, 5, 8].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                  <span className="input-help" style={{ fontSize: '13px', color: 'var(--text-dim)' }}>
                    Higher is faster but more likely to hit provider rate limits.
                  </span>
                </div>

                <div className="glass-panel" style={{ padding: '14px', background: 'var(--mark-soft)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ fontSize: '0.95rem', fontWeight: 'bold' }}>
                    {candidates.length} shot{candidates.length === 1 ? '' : 's'} will be generated
                  </div>
                  <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                    Model: <strong>{model?.label || (batchDialog.type === 'image' ? imageModel : videoModel)}</strong>
                    {model && priceLabel(model, batchDialog.type === 'image' ? 'img' : 'video') ? ` — ${priceLabel(model, batchDialog.type === 'image' ? 'img' : 'video')}` : ''}
                  </div>
                  {unitPrice !== null && (
                    <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                      Estimated cost: <strong>${(unitPrice * candidates.length).toFixed(3)}</strong> (before any per-shot model overrides)
                    </div>
                  )}
                  {noPrompt > 0 && (
                    <div style={{ fontSize: '13px', color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <AlertTriangle size={12} /> {noPrompt} shot{noPrompt === 1 ? '' : 's'} skipped — no prompt or description to work from.
                    </div>
                  )}
                  {(() => {
                    const attaching = batchDialog.type === 'image' ? attachTagsForImages : attachTagsForVideos;
                    const withoutStill = batchDialog.type === 'video'
                      ? candidates.filter(({ shot }) => !shot.selectedImage).length
                      : 0;
                    // Count what will really be uploaded, so the dialog agrees
                    // with the ticks on the shot cards rather than promising
                    // every assigned reference.
                    const refTotal = batchDialog.type === 'image'
                      ? candidates.reduce((n, { shot }) => n + shotReferencePaths(shot).length, 0)
                      : 0;
                    const withoutRefs = batchDialog.type === 'image'
                      ? candidates.filter(({ shot }) => shotReferencePaths(shot).length === 0).length
                      : 0;
                    return (
                      <>
                        <div style={{ fontSize: '13px', color: 'var(--text-dim)' }}>
                          Reference images: <strong style={{ color: 'var(--text-muted)' }}>
                            {batchDialog.type === 'video'
                              ? "each shot's own selected image"
                              : `${refTotal} across these shots — only the ones still ticked`}
                          </strong>
                          {attaching ? ', plus tagged asset images where slots remain.' : '. Tagged asset images are NOT attached.'}
                          {' '}Change this in Settings.
                        </div>
                        {withoutRefs > 0 && batchDialog.type === 'image' && (
                          <div style={{ fontSize: '13px', color: 'var(--text-dim)' }}>
                            {withoutRefs} shot{withoutRefs === 1 ? '' : 's'} will run from the prompt alone — no references assigned or all held back.
                          </div>
                        )}
                        {withoutStill > 0 && (
                          <div style={{ fontSize: '13px', color: 'var(--accent)', display: 'flex', alignItems: 'flex-start', gap: '4px' }}>
                            <AlertTriangle size={12} style={{ marginTop: '3px', flexShrink: 0 }} />
                            <span>{withoutStill} shot{withoutStill === 1 ? ' has' : 's have'} no selected image — those run as text-to-video.</span>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>

              <div className="modal-footer">
                <button className="btn btn-secondary" onClick={() => setBatchDialog(null)}>Cancel</button>
                <button className="btn btn-primary" onClick={handleRunBatch} disabled={candidates.length === 0}>
                  <Zap size={14} /> Run Batch ({candidates.length})
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* --- A4a. SHOT MEDIA PICKER --- */}
      {mediaPicker && (() => {
        const shot = shots.find(s => s.id === mediaPicker.shotId);
        return (
          <MediaPickerDialog
            kind={mediaPicker.kind}
            shotName={shot?.name || ''}
            currentPath={mediaPicker.current || (mediaPicker.onPick ? null : shot?.[mediaPicker.field || (mediaPicker.kind === 'video' ? 'selectedVideo' : 'selectedImage')])}
            groups={collectShotMedia({
              kind: mediaPicker.kind,
              shot,
              imageGallery,
              videoGallery,
              referenceImages,
              assetLibrary,
              projectFiles: projectImagesList
            })}
            onPick={handlePickShotMedia}
            onClear={() => handlePickShotMedia(null)}
            onClose={() => setMediaPicker(null)}
          />
        );
      })()}
    </>
  );
}
