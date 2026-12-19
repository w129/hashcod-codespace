import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import ServerIcon from '../nodes/ServerIcon';
import { gbText } from '../nodes/NodesTool';

// Infraestructura > Servidores: every server users linked with the local agent (phase 1: registration and presence).
// The administrator sees owner, state and last signal and can suspend, resume or delete a server. Nothing here runs
// anything on the users' machines. GET /api/admin/nodes, POST /api/admin/node (behind adminRequire()).
const FILTERS = [['all', 'Todos'], ['online', 'En línea'], ['offline', 'Desconectados'], ['paused', 'Pausados'], ['suspended', 'Suspendidos'], ['over', 'Límite alcanzado'], ['pro', 'Premium+'], ['outside', 'Fuera de plan']];
const stateOf = s => (s.status === 'suspended' ? 'suspended' : s.status === 'paused' ? 'paused' : s.online ? 'online' : 'offline');
const LABEL = { online: 'En línea', offline: 'Desconectado', paused: 'Pausado', suspended: 'Suspendido' };
const ago = ts => {
  if (!ts) return 'nunca';
  const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
  return s < 60 ? 'hace segundos' : s < 3600 ? `hace ${Math.round(s / 60)} min` : s < 86400 ? `hace ${Math.round(s / 3600)} h` : new Date(ts * 1000).toLocaleDateString('es', { dateStyle: 'medium' });
};
const SearchIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
const RefreshIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 11-3-6.7M21 3v6h-6" /></svg>;

