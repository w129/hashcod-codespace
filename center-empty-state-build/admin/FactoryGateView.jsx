import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { Progress, ProgressIndicator } from '../animate-ui/progress';

// Seguridad > Entrada de la Fábrica HIN. Shows the current rotating code (hin-factory-gate-lib.php): the
// platform's own ML-DSA-87 key signs every 5-minute window and a short code is derived from that real
// signature. Whoever opens the HIN Factory must type this same code into its entry gate before it opens
// (POST /api/hin/gate-check) -- nobody can read it there, only here, as an administrator.

const WINDOW_SECONDS_FALLBACK = 300;

function useGateCode() {
  const [state, setState] = useState({ status: 'loading', code: null, expiresAt: 0, windowSeconds: WINDOW_SECONDS_FALLBACK, error: '' });
  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/factory-gate', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo leer el código.');
      setState({ status: 'ok', code: data.code, expiresAt: data.expiresAt, windowSeconds: data.windowSeconds || WINDOW_SECONDS_FALLBACK, error: '' });
    } catch (e) {
      setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudo leer el código.' }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  return [state, load];
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  const onCopy = async () => {
    try { await navigator.clipboard.writeText(text); } catch { /* clipboard may be unavailable; the code is still on screen */ }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1400);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return <button type="button" className="hadm-btn hfgv-copy" onClick={onCopy} disabled={!text}>{copied ? 'Copiado' : 'Copiar'}</button>;
}

export default function FactoryGateView() {
  const reduce = useReducedMotion();
  const [state, load] = useGateCode();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  // A 1s ticker drives the countdown; when it reaches the server-reported expiry, refetch the real code
  // for the new window instead of guessing one client-side (the code is a signature fingerprint, not
  // derivable without the platform's private key).
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (state.status === 'ok' && now >= state.expiresAt) load();
  }, [now, state.status, state.expiresAt, load]);

  const remaining = Math.max(0, state.expiresAt - now);
  const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
  const ss = String(remaining % 60).padStart(2, '0');
  const pct = state.windowSeconds > 0 ? Math.round((remaining / state.windowSeconds) * 100) : 0;

  return <div className="hadm-sub-stack">
    <section className="hadm-card hadm-sub-card hfgv-card" aria-labelledby="hfgv-h">
      <h2 id="hfgv-h">Entrada de la Fábrica HIN</h2>
      <p className="hadm-note">Código vigente, firmado con la clave ML-DSA-87 (post-cuántica) de la plataforma. Rota cada 5 minutos; pásalo a quien deba entrar a la Fábrica.</p>

      {state.status === 'error' && <p className="hadm-error-text">{state.error}</p>}

      <AnimatePresence mode="wait">
        {state.status !== 'error' && (
          <motion.div key={state.code || 'loading'} className="hfgv-code-wrap"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.2 }}>
            <div className="hfgv-code" aria-live="polite">{state.code || '····-····'}</div>
            <CopyButton text={state.code || ''} />
          </motion.div>
        )}
      </AnimatePresence>

      <div className="hfgv-countdown">
        <Progress value={pct} className="hadm-bar hfgv-bar" aria-label={`Próxima rotación en ${mm}:${ss}`}>
          <ProgressIndicator className="hadm-bar-fill" />
        </Progress>
        <span className="hfgv-countdown-text">próxima rotación en {mm}:{ss}</span>
      </div>

      <p className="hadm-note hfgv-algo">ML-DSA-87 (Dilithium-5) · NIST FIPS 204, categoría de seguridad 5</p>
    </section>
  </div>;
}
