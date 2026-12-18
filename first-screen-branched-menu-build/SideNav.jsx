// Barra lateral de la pantalla de inicio (pedido del dueño, 2026-12-18): todo lo que antes iba suelto en la columna izquierda
// (menú en árbol, calendario, bitácora, horas pico, límite, USSD, invitar) y la barra de IA que flotaba a su lado, en una sola
// tarjeta ordenada. Patrón de barra lateral de app (cabecera con búsqueda y «+», pestañas segmentadas, lista con iconos y
// contadores, tarjeta de métrica, secciones plegables con chevron, sección de conectados con «+» y perfil abajo), según la
// referencia que envió el dueño y los patrones de sidebar de Watermelon UI / Beautiful UI; diseño propio con los tokens de la
// pantalla de inicio (tinta #0a0a0a, grises zinc, sin marcas ajenas).
//
// Todo es funcional: cada fila abre su sección del Centro de información, su ventana o su herramienta; los desplegables y la
// pestaña elegida se recuerdan en este navegador; la búsqueda filtra toda la barra; teclado completo (flechas en pestañas, menú
// y resultados; Esc cierra). Los paneles se montan una sola vez y solo se ocultan (la Actividad cuenta la entrada al montarse).
import React from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Search01Icon, PlusSignIcon, ArrowDown01Icon, Cancel01Icon, Tick02Icon, CursorPointer01Icon, Layers01Icon, CommandLineIcon,
  ArrowRight01Icon,
} from '@hugeicons/core-free-icons';
import { INFO_SECTIONS } from './InfoCenter';
import { COMMANDS, TOOL_TARGETS } from '../center-empty-state-build/hashcod-command-catalog.js';
import { fetchSubscriptionStatus } from './lib/platform-subscription';
import { AI_PROVIDERS as AIS, logoUrl } from './ai-chat/providers';
import './side-nav.css';

const STORE = 'hashcodSideNav:v1';
const TABS = [
  { id: 'inicio', label: 'Inicio' },
  { id: 'agenda', label: 'Agenda' },
  { id: 'cuenta', label: 'Cuenta' },
];
// Las cinco primeras secciones a la vista; el resto en el desplegable «Más».
const PRIMARY = ['info-start', 'info-account', 'info-status', 'info-tools', 'info-files'];

const Icon = ({ icon, size = 18 }) => <HugeiconsIcon icon={icon} size={size} strokeWidth={1.7} aria-hidden="true" />;

// Iconos lineales propios (lienzo 24, zona viva 20, trazo 1.7, radio exterior 2) para los paneles que no tienen uno en Hugeicons.
const Line = ({ children }) => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>;
const PANEL_ICONS = {
  calendar: <Line><rect x="3" y="4.5" width="18" height="16.5" rx="2" /><path d="M3 9.5h18M8 2.5v4M16 2.5v4" /></Line>,
  peak: <Line><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Line>,
  journal: <Line><path d="M5 3.5h11a3 3 0 0 1 3 3v14H8a3 3 0 0 1-3-3z" /><path d="M5 17.5a3 3 0 0 1 3-3h11M9 8h6" /></Line>,
  activity: <Line><path d="M3 12h4l2.5-6 5 12L17 12h4" /></Line>,
  budget: <Line><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /><path d="M20 10h-4a2 2 0 0 0 0 4h4" /></Line>,
  ussd: <Line><rect x="6" y="2.5" width="12" height="19" rx="2" /><path d="M10.5 18.5h3" /></Line>,
  invite: <Line><path d="M3 8.5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1.5a2 2 0 0 0 0 4V16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" /><path d="M14 7v2M14 11.5v1M14 15v2" /></Line>,
  documents: <Line><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></Line>,
  more: <Line><circle cx="5.5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="18.5" cy="12" r="1" /></Line>,
};

