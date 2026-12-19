import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { Progress, ProgressIndicator } from '../animate-ui/progress';

// Seguridad > Entrada de la Fábrica HIN. Shows the current rotating code (hin-factory-gate-lib.php): the
// platform's own ML-DSA-87 key signs every 5-minute window and a short code is derived from that real
// signature. Whoever opens the HIN Factory must type this same code into its entry gate before it opens
// (POST /api/hin/gate-check) -- nobody can read it there, only here, as an administrator.

const WINDOW_SECONDS_FALLBACK = 300;

// The countdown must track the SERVER's clock, not just the browser's: the admin's device clock can be
// off, and (the actual bug this was built to fix) a backgrounded tab throttles/pauses setInterval, so a
// countdown driven purely by a client-side ticker can sit there showing "still valid" long after the
// window has really rotated server-side -- the admin then hands out a code that's already dead. clockOffset
// (serverNow - client Date.now() at fetch time) corrects for both: "now" is always derived from it, never
// assumed to equal the browser's own clock.
function useGateCode() {
  const [state, setState] = useState({ status: 'loading', code: null, expiresAt: 0, windowSeconds: WINDOW_SECONDS_FALLBACK, clockOffset: 0, error: '' });
  const load = useCallback(async () => {
    try {
      const fetchedAt = Date.now();
      const response = await fetch('/api/admin/factory-gate', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo leer el código.');
      const clockOffset = typeof data.serverNow === 'number' ? data.serverNow - Math.floor(fetchedAt / 1000) : 0;
      setState({ status: 'ok', code: data.code, expiresAt: data.expiresAt, windowSeconds: data.windowSeconds || WINDOW_SECONDS_FALLBACK, clockOffset, error: '' });
    } catch (e) {
      setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudo leer el código.' }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  return [state, load] as const;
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
  const clockOffset = state.clockOffset || 0;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000) + clockOffset);

  // A 1s ticker drives the countdown while the tab is in the foreground; when it reaches the (clock-
  // corrected) server expiry, refetch the real code for the new window instead of guessing one client-side
  // (the code is a signature fingerprint, not derivable without the platform's private key).
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000) + clockOffset), 1000);
    return () => clearInterval(id);
  }, [clockOffset]);

  // The actual bug this fixes: setInterval is throttled or fully paused while the tab is backgrounded (the
  // admin switches away to paste the code elsewhere), so the ticker above can't be trusted to have noticed
  // the window rotating. Recompute "now" the instant the tab is foregrounded again, so a stale/expired code
  // is caught and refreshed immediately instead of only on the next lucky 1s tick.
  useEffect(() => {
    const onForeground = () => { if (document.visibilityState !== 'hidden') setNow(Math.floor(Date.now() / 1000) + clockOffset); };
    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('focus', onForeground);
    return () => { document.removeEventListener('visibilitychange', onForeground); window.removeEventListener('focus', onForeground); };
  }, [clockOffset]);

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
