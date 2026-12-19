/**
 * Adaptado de «Boarding Pass» de Kokonut UI.
 * @author: @dorianbaffier
 * @description: Boarding Pass
 * @version: 1.0.0
 * @date: 2026-10-22
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Cambios para Hashcod Codespace: el pase de embarque es ahora el ticket sellado de un archivo enviado a tokenizar. Origen →
 * destino pasa a ser archivo → tokenización; puerta, embarque, asiento y grupo pasan a tamaño, tipo, día y hora; el pasajero
 * es la cuenta que lo envió. Clases propias en issue-ticket-tool.css (sin Tailwind) con los tokens de arc/foundation.css.
 * Se conservan la línea de corte con muescas, el código de barras derivado (aquí del sello del ticket) y los caracteres que
 * ruedan uno a uno cuando el estado cambia. Es solo lectura: no hay ningún control para editarlo.
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import IssueTicketIcon from './IssueTicketIcon.tsx';

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
/** Radio de las muescas a cada lado de la línea de corte, en px. */
const NOTCH = 10;

export const TICKET_STATUS = {
  pending: { label: 'Pendiente', tone: 'is-pending' },
  in_progress: { label: 'En proceso', tone: 'is-progress' },
  delayed: { label: 'Retrasada', tone: 'is-delayed' },
  awaiting_payment: { label: 'Esperando pago', tone: 'is-payment' },
  completed: { label: 'Completada', tone: 'is-done' },
};

export function ticketSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
const two = n => String(n).padStart(2, '0');
export const ticketDay = ms => new Date(ms).toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
export const ticketTime = ms => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export const extension = name => { const m = /\.([a-z0-9]{1,5})$/i.exec(String(name)); return (m ? m[1] : 'FILE').toUpperCase().slice(0, 4); };
const shortMime = mime => (String(mime).split('/').pop() || '—').split(/[;+]/)[0].slice(0, 12).toUpperCase();

/** Recuerda el valor anterior al último cambio, para dejarlo tachado debajo del nuevo. */
function usePrevious(value) {
  const [state, setState] = useState({ now: value, was: null });
  if (state.now !== value) setState({ now: value, was: state.now });
  return state.was;
}

/** Un valor donde solo ruedan los caracteres que cambiaron, uno tras otro, como un tablero de salidas. */
function Flap({ value, className, reduceMotion }) {
  const was = usePrevious(value);
  let changed = 0;
  return <span className={`itp-flap ${className || ''}`}>
    <span className="itp-sr">{value}</span>
    {[...value].map((char, i) => {
      const moved = was !== null && was[i] !== char;
      const order = moved ? changed++ : 0;
      return <span aria-hidden="true" className="itp-flap-cell" key={`${i}-${value.length}`}>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span animate={{ y: '0%', opacity: 1 }} className="itp-flap-char" exit={{ y: '100%', opacity: 0 }} initial={{ y: '-100%', opacity: 0 }} key={char}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.32, delay: order * 0.06, ease: EASE_OUT }}>{char}</motion.span>
        </AnimatePresence>
      </span>;
    })}
  </span>;
}

function Field({ label, value, reduceMotion }) {
  return <div className="itp-field">
    <p className="itp-label">{label}</p>
    <Flap className="itp-value" reduceMotion={reduceMotion} value={value} />
  </div>;
}

/** Código de barras dibujado a partir del sello del ticket: cada ticket tiene el suyo. */
function Barcode({ seed }) {
  let n = 7;
  for (const c of seed) n = (n * 31 + c.charCodeAt(0)) % 2147483647;
  const bars = [];
  let x = 0;
  while (x < 200) {
    n = (n * 16807) % 2147483647; const w = 1 + (n % 3);
    n = (n * 16807) % 2147483647; const gap = 1 + (n % 3);
    bars.push({ x, w }); x += w + gap;
  }
  return <svg aria-hidden="true" className="itp-barcode" preserveAspectRatio="none" viewBox="0 0 200 40">
    {bars.map(b => <rect fill="currentColor" height="40" key={b.x} width={b.w} x={b.x} />)}
  </svg>;
}

