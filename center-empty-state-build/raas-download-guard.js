// Regla de la Política RaaS (docs/RAAS_DEBT.md): con un saldo RaaS pendiente no se descarga nada.
// El servidor ya niega cada descarga de archivos de la cuenta (raasDebtNoDownload). Esto frena además lo que las herramientas
// generan en el navegador (exportar un diagrama, un PDF, un CSV…): enlaces con `download` o a blob:/data:, el `a.click()` que usan
// para guardar y el selector «Guardar como» del navegador. Cubre esta página y sus marcos del mismo origen.
// Es una barrera de la interfaz: lo que se genera en el propio navegador de la persona no se puede impedir del todo desde el servidor.

let active = false;
let notify = () => {};
const patched = new WeakSet();

const isDownloadLink = a => !!a && typeof a.getAttribute === 'function' && a.tagName === 'A'
  && (a.hasAttribute('download') || /^\s*(?:blob|data):/i.test(a.getAttribute('href') || ''));

function block(event) {
  event.preventDefault();
  event.stopImmediatePropagation();
  notify();
}

function patchWindow(win) {
  if (!win || patched.has(win)) return;
  let doc;
  try { doc = win.document; void doc.body; } catch { return; }   // otro origen: no se puede (ni hace falta: no es de la plataforma)
  patched.add(win);
  const proto = win.HTMLAnchorElement && win.HTMLAnchorElement.prototype;
  if (proto) {
    const click = proto.click;
    proto.click = function guardedClick() { if (active && isDownloadLink(this)) { notify(); return; } return click.call(this); };
  }
  doc.addEventListener('click', e => { if (active && isDownloadLink(e.target?.closest?.('a'))) block(e); }, true);
  doc.addEventListener('auxclick', e => { if (active && isDownloadLink(e.target?.closest?.('a'))) block(e); }, true);
  if (typeof win.showSaveFilePicker === 'function') {
    const pick = win.showSaveFilePicker.bind(win);
    win.showSaveFilePicker = (...args) => {
      if (!active) return pick(...args);
      notify();
      return Promise.reject(new win.DOMException('Descargas bloqueadas por saldo RaaS pendiente.', 'AbortError'));
    };
  }
  // los marcos del mismo origen (Jupyter, drawDB, herramientas…) también quedan cubiertos al cargar
  const watchFrame = frame => { frame.addEventListener('load', () => { try { patchWindow(frame.contentWindow); } catch { /* otro origen */ } }); try { patchWindow(frame.contentWindow); } catch { /* aún no carga */ } };
  doc.querySelectorAll('iframe').forEach(watchFrame);
  new win.MutationObserver(list => {
    for (const m of list) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.tagName === 'IFRAME') watchFrame(n);
      else n.querySelectorAll?.('iframe').forEach(watchFrame);
    }
  }).observe(doc.documentElement, { childList: true, subtree: true });
}

/** Activa o quita el bloqueo de descargas. onBlocked se llama cada vez que se frena una. */
export function setDownloadGuard(on, onBlocked) {
  active = !!on;
  if (onBlocked) notify = onBlocked;
  if (active) patchWindow(window);
}
