import { useEffect, useState } from 'react';
import {
  ArrowDown, ArrowUp, Film, GripVertical, Image as ImageIcon, Music, Plus, Sparkles, Trash2, Upload, X
} from 'lucide-react';
import { IMAGE_MODELS, VIDEO_MODELS, modelCapabilities, refImageCapacity, sizeOptions } from '../catalog.js';
import { isStatic } from '../client.js';
import { AssetImage, AssetVideo } from '../AssetMedia.jsx';
import HoverPreview from '../HoverPreview.jsx';
import { resolveSceneReferences } from '../references.js';
import { ReferenceStrip } from '../ReferencePanel.jsx';
import { resolveModelSettings } from '../modelSettings.js';
import { CutStage, ShotStage } from './ShotStage.jsx';
import { MediaRefRow, ModelOptions } from './parts.jsx';
import { readTakeCount, writeTakeCount } from './takes.js';
import { MEDIA_REF_KINDS } from './labels.js';

const LAYOUT_KEY = 'mm.shots.layout';
const readLayout = () => {
  try { return { view: 'both', rail: 272, inspector: 340, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}') }; } catch { return { view: 'both', rail: 272, inspector: 340 }; }
};

/**
 * The Shots workspace. Three panes: the film's scenes and shots on the left, the
 * open shot's image and video in the middle with everything needed to make them,
 * and what the shot is about on the right. The two dividers drag.
 *
 * Rendered by App with `studio`: the state and handlers this part reads.
 */
export default function ShotsWorkspace({ studio }) {
  const {
    activeOverlay, activeScene, activeShotId, concatenatedVideo, generationModal, handleAddShot, handleGenerateAgain,
    handleImportShotList, scenes, setActiveSceneId, setActiveShotId, shotListInputRef, shots
  } = studio;
  const shot = shots.find(entry => entry.id === activeShotId) || activeScene?.shots?.[0] || null;
  const [layout, setLayout] = useState(readLayout);
  const [tab, setTab] = useState('shot');
  // How many takes one click makes, for both panes and the shot list.
  const [count, setCountState] = useState(readTakeCount);
  const setCount = (n) => { setCountState(n); writeTakeCount(n); };
  // Shots picked in the list with Ctrl or Shift, to generate for together.
  const [picked, setPicked] = useState([]);

  // How this window likes its panes. A convenience, so a browser that refuses
  // storage simply starts from the defaults.
  useEffect(() => {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch { /* not kept */ }
  }, [layout]);

  const resize = (pane, sign) => (event) => {
    event.preventDefault();
    const from = event.clientX;
    const width = layout[pane];
    const [least, most] = pane === 'rail' ? [210, 440] : [280, 560];
    const move = (e) => setLayout(prev => ({ ...prev, [pane]: Math.min(most, Math.max(least, width + sign * (e.clientX - from))) }));
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };

  const openShot = (scene, entry) => {
    setActiveSceneId(scene.id);
    setActiveShotId(entry.id);
  };

  /** "Again" on the recipe that made what the shot uses now. */
  const againForCurrent = (type) => {
    if (!shot) return;
    const selected = type === 'image' ? shot.selectedImage : shot.selectedVideo;
    const group = ((type === 'image' ? shot.imagePrompts : shot.videoPrompts) || [])
      .find(entry => (entry.outputs || []).some(output => output.path === selected));
    if (group) handleGenerateAgain(shot.id, type, group.id, count);
  };

  // Up and Down walk the film; I and V jump to the image or video prompt;
  // G makes more of the image in use, Shift+G more of the video.
  useEffect(() => {
    if ((generationModal && !generationModal.inline) || activeOverlay) return undefined;
    const onKey = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target.closest?.('input, textarea, select, video, [contenteditable], [role="menu"], .modal-overlay')) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const next = shots[shots.findIndex(entry => entry.id === shot?.id) + (event.key === 'ArrowDown' ? 1 : -1)];
        if (!next) return;
        event.preventDefault();
        openShot(scenes.find(scene => (scene.shots || []).some(entry => entry.id === next.id)), next);
      } else if (shot && (event.key === 'i' || event.key === 'v')) {
        const box = document.querySelector(`[data-composer="${event.key === 'i' ? 'image' : 'video'}"] textarea`);
        if (box) { event.preventDefault(); box.focus(); }
      } else if (shot && (event.key === 'g' || event.key === 'G')) {
        event.preventDefault();
        againForCurrent(event.shiftKey ? 'video' : 'image');
      } else if (event.key === 'Escape' && picked.length > 0) {
        setPicked([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const views = [
    { id: 'both', label: 'Image and video' },
    { id: 'image', label: 'Image' },
    { id: 'video', label: 'Video' },
    ...(activeScene?.sceneConcatenatedVideo ? [{ id: 'scene', label: 'Scene cut' }] : []),
    ...(concatenatedVideo ? [{ id: 'film', label: 'Whole film' }] : [])
  ];
  const view = views.some(entry => entry.id === layout.view) ? layout.view : 'both';
  const cut = view === 'film' || view === 'scene';

  return (
    <main className="shots" style={{ '--rail': `${layout.rail}px`, '--inspector': `${layout.inspector}px` }}>
      {/* Opened by the Project menu, so it has to stay mounted. */}
      <input type="file" accept=".json" ref={shotListInputRef} onChange={(e) => handleImportShotList(e, shotListInputRef.current?.dataset.mode || 'replace')} hidden />

      <ShotRail studio={studio} current={shot} onOpen={openShot} picked={picked} setPicked={setPicked} count={count} />
      <div className="divider" onPointerDown={resize('rail', 1)} aria-hidden="true" />

      <section className="stage" aria-label="Shot">
        <header className="stage-head">
          <h2>{view === 'film' ? 'Whole film' : view === 'scene' ? activeScene?.name : shot?.name || 'No shot selected'}</h2>
          <div className="segmented" role="tablist" aria-label="View">
            {views.map(entry => (
              <button key={entry.id} type="button" role="tab" aria-selected={view === entry.id} onClick={() => setLayout(prev => ({ ...prev, view: entry.id }))}>{entry.label}</button>
            ))}
          </div>
        </header>
        {cut && <CutStage studio={studio} whole={view === 'film'} />}
        {!cut && !shot && (
          <div className="stage-empty">
            <p>This scene has no shots yet.</p>
            <button type="button" className="btn btn-primary" onClick={handleAddShot}><Plus size={17} /> Add shot</button>
          </div>
        )}
        {!cut && shot && (
          <div className={`stage-panes ${view === 'both' ? 'two' : ''}`}>
            {view !== 'video' && <ShotStage key={`${shot.id}-image`} studio={studio} shot={shot} type="image" count={count} onCount={setCount} />}
            {view !== 'image' && <ShotStage key={`${shot.id}-video`} studio={studio} shot={shot} type="video" count={count} onCount={setCount} />}
          </div>
        )}
      </section>

      <div className="divider inspector-divider" onPointerDown={resize('inspector', -1)} aria-hidden="true" />
      <aside className="inspector" aria-label="Details">
        <div className="inspector-tabs" role="tablist">
          {[['shot', 'Shot'], ['references', 'References'], ['scene', 'Scene']].map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        <div className="inspector-body">
          {tab === 'scene' && activeScene && <SceneDetails studio={studio} scene={activeScene} />}
          {tab === 'shot' && shot && <ShotDetails studio={studio} shot={shot} />}
          {tab === 'references' && shot && <ShotReferences studio={studio} shot={shot} />}
        </div>
      </aside>
    </main>
  );
}

// --- left: the film ------------------------------------------------------------

function ShotRail({ studio, current, onOpen, picked, setPicked, count }) {
  const {
    activeScene, batchRunner, dirtyMap, handleAddScene, handleAddShot, handleGenerateForShots, resolveShotModelSettings,
    saveProjectState, scenes, setActiveSceneId, setActiveShotId, setShowOnlyStale, showOnlyStale, updateScenes, videoDuration
  } = studio;
  const order = scenes.flatMap(scene => (scene.shots || []).map(entry => entry.id));

  // A plain click opens a shot and lets go of any picked ones. Ctrl adds or
  // removes one, Shift takes the run from the open shot to this one; the open
  // shot counts as the first one picked.
  const clickShot = (event, scene, entry) => {
    if (event.shiftKey && current) {
      const [a, b] = [order.indexOf(current.id), order.indexOf(entry.id)].sort((x, y) => x - y);
      setPicked(order.slice(a, b + 1));
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      setPicked(prev => {
        const base = prev.length === 0 && current ? [current.id] : prev;
        return base.includes(entry.id) ? base.filter(id => id !== entry.id) : [...base, entry.id];
      });
      return;
    }
    setPicked([]);
    onOpen(scene, entry);
  };
  const live = picked.filter(id => order.includes(id));
  const [drag, setDrag] = useState(null); // { sceneId, shotId }
  const reasons = (id) => {
    const entry = dirtyMap.get(id);
    return [
      ...(entry?.image.dirty ? entry.image.reasons.map(reason => `Image: ${reason}`) : []),
      ...(entry?.video.dirty ? entry.video.reasons.map(reason => `Video: ${reason}`) : [])
    ];
  };
  const staleCount = scenes.flatMap(scene => scene.shots || []).filter(entry => reasons(entry.id).length > 0).length;
  const onlyStale = showOnlyStale && staleCount > 0;

  const moveOver = (scene, overId) => {
    if (!drag || drag.sceneId !== scene.id || drag.shotId === overId) return;
    updateScenes(list => list.map(entry => {
      if (entry.id !== scene.id) return entry;
      const next = [...(entry.shots || [])];
      const from = next.findIndex(item => item.id === drag.shotId);
      const to = next.findIndex(item => item.id === overId);
      if (from < 0 || to < 0) return entry;
      next.splice(to, 0, ...next.splice(from, 1));
      return { ...entry, shots: next };
    }));
  };

  return (
    <nav className="rail" aria-label="Scenes and shots">
      <div className="rail-list">
        {staleCount > 0 && (
          <label className="rail-filter">
            <input type="checkbox" checked={showOnlyStale} onChange={(e) => setShowOnlyStale(e.target.checked)} />
            Only the {staleCount} out of date
          </label>
        )}
        {scenes.map((scene, sceneIndex) => (
          <section key={scene.id} className="rail-scene">
            <button
              type="button"
              className={`rail-scene-name ${scene.id === activeScene?.id ? 'current' : ''}`}
              onClick={() => { setActiveSceneId(scene.id); setActiveShotId(scene.shots?.[0]?.id || null); }}
            >
              <span>{sceneIndex + 1}. {scene.name || 'Untitled scene'}</span>
              <span className="rail-count">{(scene.shots || []).length}</span>
            </button>
            {(scene.shots || []).map((entry, index) => {
              const why = reasons(entry.id);
              if (onlyStale && why.length === 0) return null;
              return (
                <div
                  key={entry.id}
                  className={`rail-shot ${entry.id === current?.id ? 'current' : ''} ${live.includes(entry.id) ? 'picked' : ''} ${drag?.shotId === entry.id ? 'dragging' : ''}`}
                  draggable
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDrag({ sceneId: scene.id, shotId: entry.id }); }}
                  onDragOver={(e) => { if (drag?.sceneId === scene.id) e.preventDefault(); }}
                  onDragEnter={() => moveOver(scene, entry.id)}
                  onDragEnd={() => { setDrag(null); saveProjectState(); }}
                >
                  <button type="button" aria-current={entry.id === current?.id} aria-pressed={live.length > 0 ? live.includes(entry.id) : undefined} title={entry.description || 'Ctrl-click or Shift-click to pick several'} onClick={(e) => clickShot(e, scene, entry)}>
                    <HoverPreview
                      className="rail-thumb"
                      path={entry.selectedVideo || entry.selectedImage}
                      kind={entry.selectedVideo ? 'video' : 'image'}
                      label={entry.name}
                    >
                      {entry.selectedImage
                        ? <AssetImage path={entry.selectedImage} alt="" />
                        : entry.selectedVideo ? <AssetVideo path={entry.selectedVideo} muted preload="metadata" /> : <ImageIcon size={17} />}
                    </HoverPreview>
                    <span className="rail-shot-text">
                      <span className="rail-shot-name">{index + 1}. {entry.name || 'Untitled shot'}</span>
                      <span className="rail-shot-meta">
                        {resolveShotModelSettings('video', entry).duration || videoDuration || 5}s
                        {entry.selectedVideo && <Film size={14} aria-label="Has video" />}
                        {entry.lipSyncAudio && <Music size={14} aria-label="Has dialogue audio" />}
                        {why.length > 0 && <em title={why.join('\n')}>Out of date</em>}
                      </span>
                    </span>
                    <GripVertical className="rail-grip" size={16} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </section>
        ))}
      </div>
      {live.length > 0 ? (
        <div className="rail-picked" role="region" aria-label="Picked shots">
          <div className="rail-picked-head">
            <strong>{live.length} shot{live.length === 1 ? '' : 's'} picked</strong>
            <button type="button" className="btn btn-quiet" aria-label="Let go of the picked shots" title="Esc" onClick={() => setPicked([])}><X size={16} /></button>
          </div>
          <span className="field-note">
            {count} take{count === 1 ? '' : 's'} each, from each shot's own prompt and settings.{batchRunner ? ' Waits for the batch already running.' : ''}
          </span>
          <div className="rail-picked-actions">
            <button type="button" className="btn btn-primary" disabled={Boolean(batchRunner)} onClick={() => handleGenerateForShots(live, 'image', count)}><Sparkles size={16} /> Images</button>
            <button type="button" className="btn btn-secondary" disabled={Boolean(batchRunner)} onClick={() => handleGenerateForShots(live, 'video', count)}><Sparkles size={16} /> Videos</button>
          </div>
        </div>
      ) : (
        <div className="rail-foot">
          <button type="button" className="btn btn-secondary" onClick={handleAddShot}><Plus size={16} /> Shot</button>
          <button type="button" className="btn btn-secondary" onClick={handleAddScene}><Plus size={16} /> Scene</button>
        </div>
      )}
    </nav>
  );
}

// --- right: what it is about ----------------------------------------------------------

function ShotDetails({ studio, shot }) {
  const {
    activeSceneShots, audioInputRefs, handleAudioUpload, handleDeleteShot, handleUpdateShotField, loadingStates, moveShot, pathBaseName
  } = studio;
  const set = (field) => (e) => handleUpdateShotField(shot.id, field, e.target.value);
  const index = activeSceneShots.findIndex(entry => entry.id === shot.id);
  return (
    <>
      <label className="field"><span>Name</span><input type="text" value={shot.name || ''} onChange={set('name')} placeholder={`Shot ${index + 1}`} /></label>
      <label className="field"><span>Action</span><textarea rows={4} value={shot.description || ''} onChange={set('description')} placeholder="What happens in the shot" /></label>
      <label className="field"><span>Camera</span><textarea rows={3} value={shot.setup || ''} onChange={set('setup')} placeholder="Low angle, slow push in" /></label>
      <label className="field"><span>Dialogue</span><textarea rows={3} value={shot.dialogue || ''} onChange={set('dialogue')} /></label>
      <div className="field-actions">
        <input type="file" accept="audio/*" hidden ref={el => { audioInputRefs.current[shot.id] = el; }} onChange={(e) => handleAudioUpload(shot.id, e)} />
        <button type="button" className="btn btn-secondary" disabled={loadingStates[`audio_${shot.id}`]} onClick={() => audioInputRefs.current[shot.id]?.click()}>
          <Upload size={16} /> {shot.lipSyncAudio ? 'Replace dialogue audio' : 'Add dialogue audio'}
        </button>
        {shot.lipSyncAudio && <span className="field-note">{pathBaseName(shot.lipSyncAudio)}</span>}
      </div>
      <label className="field"><span>Notes</span><textarea rows={3} value={shot.notes || ''} onChange={set('notes')} /></label>
      <div className="tool-row inspector-end">
        <button type="button" className="btn btn-secondary" title="Move shot earlier" aria-label="Move shot earlier" disabled={index <= 0} onClick={(e) => moveShot(index, 'up', e)}><ArrowUp size={16} /></button>
        <button type="button" className="btn btn-secondary" title="Move shot later" aria-label="Move shot later" disabled={index < 0 || index === activeSceneShots.length - 1} onClick={(e) => moveShot(index, 'down', e)}><ArrowDown size={16} /></button>
        <button type="button" className="btn btn-quiet danger" onClick={(e) => handleDeleteShot(shot.id, e)}><Trash2 size={16} /> Delete shot</button>
      </div>
    </>
  );
}

function ShotReferences({ studio, shot }) {
  const {
    handleAddMediaRef, handleMediaRefUpload, handleRemoveMediaRef, loadingStates, mediaRefDrafts, resolveShotModelSettings,
    setMediaRefDrafts, setReferencePanelOpen, shotReferenceEntries, toggleShotReferenceEntry
  } = studio;
  const videoModel = resolveShotModelSettings('video', shot).model;
  const takesMedia = ['audio', 'video'].some(kind => MEDIA_REF_KINDS[kind].capacity(videoModel) > 0);
  return (
    <>
      <p className="field-note">Images sent when this shot is generated. Click one to hold it back.</p>
      <ReferenceStrip
        label="Images"
        entries={shotReferenceEntries(shot)}
        capacity={refImageCapacity('image', resolveShotModelSettings('image', shot).model)}
        onToggleEntry={(entry) => toggleShotReferenceEntry(shot, entry)}
        onOpenPanel={() => setReferencePanelOpen(true)}
      />
      {['audio', 'video'].map(kind => (
        <MediaRefRow
          key={kind}
          kind={kind}
          clips={shot[MEDIA_REF_KINDS[kind].field] || []}
          capacity={MEDIA_REF_KINDS[kind].capacity(videoModel)}
          draft={mediaRefDrafts[`${kind}:${shot.id}`] || ''}
          onDraftChange={(value) => setMediaRefDrafts(prev => ({ ...prev, [`${kind}:${shot.id}`]: value }))}
          onAdd={() => handleAddMediaRef(kind, shot.id)}
          onUpload={(e) => handleMediaRefUpload(kind, shot.id, e)}
          onRemove={(path) => handleRemoveMediaRef(kind, shot.id, path)}
          uploading={Boolean(loadingStates[`${kind}ref_${shot.id}`])}
        />
      ))}
      {!takesMedia && <p className="field-note">For reference audio or video, choose a reference-to-video model for this shot.</p>}
    </>
  );
}

function SceneDetails({ studio, scene }) {
  const {
    handleConcatenateScene, handleDeleteScene, handleRenameScene, handleUpdateSceneField, loadingStates, projectModelDefaults,
    refAssignments, referenceImages, scenes, setReferencePanelOpen, toggleSceneReferenceEntry
  } = studio;
  const defaults = (type) => resolveModelSettings({ type, project: projectModelDefaults });
  const change = (field) => (e) => handleUpdateSceneField(scene.id, field, e.target.value || null);
  const settings = (type, models, title) => {
    const base = defaults(type);
    const [model, size] = [`${type}Model`, `${type}Resolution`];
    return (
      <>
        <label className="field">
          <span>{title} model</span>
          <select value={scene[model] || ''} onChange={change(model)}>
            <option value="">{modelCapabilities(type, base.model).label} (project default)</option>
            <ModelOptions models={models} unit={type === 'image' ? 'img' : 'video'} />
          </select>
        </label>
        <label className="field">
          <span>{title} {type === 'image' ? 'shape' : 'size'}</span>
          <select value={scene[size] || ''} onChange={change(size)}>
            <option value="">{base.resolution} (project default)</option>
            {sizeOptions(type, scene[model] || base.model, scene[size]).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
      </>
    );
  };
  return (
    <>
      <label className="field"><span>Name</span><input type="text" value={scene.name || ''} onChange={(e) => handleRenameScene(scene.id, e.target.value)} /></label>
      <p className="field-note">Every shot in the scene uses these unless it has its own.</p>
      {settings('image', IMAGE_MODELS, 'Image')}
      {settings('video', VIDEO_MODELS, 'Video')}
      <ReferenceStrip
        compact
        label="Scene references"
        entries={resolveSceneReferences({ scene, references: referenceImages, assignments: refAssignments })}
        onToggleEntry={toggleSceneReferenceEntry}
        onOpenPanel={() => setReferencePanelOpen(true)}
        capacity={null}
      />
      <button type="button" className="btn btn-secondary" disabled={loadingStates.compilation || isStatic()} title={isStatic() ? 'Needs the local server' : undefined} onClick={() => handleConcatenateScene(scene.id)}>
        <Film size={16} /> Join this scene's videos
      </button>
      {scenes.length > 1 && <button type="button" className="btn btn-quiet danger inspector-end" onClick={(e) => handleDeleteScene(scene.id, e)}><Trash2 size={16} /> Delete scene</button>}
    </>
  );
}
