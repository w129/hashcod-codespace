import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CircleAlert, Lock, ArrowUpRight, LogOut, DownloadCloud, X } from 'lucide-react';
import { setDownloadGuard } from './raas-download-guard';
import './raas-debt.css';

// Saldo RaaS de la cuenta (GET /api/raas-debt, raas-debt-lib.php; Política RaaS en /privacy#politica-raas).
// - Con deuda: un aviso arriba (se puede plegar a una píldora) y no se descarga nada hasta pagar.
// - Vencida: la cuenta está bloqueada; una pantalla que no se puede cerrar explica el saldo, que el trabajo está retenido (no se
//   pierde ni se borra) y cómo pagar. El servidor ya niega todo lo demás; esta pantalla solo lo dice claro.
// Aviso y diálogo siguen los patrones de banner y alert dialog de Watermelon UI (MIT) y Beautiful UI, con los tokens claros de la
// plataforma, movimiento reducido respetado y textos en español.

const POLL_MS = 10 * 60 * 1000;
const FOLD_KEY = 'hashcodRaasDebtFolded';
const money = n => `US$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const rdDate = (s, opts = {}) => new Date(s * 1000).toLocaleDateString('es', { day: 'numeric', month: 'long', timeZone: 'America/Santo_Domingo', ...opts });
const monthName = ym => { if (!ym) return ''; const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('es', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };

async function readDebt() {
  const response = await fetch('/api/raas-debt', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
  const data = await response.json().catch(() => null);
  return response.ok && data?.ok ? data : null;
}

// Cuando cualquier petición de la plataforma recibe el «no» del servidor por deuda, se vuelve a leer el saldo al momento.
let fetchWatched = false;
function watchFetch() {
  if (fetchWatched || typeof window.fetch !== 'function') return;
  fetchWatched = true;
  const original = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const response = await original(...args);
    if (response.status === 403 && /json/i.test(response.headers.get('content-type') || '')) {
      response.clone().json().then(d => {
        if (d && (d.code === 'account_blocked' || d.code === 'debt_download_blocked')) window.dispatchEvent(new CustomEvent('hashcod:raas-debt', { detail: d.debt || null }));
      }).catch(() => {});
    }
    return response;
  };
}

export default function RaasDebtGate() {
  const [debt, setDebt] = useState(null);
  const [folded, setFolded] = useState(() => { try { return sessionStorage.getItem(FOLD_KEY) === '1'; } catch { return false; } });
  const [toast, setToast] = useState(0);
  const toastTimer = useRef(null);

  const load = useCallback(async () => { try { const d = await readDebt(); if (d) setDebt(d); } catch { /* sin red: se reintenta luego */ } }, []);

  useEffect(() => {
    watchFetch();
    load();
    const timer = window.setInterval(load, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    const onDenied = e => { if (e.detail && e.detail.state) setDebt(e.detail); else load(); setToast(t => t + 1); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('hashcod:raas-debt', onDenied);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('hashcod:raas-debt', onDenied); };
  }, [load]);

  const state = debt?.account ? debt.state : 'clear';
  useEffect(() => {
    setDownloadGuard(state !== 'clear', () => setToast(t => t + 1));
  }, [state]);

  useEffect(() => {
    if (!toast) return undefined;
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(0), 4200);
    return () => window.clearTimeout(toastTimer.current);
  }, [toast]);

  // bloqueada: el resto de la página queda inerte (sin foco ni clics) mientras la pantalla está abierta
  const dialog = useRef(null);
  useEffect(() => {
    if (state !== 'blocked') return undefined;
    const others = new Set<Element>();
    const lock = n => { if (n.nodeType === 1 && n.tagName !== 'SCRIPT' && !n.contains(dialog.current) && !n.hasAttribute('inert')) { n.setAttribute('inert', ''); others.add(n); } };
    [...document.body.children].forEach(lock);
    // lo que otra parte de la plataforma abra después (un aviso, otra ventana) también queda detrás del bloqueo
    const watcher = new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(lock)));
    watcher.observe(document.body, { childList: true });
    dialog.current?.querySelector('[data-autofocus]')?.focus();
    return () => { watcher.disconnect(); others.forEach(n => n.removeAttribute('inert')); };
  }, [state]);

  if (state === 'clear') return null;
  const fold = value => { setFolded(value); try { sessionStorage.setItem(FOLD_KEY, value ? '1' : '0'); } catch { /* sin almacenamiento */ } };
  const logout = async () => {
    try { await fetch('/api/platform-auth', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) }); } catch { /* sigue */ }
    window.location.assign('/');
  };

  const toastNode = toast ? <div className="hrd-toast" role="status" data-testid="debt-download-toast"><DownloadCloud aria-hidden size={16} strokeWidth={1.75} />No puedes descargar nada mientras tengas un saldo RaaS pendiente de {money(debt.balanceUsd)}.</div> : null;

  if (state === 'blocked') {
    return createPortal(<div className="hrd-backdrop">
      <section ref={dialog} className="hrd-dialog" role="alertdialog" aria-modal="true" aria-labelledby="hrd-title" aria-describedby="hrd-desc" data-testid="debt-blocked">
        <span className="hrd-lock" aria-hidden="true"><Lock size={22} strokeWidth={1.75} /></span>
        <h2 id="hrd-title">Tu cuenta está bloqueada</h2>
        <p id="hrd-desc" className="hrd-lead">Tienes un saldo RaaS sin pagar de <strong data-testid="debt-amount">{money(debt.balanceUsd)}</strong>, que venció el {rdDate(debt.blockedAt - 1)} a las 11:59 p. m. (hora de RD).</p>
        <ul className="hrd-facts">
          <li>Tus archivos y todo tu trabajo están <strong>retenidos</strong>: no se borran ni los usa nadie, pero no puedes verlos ni descargarlos.</li>
          <li>Al pagar, tu cuenta se desbloquea y todo vuelve como estaba.</li>
          <li>Si no pagas antes del <strong>{rdDate(debt.retentionEndsAt, { year: 'numeric' })}</strong>, Hashcod podrá eliminar la cuenta y su contenido.</li>
        </ul>
        <p className="hrd-ref">Referencia para pagar: <code>{debt.ref}</code></p>
        <div className="hrd-actions">
          <a className="hrd-btn hrd-btn--primary" href={debt.payUrl} target="_blank" rel="noopener noreferrer" data-autofocus>Pagar {money(debt.balanceUsd)} por WhatsApp<ArrowUpRight aria-hidden size={16} strokeWidth={1.75} /></a>
          <a className="hrd-btn" href={debt.policyUrl} target="_blank" rel="noopener noreferrer">Leer la Política RaaS</a>
          <button type="button" className="hrd-btn hrd-btn--quiet" onClick={logout}><LogOut aria-hidden size={16} strokeWidth={1.75} />Cerrar sesión</button>
        </div>
        <p className="hrd-small">El pago lo confirma DIKTATCART. Tu cuenta se desbloquea en cuanto queda registrado; esta pantalla se actualiza sola.</p>
      </section>
    </div>, document.body);
  }

  // con deuda, todavía sin vencer
  return createPortal(<>
    {folded
      ? <button type="button" className="hrd-pill" onClick={() => fold(false)} data-testid="debt-pill" aria-label={`Saldo RaaS pendiente: ${money(debt.balanceUsd)}. Ver aviso`}>
          <CircleAlert aria-hidden size={15} strokeWidth={2} />{money(debt.balanceUsd)} pendiente
        </button>
      : <aside className="hrd-banner" role="status" aria-labelledby="hrd-banner-title" data-testid="debt-banner">
          <CircleAlert className="hrd-banner-icon" aria-hidden size={18} strokeWidth={2} />
          <div className="hrd-banner-text">
            <p id="hrd-banner-title"><strong>Tienes un saldo RaaS pendiente de {money(debt.balanceUsd)}</strong> (uso de {monthName(debt.debtMonth)}).</p>
            <p>Mientras no pagues <strong>no puedes descargar nada</strong>. Paga antes del {rdDate(debt.dueAt)} a las 11:59 p. m. (hora de RD); si no, tu cuenta se bloquea y tu trabajo queda retenido.</p>
          </div>
          <div className="hrd-banner-actions">
            <a className="hrd-btn hrd-btn--primary" href={debt.payUrl} target="_blank" rel="noopener noreferrer">Pagar por WhatsApp<ArrowUpRight aria-hidden size={15} strokeWidth={1.75} /></a>
            <a className="hrd-link" href={debt.policyUrl} target="_blank" rel="noopener noreferrer">Política RaaS</a>
          </div>
          <button type="button" className="hrd-x" onClick={() => fold(true)} aria-label="Plegar el aviso"><X aria-hidden size={16} strokeWidth={1.75} /></button>
        </aside>}
    {toastNode}
  </>, document.body);
}
