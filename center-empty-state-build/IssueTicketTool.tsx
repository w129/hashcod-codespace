import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, Check, Copy, Lock, LogIn, RefreshCw, ShieldAlert, TriangleAlert } from 'lucide-react';
import { Dialog, DialogContent } from './arc/dialog/dialog';
import { Button } from './arc/button/button';
import { EmptyState } from './arc/empty-state/empty-state';
import { Tooltip } from './arc/tooltip/tooltip';
import IssueTicketIcon from './IssueTicketIcon.tsx';
import IssueTicketPass, { TICKET_STATUS, extension, ticketDay, ticketSize, ticketTime } from './IssueTicketPass.tsx';
import './arc/foundation.css';
import './issue-ticket-tool.css';

// Issue ticket (docs/ISSUE_TICKETS.md): cada archivo enviado a tokenizar deja un ticket que emite y sella el SERVIDOR al recibir la
// solicitud. Esta herramienta solo los LEE: /api/issue-tickets acepta «list» y «get» y nada más (no hay crear, editar ni borrar).
// Cada cuenta ve sus tickets; el administrador ve todos. Si alguien tocara la base de datos, el servidor lo detecta al recalcular el
// sello y la cadena de pasos, y aquí se muestra «Alterado» con el paso exacto.
// Componentes de UI Arc (https://uiarc.dev, MIT) y el pase de embarque de Kokonut UI (MIT) adaptado en IssueTicketPass.jsx.
// Diseño guiado por Taste Skill (https://github.com/Leonxlnx/taste-skill, MIT): la lista al lado del ticket abierto, un solo color
// de foco (la tinta), filas separadas por espacio y no por cajas, y etiquetas a tamaño de lectura.
const API = '/api/issue-tickets';
const WIDE = '(min-width: 760px)';

async function ticketCall(body) {
  const response = await fetch(API, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) { const e: Error & { code?: string } = new Error(data.error || 'No se pudieron abrir los tickets.'); e.code = data.code || (response.status === 401 ? 'signin_required' : ''); throw e; }
  return data;
}

/** En pantallas anchas la lista y el ticket abierto se ven juntos; en el teléfono, uno tras otro. */
function useWide() {
  const query = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(WIDE).matches;
  const [wide, setWide] = useState(query);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia(WIDE);
    const on = () => setWide(media.matches);
    on();
    media.addEventListener?.('change', on);
    return () => media.removeEventListener?.('change', on);
  }, []);
  return wide;
}

function CopyNumber({ value }) {
  const [done, setDone] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1600); } catch { /* sin portapapeles */ } };
  return <Tooltip content={done ? 'Copiado' : 'Copiar el número'}>
    <button type="button" className="itk-copy" onClick={copy} aria-label={`Copiar el número ${value}`}>
      <span className="itk-mono">{value}</span>{done ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
    </button>
  </Tooltip>;
}

function Status({ status, intact }) {
  if (!intact) return <span className="itk-state is-bad"><ShieldAlert size={12} aria-hidden="true" />Alterado</span>;
  const s = TICKET_STATUS[status] || TICKET_STATUS.pending;
  return <span className={`itk-state ${s.tone}`}><i aria-hidden="true" />{s.label}</span>;
}

