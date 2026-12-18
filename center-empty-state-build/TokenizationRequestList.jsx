import React, { useId, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

// Admin list of tokenization requests (Negocio › Solicitudes de tokenización). Each request is one card that reads at
// a glance: what was sent, who sent it, when, and its state, with the actions grouped at the end. Layout and states
// adapted from the Beautiful UI "RecordsTable" and Watermelon UI list blocks (status filters with counts, skeleton-free
// refresh bar, calm empty states), with the platform's .htk-shell tokens. Pure presentation: every action calls back
// into TokenizationTool, which keeps the requests, the server calls and the permissions exactly as they were.

export const REQUEST_STATES = { pending: 'Pendiente', in_progress: 'En curso', delayed: 'Retrasada', awaiting_payment: 'Falta de pago', completed: 'Completada', under_review: 'En revisión', certified: 'Certificada', rejected: 'Rechazada' };
const LOCKED_STATES = ['under_review', 'certified', 'rejected'];   // set by the review flow, never by hand
const FILTERS = [['all', 'Todas'], ['pending', 'Pendientes'], ['awaiting_payment', 'Falta de pago'], ['delayed', 'Retrasadas'], ['in_progress', 'En curso'], ['completed', 'Completadas']];
// «Por estado» puts first what still needs the administrator.
const STATE_ORDER = ['pending', 'awaiting_payment', 'delayed', 'in_progress', 'under_review', 'completed', 'certified', 'rejected'];
const SORTS = [['recent', 'Más recientes'], ['oldest', 'Más antiguas'], ['status', 'Por estado']];
const AI_USE = { none: 'No', assisted: 'Asistido por IA', generated: 'Generado con IA' };

const statusOf = row => (row.status && REQUEST_STATES[row.status] ? row.status : 'pending');
function bytes(size) { const n = Number(size) || 0; return n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`; }
const extOf = name => (/\.([A-Za-z0-9]{1,5})$/.exec(name || '')?.[1] || 'DOC').toUpperCase();
const kindOf = mime => (mime || '').split(';')[0].split('/').pop() || '';
const timeOf = iso => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : 0; };
const fullDate = iso => (timeOf(iso) ? new Date(iso).toLocaleString('es-DO', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const rtf = typeof Intl !== 'undefined' && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat('es', { numeric: 'auto' }) : null;
function relative(iso, now = Date.now()) {
  const t = timeOf(iso);
  if (!t || !rtf) return '';
  const s = Math.round((t - now) / 1000), abs = Math.abs(s);
  if (abs < 60) return 'hace un momento';
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(s / 86400), 'day');
  return new Date(t).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' });
}
export function aiLine(ai) {
  if (!ai) return '';
  return `IA: ${AI_USE[ai.aiUse] || ai.aiUse}${ai.generator ? ` · ${ai.generator}` : ''}${ai.humanContribution ? ` · aporte: ${ai.humanContribution}` : ''}${ai.promptDigest ? ` · prompt ${ai.promptDigest.value.slice(0, 12)}…` : ''}`;
}

/** Search, filter and order one page of requests; each keeps its place number on the page. */
export function arrangeRequests(rows, offset, { search = '', filter = 'all', sort = 'recent' } = {}) {
  const q = search.trim().toLowerCase();
  const list = rows.map((row, i) => ({ row, number: offset + i + 1 }))
    .filter(({ row }) => (filter === 'all' || statusOf(row) === filter)
      && (!q || [row.name, row.email, row.phone, row.id, row.constanciaNumber].some(value => (value || '').toLowerCase().includes(q))));
  if (sort === 'oldest') list.sort((a, b) => timeOf(a.row.createdAt) - timeOf(b.row.createdAt));
  else if (sort === 'status') list.sort((a, b) => STATE_ORDER.indexOf(statusOf(a.row)) - STATE_ORDER.indexOf(statusOf(b.row)) || timeOf(b.row.createdAt) - timeOf(a.row.createdAt));
  else list.sort((a, b) => timeOf(b.row.createdAt) - timeOf(a.row.createdAt));
  return list;
}

const Svg = ({ children, size = 14 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>;
const SearchIcon = () => <Svg size={15}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Svg>;
const MailIcon = () => <Svg><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 6.5 8.5 6 8.5-6" /></Svg>;
const PhoneIcon = () => <Svg><path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2" /></Svg>;
const ClockIcon = () => <Svg><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>;
const SparkIcon = () => <Svg><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5" /></Svg>;
const SealIcon = () => <Svg><circle cx="12" cy="9" r="6" /><path d="m9 14.5-1.5 6.5L12 19l4.5 2-1.5-6.5" /></Svg>;
const InboxIcon = () => <Svg size={22}><path d="M3 13h5l1.5 3h5L16 13h5" /><path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z" /></Svg>;
const RefreshIcon = () => <Svg><path d="M21 12a9 9 0 11-3-6.7M21 3v6h-6" /></Svg>;

function StatusPill({ status }) {
  return <span className={`htk-req-pill htk-req-pill--${status}`}>{REQUEST_STATES[status]}</span>;
}

function RequestCard({ row, index, number, busy, onStatus, onSeal, revoking, revokeReason, onRevokeStart, onRevokeReason, onRevokeCancel, onRevoke }) {
  const reduce = useReducedMotion();
  const reasonId = useId();
  const status = statusOf(row);
  const ai = aiLine(row.aiProvenance);
  const phoneHref = (row.phone || '').replace(/[^+\d]/g, '');
  return <motion.li className="htk-req" data-status={status} data-htk-request-id={row.id}
    initial={reduce || index > 12 ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(index, 12) * .02, duration: .18 }}>
    <div className="htk-req-file">
      <span className="htk-req-ext" aria-hidden="true">{extOf(row.name)}</span>
      <div className="htk-req-file-text">
        <p className="htk-req-name" title={row.name}><span className="htk-req-num">#{number}</span>{row.name}</p>
        <p className="htk-req-meta">
          <span>{bytes(row.size)}</span>
          {kindOf(row.mime) && <span>{kindOf(row.mime)}</span>}
          <span className="htk-req-id" title={`ID completo: ${row.id}`}>ID {row.id.slice(0, 8)}</span>
          {row.fileAvailable === false && <span className="htk-req-warn">Archivo eliminado</span>}
        </p>
        {ai && <p className="htk-ai-line" title={row.aiProvenance?.promptDigest ? `Prompt SHA-512 ${row.aiProvenance.promptDigest.value}` : undefined}><SparkIcon />{ai}</p>}
      </div>
    </div>

    <div className="htk-req-who" data-label="Solicitante">
      {row.email ? <a href={`mailto:${row.email}`} title={row.email}><MailIcon /><span>{row.email}</span></a> : <span className="htk-req-none">Sin correo</span>}
      {row.phone ? <a href={`tel:${phoneHref}`}><PhoneIcon /><span>{row.phone}</span></a> : <span className="htk-req-none">Sin teléfono</span>}
    </div>

    <div className="htk-req-when" data-label="Recibida">
      <time dateTime={row.createdAt || undefined} title={fullDate(row.createdAt)}><ClockIcon /><span>{relative(row.createdAt) || fullDate(row.createdAt)}</span></time>
      <small>{fullDate(row.createdAt)}</small>
    </div>

    <div className="htk-req-state" data-label="Estado">
      <StatusPill status={status} />
      <select className={`htk-status-select htk-status-select--${status}`} aria-label={`Estado de solicitud ${row.id.slice(0, 8)}: ${row.name}`} disabled={busy} value={status} onChange={event => onStatus(row, event.target.value)}>
        {Object.entries(REQUEST_STATES).map(([value, label]) => <option key={value} value={value} disabled={LOCKED_STATES.includes(value)}>{label}</option>)}
      </select>
    </div>

    <div className="htk-req-actions">
      <div className="htk-req-proofs">
        {row.constanciaNumber
          ? <a className="htk-seal-done" href={`/verify/${row.constanciaNumber}`} target="_blank" rel="noopener noreferrer"><SealIcon />Constancia {row.constanciaNumber} · Verificar</a>
          : <span className="htk-req-none">Sin constancia todavía</span>}
        {row.certificateId && <a className="htk-req-cert" href={`/api/hashcod-review/verify?id=${encodeURIComponent(row.certificateId)}`} target="_blank" rel="noopener noreferrer">Ver certificado</a>}
      </div>
      <div className="htk-req-buttons">
        {row.certificateId && !revoking && <button type="button" className="htk-button htk-button--quiet-danger" disabled={busy} onClick={() => onRevokeStart(row)}>Revocar certificado</button>}
        <button type="button" className="htk-button htk-button--primary htk-seal-link" disabled={busy} onClick={() => onSeal(row)}>{row.constanciaNumber ? 'Emitir otra constancia' : 'Emitir constancia'}</button>
      </div>
      {revoking && row.certificateId && <form className="htk-req-revoke" onSubmit={event => { event.preventDefault(); if (revokeReason.trim()) onRevoke(row); }}>
        <label htmlFor={reasonId}>Motivo de revocación</label>
        <input id={reasonId} aria-label="Motivo de revocación" value={revokeReason} maxLength={500} autoFocus placeholder="Por qué se revoca este certificado" onChange={event => onRevokeReason(event.target.value)} />
        <div className="htk-req-buttons">
          <button type="button" className="htk-button" disabled={busy} onClick={onRevokeCancel}>Cancelar</button>
          <button type="submit" className="htk-button htk-button--danger" disabled={busy || !revokeReason.trim()}>Guardar revocación</button>
        </div>
      </form>}
    </div>
  </motion.li>;
}

/** The admin requests view inside the tokenization shell. `rows` is one server page (50 at most). */
export default function TokenizationRequestList({ rows, offset, more, busy, onRefresh, onPage, onStatus, onSeal, revokeId, revokeReason, onRevokeStart, onRevokeReason, onRevokeCancel, onRevoke }) {
  const searchId = useId();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('recent');
  const counts = useMemo(() => rows.reduce((acc, row) => { const s = statusOf(row); acc[s] = (acc[s] || 0) + 1; return acc; }, {}), [rows]);
  const visible = useMemo(() => arrangeRequests(rows, offset, { search, filter, sort }), [rows, offset, search, filter, sort]);
  const waiting = (counts.pending || 0) + (counts.awaiting_payment || 0) + (counts.delayed || 0);
  const page = Math.floor(offset / 50) + 1;
  const clear = () => { setSearch(''); setFilter('all'); };

  return <>
    <div className="htk-req-toolbar">
      <div className="htk-req-summary">
        <strong>{rows.length.toLocaleString('es')} {rows.length === 1 ? 'solicitud' : 'solicitudes'}</strong>
        <span>{waiting ? `${waiting} ${waiting === 1 ? 'necesita' : 'necesitan'} tu atención` : rows.length ? 'Nada pendiente en esta página' : 'Página vacía'}</span>
      </div>
      <div className="htk-req-controls">
        <label className="htk-req-search" htmlFor={searchId}><SearchIcon />
          <input id={searchId} className="htk-search" type="search" aria-label="Buscar en esta página" placeholder="Archivo, correo, teléfono o ID" autoComplete="off" value={search} onChange={e => setSearch(e.target.value)} />
        </label>
        <select className="htk-req-sort" aria-label="Ordenar solicitudes" value={sort} onChange={e => setSort(e.target.value)}>{SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <button type="button" className="htk-button" disabled={busy} onClick={onRefresh}><RefreshIcon />Actualizar</button>
      </div>
    </div>

    <div className="htk-req-filters" role="group" aria-label="Filtrar por estado">
      {FILTERS.map(([value, label]) => {
        const n = value === 'all' ? rows.length : counts[value] || 0;
        return <button key={value} type="button" className="htk-req-filter" data-status={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
          {label}<span className="htk-req-count">{n}</span>
        </button>;
      })}
    </div>

    <div className="htk-scroll htk-records-scroll" aria-busy={busy}>
      {busy && <span className="htk-req-progress" aria-hidden="true" />}
      {visible.length > 0 && <>
        <div className="htk-req-head" aria-hidden="true"><span>Solicitud</span><span>Solicitante</span><span>Recibida</span><span>Estado</span><span /></div>
        <ul className="htk-req-list" aria-label="Solicitudes de tokenización">
          {visible.map(({ row, number }, i) => <RequestCard key={row.id} row={row} index={i} number={number} busy={busy} onStatus={onStatus} onSeal={onSeal}
            revoking={revokeId === row.id} revokeReason={revokeReason} onRevokeStart={onRevokeStart} onRevokeReason={onRevokeReason} onRevokeCancel={onRevokeCancel} onRevoke={onRevoke} />)}
        </ul>
      </>}
      {!visible.length && <div className="htk-req-empty">
        <span className="htk-req-empty-mark"><InboxIcon /></span>
        <p className="htk-req-empty-title">{rows.length ? 'Ninguna solicitud coincide' : 'Todavía no hay solicitudes'}</p>
        <p className="htk-muted">{rows.length ? 'Prueba con otra búsqueda o quita el filtro de estado.' : 'Cuando una cuenta pida tokenizar un archivo desde Files, aparecerá aquí.'}</p>
        {rows.length > 0 && <button type="button" className="htk-button" onClick={clear}>Quitar filtros</button>}
      </div>}
    </div>

    <footer className="htk-footer">
      <span className="htk-muted">{visible.length === rows.length ? `${rows.length} en esta página` : `${visible.length} de ${rows.length} en esta página`} · página {page}</span>
      <span className="htk-footer-actions">
        <button className="htk-button" type="button" disabled={busy || !offset} onClick={() => onPage(offset - 50)}>Anterior</button>
        <button className="htk-button" type="button" disabled={busy || !more} onClick={() => onPage(offset + 50)}>Siguiente</button>
      </span>
    </footer>
  </>;
}
