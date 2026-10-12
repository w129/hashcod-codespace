import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './builder-tool.css';

// Constructor visual: a drag-and-drop page builder (original code, Kaleta-inspired) served as static files from /apps/builder/ and shown full-screen in this frame.
// Sites are saved in the platform database through /api/hashcod-builder and count against the shared storage quota. Source offer: /apps/builder/source.tar.gz.
const APP = '/apps/builder/';

export default function BuilderTool({ onClose }) {
  const [state, setState] = useState('loading');            // loading | ready | pro | blocked
  useEffect(() => {
    let alive = true;
    fetch(APP, { credentials: 'same-origin', method: 'HEAD' }).then(response => { if (alive) setState(response.ok ? 'ready' : response.status === 403 ? 'pro' : 'blocked'); }).catch(() => alive && setState('blocked'));
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('#d5BuilderTool iframe')) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { alive = false; document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  return createPortal(<div id="d5BuilderTool" className="hbuilder-frame-shell" role="dialog" aria-modal="true" aria-label="Constructor visual">
    {state === 'ready' && <iframe className="hbuilder-frame" title="Constructor visual" src={APP} sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-forms allow-presentation" allow="fullscreen" />}
    {state === 'loading' && <p className="hbuilder-frame-note" role="status">Cargando…</p>}
    {state === 'pro' && <p className="hbuilder-frame-note" role="alert">Inicia la sesión en la plataforma (Entrar Gratis) para usar el constructor visual.</p>}
    {state === 'blocked' && <p className="hbuilder-frame-note" role="alert">El constructor visual no está disponible en este servidor (falta compilarlo). Revisa el despliegue.</p>}
    <button type="button" className="hbuilder-frame-close" aria-label="Cerrar" onClick={onClose}>×</button>
  </div>, document.body);
}
