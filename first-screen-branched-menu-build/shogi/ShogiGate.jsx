// Ventana del Shogi al entrar a la plataforma (docs/SHOGI.md): fondo blanco con el juego, la plataforma borrosa detrás y
// «Continuar» abajo para entrar. Ctrl + H la vuelve a abrir (y la cierra) cuando quieras, con la partida donde la dejaste.
// Aparece una vez por pestaña, cuando la plataforma ya está visible (después de la bienvenida, la página de visitantes y la
// aceptación de las políticas). Los navegadores automatizados no la abren solos (como la bienvenida), salvo con ?shogi=1.
import React from 'react';
import ShogiGame from './ShogiGame';
import './shogi.css';

const SEEN_KEY = 'hashcodShogiSeen';

function platformReady() {
  const body = document.body;
  if (!body) return false;
  return body.dataset.hashcodPolicyConsent === '1' && !body.classList.contains('hpa-locked') && !body.classList.contains('hpc-locked')
    && !document.getElementById('hashcodPlatformIntro') && !document.getElementById('hashcodLandingMount')?.childElementCount;
}
function shouldAutoOpen() {
  const forced = /(?:^|[?&])shogi=1(?:&|$)/.test(window.location.search);
  if (navigator.webdriver && !forced) return false;
  try { return forced || sessionStorage.getItem(SEEN_KEY) !== '1'; } catch { return true; }
}
const markSeen = () => { try { sessionStorage.setItem(SEEN_KEY, '1'); } catch { /* sin almacenamiento: volverá a salir */ } };

export default function ShogiGate() {
  const [open, setOpen] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const [closing, setClosing] = React.useState(false);
  const windowRef = React.useRef(null), returnFocus = React.useRef(null), held = React.useRef([]);

  const show = React.useCallback(() => {
    if (!platformReady()) return;
    returnFocus.current = document.activeElement;
    setMounted(true); setClosing(false); setOpen(true);
  }, []);
  const hide = React.useCallback(() => {
    markSeen();
    setOpen(false); setClosing(true);
    setTimeout(() => setClosing(false), 260);
  }, []);

  // Abrir solo una vez la plataforma está lista.
  React.useEffect(() => {
    if (!shouldAutoOpen()) return undefined;
    let done = false;
    const check = () => { if (!done && platformReady()) { done = true; cleanup(); show(); } };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-hashcod-policy-consent'], childList: true });
    const landing = document.getElementById('hashcodLandingMount');
    if (landing) observer.observe(landing, { childList: true });
    const events = ['hashcod:platform-intro-done', 'hashcod:policy-consent'];
    events.forEach(e => window.addEventListener(e, check));
    const timer = setInterval(check, 1000);
    function cleanup() { observer.disconnect(); clearInterval(timer); events.forEach(e => window.removeEventListener(e, check)); }
    const first = setTimeout(check, 250);
    return () => { done = true; cleanup(); clearTimeout(first); };
  }, [show]);

  // Ctrl + H abre o cierra el juego desde cualquier parte de la plataforma.
  React.useEffect(() => {
    const onKey = e => {
      if (!e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (e.key !== 'h' && e.key !== 'H' && e.code !== 'KeyH')) return;
      if (!open && !platformReady()) return;
      e.preventDefault(); e.stopPropagation();
      if (open) hide(); else show();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, show, hide]);

  // Mientras está abierta: la plataforma de detrás no recibe ni foco ni lectores de pantalla, y no se desplaza.
  React.useEffect(() => {
    if (!open) return undefined;
    const html = document.documentElement, body = document.body;
    const saved = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden';
    held.current = [];
    for (const node of body.children) {
      if (node instanceof HTMLElement && !node.inert && !/^(SCRIPT|STYLE|LINK|NOSCRIPT)$/.test(node.tagName)) { node.inert = true; held.current.push(node); }
    }
    requestAnimationFrame(() => windowRef.current?.focus({ preventScroll: true }));
    const onKey = e => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); hide(); } };
    window.addEventListener('keydown', onKey);
    window.dispatchEvent(new CustomEvent('hashcod:shogi', { detail: { open: true } }));
    return () => {
      window.removeEventListener('keydown', onKey);
      held.current.forEach(node => { node.inert = false; });
      held.current = [];
      html.style.overflow = saved[0]; body.style.overflow = saved[1];
      try { returnFocus.current?.focus?.({ preventScroll: true }); } catch { /* el elemento ya no está */ }
      window.dispatchEvent(new CustomEvent('hashcod:shogi', { detail: { open: false } }));
    };
  }, [open, hide]);

  React.useEffect(() => {
    window.HashcodShogi = Object.freeze({ open: show, close: hide });
    return () => { delete window.HashcodShogi; };
  }, [show, hide]);

  if (!mounted) return null;
  return <div className={`hsg-overlay${open ? ' is-open' : ''}${closing ? ' is-closing' : ''}`} hidden={!open && !closing} id="hashcodShogi">
    <div className="hsg-scrim" aria-hidden="true" />
    <div ref={windowRef} className="hsg-window" role="dialog" aria-modal="true" aria-labelledby="hashcodShogiTitle" tabIndex={-1}>
      <ShogiGame open={open} onContinue={hide} />
    </div>
  </div>;
}