export default function NodesView() {
  const reduce = useReducedMotion();
  const searchId = useId();
  const [state, setState] = useState<{ status: string; servers: any[]; totals: any; error: string; defaultQuotaGb?: any; plans?: any }>({ status: 'loading', servers: [], totals: null, error: '' });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [pending, setPending] = useState({ id: '', action: '', reason: '', gb: '' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/nodes', { credentials: 'same-origin', cache: 'no-store' });
      if (response.status === 403) { window.location.assign('/'); return; }
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudieron leer los servidores.');
      setState({ status: 'ok', servers: data.servers, totals: data.totals, defaultQuotaGb: data.defaultQuotaGb, plans: data.plans || null, error: '' });
    } catch (e) { setState(s => ({ ...s, status: s.servers.length ? 'ok' : 'error', error: e.message })); }
  }, []);
  useEffect(() => { load(); const id = setInterval(load, 15000); return () => clearInterval(id); }, [load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.servers.filter(s => (filter === 'all' || (filter === 'over' ? s.usage?.over : filter === 'pro' ? s.plan?.pro : filter === 'outside' ? s.plan?.overPlan : stateOf(s) === filter))
      && (!q || [s.name, s.ownerEmail, `#${s.number}`, String(s.number), s.os].some(v => v && String(v).toLowerCase().includes(q))));
  }, [state.servers, filter, query]);

  const run = async () => {
    const { id, action, reason } = pending;
    setBusy(true); setMessage('');
    try {
      const gb = pending.gb === '' ? 0 : Number(pending.gb);
      if (action === 'quota' && (!Number.isInteger(gb) || gb < 0 || gb > 100000)) throw new Error('Escribe un número entero de GB (0 = el límite de siempre).');
      const response = await fetch('/api/admin/node', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action, reason, gb }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo completar la acción.');
      setMessage({ delete: 'Servidor eliminado. Su agente se desconectará en la próxima señal.', suspend: 'Servidor suspendido.', resume: 'Servidor reactivado.', quota: 'Límite de tráfico guardado.', 'reset-usage': 'Consumo del mes reiniciado: el servidor vuelve a publicarse.' }[action]);
      setPending({ id: '', action: '', reason: '', gb: '' });
      await load();
    } catch (e) { setMessage(e.message); }
    setBusy(false);
  };

  const t = state.totals;
  return <div className="hadm-grid">
    <section className="hadm-card hadm-docs hadm-nodes" aria-labelledby="hadm-nodes-title">
      <header className="hadm-card-head hadm-docs-head">
        <div className="hadm-docs-titles">
          <span className="hadm-review-mark" aria-hidden="true"><ServerIcon className="hadm-nodes-icon" /></span>
          <div><h2 id="hadm-nodes-title">Servidores</h2>
            <p className="hadm-note">{t ? `${t.all} conectados a Hashcod · ${t.online} en línea · ${t.suspended} suspendidos · ${t.overQuota} con el límite alcanzado · Gratis ${state.plans ? `${state.plans.free.servers} servidor · ${state.plans.free.gb} GB/mes${state.plans.free.public ? '' : ' · solo privado'}` : `${state.defaultQuotaGb} GB/mes`}${state.plans ? ` · Premium+ ${state.plans.pro.servers} servidores · ${state.plans.pro.gb} GB/mes` : ''}` : 'Leyendo los servidores…'}</p></div>
        </div>
        <div className="hadm-accounts-tools">
          <label className="hadm-search" htmlFor={searchId}><SearchIcon /><input id={searchId} type="search" aria-label="Buscar servidor o dueño" placeholder="Buscar servidor o dueño" value={query} autoComplete="off" onChange={e => setQuery(e.target.value)} /></label>
          <button type="button" className="hadm-icon-btn" aria-label="Actualizar servidores" title="Actualizar" onClick={load}><RefreshIcon /></button>
        </div>
      </header>
      <p className="hadm-password-note">Los usuarios conectan sus propios equipos con el agente local. Aquí ves cada uno y puedes suspenderlo o eliminarlo; la plataforma no ejecuta nada en esos equipos. Cada servidor se publica en su propio subdominio https (s + número) con Cloudflare Tunnel; al suspenderlo, su dirección deja de responder al instante.</p>
      <div className="hadm-docs-filters" role="group" aria-label="Filtrar por estado">
        {FILTERS.map(([id, label]) => <button key={id} type="button" className="hadm-docs-filter" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
      </div>
      {message && <p className="hadm-note hadm-nodes-message" role="status">{message}</p>}
      {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}
      {state.status === 'loading' && <ul className="hadm-docs-list" aria-hidden="true">{[0, 1, 2].map(i => <li key={i} className="hadm-doc hadm-doc--skeleton"><span /><span /></li>)}</ul>}
      {state.status === 'ok' && shown.length === 0 && <div className="hadm-docs-empty">
        <p className="hadm-docs-empty-title">{state.servers.length ? 'Ningún servidor coincide' : 'Todavía no hay servidores conectados'}</p>
        <p className="hadm-note">{state.servers.length ? 'Prueba con otra búsqueda o quita el filtro.' : 'Cuando un usuario conecte su equipo desde «Mis servidores», aparecerá aquí.'}</p>
      </div>}
      {shown.length > 0 && <ul className="hadm-docs-list" aria-label="Servidores">
        {shown.map((s, i) => { const st = stateOf(s); return <motion.li key={s.id} className="hadm-doc hadm-node" data-state={st}
          initial={reduce || i > 12 ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(i, 12) * .02 }}>
          <span className="hadm-doc-mark hadm-node-num" aria-hidden="true">#{s.number}</span>
          <span className="hadm-acct-main">
            <span className="hadm-acct-email" title={s.name}>{s.name} <span className="hadm-node-pill" data-state={st}><i aria-hidden="true" />{LABEL[st]}</span></span>
            <span className="hadm-acct-meta"><span>{s.ownerEmail}</span><span>{s.os || 'sistema desconocido'}</span><span>última señal {ago(s.lastSeen)}</span>{s.address ? <span className="hadm-node-address">{s.address.replace(/^https:\/\//, '')}</span> : null}{s.port ? <span className="hadm-tag">puerto {s.port}</span> : null}{s.tunnel === 'running' && s.online && !s.plan?.overPlan && !s.usage?.over ? <span className="hadm-tag hadm-tag--live">publicado</span> : s.tunnel === 'missing' ? <span className="hadm-tag">sin cloudflared</span> : null}{s.plan ? <span className={`hadm-tag ${s.plan.pro ? 'hadm-tag--pro' : ''}`}>{s.plan.pro ? 'Premium+' : 'Gratis'}</span> : null}{s.plan?.overPlan ? <span className="hadm-tag hadm-tag--over">fuera de plan</span> : null}<span className="hadm-tag">{s.visibility === 'public' ? (s.plan && s.plan.effectiveVisibility !== 'public' ? 'público → privado (sin Premium+)' : 'público') : 'privado'}</span>{s.usage ? <span className={`hadm-tag ${s.usage.over ? 'hadm-tag--over' : ''}`}>{gbText(s.usage.bytes)} / {gbText(s.usage.limit)}{s.usage.customGb ? ' (propio)' : ''}</span> : null}</span>
            {st === 'suspended' && s.suspendedReason && <span className="hadm-node-reason">Motivo: {s.suspendedReason}</span>}
            {pending.id === s.id && <span className="hadm-node-confirm" role="group" aria-label="Confirmar acción">
              {pending.action === 'quota' && <input aria-label="Límite mensual en GB" inputMode="numeric" placeholder={`GB al mes (0 = ${state.defaultQuotaGb} GB, el de siempre)`} value={pending.gb} onChange={e => setPending(p => ({ ...p, gb: e.target.value.replace(/[^0-9]/g, '') }))} />}
              {pending.action === 'suspend' && <input aria-label="Motivo de la suspensión (opcional)" placeholder="Motivo (opcional, lo verá el usuario)" maxLength={200} value={pending.reason} onChange={e => setPending(p => ({ ...p, reason: e.target.value }))} />}
              <span>{{ delete: `¿Eliminar el servidor #${s.number}? El usuario tendrá que volver a conectarlo.`, suspend: `¿Suspender el servidor #${s.number}?`, resume: `¿Reactivar el servidor #${s.number}?`, quota: `Límite de tráfico del #${s.number}:`, 'reset-usage': `¿Reiniciar el consumo de este mes del #${s.number}?` }[pending.action]}</span>
              <button type="button" className={`hadm-btn ${['resume', 'quota', 'reset-usage'].includes(pending.action) ? '' : 'hadm-node-danger'}`} disabled={busy} onClick={run}>{busy ? 'Aplicando…' : 'Confirmar'}</button>
              <button type="button" className="hadm-btn" disabled={busy} onClick={() => setPending({ id: '', action: '', reason: '', gb: '' })}>Cancelar</button>
            </span>}
          </span>
          <span className="hadm-acct-actions">
            {st === 'suspended'
              ? <button type="button" className="hadm-btn" onClick={() => setPending({ id: s.id, action: 'resume', reason: '', gb: '' })}>Reactivar</button>
              : <button type="button" className="hadm-btn" onClick={() => setPending({ id: s.id, action: 'suspend', reason: '', gb: '' })}>Suspender</button>}
            <button type="button" className="hadm-btn" onClick={() => setPending({ id: s.id, action: 'quota', reason: '', gb: s.usage?.customGb ? String(s.usage.customGb) : '' })}>Límite</button>
            {s.usage?.bytes > 0 && <button type="button" className="hadm-btn" onClick={() => setPending({ id: s.id, action: 'reset-usage', reason: '', gb: '' })}>Reiniciar consumo</button>}
            <button type="button" className="hadm-btn" onClick={() => setPending({ id: s.id, action: 'delete', reason: '', gb: '' })}>Eliminar</button>
          </span>
        </motion.li>; })}
      </ul>}
    </section>
  </div>;
}
