// Velocidad de internet al lado de «Inicio» (docs/INTERNET_SPEED.md). Adaptación del DownloadSparkline de jalco-ui
// (ui.justinlevine.me, MIT, por Justin Levine): misma geometría (padding 2 + trazo, área con opacidad 0,12, punto final, línea base
// punteada en la media, barras con opacidad creciente) y su tendencia ▲/▼ en verde o rojo; aquí con datos medidos de verdad:
// la velocidad instantánea de la última medición y el historial de mediciones de este navegador (lib/internet-speed.js).
import React from 'react';
import { createPortal } from 'react-dom';
import { formatMbps, measureSpeed, readHistory, speedLabel } from './lib/internet-speed';
import './internet-speed.css';

const LAST_KEY = 'hashcodInternetSpeedLast';
const STALE_MS = 30 * 60 * 1000; // sin una medición en la última media hora, mide sola al entrar

function Sparkline({ values, variant = 'area', width = 88, height = 24, strokeWidth = 1.5, showBaseline = false, zero = false }) {
  const n = values.length;
  if (n === 0) return <svg className="v-speed-chart" viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true" />;
  // zero: la escala parte de 0 (para comparar mediciones entre sí; con el mínimo como base, dos barras parecerían 1 px y todo).
  const max = Math.max(...values, 0.001), min = zero ? 0 : Math.min(...values), range = (max - min) || 1;
  const avg = values.reduce((a, b) => a + b, 0) / n;
  if (variant === 'bar') {
    const pad = 2, gap = 1, dw = width - pad * 2, dh = height - pad * 2;
    const bw = Math.min(14, Math.max(1, (dw - gap * (n - 1)) / n));
    return <svg className="v-speed-chart" viewBox={`0 0 ${width} ${height}`} width={width} height={height} fill="none" aria-hidden="true">
      {values.map((v, i) => {
        const bh = Math.max(1, ((v - min) / range) * dh);
        return <rect key={i} x={pad + i * (bw + gap)} y={pad + dh - bh} width={bw} height={bh} rx={Math.min(bw / 2, 1)} fill="currentColor" opacity={0.7 + 0.3 * (n > 1 ? i / (n - 1) : 1)} />;
      })}
      {showBaseline && <line x1={pad} x2={width - pad} y1={pad + dh - ((avg - min) / range) * dh} y2={pad + dh - ((avg - min) / range) * dh} stroke="currentColor" strokeWidth="0.75" strokeDasharray="3 3" opacity="0.25" />}
    </svg>;
  }
  const pad = 2 + strokeWidth, dw = width - pad * 2, dh = height - pad * 2;
  // Con un solo punto, una línea plana (el original daría NaN).
  const pts = (n === 1 ? [values[0], values[0]] : values).map((v, i, arr) => [pad + (i / (arr.length - 1)) * dw, pad + dh - ((v - min) / range) * dh]);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');
  const bottom = height - pad, [lx, ly] = pts[pts.length - 1];
  return <svg className="v-speed-chart" viewBox={`0 0 ${width} ${height}`} width={width} height={height} fill="none" aria-hidden="true">
    {variant === 'area' && <path d={`${line} L${lx.toFixed(2)} ${bottom} L${pts[0][0].toFixed(2)} ${bottom} Z`} fill="currentColor" opacity="0.12" />}
    {showBaseline && <line x1={pad} x2={width - pad} y1={pad + dh - ((avg - min) / range) * dh} y2={pad + dh - ((avg - min) / range) * dh} stroke="currentColor" strokeWidth="0.75" strokeDasharray="3 3" opacity="0.25" />}
    <path d={line} stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    <circle cx={lx} cy={ly} r={strokeWidth + 0.5} fill="currentColor" />
  </svg>;
}

// Tendencia: la última medición frente a la media de las anteriores (como el DownloadSparkline compara dos mitades).
function Trend({ pct }) {
  if (pct === null) return null;
  const up = pct > 0, flat = Math.abs(pct) < 0.5;
  const text = `${up ? '+' : ''}${pct.toFixed(1)}%`;
  if (flat) return <span className="v-speed-trend">{text}</span>;
  return <span className={`v-speed-trend ${up ? 'is-up' : 'is-down'}`} title="Frente a tus mediciones anteriores">
    <svg viewBox="0 0 10 10" fill="currentColor" aria-hidden="true" style={up ? undefined : { transform: 'rotate(180deg)' }}><path d="M5 1L9 6H1L5 1Z" /></svg>{text}
  </span>;
}

const ago = t => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'ahora';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'short' });
};
const shortDate = t => new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'short' });

function readLast() {
  try { const v = JSON.parse(localStorage.getItem(LAST_KEY) || 'null'); return v && Number.isFinite(v.down) ? v : null; } catch { return null; }
}

