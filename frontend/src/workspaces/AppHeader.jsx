import {
  ChevronDown, ClipboardPaste, Clock, Copy, FileJson, FileText, Film, FolderOpen, HelpCircle,
  Image as ImageIcon, Layers, LayoutGrid, MessageSquare, Moon, Plus, Redo2, RefreshCw, Save,
  Scissors, Settings, Sparkles, StopCircle, Undo2, Upload, Users, Zap
} from 'lucide-react';
import { isStatic } from '../client.js';
import {
  canRedo as historyCanRedo, canUndo as historyCanUndo, redoLabel as historyRedoLabel,
  undoLabel as historyUndoLabel
} from '../history.js';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../MenuBar.jsx';

/**
 * The top bar: the project name and save state, the menus, the Create/Edit switch,
 * the job count, undo and redo, and the buttons for the gallery, settings and help.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function AppHeader({ studio }) {
  const {
    activeJobsCount, activeOverlay, activeScene, assetLibrary, batchRunner, cleanFiles, dirtyMap,
    dreamRun, handleCancelBatch, handleConcatenateScene, handleCopyLlmPrompt, handleExportProject,
    handleImportAssetsFromProject, handlePlanCleanFiles, handleRedo, handleRegenerateStale,
    handleSaveProjectAs, handleStitchCompilation, handleUndo, handleWriteAllPrompts, history,
    loadingStates, pipelineRunRef, project, referenceImages, referencePanelOpen, runtimeMode,
    setActiveOverlay, setAssetBatchDialog, setBatchDialog, setDreamOpen, setNewProjectDraft,
    setPasteImport, setPipelineOpen, setReferencePanelOpen, setScriptGenOpen, setView,
    shotListInputRef
  } = studio;

  return (
    <>
      {/* STICKY HEADER */}
      <header className="app-header">
        <div className="header-title-container">
          <div className="header-logo">MM</div>
          <div>
            <h1>MovieMaker Studio</h1>
            <button
              onClick={() => setActiveOverlay(activeOverlay === 'projects' ? null : 'projects')}
              title={project.needsFolder
                ? 'No folder chosen yet — nothing is being saved. Click to pick one.'
                : project.path || 'No project file — using the loose project_state.json'}
              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', color: project.isLegacy || project.needsFolder ? 'var(--accent)' : 'var(--text-dim)', fontFamily: 'inherit' }}
            >
              <FolderOpen size={11} />
              <span style={{ maxWidth: '320px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {project.name}
              </span>
              <ChevronDown size={11} />
              <span
                title={isStatic()
                  ? 'Hosted build: files on your disk, keys in this browser, no server'
                  : 'Local server build: FFmpeg stitching and native dialogs available'}
                style={{ marginLeft: '2px', fontSize: '0.6rem', letterSpacing: '0.04em', textTransform: 'uppercase', padding: '1px 5px', borderRadius: '3px', background: 'rgba(255,255,255,0.08)', color: 'var(--text-dim)' }}
              >
                {runtimeMode === 'static' ? 'local files' : 'server'}
              </span>
            </button>
          </div>
        </div>

        <div className="header-actions">
          {/* Menus carry every global command. What stays outside them reports
              live state (the batch chip) or switches mode (Create / Edit) —
              neither is a command, so neither belongs in a dropdown. */}
          <nav className="menu-bar">
            <Menu label="Project" icon={FolderOpen}>
              <MenuItem
                icon={Undo2}
                disabled={!historyCanUndo(history)}
                hint="Ctrl+Z"
                onClick={handleUndo}
              >
                {historyCanUndo(history) ? `Undo ${historyUndoLabel(history)}` : 'Undo'}
              </MenuItem>
              <MenuItem
                icon={Redo2}
                disabled={!historyCanRedo(history)}
                hint="Ctrl+Shift+Z"
                onClick={handleRedo}
              >
                {historyCanRedo(history) ? `Redo ${historyRedoLabel(history)}` : 'Redo'}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={Plus} onClick={() => { setActiveOverlay('projects'); setNewProjectDraft({ directory: '', name: '' }); }}>
                New project…
              </MenuItem>
              <MenuItem icon={FolderOpen} onClick={() => setActiveOverlay('projects')}>
                Open / recent…
              </MenuItem>
              <MenuItem icon={Save} disabled={isStatic()} onClick={handleSaveProjectAs} title={isStatic() ? 'Needs the local server build' : undefined}>
                Save a copy as…
              </MenuItem>
              <MenuItem icon={Clock} onClick={() => setActiveOverlay('projects')}>
                Checkpoints…
              </MenuItem>
              <MenuItem
                icon={FolderOpen}
                disabled={Boolean(cleanFiles) || project.needsFolder}
                onClick={handlePlanCleanFiles}
                title={project.needsFolder
                  ? 'Choose a project folder first'
                  : 'File every generation under its shot, asset or reference — shows what will move before anything does'}
              >
                Clean files…
              </MenuItem>

              <MenuSeparator />
              <MenuLabel>Shot list</MenuLabel>
              <MenuItem
                icon={Copy}
                onClick={handleCopyLlmPrompt}
                title="Copy the full schema + live model list to paste into an LLM"
              >
                Copy LLM prompt
              </MenuItem>
              <MenuItem
                icon={ClipboardPaste}
                onClick={() => setPasteImport({ text: '', mode: 'replace' })}
                title="Paste an LLM's reply straight in, fence and all"
              >
                Paste shot list…
              </MenuItem>
              <MenuItem
                icon={Upload}
                onClick={() => { shotListInputRef.current.dataset.mode = 'replace'; shotListInputRef.current.click(); }}
                hint="file"
              >
                Import shot list…
              </MenuItem>
              <MenuItem
                icon={Plus}
                onClick={() => { shotListInputRef.current.dataset.mode = 'append'; shotListInputRef.current.click(); }}
                hint="file, append"
              >
                Import and add after…
              </MenuItem>

              <MenuSeparator />
              <MenuItem icon={FileJson} onClick={() => setActiveOverlay('settings')}>
                Backup / export…
              </MenuItem>
              <MenuItem
                icon={FolderOpen}
                disabled={isStatic() || loadingStates.export}
                onClick={handleExportProject}
                title={isStatic()
                  ? 'Needs the local server build — it writes a folder tree'
                  : 'Write export/ with readable names, one folder per scene, and a sheet per shot'}
              >
                {loadingStates.export ? 'Exporting…' : 'Export readable folder…'}
              </MenuItem>
              <MenuItem icon={Upload} disabled={isStatic()} onClick={handleImportAssetsFromProject}>
                Import assets from another project…
              </MenuItem>
            </Menu>

            <Menu label="Library" icon={Layers}>
              {(() => {
                const missingImages = assetLibrary.filter(a => (a.images || []).length === 0).length;
                return (
                  <MenuItem
                    icon={Users}
                    onClick={() => setActiveOverlay('assets')}
                    badge={assetLibrary.length > 0 && (
                      <span className={`menu-badge ${missingImages ? 'warn' : 'ok'}`}>
                        {missingImages ? `${missingImages} / ${assetLibrary.length}` : assetLibrary.length}
                      </span>
                    )}
                  >
                    Assets
                  </MenuItem>
                );
              })()}
              <MenuItem
                icon={ImageIcon}
                onClick={() => setReferencePanelOpen(true)}
                badge={referenceImages.length > 0 && <span className="menu-badge">{referenceImages.length}</span>}
              >
                Reference board
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={ImageIcon} onClick={() => setActiveOverlay('images')}>Generated images</MenuItem>
              <MenuItem icon={Film} onClick={() => setActiveOverlay('videos')}>Generated videos</MenuItem>
              <MenuItem icon={MessageSquare} onClick={() => setActiveOverlay('snippets')}>Prompt snippets</MenuItem>
            </Menu>

            <Menu label="Generate" icon={Zap}>
              <MenuItem
                icon={Zap}
                disabled={Boolean(batchRunner)}
                onClick={() => setPipelineOpen(true)}
                badge={pipelineRunRef.current && <span className="menu-badge">running</span>}
                title="One button: idea → script → assets → prompts → images → videos → timeline"
              >
                Pipeline…
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                icon={ImageIcon}
                disabled={Boolean(batchRunner)}
                onClick={() => setBatchDialog({ type: 'image', scope: 'scene' })}
              >
                Batch images…
              </MenuItem>
              <MenuItem
                icon={Film}
                disabled={Boolean(batchRunner)}
                onClick={() => setBatchDialog({ type: 'video', scope: 'scene' })}
              >
                Batch videos…
              </MenuItem>
              <MenuItem
                icon={Users}
                disabled={Boolean(batchRunner) || assetLibrary.length === 0}
                onClick={() => setAssetBatchDialog({ onlyMissing: true, useLlm: true, rewriteExisting: false })}
              >
                Batch asset references…
              </MenuItem>

              <MenuSeparator />
              <MenuItem
                icon={Sparkles}
                disabled={Boolean(batchRunner)}
                onClick={() => handleWriteAllPrompts('image', 'all')}
                title="LLM-writes an image prompt for every shot that has a description but no draft prompt yet"
              >
                Write all image prompts
              </MenuItem>
              <MenuItem
                icon={Sparkles}
                disabled={Boolean(batchRunner)}
                onClick={() => handleWriteAllPrompts('video', 'all')}
                title="LLM-writes a video prompt for every shot that has a description but no draft prompt yet"
              >
                Write all video prompts
              </MenuItem>
              <MenuItem
                icon={FileText}
                disabled={Boolean(batchRunner)}
                onClick={() => setScriptGenOpen(true)}
                title="Describe the film in a few sentences; the LLM writes the scenes, shots and assets"
              >
                Idea → Script…
              </MenuItem>

              <MenuSeparator />
              {(() => {
                const staleImages = [...dirtyMap.values()].filter(d => d.image.dirty).length;
                const staleVideos = [...dirtyMap.values()].filter(d => d.video.dirty).length;
                const total = staleImages + staleVideos;
                return (
                  <MenuItem
                    icon={RefreshCw}
                    disabled={Boolean(batchRunner) || total === 0}
                    onClick={handleRegenerateStale}
                    badge={total > 0 && <span className="menu-badge">{total}</span>}
                    title="Regenerate every shot whose assets changed since it was made: images first, then the videos that depended on them"
                  >
                    Regenerate stale
                  </MenuItem>
                );
              })()}
              <MenuSeparator />
              <MenuItem
                icon={Moon}
                onClick={() => setDreamOpen(true)}
                badge={dreamRun?.active && <span className="menu-badge">{dreamRun.completed}/{dreamRun.total}</span>}
                title="One continuous shot: each clip animates the last frame of the one before it"
              >
                Dream…
              </MenuItem>

              <MenuSeparator />
              <MenuItem
                icon={Clock}
                onClick={() => setActiveOverlay('batch')}
                badge={activeJobsCount > 0 && <span className="menu-badge">{activeJobsCount}</span>}
              >
                Batch manager
              </MenuItem>
              {batchRunner && (
                <MenuItem icon={StopCircle} danger onClick={handleCancelBatch}>
                  Stop the running batch ({batchRunner.done}/{batchRunner.total})
                </MenuItem>
              )}
            </Menu>

            <Menu label="Render" icon={Film}>
              <MenuItem
                icon={Film}
                disabled={loadingStates.compilation || isStatic()}
                onClick={handleStitchCompilation}
                title={isStatic() ? 'Stitching needs FFmpeg — only in the local server build' : 'Stitch every selected shot video'}
              >
                Concatenate the whole film
              </MenuItem>
              <MenuItem
                icon={Film}
                disabled={loadingStates.compilation || isStatic() || !activeScene}
                onClick={() => activeScene && handleConcatenateScene(activeScene.id)}
              >
                Compile this scene only
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={LayoutGrid} onClick={() => setActiveOverlay('storyboard')}>
                Storyboard
              </MenuItem>
            </Menu>
          </nav>

          {/* Create / Edit is a mode switch, so it reads as one rather than as
              another button in the row. */}
          <div className="view-switch">
            <button className="active">Create</button>
            <button onClick={() => setView('edit')} title="Trim, reorder, dissolve and mix">
              <Scissors size={13} /> Edit
            </button>
          </div>

          <div
            className={`batch-status-chip ${activeJobsCount > 0 ? 'active' : ''}`}
            onClick={() => setActiveOverlay('batch')}
            title="Open the batch manager"
          >
            <Clock size={16} />
            <span>
              {batchRunner
                ? `Batch ${batchRunner.done}/${batchRunner.total}`
                : `${activeJobsCount} generating`}
            </span>
          </div>

          <div style={{ display: 'flex', gap: '2px' }}>
            <button
              className="btn btn-secondary"
              style={{ padding: '8px', borderRadius: '50%' }}
              disabled={!historyCanUndo(history)}
              onClick={handleUndo}
              title={historyCanUndo(history) ? `Undo ${historyUndoLabel(history)} (Ctrl+Z)` : 'Nothing to undo'}
            >
              <Undo2 size={17} />
            </button>
            <button
              className="btn btn-secondary"
              style={{ padding: '8px', borderRadius: '50%' }}
              disabled={!historyCanRedo(history)}
              onClick={handleRedo}
              title={historyCanRedo(history) ? `Redo ${historyRedoLabel(history)} (Ctrl+Shift+Z)` : 'Nothing to redo'}
            >
              <Redo2 size={17} />
            </button>
          </div>

          <button
            className={`btn btn-secondary ${referencePanelOpen ? 'active' : ''}`}
            style={{ padding: '8px', borderRadius: '50%' }}
            onClick={() => setReferencePanelOpen(v => !v)}
            title="Reference board"
          >
            <ImageIcon size={17} />
          </button>

          <button
            className={`btn btn-secondary ${activeOverlay === 'settings' ? 'active' : ''}`}
            style={{ padding: '8px', borderRadius: '50%' }}
            onClick={() => setActiveOverlay(activeOverlay === 'settings' ? null : 'settings')}
            title="Settings"
          >
            <Settings size={17} />
          </button>

          <button
            className="btn btn-secondary"
            style={{ padding: '8px', borderRadius: '50%' }}
            onClick={() => setActiveOverlay('help')}
            title="Help & import guide"
          >
            <HelpCircle size={17} />
          </button>
        </div>
      </header>
    </>
  );
}
