import { MessageSquare, Trash2, X } from 'lucide-react';

/**
 * The prompt snippets manager.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function SnippetsOverlay({ studio }) {
  const {
    activeOverlay, promptSnippets, setActiveOverlay, setPromptSnippets, showToast
  } = studio;

  return (
    <>
      {/* --- E. FLOATING OVERLAY: SNIPPETS MANAGER --- */}
      {activeOverlay === 'snippets' && (
        <div className="modal-overlay" onClick={() => setActiveOverlay(null)}>
          <div className="modal-window" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><MessageSquare size={20} /> Prompt Snippets Library</h2>
              <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setActiveOverlay(null)}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <div className="glass-panel" style={{ padding: '16px', background: 'rgba(128,128,128,0.05)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <h3 style={{ fontSize: '0.9rem' }}>Create Prompt Snippet Tag</h3>
                <div className="control-grid">
                  <div className="form-group">
                    <label className="form-label">Name Tag</label>
                    <input type="text" id="newSnipName" className="input-field" placeholder="e.g. Drone Pan" />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Template Prompt Text</label>
                    <input type="text" id="newSnipText" className="input-field" placeholder="e.g. overhead cinematic drone camera panning left..." />
                  </div>
                </div>
                <button
                  className="btn btn-primary"
                  style={{ alignSelf: 'flex-end' }}
                  onClick={() => {
                    const name = document.getElementById('newSnipName').value;
                    const text = document.getElementById('newSnipText').value;
                    if (name && text) {
                      setPromptSnippets([...promptSnippets, { id: 'snip_' + Date.now(), name, text }]);
                      document.getElementById('newSnipName').value = '';
                      document.getElementById('newSnipText').value = '';
                      showToast('Snippet snippet added!');
                    }
                  }}
                >
                  Add Snippet Tag
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px' }}>
                {promptSnippets.map(snip => (
                  <div key={snip.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(128,128,128,0.02)', padding: '10px 14px', borderRadius: '6px', border: '1px solid var(--border-light)' }}>
                    <div>
                      <strong style={{ color: 'var(--primary)' }}>[{snip.name}]</strong>
                      <span style={{ marginLeft: '10px', fontSize: '0.9rem', color: 'var(--text-muted)' }}>"{snip.text}"</span>
                    </div>
                    <button
                      className="btn btn-danger"
                      style={{ padding: '4px' }}
                      onClick={() => {
                        setPromptSnippets(promptSnippets.filter(s => s.id !== snip.id));
                        showToast('Snippet deleted.');
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
