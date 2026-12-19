import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './bash-tool.css';

// Hashcod Bash: a real Bash 5 + bash-it in a Linux VM (v86) that runs inside the user's browser, served as static files from /apps/bash/ and shown full-screen in this frame.
// Nothing typed there reaches the server; files and commands are kept in the browser's IndexedDB. Source offer: /apps/bash/source.tar.gz.
const APP = '/apps/bash/';

// Pointing at the tool (hover / focus / touch) warms the browser cache with the ≈ 25 MB image, so opening it later starts sooner.
// Skipped on Save-Data or slow connections; it only runs once and silently ignores errors (e.g. no active platform period).
let warmed = false, warmAbort = null;
export function warmBash() {
  if (warmed) return;
  const link = (navigator as any).connection;
  if (link && (link.saveData || /(^|-)2g$|^3g$/.test(link.effectiveType || ''))) return;
  warmed = true; warmAbort = new AbortController();
  const signal = warmAbort.signal;
  const run = async () => {
    try {
      const manifest = await (await fetch(APP + 'manifest.json', { credentials: 'same-origin', signal })).json();
      for (const url of manifest.warm || []) { const response = await fetch(url, { credentials: 'same-origin', signal }); await response.arrayBuffer(); }
    } catch { if (!signal.aborted) warmed = false; }
  };
  (window.requestIdleCallback || (fn => setTimeout(fn, 400)))(run);
}

export default function BashTool({ onClose }) {
  useEffect(() => { warmAbort?.abort(); }, []);                    // the tool itself is about to download the same files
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
      sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-popups allow-forms" allow="clipboard-read; clipboard-write; local-network-access" />}
    {state === 'loading' && <p className="hbash-frame-note" role="status">Cargando…</p>}
    {state === 'pro' && <p className="hbash-frame-note" role="alert">Inicia la sesión en la plataforma (Entrar Gratis) para usar el Hashcod Bash.</p>}
    {state === 'blocked' && <p className="hbash-frame-note" role="alert">Hashcod Bash no está disponible en este servidor (falta compilar la imagen). Revisa el despliegue.</p>}
    <button type="button" className="hbash-frame-close" aria-label="Cerrar" onClick={onClose}>×</button>
  </div>, document.body);
}
