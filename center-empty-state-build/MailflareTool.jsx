import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import './mailflare-tool.css';

// Mailflare (github.com/hieunc229/mailflare, AGPL-3.0): the platform's mail for <usuario>@hashcodcodespace.dev. The app itself runs
// UNMODIFIED as its own service (mailflare-service/) and forbids being framed by another origin, so this panel shows its state,
// the account's own address, creates it through /api/mailflare (Mailflare's admin API) and opens Mailflare in its own tab.
// Look: Mailflare's own (white rounded-3xl cards, neutral borders, blue-600 actions); status pill after Beautiful UI's badges.
const API = '/api/mailflare';
const SOURCE = 'https://github.com/hieunc229/mailflare';

async function call(json) {
  const response = await fetch(API, json ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(json) }
    : { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) { const e = new Error(data.error || 'No se pudo hablar con el correo.'); e.code = data.code; throw e; }
  return data;
}

export default function MailflareTool({ onClose }) {
  const reduce = useReducedMotion();
  const [state, setState] = useState(null);            // GET /api/mailflare
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const dialog = useRef(null);
  const closeRef = useRef(onClose); closeRef.current = onClose;

  const load = useCallback(() => { setError(''); return call().then(setState).catch(e => setState({ failed: true, error: e.message, code: e.code })); }, []);
  useEffect(() => {
    load();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape' && !event.defaultPrevented) closeRef.current(); };
    window.addEventListener('keydown', onKey);
    dialog.current?.focus();
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [load]);

  const open = () => { if (state?.url) window.open(state.url + '/', '_blank', 'noopener,noreferrer'); };
  const create = async event => {
    event.preventDefault();
    setBusy(true); setError('');
    try { const r = await call({ action: 'create', username, password }); setPassword(''); setState(s => ({ ...s, mailbox: r.mailbox })); }
    catch (e) { setError(e.message); if (e.code === 'license_required') setState(s => ({ ...s, provisioning: 'license_required' })); }
    finally { setBusy(false); }
  };

  const domain = state?.domain || 'hashcodcodespace.dev';
  const online = state && !state.failed && state.online;
  let body;
  if (!state) body = <div className="mfl-skeleton" role="status" aria-label="Cargando"><span /><span /><span /></div>;
  else if (state.failed) body = <div className="mfl-callout is-error" role="alert"><p>{state.error}</p>{state.code !== 'signin_required' && <button type="button" className="mfl-btn" onClick={load}>Reintentar</button>}</div>;
  else if (!state.online) body = <div className="mfl-callout" role="status">
    <p className="mfl-strong">El servicio de correo aún no está en marcha.</p>
    <p>Cuando el administrador lo publique en <b>{state.url.replace('https://', '')}</b>, aquí verás tu bandeja de @{domain}.</p>
    <button type="button" className="mfl-btn" onClick={load}>Comprobar de nuevo</button>
  </div>;
  else if (state.mailbox) body = <div className="mfl-mailbox">
    <span className="mfl-label">Tu correo</span>
    <p className="mfl-address">{state.mailbox.address}</p>
    <p className="mfl-muted">Entra con esta dirección y la contraseña que elegiste. Mailflare se abre en su propia pestaña.</p>
    <button type="button" className="mfl-btn is-primary" onClick={open}>Abrir correo ↗</button>
  </div>;
  else if (state.provisioning === 'ready') body = <form className="mfl-form" onSubmit={create}>
    <p className="mfl-muted">Crea tu dirección de la plataforma. Te llegará todo lo que escriban a ella.</p>
    <label className="mfl-label" htmlFor="mflUser">Tu dirección</label>
    <div className="mfl-address-field"><input id="mflUser" value={username} onChange={e => setUsername(e.target.value.toLowerCase())} required minLength={3} maxLength={30}
      pattern="[a-z0-9][a-z0-9._\-]{1,28}[a-z0-9]" autoComplete="username" spellCheck="false" placeholder="tu.nombre" /><span>@{domain}</span></div>
    <label className="mfl-label" htmlFor="mflPass">Contraseña del correo</label>
    <input id="mflPass" type="password" value={password} onChange={e => setPassword(e.target.value)} required minLength={10} maxLength={128} autoComplete="new-password" />
    <p className="mfl-hint">Mínimo 10 caracteres. Va directo a Mailflare: la plataforma no la guarda.</p>
    {error && <p className="mfl-error" role="alert">{error}</p>}
    <button type="submit" className="mfl-btn is-primary" disabled={busy}>{busy ? 'Creando…' : 'Crear mi correo'}</button>
  </form>;
  else body = <div className="mfl-callout" role="status">
    <p className="mfl-strong">Tu dirección personal la crea el administrador.</p>
    <p>{state.provisioning === 'license_required' ? 'Mailflare necesita una licencia Pro o Team para dar buzones a cada cuenta; mientras tanto el administrador los crea a mano.' : 'La plataforma aún no está conectada con la administración de Mailflare.'}</p>
    {error && <p className="mfl-error" role="alert">{error}</p>}
    <button type="button" className="mfl-btn is-primary" onClick={open}>Abrir Mailflare ↗</button>
  </div>;

  return createPortal(<div className="mfl-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <motion.section id="d5MailflareTool" ref={dialog} tabIndex={-1} className="mfl" role="dialog" aria-modal="true" aria-labelledby="mflTitle"
      initial={reduce ? false : { opacity: 0, y: 14, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: .22, ease: [.2, .8, .2, 1] }}>
      <header className="mfl-head">
        <img src="/assets/mailflare/mailflare-icon-96.png" alt="" width="40" height="40" />
        <div><h2 id="mflTitle">Mailflare</h2><p>Correo de {domain}</p></div>
        <span className={`mfl-pill${online ? ' is-on' : ''}`} aria-live="polite">{!state ? 'Comprobando…' : online ? 'En línea' : 'Sin servicio'}</span>
        <button type="button" className="mfl-close" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <AnimatePresence mode="wait">
        <motion.div key={!state ? 'l' : state.failed ? 'f' : state.mailbox ? 'm' : state.provisioning} className="mfl-body"
          initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0 }} transition={{ duration: .16 }}>{body}</motion.div>
      </AnimatePresence>
      <footer className="mfl-foot">Mailflare · AGPL-3.0 · <a href={SOURCE} target="_blank" rel="noopener noreferrer">código fuente ↗</a></footer>
    </motion.section>
  </div>, document.body);
}
