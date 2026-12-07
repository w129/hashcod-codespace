import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import JupyterIcon from './JupyterIcon';
import { priceText, raasEntryPriceNote, useRaasPrices } from './raas-prices';
import './jupyter-tool.css';

// Hashcod · Jupyter: JupyterLab in the user's browser (JupyterLite + the Pyodide Python kernel), served by the platform at /jupyter/
// (jupyter-app.php). Notebooks run on the user's own computer, inside the browser; the platform only sends static files.
// Shown full-screen below the platform's floating island, with a slim bar: open in its own tab (hashcodcodespace.dev/jupyter) or close.
const APP = '/jupyter/';
// On a phone JupyterLab's panels leave no room: there the classic one-column notebook interface opens on the welcome notebook.
const startPage = () => (window.matchMedia('(max-width: 760px)').matches ? APP + 'notebooks/index.html?path=Bienvenido.ipynb' : APP + 'lab/index.html');

export default function JupyterTool({ onClose }) {
  const [state, setState] = useState('loading');            // loading | ready | signin | blocked
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    let alive = true;
    fetch(APP + 'lab/index.html', { credentials: 'same-origin', method: 'HEAD', redirect: 'manual' })
      .then(r => { if (alive) setState(r.ok ? 'ready' : r.status === 503 ? 'blocked' : 'signin'); }).catch(() => alive && setState('blocked'));
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape' && !event.defaultPrevented && document.activeElement?.tagName !== 'IFRAME') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => { alive = false; document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, []);
  const price = useRaasPrices()?.['m-jupyter'];
  return createPortal(<div id="d5JupyterTool" className="hjup-shell" role="dialog" aria-modal="true" aria-label="Jupyter MFA">
    <header className="hjup-bar">
      <span className="hjup-title"><JupyterIcon size={20} /><b>Jupyter MFA</b><small>Python en tu navegador · {price ? `${priceText(price.price)} ${raasEntryPriceNote(price)}` : 'Tarifa por entrada'} (RaaS)</small></span>
      <a className="hjup-btn" href={APP} target="_blank" rel="noopener">Abrir en pestaña<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1h5" /></svg></a>
      <button type="button" className="hjup-btn hjup-close" onClick={onClose} aria-label="Cerrar Jupyter MFA">Cerrar</button>
    </header>
    {state === 'ready' && <iframe className="hjup-frame" title="JupyterLab" src={startPage()} allow="clipboard-read; clipboard-write" />}
    {state !== 'ready' && <div className="hjup-note" role={state === 'loading' ? 'status' : 'alert'}>
      <JupyterIcon size={44} />
      <h2>{state === 'loading' ? 'Abriendo Jupyter MFA…' : state === 'signin' ? 'Inicia sesión para usar Jupyter MFA' : 'Jupyter MFA no está disponible'}</h2>
      <p>{state === 'loading' ? 'Cargando JupyterLab.' : state === 'signin' ? 'Jupyter MFA funciona con cualquier acceso activo a la plataforma, gratis o Premium+.' : 'Este servidor no tiene Jupyter compilado. Revisa el despliegue.'}</p>
    </div>}
  </div>, document.body);
}
