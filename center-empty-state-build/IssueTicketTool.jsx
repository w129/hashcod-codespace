import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, Check, Copy, Lock, LogIn, RefreshCw, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Dialog, DialogContent } from './arc/dialog/dialog';
import { Badge } from './arc/badge/badge';
import { Button } from './arc/button/button';
import { EmptyState } from './arc/empty-state/empty-state';
import { Tooltip } from './arc/tooltip/tooltip';
import IssueTicketIcon from './IssueTicketIcon.jsx';
import IssueTicketPass, { TICKET_STATUS, ticketDay, ticketSize, ticketTime } from './IssueTicketPass.jsx';
import './arc/foundation.css';
import './issue-ticket-tool.css';

// Issue ticket (docs/ISSUE_TICKETS.md): cada archivo enviado a tokenizar deja un ticket que emite y sella el SERVIDOR al recibir la
// solicitud. Esta herramienta solo los LEE: /api/issue-tickets acepta «list» y «get» y nada más (no hay crear, editar ni borrar).
// Cada cuenta ve sus tickets; el administrador ve todos. Si alguien tocara la base de datos, el servidor lo detecta al recalcular el
// sello y la cadena de pasos, y aquí se muestra «Alterado» con el paso exacto.
// Componentes de UI Arc (https://uiarc.dev, MIT) y el pase de embarque de Kokonut UI (MIT) adaptado en IssueTicketPass.jsx.
const API = '/api/issue-tickets';

async function ticketCall(body) {
  const response = await fetch(API, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) { const e = new Error(data.error || 'No se pudieron abrir los tickets.'); e.code = data.code || (response.status === 401 ? 'signin_required' : ''); throw e; }
  return data;
}

const STEP_TONE = { received: 'sky', identity: 'violet', file: 'teal', queued: 'amber', market: 'orchid', issued: 'green', status: 'sky', constancia: 'green' };

function CopyNumber({ value }) {
  const [done, setDone] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1600); } catch { /* sin portapapeles */ } };
  return <Tooltip content={done ? 'Copiado' : 'Copiar el número'}>
    <Button variant="ghost" size="sm" onClick={copy} aria-label={`Copiar el número ${value}`}>{done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}</Button>
  </Tooltip>;
}

function Log({ ticket }) {
  const reduce = useReducedMotion();
  const steps = ticket.log || [];
  return <ol className="itk-log" aria-label="Registro de la tokenización">
    {steps.map((s, i) => {
      const broken = !ticket.intact && ticket.brokenAt && s.n >= ticket.brokenAt;
      return <motion.li key={s.n} className={`itk-step${broken ? ' is-broken' : ''}`} data-tone={STEP_TONE[s.kind] || 'sky'}
        initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduce ? 0 : 0.26, delay: reduce ? 0 : i * 0.045, ease: [0.23, 1, 0.32, 1] }}>
        <span className="itk-dot" aria-hidden="true">{broken ? <ShieldAlert size={11} /> : s.n}</span>
        <div className="itk-step-txt">
          <p className="itk-step-row"><strong>{s.label}</strong><time dateTime={new Date(s.at).toISOString()}>{ticketTime(s.at)}</time></p>
          {s.detail && <p className="itk-step-detail">{s.detail}</p>}
        </div>
      </motion.li>;
    })}
  </ol>;
}

function Detail({ number, admin }) {
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => ticketCall({ action: 'get', number }).then(d => { setTicket(d.ticket); setError(''); }, e => setError(e.message)), [number]);
  useEffect(() => { setTicket(null); load(); }, [load]);
  useEffect(() => { const on = () => load(); window.addEventListener('hashcod:requests-changed', on); return () => window.removeEventListener('hashcod:requests-changed', on); }, [load]);
  if (error && !ticket) return <EmptyState icon={<TriangleAlert width={24} height={24} strokeWidth={1.5} />} title="No se pudo abrir el ticket" description={error}
    action={<Button variant="secondary" size="sm" onClick={() => { setError(''); load(); }}><RefreshCw size={14} aria-hidden="true" />Reintentar</Button>} />;
  if (!ticket) return <div className="itk-skel-pass" role="status" aria-label="Cargando el ticket" />;
  return <div className="itk-detail">
    <IssueTicketPass ticket={ticket} />
    <div className="itk-detail-bar">
      <span className="itk-detail-num">{ticket.number}</span>
      <CopyNumber value={ticket.number} />
      {admin && <Badge outline pill size="sm">{ticket.account}</Badge>}
    </div>
    <section className="itk-section">
      <h3>Registro del proceso</h3>
      <Log ticket={ticket} />
    </section>
    <dl className="itk-facts">
      <div><dt>Archivo</dt><dd title={ticket.file.name}>{ticket.file.name}</dd></div>
      <div><dt>Tamaño</dt><dd>{ticketSize(ticket.file.size)} · {ticket.file.size.toLocaleString('es')} bytes</dd></div>
      <div><dt>Enviado</dt><dd>{ticketDay(ticket.createdAt * 1000)}, {ticketTime(ticket.createdAt * 1000)}</dd></div>
      <div><dt>Solicitud</dt><dd className="itk-mono">{ticket.requestId}</dd></div>
      <div className="is-wide"><dt>Sello</dt><dd className="itk-mono itk-hash">{ticket.seal}</dd></div>
    </dl>
  </div>;
}

