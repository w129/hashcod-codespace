import React, { useEffect, useRef, useState } from 'react';

// OpencriptG dentro del panel de administración: el programa real (opencriptg-web/, modo web) servido por Caddy en /admin/opencriptg/
// solo a administradores (forward_auth → /api/admin/opencriptg-gate). Se muestra tal cual, con su propio diseño, ocupando el área
// de trabajo del panel; el programa pide además su code de acceso. Ver docs/OPENCRIPTG_ADMIN.md.

// El logo original de OpencriptG (opencriptg-web/web/opencriptg-original.svg), rasterizado a 96 px: el SVG pesa 180 KB porque
// lleva un PNG incrustado. Va en data: (la CSP del panel lo permite en img-src) para no depender de /admin/opencriptg/.
const OCG_LOGO = 'data:image/png;base64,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';

export function OpencriptgIcon({ size = 20 }) {
  return <img className="hadm-ocg-logo" src={OCG_LOGO} width={size} height={size} alt="" aria-hidden="true" draggable={false} />;
}

const SRC = '/admin/opencriptg/';

// tool='psot': abre directamente la herramienta PSOT (emitir constancias con códigos), desde Negocio › Constancias.
export default function OpencriptgView({ tool = '' }) {
  const src = SRC + (tool ? `?tool=${encodeURIComponent(tool)}` : '');
  const [state, setState] = useState({ status: 'checking', error: '' });
  const [key, setKey] = useState(0);
  const frame = useRef(null);
  const check = () => {
    setState({ status: 'checking', error: '' });
    fetch(SRC, { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'text/html' } })
      .then(r => {
        if (r.ok) setState({ status: 'ready', error: '' });
        else if (r.status === 403 || r.status === 302) setState({ status: 'error', error: 'Tu sesión de administrador no es válida para OpencriptG. Vuelve a entrar al panel.' });
        else setState({ status: 'error', error: `OpencriptG no responde (HTTP ${r.status}). Puede estar arrancando: inténtalo en unos segundos.` });
      })
      .catch(() => setState({ status: 'error', error: 'No se pudo contactar con OpencriptG.' }));
  };
  useEffect(check, []);
  return <section className="hadm-ocg" aria-label="OpencriptG">
    <header className="hadm-ocg-bar">
      <div className="hadm-ocg-title"><OpencriptgIcon size={18} /><strong>OpencriptG</strong><span>Laboratorio criptográfico · solo administradores</span></div>
      <div className="hadm-ocg-actions">
        <button type="button" className="hadm-ocg-btn" onClick={() => { setKey(k => k + 1); check(); }}>Recargar</button>
        <a className="hadm-ocg-btn" href={src} target="_blank" rel="noopener">Abrir en pestaña nueva</a>
      </div>
    </header>
    <div className="hadm-ocg-body">
      {state.status === 'ready'
        ? <iframe key={key} ref={frame} className="hadm-ocg-frame" src={src} title="OpencriptG" allow="clipboard-read; clipboard-write; microphone" />
        : <div className="hadm-ocg-state" role={state.status === 'error' ? 'alert' : 'status'}>
            {state.status === 'checking' ? <><span className="hadm-ocg-spin" aria-hidden="true" />Conectando con OpencriptG…</> : <><p>{state.error}</p><button type="button" className="hadm-ocg-btn" onClick={check}>Reintentar</button></>}
          </div>}
    </div>
  </section>;
}