function Log({ ticket }) {
  const reduce = useReducedMotion();
  const steps = ticket.log || [];
  const last = steps.length - 1;
  return <ol className="itk-log" aria-label="Registro de la tokenización">
    {steps.map((s, i) => {
      const broken = !ticket.intact && ticket.brokenAt && s.n >= ticket.brokenAt;
      return <motion.li key={s.n} className={`itk-step${broken ? ' is-broken' : ''}${i === last ? ' is-last' : ''}`}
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
  const asked = useRef(number);
  const load = useCallback(() => {
    asked.current = number;
    return ticketCall({ action: 'get', number }).then(
      d => { if (asked.current === number) { setTicket(d.ticket); setError(''); } },
      e => { if (asked.current === number) setError(e.message); });
  }, [number]);
  useEffect(() => { setError(''); load(); }, [load]);
  useEffect(() => { const on = () => load(); window.addEventListener('hashcod:requests-changed', on); return () => window.removeEventListener('hashcod:requests-changed', on); }, [load]);
  const shown = ticket && ticket.number === number ? ticket : null;
  if (error && !shown) return <EmptyState icon={<TriangleAlert width={24} height={24} strokeWidth={1.5} />} title="No se pudo abrir el ticket" description={error}
    action={<Button variant="secondary" size="sm" onClick={() => { setError(''); load(); }}><RefreshCw size={14} aria-hidden="true" />Reintentar</Button>} />;
  // Al cambiar de ticket, el anterior queda atenuado hasta que llega el nuevo, en lugar de un hueco vacío.
  if (!ticket) return <div className="itk-skel-pass" role="status" aria-label="Cargando el ticket" />;
  const t = shown || ticket;
  return <div className={`itk-detail${shown ? '' : ' is-loading'}`} aria-busy={shown ? undefined : 'true'}>
    <IssueTicketPass key={t.number} ticket={t} />
    <div className="itk-detail-bar">
      <CopyNumber value={t.number} />
      {admin && <span className="itk-account" title={t.account}>{t.account}</span>}
    </div>
    <section className="itk-section" aria-labelledby="itk-log-title">
      <h3 id="itk-log-title">Registro del proceso <span>{(t.log || []).length} pasos</span></h3>
      <Log ticket={t} />
    </section>
    <dl className="itk-facts">
      <div><dt>Archivo</dt><dd title={t.file.name}>{t.file.name}</dd></div>
      <div><dt>Tamaño</dt><dd>{ticketSize(t.file.size)} <span>{t.file.size.toLocaleString('es')} bytes</span></dd></div>
      <div><dt>Enviado</dt><dd>{ticketDay(t.createdAt * 1000)}, {ticketTime(t.createdAt * 1000)}</dd></div>
      <div><dt>Solicitud</dt><dd className="itk-mono">{t.requestId}</dd></div>
      <div className="is-wide"><dt>Sello</dt><dd className="itk-mono itk-hash">{t.seal}</dd></div>
    </dl>
  </div>;
}

function Row({ t, admin, onOpen, index, selected }) {
  const reduce = useReducedMotion();
  const sent = t.createdAt * 1000;
  return <motion.li initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduce ? 0 : 0.24, delay: reduce ? 0 : Math.min(index, 8) * 0.035, ease: [0.23, 1, 0.32, 1] }}>
    <button type="button" className={`itk-row${t.intact ? '' : ' is-bad'}`} aria-current={selected ? 'true' : undefined} onClick={() => onOpen(t.number)}>
      <span className="itk-row-stub" aria-hidden="true">
        <span className="itk-row-ext">{extension(t.file.name)}</span>
        <span className="itk-row-hour">{ticketTime(sent)}</span>
      </span>
      <span className="itk-row-txt">
        <strong title={t.file.name}>{t.file.name}</strong>
        <span className="itk-row-meta">{ticketDay(sent)} · {ticketSize(t.file.size)}{admin ? ` · ${t.account}` : ''}</span>
        <span className="itk-row-foot"><Status status={t.status} intact={t.intact} /><span className="itk-mono">{t.number}</span></span>
      </span>
    </button>
  </motion.li>;
}

/** Flechas arriba y abajo para pasar de un ticket a otro sin salir de la lista. */
function moveFocus(event) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const rows = [...event.currentTarget.querySelectorAll('.itk-row')];
  const at = rows.indexOf(document.activeElement);
  if (at < 0) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)));
  rows[next].focus();
}

