import React, { useEffect, useRef, useState } from 'react';

// OpencriptG dentro del panel de administración: el programa real (opencriptg-web/, modo web) servido por Caddy en /admin/opencriptg/
// solo a administradores (forward_auth → /api/admin/opencriptg-gate). Se muestra tal cual, con su propio diseño, ocupando el área
// de trabajo del panel; el programa pide además su code de acceso. Ver docs/OPENCRIPTG_ADMIN.md.

export function OpencriptgIcon({ size = 20 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4" y="10" width="16" height="11" rx="2.5" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /><path d="M12 14.5v2.5" />
  </svg>;
}

const SRC = '/admin/opencriptg/';

export default function OpencriptgView() {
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
        <a className="hadm-ocg-btn" href={SRC} target="_blank" rel="noopener">Abrir en pestaña nueva</a>
      </div>
    </header>
    <div className="hadm-ocg-body">
      {state.status === 'ready'
        ? <iframe key={key} ref={frame} className="hadm-ocg-frame" src={SRC} title="OpencriptG" allow="clipboard-read; clipboard-write; microphone" />
        : <div className="hadm-ocg-state" role={state.status === 'error' ? 'alert' : 'status'}>
            {state.status === 'checking' ? <><span className="hadm-ocg-spin" aria-hidden="true" />Conectando con OpencriptG…</> : <><p>{state.error}</p><button type="button" className="hadm-ocg-btn" onClick={check}>Reintentar</button></>}
          </div>}
    </div>
  </section>;
}
