import {
  ChevronDown, ChevronUp, Clock, Film, GripVertical, Image as ImageIcon, Layers, Music, Plus,
  RefreshCw, Sparkles, Trash2, X
} from 'lucide-react';
import { durationOptions, modelCapabilities, refImageCapacity, snapDuration } from '../catalog.js';
import { isStatic } from '../client.js';
import { AssetImage, AssetVideo } from '../AssetMedia.jsx';
import HoverPreview from '../HoverPreview.jsx';
import { resolveSceneReferences } from '../references.js';
import { ReferenceStrip } from '../ReferencePanel.jsx';
import { resolveModelSettings } from '../modelSettings.js';
import { MediaRefRow, ModelPill } from './parts.jsx';
import { MEDIA_REF_KINDS } from './labels.js';

/**
 * The Shots workspace: the compiled-video preview, the scene tabs and scene settings,
 * and the timeline of shot cards. In Edit mode it hosts the editor instead.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function ShotsWorkspace({ studio }) {
  const {
    activeScene, activeSceneId, activeSceneShots, activeShotId, activeShotImagePromptGroup,
    activeShotVideoPromptGroup, audioInputRefs, concatenatedVideo, dirtyMap, draggedIndex,
    handleAddMediaRef, handleAddPathToBoard, handleAddScene, handleAddShot, handleAudioUpload,
    handleCaptureVideoFrame, handleDeleteNestedOutput, handleDeleteScene, handleDeleteShot,
    handleImageDoubleClick, handleImportShotList, handleMediaRefUpload, handleRemoveMediaRef,
    handleRenameScene, handleRenderWatermark, handleRunLipSync, handleUpdateSceneField,
    handleUpdateShotField, handleWatermarkUpload, isDraggable, isShotCollapsed, loadingStates,
    mediaRefDrafts, moveShot, openGenerationModal, openMediaPicker, pathBaseName,
    projectModelDefaults, refAssignments, referenceImages, resolveShotModelSettings,
    saveProjectState, scenes, setActiveSceneId, setActiveShotId, setActiveShotImagePromptGroup,
    setActiveShotVideoPromptGroup, setConcatenatedVideo, setDraggedIndex, setIsDraggable,
    setMediaRefDrafts, setReferencePanelOpen, setShowOnlyStale, setViewingPromptText,
    shotListInputRef, shotReferenceEntries, showOnlyStale, toggleSceneReferenceEntry,
    toggleShotCollapse, toggleShotReferenceEntry, updateScenes, videoDuration, watermarkImage,
    watermarkInputRef
  } = studio;

  return (
    <>
      {/* SINGLE COLUMN TIMELINE */}
      <main className="main-grid">
        <section className="glass-panel" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '20px' }}>

          {concatenatedVideo && (
            <div className="glass-panel" style={{ padding: '16px', background: 'rgba(0,0,0,0.3)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', alignSelf: 'center', width: '100%', maxWidth: '50%', marginBottom: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                <span style={{ fontSize: '0.85rem', fontWeight: 'bold', color: 'var(--accent)' }}>Global Compiled Video Preview</span>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                    disabled={loadingStates.capture}
                    title="Save the frame at the playhead as an image, for use on any following shot"
                    onClick={(e) => handleCaptureVideoFrame(
                      e.currentTarget.closest('.glass-panel')?.querySelector('video'),
                      null,
                      'Compiled frame'
                    )}
                  >
                    <ImageIcon size={11} /> Capture Frame
                  </button>
                  {/* A second pass over the finished master, not part of the
                      compile: the mark is a decision made after watching it,
                      and the clean cut stays on disk beside the marked one. */}
                  <input
                    type="file"
                    accept="image/*"
                    ref={watermarkInputRef}
                    onChange={handleWatermarkUpload}
                    style={{ display: 'none' }}
                  />
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                    disabled={loadingStates.watermark || isStatic()}
                    title={isStatic()
                      ? 'Needs the local server build — this is an FFmpeg pass'
                      : (watermarkImage
                        ? `Stamp ${pathBaseName(watermarkImage)} onto the compiled video, drifting across the frame`
                        : 'Pick a black-and-white image to stamp onto the compiled video')}
                    onClick={() => (watermarkImage ? handleRenderWatermark() : watermarkInputRef.current?.click())}
                  >
                    {loadingStates.watermark
                      ? <><RefreshCw className="spinner" size={11} /> Marking…</>
                      : <><Sparkles size={11} /> Render Watermark</>}
                  </button>
                  {watermarkImage && !loadingStates.watermark && (
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                      title={`Using ${pathBaseName(watermarkImage)} — click to choose a different image`}
                      onClick={() => watermarkInputRef.current?.click()}
                    >
                      <ImageIcon size={11} /> {pathBaseName(watermarkImage).slice(0, 14)}
                    </button>
                  )}
                  <button className="btn btn-secondary" style={{ padding: '2px 6px', fontSize: '0.7rem' }} onClick={() => setConcatenatedVideo(null)}>
                    Clear Preview
                  </button>
                </div>
              </div>
              <AssetVideo path={concatenatedVideo} controls style={{ width: '100%', borderRadius: '6px', maxHeight: '250px', background: '#000' }} />
            </div>
          )}

          {/* Scene Tabs Row */}
          <div className="scene-tabs-container" style={{ display: 'flex', flexDirection: 'column', gap: '8px', borderBottom: '1px solid var(--border-light)', paddingBottom: '16px', marginBottom: '8px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                {scenes.map((s, idx) => {
                  const isActive = s.id === activeSceneId;
                  return (
                    <div
                      key={s.id}
                      className={`scene-tab ${isActive ? 'active' : ''}`}
                      onClick={() => {
                        setActiveSceneId(s.id);
                        if (s.shots && s.shots.length > 0) {
                          setActiveShotId(s.shots[0].id);
                        }
                      }}
                      style={{
                        padding: '8px 16px',
                        background: isActive ? 'var(--primary)' : 'rgba(255,255,255,0.05)',
                        border: '1px solid ' + (isActive ? 'var(--primary-hover)' : 'var(--border-light)'),
                        borderRadius: '4px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        fontSize: '0.9rem',
                        fontWeight: isActive ? 'bold' : 'normal',
                        color: '#fff',
                        transition: 'all 0.2s ease'
                      }}
                    >
                      <span>Scene {idx + 1}: {s.name}</span>
                      {scenes.length > 1 && (
                        <button
                          style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.6)', cursor: 'pointer', fontSize: '0.75rem', padding: '0 2px', display: 'flex', alignItems: 'center' }}
                          onClick={(e) => handleDeleteScene(s.id, e)}
                          title="Delete Scene"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
                <button
                  className="btn btn-secondary"
                  onClick={handleAddScene}
                  style={{ display: 'flex', alignItems: 'center', gap: '4px', padding: '8px 12px' }}
                >
                  <Plus size={14} /> Add Scene
                </button>
              </div>
            </div>

            {/* The shot-list file input is hidden but must stay mounted — the
                Project menu triggers it. */}
            <input type="file" accept=".json" ref={shotListInputRef} onChange={(e) => handleImportShotList(e, shotListInputRef.current?.dataset.mode || 'replace')} style={{ display: 'none' }} />

            {activeScene && (
              <div className="scene-meta-row">
                <label>
                  Scene name
                  <input
                    type="text"
                    className="input-field"
                    value={activeScene.name || ''}
                    onChange={(e) => handleRenameScene(activeScene.id, e.target.value)}
                  />
                </label>

                {/* Scene-level model defaults: shots inherit these unless they
                    carry their own override. */}
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <ModelPill
                    type="image"
                    resolved={resolveModelSettings({ type: 'image', project: projectModelDefaults, scene: activeScene })}
                    value={activeScene.imageModel}
                    onChange={(v) => handleUpdateSceneField(activeScene.id, 'imageModel', v)}
                  />
                  <ModelPill
                    type="video"
                    resolved={resolveModelSettings({ type: 'video', project: projectModelDefaults, scene: activeScene })}
                    value={activeScene.videoModel}
                    onChange={(v) => handleUpdateSceneField(activeScene.id, 'videoModel', v)}
                  />
                </div>

                {/* References the whole scene carries, and whether each is
                    actually sent. Shots inherit these unless they opt out. */}
                <ReferenceStrip
                  compact
                  label="Scene references"
                  entries={resolveSceneReferences({ scene: activeScene, references: referenceImages, assignments: refAssignments })}
                  onToggleEntry={toggleSceneReferenceEntry}
                  onOpenPanel={() => setReferencePanelOpen(true)}
                  // A scene generates nothing itself, so there is no model and
                  // no capacity claim to make here.
                  capacity={null}
                />
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-light)', paddingBottom: '12px' }}>
            <h2 className="section-title" style={{ border: 'none', padding: 0 }}><Film size={20} /> Scene {activeScene?.number || 1} Timeline ({activeSceneShots.length} shot{activeSceneShots.length === 1 ? '' : 's'})</h2>
            <button className="btn btn-primary" onClick={handleAddShot}>
              <Plus size={16} /> Append Shot
            </button>
          </div>

          {/* Scene Preview Video Player (Inside Scene) */}
          {activeScene && activeScene.sceneConcatenatedVideo && (
            <div className="glass-panel" style={{ padding: '12px', marginTop: '8px', background: 'rgba(0,0,0,0.2)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', alignSelf: 'center', width: '100%', maxWidth: '40%', marginBottom: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: 'var(--accent)' }}>Scene Compiled Video Preview</span>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '1px 4px', fontSize: '0.65rem' }}
                    disabled={loadingStates.capture}
                    title="Save the frame at the playhead as an image, for use on any following shot"
                    onClick={(e) => handleCaptureVideoFrame(
                      e.currentTarget.closest('.glass-panel')?.querySelector('video'),
                      null,
                      'Scene frame'
                    )}
                  >
                    <ImageIcon size={10} /> Capture Frame
                  </button>
                  <button className="btn btn-secondary" style={{ padding: '1px 4px', fontSize: '0.65rem' }} onClick={() => {
                    saveProjectState(updateScenes(list => list.map(s => (
                      s.id === activeScene.id ? { ...s, sceneConcatenatedVideo: null } : s
                    ))));
                  }}>
                    Clear Preview
                  </button>
                </div>
              </div>
              <AssetVideo path={activeScene.sceneConcatenatedVideo} controls style={{ width: '100%', borderRadius: '4px', maxHeight: '180px', background: '#000' }} />
            </div>
          )}

          {/* Stale-only display filter, shown only when something is stale. */}
          {[...dirtyMap.values()].some(d => d.image.dirty || d.video.dirty) && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '0.78rem', color: 'var(--warning, #f59e0b)', alignSelf: 'flex-start' }}>
              <input type="checkbox" checked={showOnlyStale} onChange={(e) => setShowOnlyStale(e.target.checked)} />
              Stale only ({[...dirtyMap.values()].filter(d => d.image.dirty || d.video.dirty).length} shot{[...dirtyMap.values()].filter(d => d.image.dirty || d.video.dirty).length === 1 ? '' : 's'} whose assets changed since generation)
            </label>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {activeSceneShots.map((shot, index) => {
              const isCollapsed = isShotCollapsed(shot.id);
              const isActive = shot.id === activeShotId;
              const shotDirty = dirtyMap.get(shot.id);
              const isStale = Boolean(shotDirty?.image.dirty || shotDirty?.video.dirty);
              if (showOnlyStale && !isStale) return null;

              return (
                <div
                  key={shot.id}
                  className={`shot-card ${isActive ? 'active' : ''}`}
                  onClick={() => setActiveShotId(shot.id)}
                  draggable={isDraggable}
                  onDragStart={(e) => {
                    setDraggedIndex(index);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                  }}
                  onDragEnter={() => {
                    if (draggedIndex === null || draggedIndex === index) return;
                    // Reorder the scene's own shot records; what is on screen
                    // are views of them, in the same order.
                    const from = draggedIndex;
                    updateScenes(list => list.map(s => {
                      if (s.id !== activeScene.id) return s;
                      const newShots = [...(s.shots || [])];
                      const [draggedItem] = newShots.splice(from, 1);
                      if (!draggedItem) return s;
                      newShots.splice(index, 0, draggedItem);
                      return { ...s, shots: newShots };
                    }));
                    setDraggedIndex(index);
                  }}
                  onDragEnd={() => {
                    setDraggedIndex(null);
                    setIsDraggable(false);
                    saveProjectState();
                  }}
                >
                  {/* COLLAPSED ROW VIEW */}
                  <div
                    className="shot-row-collapsed"
                    onClick={(e) => toggleShotCollapse(shot.id, e)}
                  >
                    <div className="shot-collapsed-info" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div
                        style={{ cursor: 'grab', display: 'flex', alignItems: 'center', padding: '4px', color: 'var(--text-muted)' }}
                        onMouseEnter={() => setIsDraggable(true)}
                        onMouseLeave={() => setIsDraggable(false)}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <GripVertical size={16} />
                      </div>
                      <span className="shot-number">#{index + 1}</span>
                      <span className="shot-collapsed-title">{shot.name || `Shot ${index + 1}`}</span>
                      {isStale && (
                        <span
                          style={{ fontSize: '0.65rem', background: 'rgba(245, 158, 11, 0.15)', color: 'var(--warning, #f59e0b)', padding: '2px 6px', borderRadius: '999px', whiteSpace: 'nowrap' }}
                          title={[
                            ...(shotDirty.image.dirty ? shotDirty.image.reasons.map(r => `image: ${r}`) : []),
                            ...(shotDirty.video.dirty ? shotDirty.video.reasons.map(r => `video: ${r}`) : [])
                          ].join('\n')}
                        >
                          stale
                        </span>
                      )}
                      <span
                        title="Shot length"
                        style={{ fontSize: '0.65rem', color: 'var(--text-dim)', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                      >
                        <Clock size={10} /> {resolveShotModelSettings('video', shot).duration || videoDuration || '5'}s
                      </span>
                      <span className="shot-collapsed-desc">{shot.description || '(No description)'}</span>
                    </div>

                    <div className="shot-collapsed-previews" onClick={(e) => e.stopPropagation()}>
                      <HoverPreview
                        className="mini-preview"
                        path={shot.selectedImage}
                        kind="image"
                        label={`${shot.name || 'Shot'} — selected image`}
                        title={shot.selectedImage ? undefined : 'Active Image Select'}
                        onDoubleClick={() => shot.selectedImage && handleImageDoubleClick(shot.selectedImage, shot.name)}
                      >
                        {shot.selectedImage ? (
                          <AssetImage path={shot.selectedImage} alt="select visual" />
                        ) : (
                          'No Image'
                        )}
                      </HoverPreview>

                      <HoverPreview
                        className="mini-preview"
                        path={shot.selectedVideo}
                        kind="video"
                        label={`${shot.name || 'Shot'} — selected video`}
                        title={shot.selectedVideo ? undefined : 'Active Video Select'}
                      >
                        {shot.selectedVideo ? (
                          <AssetVideo path={shot.selectedVideo} />
                        ) : (
                          'No Video'
                        )}
                      </HoverPreview>

                      {shot.lipSyncAudio && (
                        <span style={{ fontSize: '0.65rem', background: 'rgba(16, 185, 129, 0.15)', color: 'var(--success)', padding: '2px 6px', borderRadius: '4px' }}>
                          Audio Sync
                        </span>
                      )}

                      <button className="btn btn-secondary" style={{ padding: '4px' }} onClick={(e) => moveShot(index, 'up', e)} disabled={index === 0}>
                        <ChevronUp size={12} />
                      </button>
                      <button className="btn btn-secondary" style={{ padding: '4px' }} onClick={(e) => moveShot(index, 'down', e)} disabled={index === activeSceneShots.length - 1}>
                        <ChevronDown size={12} />
                      </button>
                      <button className="btn btn-danger" style={{ padding: '4px' }} onClick={(e) => handleDeleteShot(shot.id, e)}>
                        <Trash2 size={12} />
                      </button>

                      <div style={{ color: 'var(--primary)', display: 'flex', alignItems: 'center', marginLeft: '6px' }}>
                        {isCollapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
                      </div>
                    </div>
                  </div>

                  {/* EXPANDED DETAIL VIEW */}
                  {!isCollapsed && (
                    <div className="shot-expanded-details" onClick={(e) => e.stopPropagation()}>

                      <div className="form-group" style={{ marginBottom: '12px' }}>
                        <label className="form-label">Shot Name</label>
                        <input
                          type="text"
                          className="input-field"
                          value={shot.name || ''}
                          onChange={(e) => handleUpdateShotField(shot.id, 'name', e.target.value)}
                          placeholder={`Shot ${index + 1}`}
                        />
                      </div>

                      <div className="shot-textareas">
                        <div className="form-group">
                          <label className="form-label">Visual / Camera Setup</label>
                          <textarea
                            className="input-field"
                            value={shot.setup || ''}
                            onChange={(e) => handleUpdateShotField(shot.id, 'setup', e.target.value)}
                            placeholder="low angle, pan right..."
                          />
                        </div>
                        <div className="form-group">
                          <label className="form-label">Scene Action Description</label>
                          <textarea
                            className="input-field"
                            value={shot.description || ''}
                            onChange={(e) => handleUpdateShotField(shot.id, 'description', e.target.value)}
                            placeholder="What happens visually..."
                          />
                        </div>
                        <div className="form-group">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                            <label className="form-label" style={{ margin: 0 }}>Spoken Dialogue</label>
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                              <input
                                type="file"
                                accept="audio/*"
                                ref={el => audioInputRefs.current[shot.id] = el}
                                onChange={(e) => handleAudioUpload(shot.id, e)}
                                style={{ display: 'none' }}
                              />
                              <button
                                className="btn btn-secondary"
                                style={{ padding: '2px 6px', fontSize: '0.65rem', display: 'flex', alignItems: 'center', gap: '4px' }}
                                onClick={() => audioInputRefs.current[shot.id]?.click()}
                                disabled={loadingStates[`audio_${shot.id}`]}
                                title={shot.lipSyncAudio ? `Attached: ${pathBaseName(shot.lipSyncAudio)}` : 'Upload Dialogue Audio'}
                              >
                                <Music size={10} />
                                {shot.lipSyncAudio ? 'Replace Audio' : 'Upload Audio'}
                              </button>
                              {/* Lipsync re-animates a finished clip, so it needs
                                  one to work on. A greyed button that never says
                                  why reads as broken rather than as waiting. */}
                              {shot.lipSyncAudio && (
                                <button
                                  className="btn btn-primary"
                                  style={{ padding: '2px 6px', fontSize: '0.65rem', display: 'flex', alignItems: 'center', gap: '4px' }}
                                  onClick={() => handleRunLipSync(shot.id)}
                                  disabled={!shot.selectedVideo || loadingStates[`sync_${shot.id}`]}
                                  title={shot.selectedVideo
                                    ? `Re-animate the active clip's mouth to ${pathBaseName(shot.lipSyncAudio)}`
                                    : 'No active video on this shot yet — generate a clip and double-click it to select it, or pick one from the project.'}
                                >
                                  {loadingStates[`sync_${shot.id}`] ? (
                                    <>
                                      <RefreshCw className="spinner" size={10} /> Syncing...
                                    </>
                                  ) : (
                                    <>
                                      <RefreshCw size={10} /> Sync Lips
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                          <textarea
                            className="input-field"
                            value={shot.dialogue || ''}
                            onChange={(e) => handleUpdateShotField(shot.id, 'dialogue', e.target.value)}
                            placeholder="Dialogue spoken by characters..."
                          />
                        </div>
                        <div className="form-group">
                          <label className="form-label">Director Notes & Feedback</label>
                          <textarea
                            className="input-field"
                            value={shot.notes || ''}
                            onChange={(e) => handleUpdateShotField(shot.id, 'notes', e.target.value)}
                            placeholder="Director comments/notes..."
                          />
                        </div>
                      </div>

                      {/* What this shot will actually upload. Assigned references
                          were previously invisible here — you could attach one and
                          never see it again outside the generation modal. Each tick
                          persists, so a batch run sends exactly this set. */}
                      {/* Which models this shot resolves to and why; click to
                          override on the shot, pick Inherit to clear. */}
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '10px', flexWrap: 'wrap' }}>
                        <ModelPill
                          type="image"
                          resolved={resolveShotModelSettings('image', shot)}
                          value={shot.imageModel}
                          onChange={(v) => handleUpdateShotField(shot.id, 'imageModel', v)}
                        />
                        <ModelPill
                          type="video"
                          resolved={resolveShotModelSettings('video', shot)}
                          value={shot.videoModel}
                          onChange={(v) => handleUpdateShotField(shot.id, 'videoModel', v)}
                        />
                        {/* How long the shot runs, in seconds — the director's
                            number, not a model's menu. A video request rounds it
                            up to the closest length the model offers, and the
                            timeline holds a still for exactly this long. Clearing
                            the field inherits the project default. */}
                        {(() => {
                          const resolvedVideo = resolveShotModelSettings('video', shot);
                          const own = shot.videoDuration !== undefined && shot.videoDuration !== null && shot.videoDuration !== '';
                          const effective = own ? shot.videoDuration : (resolvedVideo.duration || videoDuration || '5');
                          const requested = snapDuration(resolvedVideo.model, effective);
                          const offered = durationOptions(resolvedVideo.model).map(o => o.value).join(', ');
                          return (
                            <label
                              title={`Shot length in seconds — ${own ? 'set on this shot; clear it to inherit' : `inherited from the ${resolvedVideo.sources.duration}`}. A video request rounds up to the closest length the model offers.`}
                              style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.68rem', color: 'var(--text-dim)' }}
                            >
                              <Clock size={11} />
                              <input
                                type="number"
                                min="1"
                                step="1"
                                className="input-field shot-length-input"
                                style={{ width: '54px', padding: '1px 4px', fontSize: '0.68rem', textAlign: 'right', opacity: own ? 1 : 0.75 }}
                                value={effective}
                                onChange={(e) => handleUpdateShotField(shot.id, 'videoDuration', e.target.value === '' ? null : e.target.value)}
                              />
                              <span>s</span>
                              {String(requested) !== String(effective) && (
                                <em
                                  style={{ fontStyle: 'normal', color: 'var(--accent)' }}
                                  title={`${modelCapabilities('video', resolvedVideo.model).label} offers ${offered} seconds — ${effective}s rounds up to ${requested}s when the video is requested.`}
                                >
                                  → {requested}s
                                </em>
                              )}
                            </label>
                          );
                        })()}
                      </div>

                      <div style={{ marginTop: '12px' }}>
                        <ReferenceStrip
                          entries={shotReferenceEntries(shot)}
                          capacity={refImageCapacity('image', resolveShotModelSettings('image', shot).model)}
                          onToggleEntry={(entry) => toggleShotReferenceEntry(shot, entry)}
                          onOpenPanel={() => { setActiveShotId(shot.id); setReferencePanelOpen(true); }}
                        />
                      </div>

                      {/* Reference audio and video, shown only where the shot's
                          video model takes them. Slots are positional and the
                          prompt names them, so each clip wears its own @audioN
                          or @videoN. */}
                      {['audio', 'video'].map(kind => (
                        <MediaRefRow
                          key={kind}
                          kind={kind}
                          clips={shot[MEDIA_REF_KINDS[kind].field] || []}
                          capacity={MEDIA_REF_KINDS[kind].capacity(resolveShotModelSettings('video', shot).model)}
                          draft={mediaRefDrafts[`${kind}:${shot.id}`] || ''}
                          onDraftChange={(value) => setMediaRefDrafts(prev => ({ ...prev, [`${kind}:${shot.id}`]: value }))}
                          onAdd={() => handleAddMediaRef(kind, shot.id)}
                          onUpload={(e) => handleMediaRefUpload(kind, shot.id, e)}
                          onRemove={(path) => handleRemoveMediaRef(kind, shot.id, path)}
                          uploading={Boolean(loadingStates[`${kind}ref_${shot.id}`])}
                        />
                      ))}

                      {/* Active Previews and Generate Actions Grid */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginTop: '12px', marginBottom: '12px' }}>

                        {/* Image Column */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                          <div
                            className="preview-slot has-content"
                            style={{ minHeight: '130px', flex: 1 }}
                            onDoubleClick={() => shot.selectedImage && handleImageDoubleClick(shot.selectedImage, shot.name)}
                          >
                            <div className="slot-label">Active Image Select</div>
                            {shot.selectedImage ? (
                              <>
                                <AssetImage path={shot.selectedImage} alt="active visual" />
                                <button
                                  className="btn btn-danger"
                                  style={{ position: 'absolute', bottom: '6px', right: '6px', padding: '4px' }}
                                  onClick={() => handleUpdateShotField(shot.id, 'selectedImage', null)}
                                >
                                  <X size={12} />
                                </button>
                              </>
                            ) : (
                              <span style={{ color: 'var(--text-dim)', fontSize: '0.8rem', textAlign: 'center' }}>
                                Double click an iteration output to set it, or choose from the project below
                              </span>
                            )}
                          </div>
                          {/* Always offered, filled or not — swapping a still that
                              is already set was previously impossible. */}
                          <button
                            className="btn btn-secondary"
                            style={{ width: '100%', fontSize: '0.78rem' }}
                            onClick={() => openMediaPicker(shot.id, 'image')}
                          >
                            <Layers size={13} /> {shot.selectedImage ? 'Replace from project…' : 'Choose from project…'}
                          </button>
                          <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => openGenerationModal('image', shot.id)}>
                            <ImageIcon size={14} /> Generate Image Variation
                          </button>
                        </div>

                        {/* Video Column */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                          <div
                            className="preview-slot has-content"
                            style={{ minHeight: '130px', flex: 1 }}
                          >
                            <div className="slot-label">Active Video Select</div>
                            {shot.selectedVideo ? (
                              <>
                                <AssetVideo path={shot.selectedVideo} controls />
                                <button
                                  className="btn btn-primary"
                                  style={{ position: 'absolute', bottom: '6px', left: '6px', padding: '4px 8px', fontSize: '0.7rem' }}
                                  disabled={loadingStates.capture}
                                  title="Save the frame at the playhead as an image — you'll choose what happens with it next"
                                  onClick={(e) => handleCaptureVideoFrame(
                                    e.currentTarget.closest('.preview-slot')?.querySelector('video'),
                                    shot.id,
                                    shot.name || 'Frame'
                                  )}
                                >
                                  <ImageIcon size={11} /> Capture Frame
                                </button>
                                <button
                                  className="btn btn-danger"
                                  style={{ position: 'absolute', bottom: '6px', right: '6px', padding: '4px' }}
                                  onClick={() => handleUpdateShotField(shot.id, 'selectedVideo', null)}
                                >
                                  <X size={12} />
                                </button>
                              </>
                            ) : (
                              <span style={{ color: 'var(--text-dim)', fontSize: '0.8rem', textAlign: 'center' }}>
                                Select a video iteration to make active, or choose from the project below
                              </span>
                            )}
                          </div>
                          <button
                            className="btn btn-secondary"
                            style={{ width: '100%', fontSize: '0.78rem' }}
                            onClick={() => openMediaPicker(shot.id, 'video')}
                          >
                            <Layers size={13} /> {shot.selectedVideo ? 'Replace from project…' : 'Choose from project…'}
                          </button>
                          <button className="btn btn-accent" style={{ width: '100%' }} onClick={() => openGenerationModal('video', shot.id)}>
                            <Film size={14} /> Generate Video Variation
                          </button>
                        </div>

                      </div>

                      {/* NESTED ITERATIONS GALLERIES */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px', marginTop: '10px' }}>

                        <div className="variation-section">
                          <h4 style={{ fontSize: '0.95rem', display: 'flex', justifySelf: 'start', gap: '6px', marginBottom: '8px' }}>
                            <ImageIcon size={16} /> Image Prompts & Iterations
                          </h4>
                          {shot.imagePrompts && shot.imagePrompts.length > 0 ? (() => {
                            const activeImagePromptGroupId = activeShotImagePromptGroup[shot.id] || shot.imagePrompts[0]?.id;
                            const activeImagePromptGroup = shot.imagePrompts.find(p => p.id === activeImagePromptGroupId) || shot.imagePrompts[0];

                            return (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                  <select
                                    className="select-field"
                                    value={activeImagePromptGroupId}
                                    onChange={(e) => setActiveShotImagePromptGroup(prev => ({ ...prev, [shot.id]: e.target.value }))}
                                    style={{ flex: 1, fontSize: '0.8rem', padding: '6px' }}
                                  >
                                    {shot.imagePrompts.map((pg, i) => (
                                      <option key={pg.id} value={pg.id}>
                                        {`#${i + 1} (${(pg.outputs || []).length}) `}
                                        {pg.prompt.length > 40 ? pg.prompt.substring(0, 40) + '...' : pg.prompt}
                                      </option>
                                    ))}
                                  </select>
                                  {activeImagePromptGroup && (
                                    <button
                                      className="btn btn-secondary"
                                      style={{ padding: '6px 10px', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                                      onClick={() => setViewingPromptText({
                                        prompt: activeImagePromptGroup.prompt,
                                        type: 'Image',
                                        model: activeImagePromptGroup.model || 'Default',
                                        resolution: activeImagePromptGroup.resolution || 'Default'
                                      })}
                                    >
                                      View Prompt
                                    </button>
                                  )}
                                  <button
                                    className="btn btn-secondary"
                                    style={{ padding: '6px 10px', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                                    onClick={() => openGenerationModal('image', shot.id, activeImagePromptGroupId)}
                                  >
                                    + Add Iteration
                                  </button>
                                </div>

                                <div style={{ overflowY: 'auto', maxHeight: '250px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                  {activeImagePromptGroup && (
                                    <div className="iteration-grid">
                                      {activeImagePromptGroup.outputs.map(out => (
                                        <div
                                          key={out.id}
                                          className={`iteration-card ${shot.selectedImage === out.path ? 'active-select' : ''}`}
                                          onDoubleClick={() => handleImageDoubleClick(out.path, out.name)}
                                        >
                                          <AssetImage path={out.path} alt={out.name} />
                                          <div className="iteration-badge">{out.name}</div>
                                          <div className="iteration-hover-actions">
                                            <button
                                              className="btn btn-primary"
                                              style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                                              onClick={() => handleUpdateShotField(shot.id, 'selectedImage', out.path)}
                                            >
                                              Select
                                            </button>
                                            <button
                                              className="btn btn-secondary"
                                              style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                                              onClick={() => handleAddPathToBoard(out.path, `${shot.name} ${out.name}`)}
                                              title="Add to ref board"
                                            >
                                              + Board
                                            </button>
                                            <button
                                              className="btn btn-danger"
                                              style={{ padding: '4px' }}
                                              onClick={() => handleDeleteNestedOutput(shot.id, 'image', activeImagePromptGroup.id, out.id)}
                                            >
                                              <Trash2 size={10} />
                                            </button>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })() : (
                            <span style={{ color: 'var(--text-dim)', fontSize: '0.8rem', textAlign: 'center', padding: '16px' }}>No image iterations generated yet.</span>
                          )}
                        </div>

                        <div className="variation-section">
                          <h4 style={{ fontSize: '0.95rem', display: 'flex', justifySelf: 'start', gap: '6px', marginBottom: '8px' }}>
                            <Film size={16} /> Video Prompts & Iterations
                          </h4>
                          {shot.videoPrompts && shot.videoPrompts.length > 0 ? (() => {
                            const activeVideoPromptGroupId = activeShotVideoPromptGroup[shot.id] || shot.videoPrompts[0]?.id;
                            const activeVideoPromptGroup = shot.videoPrompts.find(p => p.id === activeVideoPromptGroupId) || shot.videoPrompts[0];

                            return (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                  <select
                                    className="select-field"
                                    value={activeVideoPromptGroupId}
                                    onChange={(e) => setActiveShotVideoPromptGroup(prev => ({ ...prev, [shot.id]: e.target.value }))}
                                    style={{ flex: 1, fontSize: '0.8rem', padding: '6px' }}
                                  >
                                    {shot.videoPrompts.map((pg, i) => (
                                      <option key={pg.id} value={pg.id}>
                                        {`#${i + 1} (${(pg.outputs || []).length}) `}
                                        {pg.prompt.length > 40 ? pg.prompt.substring(0, 40) + '...' : pg.prompt}
                                      </option>
                                    ))}
                                  </select>
                                  {activeVideoPromptGroup && (
                                    <button
                                      className="btn btn-secondary"
                                      style={{ padding: '6px 10px', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                                      onClick={() => setViewingPromptText({
                                        prompt: activeVideoPromptGroup.prompt,
                                        type: 'Video',
                                        model: activeVideoPromptGroup.model || 'Default',
                                        resolution: activeVideoPromptGroup.resolution || 'Default'
                                      })}
                                    >
                                      View Prompt
                                    </button>
                                  )}
                                  <button
                                    className="btn btn-secondary"
                                    style={{ padding: '6px 10px', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                                    onClick={() => openGenerationModal('video', shot.id, activeVideoPromptGroupId)}
                                  >
                                    + Add Iteration
                                  </button>
                                </div>

                                <div style={{ overflowY: 'auto', maxHeight: '250px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                  {activeVideoPromptGroup && (
                                    <div className="iteration-grid">
                                      {activeVideoPromptGroup.outputs.map(out => (
                                        <div
                                          key={out.id}
                                          className={`iteration-card ${shot.selectedVideo === out.path ? 'active-select' : ''}`}
                                        >
                                          <AssetVideo path={out.path} controls />
                                          <div className="iteration-badge">{out.name}</div>
                                          <div className="iteration-hover-actions">
                                            <button
                                              className="btn btn-primary"
                                              style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                                              onClick={() => handleUpdateShotField(shot.id, 'selectedVideo', out.path)}
                                            >
                                              Select
                                            </button>
                                            <button
                                              className="btn btn-secondary"
                                              style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                                              disabled={loadingStates.capture}
                                              title="Save the frame at the playhead as an image — you'll choose what happens with it next"
                                              onClick={(e) => handleCaptureVideoFrame(
                                                e.currentTarget.closest('.iteration-card')?.querySelector('video'),
                                                shot.id,
                                                out.name
                                              )}
                                            >
                                              <ImageIcon size={10} /> Frame
                                            </button>
                                            <button
                                              className="btn btn-danger"
                                              style={{ padding: '4px' }}
                                              onClick={() => handleDeleteNestedOutput(shot.id, 'video', activeVideoPromptGroup.id, out.id)}
                                            >
                                              <Trash2 size={10} />
                                            </button>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })() : (
                            <span style={{ color: 'var(--text-dim)', fontSize: '0.8rem', textAlign: 'center', padding: '16px' }}>No video iterations generated yet.</span>
                          )}
                        </div>

                      </div>

                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </main>
    </>
  );
}
