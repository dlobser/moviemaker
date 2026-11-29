// Small components the workspace files share. Moved here from App.jsx unchanged
// when its render tree was split up.

import { useRef } from 'react';
import { AlertTriangle, Plus, RefreshCw, Upload, X } from 'lucide-react';
import {
  getImageModel, getVideoModel, groupedModelOptions, IMAGE_MODELS, priceLabel, PROVIDER_LABELS,
  VIDEO_MODELS
} from '../catalog.js';
import { MEDIA_REF_KINDS, mediaRefLabel } from './labels.js';

/**
 * A compact model pill: the resolved model + where it came from, and (when
 * editable) a hidden <select> over the whole pill so clicking it overrides or
 * clears the level it sits on. Clearing means inherit, never "no model".
 */
export function ModelPill({ type, resolved, value, onChange, title }) {
  const models = type === 'image' ? IMAGE_MODELS : VIDEO_MODELS;
  const label = (type === 'image' ? getImageModel(resolved.model) : getVideoModel(resolved.model))?.label || resolved.model || '—';
  return (
    <span
      className="model-pill"
      title={title || `${type === 'image' ? 'Image' : 'Video'} model: ${resolved.model || 'none'} (from ${resolved.source})`}
      style={{
        position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '4px',
        padding: '1px 8px', borderRadius: '999px', fontSize: '0.68rem', cursor: onChange ? 'pointer' : 'default',
        background: resolved.source === 'project' ? 'rgba(100,116,139,0.15)' : 'rgba(139,92,246,0.18)',
        border: '1px solid rgba(139,92,246,0.25)', color: 'var(--text-dim)', maxWidth: '220px', whiteSpace: 'nowrap'
      }}
    >
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {type === 'image' ? '🖼' : '🎬'} {label}
      </span>
      <em style={{ fontStyle: 'normal', opacity: 0.7 }}>· {resolved.source}</em>
      {onChange && (
        <select
          value={value || ''}
          onChange={(e) => onChange(e.target.value || null)}
          style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', cursor: 'pointer' }}
          title=""
        >
          <option value="">Inherit ({resolved.source === 'shot' || resolved.source === 'scene' ? 'clear override' : label})</option>
          <ModelOptions models={models} unit={type === 'image' ? 'img' : 'video'} />
        </select>
      )}
    </span>
  );
}

/** Render a model <select>'s options grouped by provider, with pricing inline. */
export function ModelOptions({ models, unit }) {
  return groupedModelOptions(models).map(group => (
    <optgroup key={group.provider} label={PROVIDER_LABELS[group.provider] || group.provider}>
      {group.models.map(model => {
        const price = priceLabel(model, unit);
        return (
          <option key={model.id} value={model.id}>
            {model.label}{price ? ` — ${price}` : ''}
          </option>
        );
      })}
    </optgroup>
  ));
}

/**
 * One row of positional media references on a shot — the chips, the URL field
 * and the file button. Rendered only where the shot's video model has room for
 * the kind; a model that takes none shows nothing.
 */
