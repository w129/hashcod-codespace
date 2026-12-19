import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Checkbox as AnimateCheckbox, CheckboxIndicator } from './animate-ui/checkbox';

// Hand-drawn controls in black ink, in the spirit of https://www.drawably.dev/ (pen / pencil / marker strokes, a fresh sketch on hover, scribble fills, arrows, underlines).
// The strokes are generated here (seeded, two passes, small overshoot at the corners); no drawably code or assets are used.
const rng = seed => { let s = (seed | 0) || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; }; };
const f = n => Math.round(n * 10) / 10;
const hash = text => { let h = 2166136261; for (const c of String(text)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h | 0; };
const j = (r, a) => (r() - 0.5) * 2 * a;

export function rectPath(w, h, seed, { passes = 2, jit = 1.3, over = 2.4, inset = 3 } = {}) {
  const r = rng(seed), a = inset, b = w - inset, c = inset, d = h - inset; let out = '';
  for (let p = 0; p < passes; p++) {
    const o = p ? jit * 1.3 : jit * 0.5;
    out += `M${f(a - over + j(r, o))} ${f(c + j(r, o))}Q${f((a + b) / 2 + j(r, 4))} ${f(c + j(r, o * 2))} ${f(b + over + j(r, o))} ${f(c + j(r, o))}`;
    out += `M${f(b + j(r, o))} ${f(c - over + j(r, o))}Q${f(b + j(r, o * 2))} ${f((c + d) / 2 + j(r, 4))} ${f(b + j(r, o))} ${f(d + over + j(r, o))}`;
    out += `M${f(b + over + j(r, o))} ${f(d + j(r, o))}Q${f((a + b) / 2 + j(r, 4))} ${f(d + j(r, o * 2))} ${f(a - over + j(r, o))} ${f(d + j(r, o))}`;
    out += `M${f(a + j(r, o))} ${f(d + over + j(r, o))}Q${f(a + j(r, o * 2))} ${f((c + d) / 2 + j(r, 4))} ${f(a + j(r, o))} ${f(c - over + j(r, o))}`;
  }
  return out;
}
export function solidPath(w, h, seed) {
  const r = rng(seed), p = 2, pts = [[p, p], [w / 2, p], [w - p, p], [w - p, h / 2], [w - p, h - p], [w / 2, h - p], [p, h - p], [p, h / 2]].map(([x, y]) => [x + j(r, 1.6), y + j(r, 1.6)]);
  return 'M' + pts.map(q => `${f(q[0])} ${f(q[1])}`).join('L') + 'Z';
}
export function scribblePath(w, h, seed) {
  const r = rng(seed), gap = 7; let out = '', up = false;
  for (let x = -h; x < w + h; x += gap) { const y0 = up ? 0 : h, y1 = up ? h : 0; out += `M${f(x + j(r, 1.2))} ${f(y0)}L${f(x + h + j(r, 1.2))} ${f(y1)}`; up = !up; }
  return out;
}
export function linePath(points, seed, jit = 0.8, passes = 2) {
  const r = rng(seed); let out = '';
  for (let p = 0; p < passes; p++) points.forEach(([x, y], i) => { out += `${i ? 'L' : 'M'}${f(x + j(r, jit))} ${f(y + j(r, jit))}`; });
  return out;
}
export function wavePath(w, seed, amp = 2.4) {
  const r = rng(seed); let out = `M2 ${f(6 + j(r, 1))}`;
  for (let x = 2; x < w - 2; x += 12) out += `Q${f(x + 6)} ${f(6 + (((x / 12) | 0) % 2 ? amp : -amp) + j(r, 1))} ${f(Math.min(w - 2, x + 12))} ${f(6 + j(r, 1))}`;
  return out;
}
export function circlePath(cx, cy, rad, seed, passes = 2) {
  const r = rng(seed); let out = '';
  for (let p = 0; p < passes; p++) {
    const n = 14, start = r() * 6.28, pts = [];
    for (let i = 0; i < n + 2; i++) { const t = start + (i / n) * 6.283, k = rad + j(r, 0.9); pts.push([cx + Math.cos(t) * k, cy + Math.sin(t) * k]); }
    out += `M${f((pts[0][0] + pts[1][0]) / 2)} ${f((pts[0][1] + pts[1][1]) / 2)}`;
    for (let q = 1; q < pts.length - 1; q++) out += `Q${f(pts[q][0])} ${f(pts[q][1])} ${f((pts[q][0] + pts[q + 1][0]) / 2)} ${f((pts[q][1] + pts[q + 1][1]) / 2)}`;
  }
  return out;
}
export function useSize(): [React.RefObject<any>, { w: number; h: number }] {
  const ref = useRef(null), [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const read = () => setSize(s => { const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight); return s.w === w && s.h === h ? s : { w, h }; });
    read(); const ro = new ResizeObserver(read); ro.observe(el); return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** A hand-drawn frame behind its children. ink: pen | pencil | marker. fill: none | paper | solid | scribble. A new sketch is drawn on hover/focus ("boil"). */
export function Sketch({ as: Tag = 'div', ink = 'pen', fill = 'none', dashed = false, seed, className = '', children, boil = true, ...rest }: { as?: any; ink?: string; fill?: string; dashed?: boolean; seed?: number; className?: string; children?: React.ReactNode; boil?: boolean; [key: string]: any }) {
  const id = useId(), base = useMemo(() => seed ?? hash(id), [seed, id]);
  const [ref, { w, h }] = useSize(), [roll, setRoll] = useState(0);
  const s = base + roll * 977, draw = w > 8 && h > 8;
  const again = () => { if (boil) setRoll(n => (n + 1) % 9); };
  const { onPointerEnter, onFocus, ...others } = rest;
  return <Tag ref={ref} className={`sk sk-${ink} sk-fill-${fill} ${className}`} onPointerEnter={e => { again(); onPointerEnter?.(e); }} onFocus={e => { again(); onFocus?.(e); }} {...others}>
    {draw && <svg className="sk-svg" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
      {fill === 'solid' && <path className="sk-solid" d={solidPath(w, h, s)} />}
      {fill === 'scribble' && <path className="sk-scribble" d={scribblePath(w, h, s)} />}
      <path className="sk-line" d={rectPath(w, h, s + 3, { passes: ink === 'marker' ? 1 : 2, jit: (ink === 'pencil' ? 1.6 : 1.2) * Math.min(1, Math.min(w, h) / 40), over: 2.4 * Math.min(1, Math.min(w, h) / 40), inset: Math.max(1.5, 3 * Math.min(1, Math.min(w, h) / 40)) })} strokeDasharray={dashed ? '8 7' : undefined} />
    </svg>}
    {children}
  </Tag>;
}

export const SketchButton = ({ variant = 'solid', className = '', children, ...props }) => (
  <Sketch as="button" type="button" fill={variant === 'solid' ? 'solid' : variant === 'scribble' ? 'scribble' : 'none'} ink={variant === 'ghost' ? 'pencil' : 'pen'} className={`sk-btn sk-btn-${variant} ${className}`} {...props}><span className="sk-btn-label">{children}</span></Sketch>
);
export const SketchCard = ({ className = '', children, dashed, ...props }: { className?: string; children?: React.ReactNode; dashed?: boolean; [key: string]: any }) => <Sketch fill="paper" dashed={dashed} className={`sk-card ${className}`} {...props}>{children}</Sketch>;
export const SketchBadge = ({ children, className = '' }) => <Sketch as="span" ink="pencil" className={`sk-badge ${className}`}>{children}</Sketch>;
export const SketchKbd = ({ children }) => <Sketch as="kbd" className="sk-kbd">{children}</Sketch>;

export function SketchDivider({ className = '' }) {
  const [ref, { w }] = useSize(), id = useId();
  return <div ref={ref} className={`sk-divider ${className}`} role="separator">{w > 20 && <svg width={w} height={12} viewBox={`0 0 ${w} 12`} aria-hidden="true"><path d={wavePath(w, hash(id))} /></svg>}</div>;
}
export function SketchUnderline({ children, className = '' }) {
  const [ref, { w }] = useSize(), id = useId();
  return <span ref={ref} className={`sk-underline ${className}`}>{children}{w > 10 && <svg className="sk-underline-svg" width={w} height={12} viewBox={`0 0 ${w} 12`} aria-hidden="true"><motion.path d={linePath([[2, 7], [w * 0.3, 4], [w * 0.62, 8], [w - 2, 5]], hash(id), 1.2, 2)} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.8, ease: 'easeOut' }} /></svg>}</span>;
}
export function SketchArrow({ className = '', size = 46 }) {
  const id = useId(), s = hash(id);
  return <svg className={`sk-arrow ${className}`} width={size} height={24} viewBox="0 0 46 24" aria-hidden="true"><path d={linePath([[2, 13], [16, 9], [30, 12], [42, 11]], s, 0.9, 2) + linePath([[34, 4], [43, 11], [33, 19]], s + 5, 0.7, 2)} /></svg>;
}
export function SketchSteps({ steps }) {
  return <ol className="sk-steps" aria-label="Pasos">
    {steps.map((step, i) => <li key={step.label} className={`sk-step is-${step.state}`} aria-current={step.state === 'current' ? 'step' : undefined}>
      <StepDot n={i + 1} state={step.state} /><span className="sk-step-label">{step.label}</span>{i < steps.length - 1 && <SketchArrow className="sk-step-arrow" />}
    </li>)}
  </ol>;
}
function StepDot({ n, state }) {
  const id = useId(), s = hash(id);
  return <motion.span className="sk-dot" animate={{ scale: state === 'current' ? 1.12 : 1 }} transition={{ type: 'spring', stiffness: 300, damping: 18 }}>
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><path d={circlePath(17, 17, 13, s, state === 'current' ? 3 : 2)} /></svg>
    <span className="sk-dot-n">{state === 'done' ? '✓' : n}</span>
  </motion.span>;
}

