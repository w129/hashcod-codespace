import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { fetchWithActionProof } from './adminPasskey';
import { motion, useReducedMotion } from 'motion/react';
import { Checkbox, CheckboxIndicator } from '../animate-ui/checkbox';
import { Highlight, HighlightItem } from '../animate-ui/highlight';
import { activationMessage, AFFILIATE_PARTNERS, parseOrderMessage, SEPARATE_EXTRAS } from '../checkout-data';
import JupyterIcon from '../JupyterIcon';
import WordcraftIcon from '../WordcraftIcon';
import PsotIcon from '../PsotIcon';

// Negocio > Suscripciones. Four tools in one place:
//  - Herramientas aparte: assign or remove the tools sold apart from Pro (PSOT certificate, Jupyter MFA, Hashcod Craft) per account
//    (POST /api/admin/addon-grant, /api/admin/addon-revoke). An account only sees Jupyter MFA and Hashcod Craft once assigned.
//  - Pro por cuenta: give or take away Hashcod Pro on existing accounts (POST /api/admin/pro-grant, /api/admin/pro-revoke; the list is /api/admin/accounts).
//  - Pagos: confirm a WhatsApp payment and issue the 6-digit activation code (what "Administrar pagos" did) through /api/platform-subscription.
//  - Solicitudes: the private area of tokenization requests (what "Área privada de solicitudes" did) through /api/hashcod-tokenization.
// The last two keep their own protections (private key + platform period of this browser); only the page around them changed.

const dateText = seconds => (seconds ? new Date(seconds * 1000).toLocaleDateString('es', { dateStyle: 'medium' }) : '—');
const PLAN_LABEL = { monthly: 'Mensual', yearly: 'Anual', custom: 'A medida' };
const NEEDS_PLATFORM = 'Entra primero a la plataforma en este navegador (Entrar gratis) y vuelve: pagos y solicitudes usan tu sesión de la plataforma.';
const STATES = { pending: 'Pendiente', in_progress: 'En curso', delayed: 'Retrasada', awaiting_payment: 'Falta de pago', completed: 'Completada', under_review: 'En revisión', certified: 'Certificada', rejected: 'Rechazada' };
const LOCKED_STATES = ['under_review', 'certified', 'rejected'];

