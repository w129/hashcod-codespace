import React, { useEffect, useId, useState } from 'react';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '../animate-ui/accordion-radix';
import { Checkbox, CheckboxIndicator } from '../animate-ui/checkbox';
import { Highlight, HighlightItem } from '../animate-ui/highlight';
import { Progress, ProgressIndicator } from '../animate-ui/progress';
import HashcodLogo from '../HashcodLogo';
import { AreaSpark, CountryMap, MultiLine } from './charts';
import { COUNTRIES, MENU, PERIODS, PROGRESS, SUMMARY, TRAFFIC, chartSeries } from './data';
import './admin.css';

// Administrator dashboard (layout after akveo/ngx-admin's e-commerce dashboard, MIT; see admin/UPSTREAM.md), built with Animate UI components
// in the platform's black-and-white palette. All figures are EXAMPLE data until the owner defines the real admin sections.

const Icon = ({ d, size = 18 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={d} /></svg>;
const ICON = {
  menu: 'M4 6h16M4 12h16M4 18h16', panel: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z', users: 'M19 21v-2a4 4 0 00-4-4H9a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z',
  bag: 'M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0', shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', out: 'M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9',
  up: 'M12 19V5M5 12l7-7 7 7', down: 'M12 5v14M19 12l-7 7-7-7', close: 'M18 6L6 18M6 6l12 12',
};
const GROUP_ICON = { usuarios: ICON.users, negocio: ICON.bag, seguridad: ICON.shield };

function Card({ title, actions, className = '', children, ...rest }) {
  return <section className={`hadm-card ${className}`} {...rest}>
    {(title || actions) && <header className="hadm-card-head"><h2>{title}</h2>{actions}</header>}
    {children}
  </section>;
}

function Select({ value, onChange, options, label }) {
  return <select className="hadm-select" value={value} aria-label={label} onChange={e => onChange(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>;
}

function Sidebar({ open, onClose }) {
  return <>
    {open && <button type="button" className="hadm-scrim" aria-label="Cerrar menú" onClick={onClose} />}
    <aside className="hadm-sidebar" data-open={open} aria-label="Menú de administración">
      <nav>
        <Highlight hover mode="parent" controlledItems className="hadm-menu-hl" containerClassName="hadm-menu">
          {MENU.map(item => item.group
            ? <p key={item.id} className="hadm-menu-group">{item.group}</p>
            : item.children
              ? <Accordion key={item.id} type="single" collapsible>
                  <AccordionItem value={item.id} className="hadm-acc">
                    <HighlightItem value={item.id}><div><AccordionTrigger className="hadm-menu-link"><span className="hadm-menu-label"><Icon d={GROUP_ICON[item.id]} />{item.label}</span></AccordionTrigger></div></HighlightItem>
                    <AccordionContent>
                      <ul className="hadm-sub">{item.children.map(child => <li key={child}><span className="hadm-sub-item" aria-disabled="true">{child}<em>pronto</em></span></li>)}</ul>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              : <HighlightItem key={item.id} value={item.id}><a href="/hashcod-admin" className="hadm-menu-link" aria-current={item.current ? 'page' : undefined}><span className="hadm-menu-label"><Icon d={ICON.panel} />{item.label}</span></a></HighlightItem>)}
        </Highlight>
      </nav>
    </aside>
  </>;
}

function Header({ onMenu }) {
  const [busy, setBusy] = useState(false);
  async function leave() {
    setBusy(true);
    try { await fetch('/api/admin-device/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: '{}' }); }
    finally { window.location.assign('/'); }
  }
  return <header className="hadm-header">
    <button type="button" className="hadm-icon-btn hadm-menu-toggle" aria-label="Abrir o cerrar el menú" onClick={onMenu}><Icon d={ICON.menu} /></button>
    <a className="hadm-brand" href="/hashcod-admin" aria-label="Hashcod Codespace · Administración"><HashcodLogo className="hadm-logo" /><span>Admin</span></a>
    <span className="hadm-preview" title="Las cifras son de ejemplo hasta definir las secciones reales">Vista previa · datos de ejemplo</span>
    <div className="hadm-header-end">
      <span className="hadm-user"><span className="hadm-avatar" aria-hidden="true">A</span><span className="hadm-user-name">Administrador</span></span>
      <button type="button" className="hadm-leave" onClick={leave} disabled={busy}><Icon d={ICON.out} size={16} />Salir</button>
    </div>
  </header>;
}

function StatCard({ title, value, id, data, note }) {
  return <Card className="hadm-stat" title={title}>
    <p className="hadm-stat-value">{value}</p>
    <p className="hadm-note">{note}</p>
    <AreaSpark id={id} data={data} />
  </Card>;
}

function TrafficCard() {
  const [period, setPeriod] = useState('week');
  return <Card title="Tráfico" className="hadm-traffic" actions={<Select value={period} onChange={setPeriod} label="Periodo del tráfico" options={[['week', 'semana'], ['month', 'mes'], ['year', 'año']]} />}>
    <ul className="hadm-rows">
      {TRAFFIC[period].map(([name, count, delta, dir]) => <li key={`${period}-${name}`}>
        <span className="hadm-row-name">{name}</span><span className="hadm-row-count">{count.toLocaleString('es')}</span>
        <span className={`hadm-delta hadm-delta--${dir}`}><Icon d={dir === 'up' ? ICON.up : ICON.down} size={13} />{delta}%</span>
      </li>)}
    </ul>
  </Card>;
}

function ChartsCard() {
  const reduce = useReducedMotion();
  const tabId = useId();
  const [tab, setTab] = useState('orders'), [period, setPeriod] = useState('week');
  const [on, setOn] = useState({ paid: true, canceled: true, all: true });
  const series = chartSeries(tab, period).map(s => ({ ...s, on: on[s.id] }));
  return <Card className="hadm-charts">
    <LayoutGroup id={tabId}>
      <div className="hadm-tabs" role="tablist">
        {[['orders', 'Solicitudes'], ['profit', 'Ingresos']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className="hadm-tab" onClick={() => setTab(id)}>
          {label}{tab === id && <motion.span layoutId="hadm-tab-underline" className="hadm-tab-line" transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }} />}
        </button>)}
      </div>
    </LayoutGroup>
    <div className="hadm-charts-body">
      <ul className="hadm-summary">{SUMMARY[tab].map(([label, value]) => <li key={label}><span>{label}</span><b>{value}</b></li>)}</ul>
      <div className="hadm-chart-tools">
        <div className="hadm-legend" role="group" aria-label="Series visibles">
          {series.map(s => <label key={s.id} className="hadm-legend-item">
            <Checkbox checked={s.on} onCheckedChange={v => setOn(o => ({ ...o, [s.id]: v === true }))} className="hadm-check" style={{ '--hadm-series': s.color }} aria-label={s.label}>
              <CheckboxIndicator className="hadm-check-mark" />
            </Checkbox>{s.label}
          </label>)}
        </div>
        <Select value={period} onChange={setPeriod} label="Periodo de la gráfica" options={[['week', 'semana'], ['month', 'mes'], ['year', 'año']]} />
      </div>
      <MultiLine series={series} labels={PERIODS[period].labels} />
    </div>
  </Card>;
}

function CountryCard() {
  return <Card title="Pedidos por país" className="hadm-country">
    <div className="hadm-country-body">
      <CountryMap />
      <div className="hadm-country-list">
        <h3>Estados Unidos</h3>
        <ul>{COUNTRIES.map(c => <li key={c.name}><span>{c.name}</span><Progress value={c.value} className="hadm-bar" aria-label={`${c.name}: ${c.value}%`}><ProgressIndicator className="hadm-bar-fill" /></Progress></li>)}</ul>
      </div>
    </div>
  </Card>;
}

function ProgressCard() {
  return <Card className="hadm-progress-card">
    {PROGRESS.map(p => <div key={p.title} className="hadm-progress">
      <p className="hadm-sub-title">{p.title}</p>
      <p className="hadm-big">{p.value}</p>
      <Progress value={p.progress} className="hadm-bar hadm-bar--lg" aria-label={`${p.title}: ${p.progress}%`}><ProgressIndicator className="hadm-bar-fill" /></Progress>
      <p className="hadm-note">{p.note}</p>
    </div>)}
  </Card>;
}

export default function AdminApp() {
  const [menu, setMenu] = useState(false);
  useEffect(() => { const onKey = e => { if (e.key === 'Escape') setMenu(false); }; document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey); }, []);
  return <div className="hadm-app">
    <Header onMenu={() => setMenu(v => !v)} />
    <Sidebar open={menu} onClose={() => setMenu(false)} />
    <main className="hadm-main" id="hashcodAdminMain">
      <div className="hadm-grid">
        <div className="hadm-col hadm-col--a">
          <div className="hadm-two">
            <StatCard id="profit" title="Ingresos" value="572,900" note="+ 24% vs. semana pasada" data={[8, 14, 11, 19, 16, 24, 21, 30, 27, 34]} />
            <StatCard id="requests" title="Solicitudes" value="41,895" note="+ 8% vs. semana pasada" data={[30, 26, 33, 24, 31, 22, 27, 18, 24, 20]} />
          </div>
          <TrafficCard />
        </div>
        <div className="hadm-col hadm-col--b"><ChartsCard /></div>
        <div className="hadm-col hadm-col--c"><CountryCard /></div>
        <div className="hadm-col hadm-col--d"><ProgressCard /></div>
      </div>
    </main>
  </div>;
}
