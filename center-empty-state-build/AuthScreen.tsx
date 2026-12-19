import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import AiAccessPanel from './AiAccessPanel';
import { createPortal } from 'react-dom';
import HashcodLogo from './HashcodLogo';
import AuthFaq from './AuthFaq';
import GuestTicketIcon from './GuestTicketIcon';
import { openAdminKeyDialog } from './AdminKeyDialog';
import { KeyFileDrop, XuDniPanel } from './PqKeyUpload';
import XuDniIcon from './XuDniIcon';
import XuDniCreateIcon from './XuDniCreateIcon';
import IntakeIcon from './IntakeIcon';
import IntakeWindow from './IntakeWindow';
import './platform-auth.css';

// Hashcod accounts (through /api/platform-auth): an account is created with one tap and opened only with its own xu.dni (the secret half of a
// hybrid ML-DSA-87 / Dilithium-5 + Ed448 key pair minted for that account). No GitHub, no e-mail, no password. The server answers with the messages shown here;
// on success the page reloads so the server renders the signed-in state (the session is an HttpOnly cookie, never visible to this code).
async function call(body) {
  let response, data = null;
  try {
    response = await fetch('/api/platform-auth', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    data = await response.json();
  } catch { /* handled by the caller */ }
  return { ok: !!response?.ok && data?.ok === true, data };
}

// admin-device.js uses this animated window when the bundle is on the page, and its own plain window otherwise.
window.HashcodAdminKeyUI = openAdminKeyDialog;

// DIKTATCART's WhatsApp (same number the rest of the platform uses). No account data is put in the message.
const WHATSAPP_PHONE = '18294721257';
const WHATSAPP_URL = `https://wa.me/${WHATSAPP_PHONE}?text=` + encodeURIComponent('Hola DIKTATCART. Necesito ayuda con mi cuenta de Hashcod Codespace.');
const RENTAL_PLANS = [
  { id: '5h', label: '5h', price: '117 US$' },
  { id: '15h', label: '15h', price: '322 US$' },
  { id: '24h', label: '24h', price: '467 US$' },
];
const VALID_RENTAL_PLANS = new Set(['5h', '15h', '24h']);
const rentalWhatsAppUrl = plan => `https://wa.me/${WHATSAPP_PHONE}?text=` + encodeURIComponent(`Hola DIKTATCART. Quiero rentar Hashcod Codespace (${plan}) y necesito el código de acceso.`);

// Cloudflare Turnstile: loaded on demand, same pattern as the admin engine below. Cloudflare serves its
// own script (not self-hosted), so this is the one exception to same-origin assets on this screen.
let turnstileEngine = null;
function loadTurnstileEngine() {
  if (window.turnstile) return Promise.resolve();
  turnstileEngine ||= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    script.async = true; script.defer = true;
    script.onload = () => (window.turnstile ? resolve() : reject(new Error('No se pudo cargar Cloudflare.')));
    script.onerror = () => { turnstileEngine = null; reject(new Error('No se pudo cargar la verificación de Cloudflare. Recarga la página.')); };
    document.head.appendChild(script);
  });
  return turnstileEngine;
}

// This screen can be the first thing on the page, before the admin engine has been loaded: load it on demand (same origin, same file the app uses).
let adminEngine = null;
function loadAdminEngine() {
  if (window.HashcodAdmin) return Promise.resolve();
  adminEngine ||= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/components/admin-device.js?v=20261111-dual3';
    script.onload = () => (window.HashcodAdmin ? resolve() : reject(new Error('El acceso de administrador no está disponible.')));
    script.onerror = () => { adminEngine = null; reject(new Error('No se pudo cargar el acceso de administrador. Recarga la página.')); };
    document.head.appendChild(script);
  });
  return adminEngine;
}

function BotMark() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><rect x="4" y="8" width="16" height="11" rx="3" /><path d="M12 4v4M9 13h.01M15 13h.01M9 16h6" /></svg>;
}

