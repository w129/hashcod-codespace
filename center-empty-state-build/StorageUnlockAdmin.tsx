import React, { useEffect, useRef, useState } from 'react';

// "Administrar pagos" → storage unlock. After confirming a payment, the administrator sees a Biscuit token for the customer's reference
// and hands it over (WhatsApp). The token works once: when the customer redeems it the account's serial moves on, and this window
// notices and shows the next token by itself. Everything is verified server-side (signed admin ticket); this is only the screen.
const GRANTS = [10, 25, 50, 100, 250, 500, 1000];
const mib = bytes => `${(Number(bytes || 0) / 1048576).toLocaleString('es', { maximumFractionDigits: 1 })} MiB`;

export default function StorageUnlockAdmin({ reference, onReference }) {
  const [grant, setGrant] = useState(25), [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(''), [status, setStatus] = useState(null), [issued, setIssued] = useState<any>(null), [copied, setCopied] = useState(false), [note, setNote] = useState('');
  const latest = useRef<Record<string, any>>({}); latest.current = { reference: reference.trim(), grant, confirmed, issued };

  async function call(action, extra = {}) {
    const response = await fetch('/api/platform-subscription', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, reference: latest.current.reference, ...extra }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo completar la operación.');
    return data;
  }
  async function run(task) { if (busy) return; setBusy(true); setMessage(''); try { await task(); } catch (e) { setMessage(e.message); } finally { setBusy(false); } }
  const inspect = () => run(async () => { setStatus(await call('storage_inspect')); });
  const issue = () => run(async () => { const data = await call('storage_issue', { grantMiB: grant, confirmedPayment: true }); setIssued(data); setStatus(data); setNote(''); });

  // While a token is on screen, watch the account: once the customer uses it the serial changes and a new token replaces it.
  useEffect(() => {
    if (!issued) return undefined;
    const id = setInterval(async () => {
      const { reference: ref, issued: current, confirmed: ok, grant: size } = latest.current;
      if (!current || !ref || ref !== current.reference) return;
      try {
        const state = await call('storage_inspect');
        setStatus(state);
        if (state.serial !== current.serial) {
          if (!ok) { setIssued(null); setNote('El cliente usó el token. Confirma el siguiente pago para emitir uno nuevo.'); return; }
          const next = await call('storage_issue', { grantMiB: size, confirmedPayment: true });
          setIssued(next); setStatus(next); setNote('El cliente usó el token anterior: este es el nuevo.');
        }
      } catch { /* transient: the next tick retries */ }
    }, 6000);
    return () => clearInterval(id);
  }, [issued && issued.reference, issued && issued.serial]);       // eslint-disable-line react-hooks/exhaustive-deps

  async function copy() { try { await navigator.clipboard.writeText(issued.token); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setMessage('No se pudo copiar; selecciona el token manualmente.'); } }
  const whatsapp = issued ? `https://wa.me/?text=${encodeURIComponent(`Hola, este es tu token Biscuit para ampliar tu almacenamiento en Hashcod (+${mib(issued.grantBytes)}). Pégalo en Files cuando aparezca «Almacenamiento agotado». Solo funciona una vez:\n\n${issued.token}`)}` : undefined;
  const expires = issued ? new Date(issued.expiresAt * 1000).toLocaleString('es') : '';

  return <section className="hco-admin-form hco-admin-storage" aria-label="Desbloqueo de almacenamiento">
    <strong>Almacenamiento · token Biscuit de desbloqueo</strong>
    <p className="hco-admin-detected">Cuando un cliente agota su almacenamiento en la nube se le bloquean las subidas. Tras confirmar su pago, entrégale este token: se usa una sola vez y después aparece uno distinto.</p>
    <label htmlFor="hco-storage-ref">Referencia del cliente</label>
    <input id="hco-storage-ref" autoComplete="off" maxLength={36} value={reference} onChange={e => { onReference(e.target.value); setIssued(null); setStatus(null); }} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
    <label htmlFor="hco-storage-grant">Ampliación pagada</label>
    <select id="hco-storage-grant" value={grant} onChange={e => setGrant(Number(e.target.value))}>{GRANTS.map(g => <option key={g} value={g}>+{g >= 1000 ? `${g / 1000} GiB` : `${g} MiB`}</option>)}</select>
    <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />He comprobado que el pago de esta ampliación fue recibido.</label>
    <div className="hco-admin-actions">
      <button type="button" onClick={inspect} disabled={busy || reference.trim().length !== 36}>Ver estado</button>
      <button type="button" onClick={issue} disabled={busy || !confirmed || reference.trim().length !== 36}>{busy ? 'Un momento…' : 'Mostrar token Biscuit'}</button>
    </div>
    {message && <p role="alert">{message}</p>}
    {status && <p role="status" className="hco-admin-detected">Usado {mib(status.used)} de {mib(status.allowed)}{status.locked ? ' · BLOQUEADO' : ''} · token n.º {status.serial}</p>}
    {note && <p role="status" className="hco-admin-detected">{note}</p>}
    {issued && <div role="status" className="hco-admin-result">
      <strong>Token Biscuit (+{mib(issued.grantBytes)})</strong>
      <textarea readOnly rows={5} value={issued.token} onFocus={e => e.target.select()} aria-label="Token Biscuit de desbloqueo" spellCheck="false" />
      <p>Referencia: {issued.reference}. Caduca el {expires}. Entrégalo solo cuando el pago esté confirmado; deja de servir en cuanto el cliente lo use.</p>
      <div className="hco-admin-actions"><button type="button" onClick={copy}>{copied ? 'Copiado' : 'Copiar token'}</button><a href={whatsapp} target="_blank" rel="noopener noreferrer">Enviar por WhatsApp</a></div>
    </div>}
  </section>;
}
