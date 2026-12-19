import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion, AnimatePresence } from 'motion/react';
import HashcodLogo from './HashcodLogo';
import MiniredCloud from './MiniredCloud';
import { LOGO_PATH, LOGO_HEIGHT } from './hashcod-logo-path';
import './tokenization.css';
import './request-flowchart.css';
import './hin-factory.css';

/* ─────────────────────────────────────────────────────────
 * HIN FACTORY — build a mini neural network and its card on
 * the same dotted editor canvas as RequestFlowchart.tsx: five
 * draggable step cards (Configurar → Generar → Entrenar →
 * Tarjeta → Publicar), joined by connectors. Everything here
 * runs in the browser; nothing is uploaded. The node-count/
 * region math matches NEURAL_ROADMAP.md 1.8 (plane triangulated
 * graph: 2*mrn-5 interior regions, mrn in 3..13). This is a real,
 * functional client-side builder: it does not call hin-lib.php or
 * persist anything server-side, but the card/JSON preview is live
 * and "Descargar .hin.json" produces a real file.
 * ───────────────────────────────────────────────────────── */

const BLACK = '#141413';
const AMBER = '#f09a2f';
const BLUE = '#2f6fed';
const PURPLE = '#881280';
const GREEN = '#16a34a';
const mix = (hue, pct, base = 'var(--hfc-surface)') => `color-mix(in srgb, ${hue} ${pct}%, ${base})`;

const PAD_Y = 24;
const ROW_GAP = 56;
const PILL_OFFSET = 30;
const EST_H = { config: 150, build: 92, train: 150, card: 290, publish: 150 };

const NODES = [
  { id: 'config', row: 0, x: 0.5, w: 320, kind: { label: 'Configurar', hue: BLACK } },
  { id: 'build', row: 1, x: 0.5, w: 300, kind: { label: 'Generar', hue: AMBER } },
  { id: 'train', row: 2, x: 0.5, w: 320, kind: { label: 'Entrenar', hue: BLUE } },
  { id: 'card', row: 3, x: 0.5, w: 362, kind: { label: 'Tarjeta', hue: PURPLE } },
  { id: 'publish', row: 4, x: 0.5, w: 320, kind: { label: 'Publicar', hue: GREEN } },
];

function regionsFor(mrn) { return 2 * mrn - 5; } // NEURAL_ROADMAP.md 1.8

function nodeIdsFor(mrn) { return Array.from({ length: mrn }, (_, i) => 'N' + i); }

