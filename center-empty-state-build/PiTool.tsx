import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './pi-tool.css';

// Espacio de agentes: PI-Desktop's renderer (LGPL-3.0) rebuilt from its own styles and catalogs, served from /apps/pi/ and shown full-screen in this frame.
// Projects live in the user's browser (IndexedDB); the model key is sealed server-side by /api/pi-agent. Source offer: /apps/pi/source.tar.gz.
const APP = '/apps/pi/';

export default function PiTool({ onClose }) {
  const [state, setState] = useState('loading');            // loading | ready | pro | blocked
  useEffect(() => {
    let alive = true;
    fetch(APP, { credentials: 'same-origin', method: 'HEAD' }).then(response => { if (alive) setState(response.ok ? 'ready' : response.status === 403 ? 'pro' : 'blocked'); }).catch(() => alive && setState('blocked'));
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape' && !event.defaultPrevented) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { alive = false; document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  return createPortal(<div id="d5PiTool" className="hpi-frame-shell" role="dialog" aria-modal="true" aria-label="Espacio de agentes">
    {state === 'ready' && <iframe className="hpi-frame" title="Espacio de agentes" src={APP}
      sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-popups allow-forms" allow="clipboard-read; clipboard-write" />}
    {state === 'loading' && <p className="hpi-frame-note" role="status">Cargando…</p>}
    {state === 'pro' && <p className="hpi-frame-note" role="alert">Inicia la sesión en la plataforma (Entrar Gratis) para usar el Espacio de agentes.</p>}
    {state === 'blocked' && <p className="hpi-frame-note" role="alert">El Espacio de agentes no está disponible en este servidor (falta compilarlo). Revisa el despliegue.</p>}
    <button type="button" className="hpi-frame-close" aria-label="Cerrar" onClick={onClose}>×</button>
  </div>, document.body);
}
