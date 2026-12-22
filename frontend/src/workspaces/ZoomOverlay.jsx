import { useEffect } from 'react';
import { Check, ChevronLeft, ChevronRight, FolderOpen, Maximize2, Minimize2, X } from 'lucide-react';
import { AssetImage } from '../AssetMedia.jsx';

/**
 * The large preview opened by double-clicking an image or a video, with the crop and
 * frame tools.
 *
 * Rendered by App with `studio`: the state and handlers of the App component that
 * this part of the interface reads. The markup moved here from App.jsx unchanged.
 */
export default function ZoomOverlay({ studio }) {
  const {
    cropAspectHeight, cropAspectWidth, cropDragStart, cropImgRef, cropWidthPercent, cropX, cropY,
    handleDragEnd, handleDragMove, handleDragStart, handleExecuteCrop, handleRevealInExplorer,
    handleWheelZoom, handleZoom, imgNaturalSize, isCropping, isDraggingCrop, panOffset,
    setCropAspectHeight, setCropAspectWidth, setCropDragStart, setCropWidthPercent, setCropX,
    setCropY, setImgNaturalSize, setIsCropping, setIsDraggingCrop, setZoomImage, zoomImage,
    zoomImageUrl, zoomScale, handleUpdateShotField, shots
  } = studio;

  // Opened on a shot's take, the preview carries the shot's other takes: Left
  // and Right step through them, Enter uses the one on screen, Esc closes.
  const sequence = zoomImage?.sequence || [];
  const index = sequence.findIndex(entry => entry.path === zoomImage?.path);
  const canStep = sequence.length > 1 && index >= 0 && !isCropping;
  const shot = zoomImage?.shotId ? shots.find(entry => entry.id === zoomImage.shotId) : null;
  const inUse = Boolean(shot && shot.selectedImage === zoomImage?.path);
  // From the preview's latest state, so a held arrow key keeps stepping.
  const step = (by) => setZoomImage(prev => {
    const list = prev?.sequence || [];
    const at = list.findIndex(entry => entry.path === prev.path);
    const next = at < 0 ? null : list[(at + by + list.length) % list.length];
    return next ? { ...prev, path: next.path, name: next.name } : prev;
  });
  const use = () => { if (shot && !inUse) handleUpdateShotField(shot.id, 'selectedImage', zoomImage.path); };
  const close = () => { setZoomImage(null); setIsCropping(false); };

  useEffect(() => {
    if (!zoomImage) return undefined;
    const onKey = (event) => {
      if (event.target.closest?.('input, textarea, select')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (isCropping) setIsCropping(false); else close();
      } else if (canStep && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault();
        step(event.key === 'ArrowLeft' ? -1 : 1);
      } else if (event.key === 'Enter' && shot && !isCropping) {
        event.preventDefault();
        use();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <>
      {/* --- H. DOUBLE-CLICK PREVIEW LARGE ZOOM OVERLAY --- */}
      {zoomImage && (() => {
        const imgAspect = imgNaturalSize.width / imgNaturalSize.height;
        const targetAspect = cropAspectWidth / cropAspectHeight;
        const maxCropWidthPercent = Math.min(100, 100 * (targetAspect / imgAspect));
        const activeCropW = Math.min(cropWidthPercent, maxCropWidthPercent);
        const activeCropH = activeCropW * (imgAspect / targetAspect);

        const maxCropX = 100 - activeCropW;
        const maxCropY = 100 - activeCropH;
        const constrainedX = Math.max(0, Math.min(cropX, maxCropX));
        const constrainedY = Math.max(0, Math.min(cropY, maxCropY));

        return (
          <div className="zoom-modal" onWheel={isCropping ? undefined : handleWheelZoom}>
            <div className="zoom-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '12px', fontWeight: 'bold' }}>
                {isCropping ? `Cropping: ${zoomImage.name}` : zoomImage.name}
                {canStep && <span className="zoom-count" title="Left and Right arrows step through this shot's takes">{index + 1} / {sequence.length}</span>}
                {shot && !isCropping && (inUse
                  ? <span className="zoom-in-use"><Check size={14} /> In use for this shot</span>
                  : <button type="button" className="btn btn-secondary" title="Enter" onClick={use}><Check size={15} /> Use this take</button>)}
              </span>

              {isCropping ? (
                <div className="zoom-controls" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  {/* Presets */}
                  <button className="btn btn-secondary" style={{ fontSize: '13px' }} onClick={() => { setCropAspectWidth(16); setCropAspectHeight(9); }}>
                    16:9 Preset
                  </button>
                  <button className="btn btn-secondary" style={{ fontSize: '13px' }} onClick={() => { setCropAspectWidth(9); setCropAspectHeight(16); }}>
                    9:16 Preset
                  </button>

                  {/* Aspect Float Inputs */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', background: 'rgba(255,255,255,0.05)', padding: '4px 8px', borderRadius: '4px' }}>
                    <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Aspect:</span>
                    <input
                      type="number"
                      step="any"
                      value={cropAspectWidth}
                      onChange={(e) => setCropAspectWidth(parseFloat(e.target.value) || 1)}
                      style={{ width: '55px', padding: '2px 4px', fontSize: '13px', background: '#000', border: '1px solid var(--border-light)', color: '#fff', borderRadius: '4px', textAlign: 'center' }}
                    />
                    <span style={{ color: 'var(--text-dim)' }}>:</span>
                    <input
                      type="number"
                      step="any"
                      value={cropAspectHeight}
                      onChange={(e) => setCropAspectHeight(parseFloat(e.target.value) || 1)}
                      style={{ width: '55px', padding: '2px 4px', fontSize: '13px', background: '#000', border: '1px solid var(--border-light)', color: '#fff', borderRadius: '4px', textAlign: 'center' }}
                    />
                  </div>

                  {/* Size Slider */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.05)', padding: '4px 8px', borderRadius: '4px' }}>
                    <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Crop Scale:</span>
                    <input
                      type="range"
                      min="10"
                      max="100"
                      value={cropWidthPercent}
                      onChange={(e) => setCropWidthPercent(parseInt(e.target.value) || 50)}
                      style={{ width: '90px', cursor: 'pointer' }}
                    />
                    <span style={{ fontSize: '13px', color: '#fff', minWidth: '32px', textAlign: 'right' }}>{cropWidthPercent}%</span>
                  </div>

                  <button className="btn btn-primary" style={{ }} onClick={handleExecuteCrop}>
                    Save Crop
                  </button>
                  <button className="btn btn-secondary" style={{ }} onClick={() => setIsCropping(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="zoom-controls">
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      setIsCropping(true);
                      setCropX(15);
                      setCropY(15);
                      setCropWidthPercent(70);
                    }}
                  >
                    Crop Image...
                  </button>
                  <button className="btn btn-secondary" style={{ }} onClick={() => handleZoom('in')}>
                    <Maximize2 size={16} /> Zoom In
                  </button>
                  <button className="btn btn-secondary" style={{ }} onClick={() => handleZoom('out')}>
                    <Minimize2 size={16} /> Zoom Out
                  </button>
                  <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', margin: '0 8px' }}>
                    {Math.round(zoomScale * 100)}%
                  </span>
                  <button className="btn btn-accent" onClick={() => handleRevealInExplorer(zoomImage.path)}>
                    <FolderOpen size={14} /> Show in File Explorer
                  </button>
                  <button className="btn btn-danger" style={{ borderRadius: '50%' }} title="Close (Esc)" onClick={close}>
                    <X size={16} />
                  </button>
                </div>
              )}
            </div>

            {isCropping ? (
              <div
                className="zoom-viewport"
                style={{ cursor: 'default', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                onMouseMove={(e) => {
                  if (!isDraggingCrop) return;
                  const rect = cropImgRef.current.getBoundingClientRect();
                  const deltaXPercent = (e.clientX - cropDragStart.x) / rect.width * 100;
                  const deltaYPercent = (e.clientY - cropDragStart.y) / rect.height * 100;
                  setCropX(cropDragStart.initialX + deltaXPercent);
                  setCropY(cropDragStart.initialY + deltaYPercent);
                }}
                onMouseUp={() => setIsDraggingCrop(false)}
                onMouseLeave={() => setIsDraggingCrop(false)}
              >
                <div
                  className="crop-container"
                  style={{
                    position: 'relative',
                    display: 'inline-block',
                    maxWidth: '90%',
                    maxHeight: '75vh',
                    background: '#111',
                    borderRadius: '8px',
                    overflow: 'hidden',
                    boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
                    border: '1px solid var(--border-light)'
                  }}
                >
                  <img
                    ref={cropImgRef}
                    src={zoomImageUrl || undefined}
                    alt="to crop"
                    onLoad={(e) => {
                      setImgNaturalSize({ width: e.target.naturalWidth, height: e.target.naturalHeight });
                    }}
                    style={{
                      display: 'block',
                      maxWidth: '100%',
                      maxHeight: '75vh',
                      pointerEvents: 'none',
                      userSelect: 'none'
                    }}
                  />

                  {/* Highlighted Crop Area Box */}
                  <div
                    style={{
                      position: 'absolute',
                      top: `${constrainedY}%`,
                      left: `${constrainedX}%`,
                      width: `${activeCropW}%`,
                      height: `${activeCropH}%`,
                      border: '2px dashed var(--primary)',
                      boxShadow: '0 0 0 9999px rgba(0,0,0,0.65)',
                      cursor: 'move',
                      boxSizing: 'border-box'
                    }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setIsDraggingCrop(true);
                      setCropDragStart({
                        x: e.clientX,
                        y: e.clientY,
                        initialX: constrainedX,
                        initialY: constrainedY
                      });
                    }}
                  />
                </div>
              </div>
            ) : (
              <div
                className="zoom-viewport"
                onMouseDown={handleDragStart}
                onMouseMove={handleDragMove}
                onMouseUp={handleDragEnd}
                onMouseLeave={handleDragEnd}
              >
                {canStep && (
                  <>
                    <button type="button" className="zoom-step prev" aria-label="Previous take" title="Previous take (Left arrow)" onMouseDown={(e) => e.stopPropagation()} onClick={() => step(-1)}><ChevronLeft size={28} /></button>
                    <button type="button" className="zoom-step next" aria-label="Next take" title="Next take (Right arrow)" onMouseDown={(e) => e.stopPropagation()} onClick={() => step(1)}><ChevronRight size={28} /></button>
                  </>
                )}
                <AssetImage path={zoomImage.path}
                  className="zoom-image"
                  style={{
                    transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoomScale})`
                  }}
                  alt={zoomImage.name}
                  draggable="false"
                />
              </div>
            )}
          </div>
        );
      })()}
    </>
  );
}