function KeyMark() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><circle cx="8" cy="15" r="4" /><path d="M10.8 12.2L20 3M16 7l3 3M14 9l2 2" /></svg>;
}

function WhatsAppMark({ size = 30 }) {
  return <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="#fff" d="M4.868 43.303l2.694-9.835A18.9 18.9 0 015.027 23.98C5.032 13.514 13.548 5 24.014 5c5.079.002 9.845 1.979 13.43 5.566 3.584 3.588 5.558 8.356 5.556 13.428-.004 10.465-8.522 18.98-18.986 18.98h-.008a18.97 18.97 0 01-9.073-2.311z" /><path fill="#40c351" d="M35.176 12.832a15.67 15.67 0 00-11.157-4.626c-8.704 0-15.783 7.076-15.787 15.774a15.74 15.74 0 002.413 8.396l.376.597-1.595 5.821 5.973-1.566.577.342a15.75 15.75 0 008.032 2.199h.006c8.698 0 15.777-7.077 15.78-15.776a15.68 15.68 0 00-4.618-11.161z" /><path fill="#fff" fillRule="evenodd" d="M19.268 16.045c-.355-.79-.729-.806-1.068-.82l-.91-.011a1.75 1.75 0 00-1.265.594c-.435.476-1.661 1.622-1.661 3.956s1.7 4.59 1.937 4.906c.237.316 3.282 5.259 8.104 7.161 4.007 1.58 4.823 1.266 5.693 1.187.87-.079 2.807-1.147 3.202-2.255.395-1.108.395-2.057.277-2.255-.119-.198-.435-.316-.91-.554-.474-.237-2.807-1.385-3.242-1.543-.435-.158-.751-.237-1.068.238-.316.474-1.225 1.543-1.502 1.859-.277.317-.553.357-1.028.119-.474-.238-2.002-.738-3.815-2.354-1.41-1.257-2.362-2.81-2.639-3.285-.277-.475-.03-.731.208-.968.213-.213.474-.554.712-.831.237-.277.316-.475.474-.791.158-.317.079-.594-.04-.831-.118-.238-1.04-2.584-1.463-3.53z" clipRule="evenodd" /></svg>;
}

// The recovery signature (ML-DSA-87) is shown once, here, and never again: the server keeps only a hash of it.
function RecoveryPanel({ code, title, intro, action, onDone }) {
  const [saved, setSaved] = useState(false), [copied, setCopied] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const copy = async () => { try { await navigator.clipboard.writeText(code); setCopied(true); } catch { setCopied(false); } };
  const download = () => {
    const blob = new Blob([`Hashcod Codespace · firma de recuperación (ML-DSA-87)\nGenerada: ${new Date().toISOString()}\nGuárdala en un lugar seguro y no la compartas: quien la tenga puede cambiar tu contraseña.\n\n${code}\n`], { type: 'text/plain' });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'hashcod-firma-recuperacion.txt' });
    document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  return <div className="hau-inner">
    <h1 id="hau-title">{title}</h1>
    <p className="hau-note">{intro}</p>
    <label className="hau-sr" htmlFor="hau-code">Firma de recuperación</label>
    <textarea id="hau-code" data-webmcp-sensitive className="hau-code" readOnly rows={5} value={code} spellCheck={false} onFocus={e => e.target.select()} />
    <div className="hau-row"><button type="button" className="hau-ghost" onClick={copy}>{copied ? 'Copiada ✓' : 'Copiar'}</button><button type="button" className="hau-ghost" onClick={download}>Descargar .txt</button></div>
    <label className="hau-check"><input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} /> Ya la guardé en un lugar seguro</label>
    {err && <p className="hau-error" role="alert">{err}</p>}
    <button className="hau-submit" type="button" disabled={!saved || busy} onClick={async () => { setBusy(true); setErr(''); const problem = await onDone(); if (problem) { setErr(problem); setBusy(false); } }}>{busy ? 'Un momento…' : action}</button>
  </div>;
}

