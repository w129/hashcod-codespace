import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '../animate-ui/accordion-radix';
import { Progress, ProgressIndicator } from '../animate-ui/progress';

// Usuarios > Sesiones: how many times each account has signed in and when. Data: GET /api/admin/sessions, built from the sign-in history every
// account keeps (counter + last 30 entries). Counting began when the history was deployed; older accounts only have Supabase's single last sign-in.

const nf = new Intl.NumberFormat('es');
const METHOD = { email: 'Correo', github: 'GitHub' };
const when = seconds => (seconds ? new Date(seconds * 1000).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const dayHeading = seconds => {
  const d = new Date(seconds * 1000), today = new Date(), y = new Date(Date.now() - 86400000);
  const same = (a, b) => a.toDateString() === b.toDateString();
  return same(d, today) ? 'Hoy' : same(d, y) ? 'Ayer' : d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
};
const clock = seconds => new Date(seconds * 1000).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });

const SearchIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>;
const RefreshIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 11-3-6.7M21 3v6h-6" /></svg>;

function useSessions() {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: s.data ? 'refreshing' : 'loading', error: '' }));
    try {
      const response = await fetch('/api/admin/sessions', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudieron leer las sesiones.');
      setState({ status: 'ok', data, error: '' });
    } catch (e) { setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudieron leer las sesiones.' })); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return [state, load] as const;
}

function Summary({ summary }) {
  const items = [['Entradas hoy', summary.today, 'inicios de sesión de hoy'], ['Últimos 7 días', summary.d7, `${nf.format(summary.accountsEntered7)} cuentas distintas`], ['Registradas en total', summary.recorded, `en ${nf.format(summary.accountsTracked)} cuentas`]];
  return <div className="hadm-sess-summary">{items.map(([title, value, note]) => <section key={title} className="hadm-card hadm-sess-stat">
    <h3>{title}</h3><p className="hadm-stat-value">{nf.format(value)}</p><p className="hadm-note">{note}</p>
  </section>)}</div>;
}

function ByAccount({ accounts }) {
  const max = Math.max(1, ...accounts.map(a => a.count));
  if (accounts.length === 0) return <p className="hadm-note hadm-pad">Ninguna cuenta coincide con la búsqueda.</p>;
  return <Accordion type="single" collapsible className="hadm-sess-list">
    {accounts.map(a => <AccordionItem key={a.email} value={a.email} className="hadm-sess-item">
      <AccordionTrigger className="hadm-sess-trigger">
        <span className="hadm-sess-row">
          <span className="hadm-acct-avatar" aria-hidden="true">{(a.email[0] || '?').toUpperCase()}</span>
          <span className="hadm-acct-main">
            <span className="hadm-acct-email">{a.email}</span>
            <span className="hadm-acct-meta"><span className="hadm-tag">{METHOD[a.provider] || a.provider}</span><span>última entrada {when(a.lastSignIn)}</span></span>
          </span>
          <span className="hadm-sess-count">
            <b>{a.recorded ? nf.format(a.count) : '—'}</b><span>{a.recorded ? (a.count === 1 ? 'entrada' : 'entradas') : 'sin registro'}</span>
            {a.recorded && <Progress value={Math.round((a.count / max) * 100)} className="hadm-bar" aria-label={`${a.email}: ${a.count} entradas`}><ProgressIndicator className="hadm-bar-fill" /></Progress>}
          </span>
        </span>
      </AccordionTrigger>
      <AccordionContent>
        {a.recent.length > 0
          ? <ol className="hadm-dates" aria-label={`Últimas entradas de ${a.email}`}>{a.recent.map(e => <li key={e.at}><span>{when(e.at)}</span><span className="hadm-tag">{METHOD[e.method]}</span></li>)}</ol>
          : <p className="hadm-note hadm-pad-sm">{a.lastSignIn ? `Su última entrada conocida fue ${when(a.lastSignIn)}. Es anterior al registro de entradas, por eso no hay más fechas.` : 'Esta cuenta todavía no ha iniciado sesión.'}</p>}
        {a.recorded && a.count > a.recent.length && <p className="hadm-note hadm-pad-sm">Se listan las últimas {a.recent.length} de {nf.format(a.count)}.</p>}
      </AccordionContent>
    </AccordionItem>)}
  </Accordion>;
}

function Feed({ feed }) {
  const groups = useMemo(() => {
    const out = [];
    for (const e of feed) { const h = dayHeading(e.at); if (!out.length || out.at(-1).h !== h) out.push({ h, rows: [] }); out.at(-1).rows.push(e); }
    return out;
  }, [feed]);
  if (feed.length === 0) return <p className="hadm-note hadm-pad">No hay entradas que mostrar.</p>;
  return <div className="hadm-feed">{groups.map(g => <section key={g.h}>
    <h3 className="hadm-feed-day">{g.h}</h3>
    <ol className="hadm-feed-list">{g.rows.map((e, i) => <li key={`${e.at}-${e.email}-${i}`}><span className="hadm-feed-time">{clock(e.at)}</span><span className="hadm-feed-email">{e.email}</span><span className="hadm-tag">{METHOD[e.method]}</span></li>)}</ol>
  </section>)}</div>;
}

export default function SessionsView() {
  const reduce = useReducedMotion();
  const tabId = useId(), searchId = useId();
  const [state, load] = useSessions();
  const [tab, setTab] = useState('accounts'), [query, setQuery] = useState('');
  const data = state.data;
  const q = query.trim().toLowerCase();
  const accounts = useMemo(() => (data ? data.accounts.filter(a => !q || a.email.toLowerCase().includes(q)) : []), [data, q]);
  const feed = useMemo(() => (data ? data.feed.filter(e => !q || e.email.toLowerCase().includes(q)) : []), [data, q]);
  return <div className="hadm-grid hadm-accounts hadm-sess">
    {data && <Summary summary={data.summary} />}
    <section className="hadm-card hadm-accounts-card" aria-labelledby={`${tabId}-title`}>
      <header className="hadm-card-head hadm-accounts-head">
        <div>
          <h2 id={`${tabId}-title`}>Sesiones</h2>
          <p className="hadm-note">{data ? (data.trackingSince ? `Entradas registradas desde ${when(data.trackingSince)}` : 'Aún no hay entradas registradas') : 'Leyendo las sesiones…'}</p>
        </div>
        <div className="hadm-accounts-tools">
          <label className="hadm-search" htmlFor={searchId}><SearchIcon /><input id={searchId} type="search" placeholder="Buscar por correo" value={query} autoComplete="off" onChange={e => setQuery(e.target.value)} /></label>
          <button type="button" className="hadm-icon-btn" aria-label="Actualizar sesiones" title="Actualizar" onClick={load} disabled={state.status === 'loading' || state.status === 'refreshing'}><RefreshIcon /></button>
        </div>
      </header>
      {state.status === 'error' && <p className="hadm-error-text hadm-pad" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}
      {state.status === 'loading' && <p className="hadm-note hadm-pad">Cargando…</p>}
      {data && <>
        <LayoutGroup id={tabId}>
          <div className="hadm-tabs" role="tablist">
            {[['accounts', 'Por cuenta'], ['feed', 'Actividad reciente']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className="hadm-tab" onClick={() => setTab(id)}>
              {label}{tab === id && <motion.span layoutId="hadm-sess-tab-line" className="hadm-tab-line" transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }} />}
            </button>)}
          </div>
        </LayoutGroup>
        <p className="hadm-password-note">Se cuenta cada inicio de sesión (con correo o con GitHub) desde que se activó el registro. De las cuentas anteriores solo se conoce su última entrada.</p>
        {tab === 'accounts' ? <ByAccount accounts={accounts} /> : <Feed feed={feed} />}
        {data.truncated && <p className="hadm-note hadm-pad">Se leyeron solo las primeras 20.000 cuentas.</p>}
      </>}
    </section>
  </div>;
}