/** El ticket sellado de una solicitud de tokenización, con el estilo del pase de embarque. */
export default function IssueTicketPass({ ticket, className }: { ticket: any; className?: string }) {
  const reduceMotion = Boolean(useReducedMotion());
  const cardRef = useRef(null);
  const tearRef = useRef(null);
  const [tearY, setTearY] = useState(0);

  useLayoutEffect(() => {
    const measure = () => { if (tearRef.current) setTearY(tearRef.current.offsetTop); };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (observer && cardRef.current) observer.observe(cardRef.current);
    return () => observer?.disconnect();
  }, []);

  const status = TICKET_STATUS[ticket.status] || TICKET_STATUS.pending;
  const sent = ticket.createdAt * 1000;
  const log = ticket.log || [];
  const lastStep = log.length ? log[log.length - 1] : (ticket.lastStep ? { n: ticket.steps, label: ticket.lastStep, at: ticket.updatedAt || sent } : null);
  const updated = lastStep ? lastStep.at : sent;
  const fade = { duration: reduceMotion ? 0 : 0.22, ease: EASE_OUT };
  const notches = `radial-gradient(circle ${NOTCH}px at 0 ${tearY}px, #0000 97%, #000 100%), radial-gradient(circle ${NOTCH}px at 100% ${tearY}px, #0000 97%, #000 100%)`;

  return <div className={`itp ${className || ''}`} data-intact={ticket.intact ? 'true' : 'false'}>
    <div className="itp-card" ref={cardRef} style={{ maskImage: notches, WebkitMaskImage: notches, maskComposite: 'intersect', WebkitMaskComposite: 'source-in' }}>
      <div className="itp-top">
        <div className="itp-head">
          <p className="itp-brand">
            <span className="itp-brand-mark"><IssueTicketIcon size={13} /></span>
            Issue ticket
            <span className="itp-number">{ticket.number}</span>
          </p>
          <span className={`itp-status ${status.tone}`}>
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} initial={{ opacity: 0, y: 8 }} key={status.label} transition={fade}>{status.label}</motion.span>
            </AnimatePresence>
          </span>
        </div>

        <div className="itp-route">
          <div className="itp-end">
            <p className="itp-code">{extension(ticket.file.name)}</p>
            <p className="itp-place" title={ticket.file.name}>{ticket.file.name} · <span className="itp-clock">{ticketTime(sent)}</span></p>
          </div>
          <div className="itp-line" aria-hidden="true"><span /><IssueTicketIcon size={13} /><span /></div>
          <div className="itp-end is-right">
            <p className="itp-code">TKN</p>
            <p className="itp-place"><Flap className="itp-clock" reduceMotion={reduceMotion} value={ticketTime(updated)} /> · Tokenización</p>
          </div>
        </div>

        <div className="itp-grid">
          <Field label="Tamaño" reduceMotion={reduceMotion} value={ticketSize(ticket.file.size)} />
          <Field label="Tipo" reduceMotion={reduceMotion} value={shortMime(ticket.file.mime)} />
          <Field label="Pasos" reduceMotion={reduceMotion} value={String(ticket.steps)} />
          <Field label="Hora" reduceMotion={reduceMotion} value={ticketTime(sent)} />
        </div>

        <div className="itp-note">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.p animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} initial={{ opacity: 0, y: 4 }} key={lastStep ? lastStep.n : 'none'} transition={fade}>
              {lastStep ? `${lastStep.label} · ${ticketDay(lastStep.at)}` : ticketDay(sent)}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>

      {/* La línea de corte, entre las muescas. */}
      <div className="itp-tear" ref={tearRef}><div /></div>

      <div className="itp-stub">
        <div className="itp-stub-code"><Barcode seed={ticket.seal || ticket.number} /></div>
        <div className="itp-stub-meta">
          <p className="itp-label">Cuenta</p>
          <p className="itp-account" title={ticket.account}>{ticket.account}</p>
          <p className="itp-day">{ticketDay(sent)}</p>
        </div>
      </div>
      <p className={`itp-seal ${ticket.intact ? 'is-ok' : 'is-bad'}`} role={ticket.intact ? undefined : 'alert'}>
        {ticket.intact ? <ShieldCheck size={13} aria-hidden="true" /> : <ShieldAlert size={13} aria-hidden="true" />}
        {ticket.intact ? 'Sello íntegro · solo lectura' : `Alterado: ${ticket.problem || 'el sello no coincide.'}`}
      </p>
    </div>

    {/* Contorno de las muescas, que la máscara recortó del borde. */}
    {tearY > 0 && [0, 1].map(side => <svg aria-hidden="true" className="itp-notch" height={NOTCH * 2 + 2} key={side} viewBox={`0 0 ${NOTCH + 1} ${NOTCH * 2 + 2}`} width={NOTCH + 1}
      style={{ top: tearY - NOTCH - 1, [side ? 'right' : 'left']: -1 }}>
      <path d={side ? `M ${NOTCH + 1} 1 A ${NOTCH} ${NOTCH} 0 0 0 ${NOTCH + 1} ${NOTCH * 2 + 1}` : `M 0 1 A ${NOTCH} ${NOTCH} 0 0 1 0 ${NOTCH * 2 + 1}`} fill="none" stroke="currentColor" />
    </svg>)}
  </div>;
}
