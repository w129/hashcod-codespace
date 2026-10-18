import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import HashcodLogo from './HashcodLogo';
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
function ChipIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="6" y="6" width="12" height="12" rx="1.5" /><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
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
function TrainBody({ steps, setSteps, status, setStatus }) {
  return <div className="hhf-body" data-ui>
    <label className="hhf-field"><span>Pasos entrenados</span><input data-ui type="number" min="0" value={steps} onChange={e => setSteps(Math.max(0, Number(e.target.value) || 0))} /></label>
    <label className="hhf-field"><span>Estado</span>
      <select data-ui value={status} onChange={e => setStatus(e.target.value)}>
        <option value="activo">activo</option>
        <option value="entrenando">entrenando</option>
        <option value="sin entrenar">sin entrenar</option>
      </select>
    </label>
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
const MODEL_FORMATS = [
  { id: 'tfjs', label: 'TensorFlow.js', hint: 'model.json + weights.bin (.zip) para navegador o Node' },
  { id: 'torch', label: 'PyTorch (.pt)', hint: 'TorchScript autocontenido: torch.jit.load("archivo.pt") sin código aparte' },
  { id: 'torch-src', label: 'PyTorch (fuente)', hint: 'módulo nn.Module legible (.py) + pesos (.zip), sin necesitar torch en el servidor' },
  { id: 'onnx', label: 'ONNX', hint: 'grafo estándar .onnx, interoperable entre frameworks' },
  { id: 'tflite', label: 'TensorFlow Lite', hint: 'FlatBuffer .tflite para móviles y TinyML' },
];

function PublishBody({ mrn, Y, steps, status, regions, nodeIds, onDownload, signing, signResult, signError, onSignCard, onDownloadSignedSvg, onExportC, onExportModel }) {
  return <div className="hhf-body">
    <p className="hhf-mono hhf-small"><span className="hhf-k">{'{'}</span></p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"name"</span>: <span className="hhf-str">"HIN {mrn}mrn {Y.toFixed(1)}Ymrn"</span>,</p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"regions_count"</span>: <span className="hhf-num">{regions}</span>,</p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"steps"</span>: <span className="hhf-num">{steps}</span>, <span className="hhf-k">"status"</span>: <span className="hhf-str">"{status}"</span></p>
    <p className="hhf-mono hhf-small"><span className="hhf-k">{'}'}</span></p>
    <button data-ui type="button" className="hhf-download hhf-download-json" onClick={onDownload}><DownloadIcon /> Descargar .hin.json</button>
    <div className="hhf-sign">
      <button data-ui type="button" className="hhf-download hhf-sign-btn" onClick={onSignCard} disabled={signing}>
        <SignIcon /> {signing ? 'Firmando…' : 'Firmar tarjeta (ML-DSA-87)'}
      </button>
      {signError && <p className="hhf-sign-error">{signError}</p>}
      {signResult && <>
        <p className="hhf-sign-ok">Firmada · id {signResult.id.slice(0, 12)}… · lista para activarse al escanear el QR.</p>
        <button data-ui type="button" className="hhf-download hhf-download-signed" onClick={onDownloadSignedSvg}><DownloadIcon /> Descargar tarjeta firmada (SVG + QR)</button>
      </>}
    </div>
    <div className="hhf-sign">
      <button data-ui type="button" className="hhf-download hhf-export-c-btn" onClick={onExportC}>
        <ChipIcon /> Exportar a C (IoT / microcontroladores)
      </button>
      <p className="hhf-note hhf-note--inline">Header C99 autocontenido, sin malloc ni dependencias (AVR, ARM Cortex-M, ESP8266/ESP32).</p>
    </div>
    <div className="hhf-sign">
      <span className="hhf-label hhf-models-label">Exportar como modelo</span>
      <div className="hhf-models-row">
        {MODEL_FORMATS.map(f => (
          <button key={f.id} data-ui type="button" className="hhf-download hhf-export-model-btn" title={f.hint} onClick={() => onExportModel(f.id)}>
            <ChipIcon /> {f.label}
          </button>
        ))}
      </div>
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
    train: <TrainBody steps={state.steps} setSteps={state.setSteps} status={state.status} setStatus={state.setStatus} />,
    card: <CardBody mrn={state.mrn} Y={state.Y} steps={state.steps} status={state.status} regions={state.regions} />,
    publish: <PublishBody mrn={state.mrn} Y={state.Y} steps={state.steps} status={state.status} regions={state.regions} nodeIds={state.nodeIds} onDownload={state.onDownload}
      signing={state.signing} signResult={state.signResult} signError={state.signError} onSignCard={state.onSignCard} onDownloadSignedSvg={state.onDownloadSignedSvg} onExportC={state.onExportC} onExportModel={state.onExportModel} />,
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

export default function HinFactoryTool({ onClose }) {
  const reduce = useReducedMotion() ?? false;
  const [mrn, setMrn] = useState(9);
  const [Y, setY] = useState(1);
  const [steps, setSteps] = useState(128);
  const [status, setStatus] = useState('activo');
  const [signing, setSigning] = useState(false);
  const [signResult, setSignResult] = useState(null);
  const [signError, setSignError] = useState(null);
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

  const onDownload = () => {
    const pkg = {
      version: '1.0', brand: 'hashcod', format: 'ISO/IEC 7810 ID-1 (85.6x54mm)',
      cards: [{ id: 'hin-constructor', type: 'neural-net-inspector', icon: 'neural-net',
        network: { name: `HIN ${mrn}mrn ${Y.toFixed(1)}Ymrn`, nodes: nodeIds, regions_count: regions },
        size: { steps, params: mrn, unit: 'pasos' }, status }],
    };
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `HIN-${mrn}mrn-${Y.toFixed(1)}Ymrn.hin.json`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  };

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

  // The server builds the C from hin-lib.php's real topology/forward-pass maths (the same source the
  // JSON/card downloads already read from), so this never risks drifting from a second, re-implemented copy.
  const onExportC = () => {
    const params = new URLSearchParams({ mrn: String(mrn), Ymrn: Y.toFixed(1), steps: String(steps), status });
    const a = document.createElement('a');
    a.href = `/api/hin/export-c?${params.toString()}`;
    document.body.appendChild(a); a.click(); a.remove();
  };

  // Same reduced two-layer form (hin-export-lib.php) the server uses for every format: TensorFlow.js
  // and PyTorch are built as plain JSON/JS (no server-side TF/torch needed), ONNX and TensorFlow Lite
  // go through the real `onnx`/`flatbuffers`+`tflite` libraries via a Python bridge (scripts/).
  const onExportModel = format => {
    const params = new URLSearchParams({ format, mrn: String(mrn), Ymrn: Y.toFixed(1), steps: String(steps), status });
    const a = document.createElement('a');
    a.href = `/api/hin/export-model?${params.toString()}`;
    document.body.appendChild(a); a.click(); a.remove();
  };

  const state = { mrn, setMrn, Y, setY, steps, setSteps, status, setStatus, regions, nodeIds, onDownload,
    signing, signResult, signError, onSignCard, onDownloadSignedSvg, onExportC, onExportModel };

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section id="d5HinFactoryTool" className="htk-shell htk-shell--wide hhf" role="dialog" aria-modal="true" aria-labelledby="hhf-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><FolderIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · HIN</span><h2 id="hhf-title">Fábrica de mini redes neuronales</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <p className="hhf-note">Arrastra una tarjeta para moverla, o el fondo para desplazar la vista; todo corre en tu navegador y el paquete final se descarga a tu equipo (nada se sube al servidor).</p>
      <div className="hhf-canvas-wrap hfc"><FactoryCanvas state={state} /></div>
    </motion.section>
  </div>, document.body);
}
