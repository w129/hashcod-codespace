import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './ocr-tool.css';

// Escáner OCR: Tesseract (WebAssembly) en el navegador del usuario, servido como archivos estáticos desde /apps/ocr/ y mostrado a pantalla completa en este marco.
// Las imágenes, el texto y el PDF no llegan al servidor. Licencias: /apps/ocr/NOTICES.txt.
const APP = '/apps/ocr/';

export default function OcrTool({ onClose }) {
  const [state, setState] = useState('loading');            // loading | ready | pro | blocked
  useEffect(() => {
    let alive = true;
    fetch(APP, { credentials: 'same-origin', method: 'HEAD' }).then(response => { if (alive) setState(response.ok ? 'ready' : response.status === 403 ? 'pro' : 'blocked'); }).catch(() => alive && setState('blocked'));
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { alive = false; document.body.style.overflow = previous; };
  }, []);
  return createPortal(<div id="d5OcrTool" className="hocr-frame-shell" role="dialog" aria-modal="true" aria-label="Escáner OCR">
    {state === 'ready' && <iframe className="hocr-frame" title="Escáner OCR" src={APP} sandbox="allow-scripts allow-same-origin allow-downloads" allow="camera" />}
    {state === 'loading' && <p className="hocr-frame-note" role="status">Cargando…</p>}
    {state === 'pro' && <p className="hocr-frame-note" role="alert">Inicia la sesión en la plataforma (Entrar Gratis) para usar el escáner OCR.</p>}
    {state === 'blocked' && <p className="hocr-frame-note" role="alert">El escáner OCR no está disponible en este servidor (falta compilarlo). Revisa el despliegue.</p>}
    <button type="button" className="hocr-frame-close" aria-label="Cerrar" onClick={onClose}>×</button>
  </div>, document.body);
}