async function post(url, body, extra = {}) {
  // Granting or revoking Pro: with dual entry armed the server asks (428) for a passkey proof of this exact action and account.
  const proof = { '/api/admin/pro-grant': 'pro-grant', '/api/admin/pro-revoke': 'pro-revoke', '/api/admin/addon-grant': 'addon-grant', '/api/admin/addon-revoke': 'addon-revoke' }[url];
  const response = proof ? await fetchWithActionProof(url, body, proof, body.id || body.email)
    : await fetch(url, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (response.ok && data.ok) return data;
  const platform = response.status === 403 && /^platform_period/.test(data.code || '');
  const error = new Error(platform ? NEEDS_PLATFORM : data.error || 'No se pudo completar la operación.');
  error.status = response.status; error.platform = platform;
  throw error;
}

function useAccounts() {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: s.data ? 'refreshing' : 'loading', error: '' }));
    try {
      const response = await fetch('/api/admin/accounts', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudieron leer las cuentas.');
      setState({ status: 'ok', data, error: '' });
    } catch (e) { setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudieron leer las cuentas.' })); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return [state, load];
}

function ProTab() {
  const reduce = useReducedMotion();
  const id = useId();
  const [state, load] = useAccounts();
  const [query, setQuery] = useState(''), [picked, setPicked] = useState(null), [plan, setPlan] = useState('monthly'), [days, setDays] = useState('30');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [revoking, setRevoking] = useState('');
  const accounts = state.data?.accounts || [];
  const proAccounts = useMemo(() => accounts.filter(a => a.pro).sort((a, b) => a.pro.until - b.pro.until), [accounts]);
  const matches = useMemo(() => { const q = query.trim().toLowerCase(); return q.length < 2 ? [] : accounts.filter(a => a.email.toLowerCase().includes(q)).slice(0, 6); }, [accounts, query]);
  const customDays = Number.parseInt(days, 10);
  const valid = picked && (plan !== 'custom' || (Number.isInteger(customDays) && customDays >= 1 && customDays <= 3650));

  async function grant(event) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const data = await post('/api/admin/pro-grant', { id: picked.id, email: picked.email, plan, ...(plan === 'custom' ? { days: customDays } : {}) });
      setNotice(`Pro asignado a ${picked.email} hasta el ${dateText(data.pro.until)}.`);
      setPicked(null); setQuery('');
      await load();
    } catch (e) { setError(e.message); }
    setBusy(false);
  }
  async function revoke(account) {
    setBusy(true); setError(''); setNotice('');
    try {
      await post('/api/admin/pro-revoke', { id: account.id, email: account.email });
      setNotice(`Pro quitado a ${account.email}.`); setRevoking('');
      await load();
    } catch (e) { setError(e.message); }
    setBusy(false);
  }

  return <div className="hadm-sub-stack">
    <section className="hadm-card hadm-sub-card" aria-labelledby={`${id}-a`}>
      <h2 id={`${id}-a`}>Asignar Pro a una cuenta</h2>
      <p className="hadm-note">Busca la cuenta por correo y elige el plan. Si ya tiene Pro, el tiempo nuevo se suma al que le queda. Se aplica en todos sus dispositivos.</p>
      <form className="hadm-form" onSubmit={grant}>
        <label className="hadm-field"><span>Cuenta</span>
          <input type="search" autoComplete="off" placeholder="Escribe al menos 2 letras del correo" value={picked ? picked.email : query} readOnly={!!picked} onChange={e => setQuery(e.target.value)} aria-describedby={`${id}-h`} />
        </label>
        <p id={`${id}-h`} className="hadm-note">{state.status === 'loading' ? 'Leyendo las cuentas…' : picked ? 'Cuenta elegida.' : `${accounts.length.toLocaleString('es')} cuentas disponibles.`} {picked && <button type="button" className="hadm-link" onClick={() => setPicked(null)}>Cambiar</button>}</p>
        {!picked && matches.length > 0 && <ul className="hadm-pick" aria-label="Cuentas encontradas">{matches.map(a => <li key={a.id}><button type="button" onClick={() => { setPicked(a); setNotice(''); }}>
          <span>{a.email}</span>{a.pro && <span className="hadm-tag hadm-tag--dark">Pro hasta {dateText(a.pro.until)}</span>}</button></li>)}</ul>}
        <fieldset className="hadm-plans"><legend>Plan</legend>
          {[['monthly', 'Mensual', '30 días · US$20'], ['yearly', 'Anual', '365 días · US$192'], ['custom', 'A medida', 'Cortesía o prueba']].map(([value, label, hint]) =>
            <label key={value} className="hadm-plan" data-on={plan === value}><input type="radio" name={`${id}-plan`} checked={plan === value} onChange={() => setPlan(value)} /><b>{label}</b><small>{hint}</small></label>)}
        </fieldset>
        {plan === 'custom' && <label className="hadm-field"><span>Días (1 a 3650)</span><input type="number" min="1" max="3650" step="1" inputMode="numeric" value={days} onChange={e => setDays(e.target.value)} /></label>}
        <div className="hadm-row"><button type="submit" className="hadm-btn hadm-btn--danger" disabled={!valid || busy}>{busy ? 'Guardando…' : 'Asignar Pro'}</button></div>
      </form>
      {notice && <p className="hadm-notice hadm-inline" role="status">{notice}</p>}
      {error && <p className="hadm-error-text" role="alert">{error}</p>}
      {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}
    </section>
    <section className="hadm-card hadm-sub-card" aria-labelledby={`${id}-b`}>
      <h2 id={`${id}-b`}>Cuentas con Pro</h2>
      <p className="hadm-note">{proAccounts.length ? `${proAccounts.length} con Pro asignado por el administrador · las que vencen antes, primero.` : 'Ninguna cuenta tiene Pro asignado por el administrador.'}</p>
      <Highlight hover mode="parent" controlledItems className="hadm-menu-hl" containerClassName="hadm-acct-list">
        {proAccounts.map((a, i) => <HighlightItem key={a.id} value={a.id}>
          <motion.div className="hadm-acct hadm-acct--flush" data-testid="pro-row" initial={reduce || i > 12 ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(i, 12) * 0.025, duration: 0.2 }}>
            <span className="hadm-acct-avatar" aria-hidden="true">{(a.email[0] || '?').toUpperCase()}</span>
            <span className="hadm-acct-main"><span className="hadm-acct-email">{a.email}</span>
              <span className="hadm-acct-meta"><span className="hadm-tag hadm-tag--dark">{PLAN_LABEL[a.pro.plan] || a.pro.plan}</span><span>hasta {dateText(a.pro.until)}</span></span></span>
            <span className="hadm-acct-actions">
              {revoking === a.id
                ? <><button type="button" className="hadm-btn hadm-btn--danger" disabled={busy} onClick={() => revoke(a)}>Confirmar</button><button type="button" className="hadm-btn" disabled={busy} onClick={() => setRevoking('')}>Cancelar</button></>
                : <button type="button" className="hadm-btn" aria-label={`Quitar Pro a ${a.email}`} onClick={() => { setRevoking(a.id); setNotice(''); }}>Quitar Pro</button>}
            </span>
          </motion.div>
        </HighlightItem>)}
      </Highlight>
    </section>
  </div>;
}

