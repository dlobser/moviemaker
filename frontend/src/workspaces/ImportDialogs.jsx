import {
  AlertTriangle, Check, ClipboardPaste, Copy, FileJson, FileText, Plus, RefreshCw, Sparkles, Users,
  X
} from 'lucide-react';
import { LLM_PROVIDERS } from '../catalog.js';
import { normalizeTag } from '../promptTags.js';
import { buildLlmImportPrompt, extractJsonDocument, normalizeImportedShotList } from '../shotListImport.js';
import { promptText } from '../prompts.js';

/**
 * Ways a shot list arrives: written from an idea, pasted as JSON, and the report of
 * what an import did.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function ImportDialogs({ studio }) {
  const {
    activeLlm, assetLibrary, handleApplyGeneratedScript, handleCreateMissingAssets,
    handleGenerateScript, handleImportPastedShotList, importReport, llmModel, llmModelsList,
    pasteImport, promptSettings, scenes, scriptGenBusy, scriptGenIdea, scriptGenOpen,
    scriptGenPreview, setActiveLlm, setActiveOverlay, setImportReport, setLlmModel, setPasteImport,
    setScriptGenIdea, setScriptGenOpen, showToast
  } = studio;

  return (
    <>
      {/* --- A4b2. IDEA → SCRIPT --- */}
      {scriptGenOpen && (() => {
        const previewCounts = scriptGenPreview && {
          scenes: scriptGenPreview.scenes.length,
          shots: scriptGenPreview.scenes.reduce((sum, s) => sum + s.shots.length, 0),
          assets: scriptGenPreview.assets.length
        };
        const existingTagSet = new Set(assetLibrary.map(a => normalizeTag(a.tag)));
        const newTags = scriptGenPreview
          ? scriptGenPreview.assets.filter(a => !existingTagSet.has(normalizeTag(a.tag))).map(a => a.tag)
          : [];
        return (
          <div className="modal-overlay" onClick={() => setScriptGenOpen(false)}>
            <div className="modal-window" style={{ maxWidth: '720px' }} onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <FileText size={20} /> Idea → Script
                </h2>
                <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setScriptGenOpen(false)}>
                  <X size={16} />
                </button>
              </div>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">
                    Idea, logline, treatment or full script
                    <span style={{ marginLeft: '8px', fontWeight: 'normal', color: 'var(--text-dim)', fontSize: '0.75rem' }}>
                      the LLM writes the scenes, shots and assets; nothing is applied until you review it
                    </span>
                  </label>
                  <textarea
                    className="input-field"
                    style={{ minHeight: '140px' }}
                    value={scriptGenIdea}
                    onChange={(e) => setScriptGenIdea(e.target.value)}
                    placeholder="Two paragraphs are plenty. e.g. A retired mechanic discovers his junkyard robot has been rebuilding itself at night…"
                  />
                </div>

                <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label">LLM</label>
                    <select className="select-field" value={activeLlm} onChange={(e) => setActiveLlm(e.target.value)}>
                      {LLM_PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </div>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label">Model</label>
                    <select className="select-field" value={llmModel} onChange={(e) => setLlmModel(e.target.value)}>
                      {llmModelsList.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </div>
                  <button
                    className="btn btn-primary"
                    disabled={scriptGenBusy || !scriptGenIdea.trim()}
                    onClick={handleGenerateScript}
                  >
                    {scriptGenBusy ? <><RefreshCw className="spinner" size={14} /> Writing…</> : <><Sparkles size={14} /> Generate script</>}
                  </button>
                  <button
                    className="btn btn-secondary"
                    title="Fallback: copy the full import prompt to use in any chat model, then paste the reply via Import > Paste"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(buildLlmImportPrompt({
                          assetLibrary, sourceMaterial: scriptGenIdea, intro: promptText(promptSettings, 'importIntro')
                        }));
                        showToast('Import prompt copied — paste it into any chat model.', 'success');
                      } catch { showToast('Clipboard blocked by the browser.', 'error'); }
                    }}
                  >
                    <Copy size={14} /> Copy prompt instead
                  </button>
                </div>

                {scriptGenPreview && (
                  <div className="glass-panel" style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <strong style={{ fontSize: '0.9rem' }}>
                      Parsed: {previewCounts.scenes} scene{previewCounts.scenes === 1 ? '' : 's'} · {previewCounts.shots} shot{previewCounts.shots === 1 ? '' : 's'} · {previewCounts.assets} asset{previewCounts.assets === 1 ? '' : 's'}
                    </strong>
                    <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>
                      {newTags.length > 0
                        ? <>New tags: &lt;{newTags.join('>, <')}&gt;{scriptGenPreview.assets.length > newTags.length ? ` — ${scriptGenPreview.assets.length - newTags.length} reuse existing assets` : ''}</>
                        : 'All tags reuse existing assets.'}
                    </span>
                    {scriptGenPreview.warnings.length > 0 && (
                      <span style={{ fontSize: '0.78rem', color: 'var(--warning, #f59e0b)' }}>
                        ⚠ {scriptGenPreview.warnings.join(' · ')}
                      </span>
                    )}
                    <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                      <button className="btn btn-primary" onClick={() => handleApplyGeneratedScript('replace')}>
                        Replace project with this script
                      </button>
                      <button className="btn btn-secondary" onClick={() => handleApplyGeneratedScript('append')}>
                        Append to project
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* --- A4c. PASTE SHOT LIST --- */}
      {pasteImport && (() => {
        // Validate as you paste rather than on submit: the whole point of the
        // box is that you can see the document was understood before it
        // replaces the project.
        let preview = null;
        let problem = null;
        if (pasteImport.text.trim()) {
          try {
            const normalized = normalizeImportedShotList(extractJsonDocument(pasteImport.text));
            preview = {
              scenes: normalized.scenes.length,
              shots: normalized.scenes.reduce((sum, s) => sum + s.shots.length, 0),
              assets: normalized.assets.length,
              snippets: normalized.promptSnippets.length,
              warnings: normalized.warnings
            };
          } catch (err) {
            problem = err.message;
          }
        }

        return (
          <div className="modal-overlay" onClick={() => setPasteImport(null)}>
            <div className="modal-window" style={{ maxWidth: '720px' }} onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ClipboardPaste size={20} /> Paste Shot List
                </h2>
                <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setPasteImport(null)}>
                  <X size={16} />
                </button>
              </div>

              <div className="modal-body">
                <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: 0, lineHeight: 1.6 }}>
                  Paste the JSON an LLM gave you. A <code>```json</code> fence or a sentence either side of it is
                  fine — the document is found and read out of whatever you paste.
                </p>

                <div className="form-group">
                  <textarea
                    autoFocus
                    className="input-field"
                    style={{ fontFamily: 'monospace', fontSize: '0.72rem', minHeight: '280px', width: '100%' }}
                    placeholder={'{\n  "schemaVersion": 1,\n  "project": { … },\n  "assets": [ … ],\n  "scenes": [ … ]\n}'}
                    value={pasteImport.text}
                    onChange={(e) => setPasteImport({ ...pasteImport, text: e.target.value })}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">On import</label>
                  <select
                    className="select-field"
                    value={pasteImport.mode}
                    onChange={(e) => setPasteImport({ ...pasteImport, mode: e.target.value })}
                  >
                    <option value="replace">Replace every scene in the project</option>
                    <option value="append">Add after the existing scenes</option>
                  </select>
                </div>

                {problem && (
                  <div className="glass-panel" style={{ padding: '12px', background: 'rgba(244,63,94,0.07)', display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                    <AlertTriangle size={14} style={{ marginTop: '2px', flexShrink: 0, color: 'var(--accent)' }} />
                    <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{problem}</span>
                  </div>
                )}

                {preview && (
                  <div className="glass-panel" style={{ padding: '14px', background: 'rgba(139,92,246,0.06)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div style={{ fontSize: '0.9rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Check size={14} color="var(--success)" />
                      {preview.scenes} scene{preview.scenes === 1 ? '' : 's'}, {preview.shots} shot{preview.shots === 1 ? '' : 's'},
                      {' '}{preview.assets} asset{preview.assets === 1 ? '' : 's'}
                      {preview.snippets > 0 ? `, ${preview.snippets} snippet${preview.snippets === 1 ? '' : 's'}` : ''}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>
                      {pasteImport.mode === 'replace'
                        ? `Replaces the ${scenes.length} scene${scenes.length === 1 ? '' : 's'} currently in this project.`
                        : `Added after the ${scenes.length} scene${scenes.length === 1 ? '' : 's'} already here.`}
                    </div>
                    {preview.warnings.map((warning, i) => (
                      <div key={i} style={{ fontSize: '0.78rem', color: 'var(--accent)' }}>• {warning}</div>
                    ))}
                  </div>
                )}
              </div>

              <div className="modal-footer">
                <button className="btn btn-secondary" onClick={() => setPasteImport(null)}>Cancel</button>
                <button className="btn btn-primary" onClick={handleImportPastedShotList} disabled={!preview}>
                  <ClipboardPaste size={14} /> Import
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* --- A5. IMPORT REPORT --- */}
      {importReport && (
        <div className="modal-overlay" onClick={() => setImportReport(null)}>
          <div className="modal-window" style={{ maxWidth: '560px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><FileJson size={20} /> Shot List Imported</h2>
              <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setImportReport(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', marginBottom: '10px' }}>
                <div><strong style={{ fontSize: '1.4rem', color: 'var(--primary-hover)' }}>{importReport.sceneCount}</strong><div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>scenes</div></div>
                <div><strong style={{ fontSize: '1.4rem', color: 'var(--primary-hover)' }}>{importReport.shotCount}</strong><div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>shots</div></div>
                <div><strong style={{ fontSize: '1.4rem', color: 'var(--primary-hover)' }}>{importReport.assetCount}</strong><div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>assets</div></div>
                <div><strong style={{ fontSize: '1.4rem', color: 'var(--primary-hover)' }}>{importReport.mode}</strong><div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>mode</div></div>
              </div>

              {importReport.warnings.length > 0 ? (
                <div className="glass-panel" style={{ padding: '14px', background: 'rgba(244,63,94,0.07)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <strong style={{ fontSize: '0.9rem', color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <AlertTriangle size={14} /> {importReport.warnings.length} warning{importReport.warnings.length === 1 ? '' : 's'}
                  </strong>
                  {importReport.warnings.map((warning, i) => (
                    <span key={i} style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>• {warning}</span>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: '0.88rem', color: 'var(--success)' }}>No warnings — everything resolved cleanly.</div>
              )}

              {importReport.undefinedTags?.length > 0 && (
                <div className="glass-panel" style={{ padding: '14px', background: 'rgba(139,92,246,0.06)', display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '12px' }}>
                  <span style={{ fontSize: '0.85rem' }}>
                    {importReport.undefinedTags.length} tag{importReport.undefinedTags.length === 1 ? ' is' : 's are'} used in prompts but not defined:
                    {' '}<strong style={{ color: 'var(--primary-hover)' }}>&lt;{importReport.undefinedTags.join('&gt; &lt;')}&gt;</strong>
                  </span>
                  <button
                    className="btn btn-primary"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => handleCreateMissingAssets(importReport.undefinedTags)}
                  >
                    <Plus size={14} /> Create {importReport.undefinedTags.length} missing asset{importReport.undefinedTags.length === 1 ? '' : 's'}
                  </button>
                </div>
              )}

              {importReport.assetCount > 0 && (
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '12px', lineHeight: 1.6 }}>
                  Your {importReport.assetCount} asset{importReport.assetCount === 1 ? '' : 's'} came in with descriptions but no
                  images. Open <strong>Assets</strong> and hit <strong>Batch Generate</strong> to make a reference image for each —
                  after that, every <code>&lt;Tag&gt;</code> in a shot prompt carries that image into generation.
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn btn-primary" onClick={() => { setImportReport(null); setActiveOverlay('assets'); }}>
                <Users size={14} /> Open Assets ({importReport.assetCount})
              </button>
              <button className="btn btn-secondary" onClick={() => setImportReport(null)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
