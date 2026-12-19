import React, { useCallback, useEffect, useId, useState } from 'react';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '../animate-ui/accordion-radix';
import { Highlight, HighlightItem } from '../animate-ui/highlight';
import { Progress, ProgressIndicator } from '../animate-ui/progress';
import HashcodLogo from '../HashcodLogo';
import AccountsView from './AccountsView';
import SessionsView from './SessionsView';
import InvitationsView from './InvitationsView';
import RentalCodesView, { RentalCodesWidget } from './RentalCodesView';
import SubscriptionsView from './SubscriptionsView';
import RaasSpendView from './RaasSpendView';
import RaasPricesView from './RaasPricesView';
import AiRequestsView from './AiRequestsView';
import ReviewRequestsView from './ReviewRequestsView';
import TokenizationRequestsView from './TokenizationRequestsView';
import ConstanciasView from './ConstanciasView';
import DgiiRegistryView from './DgiiRegistryView';
import MrnView from './MrnView';
import NodesView from './NodesView';
import NodeReportsView from './NodeReportsView';
import FactoryGateView from './FactoryGateView';
import SecurityView from './SecurityView';
import SearchView from './SearchView';
import DokployView from './DokployView';
import DokployIcon from './DokployIcon';
import OpencriptgView, { OpencriptgIcon } from './OpencriptgView';
import CcsView from './CcsView';
import MarketView from './MarketView';
import IntakeView from './IntakeView';
import { AreaSpark, MultiLine } from './charts';
import './admin.css';

// Administrator dashboard (layout after akveo/ngx-admin's e-commerce dashboard, MIT; see admin/UPSTREAM.md), built with Animate UI components in the
// platform's black-and-white palette. Every figure comes from GET /api/admin/user-stats (aggregates of the real accounts); nothing is invented here.

const Icon = ({ d, size = 18 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={d} /></svg>;
const ICON = {
  menu: 'M4 6h16M4 12h16M4 18h16', panel: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z', users: 'M19 21v-2a4 4 0 00-4-4H9a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z',
  bag: 'M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0', shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', out: 'M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9',
  market: 'M7 4v3M7 17v3M17 4v5M17 19v1M5 7h4v10H5zM15 9h4v10h-4z',
  mrn: 'M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18ZM12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18ZM12 5v13',
  up: 'M12 19V5M5 12l7-7 7 7', down: 'M12 5v14M19 12l-7 7-7-7', flat: 'M5 12h14', refresh: 'M21 12a9 9 0 11-3-6.7M21 3v6h-6',
  // Terminal CCS. Keyline: rectángulo horizontal 20×16.
  ccs: 'M2 4h20v16H2zM2 8h20M6 13h6',
};
const GROUP_ICON = { usuarios: ICON.users, negocio: ICON.bag, infraestructura: 'M3.5 4h17v6.5h-17zM3.5 13.5h17V20h-17zM7.5 7.25h.01M7.5 16.75h.01', seguridad: ICON.shield };
const MENU = [
  { id: 'panel', label: 'Panel', current: true },
  { id: 'secciones', group: 'SECCIONES' },
  { id: 'usuarios', label: 'Usuarios', children: [{ label: 'Cuentas', view: 'cuentas' }, { label: 'Sesiones', view: 'sesiones' }, { label: 'Invitaciones', view: 'invitaciones' }, { label: 'Códigos de alquiler', view: 'codigos-alquiler' }] },
  { id: 'negocio', label: 'Negocio', children: [{ label: 'Buscar solicitudes', view: 'buscar' }, { label: 'Suscripciones', view: 'suscripciones' }, { label: 'Gasto RaaS', view: 'gasto-raas' }, { label: 'Precios RaaS', view: 'precios-raas' }, { label: 'Solicitudes de IA', view: 'solicitudes-ia' }, { label: 'Revisar solicitudes', view: 'revisar-solicitudes' }, { label: 'Solicitudes de tokenización', view: 'solicitudes-tokenizacion' }, { label: 'Constancias (PSOT)', view: 'constancias' }, { label: 'Listado DGII (cédulas)', view: 'listado-dgii' }, { label: 'Entregas firmadas (D5)', view: 'entregas-firmadas' }] },
  { id: 'infraestructura', label: 'Infraestructura', children: [{ label: 'Servidores', view: 'servidores' }, { label: 'Denuncias', view: 'denuncias' }] },
  { id: 'seguridad', label: 'Seguridad', children: [{ label: 'Entrada de la Fábrica HIN', view: 'fabrica-hin' }, { label: 'Entradas de administrador', view: 'entradas-admin' }, { label: 'Registro de actividad', view: 'entradas-admin' }] },  // below everything: build and launch the users' platforms, one Dokploy project per DNI account (DokployView.jsx)
  { id: 'dokploy', label: 'Dokploy', view: 'dokploy', icon: 'dokploy' },
  // OpencriptG: el programa de escritorio en modo web, dentro del panel (OpencriptgView.jsx, docs/OPENCRIPTG_ADMIN.md)
  { id: 'opencriptg', label: 'OpencriptG', view: 'opencriptg', icon: 'opencriptg' },
  { id: 'ccs', label: 'CCS', view: 'ccs', icon: 'ccs' },
  { id: 'market', label: 'Mercado', view: 'mercado', icon: 'market' },
  { id: 'mrn', label: 'MRN', view: 'mrn', icon: 'mrn' },
];
const PROVIDER_LABEL = { email: 'Correo y contraseña', github: 'GitHub', google: 'Google', discord: 'Discord' };

const nf = new Intl.NumberFormat('es');
const pct = (n, total) => (total > 0 ? Math.round((n / total) * 100) : 0);
const dayLabel = date => new Date(`${date}T12:00:00`).toLocaleDateString('es', { weekday: 'short', day: 'numeric' });
const shortDay = date => { const [, m, d] = date.split('-'); return `${Number(d)}/${Number(m)}`; };
function change(now, before) {
  if (before > 0) { const v = Math.round(((now - before) / before) * 100); return { dir: v > 0 ? 'up' : v < 0 ? 'down' : 'flat', text: `${v > 0 ? '+' : ''}${v}% vs. periodo anterior` }; }
  return { dir: now > 0 ? 'up' : 'flat', text: 'sin periodo anterior para comparar' };
}

function useStats() {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: s.data ? 'refreshing' : 'loading', error: '' }));
    try {
      const response = await fetch('/api/admin/user-stats', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }            // the admin session ended
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudieron leer las estadísticas.');
      setState({ status: 'ok', data, error: '' });
    } catch (e) { setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudieron leer las estadísticas.' })); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return [state, load] as const;
}

