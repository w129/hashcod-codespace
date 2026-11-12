import React, { useCallback, useEffect, useRef, useState } from 'react';
import EntryCheckout from './EntryCheckout';
import { PlansIcon } from './ProIcons';
import AuthScreen from './AuthScreen';
import ValidityGate from './ValidityGate';
import AccountButton from './AccountButton';
import { usePolicyAccepted } from './policy-consent';
import './platform-period.css';
import { publishSubscription, useSubscriptionAccess, validateSubscription } from './subscription-state';
import { publishAddons } from './addons-state';

export default function PlatformPeriod() {
  const accepted = usePolicyAccepted();
  const access = useSubscriptionAccess();
  const initial = document.body.dataset;
  const [period, setPeriod] = useState(() => initial.hashcodPeriodExpiresAt && initial.hashcodPeriodExpired !== '1'
    ? { state: 'active', days: Number(initial.hashcodPeriodDays), expiresAt: Number(initial.hashcodPeriodExpiresAt), serverNow: Number(initial.hashcodPeriodNow) }
    : { state: 'loading' });
  const [open, setOpen] = useState(() => !initial.hashcodPeriodExpiresAt || initial.hashcodPeriodExpired === '1');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const refreshing = useRef(null);
  const queue = useRef(Promise.resolve()), mounted = useRef(true), controller = useRef(null), entering = useRef(false);
  const current = useRef(period), entered = useRef(period.state === 'active'), refreshFailed = useRef(false);
  const clock = useRef({ now: period.serverNow || 0, at: performance.now() });

  const request = useCallback(body => {
    const task = queue.current.then(async () => {
      if (!mounted.current) return;
      controller.current = new AbortController();
      const timeout = setTimeout(() => controller.current?.abort(), 35000);
      let response, data;
      try { response = await fetch('/api/platform-period', { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
        signal: controller.current.signal, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); data = await response.json(); } finally { clearTimeout(timeout); }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo conectar con la plataforma. Intenta de nuevo.');
      if (!['choose', 'active', 'expired'].includes(data.state)) throw new Error('No se pudo verificar el acceso.');
      const subscription = validateSubscription({ ...data.subscription, serverNow: data.serverNow });
      if (body?.entry === 'pro' && !(subscription.tier === 'pro' && subscription.expiresAt > subscription.serverNow)) throw new Error('No se pudo activar Hashcod Pro.');
      if (body?.entry === 'free' && data.state !== 'active') throw new Error('No se pudo iniciar la sesión gratuita.');
      // A technical GET that needs renewal is intermediate, not an entitlement revocation.
      if (!body && entered.current && data.state !== 'active') return data;
      if (mounted.current) {
        publishSubscription(subscription);
        publishAddons(data.addons);
        current.current = data; clock.current = { now: data.serverNow, at: performance.now() };
        setPeriod(data); if (body) setError('');
        window.dispatchEvent(new CustomEvent('hashcod:subscription', { detail: subscription }));
        if (data.state === 'active') {
          delete document.body.dataset.hashcodPeriodRequired;
          if (body) window.dispatchEvent(new CustomEvent('hashcod:platform-period-granted'));
        }
      }
      return data;
    });
    queue.current = task.catch(() => {});
    return task;
  }, []);

  useEffect(() => {
    mounted.current = true;
    const refresh = () => {
      if (refreshing.current) return refreshing.current;
      const task = (async () => {
      try {
        const data = await request();
        if (refreshFailed.current) { refreshFailed.current = false; setError(''); }
        // Free entry keeps the same signed browser identity. The technical
        // session refresh never promotes a user to a paid subscription.
        if (entered.current && data?.state !== 'active') await request({ entry: 'free' });
        else if (!entered.current && data?.state === 'active') { entered.current = true; setOpen(false); }
      } catch (_) {
        // Technical refresh (every minute, on tab focus): a user already inside keeps working and sees nothing; the next refresh retries.
        // Only someone still at the entry gate is told, because there the failure blocks them.
        if (mounted.current && !entered.current) { refreshFailed.current = true; setError('No se pudo conectar con la plataforma. Intenta de nuevo.'); }
      }
      })();
      refreshing.current = task;
      task.finally(() => { if (refreshing.current === task) refreshing.current = null; });
      return task;
    };
    refresh();
    // only while the tab is visible (coming back refreshes at once, below): an idle hidden tab must not keep the server awake (Railway Serverless)
    const poll = setInterval(() => { if (!document.hidden) refresh(); }, 60000);
    const visible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('hashcod:subscription-refresh', refresh);
    return () => { mounted.current = false; controller.current?.abort(); clearInterval(poll); document.removeEventListener('visibilitychange', visible); window.removeEventListener('hashcod:subscription-refresh', refresh); };
  }, [request]);

  useEffect(() => {
    const reopen = () => setOpen(true);
    window.addEventListener('hashcod:pro-required', reopen);
    return () => window.removeEventListener('hashcod:pro-required', reopen);
  }, []);

  async function verify(code) {
    if (entering.current) return;
    entering.current = true; setBusy(true);
    try {
      const data = await request({ entry: 'pro', code });
      if (data.subscription?.tier !== 'pro') throw new Error('No se pudo activar Hashcod Pro.');
      entered.current = true; setOpen(false);
    } finally { entering.current = false; if (mounted.current) setBusy(false); }
  }

  async function enter() {
    if (entering.current) return;
    entering.current = true; setBusy(true); setError('');
    try {
      const now = clock.current.now + (performance.now() - clock.current.at) / 1000;
      if (current.current.state !== 'active' || current.current.expiresAt <= now) {
        const data = await request({ entry: 'free' });
        if (data?.state !== 'active') throw new Error('No se pudo iniciar la sesión gratuita. Intenta de nuevo.');
      }
      if (mounted.current) { entered.current = true; setOpen(false); }
    } catch (_) { if (mounted.current) setError('No se pudo iniciar la sesión gratuita. Comprueba tu conexión e intenta de nuevo.'); }
    finally { entering.current = false; if (mounted.current) setBusy(false); }
  }

  // Hashcod accounts: with HASHCOD_REQUIRE_LOGIN the server closes everything for visitors without one, and this is what they see first.
  const [auth, setAuth] = useState({ loaded: false, need: false, required: false, email: '', providers: null, available: true, recovery: false, turnstile: null });
  useEffect(() => {
    let live = true;
    fetch('/api/platform-auth?action=session', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).then(d => {
      // other parts of the page (e.g. the seal button's «novedades» dot) only ask for account data when signed in
      if (live && d?.ok && d.signedIn) { window.__hashcodSignedIn = true; window.dispatchEvent(new CustomEvent('hashcod:signed-in')); }
      if (live && d?.ok) setAuth({ loaded: true, need: !!d.required && !d.signedIn, required: !!d.required, email: d.email || '', guest: d.guest?.active === true, guestUntil: d.guest?.expiresAt || 0, serverNow: d.serverNow || 0, providers: d.providers || null, available: d.available !== false, recovery: d.recovery === true, turnstile: d.turnstile || null });
      else if (live) setAuth(a => ({ ...a, loaded: true }));
    }).catch(() => { if (live) setAuth(a => ({ ...a, loaded: true })); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (auth.loaded && auth.guest && period.state !== 'loading' && !entered.current) enter();
  }, [auth.loaded, auth.guest, period.state]);
  useEffect(() => {
    if (!auth.guest || !auth.guestUntil || !auth.serverNow) return;
    const at = performance.now();
    const remaining = () => (auth.guestUntil - auth.serverNow) * 1000 - (performance.now() - at);
    const expire = () => { if (remaining() <= 0) window.location.reload(); };
    const timer = setTimeout(expire, Math.max(0, Math.min(remaining(), 2147483647)));
    document.addEventListener('visibilitychange', expire);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', expire); };
  }, [auth.guest, auth.guestUntil, auth.serverNow]);
  // Between the welcome overlay and the create-account screen: shown once per tab (sessionStorage,
  // same pattern as the platform intro), so re-renders of this component never replay it.
  const VALIDITY_SEEN_KEY = 'hashcodValidityGateSeen';
  const [validitySeen, setValiditySeen] = useState(() => { try { return sessionStorage.getItem(VALIDITY_SEEN_KEY) === '1'; } catch (_) { return false; } });
  function passValidity() { try { sessionStorage.setItem(VALIDITY_SEEN_KEY, '1'); } catch (_) { /* ignore */ } setValiditySeen(true); }

  async function signOut() {
    try { await fetch('/api/platform-auth', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) }); } catch (_) { /* the cookie simply stays until it expires */ }
    window.location.reload();
  }

  const pro = access.pro;
  const trial = access.trial;      // the free month: shown as available tools, never as a countdown
  return <>
    <div className="hpa-panel" data-state={access.pending ? 'loading' : pro ? 'pro' : trial ? 'trial' : 'free'}>
      {auth.guest && <div className="hco-reopen hco-reopen--primary" role="note"><PlansIcon />Pase de invitado · Pro por 3 días</div>}
      {!auth.guest && <button type="button" className="hco-reopen hco-reopen--primary" onClick={() => { setError(''); setOpen(true); }}><PlansIcon />Ver planes de Hashcod Pro</button>}
      <p className="hpa-status" role="status"><span className="hpa-dot" aria-hidden="true" />{auth.guest ? `Invitado · ${access.pending ? 'Comprobando Hashcod Pro…' : pro ? 'Hashcod Pro activo' : 'Hashcod Pro no disponible'} · hasta ${new Date(auth.guestUntil * 1000).toLocaleString()}` : access.pending ? 'Comprobando tu suscripción…' : pro ? `Hashcod Pro activo · 25 solicitudes al mes · hasta ${new Date(access.expiresAt * 1000).toLocaleDateString()}` : trial ? 'Herramientas disponibles · La primera tokenización, el certificado PSOT y la revisión con IA son de Hashcod Pro.' : 'Modo gratuito · Los beneficios Pro están bloqueados hasta validar tu código.'}</p>
      {auth.required && auth.email && <p className="hpa-account">{auth.guest ? 'Invitado · Acceso de 3 días' : `Cuenta: ${auth.email}`} </p>}
    </div>
    {error && !open && <p className="hpa-error" role="alert">{error}</p>}
    {auth.required && auth.email && !auth.need && <AccountButton email={auth.email} guest={auth.guest} onSignOut={signOut} />}
    {auth.need && accepted && !validitySeen && <ValidityGate onDone={passValidity} />}
    {auth.need && accepted && validitySeen && <AuthScreen providers={auth.providers} available={auth.available} recovery={auth.recovery} turnstile={auth.turnstile} />}
    {open && accepted && auth.loaded && !auth.need && auth.guest && period.state !== 'active' && <div className="hpa-guest-opening" role="status">{error || 'Abriendo tu acceso de invitado…'}{error && <button type="button" onClick={enter} disabled={busy}>Reintentar</button>}</div>}
    {open && accepted && auth.loaded && !auth.need && !auth.guest && <EntryCheckout onEnter={enter} onVerify={verify} reference={period.reference || ''} busy={busy} error={error} />}
  </>;
}



