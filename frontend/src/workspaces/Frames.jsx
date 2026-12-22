// The two ends of a video: the frame it starts from and the frame it lands on.
//
// Drawn as one band with the clip between them, because that is what they are:
// not two more reference images, but where the shot begins and where it ends.

import { useEffect, useRef, useState } from 'react';
import { FolderOpen, Plus, SkipBack, SkipForward, Upload, X } from 'lucide-react';
import { AssetImage } from '../AssetMedia.jsx';
import { getVideoModel } from '../catalog.js';
import { lastFrameProblem } from '../project/generationPlan.js';

const SUGGESTED = 'atlas:bytedance/seedance-2.5/image-to-video';

function FrameSlot({ label, path, note, neighbour, busy, onChoose, onUpload, onNeighbour, onClear }) {
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const box = useRef(null);
  const file = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const away = (event) => { if (!box.current?.contains(event.target)) setOpen(false); };
    const key = (event) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);

  const pick = (action) => () => { setOpen(false); action(); };

  return (
    <div className="frame-slot" ref={box}>
      <button
        type="button"
        className={`frame-slot-picture ${path ? 'filled' : ''} ${over ? 'over' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}: ${path ? 'change' : 'choose an image'}`}
        disabled={busy}
        onClick={() => setOpen(value => !value)}
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const dropped = [...event.dataTransfer.files].find(entry => entry.type.startsWith('image/'));
          if (dropped) onUpload(dropped);
        }}
      >
        {path ? <AssetImage path={path} alt={label} /> : <Plus size={20} />}
      </button>
      <span className="frame-slot-label">{label}</span>
      {note && <span className="frame-slot-note">{note}</span>}
      {open && (
        <div className="frame-slot-menu" role="menu">
          <button type="button" role="menuitem" onClick={pick(onChoose)}><FolderOpen size={16} /> Choose from project</button>
          <button type="button" role="menuitem" onClick={pick(() => file.current?.click())}><Upload size={16} /> Upload an image</button>
          <button type="button" role="menuitem" onClick={pick(onNeighbour)}>{neighbour.icon} {neighbour.label}</button>
          {onClear && <button type="button" role="menuitem" onClick={pick(onClear)}><X size={16} /> Clear</button>}
        </div>
      )}
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => { const [chosen] = event.target.files; event.target.value = ''; if (chosen) onUpload(chosen); }}
      />
    </div>
  );
}

/**
 * `first` and `last` are what will be sent; `ownFirst` is set when the first
 * frame is the shot's own choice rather than its selected image. `onChange`
 * takes ('firstFrame' | 'lastFrame', path | null).
 */
export default function FrameRibbon({ studio, shotId, caps, first, last, ownFirst, onChange, onUseModel, children }) {
  const { loadingStates, neighbourFrame, openMediaPicker, uploadFrame } = studio;
  const busy = Boolean(loadingStates.capture);
  const problem = lastFrameProblem(caps, last, first);

  const slot = (field, current) => ({
    path: current,
    busy,
    onChoose: () => openMediaPicker(shotId, 'image', { current, onPick: (path) => onChange(field, path) }),
    onUpload: async (chosen) => { const path = await uploadFrame(chosen); if (path) onChange(field, path); },
    onNeighbour: async () => { const path = await neighbourFrame(shotId, field); if (path) onChange(field, path); }
  });

  return (
    <div className="frame-ribbon-wrap">
      <div className="frame-ribbon">
        <FrameSlot
          label="First frame"
          note={first && !ownFirst ? 'Selected image' : null}
          neighbour={{ icon: <SkipBack size={16} />, label: 'End of the previous shot' }}
          {...slot('firstFrame', first)}
          onClear={ownFirst ? () => onChange('firstFrame', null) : null}
        />
        <div className="frame-ribbon-middle">{children}</div>
        <FrameSlot
          label="Last frame"
          note={!last ? (caps.lastFrame === 'required' ? 'Required' : caps.lastFrame === 'none' ? 'Not on this model' : 'Optional') : null}
          neighbour={{ icon: <SkipForward size={16} />, label: 'Start of the next shot' }}
          {...slot('lastFrame', last)}
          onClear={last ? () => onChange('lastFrame', null) : null}
        />
      </div>
      {problem && (last || caps.lastFrame === 'required') && (
        <div className="notice" role="status">
          <span>{problem}</span>
          {last && caps.lastFrame === 'none' && onUseModel && getVideoModel(SUGGESTED) && (
            <button type="button" className="btn btn-secondary" onClick={() => onUseModel(SUGGESTED)}>Switch to Seedance 2.5</button>
          )}
        </div>
      )}
    </div>
  );
}
