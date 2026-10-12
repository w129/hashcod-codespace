import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './bash-tool.css';

// Hashcod Bash: a real Bash 5 + bash-it in a Linux VM (v86) that runs inside the user's browser, served as static files from /apps/bash/ and shown full-screen in this frame.
// Nothing typed there reaches the server; files and commands are kept in the browser's IndexedDB. Source offer: /apps/bash/source.tar.gz.
const APP = '/apps/bash/';

export default function BashTool({ onClose }) {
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
  return createPortal(<div id="d5BashTool" className="hbash-frame-shell" role="dialog" aria-modal="true" aria-label="Hashcod Bash">
    {state === 'ready' && <iframe className="hbash-frame" title="Hashcod Bash" src={APP}
      sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-popups allow-forms" allow="clipboard-read; clipboard-write" />}
    {state === 'loading' && <p className="hbash-frame-note" role="status">Cargando…</p>}
    {state === 'pro' && <p className="hbash-frame-note" role="alert">Inicia la sesión en la plataforma (Entrar Gratis) para usar el Hashcod Bash.</p>}
    {state === 'blocked' && <p className="hbash-frame-note" role="alert">Hashcod Bash no está disponible en este servidor (falta compilar la imagen). Revisa el despliegue.</p>}
    <button type="button" className="hbash-frame-close" aria-label="Cerrar" onClick={onClose}>×</button>
  </div>, document.body);
}
