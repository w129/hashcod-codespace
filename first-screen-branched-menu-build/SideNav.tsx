// Barra lateral de la página de comienzo (pedidos del dueño, 2026-12-18): un riel estrecho de iconos a la izquierda y un panel a
// su lado, con esquinas rectas. El riel cambia la vista del panel (Inicio, Agenda, Cuenta, IA) y lleva atajos (buscar, inicio
// rápido, ayuda) y la cuenta abajo. El panel: el logotipo en cursiva arriba con la ruta de la vista, el título con buscar y plegar,
// el botón «Nuevo», la lista con contadores, secciones plegables (Centro de información y el proyecto con su árbol), «Probar» con
// las IA y la tarjeta del plan con el gasto del mes. Patrón de barra de app con riel (referencia que envió el dueño; Watermelon UI /
// Beautiful UI), diseño propio con los tokens de la pantalla de inicio. Todos los iconos son vectoriales: set Solar elegido en
// Icônes (./solar-icons.js); las IA llevan su logo original (components/ai-orbit/).
//
// Todo es funcional: cada fila abre su sección del Centro de información, su ventana o su herramienta; la vista, los desplegables y
// el panel plegado se recuerdan en este navegador; la búsqueda filtra toda la barra; teclado completo (flechas en el riel, en el
// menú y en los resultados; Esc cierra). Los paneles se montan una sola vez y solo se ocultan (la Actividad cuenta la entrada).
import React from 'react';
import { INFO_SECTIONS } from './InfoCenter';
import { COMMANDS, TOOL_TARGETS } from '../center-empty-state-build/hashcod-command-catalog.js';
import { fetchSubscriptionStatus } from './lib/platform-subscription';
import { AI_PROVIDERS as AIS, logoUrl } from './ai-chat/providers';
import { SOLAR } from './solar-icons';
import './side-nav.css';

const STORE = 'hashcodSideNav:v2';
const TABS = [
  { id: 'inicio', label: 'Inicio', icon: 'home' },
  { id: 'agenda', label: 'Agenda', icon: 'calendar' },
  { id: 'cuenta', label: 'Cuenta', icon: 'budget' },
  { id: 'ia', label: 'IA', icon: 'ai' },
];
// Las cinco primeras secciones del Centro de información a la vista; el resto en su sección plegable.
const PRIMARY = ['info-start', 'info-account', 'info-status', 'info-tools', 'info-files'];
const INFO_ICON = { 'info-start': 'start', 'info-account': 'account', 'info-status': 'status', 'info-tools': 'tools', 'info-files': 'files',
  'info-commands': 'commands', 'info-keys': 'keys', 'info-security': 'security', 'info-help': 'help' };
const TRY = ['claude', 'chatgpt', 'gemini'];

/** Un icono vectorial del set Solar (24 × 24, trazo 1.5 en el color del texto). */
const Icon = ({ name, size = 18 }) => <svg className="hcs-svg" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false"
  dangerouslySetInnerHTML={{ __html: SOLAR[name] || '' }} />;