export default function IssueTicketTool({ onClose }) {
  const [tickets, setTickets] = useState(null);
  const [admin, setAdmin] = useState(false);
  const [error, setError] = useState('');
  const [signin, setSignin] = useState(false);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const wide = useWide();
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
  // En pantalla ancha siempre hay un ticket abierto: el más reciente, o el que siga existiendo tras actualizar.
  useEffect(() => {
    if (!wide || !tickets || !tickets.length) return;
    if (!selected || !tickets.some(t => t.number === selected)) setSelected(tickets[0].number);
  }, [wide, tickets, selected]);

  const altered = tickets ? tickets.filter(t => !t.intact).length : 0;
  const detailOnly = !wide && selected;
  const list = tickets && tickets.length ? <div className="itk-list-wrap">
    {altered > 0 && <p className="itk-alert" role="alert"><ShieldAlert size={14} aria-hidden="true" />{altered === 1 ? 'Un ticket no coincide con su sello.' : `${altered} tickets no coinciden con su sello.`} Ábrelo para ver qué paso cambió.</p>}
    <ul className="itk-list" aria-label="Tickets" onKeyDown={moveFocus}>{tickets.map((t, i) => <Row key={t.number} t={t} admin={admin} index={i} selected={wide && t.number === selected} onOpen={setSelected} />)}</ul>
  </div> : null;

  let body;
  if (signin) body = <EmptyState icon={<LogIn width={24} height={24} strokeWidth={1.5} />} title="Inicia sesión" description="Tus tickets son personales: entra con tu cuenta para ver los de tus archivos." />;
  else if (error && !tickets) body = <EmptyState icon={<TriangleAlert width={24} height={24} strokeWidth={1.5} />} title="No se pudieron abrir los tickets" description={error}
    action={<Button variant="secondary" size="sm" onClick={() => { setError(''); load(); }}><RefreshCw size={14} aria-hidden="true" />Reintentar</Button>} />;
  else if (tickets === null) body = <div className={wide ? 'itk-split' : ''}>
    <ul className="itk-list" role="status" aria-label="Cargando los tickets">{[0, 1, 2].map(i => <li key={i} className="itk-skel"><i className="itk-skel-stub" /><span><i style={{ width: '62%' }} /><i style={{ width: '40%' }} /></span></li>)}</ul>
    {wide && <div className="itk-pane"><div className="itk-skel-pass" /></div>}
  </div>;
  else if (!tickets.length) body = <EmptyState icon={<IssueTicketIcon size={24} />} title="Aún no hay tickets" description="Cuando envíes un archivo a tokenizar, aquí aparecerá su ticket con la cuenta, el día, la hora, el tamaño y cada paso del proceso." />;
  else if (wide) body = <div className="itk-split">
    {list}
    <div className="itk-pane">{selected && <Detail number={selected} admin={admin} />}</div>
  </div>;
  else if (detailOnly) body = <Detail number={selected} admin={admin} />;
  else body = list;

  const title = detailOnly ? 'Ticket' : 'Issue ticket';
  const description = detailOnly ? selected : tickets && tickets.length ? `${tickets.length} ${tickets.length === 1 ? 'ticket sellado' : 'tickets sellados'}${admin ? ' · todas las cuentas' : ''}` : 'Un ticket sellado por cada archivo que envías a tokenizar';
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent id="d5IssueTicketTool" className={`itk${wide ? ' is-wide' : ''}`} title={title} description={description} aria-describedby={undefined}
      onEscapeKeyDown={e => { if (detailOnly) { e.preventDefault(); setSelected(null); } }}>
      <div className="itk-top">
        {detailOnly ? <Tooltip content="Volver a la lista"><Button variant="ghost" size="sm" onClick={() => setSelected(null)}><ArrowLeft size={15} strokeWidth={1.8} aria-hidden="true" />Tickets</Button></Tooltip> : <span />}
        {!detailOnly && !signin && <Tooltip content="Actualizar"><Button variant="ghost" size="sm" disabled={busy} aria-label="Actualizar la lista" onClick={load}><RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" className={busy ? 'itk-spin' : ''} /></Button></Tooltip>}
      </div>
      <AnimatePresence initial={false} mode="wait">
        <motion.div key={detailOnly ? selected : 'list'} className="itk-body" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>{body}</motion.div>
      </AnimatePresence>
      {error && tickets && <p className="itk-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{error}</p>}
      <p className="itk-foot"><Lock size={13} aria-hidden="true" />Los emite y sella el servidor al recibir el archivo. Nadie puede editarlos ni borrarlos: cualquier cambio se detecta.{admin ? ' Ves los de todas las cuentas.' : ' Solo tú y el administrador los ven.'}</p>
    </DialogContent>
  </Dialog>;
}