function Card({ title, actions, className = '', children, ...rest }: { title?: React.ReactNode; actions?: React.ReactNode; className?: string; children?: React.ReactNode; [key: string]: any }) {
  return <section className={`hadm-card ${className}`} {...rest}>
    {(title || actions) && <header className="hadm-card-head"><h2>{title}</h2>{actions}</header>}
    {children}
  </section>;
}

function Select({ value, onChange, options, label }) {
  return <select className="hadm-select" value={value} aria-label={label} onChange={e => onChange(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>;
}

function Sidebar({ open, onClose, view, onView }) {
  return <>
    {open && <button type="button" className="hadm-scrim" aria-label="Cerrar menú" onClick={onClose} />}
    <aside className="hadm-sidebar" data-open={open} aria-label="Menú de administración">
      <nav>
        <Highlight hover mode="parent" controlledItems className="hadm-menu-hl" containerClassName="hadm-menu">
          {MENU.map(item => item.group
            ? <p key={item.id} className="hadm-menu-group">{item.group}</p>
            : item.children
              ? <Accordion key={item.id} type="single" collapsible defaultValue={item.children.some(c => c.view === view) ? item.id : undefined}>
                  <AccordionItem value={item.id} className="hadm-acc">
                    <HighlightItem value={item.id}><div><AccordionTrigger className="hadm-menu-link"><span className="hadm-menu-label"><Icon d={GROUP_ICON[item.id]} />{item.label}</span></AccordionTrigger></div></HighlightItem>
                    <AccordionContent>
                      <ul className="hadm-sub">{item.children.map(child => <li key={child.label}>{child.view
                        ? <button type="button" className="hadm-sub-item hadm-sub-link" aria-current={view === child.view ? 'page' : undefined} onClick={() => onView(child.view)}>{child.label}</button>
                        : <span className="hadm-sub-item" aria-disabled="true">{child.label}<em>pronto</em></span>}</li>)}</ul>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              : item.view
                ? <HighlightItem key={item.id} value={item.id}><a href={`/hashcod-admin#${item.view}`} className="hadm-menu-link hadm-menu-link--tool" aria-current={view === item.view || (item.view === 'opencriptg' && view === 'opencriptg-psot') ? 'page' : undefined} onClick={e => { e.preventDefault(); onView(item.view); }}><span className="hadm-menu-label">{item.icon === 'dokploy' ? <DokployIcon size={20} /> : item.icon === 'opencriptg' ? <OpencriptgIcon size={20} /> : <Icon d={ICON[item.icon] || ICON.panel} />}{item.label}</span></a></HighlightItem>
                : <HighlightItem key={item.id} value={item.id}><a href="/hashcod-admin" className="hadm-menu-link" aria-current={item.current && view === 'panel' ? 'page' : undefined} onClick={e => { e.preventDefault(); onView('panel'); }}><span className="hadm-menu-label"><Icon d={ICON.panel} />{item.label}</span></a></HighlightItem>)}
        </Highlight>
      </nav>
    </aside>
  </>;
}

function Header({ onMenu, state, onRefresh, view }) {
  const [busy, setBusy] = useState(false);
  async function leave() {
    setBusy(true);
    try { await fetch('/api/admin-device/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: '{}' }); }
    finally { window.location.assign('/'); }
  }
  const at = state.data ? new Date(state.data.generatedAt * 1000).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : '';
  return <header className="hadm-header">
    <button type="button" className="hadm-icon-btn hadm-menu-toggle" aria-label="Abrir o cerrar el menú" onClick={onMenu}><Icon d={ICON.menu} /></button>
    <a className="hadm-brand" href="/hashcod-admin" aria-label="Hashcod Codespace · Administración"><HashcodLogo className="hadm-logo" /><span>Admin</span></a>
    {view === 'panel' && <>
      <span className="hadm-preview" data-live={state.status === 'ok' || state.status === 'refreshing'}>
        {state.status === 'error' ? 'Sin datos' : state.data ? `Datos reales · actualizado ${at}` : 'Cargando…'}
      </span>
      <button type="button" className="hadm-icon-btn" aria-label="Actualizar estadísticas" title="Actualizar" onClick={onRefresh} disabled={state.status === 'loading' || state.status === 'refreshing'}><Icon d={ICON.refresh} size={16} /></button>
    </>}
    <div className="hadm-header-end">
      <span className="hadm-user"><span className="hadm-avatar" aria-hidden="true">A</span><span className="hadm-user-name">Administrador</span></span>
      <button type="button" className="hadm-leave" onClick={leave} disabled={busy}><Icon d={ICON.out} size={16} />Salir</button>
    </div>
  </header>;
}

function StatCard({ title, value, id, data, note, trend }) {
  return <Card className="hadm-stat" title={title}>
    <p className="hadm-stat-value">{value}</p>
    <p className="hadm-note">{trend && <span className={`hadm-trend hadm-trend--${trend}`}><Icon d={ICON[trend]} size={12} /></span>}{note}</p>
    <AreaSpark id={id} data={data} />
  </Card>;
}

function RecentCard({ daily }) {
  const last = daily.slice(-8);
  const rows = last.slice(1).map((d, i) => ({ ...d, before: last[i].new })).reverse();
  return <Card title="Registros por día" className="hadm-traffic">
    <ul className="hadm-rows">
      {rows.map(d => { const dir = d.new > d.before ? 'up' : d.new < d.before ? 'down' : 'flat'; return <li key={d.date}>
        <span className="hadm-row-name">{dayLabel(d.date)}</span><span className="hadm-row-count">{nf.format(d.new)}</span>
        <span className={`hadm-delta hadm-delta--${dir}`}><Icon d={ICON[dir]} size={13} />{d.new - d.before > 0 ? '+' : ''}{d.new - d.before}</span>
      </li>; })}
    </ul>
  </Card>;
}

function ChartsCard({ stats }) {
  const reduce = useReducedMotion();
  const tabId = useId();
  const [tab, setTab] = useState('new'), [days, setDays] = useState('30');
  const window = stats.daily.slice(-Number(days));
  const values = window.map(d => (tab === 'new' ? d.new : d.total));
  const step = Math.max(1, Math.ceil(window.length / 7));
  const labels = window.filter((_, i) => i % step === 0 || i === window.length - 1).map(d => shortDay(d.date));
  const series = [{ id: 'main', color: '#141413', data: values.length > 1 ? values : [0, 0], area: true, on: true }];
  const summary = [['Hoy', stats.new.today], ['7 días', stats.new.d7], ['30 días', stats.new.d30], ['Total', stats.total]];
  return <Card className="hadm-charts">
    <LayoutGroup id={tabId}>
      <div className="hadm-tabs" role="tablist">
        {[['new', 'Registros'], ['total', 'Total acumulado']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className="hadm-tab" onClick={() => setTab(id)}>
          {label}{tab === id && <motion.span layoutId="hadm-tab-underline" className="hadm-tab-line" transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }} />}
        </button>)}
      </div>
    </LayoutGroup>
    <div className="hadm-charts-body">
      <ul className="hadm-summary">{summary.map(([label, value]) => <li key={label}><span>{label}</span><b>{nf.format(value)}</b></li>)}</ul>
      <div className="hadm-chart-tools">
        <p className="hadm-note hadm-chart-title">{tab === 'new' ? 'Cuentas nuevas por día' : 'Cuentas registradas en total'}</p>
        <Select value={days} onChange={setDays} label="Periodo de la gráfica" options={[['7', '7 días'], ['30', '30 días'], ['90', '90 días']]} />
      </div>
      <MultiLine series={series} labels={labels} />
    </div>
  </Card>;
}

function MethodsCard({ stats }) {
  const entries = Object.entries(stats.providers as Record<string, number>);
  return <Card title="Cuentas por método de acceso" className="hadm-country">
    <div className="hadm-country-list">
      <h3>{nf.format(stats.total)} cuentas</h3>
      {entries.length === 0 ? <p className="hadm-note">Todavía no hay cuentas registradas.</p>
        : <ul>{entries.map(([name, n]) => <li key={name}><span className="hadm-method"><span>{PROVIDER_LABEL[name] || name}</span><b>{nf.format(n)} · {pct(n, stats.total)}%</b></span>
            <Progress value={pct(n, stats.total)} className="hadm-bar" aria-label={`${PROVIDER_LABEL[name] || name}: ${pct(n, stats.total)}%`}><ProgressIndicator className="hadm-bar-fill" /></Progress></li>)}</ul>}
    </div>
  </Card>;
}

function ProgressCard({ stats }) {
  const items = [
    ['Correo confirmado', stats.confirmed, 'del total de cuentas'],
    ['Activas en 30 días', stats.active30, 'han iniciado sesión este mes'],
    ['Activas en 7 días', stats.active7, 'han iniciado sesión esta semana'],
    ['Suspendidas', stats.banned, 'con acceso bloqueado'],
  ];
  return <Card className="hadm-progress-card">
    {items.map(([title, n, note]) => <div key={title} className="hadm-progress">
      <p className="hadm-sub-title">{title}</p>
      <p className="hadm-big">{nf.format(n)}</p>
      <Progress value={pct(n, stats.total)} className="hadm-bar hadm-bar--lg" aria-label={`${title}: ${pct(n, stats.total)}%`}><ProgressIndicator className="hadm-bar-fill" /></Progress>
      <p className="hadm-note">{pct(n, stats.total)}% {note}</p>
    </div>)}
  </Card>;
}

function Dashboard({ stats }) {
  const last30 = stats.daily.slice(-30);
  const w = change(stats.new.d7, stats.new.prev7), m = change(stats.new.d30, stats.new.prev30);
  return <div className="hadm-grid">
    {stats.truncated && <p className="hadm-warning" role="status">Se muestran solo las primeras 20.000 cuentas: las cifras pueden quedar por debajo del total real.</p>}
    <RentalCodesWidget />
    <div className="hadm-col hadm-col--a">
      <div className="hadm-two">
        <StatCard id="total" title="Usuarios registrados" value={nf.format(stats.total)} note={`+${nf.format(stats.new.d7)} esta semana`} trend={w.dir} data={last30.map(d => d.total)} />
        <StatCard id="new30" title="Nuevos en 30 días" value={nf.format(stats.new.d30)} note={m.text} trend={m.dir} data={last30.map(d => d.new)} />
      </div>
      <RecentCard daily={stats.daily} />
    </div>
    <div className="hadm-col hadm-col--b"><ChartsCard stats={stats} /></div>
    <div className="hadm-col hadm-col--c"><MethodsCard stats={stats} /></div>
    <div className="hadm-col hadm-col--d"><ProgressCard stats={stats} /></div>
  </div>;
}

const VIEWS = ['dokploy', 'opencriptg', 'opencriptg-psot', 'ccs', 'mercado', 'mrn', 'buscar', 'cuentas', 'sesiones', 'invitaciones', 'codigos-alquiler', 'suscripciones', 'gasto-raas', 'precios-raas', 'solicitudes-ia', 'revisar-solicitudes', 'solicitudes-tokenizacion', 'constancias', 'listado-dgii', 'entregas-firmadas', 'servidores', 'denuncias', 'fabrica-hin'];
const viewFromHash = () => { const v = window.location.hash.slice(1); return VIEWS.includes(v) ? v : 'panel'; };

export default function AdminApp() {
  const [menu, setMenu] = useState(false);
  const [view, setViewState] = useState(viewFromHash);
  const [state, load] = useStats();
  const setView = next => { window.history.replaceState(null, '', next === 'panel' ? window.location.pathname : `#${next}`); setViewState(next); setMenu(false); };
  useEffect(() => { const onHash = () => setViewState(viewFromHash()); window.addEventListener('hashchange', onHash); return () => window.removeEventListener('hashchange', onHash); }, []);
  useEffect(() => { const onKey = e => { if (e.key === 'Escape') setMenu(false); }; document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey); }, []);
  return <div className="hadm-app">
    <Header onMenu={() => setMenu(v => !v)} state={state} onRefresh={load} view={view} />
    <Sidebar open={menu} onClose={() => setMenu(false)} view={view} onView={setView} />
    <main className="hadm-main" id="hashcodAdminMain">
      {view === 'buscar' ? <SearchView />
        : view === 'cuentas' ? <AccountsView />
        : view === 'sesiones' ? <SessionsView />
        : view === 'invitaciones' ? <InvitationsView />
        : view === 'codigos-alquiler' ? <RentalCodesView />
        : view === 'suscripciones' ? <SubscriptionsView />
        : view === 'gasto-raas' ? <RaasSpendView />
        : view === 'precios-raas' ? <RaasPricesView />
        : view === 'solicitudes-ia' ? <AiRequestsView />
        : view === 'revisar-solicitudes' ? <ReviewRequestsView />
        : view === 'solicitudes-tokenizacion' ? <TokenizationRequestsView />
        : view === 'constancias' ? <ConstanciasView />
        : view === 'listado-dgii' ? <DgiiRegistryView />
        : view === 'entregas-firmadas' ? <IntakeView />
        : view === 'servidores' ? <NodesView />
        : view === 'denuncias' ? <NodeReportsView />
        : view === 'fabrica-hin' ? <FactoryGateView />
        : view === 'entradas-admin' ? <SecurityView />
        : view === 'dokploy' ? <DokployView />
        : view === 'opencriptg' || view === 'opencriptg-psot' ? <OpencriptgView key={view} tool={view === 'opencriptg-psot' ? 'psot' : ''} />
        : view === 'ccs' ? <CcsView />
        : view === 'mercado' ? <MarketView />
        : view === 'mrn' ? <MrnView />
        : state.data ? <Dashboard stats={state.data} />
        : <div className="hadm-grid"><RentalCodesWidget /><Card className="hadm-state" title={state.status === 'error' ? 'No se pudieron cargar las estadísticas' : 'Cargando estadísticas…'}>
            {state.status === 'error' ? <><p className="hadm-error-text" role="alert">{state.error}</p><button type="button" className="hadm-leave" onClick={load}>Reintentar</button></> : <p className="hadm-note">Leyendo las cuentas registradas.</p>}
          </Card></div>}
      {state.status === 'error' && state.data && <p className="hadm-warning" role="alert">No se pudo actualizar: {state.error}</p>}
    </main>
  </div>;
}