/* ── small icons ── */
function Handle() {
  return <svg className="hhf-handle" width="10" height="16" viewBox="0 0 10 16" aria-hidden="true">
    {[3, 8, 13].flatMap(y => [<circle key={`l${y}`} cx="3" cy={y} r="1.1" fill="currentColor" />, <circle key={`r${y}`} cx="7.5" cy={y} r="1.1" fill="currentColor" />])}
  </svg>;
}
function FolderIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M 4 4 C 2.9057453 4 2 4.9057453 2 6 L 2 18 C 2 19.094255 2.9057453 20 4 20 L 20 20 C 21.094255 20 22 19.094255 22 18 L 22 8 C 22 6.9057453 21.094255 6 20 6 L 12 6 L 10 4 L 4 4 z M 4 6 L 9.171875 6 L 11.171875 8 L 20 8 L 20 18 L 4 18 L 4 6 z" fill="currentColor" /></svg>;
}
function DownloadIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 19h16" /></svg>;
}
function SignIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z" /><path d="m14 7 3 3" /></svg>;
}
function DilithiumIcon() {
  return <svg width="14" height="14" viewBox="0 0 50 50" fill="currentColor" aria-hidden="true">
    <path d="M 13.1875 1 C 10.386719 1 7.449219 2.835938 4.78125 6.21875 C 2.113281 9.601563 0 14.6875 0 21.5 C 0 24.792969 1.023438 28.441406 2.96875 31.46875 C 3.300781 31.984375 3.730469 32.460938 4.125 32.9375 C 2.117188 35.464844 0.53125 37.34375 0.53125 37.34375 C -0.21875 38.15625 -0.171875 39.421875 0.640625 40.171875 C 1.453125 40.921875 2.71875 40.875 3.46875 40.0625 C 3.46875 40.0625 5.09375 38.179688 7.15625 35.59375 C 8.558594 36.441406 10.132813 37 11.90625 37 C 15.34375 37 18.460938 35.351563 21.125 33.09375 C 21.429688 32.835938 21.675781 32.492188 21.96875 32.21875 C 22.738281 32.640625 23.566406 33 24.5 33 C 26.417969 33 28.03125 32.078125 29.34375 30.96875 C 30.65625 29.859375 31.742188 28.488281 32.71875 27.1875 C 33.28125 26.4375 33.6875 25.871094 34.15625 25.21875 C 34.097656 26.082031 34.027344 26.957031 34.03125 27.75 C 34.03125 28.199219 34.046875 28.617188 34.1875 29.15625 C 34.257813 29.425781 34.332031 29.75 34.65625 30.15625 C 34.980469 30.5625 35.730469 31 36.40625 31 C 38.039063 31 39.199219 30.054688 40.09375 29.15625 C 40.988281 28.257813 41.753906 27.257813 42.5625 26.3125 C 44.179688 24.425781 45.695313 23 48 23 C 48.722656 23.011719 49.390625 22.632813 49.753906 22.007813 C 50.121094 21.386719 50.121094 20.613281 49.753906 19.992188 C 49.390625 19.367188 48.722656 18.988281 48 19 C 44.003906 19 41.339844 21.574219 39.53125 23.6875 C 38.980469 24.328125 38.59375 24.792969 38.15625 25.3125 C 38.160156 25.238281 38.152344 25.199219 38.15625 25.125 C 38.21875 24.101563 38.292969 23.039063 38.1875 22.03125 C 38.136719 21.527344 38.066406 21.046875 37.75 20.4375 C 37.433594 19.828125 36.496094 19 35.5 19 C 34.417969 19 33.820313 19.519531 33.34375 19.9375 C 32.867188 20.355469 32.464844 20.828125 32.0625 21.34375 C 31.253906 22.375 30.429688 23.613281 29.53125 24.8125 C 28.632813 26.011719 27.65625 27.140625 26.75 27.90625 C 26.148438 28.414063 25.714844 28.472656 25.25 28.625 C 26.15625 27.441406 27.003906 26.238281 27.71875 25 C 29.40625 22.078125 30.558594 19.179688 30.84375 16.65625 C 30.988281 15.394531 30.957031 14.167969 30.34375 13 C 29.730469 11.832031 28.28125 11 26.90625 11 C 24.261719 11 22.003906 12.691406 20.4375 15 C 18.871094 17.308594 17.90625 20.378906 17.90625 23.8125 C 17.90625 25.847656 18.371094 27.722656 19.21875 29.34375 C 18.992188 29.554688 18.796875 29.835938 18.5625 30.03125 C 16.355469 31.898438 14.019531 33 11.90625 33 C 11.078125 33 10.296875 32.746094 9.5625 32.375 C 10.300781 31.371094 10.890625 30.699219 11.65625 29.5625 C 15.753906 23.457031 20 15.640625 20 8.1875 C 20 7.296875 19.90625 5.6875 18.96875 4.0625 C 18.03125 2.4375 15.964844 1 13.1875 1 Z M 13.1875 5 C 14.8125 5 15.171875 5.4375 15.53125 6.0625 C 15.890625 6.6875 16 7.679688 16 8.1875 C 16 14.035156 12.246094 21.492188 8.34375 27.3125 C 7.71875 28.246094 7.234375 28.785156 6.625 29.625 C 6.539063 29.5 6.429688 29.445313 6.34375 29.3125 C 4.863281 27.015625 4 23.90625 4 21.5 C 4 15.511719 5.832031 11.355469 7.9375 8.6875 C 10.042969 6.019531 12.6875 5 13.1875 5 Z M 26.8125 15.03125 C 26.847656 15.15625 26.957031 15.511719 26.875 16.21875 C 26.691406 17.820313 25.769531 20.421875 24.28125 23 C 23.679688 24.042969 22.941406 25.0625 22.1875 26.0625 C 22.019531 25.382813 21.90625 24.621094 21.90625 23.8125 C 21.90625 21.144531 22.691406 18.785156 23.75 17.21875 C 24.777344 15.703125 25.960938 15.070313 26.8125 15.03125 Z M 0 43 L 0 47 L 50 47 L 50 43 Z" />
  </svg>;
}
function PackageIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m21 8-9-5-9 5 9 5 9-5Z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" />
  </svg>;
}
function ShieldLockIcon({ size = 28 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 21.5s7.5-3.7 7.5-9.5V5.3L12 2.5 4.5 5.3V12c0 5.8 7.5 9.5 7.5 9.5Z" />
    <rect x="9" y="11.3" width="6" height="4.7" rx="1" /><path d="M10.3 11.3V9.8a1.7 1.7 0 0 1 3.4 0v1.5" />
  </svg>;
}
function PruneIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2v6M12 16v6M4.93 4.93l4.24 4.24M14.83 14.83l4.24 4.24M2 12h6M16 12h6M4.93 19.07l4.24-4.24M14.83 9.17l4.24-4.24" />
  </svg>;
}
function TrendIcon({ down }) {
  return <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {down ? <path d="m18 6-8.5 8.5L6 11M6 6v9h9" /> : <path d="m6 18 8.5-8.5L18 13M18 18V9H9" />}
  </svg>;
}

const xmlEscape = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * The card's QR is drawn with the platform's own QR engine (VectorVisionStudio.generateQrSvg,
 * components/vector-vision.js), reused rather than adding a second QR library. That script isn't loaded
 * on this screen by default, so it is fetched on first use, same global every other page that already has
 * it gets.
 */
let vectorVisionLoad = null;
function loadVectorVision() {
  if (typeof window !== 'undefined' && window.VectorVisionStudio?.generateQrSvg) return Promise.resolve(window.VectorVisionStudio);
  if (vectorVisionLoad) return vectorVisionLoad;
  vectorVisionLoad = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src*="vector-vision.js"]');
    const onReady = () => (window.VectorVisionStudio?.generateQrSvg ? resolve(window.VectorVisionStudio) : reject(new Error('vector_vision_unavailable')));
    if (existing) { existing.addEventListener('load', onReady, { once: true }); existing.addEventListener('error', () => reject(new Error('vector_vision_load_failed')), { once: true }); return; }
    const script = document.createElement('script');
    script.src = '/components/vector-vision.js';
    script.addEventListener('load', onReady, { once: true });
    script.addEventListener('error', () => reject(new Error('vector_vision_load_failed')), { once: true });
    document.head.appendChild(script);
  });
  return vectorVisionLoad;
}

