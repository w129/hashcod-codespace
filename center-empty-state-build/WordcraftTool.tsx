import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './wordcraft-tool.css';
import { refusalText } from './PdfcraftTool';

// Hashcod Craft = WordCraft (MIT OR Apache-2.0, ArtCraft Team): the Word-style word processor, compiled to WebAssembly and run in the user's browser. Served as static
// files from /apps/wordcraft/ and shown full-screen under a slim platform bar. Documents stay in the browser; nothing typed there reaches the server.
const APP = '/apps/wordcraft/?sample';
// Pointing at the tool (hover / focus / touch) warms the browser cache with the engine (≈ 15 MB compressed), so opening it later starts sooner.
// The URL must match the one in wordcraft-build/dist/assets/loader-*.js exactly.
const ENGINE = '/apps/wordcraft/assets/wordcraft_bg-rel0713.wasm?v=0714';
let warmed = false;
export function warmWordcraft() {
  if (warmed) return;
  warmed = true;
  fetch(ENGINE, { credentials: 'same-origin' }).then(response => response.arrayBuffer()).catch(() => { warmed = false; });
}

// onOpened: called once, only when the server lets the account open Hashcod Craft (the pager's RaaS charge, entry.jsx). The Toolbook
// circle charges on its own click (ToolbookPanel.jsx), so it does not pass this. A refusal («viene con Hashcod Pro») never calls it.
export default function WordcraftTool({ onClose, onOpened }: { onClose: () => void; onOpened?: () => void }) {
  const [state, setState] = useState('loading');            // loading | ready | refused | blocked
  const [refusal, setRefusal] = useState('');
  useEffect(() => {
    let alive = true;
    // GET (not HEAD): a refusal carries its reason (not signed in, or no Hashcod Pro) in the JSON body.
    fetch('/apps/wordcraft/', { credentials: 'same-origin', cache: 'no-store' }).then(async response => {
      if (!alive) return;
      if (response.ok) { onOpened?.(); return setState('ready'); }
      if (response.status !== 403) return setState('blocked');
      const body = await response.json().catch(() => ({}));
      setRefusal(refusalText(body.code, 'Hashcod Craft')); setState('refused');
    }).catch(() => alive && setState('blocked'));
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { alive = false; document.body.style.overflow = previous; };
  }, []);
  return createPortal(<div id="d5WordcraftTool" className="hwc-frame-shell" role="dialog" aria-modal="true" aria-label="Hashcod Craft">
    {state === 'ready' && <iframe className="hwc-frame" title="Hashcod Craft" src={APP} sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox" allow="clipboard-read; clipboard-write" />}
    {state === 'loading' && <p className="hwc-frame-note" role="status">Cargando…</p>}
    {state === 'refused' && <p className="hwc-frame-note" role="alert">{refusal}</p>}
    {state === 'blocked' && <p className="hwc-frame-note" role="alert">Hashcod Craft no está disponible en este servidor (falta compilarlo). Revisa el despliegue.</p>}
    <button type="button" className="hwc-frame-close" aria-label="Cerrar" onClick={onClose}>×</button>
  </div>, document.body);
}