// Tools sold apart: what the checkout lists under «Se contratan aparte», with the length of one assignment.
const ADDON_ICON = { psot: PsotIcon, jupyter: () => <JupyterIcon size={20} />, craft: WordcraftIcon };
const ADDON_DAYS = { psot: 30, jupyter: 365, craft: 365 };
const ADDON_SPAN = { psot: '30 días · se renueva cada mes', jupyter: '365 días', craft: '365 días' };
const ADDONS = SEPARATE_EXTRAS.map(x => ({ ...x, Icon: ADDON_ICON[x.key], days: ADDON_DAYS[x.key], span: ADDON_SPAN[x.key] }));
const addonLabel = key => ADDONS.find(a => a.key === key)?.label || key;
const addonsOf = account => Object.entries(account.addons || {}).filter(([key, until]) => ADDON_DAYS[key] && until > 0);

function AddonsTab() {
  const reduce = useReducedMotion();
  const id = useId();
  const [state, load] = useAccounts();
  const [query, setQuery] = useState(''), [picked, setPicked] = useState(null), [addon, setAddon] = useState('jupyter'), [custom, setCustom] = useState(false), [days, setDays] = useState('365');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [removing, setRemoving] = useState('');
  const accounts = state.data?.accounts || [];
  const assigned = useMemo(() => accounts.filter(a => addonsOf(a).length).sort((a, b) => Math.min(...addonsOf(a).map(([, u]) => u)) - Math.min(...addonsOf(b).map(([, u]) => u))), [accounts]);
  const matches = useMemo(() => { const q = query.trim().toLowerCase(); return q.length < 2 ? [] : accounts.filter(a => a.email.toLowerCase().includes(q)).slice(0, 6); }, [accounts, query]);
  const customDays = Number.parseInt(days, 10);
  const valid = picked && (!custom || (Number.isInteger(customDays) && customDays >= 1 && customDays <= 3650));
  const current = picked ? picked.addons?.[addon] : 0;

  async function grant(event) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const data = await post('/api/admin/addon-grant', { id: picked.id, email: picked.email, addon, ...(custom ? { days: customDays } : {}) });
      setNotice(`${addonLabel(addon)} asignado a ${picked.email} hasta el ${dateText(data.until)}.`);
      setPicked(null); setQuery('');
      await load();
    } catch (e) { setError(e.message); }
    setBusy(false);
  }
  async function remove(account, key) {
    setBusy(true); setError(''); setNotice('');
    try {
      await post('/api/admin/addon-revoke', { id: account.id, email: account.email, addon: key });
      setNotice(`${addonLabel(key)} quitado a ${account.email}.`); setRemoving('');
      await load();
    } catch (e) { setError(e.message); }
    setBusy(false);
  }

  return <div className="hadm-sub-stack">
    <section className="hadm-card hadm-sub-card" aria-labelledby={`${id}-a`}>
      <h2 id={`${id}-a`}>Asignar una herramienta aparte</h2>
      <p className="hadm-note">Se venden aparte de Hashcod Pro. Jupyter MFA y Hashcod Craft no le aparecen a la cuenta hasta que se los asignes; al vencer o al quitarlos, desaparecen otra vez (sus documentos guardados no se borran).</p>
      <form className="hadm-form" onSubmit={grant}>
        <label className="hadm-field"><span>Cuenta</span>
          <input type="search" autoComplete="off" placeholder="Escribe al menos 2 letras del correo" value={picked ? picked.email : query} readOnly={!!picked} onChange={e => setQuery(e.target.value)} aria-describedby={`${id}-h`} />
        </label>
        <p id={`${id}-h`} className="hadm-note">{state.status === 'loading' ? 'Leyendo las cuentas…' : picked ? 'Cuenta elegida.' : `${accounts.length.toLocaleString('es')} cuentas disponibles.`} {picked && <button type="button" className="hadm-link" onClick={() => setPicked(null)}>Cambiar</button>}</p>
        {!picked && matches.length > 0 && <ul className="hadm-pick" aria-label="Cuentas encontradas">{matches.map(a => <li key={a.id}><button type="button" onClick={() => { setPicked(a); setNotice(''); }}>
          <span>{a.email}</span>{addonsOf(a).map(([key]) => <span key={key} className="hadm-tag">{addonLabel(key)}</span>)}</button></li>)}</ul>}
        <fieldset className="hadm-plans hadm-addons"><legend>Herramienta</legend>
          {ADDONS.map(a => <label key={a.key} className="hadm-plan hadm-addon" data-on={addon === a.key} data-addon={a.key}>
            <input type="radio" name={`${id}-addon`} checked={addon === a.key} onChange={() => { setAddon(a.key); setDays(String(a.days)); }} />
            <span className="hadm-addon-icon" aria-hidden="true"><a.Icon /></span>
            <b>{a.label}</b><small>{a.price}{a.priceNote ? ` · luego US$2/mes` : ''}</small><small>{a.span}</small></label>)}
        </fieldset>
        <label className="hadm-confirm"><Checkbox checked={custom} onCheckedChange={v => setCustom(v === true)} className="hadm-check" aria-label="Otra duración"><CheckboxIndicator className="hadm-check-mark" /></Checkbox>Otra duración (cortesía o prueba)</label>
        {custom && <label className="hadm-field"><span>Días (1 a 3650)</span><input type="number" min="1" max="3650" step="1" inputMode="numeric" value={days} onChange={e => setDays(e.target.value)} /></label>}
        {picked && current > 0 && <p className="hadm-note" role="status">Ya tiene {addonLabel(addon)} hasta el {dateText(current)}: el tiempo nuevo se suma.</p>}
        <div className="hadm-row"><button type="submit" className="hadm-btn hadm-btn--danger" disabled={!valid || busy}>{busy ? 'Guardando…' : `Asignar ${addonLabel(addon)}`}</button></div>
      </form>
      {notice && <p className="hadm-notice hadm-inline" role="status">{notice}</p>}
      {error && <p className="hadm-error-text" role="alert">{error}</p>}
      {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}
    </section>
    <section className="hadm-card hadm-sub-card" aria-labelledby={`${id}-b`}>
      <h2 id={`${id}-b`}>Cuentas con herramientas aparte</h2>
      <p className="hadm-note">{assigned.length ? `${assigned.length} ${assigned.length === 1 ? 'cuenta' : 'cuentas'} · las que vencen antes, primero.` : 'Ninguna cuenta tiene herramientas aparte asignadas todavía.'}</p>
      <Highlight hover mode="parent" controlledItems className="hadm-menu-hl" containerClassName="hadm-acct-list">
        {assigned.map((a, i) => <HighlightItem key={a.id} value={a.id}>
          <motion.div className="hadm-acct hadm-acct--flush hadm-acct--addons" data-testid="addon-row" initial={reduce || i > 12 ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(i, 12) * 0.025, duration: 0.2 }}>
            <span className="hadm-acct-avatar" aria-hidden="true">{(a.email[0] || '?').toUpperCase()}</span>
            <span className="hadm-acct-main"><span className="hadm-acct-email">{a.email}</span>
              <span className="hadm-addon-list">{addonsOf(a).map(([key, until]) => { const tag = `${a.id}:${key}`, Icon = ADDON_ICON[key]; return <span key={key} className="hadm-addon-chip" data-addon={key}>
                <span className="hadm-addon-icon hadm-addon-icon--sm" aria-hidden="true"><Icon /></span><span><b>{addonLabel(key)}</b> hasta {dateText(until)}</span>
                {removing === tag
                  ? <><button type="button" className="hadm-btn hadm-btn--danger hadm-btn--sm" disabled={busy} onClick={() => remove(a, key)}>Confirmar</button><button type="button" className="hadm-btn hadm-btn--sm" disabled={busy} onClick={() => setRemoving('')}>Cancelar</button></>
                  : <button type="button" className="hadm-btn hadm-btn--sm" aria-label={`Quitar ${addonLabel(key)} a ${a.email}`} onClick={() => { setRemoving(tag); setNotice(''); }}>Quitar</button>}
              </span>; })}</span></span>
          </motion.div>
        </HighlightItem>)}
      </Highlight>
    </section>
  </div>;
}

