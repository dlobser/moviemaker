import { AlertTriangle, Check, Clock, RefreshCw, X } from 'lucide-react';
import { JOB_TYPE_LABELS } from './labels.js';

/**
 * The Batch Manager: the job log, newest first, with what each job is and how it ended.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function JobsOverlay({ studio }) {
  const {
    activeOverlay, batchJobs, handleClearBatchLog, setActiveOverlay
  } = studio;

  return (
    <>
      {/* --- G. FLOATING OVERLAY: BATCH MANAGER QUEUE --- */}
      {activeOverlay === 'batch' && (
        <div className="modal-overlay" onClick={() => setActiveOverlay(null)}>
          <div className="modal-window" style={{ maxWidth: '700px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><Clock size={20} /> Background Batch Job Manager</h2>
              <div style={{ display: 'flex', gap: '12px' }}>
                <button className="btn btn-secondary" onClick={handleClearBatchLog}>Clear Finished History</button>
                <button className="btn btn-secondary" style={{ padding: '6px', borderRadius: '50%' }} onClick={() => setActiveOverlay(null)}>
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="modal-body">
              <div className="batch-list-container">
                {batchJobs.map(job => (
                  <div key={job.id} className="batch-job-card">
                    <div className="batch-job-info">
                      <div className="batch-job-header">
                        <span style={{ fontWeight: 'bold' }}>{job.shotName}</span>
                        <span className={`batch-job-badge ${job.status}`}>
                          {job.status === 'running' ? 'In Progress' : job.status}
                        </span>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                          {JOB_TYPE_LABELS[job.type] || 'Video Prompt'}
                        </span>
                        {typeof job.progress === 'number' && job.status === 'running' && (
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                            {Math.round(job.progress * 100)}%
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', display: 'block', maxWidth: '450px', whiteSpace: 'nowrap', overflow: 'hidden', textSlice: 'ellipsis' }}>
                        "{job.prompt}"
                      </span>
                      {job.error && (
                        <span style={{ fontSize: '0.75rem', color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <AlertTriangle size={12} /> {job.error}
                        </span>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center' }}>
                      {job.status === 'running' && <RefreshCw className="spinner" size={16} style={{ color: 'var(--primary)' }} />}
                      {job.status === 'completed' && <Check size={20} style={{ color: 'var(--success)' }} />}
                      {job.status === 'failed' && <X size={20} style={{ color: 'var(--accent)' }} />}
                      {job.status === 'uncertain' && <AlertTriangle size={18} style={{ color: 'var(--warning, #d9a441)' }} />}
                    </div>
                  </div>
                ))}
                {batchJobs.length === 0 && (
                  <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-dim)' }}>
                    No background batch jobs submitted yet.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
