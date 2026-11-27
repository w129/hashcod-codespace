// Cobro por uso (RaaS): cada vez que una herramienta se abre de verdad se anota en el servidor con su precio
// (platform-raas-lib.php, raasCatalog) y en la bitácora diaria. Un doble clic seguido no cobra dos veces.
const recent = new Map();
const GAP_MS = 1500;

export function recordToolUse(key) {
  if (typeof key !== 'string' || !key) return;
  const now = Date.now();
  if (now - (recent.get(key) || 0) < GAP_MS) return;
  recent.set(key, now);
  fetch('/api/platform-raas', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({ button: key }),
  }).then(response => { if (response.ok) window.dispatchEvent(new CustomEvent('hashcod:raas-recorded', { detail: { button: key } })); })
    .catch(() => { /* sin conexión: ese uso no se cobra */ });
}
