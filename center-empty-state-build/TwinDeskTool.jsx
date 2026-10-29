import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import QRCode from 'qrcode';
import TwinDeskIcon from './TwinDeskIcon';
import './tokenization.css';
import './twindesk-tool.css';

// TwinDesk: connect a phone to this account by scanning a QR code. Today the QR takes the phone to a
// plain landing page (twindesk-pair-page.php) — the Android companion app (twindesk-android/) that will
// claim the code and let the platform actually drive the phone is still being built; this panel sets up
// the account-side pairing infrastructure it will use, and is honest about what works right now.
const POLL_MS = 4000;

async function call(url) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo conectar con la plataforma.');
  return data;
}

function mmss(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function TwinDeskTool({ onClose }) {
  const reduce = useReducedMotion();
  const [state, setState] = useState({ status: 'loading', code: '', pairUrl: '', expiresAt: 0, error: '' });
  const [now, setNow] = useState(Date.now());
  const [qrSrc, setQrSrc] = useState('');
  const pollTimer = useRef(null), alive = useRef(true);

  const issue = useCallback(async () => {
    setState(s => ({ ...s, status: 'loading', error: '' }));
    try {
      const data = await call('/api/twindesk?action=issue');
      if (!alive.current) return;
      setState({ status: 'ready', code: data.code, pairUrl: data.pairUrl, expiresAt: Date.now() + (data.expiresIn || 300) * 1000, error: '' });
    } catch (e) { if (alive.current) setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudo generar el código.' })); }
  }, []);

  useEffect(() => {
    alive.current = true;
    issue();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { alive.current = false; document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [issue, onClose]);

  // QR image (drawn client-side; the code never needs to round-trip through an image server).
  useEffect(() => {
    if (state.status !== 'ready' || !state.pairUrl) { setQrSrc(''); return; }
    let live = true;
    QRCode.toDataURL(state.pairUrl, { width: 220, margin: 1, color: { dark: '#141413', light: '#ffffff' } })
      .then(url => { if (live) setQrSrc(url); }).catch(() => { if (live) setQrSrc(''); });
    return () => { live = false; };
  }, [state.status, state.pairUrl]);

  // Countdown + status poll while a code is active; re-issue automatically once it expires.
  useEffect(() => {
    if (state.status !== 'ready') return undefined;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    pollTimer.current = setInterval(async () => {
      if (Date.now() >= state.expiresAt) { issue(); return; }
      try {
        const data = await call('/api/twindesk?action=status&code=' + encodeURIComponent(state.code));
        if (!alive.current) return;
        if (data.status === 'connected') setState(s => ({ ...s, status: 'connected' }));
        else if (data.status === 'expired') issue();
      } catch { /* a missed poll just tries again next tick */ }
    }, POLL_MS);
    return () => { clearInterval(tick); clearInterval(pollTimer.current); };
  }, [state.status, state.expiresAt, state.code, issue]);

  const remaining = state.status === 'ready' ? (state.expiresAt - now) / 1000 : 0;

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section className="htk-shell htd" role="dialog" aria-modal="true" aria-labelledby="htd-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><TwinDeskIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · TwinDesk</span><h2 id="htd-title">Conectar tu teléfono</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <div className="htd-stage">
        {state.status === 'loading' && <p className="htk-muted htd-note" role="status">Generando código…</p>}
        {state.status === 'error' && <>
          <p className="htk-error htd-note" role="alert">{state.error}</p>
          <button type="button" className="htk-button" onClick={issue}>Reintentar</button>
        </>}
        {state.status === 'ready' && <div className="htd-pair">
          {qrSrc ? <img className="htd-qr" src={qrSrc} alt="Código QR para emparejar tu teléfono" width="220" height="220" /> : <div className="htd-qr htd-qr--placeholder" aria-hidden="true" />}
          <p className="htd-code">{state.code}</p>
          <p className="htk-muted">Escaneá este código con la cámara de tu teléfono. Cambia en {mmss(remaining)} si no se usa.</p>
        </div>}
        {state.status === 'connected' && <div className="htd-pair">
          <p className="htd-connected" role="status">✓ Teléfono conectado</p>
        </div>}
      </div>
      <footer className="htk-footer"><span className="htk-muted">
        Basado en el proyecto <a href="https://github.com/InukaAsith/TwinDesk" target="_blank" rel="noopener noreferrer">TwinDesk</a> (GPL-3.0). La app para Android que recibe el control remoto desde la plataforma todavía está en construcción — por ahora, escanear te lleva a una página que explica el estado y no te deja con un enlace roto.
      </span></footer>
    </motion.section>
  </div>, document.body);
}