function Row({ t, admin, onOpen, index }) {
  const reduce = useReducedMotion();
  const status = TICKET_STATUS[t.status] || TICKET_STATUS.pending;
  return <motion.li initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduce ? 0 : 0.24, delay: reduce ? 0 : Math.min(index, 8) * 0.035, ease: [0.23, 1, 0.32, 1] }}>
    <button type="button" className={`itk-row${t.intact ? '' : ' is-bad'}`} onClick={() => onOpen(t.number)}>
      <span className="itk-row-stub" aria-hidden="true"><IssueTicketIcon size={18} /></span>
      <span className="itk-row-txt">
        <span className="itk-row1"><strong title={t.file.name}>{t.file.name}</strong><span className={`itp-status ${status.tone}`}>{status.label}</span></span>
        <span className="itk-row2">
          <span className="itk-mono">{t.number}</span><span aria-hidden="true">·</span>
          <span>{ticketDay(t.createdAt * 1000)}, {ticketTime(t.createdAt * 1000)}</span><span aria-hidden="true">·</span><span>{ticketSize(t.file.size)}</span>
        </span>
        <span className="itk-row3">
          {t.intact ? <ShieldCheck size={12} aria-hidden="true" /> : <ShieldAlert size={12} aria-hidden="true" />}
          {t.intact ? (admin ? t.account : t.lastStep || 'Sello íntegro') : `Alterado: ${t.problem || 'el sello no coincide.'}`}
        </span>
      </span>
    </button>
  </motion.li>;
}

export default function IssueTicketTool({ onClose }) {
  const [tickets, setTickets] = useState(null);
  const [admin, setAdmin] = useState(false);
  const [error, setError] = useState('');
  const [signin, setSignin] = useState(false);
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    setBusy(true);
    try { const d = await ticketCall({ action: 'list' }); if (!alive.current) return; setTickets(d.tickets || []); setAdmin(Boolean(d.admin)); setError(''); setSignin(false); }
    catch (e) { if (!alive.current) return; if (e.code === 'signin_required') { setSignin(true); setTickets([]); } else setError(e.message); }
    finally { if (alive.current) setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // Al enviar un archivo a tokenizar, TokenizationTool avisa con este evento y la lista se actualiza sola con el ticket nuevo.
  useEffect(() => { const on = () => load(); window.addEventListener('hashcod:requests-changed', on); return () => window.removeEventListener('hashcod:requests-changed', on); }, [load]);

  const altered = tickets ? tickets.filter(t => !t.intact).length : 0;
  let body;
  if (signin) body = <EmptyState icon={<LogIn width={24} height={24} strokeWidth={1.5} />} title="Inicia sesión" description="Tus tickets son personales: entra con tu cuenta para ver los de tus archivos." />;
  else if (error && !tickets) body = <EmptyState icon={<TriangleAlert width={24} height={24} strokeWidth={1.5} />} title="No se pudieron abrir los tickets" description={error}
    action={<Button variant="secondary" size="sm" onClick={() => { setError(''); load(); }}><RefreshCw size={14} aria-hidden="true" />Reintentar</Button>} />;
  else if (tickets === null) body = <ul className="itk-list" role="status" aria-label="Cargando los tickets">{[0, 1, 2].map(i => <li key={i} className="itk-skel"><i className="itk-skel-stub" /><span><i style={{ width: '58%' }} /><i style={{ width: '36%' }} /></span></li>)}</ul>;
  else if (view) body = <Detail number={view} admin={admin} />;
  else if (!tickets.length) body = <EmptyState icon={<IssueTicketIcon size={24} />} title="Aún no hay tickets" description="Cuando envíes un archivo a tokenizar, aquí aparecerá su ticket con la cuenta, el día, la hora, el tamaño y cada paso del proceso." />;
  else body = <>
    {altered > 0 && <p className="itk-alert" role="alert"><ShieldAlert size={14} aria-hidden="true" />{altered === 1 ? 'Un ticket no coincide con su sello.' : `${altered} tickets no coinciden con su sello.`} Ábrelo para ver qué paso cambió.</p>}
    <ul className="itk-list">{tickets.map((t, i) => <Row key={t.number} t={t} admin={admin} index={i} onOpen={setView} />)}</ul>
  </>;

  const title = view ? 'Ticket' : 'Issue ticket';
  const description = view ? view : tickets && tickets.length ? `${tickets.length} ${tickets.length === 1 ? 'ticket' : 'tickets'}${admin ? ' · todas las cuentas' : ''}` : 'Un ticket sellado por cada archivo que envías a tokenizar';
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent id="d5IssueTicketTool" className="itk" title={title} description={description} aria-describedby={undefined}
      onEscapeKeyDown={e => { if (view) { e.preventDefault(); setView(null); } }}>
      <div className="itk-top">
        {view ? <Tooltip content="Volver a la lista"><Button variant="ghost" size="sm" onClick={() => setView(null)}><ArrowLeft size={15} strokeWidth={1.8} aria-hidden="true" />Tickets</Button></Tooltip> : <span />}
        {!view && !signin && <Tooltip content="Actualizar"><Button variant="ghost" size="sm" disabled={busy} aria-label="Actualizar la lista" onClick={load}><RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" className={busy ? 'itk-spin' : ''} /></Button></Tooltip>}
      </div>
      <AnimatePresence initial={false} mode="wait">
        <motion.div key={view || 'list'} className="itk-body" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>{body}</motion.div>
      </AnimatePresence>
      {error && tickets && <p className="itk-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{error}</p>}
      <p className="itk-foot"><Lock size={13} aria-hidden="true" />Los emite y sella el servidor al recibir el archivo. Nadie puede editarlos ni borrarlos: cualquier cambio se detecta.{admin ? ' Ves los de todas las cuentas.' : ' Solo tú y el administrador los ven.'}</p>
    </DialogContent>
  </Dialog>;
}