// Logotipo en cursiva negro (components/side-nav/hashcod-wordmark.svg, el diseño que envió el dueño el 2026-12-18), arriba del panel.
const WORDMARK = '/components/side-nav/hashcod-wordmark.svg?v=1';
// ——— estado guardado en este navegador ———
function readStore() {
  try { const v = JSON.parse(localStorage.getItem(STORE) || 'null'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
function writeStore(value) { try { localStorage.setItem(STORE, JSON.stringify(value)); } catch { /* sin almacenamiento: vale en memoria */ } }

const DEFAULT_OPEN = { center: false, project: true, try: true, calendar: true, peak: false, journal: false, activity: false, budget: true, ussd: false, invite: false };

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
  const [state, setState] = React.useState<any>({ loading: true });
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
const visible = node => node instanceof HTMLElement && !(node as HTMLButtonElement).disabled && node.getClientRects().length > 0;
function clickTarget(selector) {
  const node = document.querySelector(selector);
  if (!visible(node)) return false;
  node.click(); return true;
}
const openAi = ai => { try { window.dispatchEvent(new CustomEvent('hashcod:ai-orbit', { detail: { id: ai.id, name: ai.name, selected: true } })); } catch { /* navegador viejo */ } };
const money = n => `US$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const normalize = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// ——— piezas ———
function Fold({ id, title, count, open, onToggle, children, action }: { id: string; title: React.ReactNode; count?: number; open: boolean; onToggle: (id: string) => void; children?: React.ReactNode; action?: React.ReactNode }) {
  return <section className="hcs-fold" data-fold={id} data-open={open ? '' : undefined}>
    <div className="hcs-fold__head">
      <button type="button" className="hcs-fold__toggle" aria-expanded={open} aria-controls={`hcs-fold-${id}`} onClick={() => onToggle(id)}>
        <span className="hcs-fold__title">{title}</span>
        {count !== undefined && count !== null ? <span className="hcs-count">{count}</span> : null}
        <span className="hcs-fold__chevron"><Icon name="chevron" size={14} /></span>
      </button>
      {action}
    </div>
    <div className="hcs-fold__body" id={`hcs-fold-${id}`} inert={open ? undefined : true}>
      <div className="hcs-fold__inner">{children}</div>
    </div>
  </section>;
}

function NavItem({ icon, label, meta, active, onClick, id, branch = false }: { icon: any; label: React.ReactNode; meta?: React.ReactNode; active?: boolean; onClick?: () => void; id: string; branch?: boolean }) {
  return <button type="button" className={`hcs-item${branch ? ' hcs-item--branch' : ''}`} data-nav={id} aria-current={active ? 'page' : undefined} onClick={onClick}>
    <span className="hcs-item__icon">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>
    <span className="hcs-item__label">{label}</span>
    {meta}
  </button>;
}

function SubscriptionBadge({ plan }) {
  if (!plan || (!plan.pro && !plan.trial && !plan.guest)) return null;
  if (plan.pro) return <span className="bm-badge bm-badge--premium" aria-label="Premium+">Premium<b aria-hidden="true">+</b></span>;
  return <span className={`bm-badge bm-badge--${plan.guest ? 'guest' : 'trial'}`}>{plan.guest ? 'Invitado' : 'Prueba'}</span>;
}

// Tarjeta del plan, abajo del panel: el gasto RaaS del mes frente a «Tu límite», con su barra. Todo cabe en el ancho del panel (el
// importe en su propia línea, que puede partirse) y, si el gasto pasa del límite, la barra va llena en rojo y dice por cuánto.
function PlanCard({ budget, plan, onOpen }) {
  const month = new Date().toLocaleDateString('es', { month: 'long' });
  const { spent = 0, limit = null } = budget;
  const pct = limit ? spent / limit : null;
  const over = pct !== null && spent > limit;
  const tone = budget.failed || pct === null ? 'muted' : pct >= 1 ? 'danger' : pct >= 0.8 ? 'warn' : 'ok';
  const status = budget.loading ? 'Leyendo…' : budget.failed ? 'No disponible' : pct === null ? 'Sin límite'
    : over ? `Sobre el límite por ${money(Math.round((spent - limit) * 100) / 100)}` : pct >= 1 ? 'Límite alcanzado' : pct >= 0.8 ? 'Cerca del límite' : 'Dentro del límite';
  const planLabel = plan?.pro ? 'Premium+' : plan?.guest ? 'Invitado' : plan?.trial ? 'Prueba' : plan ? 'Gratis' : '';
  const percent = pct === null ? '' : `${Math.round(pct * 100).toLocaleString('es')} %`;
  return <div className="hcs-plan" data-tone={tone} data-over={over ? '' : undefined} aria-busy={budget.loading || undefined}>
    <div className="hcs-plan__top">
      <span className="hcs-plan__icon"><Icon name="bolt" size={16} /></span>
      <span className="hcs-plan__label">Gasto · {month}</span>
      {planLabel ? <span className="hcs-plan__chip">{planLabel}</span> : null}
    </div>
    <p className="hcs-plan__amount">
      <strong>{budget.loading ? '—' : money(spent)}</strong>
      {limit ? <span>de {money(limit)}</span> : null}
      {percent ? <em>{percent}</em> : null}
    </p>
    <span className="hcs-plan__bar" role="progressbar" aria-label="Gasto del mes frente a tu límite" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={pct === null ? undefined : Math.min(100, Math.round(pct * 100))}><i style={{ width: `${pct === null ? 0 : Math.min(100, pct * 100)}%` }} /></span>
    <div className="hcs-plan__foot">
      <span className="hcs-plan__status" role="status"><i aria-hidden="true" />{status}</span>
      <button type="button" className="hcs-link" onClick={onOpen} aria-label={`${limit ? 'Ajustar' : 'Poner'} tu límite de gasto`}>{limit ? 'Ajustar' : 'Poner límite'}</button>
    </div>
  </div>;
}

function NewMenu({ items }) {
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
  return <div className="hcs-new" ref={wrap} onKeyDown={open ? onKey : undefined}>
    <button ref={button} type="button" className="hcs-new__button" aria-label="Crear" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <Icon name="plus" size={18} /><span>Nuevo</span><span className="hcs-new__chevron"><Icon name="chevron" size={14} /></span>
    </button>
    {open ? <div className="hcs-menu" role="menu" aria-label="Crear">
      {items.map(item => <button key={item.id} type="button" role="menuitem" tabIndex={-1} className="hcs-menu__item" onClick={() => { close(false); item.run(); }}>
        <span className="hcs-item__icon">{item.icon}</span><span>{item.label}</span>
      </button>)}
    </div> : null}
  </div>;
}

/**
 * La barra completa. `panels` son los paneles ya construidos (calendario, bitácora…), que aquí solo se acomodan en su vista y en su
 * desplegable; `section` es la sección abierta del Centro de información y `onSection` la abre.
 */
export default function SideNav({ panels, section, onSection, onNavigate, compact = false }) {
  const stored = React.useMemo(readStore, []);
  const [tab, setTab] = React.useState(() => (TABS.some(t => t.id === stored.tab) ? stored.tab : 'inicio'));
  const [open, setOpen] = React.useState(() => ({ ...DEFAULT_OPEN, ...(compact ? { calendar: false, budget: false } : {}), ...(stored.open || {}) }));
  const [folded, setFolded] = React.useState(() => !compact && stored.folded === true);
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

  React.useEffect(() => { writeStore({ tab, open, folded }); }, [tab, open, folded]);
  React.useEffect(() => { if (section) setActive(section); }, [section]);
  // Panel plegado: solo queda el riel y la columna se angosta (la fila de Hashcod Command se reacomoda sola).
  React.useEffect(() => {
    document.body.classList.toggle('hcs-folded', folded);
    return () => document.body.classList.remove('hcs-folded');
  }, [folded]);

  const toggle = React.useCallback(id => setOpen(prev => ({ ...prev, [id]: !prev[id] })), []);
  const showTab = React.useCallback(id => { setTab(id); setFolded(false); }, []);
  // Lleva a un panel: su vista, su desplegable abierto y a la vista.
  const reveal = React.useCallback((tabId, foldId) => {
    showTab(tabId);
    setOpen(prev => ({ ...prev, [foldId]: true }));
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const node = root.current?.querySelector(`[data-fold="${foldId}"]`);
      node?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      node?.querySelector('.hcs-fold__toggle')?.focus({ preventScroll: true });
    }));
  }, [showTab]);
  const go = React.useCallback((value, item) => { setActive(value); onNavigate(value, item); }, [onNavigate]);
  const openSection = React.useCallback(value => { setActive(value); onSection(value); }, [onSection]);

  const counts = { 'info-tools': TOOL_TARGETS.length, 'info-commands': COMMANDS.length, 'info-files': files };
  const meta = value => {
    if (value === 'info-status') return <span className={`hcs-dot${online ? ' is-ok' : ' is-off'}`} title={online ? 'En línea' : 'Sin conexión'} aria-label={online ? 'En línea' : 'Sin conexión'} />;
    const n = counts[value];
    return Number.isFinite(n) ? <span className="hcs-count">{n.toLocaleString('es')}</span> : null;
  };
  const infoItem = s => <NavItem key={s.value} id={s.value} icon={INFO_ICON[s.value]} label={s.label} meta={meta(s.value)} active={active === s.value} onClick={() => openSection(s.value)} />;
  const aiLogo = a => <img src={logoUrl(a.id)} alt="" width="18" height="18" draggable="false" decoding="async" />;
  const aiRow = a => {
    const isOpen = ai.open === a.id, keyed = ai.keys.has(a.id);
    return <li key={a.id}><button type="button" className="hcs-ai" data-ai={a.id} aria-pressed={isOpen} aria-label={`${a.name} (${a.by})${keyed ? ', con clave guardada' : ''}`} onClick={() => openAi(a)}>
      {aiLogo(a)}
      <span className="hcs-ai__name">{a.name}</span>
      <span className="hcs-ai__state">{isOpen ? 'abierto' : keyed ? <Icon name="check" size={15} /> : <small>{a.by}</small>}</span>
    </button></li>;
  };

  const panel = id => panels[id] || null;
  const PANEL_TITLES = { calendar: 'Calendario', peak: 'Horas pico', journal: 'Bitácora', activity: 'Actividad', budget: 'Tu límite', ussd: 'Acceso USSD', invite: 'Invitar' };
  const PANEL_ICON = { calendar: 'calendar', peak: 'peak', journal: 'journal', activity: 'activity', budget: 'budget', ussd: 'ussd', invite: 'invite' };
  const AGENDA = ['calendar', 'peak', 'journal', 'activity'];
  const CUENTA = ['budget', 'ussd', ...(plan?.pro ? ['invite'] : [])];
  const foldFor = (id, tabId) => <Fold key={id} id={id} title={PANEL_TITLES[id]} open={Boolean(open[id])} onToggle={toggle}>
    <div className="hcs-panel" data-panel={id} data-tab={tabId}>{panel(id)}</div>
  </Fold>;

  const createItems = [
    { id: 'command', label: 'Nuevo comando', icon: <Icon name="commands" />, run: () => { if (window.dispatchEvent(new CustomEvent('hashcod:open-command', { cancelable: true }))) openSection('info-commands'); } },
    { id: 'notes', label: 'Nueva nota', icon: <Icon name="documents" />, run: () => { if (window.dispatchEvent(new CustomEvent('hashcod:open-notes', { cancelable: true }))) openSection('info-tools'); } },
    { id: 'documents', label: 'Nuevo documento', icon: <Icon name="documents" />, run: () => go('documents', null) },
    { id: 'files', label: 'Subir a Files', icon: <Icon name="upload" />, run: () => { if (!clickTarget('#d5FileVaultTrigger')) openSection('info-files'); } },
    { id: 'chat', label: 'Chat con una IA', icon: aiLogo(AIS[0]), run: () => openAi(AIS[0]) },
    ...(plan?.pro ? [{ id: 'invite', label: 'Invitar (5 días)', icon: <Icon name="invite" />, run: () => reveal('cuenta', 'invite') }] : []),
  ];

  // ——— búsqueda: todo lo que tiene la barra ———
  const index = React.useMemo(() => [
    ...INFO_SECTIONS.map(s => ({ id: s.value, label: s.label, hint: s.title, icon: <Icon name={INFO_ICON[s.value]} />, run: () => openSection(s.value) })),
    { id: 'buttons', label: 'Botones', hint: 'Componentes', icon: <Icon name="buttons" />, run: () => go('buttons', { value: 'buttons', label: 'Botones' }) },
    { id: 'overlays', label: 'Capas', hint: 'Componentes', icon: <Icon name="layers" />, run: () => go('overlays', { value: 'overlays', label: 'Capas' }) },
    { id: 'documents', label: 'Documents', hint: 'Documentos y textos legales', icon: <Icon name="documents" />, run: () => go('documents', { value: 'documents', label: 'Documents' }) },
    ...AGENDA.map(id => ({ id, label: PANEL_TITLES[id], hint: 'Agenda', icon: <Icon name={PANEL_ICON[id]} />, run: () => reveal('agenda', id) })),
    ...['budget', 'ussd', ...(plan?.pro ? ['invite'] : [])].map(id => ({ id, label: PANEL_TITLES[id], hint: 'Cuenta', icon: <Icon name={PANEL_ICON[id]} />, run: () => reveal('cuenta', id) })),
    ...AIS.map(a => ({ id: `ai-${a.id}`, label: a.name, hint: `IA · ${a.by}`, icon: aiLogo(a), run: () => openAi(a) })),
  ], [openSection, go, reveal, plan?.pro]);
  const results = React.useMemo(() => {
    const q = normalize(query.trim());
    if (!q) return [];
    return index.filter(item => normalize(`${item.label} ${item.hint}`).includes(q));
  }, [index, query]);
  const closeSearch = React.useCallback(() => { setSearching(false); setQuery(''); requestAnimationFrame(() => searchButton.current?.focus()); }, []);
  const openSearch = () => { setFolded(false); setSearching(true); };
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

  // ——— riel (lista de pestañas vertical; flechas arriba/abajo, y también izquierda/derecha) ———
  const onRailKey = event => {
    const i = TABS.findIndex(t => t.id === tab);
    let next = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = TABS[(i + 1) % TABS.length];
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = TABS[(i - 1 + TABS.length) % TABS.length];
    else if (event.key === 'Home') next = TABS[0];
    else if (event.key === 'End') next = TABS[TABS.length - 1];
    if (!next) return;
    event.preventDefault();
    showTab(next.id);
    requestAnimationFrame(() => root.current?.querySelector(`#hcs-tab-${next.id}`)?.focus());
  };

  const name = session?.signedIn && session.email ? session.email.split('@')[0] : '';
  const planLabel = plan?.pro ? 'Premium+' : plan?.guest ? 'Invitado' : plan?.trial ? 'Mes de prueba' : plan ? 'Plan gratis' : '';
  const current = TABS.find(t => t.id === tab) || TABS[0];
  const railButton = (label, iconName, onClick, extra = {}) => <button type="button" className="hcs-rail__btn" aria-label={label} title={label} onClick={onClick} {...extra}><Icon name={iconName} size={20} /></button>;

  return <aside ref={root} className="hcs" aria-label="Barra lateral de Hashcod Codespace" data-tab={tab} data-folded={folded ? '' : undefined} data-searching={searching ? '' : undefined}>
    <nav className="hcs-rail" aria-label="Vistas y atajos">
      <div className="hcs-rail__tabs" role="tablist" aria-label="Vistas de la barra" aria-orientation="vertical" onKeyDown={onRailKey}>
        {TABS.map(t => <button key={t.id} id={`hcs-tab-${t.id}`} type="button" role="tab" className="hcs-rail__btn hcs-tab" aria-selected={tab === t.id} aria-controls={`hcs-panel-${t.id}`}
          aria-label={t.label} title={t.label} tabIndex={tab === t.id ? 0 : -1} onClick={() => showTab(t.id)}>
          <Icon name={t.icon} size={20} /><span className="hcs-tab__label">{t.label}</span>
        </button>)}
      </div>
      <span className="hcs-rail__sep" aria-hidden="true" />
      {railButton('Buscar en la barra', 'search', () => (searching ? closeSearch() : openSearch()), { 'aria-pressed': searching })}
      {railButton('Documents', 'documents', () => go('documents', { value: 'documents', label: 'Documents' }))}
      <span className="hcs-rail__grow" aria-hidden="true" />
      {railButton('Ayuda', 'help', () => openSection('info-help'))}
      {railButton('Inicio rápido', 'start', () => openSection('info-start'), { className: 'hcs-rail__btn hcs-rail__btn--boxed' })}
      <button type="button" className="hcs-rail__me" onClick={() => openSection('info-account')} title="Mi cuenta"
        aria-label={`Mi cuenta${name ? ` · ${name}` : ''}${planLabel ? ` · ${planLabel}` : ''}`}>
        {name ? name.slice(0, 1).toUpperCase() : <Icon name="account" size={20} />}
      </button>
    </nav>

    <div className="hcs-body" hidden={folded}>
      <header className="hcs-head">
        <img className="hcs-wordmark" src={WORDMARK} alt="crosspiece" width="92" height="38" draggable="false" decoding="async" />
        <span className="hcs-crumb" aria-hidden="true">/</span>
        <span className="hcs-crumb hcs-crumb--current">{current.label}</span>
      </header>

      <div className="hcs-title">
        <h2>{searching ? 'Buscar' : current.label}<SubscriptionBadge plan={plan} /></h2>
        <span className="hcs-title__actions">
          <button ref={searchButton} type="button" className="hcs-icon-btn" aria-label={searching ? 'Cerrar la búsqueda' : 'Buscar en la barra'} aria-expanded={searching} aria-controls="hcs-search"
            onClick={() => (searching ? closeSearch() : openSearch())}><Icon name={searching ? 'close' : 'search'} /></button>
          {!compact ? <button type="button" className="hcs-icon-btn" aria-label="Plegar el panel" title="Plegar el panel" onClick={() => setFolded(true)}><Icon name="collapse" /></button> : null}
        </span>
      </div>

      {searching ? <div className="hcs-search" id="hcs-search">
        <span className="hcs-search__field">
          <Icon name="search" size={16} />
          <input ref={searchInput} type="search" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={onSearchKey}
            placeholder="Secciones, paneles, IA…" aria-label="Buscar en la barra" aria-controls="hcs-results" autoComplete="off" spellCheck={false} />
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
          <div className="hcs-tabpanel" id="hcs-panel-inicio" role="tabpanel" aria-labelledby="hcs-tab-inicio" hidden={tab !== 'inicio'}>
            <NewMenu items={createItems} />
            <nav className="hcs-nav" aria-label="Centro de información">
              {INFO_SECTIONS.filter(s => PRIMARY.includes(s.value)).map(infoItem)}
            </nav>
            <div className="hcs-speed"><span className="hcs-speed__label"><Icon name="status" size={16} />Conexión</span>{panel('speed')}</div>

            <Fold id="center" title="Centro" count={INFO_SECTIONS.length - PRIMARY.length} open={Boolean(open.center)} onToggle={toggle}>
              <div className="hcs-nav">{INFO_SECTIONS.filter(s => !PRIMARY.includes(s.value)).map(infoItem)}</div>
            </Fold>

            <Fold id="project" title="Proyecto" open={Boolean(open.project)} onToggle={toggle}>
              <div className="hcs-nav">
                <div className="hcs-root"><span className="hcs-item__icon"><Icon name="project" /></span><span className="hcs-item__label">Hashcod Codespace</span><span className="hcs-count">3</span></div>
                <div className="hcs-tree">
                  <NavItem branch id="buttons" icon="buttons" label="Botones" active={active === 'buttons'} onClick={() => go('buttons', { value: 'buttons', label: 'Botones' })} />
                  <NavItem branch id="overlays" icon="layers" label="Capas" active={active === 'overlays'} onClick={() => go('overlays', { value: 'overlays', label: 'Capas' })} />
                  <NavItem branch id="documents" icon="documents" label="Documents" active={active === 'documents'} onClick={() => go('documents', { value: 'documents', label: 'Documents' })} />
                </div>
              </div>
            </Fold>

            <Fold id="try" title="Probar" open={Boolean(open.try)} onToggle={toggle}
              action={<button type="button" className="hcs-icon-btn hcs-icon-btn--small" aria-label="Ver las 10 IA" title="Ver las 10 IA" onClick={() => showTab('ia')}><Icon name="arrow" size={16} /></button>}>
              <ul className="hcs-ais" aria-label="IA para probar">{AIS.filter(a => TRY.includes(a.id)).map(aiRow)}</ul>
            </Fold>
          </div>

          <div className="hcs-tabpanel" id="hcs-panel-agenda" role="tabpanel" aria-labelledby="hcs-tab-agenda" hidden={tab !== 'agenda'}>
            {AGENDA.map(id => foldFor(id, 'agenda'))}
          </div>

          <div className="hcs-tabpanel" id="hcs-panel-cuenta" role="tabpanel" aria-labelledby="hcs-tab-cuenta" hidden={tab !== 'cuenta'}>
            {CUENTA.map(id => foldFor(id, 'cuenta'))}
          </div>

          <div className="hcs-tabpanel" id="hcs-panel-ia" role="tabpanel" aria-labelledby="hcs-tab-ia" hidden={tab !== 'ia'}>
            <button type="button" className="hcs-new__button hcs-new__button--plain" onClick={() => openAi(AIS[0])}><Icon name="add" size={18} /><span>Nuevo chat con Claude</span></button>
            <p className="hcs-eyebrow hcs-section-label">Inteligencias artificiales <span className="hcs-count">{ai.keys.size ? `${ai.keys.size}/${AIS.length}` : AIS.length}</span></p>
            <ul className="hcs-ais" aria-label="Inteligencias artificiales">{AIS.map(aiRow)}</ul>
          </div>
        </div>
      </div>

      <footer className="hcs-foot">
        <PlanCard budget={budget} plan={plan} onOpen={() => reveal('cuenta', 'budget')} />
      </footer>
    </div>
  </aside>;
}