function KeyGate({ onAuthorized, busy, setBusy }) {
  const id = useId();
  const [key, setKey] = useState(''), [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try { await post('/api/platform-subscription', { action: 'auth', key }); setKey(''); onAuthorized(); }
    catch (e) { setError(e.message); setKey(''); }
    setBusy(false);
  }
  return <form className="hadm-form" onSubmit={submit}>
    <label className="hadm-field" htmlFor={id}><span>Clave del área privada</span><input id={id} type="password" autoComplete="off" maxLength={8192} value={key} onChange={e => setKey(e.target.value)} required /></label>
    <div className="hadm-row"><button type="submit" className="hadm-btn hadm-btn--danger" disabled={busy || !key}>{busy ? 'Verificando…' : 'Validar acceso'}</button></div>
    {error && <p className="hadm-error-text" role="alert">{error}</p>}
  </form>;
}

function PaymentsTab({ authorized, setAuthorized }) {
  const id = useId();
  const [busy, setBusy] = useState(false), [pasted, setPasted] = useState(''), [reference, setReference] = useState(''), [plan, setPlan] = useState('monthly');
  const [confirmed, setConfirmed] = useState(false), [result, setResult] = useState(null), [error, setError] = useState(''), [copied, setCopied] = useState(false), [now, setNow] = useState(Date.now());
  useEffect(() => { if (!result) return undefined; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [result]);
  const detected = parseOrderMessage(pasted);
  const left = result ? Math.max(0, result.expiresAt - Math.floor(now / 1000)) : 0;
  function readOrder(text) {
    setPasted(text);
    const order = parseOrderMessage(text);
    if (order.reference) setReference(order.reference);
    if (order.plan) setPlan(order.plan);
  }
  async function issue(event) {
    event.preventDefault();
    if (busy || !confirmed) return;
    setBusy(true); setError(''); setResult(null);
    try { setResult(await post('/api/platform-subscription', { action: 'issue', reference: reference.trim(), plan, confirmedPayment: true })); setConfirmed(false); }
    catch (e) { if (e.status === 403 && !e.platform) setAuthorized(false); setError(e.message); }
    setBusy(false);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(result.code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setError('No se pudo copiar; selecciona el código a mano.'); }
  }
  return <section className="hadm-card hadm-sub-card" aria-labelledby={`${id}-t`}>
    <h2 id={`${id}-t`}>Pagos: código de activación</h2>
    <p className="hadm-note">Pega el pedido de WhatsApp, comprueba que el pago llegó y emite el código de 6 dígitos. Solo funciona en la sesión del cliente.</p>
    {!authorized ? <KeyGate onAuthorized={() => setAuthorized(true)} busy={busy} setBusy={setBusy} /> : <form className="hadm-form" onSubmit={issue}>
      <label className="hadm-field"><span>Pedido del cliente (WhatsApp)</span><textarea rows={4} maxLength={4000} autoComplete="off" value={pasted} onChange={e => readOrder(e.target.value)} placeholder="Hola, quiero suscribirme a Hashcod Pro…" /></label>
      {pasted && <p className="hadm-note" role="status">{detected.reference ? `Referencia detectada: ${detected.reference.slice(0, 8)}…${detected.reference.slice(-4)}${detected.plan ? ` · Plan ${detected.plan === 'yearly' ? 'anual' : 'mensual'}` : ''}` : 'No se encontró la referencia en el mensaje; escríbela abajo.'}</p>}
      {pasted && Object.keys(detected.partners || {}).length > 0 && <p className="hadm-note hadm-inline" role="alert">Pide descuento por {AFFILIATE_PARTNERS.filter(p => detected.partners[p.key]).map(p => { const plan = p.plans?.find(pl => pl.key === detected.partners[p.key]); return plan ? `${p.label} (${plan.label})` : p.label; }).join(' y ')}: compruébalo en su panel de afiliados antes de confirmar el pago.</p>}
      <label className="hadm-field"><span>Referencia</span><input autoComplete="off" maxLength={36} value={reference} onChange={e => setReference(e.target.value)} required /></label>
      <label className="hadm-field"><span>Plan pagado</span><select value={plan} onChange={e => setPlan(e.target.value)}><option value="monthly">Mensual · US$20</option><option value="yearly">Anual · US$192</option></select></label>
      <label className="hadm-confirm"><Checkbox checked={confirmed} onCheckedChange={v => setConfirmed(v === true)} className="hadm-check" aria-label="He comprobado que este pago fue recibido"><CheckboxIndicator className="hadm-check-mark" /></Checkbox>He comprobado que este pago fue recibido.</label>
      <div className="hadm-row"><button type="submit" className="hadm-btn hadm-btn--danger" disabled={busy || !confirmed || !reference.trim()}>{busy ? 'Emitiendo…' : 'Emitir código de activación'}</button></div>
    </form>}
    {error && authorized && <p className="hadm-error-text" role="alert">{error}</p>}
    {result && <div className="hadm-code" role="status"><b className="hadm-code-value">{result.code}</b>
      <span className="hadm-note">Plan {result.plan === 'yearly' ? 'anual' : 'mensual'} · {left > 0 ? `caduca en ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'caducó: emite uno nuevo'}</span>
      <span className="hadm-row"><button type="button" className="hadm-btn" disabled={left === 0} onClick={copy}>{copied ? 'Copiado' : 'Copiar código'}</button>
        <a className="hadm-btn" aria-disabled={left === 0} target="_blank" rel="noopener noreferrer" href={left > 0 ? `https://wa.me/?text=${encodeURIComponent(activationMessage(result.code))}` : undefined}>Enviar por WhatsApp</a></span></div>}
  </section>;
}

function RequestsTab({ authorized, setAuthorized }) {
  const id = useId();
  const [busy, setBusy] = useState(false), [rows, setRows] = useState([]), [offset, setOffset] = useState(0), [more, setMore] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const fetchPage = useCallback(async next => {
    setBusy(true); setError('');
    try {
      const data = await post('/api/hashcod-tokenization', { action: 'list', offset: next }, { 'X-Requested-With': 'XMLHttpRequest' });
      if (!alive.current) return;
      setRows(Array.isArray(data.requests) ? data.requests.slice(0, 50) : []); setMore(data.hasMore === true); setOffset(next);
    } catch (e) { if (alive.current) { if (e.status === 403 && !e.platform) setAuthorized(false); setError(e.message); } }
    if (alive.current) setBusy(false);
  }, [setAuthorized]);
  useEffect(() => { if (authorized) fetchPage(0); }, [authorized, fetchPage]);
  async function change(row, status) {
    setBusy(true); setError(''); setNotice('');
    try {
      await post('/api/hashcod-tokenization', { action: 'update', id: row.id, status, expectedStatus: row.status || 'pending' }, { 'X-Requested-With': 'XMLHttpRequest' });
      setRows(list => list.map(r => (r.id === row.id ? { ...r, status } : r))); setNotice(`Estado guardado: ${STATES[status]}.`);
    } catch (e) { setError(e.message); }
    setBusy(false);
  }
  return <section className="hadm-card hadm-sub-card" aria-labelledby={`${id}-t`}>
    <h2 id={`${id}-t`}>Solicitudes</h2>
    <p className="hadm-note">Área privada de solicitudes de tokenización, de la más reciente a la más antigua.</p>
    {!authorized ? <KeyGate onAuthorized={() => setAuthorized(true)} busy={busy} setBusy={setBusy} /> : <>
      {notice && <p className="hadm-notice hadm-inline" role="status">{notice}</p>}
      {error && <p className="hadm-error-text" role="alert">{error}</p>}
      {!rows.length && !busy && !error && <p className="hadm-note">No hay solicitudes todavía.</p>}
      <ul className="hadm-req-list">{rows.map(r => <li key={r.id} className="hadm-req" data-testid="request-row">
        <span className="hadm-acct-main"><span className="hadm-acct-email">{r.name || r.fileName || r.id.slice(0, 8)}</span>
          <span className="hadm-acct-meta"><span>{r.email}</span><span>{r.phone}</span><span>{new Date(r.createdAt).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' })}</span></span></span>
        <select className="hadm-select" aria-label={`Estado de la solicitud de ${r.name || r.email}`} disabled={busy} value={r.status || 'pending'} onChange={e => change(r, e.target.value)}>
          {Object.entries(STATES).map(([value, label]) => <option key={value} value={value} disabled={LOCKED_STATES.includes(value)}>{label}</option>)}</select>
      </li>)}</ul>
      <div className="hadm-row"><button type="button" className="hadm-btn" disabled={busy || !offset} onClick={() => fetchPage(Math.max(0, offset - 50))}>Anterior</button>
        <button type="button" className="hadm-btn" disabled={busy || !more} onClick={() => fetchPage(offset + 50)}>Siguiente</button>
        <button type="button" className="hadm-btn" disabled={busy} onClick={() => fetchPage(offset)}>Actualizar</button></div>
    </>}
  </section>;
}

const TABS = [['pro', 'Pro por cuenta'], ['aparte', 'Herramientas aparte'], ['pagos', 'Pagos'], ['solicitudes', 'Solicitudes']];

export default function SubscriptionsView() {
  const reduce = useReducedMotion();
  const [tab, setTab] = useState('pro'), [authorized, setAuthorized] = useState(false);
  return <div className="hadm-sub-view">
    <div className="hadm-tabs hadm-tabs--page" role="tablist" aria-label="Suscripciones">
      {TABS.map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={tab === value} className="hadm-tab" onClick={() => setTab(value)}>
        {label}{tab === value && <motion.span layoutId="hadm-sub-underline" className="hadm-tab-line" transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }} />}</button>)}
    </div>
    {tab === 'pro' ? <ProTab /> : tab === 'aparte' ? <AddonsTab /> : tab === 'pagos' ? <PaymentsTab authorized={authorized} setAuthorized={setAuthorized} /> : <RequestsTab authorized={authorized} setAuthorized={setAuthorized} />}
  </div>;
}
