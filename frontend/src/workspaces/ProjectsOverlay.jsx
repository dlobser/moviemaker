import {
  AlertTriangle, Check, Clock, FolderOpen, Plus, RefreshCw, RotateCcw, Save, Trash2, Users, X
} from 'lucide-react';
import { isStatic } from '../client.js';

/**
 * The Projects overlay: open, create and save-as, the working folder, and checkpoints.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function ProjectsOverlay({ studio }) {
  const {
    activeOverlay, browseForPath, checkpointName, checkpoints, cleanFiles, handleCreateProject,
    handleDeleteCheckpoint, handleImportAssetsFromProject, handleOpenProject, handlePlanCleanFiles,
    handleRestoreCheckpoint, handleRevealInExplorer, handleSaveCheckpoint, handleSaveProjectAs,
    loadingStates, newProjectDraft, project, setActiveOverlay, setCheckpointName, setNewProjectDraft
  } = studio;

  return (
    <>
      {/* --- A1. FLOATING OVERLAY: PROJECTS --- */}
      {activeOverlay === 'projects' && (
        <div className="modal-overlay" onClick={() => setActiveOverlay(null)}>
          <div className="modal-window" style={{ maxWidth: '680px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><FolderOpen size={20} /> Projects</h2>
              <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setActiveOverlay(null)}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              {/* Current project */}
              <div className="glass-panel" style={{ padding: '16px', background: 'rgba(139,92,246,0.06)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Current Project</span>
                <strong style={{ fontSize: '1.15rem' }}>{project.name}</strong>
                <code style={{ fontSize: '0.75rem', color: 'var(--text-muted)', wordBreak: 'break-all' }}>
                  {project.path || 'project_state.json (legacy loose file)'}
                </code>
                {!project.needsFolder && (
                  <span style={{ fontSize: '0.78rem', color: 'var(--success)', display: 'flex', alignItems: 'center', gap: '5px', marginTop: '4px' }}>
                    <Check size={12} /> Autosaves continuously — no save button needed.
                  </span>
                )}

                {project.needsFolder && (
                  <div style={{ fontSize: '0.8rem', color: 'var(--accent)', display: 'flex', alignItems: 'flex-start', gap: '5px', marginTop: '4px' }}>
                    <AlertTriangle size={12} style={{ marginTop: '3px', flexShrink: 0 }} />
                    <span>Nothing is being saved yet. Choose a folder on your machine — the project file and every generated image and video land there.</span>
                  </div>
                )}

                {project.isLegacy && !isStatic() && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--accent)', display: 'flex', alignItems: 'flex-start', gap: '5px', marginTop: '4px' }}>
                    <AlertTriangle size={12} style={{ marginTop: '3px', flexShrink: 0 }} />
                    <span>Not a real project file yet. Use <strong>Save As</strong> to turn this into a proper project folder you can reopen later.</span>
                  </div>
                )}

                {project.path && !isStatic() && (
                  <button
                    className="btn btn-secondary"
                    style={{ alignSelf: 'flex-start', fontSize: '0.75rem', padding: '4px 10px', marginTop: '6px' }}
                    onClick={() => handleRevealInExplorer(project.path)}
                  >
                    <FolderOpen size={12} /> Show in Explorer
                  </button>
                )}
              </div>

              {/* Actions */}
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  className="btn btn-primary"
                  disabled={loadingStates.browse || loadingStates.project}
                  onClick={() => (isStatic() ? handleCreateProject() : setNewProjectDraft({ directory: '', name: '' }))}
                >
                  <Plus size={14} /> New Project{isStatic() ? ' Folder…' : ''}
                </button>
                <button className="btn btn-secondary" disabled={loadingStates.browse || loadingStates.project} onClick={() => handleOpenProject()}>
                  {loadingStates.browse ? <RefreshCw className="spinner" size={14} /> : <FolderOpen size={14} />} Open Project…
                </button>
                <button className="btn btn-secondary" disabled={loadingStates.browse || loadingStates.project} onClick={handleSaveProjectAs}>
                  <Save size={14} /> Save As…
                </button>
                <button className="btn btn-secondary" disabled={loadingStates.browse || loadingStates.project} onClick={handleImportAssetsFromProject}>
                  <Users size={14} /> Import Assets from Project…
                </button>
              </div>

              {/* Clean Files — the media tree, put back in order */}
              <div className="glass-panel" style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Clean Files</span>
                  <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    Files every generation into <code>assets/library/</code>, <code>assets/shots/</code> and{' '}
                    <code>assets/reference/</code>, named after the character, scene and shot they belong to.
                    Anything the project no longer points at goes to <code>assets/bin/</code>.
                    New generations are filed as they arrive, so this is here for imports, older
                    projects, and shots you have since renamed.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <button
                    className="btn btn-secondary"
                    onClick={handlePlanCleanFiles}
                    disabled={Boolean(cleanFiles) || project.needsFolder}
                    title={project.needsFolder ? 'Choose a project folder first' : 'Look at the project folder and report what would move'}
                  >
                    {cleanFiles?.status === 'planning' ? <RefreshCw className="spinner" size={14} /> : <FolderOpen size={14} />} Clean Files…
                  </button>
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
                    Shows you what will move before anything does.
                  </span>
                </div>
              </div>

              {/* Checkpoints — versions of this project, without a new project */}
              <div className="glass-panel" style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Checkpoints</span>
                  <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    A named snapshot of the shot list, every setting, the galleries and the edit.
                    Media is shared rather than copied, so these are cheap — take one before any
                    big change. Restoring saves where you are first, so nothing is ever lost.
                  </p>
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    className="form-input"
                    style={{ flex: 1 }}
                    placeholder="Name this checkpoint (optional)"
                    value={checkpointName}
                    onChange={(e) => setCheckpointName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleSaveCheckpoint(); }}
                    disabled={project.needsFolder}
                  />
                  <button
                    className="btn btn-primary"
                    onClick={handleSaveCheckpoint}
                    disabled={loadingStates.checkpoint || project.needsFolder}
                    title={project.needsFolder ? 'Choose a project folder first' : 'Snapshot everything as it is right now'}
                  >
                    {loadingStates.checkpoint ? <RefreshCw className="spinner" size={14} /> : <Save size={14} />} Save checkpoint
                  </button>
                </div>

                {checkpoints.length === 0 ? (
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>
                    No checkpoints yet.
                  </span>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '260px', overflowY: 'auto' }}>
                    {checkpoints.map(entry => (
                      <div
                        key={entry.id}
                        style={{
                          display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 10px',
                          borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-light)',
                          background: 'var(--bg-card)'
                        }}
                      >
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: '0.82rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {entry.name}
                          </div>
                          <div style={{ fontSize: '0.68rem', color: 'var(--text-dim)' }}>
                            {new Date(entry.createdAt).toLocaleString()}
                            {entry.summary && ` · ${entry.summary.shots} shots, ${entry.summary.shotsWithVideo} with video${entry.summary.editClips ? `, ${entry.summary.editClips} clips cut` : ''}`}
                          </div>
                        </div>
                        <button
                          className="btn btn-secondary"
                          style={{ fontSize: '0.72rem', padding: '4px 10px' }}
                          disabled={loadingStates.checkpoint}
                          onClick={() => handleRestoreCheckpoint(entry)}
                        >
                          <RotateCcw size={12} /> Restore
                        </button>
                        <button
                          className="btn btn-secondary"
                          style={{ fontSize: '0.72rem', padding: '4px 8px' }}
                          title="Delete this checkpoint"
                          onClick={() => handleDeleteCheckpoint(entry)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* New project inline form (server build only — the hosted build
                  uses the browser's own folder picker) */}
              {newProjectDraft && !isStatic() && (
                <div className="glass-panel" style={{ padding: '16px', background: 'rgba(128,128,128,0.04)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <h3 style={{ fontSize: '0.95rem' }}>New Project</h3>
                  <div className="form-group">
                    <label className="form-label">Parent Folder</label>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input
                        type="text"
                        className="input-field"
                        style={{ flex: 1 }}
                        value={newProjectDraft.directory}
                        onChange={(e) => setNewProjectDraft({ ...newProjectDraft, directory: e.target.value })}
                        placeholder="C:\films"
                      />
                      <button
                        className="btn btn-secondary"
                        disabled={loadingStates.browse}
                        onClick={async () => {
                          const dir = await browseForPath('folder');
                          if (dir) setNewProjectDraft(prev => ({ ...prev, directory: dir }));
                        }}
                      >
                        {loadingStates.browse ? <RefreshCw className="spinner" size={14} /> : <FolderOpen size={14} />} Browse
                      </button>
                    </div>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Project Name</label>
                    <input
                      type="text"
                      className="input-field"
                      value={newProjectDraft.name}
                      onChange={(e) => setNewProjectDraft({ ...newProjectDraft, name: e.target.value })}
                      placeholder="The Ash Lands"
                    />
                  </div>
                  {newProjectDraft.directory && newProjectDraft.name.trim() && (
                    <code style={{ fontSize: '0.75rem', color: 'var(--text-muted)', wordBreak: 'break-all' }}>
                      Creates: {newProjectDraft.directory}\{newProjectDraft.name.trim()}\{newProjectDraft.name.trim()}.mmproj.json
                    </code>
                  )}
                  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <button className="btn btn-secondary" onClick={() => setNewProjectDraft(null)}>Cancel</button>
                    <button className="btn btn-primary" onClick={handleCreateProject} disabled={loadingStates.project}>
                      <Plus size={14} /> Create
                    </button>
                  </div>
                </div>
              )}

              {/* Recent */}
              <div className="glass-panel" style={{ padding: '16px', background: 'rgba(128,128,128,0.02)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <h3 style={{ fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '6px' }}><Clock size={16} /> Recent Projects</h3>
                {(project.recent || []).length === 0 ? (
                  <span style={{ fontSize: '0.82rem', color: 'var(--text-dim)' }}>Nothing yet. Create or open a project and it will show up here.</span>
                ) : (
                  project.recent.map(entry => {
                    const isActive = project.path && entry.path === project.path;
                    return (
                      <div
                        key={entry.path}
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '8px 12px', borderRadius: '6px', border: '1px solid var(--border-light)', background: isActive ? 'rgba(139,92,246,0.1)' : 'transparent' }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <strong style={{ fontSize: '0.88rem' }}>{entry.name}</strong>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {entry.path}
                          </div>
                        </div>
                        <button
                          className="btn btn-secondary"
                          style={{ fontSize: '0.75rem', padding: '4px 10px', flexShrink: 0 }}
                          disabled={isActive || loadingStates.project}
                          onClick={() => handleOpenProject(entry.path, entry.handle)}
                        >
                          {isActive ? 'Open' : 'Switch'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', lineHeight: 1.6 }}>
                {isStatic() ? (
                  <>
                    A project is a folder you pick on your own machine: <code>project.mmproj.json</code> plus
                    an <code>assets/</code> directory holding every generated image and video. Nothing is
                    uploaded to the site — the page reads and writes those files directly. Browsers only allow
                    this in Chrome or Edge.
                  </>
                ) : (
                  <>
                    A project is a folder: <code>MyFilm/MyFilm.mmproj.json</code> plus <code>MyFilm/assets/</code>.
                    Zip it, move it, or drop it on a shared drive — the project re-anchors to wherever the file
                    actually is, so media keeps resolving.
                  </>
                )}
              </div>
            </div>

            <div className="modal-footer">
              <button className="btn btn-primary" onClick={() => setActiveOverlay(null)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