export function MediaRefRow({ kind, clips, capacity, draft, onDraftChange, onAdd, onUpload, onRemove, uploading }) {
  const spec = MEDIA_REF_KINDS[kind];
  const Icon = spec.Icon;
  const fileInput = useRef(null);
  if (capacity === 0) return null;
  return (
    <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
      <span style={{ fontSize: '0.68rem', color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        {spec.noun} refs {clips.length}/{capacity}
      </span>
      {clips.map((path, refIndex) => (
        <span
          key={path}
          title={path}
          style={{
            display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.7rem',
            padding: '3px 6px', borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-light)', background: 'var(--bg-card)'
          }}
        >
          <Icon size={10} style={{ color: 'var(--accent)' }} />
          <code style={{ color: 'var(--accent)' }}>@{spec.token}{refIndex + 1}</code>
          <span style={{ maxWidth: '130px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
            {mediaRefLabel(path)}
          </span>
          <button
            className="btn btn-danger"
            style={{ padding: '1px 3px' }}
            onClick={() => onRemove(path)}
          >
            <X size={9} />
          </button>
        </span>
      ))}
      {clips.length < capacity && (
        <>
          <input
            type="url"
            className="input-field"
            style={{ width: '230px', padding: '2px 6px', fontSize: '0.68rem' }}
            placeholder={spec.placeholder}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') onAdd(); }}
            title={spec.urlHint}
          />
          <button
            className="btn btn-secondary"
            style={{ padding: '2px 8px', fontSize: '0.68rem' }}
            onClick={onAdd}
          >
            <Plus size={10} /> Add
          </button>
          <input
            type="file"
            accept={spec.accept}
            multiple
            ref={fileInput}
            onChange={onUpload}
            style={{ display: 'none' }}
          />
          <button
            className="btn btn-secondary"
            style={{ padding: '2px 8px', fontSize: '0.68rem' }}
            disabled={uploading}
            onClick={() => fileInput.current?.click()}
            title={spec.fileHint}
          >
            {uploading ? <RefreshCw className="spinner" size={10} /> : <Upload size={10} />} File
          </button>
        </>
      )}
      {clips.length > 0 && (
        <span style={{ fontSize: '0.66rem', color: 'var(--text-dim)' }}>
          Point the prompt at them by name, e.g. "{spec.example}".
        </span>
      )}
    </div>
  );
}

/**
 * The audio or video a video request will carry, shown in the generation
 * modal. Unlike the images these leave no trace in the prompt preview, so
 * without this panel the only way to know a clip was sent was to watch the
 * result. Capacity is the model chosen in the modal's, not the shot's,
 * because that dropdown is what the request will actually use.
 */
export function SentMediaPanel({ kind, clips, capacity, modelLabel }) {
  const spec = MEDIA_REF_KINDS[kind];
  const Icon = spec.Icon;
  if (clips.length === 0 && capacity === 0) return null;
  const overCapacity = clips.length > capacity;
  return (
    <div style={{ marginTop: '10px', border: `1px solid ${overCapacity ? 'var(--accent)' : 'var(--border-light)'}`, borderRadius: '6px', padding: '10px', background: 'rgba(0,0,0,0.18)' }}>
      <div style={{ fontSize: '0.78rem', fontWeight: 'bold', marginBottom: clips.length ? '8px' : 0 }}>
        {spec.noun} sent with this request
        <span style={{ marginLeft: '6px', fontWeight: 'normal', color: 'var(--text-dim)' }}>
          {clips.length} of {capacity} slot{capacity === 1 ? '' : 's'}
        </span>
      </div>

      {clips.length === 0 ? (
        <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
          None — this model takes reference {kind}. Add clips on the shot to {spec.use}.
        </span>
      ) : (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {clips.map((path, refIndex) => (
            <span
              key={path}
              title={path}
              style={{
                display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.72rem',
                padding: '4px 7px', borderRadius: '4px', background: 'var(--bg-card)',
                border: `2px solid ${refIndex < capacity ? 'var(--primary)' : 'var(--accent)'}`
              }}
            >
              <Icon size={11} style={{ color: 'var(--accent)' }} />
              <code style={{ color: 'var(--accent)' }}>@{spec.token}{refIndex + 1}</code>
              <span style={{ maxWidth: '150px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
                {mediaRefLabel(path)}
              </span>
            </span>
          ))}
        </div>
      )}

      {overCapacity && (
        <div style={{ fontSize: '0.72rem', color: 'var(--accent)', marginTop: '8px', display: 'flex', alignItems: 'flex-start', gap: '4px' }}>
          <AlertTriangle size={11} style={{ marginTop: '2px', flexShrink: 0 }} />
          <span>
            {capacity === 0
              ? `${modelLabel} takes no reference ${kind} — only the reference-to-video endpoints do${kind === 'audio' ? ', and Atlas will not combine a first frame with reference media' : ''}. This will be refused before it is billed: pick a reference-to-video model above, or remove the clips.`
              : `Only ${capacity} fit. This will be refused before it is billed — remove the extras on the shot.`}
          </span>
        </div>
      )}

      {clips.length > 0 && !overCapacity && (
        <div style={{ fontSize: '0.7rem', color: 'var(--text-dim)', marginTop: '8px' }}>
          Name them in the prompt to say what each is for — the model indexes them by position, so
          "@{spec.token}1" is the only thing that ties a clip to the action.
        </div>
      )}
    </div>
  );
}