/**
 * The QR payload is a short verification URL (an id lookup), never the raw ML-DSA-87 signature: a real
 * Dilithium signature is ~4627 bytes (~6.2KB base64), far past what a scannable QR can hold. Scanning the
 * URL hits /api/hin/activate-card, which re-verifies the full signature server-side and activates it.
 */
async function buildSignedCardSvg({ mrn, Y, steps, status, regions, nodeIds, id, verifyUrl }) {
  const W = 342, H = 216, PAD = 16;
  const nodesInline = nodeIds.length <= 9 ? nodeIds.join(', ') : nodeIds.slice(0, 5).join(', ') + ', …, ' + nodeIds[nodeIds.length - 1];
  const logoH = 15;
  const logoScale = logoH / LOGO_HEIGHT;

  let qrGroup = '';
  const qrTarget = 58;
  const qrX = W - PAD - qrTarget, qrY = H - PAD - qrTarget - 11;
  const engine = await loadVectorVision();
  const raw = engine.generateQrSvg(verifyUrl);
  const sizeMatch = raw.match(/width="(\d+(?:\.\d+)?)"/);
  const qrSize = sizeMatch ? Number(sizeMatch[1]) : 0;
  const inner = raw.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  if (qrSize > 0) qrGroup = `<g transform="translate(${qrX},${qrY}) scale(${qrTarget / qrSize})">${inner}</g>`;

  const codeLines = [
    `<tspan fill="#9aa0ab" font-style="italic">// HIN ${mrn}mrn ${Y.toFixed(1)}Ymrn</tspan>`,
    `<tspan fill="#2f6fed">hin</tspan>.<tspan fill="#2f6fed">nodes</tspan>(${xmlEscape(nodesInline)});`,
    `<tspan fill="#9aa0ab" font-style="italic">// ${steps} pasos · ${regions} regiones</tspan>`,
    `<tspan fill="#2f6fed">hin</tspan>.<tspan fill="#2f6fed">status</tspan>(<tspan fill="#c2693f">'${xmlEscape(status)}'</tspan>);`,
  ];
  const codeY0 = PAD + logoH + 20;
  const codeLineH = 16;
  const codeText = codeLines.map((line, i) => `<text x="${PAD}" y="${codeY0 + i * codeLineH}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="10.5">${line}</text>`).join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Tarjeta HIN firmada con ML-DSA-87">
<title>HIN ${mrn}mrn ${Y.toFixed(1)}Ymrn -- firmada ML-DSA-87</title>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="16" fill="#ffffff" stroke="#e2e8f0" />
<g transform="translate(${PAD},${PAD}) scale(${logoScale})" fill="#0f172a"><path d="${LOGO_PATH}" fill-rule="evenodd" /></g>
<rect x="${W - PAD - 34}" y="${PAD - 2}" width="34" height="18" rx="9" fill="#f1f5f9" />
<text x="${W - PAD - 17}" y="${PAD + 10.5}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10" font-weight="700" letter-spacing="0.4" fill="#0f172a">HIN</text>
${codeText}
${qrGroup}
<text x="${PAD}" y="${H - PAD - 16}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="8.5" fill="#16a34a">ML-DSA-87 (Dilithium-5) &#183; firmado</text>
<text x="${PAD}" y="${H - PAD - 4}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="8.5" fill="#94a3b8">id ${xmlEscape(id)}</text>
</svg>`;
}

/* ── node bodies ── */
function ConfigBody({ mrn, setMrn, Y, setY }) {
  return <div className="hhf-body" data-ui>
    <div className="hhf-row"><Handle /><span className="hhf-label">mrn (nodos)</span><span className="hhf-val">{mrn}</span></div>
    <input data-ui type="range" min="3" max="13" step="1" value={mrn} onChange={e => setMrn(Number(e.target.value))} />
    <div className="hhf-row"><Handle /><span className="hhf-label">Ymrn (velocidad)</span><span className="hhf-val">{Y.toFixed(1)}</span></div>
    <input data-ui type="range" min="0.1" max="2" step="0.1" value={Y} onChange={e => setY(Number(e.target.value))} />
  </div>;
}
function BuildBody({ mrn, Y, regions }) {
  return <div className="hhf-body">
    <p className="hhf-mono"><span className="hhf-c">// motor: hin-lib.php (2·mrn−5 regiones)</span></p>
    <p className="hhf-mono"><span className="hhf-k">HIN</span> {mrn}mrn {Y.toFixed(1)}Ymrn <span className="hhf-c">→ {regions} regiones</span></p>
  </div>;
}
const PRUNE_TECHNIQUES = [
  { id: 'none', label: 'Ninguna' },
  { id: 'obd', label: 'OBD' },
  { id: 'obs', label: 'OBS' },
];

function TechniqueSegment({ value, onChange }) {
  return <div className="hhf-seg" data-ui role="radiogroup" aria-label="Técnica de aprendizaje">
    {PRUNE_TECHNIQUES.map(o => {
      const active = value === o.id;
      return <button key={o.id} type="button" data-ui role="radio" aria-checked={active} className={`hhf-seg-btn${active ? ' is-active' : ''}`} onClick={() => onChange(o.id)}>
        {active && <motion.span className="hhf-seg-highlight" layoutId="hhf-seg-highlight" transition={{ type: 'spring', stiffness: 500, damping: 34 }} />}
        <span className="hhf-seg-label">{o.label}</span>
      </button>;
    })}
  </div>;
}

function LossPill({ label, value, tone }: { label: string; value: any; tone?: string }) {
  return <div className={`hhf-loss-pill${tone ? ` hhf-loss-pill--${tone}` : ''}`}>
    <span className="hhf-loss-pill-label">{label}</span>
    <span className="hhf-loss-pill-val">{value.toFixed(3)}</span>
  </div>;
}

function TrainBody({ steps, setSteps, status, setStatus, technique, setTechnique, sparsity, setSparsity, training, trainResult, trainError, onTrainPrune }) {
  const pruned = technique !== 'none';
  const trainedTone = trainResult && trainResult.lossTrained < trainResult.lossBefore ? 'good' : 'warn';
  const prunedWorse = trainResult && trainResult.removedCount > 0 && trainResult.lossPruned > trainResult.lossTrained * 1.08;
  return <div className="hhf-body" data-ui>
    <label className="hhf-field"><span>Pasos entrenados</span><input data-ui type="number" min="0" value={steps} onChange={e => setSteps(Math.max(0, Number(e.target.value) || 0))} /></label>
    <label className="hhf-field"><span>Estado</span>
      <select data-ui value={status} onChange={e => setStatus(e.target.value)}>
        <option value="activo">activo</option>
        <option value="entrenando">entrenando</option>
        <option value="sin entrenar">sin entrenar</option>
      </select>
    </label>

    <div className="hhf-obs-panel">
      <div className="hhf-obs-head">
        <span className="hhf-obs-title">Técnica de aprendizaje</span>
        <span className="hhf-obs-sub">poda de segundo orden sobre el Hessiano real</span>
      </div>
      <TechniqueSegment value={technique} onChange={setTechnique} />
      <AnimatePresence initial={false}>
        {pruned && (
          <motion.label className="hhf-field hhf-obs-sparsity" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }}>
            <span>Dispersión objetivo · {Math.round(sparsity * 100)}%</span>
            <input data-ui type="range" min="0.05" max="0.7" step="0.05" value={sparsity} onChange={e => setSparsity(Number(e.target.value))} />
          </motion.label>
        )}
      </AnimatePresence>

      <button data-ui type="button" className="hhf-download hhf-train-btn" onClick={onTrainPrune} disabled={training}>
        <PruneIcon /> {training ? 'Entrenando…' : pruned ? `Entrenar y podar (${technique.toUpperCase()})` : 'Entrenar'}
      </button>
      {trainError && <p className="hhf-sign-error">{trainError}</p>}

      <AnimatePresence>
        {trainResult && (
          <motion.div className="hhf-obs-result" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            <div className="hhf-obs-stat">
              <span className="hhf-obs-stat-num">{trainResult.paramCount - trainResult.removedCount}</span>
              <span className="hhf-obs-stat-label">de {trainResult.paramCount} parámetros activos{trainResult.removedCount > 0 ? ` · ${Math.round(trainResult.sparsity * 100)}% podado` : ''}</span>
            </div>
            <div className="hhf-loss-row">
              <LossPill label="inicial" value={trainResult.lossBefore} />
              <span className="hhf-loss-arrow"><TrendIcon down /></span>
              <LossPill label="entrenada" value={trainResult.lossTrained} tone={trainedTone} />
              {trainResult.removedCount > 0 && <>
                <span className="hhf-loss-arrow"><TrendIcon down={!prunedWorse} /></span>
                <LossPill label="podada" value={trainResult.lossPruned} tone={prunedWorse ? 'warn' : 'good'} />
              </>}
            </div>
            {trainResult.removedLabels?.length > 0 && (
              <p className="hhf-obs-removed">Removidos ({trainResult.technique.toUpperCase()}): {trainResult.removedLabels.join(', ')}</p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  </div>;
}
function CardBody({ mrn, Y, steps, status, regions }) {
  const nodeIds = nodeIdsFor(mrn);
  const nodesInline = nodeIds.length <= 9 ? nodeIds.join(', ') : nodeIds.slice(0, 5).join(', ') + ', …, ' + nodeIds[nodeIds.length - 1];
  return <div className="hhf-cardwrap">
    <div className="hhf-card">
      <div className="hhf-card-top"><HashcodLogo className="hhf-card-logo" /><span className="hhf-card-badge">HIN</span></div>
      <div className="hhf-card-code">
        <div><span className="hhf-c">// HIN {mrn}mrn {Y.toFixed(1)}Ymrn</span></div>
        <div><span className="hhf-call">hin</span>.<span className="hhf-call">nodes</span>({nodesInline});</div>
        <div className="hhf-mt"><span className="hhf-c">// {steps} pasos · {regions} regiones</span></div>
        <div><span className="hhf-call">hin</span>.<span className="hhf-call">status</span>(<span className="hhf-str">'{status}'</span>);</div>
      </div>
    </div>
  </div>;
}
function PublishBody({ mrn, Y, steps, status, regions, nodeIds, signing, signResult, signError, onSignCard, onDownloadSignedSvg, exportingPackage, exportPackageError, onExportPackage, hasTrainedState }) {
  return <div className="hhf-body">
    <p className="hhf-mono hhf-small"><span className="hhf-k">{'{'}</span></p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"name"</span>: <span className="hhf-str">"HIN {mrn}mrn {Y.toFixed(1)}Ymrn"</span>,</p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"regions_count"</span>: <span className="hhf-num">{regions}</span>,</p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"steps"</span>: <span className="hhf-num">{steps}</span>, <span className="hhf-k">"status"</span>: <span className="hhf-str">"{status}"</span></p>
    <p className="hhf-mono hhf-small"><span className="hhf-k">{'}'}</span></p>
    <div className="hhf-sign">
      <button data-ui type="button" className="hhf-download hhf-export-package-btn" onClick={onExportPackage} disabled={exportingPackage}>
        <PackageIcon /> {exportingPackage ? 'Generando paquete…' : 'Exportar paquete (.zip)'}
      </button>
      <p className="hhf-note hhf-note--inline">Un solo .zip firmado (ML-DSA-87): card.svg + hin-package.json con header, manifiesto, grafo/IR, metadatos de tensores, pesos, cuantización, requisitos de runtime, firma y hash de integridad.</p>
      <p className={`hhf-note hhf-note--inline ${hasTrainedState ? 'hhf-note--good' : 'hhf-note--warn'}`}>
        {hasTrainedState
          ? 'Incluye los pesos realmente entrenados/podados del paso Entrenar.'
          : 'Sin entrenar: pesos de fábrica (w=1, v=0.1 por región, b=0) — esa configuración nunca puede dar p < 0.5. Entrena la red primero (paso Entrenar) para exportar una red que realmente clasifique.'}
      </p>
      {exportPackageError && <p className="hhf-sign-error">{exportPackageError}</p>}
    </div>
    <div className="hhf-sign">
      <button data-ui type="button" className="hhf-download hhf-sign-btn" onClick={onSignCard} disabled={signing}>
        <DilithiumIcon /> {signing ? 'Firmando…' : 'Firmar tarjeta (ML-DSA-87)'}
      </button>
      {signError && <p className="hhf-sign-error">{signError}</p>}
      {signResult && <>
        <p className="hhf-sign-ok">Firmada · id {signResult.id.slice(0, 12)}… · lista para activarse al escanear el QR.</p>
        <button data-ui type="button" className="hhf-download hhf-download-signed" onClick={onDownloadSignedSvg}><DownloadIcon /> Descargar tarjeta firmada (SVG + QR)</button>
      </>}
    </div>
  </div>;
}

/* ── the canvas: same dragging/connector mechanics as RequestFlowchart's FlowCanvas ── */
function FactoryCanvas({ state }) {
  const canvasRef = useRef(null);
  const nodeRefs = useRef(new Map());
  const [width, setWidth] = useState(0);
  const [heights, setHeights] = useState(EST_H);
  const [active, setActive] = useState(null);
  const [offsets, setOffsets] = useState({});
  const [panning, setPanning] = useState(false);
  const drag = useRef(null);
  const pan = useRef(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const measure = () => {
      setWidth(canvas.clientWidth);
      setHeights(prev => {
        const next = { ...prev };
        let changed = false;
        nodeRefs.current.forEach((el, id) => {
          const h = el.offsetHeight;
          if (h && Math.abs(h - (next[id] ?? 0)) > 0.5) { next[id] = h; changed = true; }
        });
        return changed ? next : prev;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    nodeRefs.current.forEach(el => observer.observe(el));
    return () => observer.disconnect();
  });

  const rows = [...new Set(NODES.map(n => n.row))].sort((a, b) => a - b);
  const rowH = rows.map(r => Math.max(...NODES.filter(n => n.row === r).map(n => heights[n.id] ?? 90)));
  const rowY = [];
  rows.forEach((_, i) => { rowY[i] = i === 0 ? PAD_Y : rowY[i - 1] + rowH[i - 1] + ROW_GAP; });
  const canvasH = rowY[rows.length - 1] + rowH[rows.length - 1] + PAD_Y;
  const cw = width || 480;

  const place = n => {
    const w = Math.min(n.w, cw * 0.92);
    const off = offsets[n.id];
    return { w, cx: n.x * cw + (off?.dx ?? 0), top: rowY[rows.indexOf(n.row)] + (off?.dy ?? 0) };
  };
  const anchors = n => {
    const { cx, top } = place(n);
    return { top: { x: cx, y: top + (n.kind ? PILL_OFFSET : 0) }, bottom: { x: cx, y: top + (heights[n.id] ?? 90) } };
  };
  const edges = NODES.slice(1).map((n, i) => ({ from: NODES[i].id, to: n.id }));
  const bezier = edge => {
    const from = anchors(NODES.find(n => n.id === edge.from)).bottom;
    const to = anchors(NODES.find(n => n.id === edge.to)).top;
    const k = Math.min(Math.max(Math.abs(to.y - from.y) * 0.55, 24), 84);
    return `M ${from.x} ${from.y} C ${from.x} ${from.y + k}, ${to.x} ${to.y - k}, ${to.x} ${to.y}`;
  };

  const onPointerDown = node => event => {
    if (event.target.closest('[data-ui]')) return;
    const off = offsets[node.id];
    drag.current = { id: node.id, startX: event.clientX, startY: event.clientY, baseDx: off?.dx ?? 0, baseDy: off?.dy ?? 0, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = node => event => {
    const d = drag.current;
    if (!d || d.id !== node.id) return;
    const dx = d.baseDx + event.clientX - d.startX;
    const dy = d.baseDy + event.clientY - d.startY;
    if (!d.moved && Math.hypot(dx - d.baseDx, dy - d.baseDy) < 3) return;
    d.moved = true;
    const { w } = place(node);
    const h = heights[node.id] ?? 90;
    const baseCx = node.x * cw;
    const baseTop = rowY[rows.indexOf(node.row)];
    const cx = Math.min(Math.max(baseCx + dx, w / 2 + 8), cw - w / 2 - 8);
    const top = Math.min(Math.max(baseTop + dy, 8), canvasH - h - 8);
    setOffsets(current => ({ ...current, [node.id]: { dx: cx - baseCx, dy: top - baseTop } }));
  };
  const onPointerUp = node => () => {
    const d = drag.current;
    if (d?.id === node.id) { if (d.moved) setTimeout(() => { drag.current = null; }, 0); else drag.current = null; }
  };
  const wasDragged = () => drag.current?.moved === true;
  const lit = edge => active === edge.from || active === edge.to;

  // Panning: drag the empty canvas background (not a node) to scroll the wrap sideways/down,
  // so content past the visible viewport is reachable with the mouse, not just the scrollbar.
  const onCanvasPointerDown = event => {
    if (event.target !== event.currentTarget) return;
    const wrap = canvasRef.current?.closest('.hhf-canvas-wrap');
    if (!wrap) return;
    pan.current = { startX: event.clientX, startY: event.clientY, scrollLeft: wrap.scrollLeft, scrollTop: wrap.scrollTop };
    event.currentTarget.setPointerCapture(event.pointerId);
    setPanning(true);
  };
  const onCanvasPointerMove = event => {
    const p = pan.current;
    if (!p) return;
    const wrap = canvasRef.current?.closest('.hhf-canvas-wrap');
    if (!wrap) return;
    wrap.scrollLeft = p.scrollLeft - (event.clientX - p.startX);
    wrap.scrollTop = p.scrollTop - (event.clientY - p.startY);
  };
  const onCanvasPointerUp = () => { pan.current = null; setPanning(false); };

  const BODIES = {
    config: <ConfigBody mrn={state.mrn} setMrn={state.setMrn} Y={state.Y} setY={state.setY} />,
    build: <BuildBody mrn={state.mrn} Y={state.Y} regions={state.regions} />,
    train: <TrainBody steps={state.steps} setSteps={state.setSteps} status={state.status} setStatus={state.setStatus}
      technique={state.technique} setTechnique={state.setTechnique} sparsity={state.sparsity} setSparsity={state.setSparsity}
      training={state.training} trainResult={state.trainResult} trainError={state.trainError} onTrainPrune={state.onTrainPrune} />,
    card: <CardBody mrn={state.mrn} Y={state.Y} steps={state.steps} status={state.status} regions={state.regions} />,
    publish: <PublishBody mrn={state.mrn} Y={state.Y} steps={state.steps} status={state.status} regions={state.regions} nodeIds={state.nodeIds}
      signing={state.signing} signResult={state.signResult} signError={state.signError} onSignCard={state.onSignCard} onDownloadSignedSvg={state.onDownloadSignedSvg}
      exportingPackage={state.exportingPackage} exportPackageError={state.exportPackageError} onExportPackage={state.onExportPackage} hasTrainedState={!!state.trainResult?.state} />,
  };

  return <div ref={canvasRef} className={`hfc-canvas hhf-canvas${panning ? ' is-panning' : ''}`} style={{ height: canvasH }}
    onPointerDown={onCanvasPointerDown} onPointerMove={onCanvasPointerMove} onPointerUp={onCanvasPointerUp}>
    <svg width={cw} height={canvasH} className="hfc-edges" aria-hidden="true">
      {edges.map(edge => <path key={`${edge.from}-${edge.to}`} d={bezier(edge)} fill="none" stroke={lit(edge) ? 'var(--hfc-accent)' : 'var(--hfc-line-strong)'} strokeWidth="1.25" className="hfc-edge" />)}
    </svg>
    {NODES.map(node => {
      const { w, cx, top } = place(node);
      const isActive = active === node.id;
      return <div key={node.id} ref={el => { if (el) nodeRefs.current.set(node.id, el); else nodeRefs.current.delete(node.id); }}
        onPointerDown={onPointerDown(node)} onPointerMove={onPointerMove(node)} onPointerUp={onPointerUp(node)}
        className="hfc-node" style={{ left: cx, top, width: w, zIndex: drag.current?.id === node.id ? 2 : 1 }}>
        {node.kind && <span className="hfc-pill" style={{ background: mix(node.kind.hue, 14, 'var(--hfc-page)'), color: mix(node.kind.hue, 80, 'var(--hfc-ink)') }}>{node.kind.label}</span>}
        <div className={`hfc-card hhf-stepcard${isActive ? ' is-active' : ''}`} onClick={() => { if (wasDragged()) return; setActive(isActive ? null : node.id); }}>
          {BODIES[node.id]}
        </div>
      </div>;
    })}
  </div>;
}

/* ── entry gate: blocks the Factory behind a rotating post-quantum-derived code ──
 * The admin "Seguridad" view (GET /api/admin/factory-gate) signs the current 5-minute window with the
 * platform's own ML-DSA-87 key and shows the resulting code; whoever opens the Factory must type that
 * same code here (POST /api/hin/gate-check) before the tool itself ever renders. Nothing about the real
 * code is ever sent to this screen -- the server only ever answers true/false. */
const HHF_GATE_SESSION_KEY = 'hhf-gate-unlocked-v1';
const hhfGateUnlockedThisSession = () => { try { return sessionStorage.getItem(HHF_GATE_SESSION_KEY) === '1'; } catch { return false; } };
const hhfGateMarkUnlocked = () => { try { sessionStorage.setItem(HHF_GATE_SESSION_KEY, '1'); } catch { /* best-effort */ } };

function FactoryGate({ onClose, onUnlocked, reduce }) {
  const [code, setCode] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null);
  const [shakeKey, setShakeKey] = useState(0);
  const inputRef = useRef(null);
  const [unlocked, setUnlocked] = useState(false);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const digits = code.replace(/[^A-Z0-9]/g, '');
  const onChange = event => {
    const raw = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    setCode(raw.length > 4 ? raw.slice(0, 4) + '-' + raw.slice(4) : raw);
    if (error) setError(null);
  };

  const onSubmit = async () => {
    if (digits.length !== 8 || checking) return;
    setChecking(true); setError(null);
    try {
      const res = await fetch('/api/hin/gate-check', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: digits }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error();
      if (data.ok) {
        hhfGateMarkUnlocked();
        setUnlocked(true);
        setTimeout(onUnlocked, 450); // let the "Verificado" checkmark show briefly before swapping to the tool
      } else {
        setError('Código incorrecto o vencido. Pide el código vigente en Admin → Seguridad.');
        setShakeKey(k => k + 1);
      }
    } catch {
      setError('No se pudo verificar el código (error de red).');
      setShakeKey(k => k + 1);
    } finally {
      setChecking(false);
    }
  };
  const onKeyDown = event => { if (event.key === 'Enter') onSubmit(); };

  return <div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section className="hhf-gate" role="dialog" aria-modal="true" aria-labelledby="hhf-gate-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: reduce ? 0 : .35, ease: [0.16, 1, 0.3, 1] }}>
      <div className="hhf-gate-glow" aria-hidden="true" />
      <button type="button" className="htk-icon-button hhf-gate-close" aria-label="Cerrar" onClick={onClose}>×</button>
      <AnimatePresence mode="wait">
        {!unlocked ? (
          <motion.div key="locked" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            <motion.div className="hhf-gate-icon" animate={reduce ? {} : { boxShadow: ['0 0 0 0 rgba(15,23,42,.28)', '0 0 0 10px rgba(15,23,42,0)'] }} transition={{ duration: 2, repeat: Infinity, ease: 'easeOut' }}>
              <ShieldLockIcon />
            </motion.div>
            <h2 id="hhf-gate-title" className="hhf-gate-title">Fábrica bloqueada</h2>
            <p className="hhf-gate-sub">Introduce el código de verificación post-cuántica (ML-DSA-87) vigente. Se genera en <strong>Admin → Seguridad</strong> y rota cada 5 minutos.</p>
            <motion.div key={shakeKey} animate={shakeKey ? { x: [0, -9, 9, -7, 7, -4, 4, 0] } : {}} transition={{ duration: 0.45 }}>
              <input ref={inputRef} data-ui className="hhf-gate-input" value={code} onChange={onChange} onKeyDown={onKeyDown}
                placeholder="XXXX-XXXX" maxLength={9} autoComplete="off" spellCheck="false" inputMode="text"
                aria-label="Código de verificación post-cuántica" disabled={checking} />
            </motion.div>
            <AnimatePresence>
              {error && <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="hhf-gate-error">{error}</motion.p>}
            </AnimatePresence>
            <button data-ui type="button" className="hhf-gate-submit" onClick={onSubmit} disabled={checking || digits.length !== 8}>
              {checking ? 'Verificando…' : 'Desbloquear'}
            </button>
          </motion.div>
        ) : (
          <motion.div key="unlocked" className="hhf-gate-ok" initial={{ opacity: 0, scale: .8 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 420, damping: 24 }}>
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
            <p>Verificado</p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  </div>;
}

export default function HinFactoryTool({ onClose }) {
  const reduce = useReducedMotion() ?? false;
  const [gateUnlocked, setGateUnlocked] = useState(hhfGateUnlockedThisSession);
  const [factoryTab, setFactoryTab] = useState('design');
  const [mrn, setMrn] = useState(9);
  const [Y, setY] = useState(1);
  const [steps, setSteps] = useState(128);
  const [status, setStatus] = useState('activo');
  const [signing, setSigning] = useState(false);
  const [signResult, setSignResult] = useState(null);
  const [signError, setSignError] = useState(null);
  const [technique, setTechnique] = useState('none');
  const [sparsity, setSparsity] = useState(0.3);
  const [training, setTraining] = useState(false);
  const [trainResult, setTrainResult] = useState(null);
  const [trainError, setTrainError] = useState(null);
  const [exportingPackage, setExportingPackage] = useState(false);
  const [exportPackageError, setExportPackageError] = useState(null);
  const regions = regionsFor(mrn);
  const nodeIds = nodeIdsFor(mrn);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  // A signature only covers the exact mrn/Y/steps/status it was made for; once any of those change the
  // card shown is no longer the one that was signed, so the old signature can't be offered for download.
  useEffect(() => { setSignResult(null); setSignError(null); }, [mrn, Y, steps, status]);

  // A training/pruning result only describes the exact mrn/steps/technique/sparsity it ran with.
  useEffect(() => { setTrainResult(null); setTrainError(null); }, [mrn, Y, steps, technique, sparsity]);

  const onSignCard = async () => {
    setSigning(true); setSignError(null);
    try {
      const res = await fetch('/api/hin/sign-card', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mrn, Ymrn: Y, steps, status }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'sign_failed');
      setSignResult(data);
    } catch (err) {
      setSignError('No se pudo firmar la tarjeta (' + (err?.message || 'error desconocido') + ').');
    } finally {
      setSigning(false);
    }
  };

  const onDownloadSignedSvg = async () => {
    if (!signResult) return;
    setSignError(null);
    try {
      const verifyUrl = `${window.location.origin}/api/hin/activate-card?id=${signResult.id}`;
      const svg = await buildSignedCardSvg({ mrn, Y, steps, status, regions, nodeIds, id: signResult.id, verifyUrl });
      const blob = new Blob([svg], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `HIN-${mrn}mrn-${Y.toFixed(1)}Ymrn-signed.svg`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setSignError('No se pudo generar el QR de la tarjeta (' + (err?.message || 'error desconocido') + ').');
    }
  };

  // The one export this tool offers: a single signed .zip (card.svg + hin-package.json, hin-package-lib.php)
  // built server-side from hin-lib.php's real topology/forward-pass maths -- replaces the old separate
  // .hin.json / C header / TensorFlow.js / PyTorch / ONNX / TensorFlow Lite buttons with one file.
  //
  // When the Entrenar step's trainResult still matches the live mrn/Y/steps (the reset effect below clears
  // it the moment any of those change), its REAL trained/pruned state is sent along so the package ships
  // actual trained weights instead of the untrained default (w=1, v=0.1/region, b=0) -- that default makes
  // every region's tanh() and every v non-negative, so logit >= 0 and p >= 0.5 for ANY non-negative input:
  // an untrained export could never classify anything as "negative".
  const onExportPackage = async () => {
    setExportingPackage(true); setExportPackageError(null);
    try {
      const res = await fetch('/api/hin/export-package', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mrn, Ymrn: Y, steps, status, state: trainResult?.state ?? undefined }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || 'export_failed');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `HIN-${mrn}mrn-${Y.toFixed(1)}Ymrn-package.zip`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportPackageError('No se pudo generar el paquete (' + (err?.message || 'error desconocido') + ').');
    } finally {
      setExportingPackage(false);
    }
  };

  // Real SGD training (hinStep(), hin-lib.php) on a small deterministic demo dataset, then -- if a
  // technique is selected -- real second-order pruning (Optimal Brain Damage / Optimal Brain Surgeon,
  // hin-prune-lib.php) at the chosen sparsity. Nothing is simulated client-side: the server runs the
  // actual training loop and Hessian maths and reports the real before/after loss.
  const onTrainPrune = async () => {
    setTraining(true); setTrainError(null);
    try {
      const res = await fetch('/api/hin/train', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mrn, Ymrn: Y, steps, technique, sparsity }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'train_failed');
      setTrainResult(data);
    } catch (err) {
      setTrainError('No se pudo entrenar/podar la red (' + (err?.message || 'error desconocido') + ').');
    } finally {
      setTraining(false);
    }
  };

  const state = { mrn, setMrn, Y, setY, steps, setSteps, status, setStatus, regions, nodeIds,
    signing, signResult, signError, onSignCard, onDownloadSignedSvg,
    exportingPackage, exportPackageError, onExportPackage,
    technique, setTechnique, sparsity, setSparsity, training, trainResult, trainError, onTrainPrune };

  if (!gateUnlocked) {
    return createPortal(<FactoryGate onClose={onClose} onUnlocked={() => setGateUnlocked(true)} reduce={reduce} />, document.body);
  }

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section id="d5HinFactoryTool" className="htk-shell htk-shell--wide hhf" role="dialog" aria-modal="true" aria-labelledby="hhf-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><FolderIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · HIN</span><h2 id="hhf-title">Fábrica de mini redes neuronales</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <div className="hhf-tabs" role="tablist" aria-label="Entorno de fábrica" onKeyDown={event => {
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const next = event.key === 'Home' ? 'design' : event.key === 'End' ? 'cloud' : factoryTab === 'design' ? 'cloud' : 'design';
          setFactoryTab(next); document.getElementById(`hhf-${next}-tab`)?.focus();
        }
      }}>
        <button id="hhf-design-tab" type="button" role="tab" aria-selected={factoryTab === 'design'} aria-controls="hhf-design-panel" tabIndex={factoryTab === 'design' ? 0 : -1} onClick={() => setFactoryTab('design')}>Diseñar HIN</button>
        <button id="hhf-cloud-tab" type="button" role="tab" aria-selected={factoryTab === 'cloud'} aria-controls="hhf-cloud-panel" tabIndex={factoryTab === 'cloud' ? 0 : -1} onClick={() => setFactoryTab('cloud')}>Minired en la nube</button>
      </div>
      <p className="hhf-note" hidden={factoryTab !== 'design'}>Arrastra una tarjeta para moverla, o el fondo para desplazar la vista; todo corre en tu navegador y el paquete final se descarga a tu equipo (nada se sube al servidor).</p>
      <div id="hhf-design-panel" role="tabpanel" aria-labelledby="hhf-design-tab" className="hhf-canvas-wrap hfc" style={factoryTab !== 'design' ? { display: 'none' } : undefined}><FactoryCanvas state={state} /></div>
      {factoryTab === 'cloud' && <MiniredCloud />}
    </motion.section>
  </div>, document.body);
}

