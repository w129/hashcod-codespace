import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './ubuntu-tool.css';

// Hashcod · Ubuntu: a console for a REAL Ubuntu Server 24.04 LTS virtual machine that Multipass (canonical/multipass) runs on the
// user's own computer, reached through the opt-in Hashcod local terminal agent (approved on that computer). The console is the
// isolated app at /apps/ubuntu/ (own CSP), shown full-screen in this frame; its top panel (Unity-style, after unite-shell) has the
// close button, which posts «hashcod-ubuntu:close» to this page.
const APP = '/apps/ubuntu/';

export default function UbuntuTool({ onClose }) {
  const [state, setState] = useState('loading');            // loading | ready | pro | blocked
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const close = () => closeRef.current();
    let alive = true;
    fetch(APP, { credentials: 'same-origin', method: 'HEAD' }).then(r => { if (alive) setState(r.ok ? 'ready' : r.status === 403 ? 'pro' : 'blocked'); }).catch(() => alive && setState('blocked'));
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape' && !event.defaultPrevented && document.activeElement?.tagName !== 'IFRAME') close(); };
    const onMessage = event => { if (event.origin === location.origin && event.data?.type === 'hashcod-ubuntu:close') close(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('message', onMessage);
    return () => { alive = false; document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); window.removeEventListener('message', onMessage); };
  }, []);
  return createPortal(<div id="d5UbuntuTool" className="hubu-shell" role="dialog" aria-modal="true" aria-label="Ubuntu Server en tu equipo">
    {state === 'ready' && <iframe className="hubu-frame" title="Ubuntu Server" src={APP}
      sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms" allow="clipboard-read; clipboard-write; local-network-access" />}
    {state !== 'ready' && <div className="hubu-note-card">
      <h2>Ubuntu Server</h2>
      {state === 'loading' && <p role="status">Cargando…</p>}
      {state === 'pro' && <p role="alert">Inicia la sesión en la plataforma (Entrar Gratis) para usar Ubuntu.</p>}
      {state === 'blocked' && <p role="alert">Ubuntu no está disponible en este servidor (falta compilarlo). Revisa el despliegue.</p>}
      <button type="button" className="hubu-close" onClick={onClose}>[ Cerrar ]</button>
    </div>}
  </div>, document.body);
}
