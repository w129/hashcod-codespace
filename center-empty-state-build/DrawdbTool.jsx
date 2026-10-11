import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import DrawdbIcon from './DrawdbIcon';
import './drawdb-tool.css';

// drawDB (drawdb-io/drawdb, AGPL-3.0): the whole editor runs from the platform's own files at /apps/drawdb/ inside this frame.
// Diagrams are stored in the user's browser (IndexedDB); nothing is sent to a server. Source offer: /apps/drawdb/source.tar.gz.
const APP = '/apps/drawdb/editor';

export default function DrawdbTool({ onClose }) {
  const [state, setState] = useState('loading');            // loading | ready | blocked
  const reduce = useReducedMotion();
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    // Probe the entry document first so a missing Pro period or a server without the build shows a clear message instead of a blank frame.
    fetch('/apps/drawdb/', { credentials: 'same-origin', method: 'HEAD' }).then(response => { if (alive.current) setState(response.ok ? 'ready' : response.status === 403 ? 'pro' : 'blocked'); }).catch(() => alive.current && setState('blocked'));
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape' && !event.defaultPrevented) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { alive.current = false; document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section id="d5DrawdbTool" className="htk-shell htk-shell--wide hpx hdd" role="dialog" aria-modal="true" aria-labelledby="hdd-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><DrawdbIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · drawDB</span><h2 id="hdd-title">Diagramas de base de datos</h2></div></div>
        <div className="hdd-actions">
          <a className="htk-button" href={APP} target="_blank" rel="noopener noreferrer">Abrir en pestaña nueva</a>
          <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
        </div>
      </header>
      <div className="hdd-stage">
        {state === 'ready' && <iframe className="hdd-frame" title="drawDB: editor de diagramas de base de datos" src={APP}
          sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-popups allow-forms" allow="clipboard-read; clipboard-write" />}
        {state === 'loading' && <p className="htk-muted hdd-note" role="status">Cargando drawDB…</p>}
        {state === 'pro' && <p className="htk-error hdd-note" role="alert">Tu periodo Pro no está activo.</p>}
        {state === 'blocked' && <p className="htk-error hdd-note" role="alert">drawDB no está disponible en este servidor (falta compilarlo). Revisa el despliegue.</p>}
      </div>
      <footer className="htk-footer"><span className="htk-muted">
        <a href="https://github.com/drawdb-io/drawdb" target="_blank" rel="noopener noreferrer">drawDB</a> (licencia <a href="/apps/drawdb/LICENSE" target="_blank" rel="noopener noreferrer">AGPL-3.0</a>) ·
        {' '}<a href="/apps/drawdb/source.tar.gz">Código fuente de esta versión</a> · Tus diagramas se guardan en este navegador (también puedes exportarlos). Se ejecuta sin conexiones externas.</span></footer>
    </motion.section>
  </div>, document.body);
}
