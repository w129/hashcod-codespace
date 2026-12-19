import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { fetchWithActionProof } from './adminPasskey';
import './raas-spend.css';

// Negocio > Gasto RaaS: lo que gastó cada cuenta, todos los meses desde su primer cobro (GET /api/admin/raas-spend,
// admin-raas-spend-lib.php). Sale de la bitácora permanente, no de los contadores RaaS (que solo guardan 3 meses): no se deja nada.
// Diseño: fila de cifras + barras mes a mes + lista de cuentas que se despliega por meses y herramientas; el patrón de fila
// desplegable (filas de grilla de 0fr a 1fr) y las cifras en mosaico siguen las referencias de Watermelon UI (MIT) y Beautiful UI,
// adaptadas a los tokens del panel (admin.css: blanco y negro, líneas #ededed, tarjeta de 14px).

const PAGE = 40;
const money = n => `US$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthName = ym => { const [y, m] = ym.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('es', { month: 'long', year: 'numeric', timeZone: 'UTC' }); return t.charAt(0).toUpperCase() + t.slice(1); };
const shortMonth = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('es', { month: 'short', timeZone: 'UTC' }).replace('.', '') + ` ${String(y).slice(2)}`; };
const dateText = s => (s ? new Date(s * 1000).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const dayText = s => (s ? new Date(s * 1000).toLocaleDateString('es', { day: 'numeric', month: 'long', timeZone: 'America/Santo_Domingo' }) : '—');
const STATE_LABEL = { due: 'Con deuda', blocked: 'Bloqueada' };
const uses = n => `${n.toLocaleString('es')} ${n === 1 ? 'uso' : 'usos'}`;

const SearchIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>;
const RefreshIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 11-3-6.7M21 3v6h-6" /></svg>;
const DownloadIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>;
const Chevron = () => <svg className="hrs-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" /></svg>;

function useSpend() {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: s.data ? 'refreshing' : 'loading', error: '' }));
    try {
      const response = await fetch('/api/admin/raas-spend', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo leer el gasto de las cuentas.');
      setState({ status: 'ok', data, error: '' });
    } catch (e) { setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudo leer el gasto de las cuentas.' })); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // tras registrar un pago: el saldo nuevo de esa cuenta (el resto se ve al actualizar)
  const patch = useCallback((id, debt) => setState(s => (s.data && debt ? { ...s, data: { ...s.data, accounts: s.data.accounts.map(a => a.id === id ? { ...a, debt: { ...a.debt, ...debt, payments: a.debt.payments } } : a) } } : s)), []);
  return [state, load, patch] as const;
}

/** Todo, una fila por cuenta, mes y herramienta (para la contabilidad). */
function downloadCsv(data) {
  const q = v => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [['cuenta', 'id', 'mes', 'herramienta', 'usos', 'usd'].join(',')];
  for (const a of data.accounts) for (const m of a.months) for (const t of m.tools) lines.push([q(a.email || 'Cuenta eliminada'), q(a.id), m.month, q(t.tool), t.uses, t.usd.toFixed(2)].join(','));
  const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `gasto-raas-${data.month}.csv` });
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Estado del cobro de la cuenta (Política RaaS): pagar, registrar pagos y ajustes, anular uno puesto por error. */
function DebtPanel({ a, onChanged }) {
  const d = a.debt;
  const id = useId();
  const [usd, setUsd] = useState('');
  const [kind, setKind] = useState('pago');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [voiding, setVoiding] = useState('');
  const send = async body => {
    setBusy(true); setError(''); setDone('');
    try {
      const response = await fetchWithActionProof('/api/admin/raas-payment', { id: a.id, email: a.email, ...body }, 'raas-payment', a.id);
      const data = await response.json().catch(() => ({}));
      if (response.status === 403 && !data.error) { window.location.assign('/'); return false; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo guardar.');
      onChanged(a.id, data.debt);
      return true;
    } catch (e) { setError(e?.message || 'No se pudo guardar.'); return false; } finally { setBusy(false); }
  };
  const submit = async e => {
    e.preventDefault();
    const n = Number(String(usd).replace(',', '.'));
    if (!(n >= 0.01 && n <= 100000)) { setError('Escribe un monto entre US$0.01 y US$100,000.00.'); return; }
    if (await send({ action: 'add', usd: Math.round(n * 100) / 100, kind, note })) { setDone(`${kind === 'pago' ? 'Pago' : 'Ajuste'} de ${money(n)} registrado.`); setUsd(''); setNote(''); }
  };
  const voidOne = async p => { if (voiding !== p.id) { setVoiding(p.id); return; } setVoiding(''); if (await send({ action: 'void', paymentId: p.id })) setDone(`Se anuló el ${p.kind} de ${money(p.usd)}.`); };
  return <section className="hrs-debt" data-state={d.state} aria-labelledby={`${id}-t`}>
    <header className="hrs-debt-head">
      <h3 id={`${id}-t`}>Cobro RaaS</h3>
      <span className="hrs-ref" title="Referencia que la persona usa al pagar">{d.ref}</span>
    </header>
    <dl className="hrs-debt-facts">
      <div><dt>Saldo pendiente</dt><dd data-testid="debt-balance">{money(d.balanceUsd)}</dd></div>
      {d.creditUsd > 0 && <div><dt>A favor</dt><dd>{money(d.creditUsd)}</dd></div>}
      <div><dt>Pagado</dt><dd>{money(d.paidUsd)}</dd></div>
      <div><dt>Este mes (abierto)</dt><dd>{money(d.openUsd)}</dd></div>
    </dl>
    <p className="hrs-debt-note" role="status">
      {d.state === 'clear' && (d.balanceUsd > 0 ? `Al día. Debe ${money(d.balanceUsd)}, menos de ${money(d.minUsd)}: pasa al mes siguiente.` : 'Al día.')}
      {d.state === 'due' && <>Con deuda desde el cierre de {monthName(d.debtMonth)}. <strong>No puede descargar nada.</strong> Si no paga, se bloquea el {dayText(d.dueAt + 1)} a las 12:00 a. m. (hora de RD).</>}
      {d.state === 'blocked' && (d.retentionOver
        ? <><strong>Bloqueada desde el {dayText(d.blockedAt)}. La retención de 90 días terminó:</strong> puedes eliminar la cuenta en Usuarios › Cuentas.</>
        : <><strong>Bloqueada desde el {dayText(d.blockedAt)}.</strong> Sus archivos están retenidos hasta el {dayText(d.retentionEndsAt)}. Al registrar el pago se desbloquea.</>)}
    </p>
    {!a.deleted && <form className="hrs-pay" onSubmit={submit} noValidate>
      <label className="hadm-field"><span>Monto (US$)</span><input inputMode="decimal" value={usd} onChange={e => setUsd(e.target.value)} placeholder={d.balanceUsd > 0 ? d.balanceUsd.toFixed(2) : '0.00'} disabled={busy} data-testid="pay-usd" /></label>
      <label className="hadm-field"><span>Tipo</span><select value={kind} onChange={e => setKind(e.target.value)} disabled={busy}><option value="pago">Pago recibido</option><option value="ajuste">Ajuste (perdón o corrección)</option></select></label>
      <label className="hadm-field hrs-pay-note"><span>Nota</span><input value={note} maxLength={140} onChange={e => setNote(e.target.value)} placeholder="Ej.: transferencia BHD, 12 de enero" disabled={busy} /></label>
      <button type="submit" className="hadm-btn hadm-btn--danger" disabled={busy}>{busy ? 'Guardando…' : 'Registrar'}</button>
    </form>}
    {!a.deleted && (() => {
      // lo que pasa del saldo no se pierde: queda a favor y se descuenta de los próximos meses
      const n = Number(String(usd).replace(',', '.'));
      return n > d.balanceUsd + 0.004 && n <= 100000 ? <p className="hrs-pay-hint" data-testid="pay-credit-hint">{d.balanceUsd > 0 ? `Cubre el saldo de ${money(d.balanceUsd)} y deja` : 'No hay saldo que cubrir: deja'} {money(n - d.balanceUsd)} a favor para los próximos meses. El gasto anterior al 4 de diciembre de 2026 no se cobra.</p> : null;
    })()}
    {error && <p className="hadm-error-text" role="alert">{error}</p>}
    {done && <p className="hrs-done" role="status">{done}</p>}
    {d.payments.length > 0 && <ul className="hrs-payments" aria-label="Pagos y ajustes">
      {d.payments.map(p => <li key={p.id} data-voided={p.voided ? 'true' : undefined}>
        <span>{p.kind === 'ajuste' ? 'Ajuste' : 'Pago'}{p.note ? ` · ${p.note}` : ''}<small>{dateText(p.at)}{p.voided ? ' · anulado' : ''}</small></span>
        <strong>{money(p.usd)}</strong>
        {!p.voided && !a.deleted ? <button type="button" className="hadm-link" disabled={busy} onBlur={() => setVoiding('')} onClick={() => voidOne(p)}>{voiding === p.id ? '¿Anular? Confirmar' : 'Anular'}</button> : <span />}
      </li>)}
    </ul>}
  </section>;
}

function AccountRow({ a, open, onToggle, index, onChanged }) {
  const reduce = useReducedMotion();
  const panel = useId();
  const name = a.deleted ? 'Cuenta eliminada' : a.email || '(sin correo)';
  const expandable = a.uses > 0 || !a.deleted || a.debt.payments.length > 0;
  return <motion.li className="hrs-acct" data-testid="spend-row" data-open={open ? 'true' : 'false'} initial={reduce || index > 12 ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(index, 12) * 0.025, duration: 0.2 }}>
    <button type="button" className="hrs-acct-head" aria-expanded={expandable ? open : undefined} aria-controls={expandable ? panel : undefined} onClick={onToggle} disabled={!expandable}>
      <span className="hrs-avatar" aria-hidden="true" data-deleted={a.deleted ? 'true' : undefined}>{a.deleted ? '×' : (a.email[0] || '?').toUpperCase()}</span>
      <span className="hrs-acct-main">
        <span className="hrs-acct-email"><span>{name}</span>{a.pro && <span className="hrs-premium">Premium<b>+</b></span>}{a.debt.state !== 'clear' && <span className="hrs-state" data-state={a.debt.state} data-testid="debt-state">{STATE_LABEL[a.debt.state]} · {money(a.debt.balanceUsd)}</span>}</span>
        <span className="hrs-acct-meta">{a.uses ? <>
          <span>{uses(a.uses)}</span><span>{a.months.length} {a.months.length === 1 ? 'mes' : 'meses'}</span><span>desde {dateText(a.firstAt)}</span><span>último {dateText(a.lastAt)}</span>
        </> : <span>Sin gasto todavía</span>}{a.deleted && <span className="hrs-tag">ya no existe en Supabase; su gasto se conserva</span>}</span>
      </span>
      <span className="hrs-acct-sum">
        <strong className={a.uses ? '' : 'hrs-zero'}>{money(a.totalUsd)}</strong>
        <small>este mes {money(a.monthUsd)}</small>
      </span>
      {expandable && <Chevron />}
    </button>
    {expandable && <div className="hrs-expand" id={panel} data-open={open ? 'true' : 'false'} role="region" aria-label={`Cobro y gasto de ${name}`}>
      <div>{open && <DebtPanel a={a} onChanged={onChanged} />}{open && a.months.length > 0 && <ol className="hrs-months">
        {a.months.map(m => <li key={m.month} className="hrs-month">
          <div className="hrs-month-head"><span>{monthName(m.month)}</span><span className="hrs-month-uses">{uses(m.uses)}</span><strong>{money(m.usd)}</strong></div>
          <ul className="hrs-tools">{m.tools.map(t => <li key={t.tool}><span>{t.tool}</span><span>{t.uses} ×</span><span>{money(t.usd)}</span></li>)}</ul>
        </li>)}
      </ol>}</div>
    </div>}
  </motion.li>;
}

export default function RaasSpendView() {
  const [state, load, patch] = useSpend();
  const searchId = useId();
  const [query, setQuery] = useState('');
  const [only, setOnly] = useState('all');
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState(() => new Set());
  const data = state.data;
  const filtered = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.accounts.filter(a => (only === 'all' || (only === 'spent' ? a.uses > 0 : a.debt.state !== 'clear')) && (!q || a.email.toLowerCase().includes(q) || a.id.includes(q)));
  }, [data, query, only]);
  const top = data ? Math.max(0.01, ...data.months.map(m => m.usd)) : 1;
  const toggle = id => setOpen(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const busy = state.status === 'loading' || state.status === 'refreshing';
  // un pago cambia el saldo al momento; la lista de pagos se trae de nuevo para que salga el registrado
  const onChanged = (id, debt) => { patch(id, debt); load(); };

  return <div className="hrs">
    <section className="hadm-card hrs-card" aria-labelledby={`${searchId}-title`} aria-busy={busy}>
      <header className="hrs-head">
        <div>
          <h2 id={`${searchId}-title`}>Gasto RaaS por cuenta</h2>
          <p className="hadm-note">Todo lo que cada cuenta gastó, mes a mes, desde su primer cobro. Sale de la bitácora permanente: no se borra ningún mes. Meses en UTC, como el cierre del cobro.</p>
        </div>
        <div className="hrs-tools-bar">
          <button type="button" className="hadm-btn hrs-csv" onClick={() => downloadCsv(data)} disabled={!data || !data.uses}><DownloadIcon />CSV</button>
          <button type="button" className="hadm-icon-btn" aria-label="Actualizar el gasto" title="Actualizar" onClick={load} disabled={busy}><RefreshIcon /></button>
        </div>
      </header>

      {state.status === 'error' && <p className="hadm-error-text hrs-pad" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}
      {state.status === 'loading' && <div className="hrs-kpis" aria-hidden="true">{[0, 1, 2, 3].map(i => <div key={i} className="hrs-kpi hrs-skeleton" />)}</div>}

      {data && <>
        <dl className="hrs-kpis">
          <div className="hrs-kpi hrs-kpi--main"><dt>Total de siempre</dt><dd data-testid="spend-total">{money(data.totalUsd)}</dd></div>
          <div className="hrs-kpi"><dt>{monthName(data.month)}</dt><dd data-testid="spend-month">{money(data.monthUsd)}</dd></div>
          <div className="hrs-kpi"><dt>Cuentas que gastaron</dt><dd>{data.spenders.toLocaleString('es')}<small> de {data.accounts.length.toLocaleString('es')}</small></dd></div>
          <div className="hrs-kpi"><dt>Herramientas cobradas</dt><dd>{data.uses.toLocaleString('es')}</dd></div>
        </dl>
        <dl className="hrs-kpis hrs-kpis--debt" aria-label="Deuda según la Política RaaS">
          <div className="hrs-kpi"><dt>Saldo pendiente</dt><dd data-testid="debt-owed">{money(data.debt.owedUsd)}</dd></div>
          <div className="hrs-kpi"><dt>Con deuda (sin descargas)</dt><dd>{data.debt.due.toLocaleString('es')}</dd></div>
          <div className="hrs-kpi"><dt>Bloqueadas</dt><dd>{data.debt.blocked.toLocaleString('es')}</dd></div>
          <div className="hrs-kpi"><dt>Retención terminada</dt><dd>{data.debt.retentionOver.toLocaleString('es')}</dd></div>
        </dl>
        <p className="hadm-note hrs-pad hrs-rule">Política RaaS: cada mes cierra el último día; vence el {data.debt.dueDay} del mes siguiente (11:59 p. m., hora de RD). Con deuda no se descarga nada; vencida, la cuenta se bloquea y su trabajo queda retenido {data.debt.retentionDays} días. Saldos menores de {money(data.debt.minUsd)} pasan al mes siguiente. Cuenta desde el {dateText(data.debt.from)}.</p>

        {data.months.length > 0 && <figure className="hrs-chart">
          <figcaption>Mes a mes, toda la plataforma</figcaption>
          <ol className="hrs-bars" aria-label="Gasto de la plataforma por mes">
            {[...data.months].reverse().map(m => <li key={m.month} title={`${monthName(m.month)}: ${money(m.usd)} · ${uses(m.uses)} · ${m.accounts} ${m.accounts === 1 ? 'cuenta' : 'cuentas'}`}>
              <span className="hrs-bar-val">{money(m.usd)}</span>
              <span className="hrs-bar" data-current={m.month === data.month ? 'true' : undefined}><span style={{ '--h': `${Math.max(3, (m.usd / top) * 100)}%` } as React.CSSProperties} /></span>
              <span className="hrs-bar-label">{shortMonth(m.month)}</span>
            </li>)}
          </ol>
        </figure>}

        <div className="hrs-filter">
          <div className="hrs-seg" role="group" aria-label="Qué cuentas mostrar">
            <button type="button" aria-pressed={only === 'all'} onClick={() => { setOnly('all'); setShown(PAGE); }}>Todas <span>{data.accounts.length}</span></button>
            <button type="button" aria-pressed={only === 'spent'} onClick={() => { setOnly('spent'); setShown(PAGE); }}>Con gasto <span>{data.spenders}</span></button>
            <button type="button" aria-pressed={only === 'debt'} onClick={() => { setOnly('debt'); setShown(PAGE); }} data-testid="filter-debt">Con deuda <span>{data.debt.due + data.debt.blocked}</span></button>
          </div>
          <label className="hadm-search" htmlFor={searchId}><SearchIcon /><input id={searchId} type="search" placeholder="Buscar por correo" value={query} autoComplete="off" onChange={e => { setQuery(e.target.value); setShown(PAGE); }} /></label>
        </div>

        {filtered.length === 0
          ? <p className="hadm-note hrs-pad hrs-empty">{query ? 'Ninguna cuenta coincide con la búsqueda.' : data.accounts.length ? 'Ninguna cuenta ha gastado todavía.' : 'Todavía no hay cuentas registradas.'}</p>
          : <ul className="hrs-list">{filtered.slice(0, shown).map((a, i) => <AccountRow key={a.id} a={a} index={i} open={open.has(a.id)} onToggle={() => toggle(a.id)} onChanged={onChanged} />)}</ul>}
        {filtered.length > shown && <button type="button" className="hadm-btn hadm-more" onClick={() => setShown(n => n + PAGE)}>Mostrar más ({filtered.length - shown})</button>}
        {data.truncated && <p className="hadm-note hrs-pad">La lista de cuentas de Supabase llegó a su máximo: puede faltar alguna cuenta antigua.</p>}
      </>}
    </section>
  </div>;
}