// La marca de la plataforma (el mismo monitor de favicon-tab.svg), en tinta.
const Mark = () => <svg className="hcs-mark" viewBox="26 34 460 460" width="26" height="26" fill="none" aria-hidden="true" focusable="false">
  <path d="M128 344H80C60.118 344 44 327.882 44 308V104C44 84.118 60.118 68 80 68H432C451.882 68 468 84.118 468 104V308C468 327.882 451.882 344 432 344H384" stroke="currentColor" strokeWidth="38" strokeLinecap="round" strokeLinejoin="round" />
  <path d="M247.5 278.5C251.2 272.1 260.8 272.1 264.5 278.5L380.5 448.2C384.5 454.9 379.7 460 372 460H140C132.3 460 127.5 454.9 131.5 448.2L247.5 278.5Z" fill="currentColor" />
</svg>;

// ——— estado guardado en este navegador ———
function readStore() {
  try { const v = JSON.parse(localStorage.getItem(STORE) || 'null'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
function writeStore(value) { try { localStorage.setItem(STORE, JSON.stringify(value)); } catch { /* sin almacenamiento: vale en memoria */ } }

const DEFAULT_OPEN = { more: false, components: false, ais: true, calendar: true, peak: false, journal: false, activity: false, budget: true, ussd: false, invite: false };

// ——— datos reales ———
async function getJson(url) {
  try {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' } });
    const data = await response.json().catch(() => null);
    return response.ok && data && data.ok !== false ? data : null;
  } catch { return null; }
}

function usePlan() {
  const [plan, setPlan] = React.useState(null);
  React.useEffect(() => {
    let live = true;
    const read = () => fetchSubscriptionStatus().then(s => { if (live && s) setPlan(s); });
    read();
    const poll = setInterval(read, 60000);
    return () => { live = false; clearInterval(poll); };
  }, []);
  return plan;
}

function useSession() {
  const [session, setSession] = React.useState(null);
  React.useEffect(() => {
    let live = true;
    getJson('/api/platform-auth?action=session').then(data => { if (live) setSession(data || { signedIn: false }); });
    return () => { live = false; };
  }, []);
  return session;
}

function useFilesCount() {
  const read = () => (Number.isFinite(window.HashcodFilesSummary?.count) ? window.HashcodFilesSummary.count : null);
  const [count, setCount] = React.useState(read);
  React.useEffect(() => {
    const update = event => setCount(Number.isFinite(event.detail?.count) ? event.detail.count : null);
    window.addEventListener('hashcod:files-summary', update);
    return () => window.removeEventListener('hashcod:files-summary', update);
  }, []);
  return count;
}

function useOnline() {
  const [online, setOnline] = React.useState(() => navigator.onLine !== false);
  React.useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

// Gasto RaaS del mes frente al límite que la cuenta puso en «Tu límite» (AmountPad.jsx avisa cada vez que lee o guarda).
function useBudget() {
  const [state, setState] = React.useState({ loading: true });
  React.useEffect(() => {
    let live = true;
    const apply = data => {
      if (!live || !data) return;
      const b = data.budget || {};
      const spent = Number.isFinite(b.spent) ? b.spent : Number(data.totalUsd) || 0;
      const limit = Number.isFinite(b.limit) && b.limit > 0 ? b.limit : null;
      setState({ loading: false, spent, limit });
    };
    const load = () => getJson('/api/platform-raas').then(data => { if (data) apply(data); else if (live) setState(s => (s.loading ? { loading: false, failed: true } : s)); });
    load();
    const fromPad = event => apply(event.detail);
    window.addEventListener('hashcod:budget-state', fromPad);
    window.addEventListener('hashcod:raas-recorded', load);
    return () => { live = false; window.removeEventListener('hashcod:budget-state', fromPad); window.removeEventListener('hashcod:raas-recorded', load); };
  }, []);
  return state;
}

// IA con clave guardada en este navegador (AiChat.jsx la guarda en sessionStorage o localStorage) y la que está abierta.
const hasKey = id => { try { return Boolean(sessionStorage.getItem(`hashcodAiKey:${id}`) || localStorage.getItem(`hashcodAiKey:${id}`)); } catch { return false; } };
function useAiState() {
  const [open, setOpen] = React.useState(null);
  const [keys, setKeys] = React.useState(() => new Set(AIS.filter(ai => hasKey(ai.id)).map(ai => ai.id)));
  React.useEffect(() => {
    const onChat = event => {
      setOpen(event.detail?.open || null);
      setKeys(new Set(AIS.filter(ai => hasKey(ai.id)).map(ai => ai.id)));
    };
    window.addEventListener('hashcod:ai-chat', onChat);
    return () => window.removeEventListener('hashcod:ai-chat', onChat);
  }, []);
  return { open, keys };
}

// La fila de Hashcod Command (centrada en la página) no debe quedar debajo de la tarjeta: si llegaría a ella, se corre a la derecha lo
// justo (sigue en un renglón) mientras quepa antes de la columna de la derecha (el mouse de teclado, .hkm); si no cabe, se le limita
// el ancho y se reparte en dos renglones, centrada. Es la misma regla que tenía la barra de IA flotante (components/ai-orbit.js),
// ahora medida desde el borde de la tarjeta. Solo en escritorio: en teléfono la barra es un bloque más de la página.
const ROW_GAP = 12;
function useRowClearance() {
  React.useEffect(() => {
    let raf = 0, lastVW = 0;
    const css = document.documentElement.style;
    const clear = () => { document.body.classList.remove('hcs-row-clear'); css.removeProperty('--hcs-row-shift'); css.removeProperty('--hcs-row-max'); };
    const place = () => {
      raf = 0;
      const stage = document.getElementById('d5FirstBranchedMenuStage');
      if (!stage || window.innerWidth < 1180) { clear(); return; }
      const s = stage.getBoundingClientRect();
      if (s.width < 40) { clear(); return; }
      document.body.classList.add('hcs-row-clear');
      const row = document.querySelector('.hashcod-empty-state-actions-row');
      if (!row) return;
      if (window.innerWidth !== lastVW) { css.removeProperty('--hcs-row-max'); css.removeProperty('--hcs-row-shift'); lastVW = window.innerWidth; }
      const shifted = parseFloat(css.getPropertyValue('--hcs-row-shift')) || 0;
      const r = row.getBoundingClientRect(), safe = s.right + ROW_GAP, nl = r.left - shifted, nr = r.right - shifted, center = nl + r.width / 2;
      let limit = window.innerWidth - 16;
      const kb = document.querySelector('.hkm'), kr = kb && kb.getBoundingClientRect();
      if (kr && kr.width && kr.left > center) limit = Math.min(limit, kr.left - ROW_GAP);
      if (!r.width || nl >= safe - 0.5) css.removeProperty('--hcs-row-shift');
      else if (!css.getPropertyValue('--hcs-row-max') && nr + (safe - nl) <= limit) css.setProperty('--hcs-row-shift', `${Math.ceil(safe - nl)}px`);
      else { css.removeProperty('--hcs-row-shift'); css.setProperty('--hcs-row-max', `${Math.floor(2 * (center - safe))}px`); }
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(place); };
    window.addEventListener('resize', schedule);
    const ro = 'ResizeObserver' in window ? new ResizeObserver(schedule) : null;
    ['d5FirstBranchedMenuStage', 'd5CenterEmptyStateStage'].forEach(id => { const n = document.getElementById(id); if (n && ro) ro.observe(n); });
    // La fila llega después (otro bundle de React): se reacomoda mientras se arma la página.
    let tries = 0;
    const timer = setInterval(() => { schedule(); if (++tries > 40) clearInterval(timer); }, 250);
    schedule();
    return () => { window.removeEventListener('resize', schedule); ro?.disconnect(); clearInterval(timer); if (raf) cancelAnimationFrame(raf); clear(); };
  }, []);
}

// ——— acciones de la página ———
const visible = node => node instanceof HTMLElement && !node.disabled && node.getClientRects().length > 0;
function clickTarget(selector) {
  const node = document.querySelector(selector);
  if (!visible(node)) return false;
  node.click(); return true;
}
const openAi = ai => { try { window.dispatchEvent(new CustomEvent('hashcod:ai-orbit', { detail: { id: ai.id, name: ai.name, selected: true } })); } catch { /* navegador viejo */ } };
const money = n => `US$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const normalize = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ——— piezas ———
function Fold({ id, title, icon, count, open, onToggle, children, action }) {
  return <section className="hcs-fold" data-fold={id} data-open={open ? '' : undefined}>
    <div className="hcs-fold__head">
      <button type="button" className="hcs-fold__toggle" aria-expanded={open} aria-controls={`hcs-fold-${id}`} onClick={() => onToggle(id)}>
        {icon ? <span className="hcs-fold__icon">{icon}</span> : null}
        <span className="hcs-fold__title">{title}</span>
        {count !== undefined && count !== null ? <span className="hcs-count">{count}</span> : null}
        <span className="hcs-fold__chevron"><Icon icon={ArrowDown01Icon} size={16} /></span>
      </button>
      {action}
    </div>
    <div className="hcs-fold__body" id={`hcs-fold-${id}`} inert={open ? undefined : true}>
      <div className="hcs-fold__inner">{children}</div>
    </div>
  </section>;
}

function NavItem({ icon, label, meta, active, onClick, id }) {
  return <button type="button" className="hcs-item" data-nav={id} aria-current={active ? 'page' : undefined} onClick={onClick}>
    <span className="hcs-item__icon">{icon}</span>
    <span className="hcs-item__label">{label}</span>
    {meta}
  </button>;
}

function SubscriptionBadge({ plan }) {
  if (!plan || (!plan.pro && !plan.trial && !plan.guest)) return null;
  if (plan.pro) return <span className="bm-badge bm-badge--premium" aria-label="Premium+">Premium<b aria-hidden="true">+</b></span>;
  return <span className={`bm-badge bm-badge--${plan.guest ? 'guest' : 'trial'}`}>{plan.guest ? 'Invitado' : 'Prueba'}</span>;
}

const TICKS = 32;
function BudgetCard({ budget, onOpen }) {
  const month = new Date().toLocaleDateString('es', { month: 'long' });
  const { spent = 0, limit = null } = budget;
  const pct = limit ? spent / limit : null;
  const filled = pct === null ? 0 : Math.min(TICKS, Math.round(pct * TICKS));
  const tone = budget.failed ? 'muted' : pct === null ? 'muted' : pct >= 1 ? 'danger' : pct >= 0.8 ? 'warn' : 'ok';
  const status = budget.loading ? 'Leyendo…' : budget.failed ? 'No disponible' : pct === null ? 'Sin límite' : pct >= 1 ? 'Límite alcanzado' : pct >= 0.8 ? 'Cerca del límite' : 'Dentro del límite';
  return <button type="button" className="hcs-metric" data-tone={tone} onClick={onOpen} aria-label={`Gasto de ${month}: ${money(spent)}${limit ? ` de ${money(limit)}` : ''}. ${status}. Abrir Tu límite`} aria-busy={budget.loading || undefined}>
    <span className="hcs-metric__top">
      <span className="hcs-eyebrow">Gasto · {month}</span>
      <span className="hcs-metric__status"><i aria-hidden="true" />{status}</span>
    </span>
    <span className="hcs-metric__value">
      <strong>{budget.loading ? '—' : money(spent)}</strong>
      <span>{limit ? `de ${money(limit)}` : 'en RaaS'}</span>
      <em>{pct === null ? '' : `${(pct * 100).toLocaleString('es', { maximumFractionDigits: 1 })}%`}</em>
    </span>
    <span className="hcs-metric__ticks" aria-hidden="true">
      {Array.from({ length: TICKS }, (_, i) => <i key={i} data-on={i < filled ? '' : undefined} style={{ height: `${10 + ((i * 7) % 5) * 2}px` }} />)}
    </span>
    {pct === null && !budget.loading && !budget.failed ? <span className="hcs-metric__hint">Pon un límite de gasto <Icon icon={ArrowRight01Icon} size={12} /></span> : null}
  </button>;
}

function PlusMenu({ items }) {
  const [open, setOpen] = React.useState(false);
  const wrap = React.useRef(null), button = React.useRef(null);
  const close = React.useCallback((focus = true) => { setOpen(false); if (focus) button.current?.focus(); }, []);
  React.useEffect(() => {
    if (!open) return undefined;
    const outside = event => { if (!wrap.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    requestAnimationFrame(() => wrap.current?.querySelector('[role="menuitem"]')?.focus());
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const onKey = event => {
    const nodes = [...(wrap.current?.querySelectorAll('[role="menuitem"]') || [])];
    const i = nodes.indexOf(document.activeElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); nodes[(i + 1) % nodes.length]?.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); nodes[(i - 1 + nodes.length) % nodes.length]?.focus(); }
    else if (event.key === 'Home') { event.preventDefault(); nodes[0]?.focus(); }
    else if (event.key === 'End') { event.preventDefault(); nodes[nodes.length - 1]?.focus(); }
    else if (event.key === 'Tab') setOpen(false);
  };
  return <div className="hcs-plus" ref={wrap} onKeyDown={open ? onKey : undefined}>
    <button ref={button} type="button" className="hcs-icon-btn hcs-icon-btn--boxed" aria-label="Crear" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <Icon icon={PlusSignIcon} size={18} />
    </button>
    {open ? <div className="hcs-menu" role="menu" aria-label="Crear">
      {items.map(item => <button key={item.id} type="button" role="menuitem" tabIndex={-1} className="hcs-menu__item" onClick={() => { close(false); item.run(); }}>
        <span className="hcs-item__icon">{item.icon}</span><span>{item.label}</span>
      </button>)}
    </div> : null}
  </div>;
}

/**
 * La barra completa. `panels` son los paneles ya construidos (calendario, bitácora…), que aquí solo se acomodan en su pestaña y
 * en su desplegable; `section` es la sección abierta del Centro de información y `onSection` la abre.
 */
export default function SideNav({ panels, section, onSection, onNavigate, compact = false }) {
  const stored = React.useMemo(readStore, []);
  const [tab, setTab] = React.useState(() => (TABS.some(t => t.id === stored.tab) ? stored.tab : 'inicio'));
  const [open, setOpen] = React.useState(() => ({ ...DEFAULT_OPEN, ...(compact ? { calendar: false, budget: false } : {}), ...(stored.open || {}) }));
  const [active, setActive] = React.useState('info-start');
  const [searching, setSearching] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const plan = usePlan();
  const session = useSession();
  const files = useFilesCount();
  const online = useOnline();
  const budget = useBudget();
  const ai = useAiState();
  useRowClearance();
  const root = React.useRef(null), searchInput = React.useRef(null), searchButton = React.useRef(null);

  React.useEffect(() => { writeStore({ tab, open }); }, [tab, open]);
  React.useEffect(() => { if (section) setActive(section); }, [section]);

  const toggle = React.useCallback(id => setOpen(prev => ({ ...prev, [id]: !prev[id] })), []);
  // Lleva a un panel: su pestaña, su desplegable abierto y a la vista.
  const reveal = React.useCallback((tabId, foldId) => {
    setTab(tabId);
    setOpen(prev => ({ ...prev, [foldId]: true }));
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const node = root.current?.querySelector(`[data-fold="${foldId}"]`);
      node?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      node?.querySelector('.hcs-fold__toggle')?.focus({ preventScroll: true });
    }));
  }, []);
  const go = React.useCallback((value, item) => { setActive(value); onNavigate(value, item); }, [onNavigate]);
  const openSection = React.useCallback(value => { setActive(value); onSection(value); }, [onSection]);

  const counts = { 'info-tools': TOOL_TARGETS.length, 'info-commands': COMMANDS.length, 'info-files': files };
  const meta = value => {
    if (value === 'info-status') return <span className={`hcs-dot${online ? ' is-ok' : ' is-off'}`} title={online ? 'En línea' : 'Sin conexión'} aria-label={online ? 'En línea' : 'Sin conexión'} />;
    const n = counts[value];
    return Number.isFinite(n) ? <span className="hcs-count">{n.toLocaleString('es')}</span> : null;
  };
  const infoItem = s => <NavItem key={s.value} id={s.value} icon={<Icon icon={s.icon} />} label={s.label} meta={meta(s.value)} active={active === s.value} onClick={() => openSection(s.value)} />;

  const panel = id => panels[id] || null;
  const PANEL_TITLES = { calendar: 'Calendario', peak: 'Horas pico', journal: 'Bitácora', activity: 'Actividad', budget: 'Tu límite', ussd: 'Acceso USSD', invite: 'Invitar' };
  const AGENDA = ['calendar', 'peak', 'journal', 'activity'];
  const CUENTA = ['budget', 'ussd', ...(plan?.pro ? ['invite'] : [])];
  const foldFor = (id, tabId) => <Fold key={id} id={id} title={PANEL_TITLES[id]} icon={PANEL_ICONS[id]} open={Boolean(open[id])} onToggle={toggle}>
    <div className="hcs-panel" data-panel={id} data-tab={tabId}>{panel(id)}</div>
  </Fold>;

  const createItems = [
    { id: 'command', label: 'Nuevo comando', icon: <Icon icon={CommandLineIcon} />, run: () => { if (!clickTarget('#d5CenterEmptyStateAction')) openSection('info-commands'); } },
    { id: 'documents', label: 'Nuevo documento', icon: PANEL_ICONS.documents, run: () => go('documents', null) },
    { id: 'files', label: 'Subir a Files', icon: <Icon icon={INFO_SECTIONS.find(s => s.value === 'info-files').icon} />, run: () => { if (!clickTarget('#d5FileVaultTrigger')) openSection('info-files'); } },
    { id: 'chat', label: 'Chat con una IA', icon: <img src={logoUrl('claude')} alt="" width="18" height="18" />, run: () => openAi(AIS[0]) },
    ...(plan?.pro ? [{ id: 'invite', label: 'Invitar (5 días)', icon: PANEL_ICONS.invite, run: () => reveal('cuenta', 'invite') }] : []),
  ];

  // ——— búsqueda: todo lo que tiene la barra ———
  const index = React.useMemo(() => [
    ...INFO_SECTIONS.map(s => ({ id: s.value, label: s.label, hint: s.title, icon: <Icon icon={s.icon} />, run: () => openSection(s.value) })),
    { id: 'buttons', label: 'Botones', hint: 'Componentes', icon: <Icon icon={CursorPointer01Icon} />, run: () => go('buttons', { value: 'buttons', label: 'Botones' }) },
    { id: 'overlays', label: 'Capas', hint: 'Componentes', icon: <Icon icon={Layers01Icon} />, run: () => go('overlays', { value: 'overlays', label: 'Capas' }) },
    { id: 'documents', label: 'Documents', hint: 'Documentos y textos legales', icon: PANEL_ICONS.documents, run: () => go('documents', { value: 'documents', label: 'Documents' }) },
    ...['calendar', 'peak', 'journal', 'activity'].map(id => ({ id, label: PANEL_TITLES[id], hint: 'Agenda', icon: PANEL_ICONS[id], run: () => reveal('agenda', id) })),
    ...['budget', 'ussd', ...(plan?.pro ? ['invite'] : [])].map(id => ({ id, label: PANEL_TITLES[id], hint: 'Cuenta', icon: PANEL_ICONS[id], run: () => reveal('cuenta', id) })),
    ...AIS.map(a => ({ id: `ai-${a.id}`, label: a.name, hint: `IA · ${a.by}`, icon: <img src={logoUrl(a.id)} alt="" width="18" height="18" />, run: () => openAi(a) })),
  ], [openSection, go, reveal, plan?.pro]);
  const results = React.useMemo(() => {
    const q = normalize(query.trim());
    if (!q) return [];
    return index.filter(item => normalize(`${item.label} ${item.hint}`).includes(q));
  }, [index, query]);
  const closeSearch = React.useCallback(() => { setSearching(false); setQuery(''); requestAnimationFrame(() => searchButton.current?.focus()); }, []);
  React.useEffect(() => { if (searching) searchInput.current?.focus(); }, [searching]);
  const run = item => { closeSearch(); item.run(); };
  const onSearchKey = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSearch(); }
    else if (event.key === 'Enter' && results[0]) { event.preventDefault(); run(results[0]); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); root.current?.querySelector('.hcs-results [data-result]')?.focus(); }
  };
  const onResultsKey = event => {
    const nodes = [...(root.current?.querySelectorAll('.hcs-results [data-result]') || [])];
    const i = nodes.indexOf(document.activeElement);
    if (i < 0) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); nodes[Math.min(nodes.length - 1, i + 1)]?.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); (i === 0 ? searchInput.current : nodes[i - 1])?.focus(); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSearch(); }
  };

  // ——— pestañas (patrón ARIA: flechas mueven y activan) ———
  const onTabsKey = event => {
    const i = TABS.findIndex(t => t.id === tab);
    let next = null;
    if (event.key === 'ArrowRight') next = TABS[(i + 1) % TABS.length];
    else if (event.key === 'ArrowLeft') next = TABS[(i - 1 + TABS.length) % TABS.length];
    else if (event.key === 'Home') next = TABS[0];
    else if (event.key === 'End') next = TABS[TABS.length - 1];
    if (!next) return;
    event.preventDefault();
    setTab(next.id);
    requestAnimationFrame(() => root.current?.querySelector(`#hcs-tab-${next.id}`)?.focus());
  };

  const name = session?.signedIn && session.email ? session.email.split('@')[0] : '';
  const planLabel = plan?.pro ? 'Premium+' : plan?.guest ? 'Invitado' : plan?.trial ? 'Mes de prueba' : plan ? 'Plan gratis' : '';
  const aiCount = ai.keys.size;

  return <aside ref={root} className="hcs" aria-label="Barra lateral de Hashcod Codespace" data-tab={tab} data-searching={searching ? '' : undefined}>
    <header className="hcs-head">
      <span className="hcs-brand"><Mark /><span className="hcs-brand__name">Codespace</span><SubscriptionBadge plan={plan} /></span>
      <span className="hcs-head__actions">
        <button ref={searchButton} type="button" className="hcs-icon-btn" aria-label={searching ? 'Cerrar la búsqueda' : 'Buscar en la barra'} aria-expanded={searching} aria-controls="hcs-search" onClick={() => (searching ? closeSearch() : setSearching(true))}>
          <Icon icon={searching ? Cancel01Icon : Search01Icon} size={18} />
        </button>
        <PlusMenu items={createItems} />
      </span>
    </header>

    {searching ? <div className="hcs-search" id="hcs-search">
      <span className="hcs-search__field">
        <Icon icon={Search01Icon} size={16} />
        <input ref={searchInput} type="search" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={onSearchKey}
          placeholder="Buscar secciones, paneles, IA…" aria-label="Buscar en la barra" aria-controls="hcs-results" autoComplete="off" spellCheck={false} />
      </span>
    </div> : null}

    <div className="hcs-scroll">
      {searching && query.trim() ? <div className="hcs-results" id="hcs-results" role="group" aria-label="Resultados" onKeyDown={onResultsKey}>
        <p className="hcs-eyebrow hcs-results__count" role="status">{results.length ? `${results.length} ${results.length === 1 ? 'resultado' : 'resultados'}` : 'Sin resultados'}</p>
        {results.map(item => <button key={item.id} type="button" className="hcs-item" data-result={item.id} onClick={() => run(item)}>
          <span className="hcs-item__icon">{item.icon}</span>
          <span className="hcs-item__label">{item.label}<small>{item.hint}</small></span>
        </button>)}
      </div> : null}

      <div className="hcs-main" hidden={searching && Boolean(query.trim())}>
        <div className="hcs-tabs" role="tablist" aria-label="Vistas de la barra" onKeyDown={onTabsKey}>
          {TABS.map(t => <button key={t.id} id={`hcs-tab-${t.id}`} type="button" role="tab" className="hcs-tab" aria-selected={tab === t.id} aria-controls={`hcs-panel-${t.id}`} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}>{t.label}</button>)}
        </div>

        <div className="hcs-tabpanel" id="hcs-panel-inicio" role="tabpanel" aria-labelledby="hcs-tab-inicio" hidden={tab !== 'inicio'}>
          <nav className="hcs-nav" aria-label="Centro de información">
            {INFO_SECTIONS.filter(s => PRIMARY.includes(s.value)).map(infoItem)}
          </nav>
          <Fold id="more" title="Más" icon={PANEL_ICONS.more} count={INFO_SECTIONS.length - PRIMARY.length} open={Boolean(open.more)} onToggle={toggle}>
            <div className="hcs-nav">{INFO_SECTIONS.filter(s => !PRIMARY.includes(s.value)).map(infoItem)}</div>
          </Fold>

          <BudgetCard budget={budget} onOpen={() => reveal('cuenta', 'budget')} />
          <div className="hcs-speed"><span className="hcs-eyebrow">Conexión</span>{panel('speed')}</div>

          <Fold id="components" title="Componentes" icon={<Icon icon={Layers01Icon} />} count={2} open={Boolean(open.components)} onToggle={toggle}>
            <div className="hcs-nav">
              <NavItem id="buttons" icon={<Icon icon={CursorPointer01Icon} />} label="Botones" active={active === 'buttons'} onClick={() => go('buttons', { value: 'buttons', label: 'Botones' })} />
              <NavItem id="overlays" icon={<Icon icon={Layers01Icon} />} label="Capas" active={active === 'overlays'} onClick={() => go('overlays', { value: 'overlays', label: 'Capas' })} />
            </div>
          </Fold>
          <div className="hcs-nav hcs-nav--single">
            <NavItem id="documents" icon={PANEL_ICONS.documents} label="Documents" active={active === 'documents'} meta={<span className="hcs-item__go"><Icon icon={ArrowRight01Icon} size={14} /></span>} onClick={() => go('documents', { value: 'documents', label: 'Documents' })} />
          </div>

          <Fold id="ais" title="Inteligencias artificiales" count={aiCount ? `${aiCount}/${AIS.length}` : AIS.length} open={Boolean(open.ais)} onToggle={toggle}
            action={<button type="button" className="hcs-icon-btn hcs-icon-btn--small" aria-label="Abrir un chat con Claude" title="Nuevo chat" onClick={() => openAi(AIS[0])}><Icon icon={PlusSignIcon} size={16} /></button>}>
            <ul className="hcs-ais" aria-label="Inteligencias artificiales">
              {AIS.map(a => {
                const isOpen = ai.open === a.id, keyed = ai.keys.has(a.id);
                return <li key={a.id}><button type="button" className="hcs-ai" data-ai={a.id} aria-pressed={isOpen} aria-label={`${a.name} (${a.by})${keyed ? ', con clave guardada' : ''}`} onClick={() => openAi(a)}>
                  <img src={logoUrl(a.id)} alt="" width="18" height="18" draggable="false" decoding="async" />
                  <span className="hcs-ai__name">{a.name}</span>
                  <span className="hcs-ai__state">{isOpen ? 'abierto' : keyed ? <Icon icon={Tick02Icon} size={15} /> : <small>{a.by}</small>}</span>
                </button></li>;
              })}
            </ul>
          </Fold>
        </div>

        <div className="hcs-tabpanel" id="hcs-panel-agenda" role="tabpanel" aria-labelledby="hcs-tab-agenda" hidden={tab !== 'agenda'}>
          {AGENDA.map(id => foldFor(id, 'agenda'))}
        </div>

        <div className="hcs-tabpanel" id="hcs-panel-cuenta" role="tabpanel" aria-labelledby="hcs-tab-cuenta" hidden={tab !== 'cuenta'}>
          {CUENTA.map(id => foldFor(id, 'cuenta'))}
        </div>
      </div>
    </div>

    <footer className="hcs-foot">
      <button type="button" className="hcs-profile" onClick={() => openSection('info-account')} aria-label={`Mi cuenta${name ? ` · ${name}` : ''}${planLabel ? ` · ${planLabel}` : ''}`}>
        <span className="hcs-avatar" aria-hidden="true">{name ? name.slice(0, 1).toUpperCase() : <Icon icon={INFO_SECTIONS.find(s => s.value === 'info-account').icon} size={18} />}</span>
        <span className="hcs-profile__text">
          <strong>{name || (session ? 'Sin sesión' : 'Mi cuenta')}</strong>
          <span>{planLabel || (session?.signedIn === false ? 'Entra para guardar tu trabajo' : '\u00a0')}</span>
        </span>
        <span className="hcs-profile__go"><Icon icon={ArrowRight01Icon} size={16} /></span>
      </button>
    </footer>
  </aside>;
}
