import { Film, LayoutGrid, X } from 'lucide-react';
import { AssetImage } from '../AssetMedia.jsx';
import HoverPreview from '../HoverPreview.jsx';

/**
 * The storyboard: every shot of the project as a grid of thumbnails.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function StoryboardOverlay({ studio }) {
  const {
    activeOverlay, activeShotId, scenes, setActiveOverlay, setActiveSceneId, setActiveShotId,
    setCollapsedShots
  } = studio;

  return (
    <>
      {/* --- A0. FLOATING OVERLAY: STORYBOARD --- */}
      {activeOverlay === 'storyboard' && (() => {
        const totalShots = scenes.reduce((n, s) => n + (s.shots || []).length, 0);
        const withImage = scenes.reduce((n, s) => n + (s.shots || []).filter(sh => sh.selectedImage).length, 0);

        return (
          <div className="modal-overlay" onClick={() => setActiveOverlay(null)}>
            <div className="modal-window gallery-modal-window" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <LayoutGrid size={20} /> Storyboard
                  <span style={{ fontSize: '0.8rem', fontWeight: 'normal', color: 'var(--text-dim)' }}>
                    {withImage} / {totalShots} shots have an image
                  </span>
                </h2>
                <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setActiveOverlay(null)}>
                  <X size={16} />
                </button>
              </div>

              <div className="modal-body">
                {scenes.map((scene, sceneIndex) => (
                  <div key={scene.id} style={{ marginBottom: '28px' }}>
                    <h3 style={{
                      fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '8px',
                      borderBottom: '1px solid var(--border-light)', paddingBottom: '6px', marginBottom: '12px'
                    }}>
                      <Film size={15} />
                      Scene {sceneIndex + 1}: {scene.name}
                      <span style={{ fontWeight: 'normal', color: 'var(--text-dim)', fontSize: '0.8rem' }}>
                        {(scene.shots || []).length} shot{(scene.shots || []).length === 1 ? '' : 's'}
                      </span>
                    </h3>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '14px' }}>
                      {(scene.shots || []).map((shot, shotIndex) => (
                        <div
                          key={shot.id}
                          onClick={() => {
                            setActiveSceneId(scene.id);
                            setActiveShotId(shot.id);
                            setCollapsedShots(prev => ({ ...prev, [shot.id]: false }));
                            setActiveOverlay(null);
                          }}
                          title="Jump to this shot"
                          style={{
                            cursor: 'pointer', borderRadius: '6px', overflow: 'hidden',
                            border: `1px solid ${shot.id === activeShotId ? 'var(--primary)' : 'var(--border-light)'}`,
                            background: 'rgba(255,255,255,0.02)', display: 'flex', flexDirection: 'column'
                          }}
                        >
                          <HoverPreview
                            path={shot.selectedImage}
                            kind="image"
                            label={`${sceneIndex + 1}.${shotIndex + 1} ${shot.name || ''}`.trim()}
                            style={{ position: 'relative', aspectRatio: '16 / 9', background: '#000' }}
                          >
                            {shot.selectedImage ? (
                              <AssetImage
                                path={shot.selectedImage}
                                alt={shot.name}
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              />
                            ) : (
                              <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-dim)', fontSize: '0.72rem', textAlign: 'center', padding: '8px' }}>
                                No image yet
                              </div>
                            )}
                            <span style={{ position: 'absolute', top: '4px', left: '4px', fontSize: '0.62rem', fontWeight: 'bold', background: 'rgba(0,0,0,0.75)', color: '#fff', borderRadius: '3px', padding: '1px 5px' }}>
                              {sceneIndex + 1}.{shotIndex + 1}
                            </span>
                            {shot.selectedVideo && (
                              <span title="Has video" style={{ position: 'absolute', top: '4px', right: '4px', background: 'rgba(16,185,129,0.85)', color: '#fff', borderRadius: '3px', padding: '1px 4px', display: 'flex', alignItems: 'center' }}>
                                <Film size={10} />
                              </span>
                            )}
                          </HoverPreview>
                          <div style={{ padding: '7px 8px' }}>
                            <div style={{ fontSize: '0.76rem', fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {shot.name || `Shot ${shotIndex + 1}`}
                            </div>
                            <div style={{ fontSize: '0.68rem', color: 'var(--text-dim)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                              {shot.description || shot.setup || ''}
                            </div>
                          </div>
                        </div>
                      ))}
                      {(scene.shots || []).length === 0 && (
                        <span style={{ color: 'var(--text-dim)', fontSize: '0.8rem' }}>No shots in this scene.</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}
    </>
  );
}