export default function AuthScreen({ providers, available = true, recovery = false, turnstile = null }) {
  // the first page (Landing.jsx) says which button the visitor pressed: «Crear cuenta» opens straight on creating one
  const [mode, setMode] = useState(() => { try { const m = sessionStorage.getItem('hashcodAuthStartMode'); sessionStorage.removeItem('hashcodAuthStartMode'); return m === 'signup' ? 'signup' : 'login'; } catch (_) { return 'login'; } });
  const [rentalPlan, setRentalPlan] = useState(() => { try { const p = sessionStorage.getItem('hashcodAuthRentalPlan'); sessionStorage.removeItem('hashcodAuthRentalPlan'); return VALID_RENTAL_PLANS.has(p) ? p : '5h'; } catch (_) { return '5h'; } });
  const [rentalCode, setRentalCode] = useState('');
  // The public introduction can be dismissed while this form is already mounted.
  // A landing button must choose the right form immediately, not only on refresh.
  useEffect(() => {
    const chooseMode = event => {
      const nextMode = event?.detail?.mode;
      const nextPlan = event?.detail?.plan;
      if (nextMode === 'login' || nextMode === 'signup') setMode(nextMode);
      if (VALID_RENTAL_PLANS.has(nextPlan)) {
        setRentalPlan(nextPlan);
        setRentalCode('');
        setError('');
      }
    };
    window.addEventListener('hashcod:landing-done', chooseMode);
    return () => window.removeEventListener('hashcod:landing-done', chooseMode);
  }, []);
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [again, setAgain] = useState('');
  const [show, setShow] = useState(false), [busy, setBusy] = useState(false);
  // Sign-up no longer takes a password: it takes a DIKTATCART invitation file. Logging in can use either
  // the usual e-mail+password, or the account's own private-key file handed over at sign-up.
  const [loginMethod, setLoginMethod] = useState('key');   // the xu.dni is the only way in
  const [invitation, setInvitation] = useState(null), [invitationName, setInvitationName] = useState(''), [invitationError, setInvitationError] = useState('');
  const [privateKey, setPrivateKey] = useState(null), [privateKeyName, setPrivateKeyName] = useState(''), [privateKeyError, setPrivateKeyError] = useState('');
  const [error, setError] = useState(available ? '' : 'El servicio de cuentas no responde. Intenta de nuevo en un momento.');
  const [notice, setNotice] = useState(''), [code, setCode] = useState(''), [fresh, setFresh] = useState(null);
  // «Entrega firmada» (IntakeWindow.jsx): archivos y datos para el administrador, firmados con Dilithium-5 al llegar. Continuar vuelve aquí.
  const [intake, setIntake] = useState(false), intakeButton = useRef(null);
  const closeIntake = () => { setIntake(false); pick('login'); requestAnimationFrame(() => intakeButton.current?.focus()); };
  const root = useRef(null), first = useRef(null);
  // Cloudflare Turnstile: required to enter, shown under the submit button. Only for the e-mail/password
  // login and signup forms, not the recovery flow (which never creates a new session on its own) or GitHub.
  const turnstileRequired = turnstile?.enabled === true && !!turnstile?.siteKey;
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileStatus, setTurnstileStatus] = useState(turnstileRequired ? 'loading' : 'off');
  const turnstileHost = useRef(null), turnstileWidget = useRef(null);
  useEffect(() => {
    if (!turnstileRequired || mode === 'ai') return;
    let live = true;
    loadTurnstileEngine().then(() => {
      if (!live || !turnstileHost.current || turnstileWidget.current !== null) return;
      turnstileWidget.current = window.turnstile.render(turnstileHost.current, {
        sitekey: turnstile.siteKey,
        callback: token => { if (live) { setTurnstileToken(token); setTurnstileStatus('ready'); } },
        'error-callback': () => { if (live) { setTurnstileToken(''); setTurnstileStatus('error'); } },
        'expired-callback': () => { if (live) { setTurnstileToken(''); setTurnstileStatus('expired'); } },
      });
      if (live) setTurnstileStatus(s => (s === 'loading' ? 'pending' : s));
    }).catch(e => { if (live) setTurnstileStatus('error'); if (live) setError(e?.message || 'No se pudo cargar la verificación de Cloudflare.'); });
    return () => {
      live = false;
      if (turnstileWidget.current !== null) { try { window.turnstile?.remove(turnstileWidget.current); } catch { /* provider already removed it */ } turnstileWidget.current = null; }
      setTurnstileToken('');
    };
  }, [turnstileRequired, mode, loginMethod]);
  // Safety net: if the widget's own callback is ever missed (a re-render mid-flight, a timing edge case),
  // this notices Cloudflare already succeeded and un-sticks the submit button instead of leaving it
  // disabled forever even though the widget itself shows success.
  useEffect(() => {
    if (!turnstileRequired || turnstileToken) return;
    const id = setInterval(() => {
      try {
        const live = turnstileWidget.current !== null ? window.turnstile?.getResponse(turnstileWidget.current) : '';
        if (live) { setTurnstileToken(live); setTurnstileStatus('ready'); }
      } catch { /* widget not ready yet */ }
    }, 700);
    return () => clearInterval(id);
  }, [turnstileRequired, turnstileToken]);
  function resetTurnstile() {
    setTurnstileToken('');
    try { if (turnstileWidget.current !== null) window.turnstile?.reset(turnstileWidget.current); } catch { /* widget will just stay as-is */ }
  }
  // The widget's own callback can lag or get missed across a re-render (its visible "success" state is
  // Cloudflare's own UI, not React's), so read the live answer straight from the widget as a fallback
  // instead of trusting only the React state that mirrors it.
  function currentTurnstileToken() {
    if (turnstileToken) return turnstileToken;
    try { return turnstileWidget.current !== null ? (window.turnstile?.getResponse(turnstileWidget.current) || '') : ''; } catch { return ''; }
  }
  // The administrator's key door: only offered on the authorized network, and only when a key is configured on the server.
  const [keyDoor, setKeyDoor] = useState(false);
  useEffect(() => {
    let live = true;
    fetch('/api/admin-device/status', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).then(d => { if (live && d?.keyEntry === true) setKeyDoor(true); }).catch(() => {});
    return () => { live = false; };
  }, []);
  async function adminKey() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('Firma el reto con tu clave de administrador.');
    try {
      await loadAdminEngine();
      const ok = await window.HashcodAdmin.keyEntry();
      if (ok) { setNotice('Clave verificada. Abriendo la administración…'); window.location.assign('/hashcod-admin'); } else setNotice('');
    } catch (e) { setNotice(''); setError(e?.message || 'No se pudo verificar al administrador.'); }
    finally { setBusy(false); }
  }
  const signup = mode === 'signup', recover = mode === 'recover', ai = mode === 'ai';
  const useKey = mode === 'login' && loginMethod === 'key';

  useLayoutEffect(() => {
    const oldFocus = document.activeElement as HTMLElement;
    const targets = [...document.querySelectorAll<HTMLElement>('body > main, body > footer, .code-access-root')];
    const prior = targets.map(n => n.inert);
    targets.forEach(n => { n.inert = true; });
    document.body.classList.add('hau-open'); first.current?.focus();
    return () => { document.body.classList.remove('hau-open'); targets.forEach((n, i) => { n.inert = prior[i]; }); oldFocus?.focus?.(); };
  }, []);
  const keyDown = event => {
    if (event.key !== 'Tab') return;
    const nodes = [...root.current.querySelectorAll('button,input,a[href]')].filter(n => !n.disabled && n.offsetParent !== null);
    if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1)?.focus(); }
    else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0]?.focus(); }
  };
  const pick = next => {
    if (busy) return;
    setMode(next); setError(''); setNotice(''); setLoginMethod('key');
    setInvitation(null); setInvitationName(''); setInvitationError('');
    setPrivateKey(null); setPrivateKeyName(''); setPrivateKeyError('');
  };
  const goLogin = () => { setFresh(null); setMode('login'); setError(''); setNotice(''); };
  const reloadIntoSession = () => {
    try { sessionStorage.setItem('hashcodAuthTransitionReload', '1'); } catch (_) { /* ignore */ }
    window.location.reload();
  };
  // The signature counts (and the session starts) only once the person confirms they kept it; the server answers with the problem, if any.
  async function confirmKept() {
    const { ok, data } = await call({ action: 'confirm-recovery' });
    if (!ok) return data?.error || 'No se pudo conectar con el servicio de cuentas. Intenta de nuevo.';
    if (data.signedIn) { setNotice('Entrando…'); reloadIntoSession(); return ''; }
    goLogin(); return '';
  }

  async function enterGuest() {
    if (busy) return;
    const token = currentTurnstileToken();
    if (turnstileRequired && !token) return setError('Completa la verificación de Cloudflare antes de entrar como invitado.');
    setBusy(true); setError(''); setNotice('Abriendo tu acceso de invitado…');
    const { ok, data } = await call({ action: 'guest', turnstileToken: token });
    if (ok && data.signedIn && data.guest?.active) { reloadIntoSession(); return; }
    setBusy(false); setNotice(''); resetTurnstile();
    setError(data?.error || 'No se pudo iniciar el acceso de invitado. Intenta de nuevo.');
  }

  // One request for both ways of creating an account: rental plan + its current code, or RaaS (pay per use, no code).
  async function requestSignup(extra) {
    const signupToken = currentTurnstileToken();
    if (turnstileRequired && !signupToken) return setError('Completa la verificación de Cloudflare antes de crear tu cuenta.');
    setBusy(true); setError(''); setNotice('Creando tu cuenta y tu xu.dni…');
    const { ok, data } = await call({ action: 'pq-signup', turnstileToken: signupToken, ...extra });
    setBusy(false); setNotice('');
    if (ok && data.signedIn && data.privateFile) { setFresh({ kind: 'pq-created', dni: data.dni, privateFile: data.privateFile }); return; }
    resetTurnstile();
    setError(data?.error || 'No se pudo conectar con el servicio de cuentas. Intenta de nuevo.');
  }

  // RaaS: the account is created without a rental code and starts on free access; Premium+ RaaS is activated from the checkout.
  async function signupWithRaas() {
    if (busy) return;
    await requestSignup({ billing: 'raas' });
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError(''); setNotice('');

    // Logging in with the account's own private-key file: no e-mail, no password, just the upload.
    if (useKey) {
      if (!privateKey) return setError('Sube tu xu.dni.');
      setBusy(true);
      const { ok, data } = await call({ action: 'pq-login', privateKey });
      setBusy(false);
      if (ok && data.signedIn) { setNotice('Entrando…'); reloadIntoSession(); return; }
      setError(data?.error || 'No se pudo conectar con el servicio de cuentas. Intenta de nuevo.');
      return;
    }

    // Creating an account requires the active 5-minute rotating code for the selected hourly rental plan
    // (or the separate «Continuar con RaaS» button, which needs no code).
    if (signup) {
      const trimmedCode = rentalCode.trim();
      if (!trimmedCode) return setError('Ingresa el código de alquiler vigente para este plan.');
      await requestSignup({ rentalPlan, rentalCode: trimmedCode });
      return;
    }

    const mail = email.trim();
    if (!recover && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return setError('Escribe un correo válido.');
    if (recover && code.replace(/\s+/g, '').length < 100) return setError('Pega tu firma de recuperación completa.');

    if (password.length < 8 || password.length > 72) return setError('La contraseña debe tener entre 8 y 72 caracteres.');
    if (recover && password !== again) return setError('Las contraseñas no coinciden.');
    const loginToken = currentTurnstileToken();
    if (!recover && turnstileRequired && !loginToken) return setError('Completa la verificación de Cloudflare antes de continuar.');
    setBusy(true);
    const { ok, data } = recover ? await call({ action: 'recover', code, password }) : await call({ action: mode, email: mail, password, turnstileToken: loginToken });
    if (ok && recover) { setBusy(false); setPassword(''); setAgain(''); setCode(''); setFresh({ code: data.recoveryCode, kind: 'recovered', message: data.message }); return; }
    if (ok && data.recoveryCode) { setBusy(false); setFresh({ code: data.recoveryCode, kind: 'created' }); return; }
    if (ok && data.signedIn) { setNotice('Entrando…'); reloadIntoSession(); return; }
    setBusy(false);
    if (!recover) resetTurnstile();   // Cloudflare tokens are single-use: get a fresh one for the retry.
    setError(data?.error || 'No se pudo conectar con el servicio de cuentas. Intenta de nuevo.');
  }

  const tabs = <div className="hau-tabs" role="group" aria-label="Modo de acceso">
            <button type="button" aria-pressed={!signup && !ai} onClick={() => pick('login')}>Iniciar sesión</button>
            <button type="button" aria-pressed={signup} onClick={() => pick('signup')}>Crear cuenta</button>
            {keyDoor && <button type="button" className="hau-tab-key" onClick={adminKey} disabled={busy} aria-label="Entrar como administrador con clave" title="Administrador · clave"><KeyMark /><span>Admin</span></button>}
            <button type="button" className="hau-tab-ai" aria-pressed={ai} onClick={() => pick('ai')} disabled={busy}><BotMark /><span>IA</span></button>
      </div>;

  return createPortal(<div id="hashcodAuth" className="hau-backdrop">
    <section ref={root} className="hau" role="dialog" aria-modal="true" aria-labelledby="hau-title" onKeyDown={keyDown}>
      <aside className="hau-brand">
        <div className="hau-brand-intro">
          <HashcodLogo className="hau-logo" />
          <div className="hau-pitch">
            <h2>Tu espacio de trabajo, en tu cuenta</h2>
            <p>Crea tu cuenta con un toque y entra con tu xu.dni para usar el editor de texto, la terminal, los diagramas y todas las herramientas de Hashcod Codespace.</p>
          </div>
        </div>
        <AuthFaq />
        <small>Tu cuenta se abre solo con tu xu.dni. Guárdalo bien: nadie más lo tiene.</small>
      </aside>
      <div className="hau-form">
        {fresh?.kind === 'created' && <RecoveryPanel code={fresh.code} title="Guarda tu firma de recuperación" action="Entrar a Hashcod" onDone={confirmKept}
          intro="Es una firma criptográfica ML-DSA-87 única de tu cuenta. Es la única forma de recuperar tu contraseña si la olvidas y se muestra una sola vez: guárdala en un lugar seguro y no la compartas. Tu cuenta la registra cuando confirmas que la guardaste." />}
        {fresh?.kind === 'recovered' && <RecoveryPanel code={fresh.code} title="Contraseña actualizada" action="Ir a iniciar sesión" onDone={confirmKept}
          intro={fresh.message} />}
        {fresh?.kind === 'pq-created' && <XuDniPanel dni={fresh.dni} privateFile={fresh.privateFile} onContinue={() => { setNotice('Entrando…'); reloadIntoSession(); }} />}
        {!fresh && ai && <AiAccessPanel tabs={tabs} />}
        {!fresh && !ai && <form className="hau-inner" onSubmit={submit} noValidate>
          <h1 id="hau-title">{recover ? 'Recupera tu contraseña' : signup ? 'Crea tu cuenta' : 'Inicia sesión'}</h1>
          {!recover && tabs}
          {recover && <p className="hau-note">Pega la firma de recuperación que recibiste al crear tu cuenta y elige una contraseña nueva.</p>}
          {signup && <div className="hau-create">
            <div className="hau-rental-gate">
              <div className="hau-rental-plans" role="group" aria-label="Plan de alquiler por horas">
                {RENTAL_PLANS.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    className="hau-rental-plan"
                    data-rental-plan={p.id}
                    aria-pressed={rentalPlan === p.id}
                    disabled={busy}
                    onClick={() => { setRentalPlan(p.id); setError(''); }}
                  >
                    <span>{p.label}</span>
                    <small>{p.price}</small>
                  </button>
                ))}
              </div>
              <div className="hau-field">
                <label htmlFor="hau-rental-code">Código de acceso ({rentalPlan})</label>
                <input
                  ref={first}
                  id="hau-rental-code"
                  type="text"
                  className="hau-rental-code-input"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  maxLength={32}
                  required
                  value={rentalCode}
                  onChange={e => setRentalCode(e.target.value)}
                  disabled={busy}
                  placeholder="XXXX-XXXX"
                />
                <p className="hau-rent-call">
                  <span>To rent, call</span>
                  <a className="hau-rent-wa" href={rentalWhatsAppUrl(rentalPlan)} target="_blank" rel="noopener noreferrer" aria-label={`Contact DIKTATCART on WhatsApp to rent ${rentalPlan}`} title="WhatsApp DIKTATCART">
                    <WhatsAppMark size={20} />
                  </a>
                </p>
              </div>
            </div>
            <button type="submit" className="hau-create-button" disabled={busy || (turnstileRequired && !turnstileToken)} aria-label="Crear mi cuenta" title="Crear mi cuenta">
              <XuDniCreateIcon className="hau-create-icon" />
            </button>
            <p className="hau-create-title">{busy ? 'Creando tu cuenta…' : 'Toca para crear tu cuenta'}</p>
            <p className="hau-keydrop-hint">Ingresa el código vigente de tu plan ({rentalPlan}) para recibir tu <b>xu.dni</b> (Dilithium-5 / ML-DSA-87) e iniciar sesión.</p>
            <div className="hau-raas-or" aria-hidden="true"><span>o</span></div>
            <button type="button" className="hau-raas-button" data-testid="signup-raas" onClick={signupWithRaas} disabled={busy || (turnstileRequired && !turnstileToken)} aria-label="Continuar con RaaS, pago por uso, sin código de alquiler">
              <span>Continuar con RaaS · pago por uso</span><span aria-hidden="true">→</span>
            </button>
            <p className="hau-raas-note">Sin código: tu cuenta empieza con acceso gratuito y activas Premium+ RaaS cuando quieras. Pagas solo lo que usas.</p>
          </div>}
          {useKey && <KeyFileDrop label="Tu xu.dni" hint="El archivo xu.dni que descargaste cuando creaste tu cuenta." file={privateKeyName} error={privateKeyError} disabled={busy}
            icon={<XuDniIcon className="hau-keydrop-icon" />} emptyText="Arrastra tu xu.dni aquí o haz clic para elegirlo" accept=".dni,.json,application/json"
            onFile={(parsed, name, problem) => { setPrivateKey(parsed); setPrivateKeyName(name); setPrivateKeyError(problem); }} />}
          {recover && <div className="hau-field"><label htmlFor="hau-recovery">Firma de recuperación</label>
            <textarea ref={first} id="hau-recovery" data-webmcp-sensitive className="hau-code" rows={4} spellCheck={false} autoComplete="off" value={code} onChange={e => setCode(e.target.value)} disabled={busy} placeholder="HC-REC1.…" /></div>}
          {!recover && !useKey && !signup && <div className="hau-field"><label htmlFor="hau-email">Correo</label>
            <input ref={first} id="hau-email" type="email" inputMode="email" autoComplete="email" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} disabled={busy} placeholder="tu@correo.com" /></div>}
          {!signup && !useKey && <div className="hau-field"><label htmlFor="hau-password">{recover ? 'Contraseña nueva' : 'Contraseña'}</label>
            <div className="hau-pw"><input id="hau-password" data-webmcp-sensitive type={show ? 'text' : 'password'} autoComplete={recover ? 'new-password' : 'current-password'} maxLength={72} value={password} onChange={e => setPassword(e.target.value)} disabled={busy} placeholder={recover ? 'Mínimo 8 caracteres' : 'Tu contraseña'} />
              <button type="button" onClick={() => setShow(v => !v)} aria-pressed={show} aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}>{show ? 'Ocultar' : 'Ver'}</button></div></div>}
          {recover && <div className="hau-field"><label htmlFor="hau-again">Repite la contraseña</label>
            <input id="hau-again" data-webmcp-sensitive type={show ? 'text' : 'password'} autoComplete="new-password" maxLength={72} value={again} onChange={e => setAgain(e.target.value)} disabled={busy} /></div>}
          <p className="hau-status" role="status" aria-live="polite">{notice}</p>
          {error && <p className="hau-error" role="alert">{error}</p>}
          <div className="hau-actions">
            {!signup && <button className="hau-submit" type="submit" disabled={busy}>{busy ? 'Un momento…' : recover ? 'Cambiar contraseña' : 'Entrar'}</button>}
            <button ref={intakeButton} type="button" className="hau-intake" onClick={() => setIntake(true)} disabled={busy} aria-haspopup="dialog" aria-label="Enviar archivos firmados al administrador" title="Entrega firmada · Dilithium-5" data-intake="open"><IntakeIcon /></button>
            <a className="hau-wa" href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" aria-label="Escribir a DIKTATCART por WhatsApp" title="WhatsApp DIKTATCART"><WhatsAppMark /></a>
            {mode === 'login' && <button type="button" className="hau-guest" onClick={enterGuest} disabled={busy} aria-label="Entrar como invitado · Premium+ por 3 días" title="Entrar como invitado · Premium+ por 3 días">
              <GuestTicketIcon />
            </button>}
          </div>
          {mode === 'login' && <p className="hau-guest-note">El ticket abre tu acceso de invitado con Premium+ por 3 días. Conserva este navegador para volver a entrar.</p>}
          {!recover && (!useKey || mode === 'login') && turnstileRequired && <div className="hau-turnstile">
            <div ref={turnstileHost} className="hau-turnstile-widget" />
            {turnstileStatus === 'loading' && <p className="hau-turnstile-hint">Cargando la verificación de seguridad…</p>}
            {turnstileStatus === 'error' && <p className="hau-turnstile-hint hau-turnstile-hint--error">No se pudo cargar la verificación. Recarga la página.</p>}
            {turnstileStatus === 'expired' && <p className="hau-turnstile-hint hau-turnstile-hint--error">La verificación expiró, vuelve a marcarla.</p>}
          </div>}
          {/* Approved wording (ISO trademark guidance): no ISO logo, no claim of certification. */}
          <p className="hau-isms"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z" /><path d="m9 12 2 2 4-4" /></svg><span>Estamos implementando un Sistema de Gestión de la Seguridad de la Información basado en la norma ISO/IEC 27001:2022.</span></p>
          {mode === 'login' && !useKey && recovery && <button type="button" className="hau-link" onClick={() => pick('recover')}>¿Olvidaste tu contraseña?</button>}
          {recover && <button type="button" className="hau-link" onClick={() => pick('login')}>Volver a iniciar sesión</button>}
        </form>}
      </div>
    </section>
    {intake && <IntakeWindow onContinue={closeIntake} turnstile={turnstile} loadTurnstile={loadTurnstileEngine} />}
  </div>, document.body);
}

