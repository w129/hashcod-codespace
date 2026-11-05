import React, { useCallback, useEffect, useRef, useState } from 'react';

// Negocio > Constancias > Integraciones: signed webhooks (constancia.issued / constancia.revoked) for integrators.
// The secret is shown once, right after creating the webhook; the server only keeps it encrypted.
const EVENTS = { 'constancia.issued': 'Constancia emitida', 'constancia.revoked': 'Constancia revocada' };
const STATES = { delivered: 'Entregado', pending: 'Reintentando', failed: 'Fallido', cancelled: 'Cancelado' };

async function call(options) {
  const response = await fetch('/api/constancia/webhooks', { credentials: 'same-origin', cache: 'no-store', ...options,
    headers: options?.body ? { 'Content-Type': 'application/json' } : undefined });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}
const when = seconds => seconds ? new Date(seconds * 1000).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' }) : '';

export default function SealIntegrations() {
  const [hooks, setHooks] = useState(null);
  const [url, setUrl] = useState(''), [events, setEvents] = useState(Object.keys(EVENTS));
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [secret, setSecret] = useState(null), [note, setNote] = useState('');
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    const { status, data } = await call();
    if (!alive.current) return;
    if (data.ok) setHooks(data.webhooks); else { setHooks([]); setError(status === 403 ? 'Tu sesión de administrador terminó.' : 'No se pudieron cargar las integraciones.'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const create = async event => {
    event.preventDefault();
    setBusy(true); setError(''); setSecret(null); setNote('');
    const { data } = await call({ method: 'POST', body: JSON.stringify({ action: 'create', url: url.trim(), events }) });
    if (!alive.current) return;
    setBusy(false);
    if (!data.ok) { setError(data.error || 'No se pudo registrar el webhook.'); return; }
    setSecret({ url: data.webhook.url, value: data.secret }); setUrl(''); load();
  };
  const act = async (action, id) => {
    setBusy(true); setError(''); setNote('');
    const { data } = await call({ method: 'POST', body: JSON.stringify({ action, id }) });
    if (!alive.current) return;
    setBusy(false);
    if (!data.ok) setError(data.error || 'No se pudo completar la acción.');
    else if (action === 'test') setNote(data.result?.delivered ? 'Prueba entregada: el receptor respondió 2xx.' : 'La prueba no se entregó; se reintentará. Revisa el registro.');
    load();
  };
  const copy = async () => { try { await navigator.clipboard.writeText(secret.value); setNote('Secreto copiado.'); } catch { setNote('Copia el secreto manualmente.'); } };

  return <div className="hst-body hst-integrations">
    <p className="htk-muted">Avisa a los sistemas de tus clientes cuando se emite o se revoca una constancia. Cada envío es un <code>POST</code> JSON firmado con
      <code> X-Hashcod-Signature: sha256=HMAC(secreto, "timestamp.cuerpo")</code>. Solo URL <b>https</b> públicas (nunca redes internas); sin datos del titular.</p>
    <form onSubmit={create} noValidate><fieldset className="hst-grid">
      <legend>Nuevo webhook</legend>
      <label className="hst-field hst-field--wide"><span>URL del receptor (https://)</span>
        <input type="url" inputMode="url" placeholder="https://cliente.com/hashcod/webhook" maxLength={500} value={url} disabled={busy} onChange={e => setUrl(e.target.value)} /></label>
      <div className="hst-events hst-field--wide" role="group" aria-label="Eventos"><span>Eventos</span>
        {Object.entries(EVENTS).map(([key, label]) => <label key={key} className="hst-event"><input type="checkbox" disabled={busy} checked={events.includes(key)}
          onChange={e => setEvents(current => e.target.checked ? [...current, key] : current.filter(k => k !== key))} />{label} <code>{key}</code></label>)}
      </div>
      <div className="hst-actions hst-field--wide"><button type="submit" className="htk-button htk-button--primary" disabled={busy || !url.trim() || !events.length}>{busy ? 'Guardando…' : 'Registrar webhook'}</button></div>
    </fieldset></form>
    {error && <p className="htk-notice htk-notice--warn" role="alert">{error}</p>}
    {note && <p className="htk-notice" role="status">{note}</p>}
    {secret && <div className="hst-secret" role="status"><b>Secreto de firma para {secret.url}</b><span>Cópialo ahora: no se volverá a mostrar.</span>
      <code data-secret>{secret.value}</code><button type="button" className="htk-button" onClick={copy}>Copiar</button></div>}
    {hooks === null ? <p className="htk-muted" role="status">Cargando integraciones…</p>
      : hooks.length === 0 ? <p className="htk-muted hst-empty">Aún no hay webhooks. Registra la URL de un sistema que quiera enterarse al instante.</p>
      : <ul className="hst-hooks">{hooks.map(hook => <li key={hook.id}>
        <div className="hst-hook-head"><code className="hst-hook-url" title={hook.url}>{hook.url}</code>
          <span className="hst-actions"><button type="button" className="htk-button" disabled={busy} onClick={() => act('test', hook.id)}>Enviar prueba</button>
            <button type="button" className="htk-button" disabled={busy} onClick={() => { if (window.confirm('¿Eliminar este webhook? Dejará de recibir avisos.')) act('delete', hook.id); }}>Eliminar</button></span></div>
        <small>{hook.events.map(e => EVENTS[e] || e).join(' · ')} · desde {when(hook.createdAt)}</small>
        {hook.deliveries.length > 0 && <table className="hst-deliveries"><thead><tr><th>Evento</th><th>Estado</th><th>Intentos</th><th>Detalle</th></tr></thead><tbody>
          {hook.deliveries.map(d => <tr key={d.id}><td>{d.event}</td><td><span className={`hst-badge hst-badge--${d.state}`}>{STATES[d.state] || d.state}</span></td><td>{d.attempts}</td>
            <td>{d.state === 'delivered' ? `HTTP ${d.lastStatus} · ${when(d.deliveredAt)}` : d.state === 'pending' ? `${d.lastError || 'en cola'} · próximo ${when(d.nextAt)}` : d.lastError || ''}</td></tr>)}
        </tbody></table>}
      </li>)}</ul>}
  </div>;
}
