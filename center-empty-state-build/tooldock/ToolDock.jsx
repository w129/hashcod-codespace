import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, Reorder, animate, motion, useDragControls, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { GripVertical, GripHorizontal, LayoutGrid, Plus, CodeXml, LoaderCircle, X, RefreshCw } from 'lucide-react';
import { loadDock, dockAction, DockError } from './api';
import DockDialog from './DockDialog';
import RepoCard, { RepoAvatar } from './RepoCard';
import { CodeView, CodeEditor, LANG_SHORT, LANG_LABELS } from './CodeBlock';
import './tooldock.css';

/*
 * La tooldock de la Toolbook: los repositorios de GitHub y los bloques de código de cada cuenta (toolbook-dock-lib.php), más un botón
 * con las 19 herramientas de la plataforma.
 *
 * Derivada de «Tool Dock» de Kokonut UI (kokonutui.com, MIT, @dorianbaffier): la dock se arrastra por su agarre y se lanza a
 * cualquier borde de su lienzo (proyección de la velocidad al soltar, resorte un poco subamortiguado), se vuelve vertical en los
 * lados, una placa se desliza al elemento activo, los tooltips van en grupo (el primero espera, los demás son instantáneos), foco
 * itinerante con flechas y atajos de una tecla dentro del lienzo. Adaptada: estilos .htd con los tokens de la plataforma en vez de
 * Tailwind, textos en español, los elementos de la dock se reordenan arrastrándolos (o Alt+flecha) y el orden se guarda en la cuenta.
 */

const EDGE_GAP = 12;
const TIP_DELAY = 400;
const TIP_WARM = 300;
const TIP_OFFSET = 8;
const LONG_PRESS = 350;
const DECELERATION = 0.998;
const PROJECTION = DECELERATION / (1 - DECELERATION);
const VELOCITY_WINDOW = 100;
const EASE_OUT = [0.23, 1, 0.32, 1];
const INSTANT = { duration: 0 };
const PLATE_SPRING = { type: 'spring', bounce: 0, duration: 0.25 };
const REFLOW_SPRING = { type: 'spring', bounce: 0, duration: 0.4 };
const DOCK_SPRING = { type: 'spring', stiffness: 380, damping: 32 };
const DOCK_TWEEN = { duration: 0.2, ease: EASE_OUT };
const NEXT_EDGE = { bottom: 'left', left: 'top', top: 'right', right: 'bottom' };
const EDGE_NAMES = { bottom: 'abajo', left: 'a la izquierda', top: 'arriba', right: 'a la derecha' };
const ORIGIN = { bottom: '50% 100%', top: '50% 0%', left: '0% 50%', right: '100% 50%' };
const EDGE_KEY = 'hashcod.tooldock.edge';