export default function InternetSpeed() {
  const [history, setHistory] = React.useState(readHistory);
  const [last, setLast] = React.useState(readLast);
  const [live, setLive] = React.useState(null); // {phase, samples} mientras mide
  const [error, setError] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [online, setOnline] = React.useState(() => navigator.onLine !== false);
  const controller = React.useRef(null), wrap = React.useRef(null), cardRef = React.useRef(null);
  const [pos, setPos] = React.useState(null);

  const run = React.useCallback(async () => {
    if (controller.current) return;
    if (navigator.onLine === false) { setOnline(false); return; }
    const ac = new AbortController(); controller.current = ac;
    setError(''); setLive({ phase: 'ping', samples: [] });
    try {
      const result = await measureSpeed({ signal: ac.signal, onProgress: p => setLive(p) });
      const keep = { t: result.t, down: result.down, up: result.up, ping: result.ping, samples: result.samples.slice(-40) };
      try { localStorage.setItem(LAST_KEY, JSON.stringify(keep)); } catch { /* sin almacenamiento */ }
      setLast(keep); setHistory(readHistory());
      window.dispatchEvent(new CustomEvent('hashcod:internet-speed', { detail: keep }));
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message || 'No se pudo medir.');
    } finally { controller.current = null; setLive(null); }
  }, []);

  // Mide sola al entrar si no hay una medición reciente (cuando la pestaña está visible y la página ya cargó).
  React.useEffect(() => {
    const fresh = last && Date.now() - last.t < STALE_MS;
    let timer;
    if (!fresh) timer = setTimeout(() => { if (document.visibilityState === 'visible') void run(); }, 2500);
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { clearTimeout(timer); controller.current?.abort(); window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // La tarjeta va fija respecto a la ventana: la columna del menú tiene su propio desplazamiento y la cortaría.
  React.useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = wrap.current?.querySelector('.v-speed-pill')?.getBoundingClientRect();
      if (r) setPos({ top: Math.round(r.bottom + 6), left: Math.round(Math.max(8, Math.min(r.left, window.innerWidth - 272))) });
    };
    place();
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);

  React.useEffect(() => {
    if (!open) return undefined;
    const onDoc = e => { if (!wrap.current?.contains(e.target) && !cardRef.current?.contains(e.target)) setOpen(false); };
    const onKey = e => { if (e.key === 'Escape') { setOpen(false); wrap.current?.querySelector('.v-speed-pill')?.focus(); } };
    document.addEventListener('pointerdown', onDoc); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const measuring = Boolean(live);
  const samples = measuring ? live.samples : (last?.samples || []);
  const previous = history.slice(0, -1).map(h => h.down);
  const trendPct = !measuring && last && previous.length ? ((last.down - previous.reduce((a, b) => a + b, 0) / previous.length) / Math.max(previous.reduce((a, b) => a + b, 0) / previous.length, 0.001)) * 100 : null;
  const phaseText = { ping: 'Latencia…', down: 'Bajada…', up: 'Subida…' };
  const current = measuring ? (live.samples.length ? live.samples[live.samples.length - 1] : null) : last?.down;
  const valueText = !online ? 'Sin conexión' : current != null ? formatMbps(current) : error ? 'Sin medir' : 'Midiendo…';
  const recent = history.slice(-14);

  return <div ref={wrap} className={`v-speed${measuring ? ' is-measuring' : ''}`} data-slot="download-sparkline">
    <button type="button" className="v-speed-pill" aria-expanded={open} aria-controls="hashcodInternetSpeedCard"
      aria-label={`Velocidad de internet: ${valueText}${measuring ? ', midiendo' : ''}. Ver detalle`} onClick={() => setOpen(o => !o)}>
      <Sparkline values={samples} variant="area" width={44} height={20} strokeWidth={1.25} />
      <span className="v-speed-side">
        <span className="v-speed-value">{valueText}{measuring && <i className="v-speed-live" aria-hidden="true" />}</span>
        {measuring ? <span className="v-speed-phase">{phaseText[live.phase]}</span> : <Trend pct={trendPct} />}
      </span>
    </button>
    {open && createPortal(<div ref={cardRef} id="hashcodInternetSpeedCard" className="v-speed-card" role="region" aria-label="Velocidad de internet" style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}>
      <div className="v-speed-card-head">
        <strong>Tu internet</strong>
        {last && !measuring && <span className={`v-speed-quality is-${last.down >= 25 ? 'good' : last.down >= 8 ? 'ok' : 'low'}`}>{speedLabel(last.down)}</span>}
      </div>
      <dl className="v-speed-stats">
        <div><dt>Bajada</dt><dd>{last ? formatMbps(last.down) : '—'}</dd></div>
        <div><dt>Subida</dt><dd>{last ? formatMbps(last.up) : '—'}</dd></div>
        <div><dt>Latencia</dt><dd>{last ? `${last.ping} ms` : '—'}</dd></div>
      </dl>
      {recent.length > 1 && <div className="v-speed-history">
        <span className="v-speed-eyebrow">Tus últimas {recent.length} mediciones</span>
        <Sparkline values={recent.map(h => h.down)} variant="bar" width={232} height={36} showBaseline zero />
        <span className="v-speed-range">{shortDate(recent[0].t)} – {shortDate(recent[recent.length - 1].t)}</span>
      </div>}
      {error && <p className="v-speed-error" role="alert">{error}</p>}
      <p className="v-speed-note">{last ? `Medido ${ago(last.t)} contra el servidor de Hashcod.` : 'Se mide contra el servidor de Hashcod.'} El historial queda solo en este navegador.</p>
      <button type="button" className="v-speed-run" onClick={run} disabled={measuring || !online}>{measuring ? `Midiendo ${phaseText[live.phase].toLowerCase()}` : 'Medir de nuevo'}</button>
    </div>, document.body)}
  </div>;
}
