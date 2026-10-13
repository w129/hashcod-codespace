import React, { useEffect, useRef, useState } from 'react';
import { SketchAlert, SketchButton, SketchCard, SketchSelect } from './Sketch.jsx';

// Live camera (webcam or phone camera): preview, capture as many pages as needed. The video never leaves the browser; each capture becomes a page.
const MESSAGES = {
  NotAllowedError: 'El navegador no dio permiso a la cámara. Permítela (icono de la cámara en la barra de direcciones o en los ajustes de privacidad del sistema) y vuelve a abrirla.',
  SecurityError: 'El navegador no dio permiso a la cámara. Permítela en sus ajustes y vuelve a abrirla.',
  NotFoundError: 'No se encontró ninguna cámara en este equipo.',
  NotReadableError: 'Otra aplicación está usando la cámara. Ciérrala y vuelve a intentarlo.',
  OverconstrainedError: 'Esa cámara no está disponible. Elige otra.',
};
export default function Camera({ onCapture, onClose }) {
  const video = useRef(null), [devices, setDevices] = useState([]), [deviceId, setDeviceId] = useState(''), [error, setError] = useState(''), [ready, setReady] = useState(false), [shots, setShots] = useState(0);
  useEffect(() => {
    let alive = true, stream = null; setReady(false); setError('');
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setError('Este navegador no permite usar la cámara aquí.'); return; }
      try {
        const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: { ideal: 'environment' }, ...size } });
        if (!alive) { stream.getTracks().forEach(t => t.stop()); return; }
        video.current.srcObject = stream; await video.current.play().catch(() => {}); setReady(true);
        const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); if (alive) setDevices(list);
      } catch (e) { if (alive) setError(MESSAGES[e?.name] ?? 'No se pudo abrir la cámara: ' + (e?.message || e?.name || 'error desconocido')); }
    })();
    return () => { alive = false; stream?.getTracks().forEach(t => t.stop()); if (video.current) video.current.srcObject = null; };
  }, [deviceId]);
  const capture = () => {
    const v = video.current; if (!v || !v.videoWidth) return;
    const canvas = document.createElement('canvas'); canvas.width = v.videoWidth; canvas.height = v.videoHeight; canvas.getContext('2d').drawImage(v, 0, 0);
    canvas.toBlob(blob => { if (!blob) return; setShots(n => n + 1); onCapture([new File([blob], `captura-${Date.now()}.jpg`, { type: 'image/jpeg' })]); canvas.width = canvas.height = 0; }, 'image/jpeg', 0.92);
  };
  return <SketchCard className="ocr-camera" aria-label="Cámara">
    {error ? <SketchAlert tone="error">{error}</SketchAlert> : <div className="ocr-camera-view"><video ref={video} playsInline muted aria-label="Vista de la cámara" />{!ready && <p className="ocr-camera-wait" role="status">Abriendo la cámara…</p>}</div>}
    {devices.length > 1 && <SketchSelect id="camera-device" label="Cámara" value={deviceId} onChange={setDeviceId} options={[{ value: '', label: 'Automática' }, ...devices.map((d, i) => ({ value: d.deviceId, label: d.label || `Cámara ${i + 1}` }))]} />}
    <div className="ocr-actions">
      <SketchButton onClick={capture} disabled={!ready}>Capturar página{shots ? ` (${shots})` : ''}</SketchButton>
      <SketchButton variant="ghost" onClick={onClose}>Cerrar cámara</SketchButton>
    </div>
    <p className="ocr-hint">Encuadra la hoja entera, con buena luz y sin sombras. Cada captura se añade como una página.</p>
  </SketchCard>;
}
