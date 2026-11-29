import { Film, Image as ImageIcon, Trash2, Upload, X } from 'lucide-react';
import { AssetImage, AssetVideo } from '../AssetMedia.jsx';

/**
 * The Gallery workspace: every image and every video in the project, with the actions
 * that put one on a shot, on the board, or in the bin.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function GalleryWorkspace({ studio }) {
  const {
    activeOverlay, activeShotId, handleAddPathToBoard, handleDeleteAsset, handleGalleryImageUpload,
    handleGalleryVideoUpload, handleImageDoubleClick, handleRenameAsset, handleUpdateShotField,
    imageGallery, setActiveOverlay, shots, showToast, videoGallery
  } = studio;

  return (
    <>
      {/* --- B. FLOATING OVERLAY: IMAGES GALLERY --- */}
      {activeOverlay === 'images' && (() => {
        const activeShotForModal = shots.find(s => s.id === activeShotId);
        return (
          <div className="modal-overlay" onClick={() => setActiveOverlay(null)}>
            <div className="modal-window gallery-modal-window" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ImageIcon size={20} /> Master Image Library Gallery {activeShotForModal ? `— Target: ${activeShotForModal.name}` : ''}
                </h2>
                <div style={{ display: 'flex', gap: '12px' }}>
                  <label className="btn btn-secondary" style={{ cursor: 'pointer', margin: 0 }}>
                    <Upload size={14} /> Upload Custom Image
                    <input type="file" accept="image/*" onChange={(e) => handleGalleryImageUpload(e, 'gallery')} style={{ display: 'none' }} />
                  </label>
                  <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setActiveOverlay(null)}>
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className="modal-body">
                <div className="media-grid">
                  {imageGallery.map((img) => (
                    <div key={img.id} className="media-card">
                      <div className="media-thumb-container" onDoubleClick={() => handleImageDoubleClick(img.path, img.name)}>
                        <AssetImage path={img.path} alt={img.name} />
                      </div>
                      <div className="media-info">
                        <input
                          type="text"
                          className="input-field"
                          style={{ padding: '2px 4px', fontSize: '0.8rem', background: 'none', border: 'none' }}
                          value={img.name}
                          onChange={(e) => handleRenameAsset('images', img.id, e.target.value)}
                        />
                        <p className="media-prompt" title={img.prompt}>{img.prompt}</p>
                        <div className="media-actions" style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                          <div style={{ display: 'flex', gap: '4px', width: '100%', alignItems: 'center' }}>
                            <select
                              className="select-field"
                              style={{ padding: '2px 4px', fontSize: '0.75rem', flex: 1, height: '24px' }}
                              defaultValue={activeShotId || (shots[0] && shots[0].id) || ''}
                              id={`apply-shot-image-${img.id}`}
                            >
                              {shots.map((s, idx) => (
                                <option key={s.id} value={s.id}>#{idx + 1} - {s.name || `Shot ${idx + 1}`}</option>
                              ))}
                            </select>
                            <button
                              className="btn btn-primary"
                              style={{ fontSize: '0.75rem', padding: '2px 8px', height: '24px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                              onClick={() => {
                                const targetShotId = document.getElementById(`apply-shot-image-${img.id}`).value;
                                if (targetShotId) {
                                  handleUpdateShotField(targetShotId, 'selectedImage', img.path);
                                  showToast(`Image applied to shot successfully.`, 'success');
                                  setActiveOverlay(null);
                                }
                              }}
                            >
                              Apply
                            </button>
                          </div>
                          <button
                            className="btn btn-secondary"
                            style={{ padding: '4px', width: '100%', fontSize: '0.75rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                            onClick={() => handleAddPathToBoard(img.path, img.name)}
                          >
                            + Add to ref board
                          </button>
                          <button
                            className="btn btn-danger"
                            style={{ padding: '4px', width: '100%', fontSize: '0.75rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                            onClick={() => handleDeleteAsset('images', img.id)}
                          >
                            <Trash2 size={12} /> Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {imageGallery.length === 0 && (
                    <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: '40px 0', color: 'var(--text-dim)' }}>No assets in library.</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* --- C. FLOATING OVERLAY: VIDEOS GALLERY --- */}
      {activeOverlay === 'videos' && (() => {
        const activeShotForModal = shots.find(s => s.id === activeShotId);
        return (
          <div className="modal-overlay" onClick={() => setActiveOverlay(null)}>
            <div className="modal-window gallery-modal-window" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Film size={20} /> Master Video Library Gallery {activeShotForModal ? `— Target: ${activeShotForModal.name}` : ''}
                </h2>
                <div style={{ display: 'flex', gap: '12px' }}>
                  <label className="btn btn-secondary" style={{ cursor: 'pointer', margin: 0 }}>
                    <Upload size={14} /> Upload Custom Video
                    <input type="file" accept="video/*" onChange={handleGalleryVideoUpload} style={{ display: 'none' }} />
                  </label>
                  <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setActiveOverlay(null)}>
                    <X size={16} />
                  </button>
                </div>
              </div>

            <div className="modal-body">
              <div className="media-grid">
                {videoGallery.map((vid) => (
                  <div key={vid.id} className="media-card">
                    <div className="media-thumb-container">
                      <AssetVideo path={vid.path} controls />
                    </div>
                    <div className="media-info">
                      <input
                        type="text"
                        className="input-field"
                        style={{ padding: '2px 4px', fontSize: '0.8rem', background: 'none', border: 'none' }}
                        value={vid.name}
                        onChange={(e) => handleRenameAsset('videos', vid.id, e.target.value)}
                      />
                      <p className="media-prompt" title={vid.prompt}>{vid.prompt}</p>
                      <div className="media-actions" style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                        <div style={{ display: 'flex', gap: '4px', width: '100%', alignItems: 'center' }}>
                          <select
                            className="select-field"
                            style={{ padding: '2px 4px', fontSize: '0.75rem', flex: 1, height: '24px' }}
                            defaultValue={activeShotId || (shots[0] && shots[0].id) || ''}
                            id={`apply-shot-video-${vid.id}`}
                          >
                            {shots.map((s, idx) => (
                              <option key={s.id} value={s.id}>#{idx + 1} - {s.name || `Shot ${idx + 1}`}</option>
                            ))}
                          </select>
                          <button
                            className="btn btn-primary"
                            style={{ fontSize: '0.75rem', padding: '2px 8px', height: '24px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                            onClick={() => {
                              const targetShotId = document.getElementById(`apply-shot-video-${vid.id}`).value;
                              if (targetShotId) {
                                handleUpdateShotField(targetShotId, 'selectedVideo', vid.path);
                                showToast(`Video applied to shot successfully.`, 'success');
                                setActiveOverlay(null);
                              }
                            }}
                          >
                            Apply
                          </button>
                        </div>
                        <button
                          className="btn btn-danger"
                          style={{ padding: '4px', width: '100%', fontSize: '0.75rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                          onClick={() => handleDeleteAsset('videos', vid.id)}
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
                {videoGallery.length === 0 && (
                  <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: '40px 0', color: 'var(--text-dim)' }}>No assets in library.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    })()}
    </>
  );
}
