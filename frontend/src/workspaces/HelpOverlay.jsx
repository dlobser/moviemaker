import { ClipboardPaste, Copy, HelpCircle, Upload, X } from 'lucide-react';
import { buildLlmImportPrompt } from '../shotListImport.js';
import { promptText } from '../prompts.js';

/**
 * Help, and the guide for having an LLM write a shot list to import.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function HelpOverlay({ studio }) {
  const {
    activeOverlay, assetLibrary, handleCopyLlmPrompt, llmPromptSource, promptSettings,
    setActiveOverlay, setLlmPromptSource, setPasteImport, shotListInputRef
  } = studio;

  return (
    <>
      {/* --- I. HELP & LLM IMPORT GUIDE OVERLAY --- */}
      {activeOverlay === 'help' && (
        <div className="modal-overlay" onClick={() => setActiveOverlay(null)}>
          <div className="modal-window" style={{ maxWidth: '750px', width: '90%' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><HelpCircle size={20} /> Help & Import Guide</h2>
              <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setActiveOverlay(null)}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ maxHeight: '70vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div className="glass-panel" style={{ padding: '16px', background: 'rgba(255, 255, 255, 0.02)' }}>
                <h3 style={{ color: 'var(--primary-hover)', marginBottom: '8px', fontSize: '1rem' }}>General Guide</h3>
                <ul style={{ listStyle: 'disc', paddingLeft: '20px', fontSize: '0.88rem', lineHeight: '1.5', display: 'flex', flexDirection: 'column', gap: '8px', color: 'var(--text-muted)' }}>
                  <li><strong>Scenes & Shots:</strong> Organize your screenplay timeline by scenes. Click "Add Scene" to create tab groups, rename them directly, and append shots inside scenes.</li>
                  <li><strong>Concatenation:</strong> Use "Compile Scene Video" to merge shots within the active scene, or click "Concatenate Video" in the header to stitch all scenes and shots chronologically.</li>
                  <li><strong>Generation Dropdowns:</strong> Click "+ Add Iteration" inside a shot's image or video library section. If you modify settings (resolution, prompts, duration), a new dropdown entry will be created.</li>
                  <li><strong>Image Cropper:</strong> Double-click any image iteration output card to view the overlay. Check "Crop Image" to crop with custom aspect ratio float values, and save to output new crops.</li>
                </ul>
              </div>

              <div className="glass-panel" style={{ padding: '16px', background: 'rgba(255, 255, 255, 0.02)' }}>
                <h3 style={{ color: 'var(--accent)', marginBottom: '8px', fontSize: '1rem' }}>Asset Tags</h3>
                <ul style={{ listStyle: 'disc', paddingLeft: '20px', fontSize: '0.88rem', lineHeight: '1.6', display: 'flex', flexDirection: 'column', gap: '8px', color: 'var(--text-muted)' }}>
                  <li>Open <strong>Assets</strong> and create a character, environment, prop or style with a short tag such as <code style={{ color: 'var(--primary-hover)' }}>Ralph</code>.</li>
                  <li>Write <code style={{ color: 'var(--primary-hover)' }}>&lt;Ralph&gt;</code> anywhere in an image or video prompt.</li>
                  <li>On generation the tag is replaced by the asset's name and description, and its reference image is uploaded with the request for any model that accepts image inputs — the generation modal shows exactly what will be sent.</li>
                  <li>Models differ in how many inputs they take; extra reference images are dropped and the modal tells you when that happens.</li>
                </ul>
              </div>

              <div className="glass-panel" style={{ padding: '16px', background: 'rgba(255, 255, 255, 0.02)' }}>
                <h3 style={{ color: 'var(--accent)', marginBottom: '8px', fontSize: '1rem' }}>Shot List Import via LLM</h3>
                <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '12px', lineHeight: 1.6 }}>
                  Paste your script or treatment below, hit <strong>Copy LLM Prompt</strong>, and give the result to
                  any chat model. It returns a JSON document covering scenes, shots, prompts, assets, global
                  pre/post prompts, system prompts and model choices — bring it back with <strong>Paste Shot
                  List</strong> (straight from the chat window, fence and all) or save it and use <strong>Import
                  from File</strong>. The prompt is generated from this project's live model catalog and existing
                  asset tags.
                </p>

                <div className="form-group" style={{ marginBottom: '12px' }}>
                  <label className="form-label">Source material (optional — embedded into the prompt)</label>
                  <textarea
                    className="input-field"
                    style={{ minHeight: '120px', fontSize: '0.82rem' }}
                    value={llmPromptSource}
                    onChange={(e) => setLlmPromptSource(e.target.value)}
                    placeholder="Paste your screenplay, treatment or rough shot list here..."
                  />
                </div>

                <textarea
                  readOnly
                  className="input-field"
                  style={{ fontFamily: 'monospace', fontSize: '0.72rem', minHeight: '220px', width: '100%', background: 'rgba(0,0,0,0.3)', color: '#a8ffb2' }}
                  value={buildLlmImportPrompt({ assetLibrary, sourceMaterial: llmPromptSource, intro: promptText(promptSettings, 'importIntro') })}
                />

                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '10px' }}>
                  <button className="btn btn-primary" onClick={handleCopyLlmPrompt}>
                    <Copy size={14} /> Copy LLM Prompt
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() => { setActiveOverlay(null); setPasteImport({ text: '', mode: 'replace' }); }}
                  >
                    <ClipboardPaste size={14} /> Paste Shot List
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() => { shotListInputRef.current.dataset.mode = 'replace'; shotListInputRef.current.click(); }}
                  >
                    <Upload size={14} /> Import from File
                  </button>
                </div>
              </div>

              <div className="glass-panel" style={{ padding: '16px', background: 'rgba(255, 255, 255, 0.02)' }}>
                <h3 style={{ color: 'var(--accent)', marginBottom: '8px', fontSize: '1rem' }}>Batch Generation</h3>
                <ul style={{ listStyle: 'disc', paddingLeft: '20px', fontSize: '0.88rem', lineHeight: '1.6', display: 'flex', flexDirection: 'column', gap: '8px', color: 'var(--text-muted)' }}>
                  <li>The batch bar above the timeline runs images or videos across the active scene or every scene.</li>
                  <li>Each shot uses its own prompt draft, falling back to its last generated prompt, then to its scene action description.</li>
                  <li><strong>Skip shots that already have output</strong> is on by default, so you can sweep everything, hand-regenerate the misses, and sweep again without paying twice.</li>
                  <li>Batch videos are driven by each shot's selected image where one exists, otherwise text-to-video.</li>
                  <li>Watch progress in the Batch Manager; <strong>Stop</strong> halts new dispatches and lets in-flight jobs land.</li>
                </ul>
              </div>
            </div>

            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setActiveOverlay(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
