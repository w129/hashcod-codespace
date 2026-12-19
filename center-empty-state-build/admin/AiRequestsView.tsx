import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Highlight, HighlightItem } from '../animate-ui/highlight';

// Negocio > Solicitudes de IA: access requests sent from the "IA" tab of the sign-in window, newest first (stack order). Approving gives Pro to the account with
// the request's e-mail; the agent's text is untrusted, so it is only ever rendered as plain text. Data: GET /api/admin/ai-requests, POST /api/admin/ai-request-decide.

// RaaS is the only plan since 2026-12-02; «yearly» only appears on requests sent before then.
const PLAN = { monthly: 'RaaS · pago por uso', yearly: 'Anual · plan retirado' };
const dateText = seconds => (seconds ? new Date(seconds * 1000).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const STATUS = { pending: 'Pendiente', approved: 'Aprobada', rejected: 'Rechazada' };

async function decide(body) {
  const response = await fetch('/api/admin/ai-request-decide', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (response.status === 403) { window.location.assign('/'); return data; }
  if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo guardar la decisión.');
  return data;
}

function Card({ r, index, onDone }) {
  const reduce = useReducedMotion();
  const id = useId();
  const [open, setOpen] = useState(''), [plan, setPlan] = useState(r.plan), [days, setDays] = useState('30'), [note, setNote] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const custom = plan === 'custom', span = Number.parseInt(days, 10);
  const valid = !custom || (Number.isInteger(span) && span >= 1 && span <= 3650);
  async function send(decision) {
    setBusy(true); setError('');
    try { await decide({ id: r.id, decision, ...(decision === 'approve' ? { plan, ...(custom ? { days: span } : {}) } : { note }) }); await onDone(decision === 'approve' ? `Aprobada: ${r.email} ya tiene Premium+.` : `Rechazada: ${r.email}.`); }
    catch (e) { setError(e.message); setBusy(false); }
  }
  return <HighlightItem value={r.id}>
    <motion.article className="hadm-ai" data-testid="ai-request" data-status={r.status} initial={reduce || index > 10 ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(index, 10) * 0.025, duration: 0.2 }}>
      <header className="hadm-ai-head">
        <span className="hadm-acct-avatar" aria-hidden="true">{(r.agent[0] || 'I').toUpperCase()}</span>
        <span className="hadm-acct-main"><span className="hadm-acct-email">{r.agent}</span><span className="hadm-acct-meta"><span>{r.email}</span><span>{dateText(r.createdAt)}</span></span></span>
        <span className={`hadm-tag${r.status === 'pending' ? ' hadm-tag--dark' : ''}`}>{STATUS[r.status] || r.status}</span>
      </header>
      <p className="hadm-ai-task">{r.task}</p>
      <p className="hadm-acct-meta"><span className="hadm-tag">{PLAN[r.plan] || r.plan}</span>{r.reference && <span>pago: {r.reference}</span>}{r.contact && <span>contacto: {r.contact}</span>}{r.status === 'rejected' && r.note && <span>motivo: {r.note}</span>}</p>
      {r.status === 'pending' && (open === ''
        ? <div className="hadm-row"><button type="button" className="hadm-btn hadm-btn--danger" onClick={() => setOpen('approve')}>Aprobar</button><button type="button" className="hadm-btn" onClick={() => setOpen('reject')}>Rechazar</button></div>
        : <div className="hadm-ai-decide">
          {open === 'approve' ? <>
            <fieldset className="hadm-plans"><legend>Plan que se concede</legend>
              {[['monthly', 'RaaS', '30 días'], ['custom', 'A medida', 'Días']].map(([value, label, hint]) => <label key={value} className="hadm-plan" data-on={plan === value}><input type="radio" name={`${id}-plan`} checked={plan === value} onChange={() => setPlan(value)} /><b>{label}</b><small>{hint}</small></label>)}
            </fieldset>
            {custom && <label className="hadm-field"><span>Días (1 a 3650)</span><input type="number" min="1" max="3650" step="1" value={days} onChange={e => setDays(e.target.value)} /></label>}
            <p className="hadm-note">Comprueba el pago antes de aprobar. Se da Premium+ a la cuenta con el correo {r.email}; si aún no existe, no se aprueba.</p>
          </> : <label className="hadm-field"><span>Motivo (opcional, lo verá la IA)</span><input maxLength={200} value={note} onChange={e => setNote(e.target.value)} autoComplete="off" /></label>}
          {error && <p className="hadm-error-text" role="alert">{error}</p>}
          <div className="hadm-row"><button type="button" className={`hadm-btn${open === 'approve' ? ' hadm-btn--danger' : ''}`} disabled={busy || !valid} onClick={() => send(open)}>{busy ? 'Guardando…' : open === 'approve' ? 'Confirmar aprobación' : 'Confirmar rechazo'}</button><button type="button" className="hadm-btn" disabled={busy} onClick={() => { setOpen(''); setError(''); }}>Cancelar</button></div>
        </div>)}
    </motion.article>
  </HighlightItem>;
}

export default function AiRequestsView() {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' }), [tab, setTab] = useState('pending'), [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: s.data ? 'refreshing' : 'loading', error: '' }));
    try {
      const response = await fetch('/api/admin/ai-requests', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudieron leer las solicitudes.');
      setState({ status: 'ok', data, error: '' });
    } catch (e) { setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudieron leer las solicitudes.' })); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const requests = state.data?.requests || [];
  const shown = useMemo(() => requests.filter(r => (tab === 'pending') === (r.status === 'pending')), [requests, tab]);
  const done = async message => { setNotice(message); await load(); };
  return <div className="hadm-sub-view">
    <section className="hadm-card hadm-sub-card" aria-labelledby="hadm-ai-title">
      <header className="hadm-card-head hadm-accounts-head hadm-ai-top">
        <div><h2 id="hadm-ai-title">Solicitudes de IA</h2><p className="hadm-note">{state.data ? `${state.data.pending} pendientes · las más recientes primero` : 'Leyendo las solicitudes…'}</p></div>
        <button type="button" className="hadm-btn" onClick={load} disabled={state.status === 'loading' || state.status === 'refreshing'}>Actualizar</button>
      </header>
      <div className="hadm-tabs" role="tablist" aria-label="Estado">
        {[['pending', 'Pendientes'], ['done', 'Resueltas']].map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={tab === value} className="hadm-tab" onClick={() => setTab(value)}>{label}{tab === value && <span className="hadm-tab-line" />}</button>)}
      </div>
      {notice && <p className="hadm-notice hadm-inline" role="status">{notice}</p>}
      {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}
      {state.data && shown.length === 0 && <p className="hadm-note hadm-ai-empty">{tab === 'pending' ? 'No hay solicitudes pendientes.' : 'Todavía no hay solicitudes resueltas.'}</p>}
      <Highlight hover mode="parent" controlledItems className="hadm-menu-hl" containerClassName="hadm-acct-list">
        {shown.map((r, i) => <Card key={r.id} r={r} index={i} onDone={done} />)}
      </Highlight>
    </section>
  </div>;
}
