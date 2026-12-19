import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './opencode-tool.css';

// OpenCode: a faithful dark chat UI (anomalyco/opencode design, original CSS for this platform) wired to a
// real agent loop. The agent's shell/file tools run inside the SAME v86 Linux VM that powers Hashcod Bash
// (reusing its already-built boot image), so nothing the agent runs reaches this server. Served as static
// files from /apps/opencode/ and shown full-screen in this frame. Source offer: /apps/opencode/source.tar.gz.
const APP = '/apps/opencode/';

export default function OpenCodeTool({ onClose }) {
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
  return createPortal(<div id="d5OpenCodeTool" className="hoc-frame-shell" role="dialog" aria-modal="true" aria-label="OpenCode">
    {state === 'ready' && <iframe className="hoc-frame" title="OpenCode" src={APP}
      sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-popups allow-forms" allow="clipboard-read; clipboard-write" />}
    {state === 'loading' && <p className="hoc-frame-note" role="status">Cargando…</p>}
    {state === 'pro' && <p className="hoc-frame-note" role="alert">Inicia la sesión en la plataforma (Entrar Gratis) para usar OpenCode.</p>}
    {state === 'blocked' && <p className="hoc-frame-note" role="alert">OpenCode no está disponible en este servidor (falta compilar la app). Revisa el despliegue.</p>}
    <button type="button" className="hoc-frame-close" aria-label="Cerrar" onClick={onClose}>×</button>
  </div>, document.body);
}
