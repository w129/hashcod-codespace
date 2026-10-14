import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import WordcraftIcon from './WordcraftIcon';
import './wordcraft-tool.css';

// Hashcod Craft = WordCraft (MIT OR Apache-2.0, ArtCraft Team): the Word-style word processor, compiled to WebAssembly and run in the user's browser. Served as static
// files from /apps/wordcraft/ and shown full-screen under a slim platform bar. Documents stay in the browser; nothing typed there reaches the server.
const APP = '/apps/wordcraft/?sample';

export default function WordcraftTool({ onClose }) {
  const [state, setState] = useState('loading');            // loading | ready | pro | blocked
  useEffect(() => {
    let alive = true;
    fetch('/apps/wordcraft/', { credentials: 'same-origin', method: 'HEAD' }).then(response => { if (alive) setState(response.ok ? 'ready' : response.status === 403 ? 'pro' : 'blocked'); }).catch(() => alive && setState('blocked'));
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { alive = false; document.body.style.overflow = previous; };
  }, []);
  return createPortal(<div id="d5WordcraftTool" className="hwc-frame-shell" role="dialog" aria-modal="true" aria-label="Hashcod Craft">
    <div className="hwc-bar"><span className="hwc-title"><span className="hwc-logo"><WordcraftIcon /></span><span className="hwc-word">Hashcod{' '}<b>Craft</b></span></span><button type="button" className="hwc-frame-close" aria-label="Cerrar" onClick={onClose}>×</button></div>
    {state === 'ready' && <iframe className="hwc-frame" title="Hashcod Craft" src={APP} sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-popups" allow="clipboard-read; clipboard-write" />}
    {state === 'loading' && <p className="hwc-frame-note" role="status">Cargando…</p>}
    {state === 'pro' && <p className="hwc-frame-note" role="alert">Inicia la sesión en la plataforma (Entrar Gratis) para usar Hashcod Craft.</p>}
    {state === 'blocked' && <p className="hwc-frame-note" role="alert">Hashcod Craft no está disponible en este servidor (falta compilarlo). Revisa el despliegue.</p>}
  </div>, document.body);
}
