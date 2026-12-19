// QR de cuenta, debajo del panel del puntero (#hashcodKeyMouse): al escanearlo se abre /validar, que pide iniciar sesión con el
// xu.dni y muestra «Usuario válido · no es una cuenta de prueba». El QR (token cifrado AES-256-GCM) y el código de debajo cambian
// cada 2 minutos (account-qr-lib.php). Diseño derivado de TipJarCompact / TipJarQR de jalco-ui (ui.justinlevine.me, MIT): QR con
// pie de texto y dato copiable; el QR se dibuja con uqr (MIT), como en el original. Iconos Icons8 guardados en el repositorio.
import React from 'react';
import { createPortal } from 'react-dom';
import { renderSVG } from 'uqr';
import './account-qr-card.css';

const json = response => response.json().catch(() => ({})).then(data => ({ status: response.status, data }));
const get = url => fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' } }).then(json);
const pad = n => String(n).padStart(2, '0');

function useAccountQr() {
  const [state, setState] = React.useState<any>({ status: 'loading' });
  const [now, setNow] = React.useState(() => Date.now());
  const skew = React.useRef(0), timer = React.useRef(0);
  const load = React.useCallback(async () => {
    window.clearTimeout(timer.current);
    try {
      const session = await get('/api/platform-auth?action=session');
      if (!session.data?.signedIn) return setState({ status: 'signed-out' });
      const issue = await get('/api/account-qr?action=issue');
      if (issue.status === 403 && issue.data?.reason === 'guest') return setState({ status: 'guest' });
      if (!issue.data?.ok || typeof issue.data.url !== 'string' || !/^https:\/\//.test(issue.data.url)) throw new Error(issue.data?.error || 'qr');
      skew.current = issue.data.serverNow * 1000 - Date.now();
      setState({ status: 'ready', ...issue.data });
      // nuevo QR justo al cambiar la ventana de 2 minutos
      timer.current = window.setTimeout(load, Math.max(1000, issue.data.expiresAt * 1000 - (Date.now() + skew.current) + 400));
    } catch {
      setState(current => current.status === 'ready' ? current : { status: 'error' });
      timer.current = window.setTimeout(load, 15000);
    }
  }, []);
  React.useEffect(() => {
    void load();
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const wake = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('hashcod:signed-in', load);
    return () => { window.clearTimeout(timer.current); window.clearInterval(tick); document.removeEventListener('visibilitychange', wake); window.removeEventListener('hashcod:signed-in', load); };
  }, [load]);
  const left = state.status === 'ready' ? Math.max(0, Math.round(state.expiresAt - (now + skew.current) / 1000)) : 0;
  return { state, left };
}

function Qr({ url, size }) {
  const svg = React.useMemo(() => renderSVG(url, { ecc: 'M', border: 1, whiteColor: '#ffffff', blackColor: '#0a0a0a' }), [url]);
  // uqr produce el SVG a partir de la URL propia (https://…/validar#token): no hay texto de terceros dentro.
  return <span className="aqc-qr-svg" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

function Countdown({ left, step }) {
  return <div className="aqc-timer" aria-label={`El QR cambia en ${Math.floor(left / 60)} minutos y ${left % 60} segundos`}>
    <span className="aqc-timer-bar"><span style={{ transform: `scaleX(${Math.min(1, left / (step || 120))})` }} /></span>
    <small><span className="aqc-i aqc-i--timer" aria-hidden="true" />{Math.floor(left / 60)}:{pad(left % 60)}</small>
  </div>;
}

function Enlarged({ state, left, onClose }) {
  const close = React.useRef(null);
  React.useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = event => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); try { previous?.focus?.(); } catch { /* ignore */ } };
  }, [onClose]);
  return createPortal(<div className="aqc-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="aqc-dialog" role="dialog" aria-modal="true" aria-labelledby="aqc-dialog-title">
      <header><span className="aqc-i aqc-i--id" aria-hidden="true" /><h2 id="aqc-dialog-title">QR de tu cuenta</h2>
        <button ref={close} type="button" className="aqc-close" aria-label="Cerrar el QR ampliado" onClick={onClose}>×</button></header>
      <Qr url={state.url} size={248} />
      <p className="aqc-dialog-text">Escanéalo con el móvil: abre la validación de tu cuenta. Para ver el resultado hay que iniciar sesión con tu xu.dni.</p>
      <p className="aqc-code aqc-code--lg" aria-live="polite"><span className="aqc-i aqc-i--lock" aria-hidden="true" />{state.code}</p>
      <Countdown left={left} step={state.step} />
      <p className="aqc-note">El QR viaja cifrado (AES-256-GCM) y caduca: el código cambia con él cada 2 minutos.</p>
    </section>
  </div>, document.body);
}

export default function AccountQrCard() {
  const { state, left } = useAccountQr();
  const [open, setOpen] = React.useState(false);
  const closeDialog = React.useCallback(() => setOpen(false), []);
  if (state.status !== 'ready') return state.status === 'error'
    ? <section className="aqc aqc--muted" aria-label="QR de cuenta"><span className="aqc-i aqc-i--qr" aria-hidden="true" /><small>QR de cuenta no disponible ahora.</small></section>
    : null;
  return <section className="aqc" aria-label="QR de cuenta">
    <button type="button" className="aqc-qr" onClick={() => setOpen(true)} aria-label="Ampliar el QR de cuenta para escanearlo">
      <Qr url={state.url} size="100%" />
    </button>
    <p className="aqc-caption"><span className="aqc-i aqc-i--id" aria-hidden="true" />Valida tu cuenta</p>
    <p className="aqc-code" aria-live="polite" title="Código del QR: cambia cada 2 minutos"><span className="aqc-i aqc-i--lock" aria-hidden="true" />{state.code}</p>
    <Countdown left={left} step={state.step} />
    {open && <Enlarged state={state} left={left} onClose={closeDialog} />}
  </section>;
}
