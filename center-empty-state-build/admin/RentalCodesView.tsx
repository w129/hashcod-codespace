import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { Progress, ProgressIndicator } from '../animate-ui/progress';

// Usuarios > Códigos de alquiler (and Panel widget). Displays the 3 live 5-minute rotating rental codes
// (5h, 15h, 24h) served by GET /api/admin/rental-codes (rental-codes-lib.php).

const WINDOW_SECONDS_FALLBACK = 300;
const PLAN_ORDER = ['5h', '15h', '24h'];

function useRentalCodes() {
  const [state, setState] = useState({
    status: 'loading',
    codes: null,
    windowStart: 0,
    expiresAt: 0,
    windowSeconds: WINDOW_SECONDS_FALLBACK,
    clockOffset: 0,
    error: '',
  });
  const inFlight = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const fetchedAt = Date.now();
      const response = await fetch('/api/admin/rental-codes', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!mountedRef.current) return;
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok || !data.codes) {
        throw new Error(data.error || 'No se pudieron leer los códigos de alquiler.');
      }
      const clockOffset = typeof data.serverNow === 'number' ? data.serverNow - Math.floor(fetchedAt / 1000) : 0;
      setState({
        status: 'ok',
        codes: data.codes,
        windowStart: Number(data.windowStart || 0),
        expiresAt: Number(data.expiresAt || 0),
        windowSeconds: Number(data.windowSeconds || WINDOW_SECONDS_FALLBACK),
        clockOffset,
        error: '',
      });
    } catch (e) {
      if (!mountedRef.current) return;
      setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudieron leer los códigos de alquiler.' }));
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  return [state, load] as const;
}

function CopyButton({ text, plan }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard may be unavailable; code stays visible */
    }
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className="hadm-btn hrcv-copy"
      onClick={onCopy}
      disabled={!text}
      aria-label={`Copiar código del plan ${plan}`}
    >
      {copied ? 'Copiado' : 'Copiar'}
    </button>
  );
}

function RentalCodesCard({ compact = false, headingId = 'hrcv-h' }) {
  const reduce = useReducedMotion();
  const [state, load] = useRentalCodes();
  const clockOffset = state.clockOffset || 0;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000) + clockOffset);

  useEffect(() => {
    setNow(Math.floor(Date.now() / 1000) + clockOffset);
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000) + clockOffset), 1000);
    return () => clearInterval(id);
  }, [clockOffset]);

  useEffect(() => {
    const onForeground = () => {
      if (document.visibilityState !== 'hidden') {
        const current = Math.floor(Date.now() / 1000) + clockOffset;
        setNow(current);
        if (state.expiresAt > 0 && current >= state.expiresAt) load();
      }
    };
    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('focus', onForeground);
    return () => {
      document.removeEventListener('visibilitychange', onForeground);
      window.removeEventListener('focus', onForeground);
    };
  }, [clockOffset, state.expiresAt, load]);

  useEffect(() => {
    if (state.status === 'ok' && state.expiresAt > 0 && now >= state.expiresAt) {
      load();
    }
  }, [now, state.status, state.expiresAt, load]);

  const remaining = state.expiresAt > 0 ? Math.max(0, state.expiresAt - now) : 0;
  const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
  const ss = String(remaining % 60).padStart(2, '0');
  const pct = state.windowSeconds > 0 ? Math.min(100, Math.max(0, Math.round((remaining / state.windowSeconds) * 100))) : 0;

  return (
    <section
      className={`hadm-card hadm-sub-card hrcv-card${compact ? ' hrcv-card--widget' : ''}`}
      aria-labelledby={headingId}
      data-rental-codes-view={compact ? 'widget' : 'page'}
    >
      <div className="hrcv-head">
        <div>
          <h2 id={headingId}>Códigos de alquiler (5 min)</h2>
          <p className="hadm-note">
            Códigos vigentes y distintos para cada plan por horas (5h, 15h y 24h). Rotan automáticamente cada 5 minutos.
          </p>
        </div>
        <button type="button" className="hadm-btn hrcv-refresh" onClick={load}>
          Actualizar
        </button>
      </div>

      {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error}</p>}

      <div className="hrcv-grid">
        {PLAN_ORDER.map(planId => {
          const entry = state.codes?.[planId];
          const code = entry?.code || '';
          const label = entry?.label || (planId === '5h' ? 'Short Sprint' : planId === '15h' ? 'Recommended' : 'Full Day');
          const price = entry ? `${entry.price} ${entry.currency}` : (planId === '5h' ? '117 US$' : planId === '15h' ? '322 US$' : '467 US$');
          return (
            <article key={planId} className={`hrcv-plan${planId === '15h' ? ' hrcv-plan--featured' : ''}`} data-rental-plan-card={planId}>
              <div className="hrcv-plan-meta">
                <span className="hrcv-plan-badge">{planId}</span>
                <span className="hrcv-plan-label">{label}</span>
                <span className="hrcv-plan-price">{price}</span>
              </div>
              <AnimatePresence mode="wait">
                <motion.div
                  key={code || 'loading'}
                  className="hrcv-code-row"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduce ? 0 : 0.18 }}
                >
                  <div className="hrcv-code" data-rental-code={planId} aria-live="polite">
                    {code || '····-····'}
                  </div>
                  <CopyButton text={code} plan={planId} />
                </motion.div>
              </AnimatePresence>
            </article>
          );
        })}
      </div>

      <div className="hrcv-countdown">
        <Progress value={pct} className="hadm-bar hrcv-bar" aria-label={`Próxima rotación en ${mm}:${ss}`}>
          <ProgressIndicator className="hadm-bar-fill" />
        </Progress>
        <span className="hrcv-countdown-text" data-rental-countdown="1">
          próxima rotación en {mm}:{ss}
        </span>
      </div>
    </section>
  );
}

export function RentalCodesWidget() {
  return <RentalCodesCard compact headingId="hrcv-widget-h" />;
}

export default function RentalCodesView() {
  return (
    <div className="hadm-sub-stack">
      <RentalCodesCard headingId="hrcv-page-h" />
    </div>
  );
}