/** Animate UI checkbox (motion, Radix) drawn as a pencil box. */
export function SketchCheckbox({ checked, onCheckedChange, id, label }) {
  const uid = useId(), cid = id ?? uid;
  return <label className="sk-check" htmlFor={cid}>
    <Sketch as="span" className="sk-check-box" ink="pen">
      <AnimateCheckbox id={cid} checked={checked} onCheckedChange={v => onCheckedChange(v === true)} className="sk-check-btn"><CheckboxIndicator className="sk-check-mark" /></AnimateCheckbox>
    </Sketch>
    <span>{label}</span>
  </label>;
}
export function SketchSelect({ label, value, onChange, options, id }) {
  const uid = useId(), sid = id ?? uid;
  return <label className="sk-field" htmlFor={sid}><span className="sk-field-label">{label}</span>
    <Sketch as="span" ink="pen" className="sk-select"><select id={sid} value={value} onChange={e => onChange(e.target.value)}>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select><span className="sk-select-caret" aria-hidden="true">▾</span></Sketch>
  </label>;
}
export function SketchAlert({ tone = 'info', children, ...rest }) { return <Sketch className={`sk-alert sk-alert-${tone}`} ink="pen" fill={tone === 'error' ? 'scribble' : 'paper'} role={tone === 'error' ? 'alert' : 'status'} {...rest}>{children}</Sketch>; }
