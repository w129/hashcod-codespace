import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './wordcraft-tool.css';

// PdfCraft (github.com/storytold/pdfcraft, MIT OR Apache-2.0): lector y editor de PDF con firma, compilado a WebAssembly y sin cambios
// (pdfcraft-app.php, docs/PDFCRAFT.md). Corre entero en el navegador de la persona: abre los PDF con su propio selector y lo que se guarda
// o exporta se descarga al equipo; nada llega al servidor. A pantalla completa, con la misma forma que Hashcod Craft (WordcraftTool.jsx).
const APP = '/apps/pdfcraft/';

/** Mensaje para cada negativa del servidor (platform-period-lib.php / account-addons-lib.php). */
export function refusalText(code, tool) {
  if (code === 'addon_required' || code === 'subscription_required') return `${tool} viene con Premium+. Activa Premium+ en tu cuenta para usarlo.`;
  return `Inicia la sesión en la plataforma (Entrar Gratis) para usar ${tool}.`;
}

// onOpened: called once, only when the server lets the account open PdfCraft (the RaaS charge, entry.jsx). A refusal never calls it.
export default function PdfcraftTool({ onClose, onOpened }) {
  const [state, setState] = useState<{ kind: string; text?: string }>({ kind: 'loading' });   // loading | ready | refused | blocked
  useEffect(() => {
    let alive = true;
    fetch(APP, { credentials: 'same-origin', cache: 'no-store' }).then(async response => {
      if (!alive) return;
      if (response.ok) { onOpened?.(); return setState({ kind: 'ready' }); }
      const body = await response.json().catch(() => ({}));
      setState(response.status === 403 ? { kind: 'refused', text: refusalText(body.code, 'PdfCraft') } : { kind: 'blocked' });
    }).catch(() => alive && setState({ kind: 'blocked' }));
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { alive = false; document.body.style.overflow = previous; };
  }, []);
  return createPortal(<div id="d5PdfcraftTool" className="hwc-frame-shell" role="dialog" aria-modal="true" aria-label="PdfCraft">
    {state.kind === 'ready' && <iframe className="hwc-frame" title="PdfCraft" src={APP} sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox" allow="clipboard-read; clipboard-write" />}
    {state.kind === 'loading' && <p className="hwc-frame-note" role="status">Cargando PdfCraft…</p>}
    {state.kind === 'refused' && <p className="hwc-frame-note" role="alert">{state.text}</p>}
    {state.kind === 'blocked' && <p className="hwc-frame-note" role="alert">PdfCraft no está disponible en este servidor. Revisa el despliegue.</p>}
    <button type="button" className="hwc-frame-close" aria-label="Cerrar PdfCraft" onClick={onClose}>×</button>
  </div>, document.body);
}