const isVertical = edge => edge === 'left' || edge === 'right';
const clamp = (v, min, max) => (min > max ? (min + max) / 2 : Math.min(max, Math.max(min, v)));
const dockTransform = (x, y) => `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;

function edgeTarget(edge, W, H, w, h) {
  if (edge === 'top') return { x: W / 2, y: EDGE_GAP + h / 2 };
  if (edge === 'left') return { x: EDGE_GAP + w / 2, y: H / 2 };
  if (edge === 'right') return { x: W - EDGE_GAP - w / 2, y: H / 2 };
  return { x: W / 2, y: H - EDGE_GAP - h / 2 };
}
function nearestEdge(x, y, W, H) {
  const d = [['bottom', H - y], ['top', y], ['left', x], ['right', W - x]];
  return d.reduce((best, e) => (e[1] < best[1] ? e : best))[0];
}
/** Una dock que cambió de orientación arranca su resorte con el lado que mira a la pared quieto. */
function reflowStart(edge, x, y, from, to, W, H) {
  let nx = x, ny = y;
  if (edge === 'left') nx = x - from.w / 2 + to.w / 2;
  else if (edge === 'right') nx = x + from.w / 2 - to.w / 2;
  else if (edge === 'top') ny = y - from.h / 2 + to.h / 2;
  else ny = y + from.h / 2 - to.h / 2;
  return { x: clamp(nx, to.w / 2, W - to.w / 2), y: clamp(ny, to.h / 2, H - to.h / 2) };
}
function tipPosition(edge, button, dock) {
  const midX = Math.round(button.left + button.width / 2 - dock.left), midY = Math.round(button.top + button.height / 2 - dock.top);
  if (edge === 'top') return { x: midX, y: Math.round(dock.height + TIP_OFFSET) };
  if (edge === 'left') return { x: Math.round(dock.width + TIP_OFFSET), y: midY };
  if (edge === 'right') return { x: -TIP_OFFSET, y: midY };
  return { x: midX, y: -TIP_OFFSET };
}
function releaseVelocity(samples, now) {
  const recent = samples.filter(s => now - s.t <= VELOCITY_WINDOW);
  const first = recent[0], last = recent[recent.length - 1];
  if (!first || !last || recent.length < 2) return { x: 0, y: 0, cx: 0, cy: 0 };
  const dt = Math.max(1, last.t - first.t);
  return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt, cx: (last.cx - first.cx) / dt, cy: (last.cy - first.cy) / dt };
}
function rovingStep(key, vertical, i, n) {
  if (key === (vertical ? 'ArrowDown' : 'ArrowRight')) return (i + 1) % n;
  if (key === (vertical ? 'ArrowUp' : 'ArrowLeft')) return (i - 1 + n) % n;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return -1;
}
const TEXT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton']);
function isTyping(e) {
  const t = e.composedPath?.()[0] || e.target;
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || TEXT_ROLES.has(t.getAttribute('role') || '');
}
const readEdge = () => { try { const e = localStorage.getItem(EDGE_KEY); return NEXT_EDGE[e] ? e : 'bottom'; } catch { return 'bottom'; } };
const saveEdge = e => { try { localStorage.setItem(EDGE_KEY, e); } catch { /* sin almacenamiento: solo esta vez */ } };

function DotGrid() {
  const id = `tdk-dots${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <svg className="tdk-dots" aria-hidden="true">
      <defs><pattern id={id} width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="currentColor" /></pattern></defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

/** Tooltips en grupo: el primero espera, los siguientes salen al instante mientras el grupo sigue «caliente». */
function useTooltipGroup(dockRef, edgeRef, blocked) {
  const [tip, setTip] = useState(null);
  const timer = useRef();
  const open = useRef(false);
  const warmUntil = useRef(0);
  const hide = useCallback(() => {
    clearTimeout(timer.current);
    if (open.current) warmUntil.current = performance.now() + TIP_WARM;
    open.current = false;
    setTip(null);
  }, []);
  const show = useCallback((el, label, shortcut) => {
    if (blocked.current) return;
    clearTimeout(timer.current);
    const reveal = animated => {
      const dock = dockRef.current;
      if (!dock || !el.isConnected) return;
      open.current = true;
      setTip({ label, shortcut, animated, ...tipPosition(edgeRef.current, el.getBoundingClientRect(), dock.getBoundingClientRect()) });
    };
    if (open.current || performance.now() < warmUntil.current) reveal(false);
    else timer.current = setTimeout(() => reveal(true), TIP_DELAY);
  }, [dockRef, edgeRef, blocked]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { tip, hint: useMemo(() => ({ show, hide }), [show, hide]) };
}

function TipBubble({ tip, edge, reduced }) {
  return (
    <div className="tdk-tip" data-edge={edge} style={{ left: tip.x, top: tip.y }} aria-hidden="true">
      <motion.div className="tdk-tip-box" initial={tip.animated ? { opacity: 0, scale: reduced ? 1 : 0.96 } : false} animate={{ opacity: 1, scale: 1 }}
        style={{ transformOrigin: ORIGIN[edge] }} transition={{ duration: 0.15, ease: EASE_OUT }}>
        {tip.label}{tip.shortcut ? <kbd>{tip.shortcut}</kbd> : null}
      </motion.div>
    </div>
  );
}

/** Un botón fijo de la dock (Herramientas, + repositorio, bloque de código) con la placa compartida cuando está activo. */
function DockButton({ id, label, shortcut, Icon, active, tabbable, plateId, plateTransition, reflow, vertical, hint, onPress, testId, expanded, disabled }) {
  return (
    <motion.div className="tdk-slot" layout layoutDependency={vertical} transition={reflow}>
      {active ? <motion.span className="tdk-plate" aria-hidden="true" layoutId={plateId} layoutDependency={vertical} transition={plateTransition} /> : null}
      <button type="button" className="tdk-btn-icon" data-dock-item data-active={active || undefined} data-testid={testId} aria-label={label} aria-keyshortcuts={shortcut}
        aria-pressed={expanded === undefined ? undefined : expanded} aria-expanded={expanded} tabIndex={tabbable ? 0 : -1} disabled={disabled}
        onClick={onPress} onPointerEnter={e => hint.show(e.currentTarget, label, shortcut)} onPointerLeave={hint.hide} onPointerDown={hint.hide} onBlur={hint.hide}
        onFocus={e => { if (e.currentTarget.matches(':focus-visible')) hint.show(e.currentTarget, label, shortcut); }}>
        <Icon aria-hidden size={18} strokeWidth={1.75} />
      </button>
    </motion.div>
  );
}

/** Un repositorio o bloque de la dock: se abre con un toque y se mueve arrastrándolo (en pantallas táctiles, tras mantenerlo). */
function DockItem({ item, axis, active, tabbable, fresh, plateId, plateTransition, reduced, hint, onOpen, onMoveBy, onDragDone }) {
  const controls = useDragControls();
  const dragged = useRef(false);
  const press = useRef({ timer: 0, x: 0, y: 0 });
  useEffect(() => () => clearTimeout(press.current.timer), []);
  const repo = item.type === 'repo' ? item.repo : null;
  const label = repo ? `${repo.fullName}${repo.gone ? ' (ya no está en GitHub)' : ''}` : `${item.title} · ${LANG_LABELS[item.lang] || 'Texto'}`;
  const down = e => {
    hint.hide();
    if (e.button !== 0) return;
    if (e.pointerType === 'mouse' || e.pointerType === 'pen') { controls.start(e); return; }
    const p = press.current; p.x = e.clientX; p.y = e.clientY;
    const ev = e.nativeEvent;
    clearTimeout(p.timer);
    p.timer = setTimeout(() => { if (navigator.vibrate) navigator.vibrate(8); controls.start(ev); }, LONG_PRESS);
  };
  const move = e => { const p = press.current; if (p.timer && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) { clearTimeout(p.timer); p.timer = 0; } };
  const cancel = () => { clearTimeout(press.current.timer); press.current.timer = 0; };
  return (
    <Reorder.Item as="li" value={item} id={item.id} className="tdk-slot tdk-slot--item" data-item={item.id} data-type={item.type} dragListener={false} dragControls={controls}
      initial={fresh && !reduced ? { scale: 0.3, opacity: 0 } : false} animate={{ scale: 1, opacity: 1 }} transition={reduced ? INSTANT : { type: 'spring', stiffness: 420, damping: 30 }}
      whileDrag={reduced ? { zIndex: 3 } : { scale: 1.12, zIndex: 3 }} onDragStart={() => { dragged.current = true; hint.hide(); }}
      onDragEnd={() => { setTimeout(() => { dragged.current = false; }, 0); onDragDone(); }}>
      {active ? <motion.span className="tdk-plate" aria-hidden="true" layoutId={plateId} transition={plateTransition} /> : null}
      <button type="button" className="tdk-btn-icon tdk-btn-item" data-dock-item data-active={active || undefined} data-gone={repo?.gone || undefined}
        aria-label={`Abrir ${label}`} aria-describedby="tdk-reorder-help" tabIndex={tabbable ? 0 : -1}
        onPointerDown={down} onPointerMove={move} onPointerUp={cancel} onPointerCancel={cancel} onContextMenu={e => { if (e.pointerType !== 'mouse') e.preventDefault(); }}
        onClick={() => { if (dragged.current) { dragged.current = false; return; } onOpen(item); }}
        onKeyDown={e => {
          if (!e.altKey) return;
          const back = axis === 'y' ? 'ArrowUp' : 'ArrowLeft', fwd = axis === 'y' ? 'ArrowDown' : 'ArrowRight';
          if (e.key === back || e.key === fwd) { e.preventDefault(); e.stopPropagation(); onMoveBy(item.id, e.key === fwd ? 1 : -1, e.currentTarget); }
        }}
        onPointerEnter={e => hint.show(e.currentTarget, repo ? repo.fullName : item.title)} onPointerLeave={() => { cancel(); hint.hide(); }} onBlur={hint.hide}
        onFocus={e => { if (e.currentTarget.matches(':focus-visible')) hint.show(e.currentTarget, repo ? repo.fullName : item.title, 'Alt + flechas mueve'); }}>
        {repo ? <RepoAvatar repo={repo} size={26} /> : <span className="tdk-code-chip" data-lang={item.lang} aria-hidden="true">{LANG_SHORT[item.lang] || 'TXT'}</span>}
      </button>
    </Reorder.Item>
  );
}

function AddRepoForm({ full, onAdd, onCancel }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState(full ? 'Tu tooldock ya tiene 24 repositorios: quita uno para agregar otro.' : '');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  useEffect(() => { input.current?.focus(); }, []);
  const submit = async e => {
    e.preventDefault();
    const v = url.trim();
    if (!v) { setError('Pega el enlace del repositorio.'); input.current?.focus(); return; }
    setBusy(true); setError('');
    try { await onAdd(v); } catch (err) { setError(err.message || 'No se pudo agregar.'); input.current?.focus(); } finally { setBusy(false); }
  };
  return (
    <form className="tdk-form" onSubmit={submit} noValidate>
      <h3 className="tdk-form-title">Agregar un repositorio</h3>
      <p className="tdk-form-help">Pega el enlace de un repositorio público de GitHub. Se guarda en tu cuenta con la foto de su dueño como ícono.</p>
      <label className="tdk-field"><span>Enlace de GitHub</span>
        <input ref={input} data-autofocus type="url" inputMode="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://github.com/vercel/next.js"
          autoComplete="off" autoCapitalize="off" spellCheck="false" aria-invalid={error ? 'true' : undefined} aria-describedby="tdk-add-error" disabled={full} /></label>
      <p className="tdk-form-meta">También vale «dueño/repositorio», por ejemplo <button type="button" className="tdk-link" onClick={() => { setUrl('shadcn-ui/ui'); input.current?.focus(); }}>shadcn-ui/ui</button>.</p>
      <p className="tdk-form-error" id="tdk-add-error" role="alert" hidden={!error}>{error}</p>
      <footer className="tdk-actions">
        <button type="submit" className="tdk-btn tdk-btn--primary" disabled={busy || full}>{busy ? <LoaderCircle aria-hidden size={15} className="tdk-spin" /> : <Plus aria-hidden size={15} strokeWidth={2} />}{busy ? 'Consultando GitHub…' : 'Agregar a la dock'}</button>
        <button type="button" className="tdk-btn" onClick={onCancel} disabled={busy}>Cancelar</button>
      </footer>
    </form>
  );
}

export default function ToolDock({ tools, onTool }) {
  const reduced = useReducedMotion() ?? false;
  const uid = useId();
  const [dock, setDock] = useState(null);
  const [status, setStatus] = useState({ state: 'loading', error: '' });
  const [items, setItems] = useState([]);
  const [edge, setEdge] = useState(readEdge);
  const [measured, setMeasured] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [panel, setPanel] = useState(false);
  const [dialog, setDialog] = useState(null);   // {kind:'add'|'repo'|'code'|'new-code', id?, edit?}
  const [refresh, setRefresh] = useState({ id: null, busy: false, note: '' });
  const [fresh, setFresh] = useState(null);
  const [toast, setToast] = useState('');
  const [focusIndex, setFocusIndex] = useState(0);
  const [bounds, setBounds] = useState({ W: 0, H: 0, w: 0, h: 0 });
  const vertical = isVertical(edge);

  const stageRef = useRef(null), dockRef = useRef(null), toolbarRef = useRef(null), listRef = useRef(null);
  const hoverRef = useRef(false), dragRef = useRef(null), animsRef = useRef([]), pendingVelocity = useRef({ x: 0, y: 0 });
  const fromSize = useRef(null), mountedRef = useRef(false), edgeRef = useRef(edge), reducedRef = useRef(reduced), savedOrder = useRef('');
  edgeRef.current = edge; reducedRef.current = reduced;
  const cx = useMotionValue(0), cy = useMotionValue(0);
  const boundsRef = useRef({ W: 0, H: 0, w: 0, h: 0 });
  const transform = useTransform([cx, cy], ([x, y]) => { const b = boundsRef.current; return dockTransform(clamp(x ?? 0, b.w / 2, b.W - b.w / 2), clamp(y ?? 0, b.h / 2, b.H - b.h / 2)); });
  const { tip, hint } = useTooltipGroup(dockRef, edgeRef, dragRef);

  // ---- datos
  const apply = useCallback(data => {
    setDock(data);
    setItems(data.items);
    savedOrder.current = data.items.map(i => i.id).join();
  }, []);
  const load = useCallback(() => {
    setStatus({ state: 'loading', error: '' });
    loadDock().then(d => { apply(d); setStatus({ state: 'ready', error: '' }); })
      .catch(e => setStatus({ state: e.code === 'session' ? 'session' : 'error', error: e.message }));
  }, [apply]);
  useEffect(() => { load(); }, [load]);
  const act = useCallback(async body => {
    try { const d = await dockAction(body); apply(d); return d; } catch (e) {
      if (e instanceof DockError && e.dock) apply(e.dock);
      throw e;
    }
  }, [apply]);
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(''), 4200); return () => clearTimeout(t); }, [toast]);

  const counts = useMemo(() => ({ repos: items.filter(i => i.type === 'repo').length, code: items.filter(i => i.type === 'code').length }), [items]);
  const limits = dock?.limits || { repos: 24, code: 24, codeBytes: 65536 };
  const ready = status.state === 'ready';

  // ---- ordenar
  const persistOrder = useCallback(list => {
    const ids = list.map(i => i.id), key = ids.join();
    if (key === savedOrder.current) return;
    act({ action: 'order', ids }).catch(e => setToast(e.code === 'stale' ? e.message : 'No se pudo guardar el orden. Intenta de nuevo.'));
  }, [act]);
  const itemsRef = useRef(items); itemsRef.current = items;
  const moveBy = (id, delta, el) => {
    const list = [...itemsRef.current], i = list.findIndex(x => x.id === id), j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setItems(list); persistOrder(list);
    requestAnimationFrame(() => el?.focus());
  };

  // ---- abrir
  const openItem = item => {
    hint.hide();
    setPanel(false);
    if (item.type === 'code') { setDialog({ kind: 'code', id: item.id, edit: false }); return; }
    setDialog({ kind: 'repo', id: item.id });
    setRefresh({ id: item.id, busy: true, note: '' });
    act({ action: 'refresh', id: item.id })
      .then(d => setRefresh({ id: item.id, busy: false, note: d.error || '' }))
      .catch(() => setRefresh({ id: item.id, busy: false, note: '' }));
  };
  const closeDialog = () => setDialog(null);
  const openItemData = dialog?.id ? items.find(i => i.id === dialog.id) : null;
  const active = panel ? 'tools' : dialog ? (dialog.kind === 'add' ? 'add' : dialog.kind === 'new-code' ? 'code' : dialog.id) : null;
  const afterAdd = d => {
    setDialog(null); setFresh(d.added);
    setToast('Listo. Arrástralo (o Alt + flechas) para ponerlo donde quieras.');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = listRef.current?.querySelector(`[data-item="${CSS.escape(d.added)}"] button`);
      el?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedRef.current ? 'auto' : 'smooth' });
    }));
  };

  // ---- atajos de una tecla, dentro del lienzo (Kokonut: «scoped»)
  const keysRef = useRef(null);
  keysRef.current = { tools: () => setPanel(p => !p), add: () => ready && setDialog({ kind: 'add' }), code: () => ready && setDialog({ kind: 'new-code' }) };
  useEffect(() => {
    const onKey = e => {
      // Esc cierra el menú de herramientas solo desde la Toolbook: el Esc que cierra la ventana de una herramienta lo deja abierto,
      // y el foco vuelve a su círculo
      if (e.key === 'Escape') { if (stageRef.current?.contains(document.activeElement) && !document.querySelector('dialog[open]')) setPanel(false); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.defaultPrevented || isTyping(e) || document.querySelector('dialog[open]')) return;
      const focused = document.activeElement, idle = !focused || focused === document.body;
      const inside = Boolean(stageRef.current?.contains(focused)) || (hoverRef.current && idle);
      const map = { h: 'tools', r: 'add', c: 'code' };
      const k = map[e.key.toLowerCase()];
      if (k && inside) { e.preventDefault(); keysRef.current[k](); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- acoplar a un borde
  const stopAnims = useCallback(() => { animsRef.current.forEach(a => a.stop()); animsRef.current = []; }, []);
  const settle = useCallback(velocity => {
    const stage = stageRef.current, el = dockRef.current;
    if (!stage || !el) return;
    const size = { w: el.offsetWidth, h: el.offsetHeight }, W = stage.clientWidth, H = stage.clientHeight;
    boundsRef.current = { W, H, ...size };
    setBounds(b => (b.W === W && b.H === H && b.w === size.w && b.h === size.h ? b : { W, H, ...size }));
    const target = edgeTarget(edgeRef.current, W, H, size.w, size.h);
    stopAnims();
    if (!velocity) { cx.set(target.x); cy.set(target.y); return; }
    const from = fromSize.current; fromSize.current = null;
    if (from && (from.w !== size.w || from.h !== size.h)) {
      const start = reflowStart(edgeRef.current, cx.get(), cy.get(), from, size, W, H);
      cx.set(start.x); cy.set(start.y);
      el.style.transform = dockTransform(start.x, start.y);
    }
    const opts = reducedRef.current ? DOCK_TWEEN : DOCK_SPRING;
    const anims = [animate(cx, target.x, { ...opts, velocity: velocity.x }), animate(cy, target.y, { ...opts, velocity: velocity.y })];
    animsRef.current = anims;
    Promise.all(anims).then(() => { if (animsRef.current === anims) animsRef.current = []; }, () => {});
  }, [cx, cy, stopAnims]);
  useLayoutEffect(() => {
    if (!mountedRef.current) { mountedRef.current = true; settle(null); setMeasured(true); return; }
    settle(pendingVelocity.current);
    pendingVelocity.current = { x: 0, y: 0 };
  }, [edge, settle]);
  useEffect(() => {
    const stage = stageRef.current, el = dockRef.current;
    if (!stage || !el || typeof ResizeObserver === 'undefined') return undefined;
    // el lienzo cambia de tamaño, o la dock (al agregar o quitar elementos): vuelve a su sitio en el borde
    const ro = new ResizeObserver(() => { if (!dragRef.current && !animsRef.current.length) settle(null); });
    ro.observe(stage); ro.observe(el);
    return () => { ro.disconnect(); stopAnims(); };
  }, [settle, stopAnims]);
  const dockTo = (next, velocity) => {
    if (next === edgeRef.current) { settle(velocity); return; }
    pendingVelocity.current = velocity;
    const el = dockRef.current;
    fromSize.current = el ? { w: el.offsetWidth, h: el.offsetHeight } : null;
    setEdge(next); saveEdge(next);
  };
  const onGripDown = e => {
    const stage = stageRef.current;
    if (e.button !== 0 || !stage) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    stopAnims();
    const r = stage.getBoundingClientRect(), b = boundsRef.current;
    const x = clamp(cx.get(), b.w / 2, b.W - b.w / 2), y = clamp(cy.get(), b.h / 2, b.H - b.h / 2);
    cx.set(x); cy.set(y);
    dragRef.current = { dx: e.clientX - r.left - x, dy: e.clientY - r.top - y, left: r.left, top: r.top, samples: [{ t: e.timeStamp, x, y, cx: x, cy: y }] };
    hint.hide(); setPanel(false); setDragging(true);
  };
  const onGripMove = e => {
    const d = dragRef.current, stage = stageRef.current, el = dockRef.current;
    if (!d || !stage || !el) return;
    const hw = el.offsetWidth / 2, hh = el.offsetHeight / 2;
    const x = e.clientX - d.left - d.dx, y = e.clientY - d.top - d.dy;
    const drawnX = clamp(x, hw, stage.clientWidth - hw), drawnY = clamp(y, hh, stage.clientHeight - hh);
    cx.set(drawnX); cy.set(drawnY);
    d.samples.push({ t: e.timeStamp, x, y, cx: drawnX, cy: drawnY });
    if (d.samples.length > 8) d.samples.shift();
  };
  const onGripUp = e => {
    const d = dragRef.current, stage = stageRef.current;
    if (!d || !stage) return;
    dragRef.current = null; setDragging(false);
    const v = releaseVelocity(d.samples, e.timeStamp), W = stage.clientWidth, H = stage.clientHeight;
    const from = d.samples[d.samples.length - 1] || { x: cx.get(), y: cy.get() };
    const px = clamp(from.x + v.x * PROJECTION, 0, W), py = clamp(from.y + v.y * PROJECTION, 0, H);
    dockTo(nearestEdge(px, py, W, H), { x: v.cx * 1000, y: v.cy * 1000 });
  };

  // ---- foco itinerante
  const dockItems = () => Array.from(toolbarRef.current?.querySelectorAll('[data-dock-item]:not(:disabled)') || []);
  const onToolbarKeyDown = e => {
    if (e.altKey) return;
    const list = dockItems(), i = list.indexOf(e.target);
    if (i === -1) return;
    const to = rovingStep(e.key, vertical, i, list.length);
    if (to !== -1) { e.preventDefault(); list[to]?.focus(); }
  };
  const onToolbarFocus = e => { const i = dockItems().indexOf(e.target); if (i !== -1) setFocusIndex(i); };

  const plateId = `${uid}-plate`;
  const plateTransition = reduced ? INSTANT : PLATE_SPRING;
  const reflow = reduced ? INSTANT : REFLOW_SPRING;
  const axis = vertical ? 'y' : 'x';
  // el lienzo libre (sin la dock) para el menú de herramientas y los mensajes
  const pad = { top: 14, right: 14, bottom: 14, left: 14 };
  if (bounds.w) pad[edge] = (vertical ? bounds.w : bounds.h) + EDGE_GAP * 2;
  const maxSize = bounds.W ? { maxWidth: bounds.W - EDGE_GAP * 2, maxHeight: bounds.H - EDGE_GAP * 2 } : undefined;
  const fixedCount = 4;   // agarre + 3 botones: los elementos empiezan después en el foco itinerante
  const tabStop = focusIndex < fixedCount + items.length ? focusIndex : 0;

  return (
    <div className="tdk-stage" ref={stageRef} data-edge={edge} data-dragging={dragging || undefined}
      onPointerEnter={e => { hoverRef.current = e.pointerType !== 'touch'; }} onPointerLeave={() => { hoverRef.current = false; }}>
      <DotGrid />
      <div className="tdk-canvas" style={{ padding: `${pad.top}px ${pad.right}px ${pad.bottom}px ${pad.left}px` }}>
        <AnimatePresence initial={false} mode="wait">
          {panel ? (
            <motion.section key="tools" className="tdk-tools" id={`${uid}-tools`} aria-label="Herramientas de la plataforma" data-testid="tooldock-tools-panel"
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
              style={{ transformOrigin: ORIGIN[edge] }} transition={{ duration: 0.18, ease: EASE_OUT }}>
              <header className="tdk-tools-head"><h3>Herramientas <span>{tools.length}</span></h3>
                <button type="button" className="tdk-icon-close" aria-label="Cerrar herramientas" onClick={() => setPanel(false)}><X aria-hidden size={15} strokeWidth={1.75} /></button></header>
              <ul className="tdk-tools-grid" role="list">
                {tools.map(t => (
                  <li key={t.id}>
                    <button type="button" className="htb-slot htb-slot--tool tdk-tool" data-slot={t.id} data-filled="true" aria-label={`Abrir ${t.label}`} title={t.label}
                      onPointerEnter={t.warm} onFocus={t.warm} onTouchStart={t.warm} onClick={() => onTool(t)}>
                      <span className="tdk-tool-ring" aria-hidden="true"><t.Icon /></span><span className="tdk-tool-label">{t.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </motion.section>
          ) : (
            <motion.div key="note" className="tdk-note" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
              {status.state === 'loading' ? <p className="tdk-note-sub" role="status"><LoaderCircle aria-hidden size={14} className="tdk-spin" />Cargando tu tooldock…</p> : null}
              {status.state === 'session' ? <><p className="tdk-note-title">Tu tooldock te espera</p><p className="tdk-note-sub" role="status">{status.error} Las herramientas siguen en el botón <LayoutGrid aria-hidden size={13} />.</p></> : null}
              {status.state === 'error' ? <><p className="tdk-note-title">No se pudo abrir tu tooldock</p><p className="tdk-note-sub" role="alert">{status.error}</p>
                <button type="button" className="tdk-btn tdk-btn--small" onClick={load}><RefreshCw aria-hidden size={14} strokeWidth={1.75} />Reintentar</button></> : null}
              {ready && !items.length ? <><p className="tdk-note-title">Tu tooldock está vacía</p><p className="tdk-note-sub">Agrega un repositorio de GitHub con <Plus aria-hidden size={13} /> o guarda un bloque de código con <CodeXml aria-hidden size={13} />.</p></> : null}
              {ready && items.length ? <><p className="tdk-note-title" data-testid="tooldock-count">{counts.repos === 1 ? '1 repositorio' : `${counts.repos} repositorios`} · {counts.code === 1 ? '1 bloque' : `${counts.code} bloques`}</p>
                <p className="tdk-note-sub">Toca un ícono para abrirlo. Arrástralo para ordenarlo; el agarre mueve la dock a otro borde.</p></> : null}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <p id="tdk-reorder-help" className="tdk-sr">Arrastra o usa Alt más las flechas para cambiar su lugar en la dock.</p>
      <p className="tdk-sr" role="status" aria-live="polite">{toast}</p>
      <AnimatePresence>{toast ? <motion.p key="toast" className="tdk-toast" aria-hidden="true" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{toast}</motion.p> : null}</AnimatePresence>

      <motion.div ref={dockRef} className="tdk-dock" data-edge={edge} data-resting={measured ? undefined : edge} style={measured ? { transform } : undefined}>
        <motion.div ref={toolbarRef} role="toolbar" aria-label="Tooldock de la Toolbook" aria-orientation={vertical ? 'vertical' : 'horizontal'}
          className="tdk-bar" data-vertical={vertical || undefined} layout layoutDependency={vertical} transition={reflow} style={{ borderRadius: 14, ...maxSize }}
          onKeyDown={onToolbarKeyDown} onFocus={onToolbarFocus}>
          <motion.div className="tdk-grip-wrap" layout layoutDependency={vertical} transition={reflow}>
            <button type="button" className="tdk-grip" data-dock-item aria-label={`Mover la dock (ahora ${EDGE_NAMES[edge]}). Enter la lleva al siguiente borde`} tabIndex={tabStop === 0 ? 0 : -1}
              onPointerDown={onGripDown} onPointerMove={onGripMove} onLostPointerCapture={onGripUp}
              onPointerEnter={e => hint.show(e.currentTarget, 'Arrastra para acoplar')} onPointerLeave={hint.hide} onBlur={hint.hide}
              onFocus={e => { if (e.currentTarget.matches(':focus-visible')) hint.show(e.currentTarget, 'Arrastra, o Enter para mover'); }}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); dockTo(NEXT_EDGE[edgeRef.current], { x: 0, y: 0 }); } }}>
              {vertical ? <GripHorizontal aria-hidden size={16} strokeWidth={1.75} /> : <GripVertical aria-hidden size={16} strokeWidth={1.75} />}
            </button>
          </motion.div>
          <motion.span className="tdk-divider" aria-hidden="true" layout layoutDependency={vertical} transition={reflow} />
          <DockButton id="tools" label="Herramientas" shortcut="H" Icon={LayoutGrid} active={active === 'tools'} expanded={panel} testId="tooldock-tools"
            tabbable={tabStop === 1} plateId={plateId} plateTransition={plateTransition} reflow={reflow} vertical={vertical} hint={hint}
            onPress={() => { setPanel(p => !p); setDialog(null); }} />
          <DockButton id="add" label="Agregar repositorio" shortcut="R" Icon={Plus} active={active === 'add'} testId="tooldock-add" disabled={!ready}
            tabbable={tabStop === 2} plateId={plateId} plateTransition={plateTransition} reflow={reflow} vertical={vertical} hint={hint}
            onPress={() => { setPanel(false); setDialog({ kind: 'add' }); }} />
          <DockButton id="code" label="Bloque de código" shortcut="C" Icon={CodeXml} active={active === 'code'} testId="tooldock-code" disabled={!ready}
            tabbable={tabStop === 3} plateId={plateId} plateTransition={plateTransition} reflow={reflow} vertical={vertical} hint={hint}
            onPress={() => { setPanel(false); setDialog({ kind: 'new-code' }); }} />
          {status.state === 'loading' ? <><motion.span className="tdk-divider" aria-hidden="true" layout transition={reflow} /><span className="tdk-skeleton" aria-hidden="true"><i /><i /><i /></span></> : null}
          {items.length ? <>
            <motion.span className="tdk-divider" aria-hidden="true" layout layoutDependency={vertical} transition={reflow} />
            <Reorder.Group as="ul" ref={listRef} axis={axis} values={items} onReorder={setItems} className="tdk-items" data-testid="tooldock-items" layoutScroll
              aria-label="Tus repositorios y bloques">
              {items.map((item, index) => (
                <DockItem key={item.id} item={item} axis={axis} active={active === item.id} tabbable={tabStop === fixedCount + index} fresh={fresh === item.id}
                  plateId={plateId} plateTransition={plateTransition} reduced={reduced} hint={hint} onOpen={openItem} onMoveBy={moveBy}
                  onDragDone={() => persistOrder(itemsRef.current)} />
              ))}
            </Reorder.Group>
          </> : null}
        </motion.div>
        {tip ? <TipBubble tip={tip} edge={edge} reduced={reduced} /> : null}
      </motion.div>

      <DockDialog open={dialog?.kind === 'add'} onClose={closeDialog} label="Agregar un repositorio">
        <AddRepoForm full={counts.repos >= limits.repos} onCancel={closeDialog} onAdd={url => act({ action: 'add-repo', url }).then(afterAdd)} />
      </DockDialog>
      <DockDialog open={dialog?.kind === 'repo' && Boolean(openItemData)} onClose={closeDialog} label={openItemData?.repo ? `Repositorio ${openItemData.repo.fullName}` : 'Repositorio'}>
        {openItemData?.repo ? <RepoCard item={openItemData} refreshing={refresh.id === openItemData.id && refresh.busy} refreshNote={refresh.id === openItemData.id ? refresh.note : ''}
          onRemove={() => act({ action: 'remove', id: openItemData.id }).then(() => { setDialog(null); setToast(`Quitaste ${openItemData.repo.fullName} de tu tooldock.`); })
            .catch(e => setToast(e.message))} /> : null}
      </DockDialog>
      <DockDialog open={dialog?.kind === 'new-code' || (dialog?.kind === 'code' && Boolean(openItemData))} onClose={closeDialog} wide
        label={dialog?.kind === 'new-code' ? 'Nuevo bloque de código' : `Bloque ${openItemData?.title || ''}`}>
        {dialog?.kind === 'new-code' ? (counts.code >= limits.code
          ? <div className="tdk-form"><h3 className="tdk-form-title">Tu tooldock está llena</h3><p className="tdk-form-help">Ya tiene {limits.code} bloques de código: quita uno para agregar otro.</p></div>
          : <CodeEditor langs={dock?.langs || ['text']} maxBytes={limits.codeBytes} onCancel={closeDialog}
            onSave={v => act({ action: 'add-code', ...v }).then(afterAdd)} />) : null}
        {dialog?.kind === 'code' && openItemData ? (dialog.edit
          ? <CodeEditor item={openItemData} langs={dock?.langs || ['text']} maxBytes={limits.codeBytes} onCancel={() => setDialog({ ...dialog, edit: false })}
            onSave={v => act({ action: 'update-code', id: openItemData.id, ...v }).then(() => setDialog({ ...dialog, edit: false }))} />
          : <CodeView item={openItemData} onEdit={() => setDialog({ ...dialog, edit: true })}
            onRemove={() => act({ action: 'remove', id: openItemData.id }).then(() => { setDialog(null); setToast(`Quitaste «${openItemData.title}» de tu tooldock.`); }).catch(e => setToast(e.message))} />) : null}
      </DockDialog>
    </div>
  );
}
