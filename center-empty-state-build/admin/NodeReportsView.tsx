import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

// Infraestructura > Denuncias: abuse reports about users' servers and tokenized projects (<slug>.p.<domain>), sent from
// the public page /denunciar. Suspend the server / take the project down (it stops answering at once — 451 for a project —
// and the owner sees the reason), dismiss the report, or restore a project taken down by mistake.
// GET /api/admin/node-reports, POST /api/admin/node-report — behind adminRequire().
const FILTERS = [['open', 'Abiertas'], ['actioned', 'Con suspensión'], ['dismissed', 'Descartadas'], ['all', 'Todas']];
const LABEL = { open: 'Abierta', actioned: 'Servidor suspendido', dismissed: 'Descartada' };
const when = ts => new Date(ts * 1000).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });
const FlagIcon = () => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M5 21V4m0 0h11l-2 4 2 4H5" /></svg>;
const RefreshIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 11-3-6.7M21 3v6h-6" /></svg>;

export default function NodeReportsView() {
  const reduce = useReducedMotion();
  const [state, setState] = useState({ status: 'loading', reports: [], error: '' });
  const [filter, setFilter] = useState('open');
  const [pending, setPending] = useState({ id: '', action: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/node-reports', { credentials: 'same-origin', cache: 'no-store' });
      if (response.status === 403) { window.location.assign('/'); return; }
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudieron leer las denuncias.');
      setState({ status: 'ok', reports: data.reports, error: '' });
    } catch (e) { setState(s => ({ ...s, status: s.reports.length ? 'ok' : 'error', error: e.message })); }
  }, []);
  useEffect(() => { load(); const id = setInterval(load, 30000); return () => clearInterval(id); }, [load]);

  const shown = useMemo(() => state.reports.filter(r => filter === 'all' || r.status === filter), [state.reports, filter]);
  const counts = useMemo(() => state.reports.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {}), [state.reports]);

  const run = async () => {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/node-report', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: pending.id, action: pending.action, note: pending.note }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo completar la acción.');
      const isProject = !!state.reports.find(r => r.id === pending.id)?.project;
      setMessage(pending.action === 'restore' ? 'Proyecto restablecido: su dueño puede volver a publicarlo.' : pending.action === 'suspend' ? (isProject ? 'Proyecto retirado y denuncia cerrada.' : 'Servidor suspendido y denuncia cerrada.') : 'Denuncia descartada.');
      setPending({ id: '', action: '', note: '' });
      await load();
    } catch (e) { setMessage(e.message); }
    setBusy(false);
  };

  return <div className="hadm-grid">
    <section className="hadm-card hadm-docs hadm-nodes" aria-labelledby="hadm-reports-title">
      <header className="hadm-card-head hadm-docs-head">
        <div className="hadm-docs-titles">
          <span className="hadm-review-mark" aria-hidden="true"><FlagIcon /></span>
          <div><h2 id="hadm-reports-title">Denuncias de servidores y proyectos</h2>
            <p className="hadm-note">{state.status === 'ok' ? `${counts.open || 0} abiertas · ${state.reports.length} en total. Llegan desde la página pública /denunciar.` : 'Leyendo las denuncias…'}</p></div>
        </div>
        <div className="hadm-accounts-tools"><button type="button" className="hadm-icon-btn" aria-label="Actualizar denuncias" title="Actualizar" onClick={load}><RefreshIcon /></button></div>
      </header>
      <div className="hadm-docs-filters" role="group" aria-label="Filtrar denuncias">
        {FILTERS.map(([id, label]) => <button key={id} type="button" className="hadm-docs-filter" aria-pressed={filter === id} onClick={() => setFilter(id)}>
          {label}{id !== 'all' && counts[id] ? <span className="hadm-docs-count">{counts[id]}</span> : null}</button>)}
      </div>
      {message && <p className="hadm-note hadm-nodes-message" role="status">{message}</p>}
      {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}
      {state.status === 'loading' && <ul className="hadm-docs-list" aria-hidden="true">{[0, 1].map(i => <li key={i} className="hadm-doc hadm-doc--skeleton"><span /><span /></li>)}</ul>}
      {state.status === 'ok' && shown.length === 0 && <div className="hadm-docs-empty">
        <p className="hadm-docs-empty-title">{filter === 'open' ? 'No hay denuncias abiertas' : 'Nada en esta lista'}</p>
        <p className="hadm-note">Cualquiera puede denunciar un servidor en hashcodcodespace.dev/denunciar; las páginas de aviso de los servidores enlazan allí.</p>
      </div>}
      {shown.length > 0 && <ul className="hadm-docs-list" aria-label="Denuncias">
        {shown.map((r, i) => <motion.li key={r.id} className="hadm-doc hadm-report" data-status={r.status}
          initial={reduce || i > 12 ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(i, 12) * .02 }}>
          <span className="hadm-doc-mark hadm-node-num" aria-hidden="true">{r.project ? 'P' : `#${r.number}`}</span>
          <span className="hadm-acct-main">
            <span className="hadm-acct-email">{r.reasonLabel} <span className="hadm-node-pill" data-state={r.status === 'open' ? 'paused' : r.status === 'actioned' ? 'suspended' : 'offline'}><i aria-hidden="true" />{r.project && r.status === 'actioned' ? 'Proyecto retirado' : LABEL[r.status]}</span></span>
            <span className="hadm-acct-meta"><span>{when(r.createdAt)}</span>{r.project ? <><span>Proyecto {r.project.number}</span><span className="hadm-node-address">{r.project.address.replace(/^https:\/\//, '')}</span>{r.project.status === 'taken_down' && <span>retirado</span>}</> : r.server ? <><span>{r.server.name}</span><span>{r.server.ownerEmail}</span>{r.server.address && <span className="hadm-node-address">{r.server.address.replace(/^https:\/\//, '')}</span>}</> : <span>{r.number ? 'servidor eliminado' : 'proyecto eliminado'}</span>}{r.contact && <span>avisar a {r.contact}</span>}</span>
            <span className="hadm-report-details">{r.details}</span>
            {r.url && <span className="hadm-report-url">Página: <span>{r.url}</span></span>}
            {r.resolution && <span className="hadm-node-reason">Nota: {r.resolution}</span>}
            {pending.id === r.id && <span className="hadm-node-confirm" role="group" aria-label="Confirmar">
              <input aria-label="Nota (opcional)" placeholder={pending.action === 'suspend' ? 'Nota para el dueño (opcional)' : 'Nota interna (opcional)'} maxLength={300} value={pending.note} onChange={e => setPending(p => ({ ...p, note: e.target.value }))} />
              <span>{pending.action === 'restore' ? `¿Restablecer el proyecto ${r.project?.slug}? Vuelve como borrador y su dueño puede publicarlo de nuevo.`
                : pending.action === 'suspend' ? (r.project ? `¿Retirar el proyecto ${r.project.slug}? Su dirección responde «Retirado por el administrador» al instante.` : `¿Suspender el servidor #${r.number}? Su dirección deja de responder al instante.`) : '¿Descartar esta denuncia?'}</span>
              <button type="button" className={`hadm-btn ${pending.action === 'suspend' ? 'hadm-node-danger' : ''}`} disabled={busy} onClick={run}>{busy ? 'Aplicando…' : 'Confirmar'}</button>
              <button type="button" className="hadm-btn" disabled={busy} onClick={() => setPending({ id: '', action: '', note: '' })}>Cancelar</button>
            </span>}
          </span>
          {r.status === 'open' && <span className="hadm-acct-actions">
            {r.server && r.server.status !== 'suspended' && <button type="button" className="hadm-btn" onClick={() => setPending({ id: r.id, action: 'suspend', note: '' })}>Suspender servidor</button>}
            {r.project && r.project.status !== 'taken_down' && <button type="button" className="hadm-btn" onClick={() => setPending({ id: r.id, action: 'suspend', note: '' })}>Retirar proyecto</button>}
            <button type="button" className="hadm-btn" onClick={() => setPending({ id: r.id, action: 'dismiss', note: '' })}>Descartar</button>
          </span>}
          {r.project && r.project.status === 'taken_down' && r.status !== 'open' && <span className="hadm-acct-actions">
            <button type="button" className="hadm-btn" onClick={() => setPending({ id: r.id, action: 'restore', note: '' })}>Restablecer proyecto</button>
          </span>}
        </motion.li>)}
      </ul>}
    </section>
  </div>;
}
