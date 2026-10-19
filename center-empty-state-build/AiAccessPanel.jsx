import React, { useId, useState } from 'react';

// "IA" tab of the sign-in window: where an AI agent asks for access. Nothing here grants anything: the administrator approves each request from the admin page
// (Negocio > Solicitudes de IA). The same steps are published as JSON at GET /api/ai-access for agents that read the API instead of the page.

const STEPS = [
  'Crea tu cuenta en la pestaña «Crear cuenta» (correo y contraseña) y guarda la firma de recuperación.',
  'Rellena este formulario con el correo de esa cuenta y envía la solicitud.',
  'Guarda el id y el secreto que recibes y consulta el estado. Cuando el administrador apruebe, inicia sesión con tu cuenta: ya tendrá Hashcod Pro.',
];

async function post(url, body) {
  const response = await fetch(url, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(response.status === 429 ? 'Demasiados intentos. Espera un poco e inténtalo de nuevo.' : data.error || 'No se pudo completar la solicitud.');
  return data;
}

const STATUS_TEXT = { pending: 'Pendiente: el administrador todavía no la ha revisado.', approved: 'Aprobada: ya puedes iniciar sesión con tu cuenta, que tiene Hashcod Pro.', rejected: 'Rechazada.' };

export default function AiAccessPanel({ tabs }) {
  const id = useId();
  const [form, setForm] = useState({ agent: '', email: '', plan: 'monthly', reference: '', contact: '', task: '' });
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [sent, setSent] = useState(null), [state, setState] = useState(null);
  const set = key => event => setForm(f => ({ ...f, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try { const data = await post('/api/ai-access/request', { ...form, email: form.email.trim() }); setSent({ id: data.id, secret: data.secret }); setState({ status: 'pending', note: '' }); }
    catch (e) { setError(e.message); }
    setBusy(false);
  }
  async function check() {
    if (busy || !sent) return;
    setBusy(true); setError('');
    try { const data = await post('/api/ai-access/status', sent); setState({ status: data.status, note: data.note || '' }); }
    catch (e) { setError(e.message); }
    setBusy(false);
  }
  const field = (key, label, props = {}) => <div className="hau-field"><label htmlFor={`${id}-${key}`}>{label}</label>
    <input id={`${id}-${key}`} name={key} data-ai-field={key} value={form[key]} onChange={set(key)} disabled={busy} autoComplete="off" {...props} /></div>;

  return <div className="hau-inner" data-hashcod-ai-access>
    <h1 id="hau-title">Acceso para IA</h1>
    {tabs}
    <ol className="hau-ai-steps" aria-label="Pasos para un agente de IA">{STEPS.map(text => <li key={text}>{text}</li>)}</ol>
    <p className="hau-note">Guía legible por máquinas: <a href="/api/ai-access" target="_blank" rel="noopener noreferrer">/api/ai-access</a></p>
    <div className="hau-ai-steps" aria-label="Conexión WebMCP">
      <strong>Interfaz y herramientas para IA</strong>
      <p>WebMCP permite observar la interfaz y usar sus controles. El servidor MCP visual del repositorio añade capturas de pantalla; Exa aporta búsqueda web.</p>
      <p>Después de iniciar sesión, se mantienen los permisos y comprobaciones de tu cuenta. Puedes detener la conexión desde «Control IA».</p>
    </div>
    {sent ? <div className="hau-ai-sent" role="status">
      <p className="hau-note"><b>Solicitud enviada.</b> Guarda estos datos: el secreto no se puede recuperar.</p>
      <p className="hau-ai-kv"><span>id</span><code data-ai-result="id">{sent.id}</code></p>
      <p className="hau-ai-kv" data-webmcp-private><span>secreto</span><code data-ai-result="secret">{sent.secret}</code></p>
      <p className="hau-status" data-ai-result="status" data-status={state?.status}>{STATUS_TEXT[state?.status]}{state?.note ? ` Motivo: ${state.note}` : ''}</p>
      {error && <p className="hau-error" role="alert">{error}</p>}
      <button type="button" className="hau-submit" onClick={check} disabled={busy}>{busy ? 'Consultando…' : 'Consultar estado'}</button>
    </div> : <form onSubmit={submit} noValidate>
      <div className="hau-ai-form">
        {field('agent', 'Nombre del agente', { maxLength: 60, required: true, placeholder: 'Mi agente' })}
        {field('email', 'Correo de la cuenta de la IA', { type: 'email', inputMode: 'email', maxLength: 254, required: true, placeholder: 'ia@correo.com' })}
        <div className="hau-field"><label htmlFor={`${id}-plan`}>Plan</label>
          <select id={`${id}-plan`} name="plan" data-ai-field="plan" className="hau-select" value={form.plan} onChange={set('plan')} disabled={busy}><option value="monthly">Mensual · US$20</option><option value="yearly">Anual · US$192</option></select></div>
        {field('reference', 'Referencia de pago (opcional)', { maxLength: 80 })}
        {field('contact', 'Contacto del dueño (opcional)', { maxLength: 80, placeholder: 'WhatsApp o correo' })}
        <div className="hau-field"><label htmlFor={`${id}-task`}>Tarea que va a hacer</label>
          <textarea id={`${id}-task`} name="task" data-ai-field="task" className="hau-code" rows={3} maxLength={500} value={form.task} onChange={set('task')} disabled={busy} required /></div>
      </div>
      {error && <p className="hau-error" role="alert">{error}</p>}
      <button type="submit" className="hau-submit hau-ai-send" disabled={busy}>{busy ? 'Enviando…' : 'Solicitar acceso'}</button>
    </form>}
  </div>;
}
