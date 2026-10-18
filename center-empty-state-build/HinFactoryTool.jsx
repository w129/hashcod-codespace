import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import HashcodLogo from './HashcodLogo';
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
function PublishBody({ mrn, Y, steps, status, regions, nodeIds, onDownload }) {
  return <div className="hhf-body">
    <p className="hhf-mono hhf-small"><span className="hhf-k">{'{'}</span></p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"name"</span>: <span className="hhf-str">"HIN {mrn}mrn {Y.toFixed(1)}Ymrn"</span>,</p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"regions_count"</span>: <span className="hhf-num">{regions}</span>,</p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"steps"</span>: <span className="hhf-num">{steps}</span>, <span className="hhf-k">"status"</span>: <span className="hhf-str">"{status}"</span></p>
    <p className="hhf-mono hhf-small"><span className="hhf-k">{'}'}</span></p>
    <button data-ui type="button" className="hhf-download" onClick={onDownload}><DownloadIcon /> Descargar .hin.json</button>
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
    publish: <PublishBody mrn={state.mrn} Y={state.Y} steps={state.steps} status={state.status} regions={state.regions} nodeIds={state.nodeIds} onDownload={state.onDownload} />,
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
  const regions = regionsFor(mrn);
  const nodeIds = nodeIdsFor(mrn);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);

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

  const state = { mrn, setMrn, Y, setY, steps, setSteps, status, setStatus, regions, nodeIds, onDownload };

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
