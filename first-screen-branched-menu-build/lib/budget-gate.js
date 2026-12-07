// Límite de gasto RaaS en la pantalla principal (el teclado «Tu límite», AmountPad.jsx; platform-raas-lib.php raasBudgetAllows):
// un clic en una herramienta cuyo precio pasaría el límite del mes no la abre; sale un aviso con lo que queda. El servidor hace lo
// mismo (POST /api/platform-raas → 402 «raas_budget»). Jupyter MFA verifica el límite al abrir una entrada nueva en el servidor.
// Escucha en la fase de captura de window, como lib/peak-gate.js, así corre antes que React y que el cobro RaaS.

// La herramienta de cada botón: la barra (data-raas), el Gitbook (data-slot) y las dos del paginador.
const TOOL = '[data-raas], .htb-slot--tool[data-slot], #d5PdfcraftTrigger, #d5CraftPagerTrigger';
const BY_ID = { d5PdfcraftTrigger: 'm-pdfcraft', d5CraftPagerTrigger: '3-2' };

let state = { limit: null, spent: 0, prices: {} }, toastTimer = 0, installed = false;
const cents = n => Math.round(Number(n || 0) * 100);
export const usd = n => `US$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Lo que dijo el servidor: {budget: {limit, spent}, prices}. */
export function setBudgetState(data) {
  const b = data?.budget || {};
  state = {
    limit: Number.isFinite(b.limit) && b.limit > 0 ? b.limit : null,
    spent: Number.isFinite(b.spent) ? b.spent : Number(data?.totalUsd) || 0,
    prices: data?.prices && typeof data.prices === 'object' ? data.prices : state.prices,
  };
}

export const keyOf = tool => tool.dataset.raas || tool.dataset.slot || BY_ID[tool.id] || '';

/** null si se puede abrir; si no, {key, label, price, left}. */
export function budgetBlock(key, s = state) {
  if (key === 'm-jupyter') return null; // Solo el servidor sabe si la cuenta ya tiene una entrada activa.
  const p = s.prices[key];
  if (s.limit === null || !p || !(p.price > 0)) return null;
  if (cents(s.spent) + cents(p.price) <= cents(s.limit)) return null;
  return { key, label: p.label, price: p.price, left: Math.max(0, (cents(s.limit) - cents(s.spent)) / 100) };
}

function toast(text) {
  let el = document.getElementById('hashcodBudgetToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'hashcodBudgetToast';
    el.className = 'v-peak-toast';   // el mismo aviso que Horas pico (peak-hours.css)
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.dataset.tone = 'down';
  el.dataset.open = 'true';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.dataset.open = 'false'; }, 5200);
}

function onClick(event) {
  const tool = event.target instanceof Element ? event.target.closest(TOOL) : null;
  if (!tool || tool.disabled) return;
  const hit = budgetBlock(keyOf(tool));
  if (!hit) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  toast(`Llegaste a tu límite de gasto (${usd(state.limit)}): ${hit.label} cuesta ${usd(hit.price)} y te quedan ${usd(hit.left)}. Súbelo en «Tu límite».`);
  window.dispatchEvent(new CustomEvent('hashcod:budget-blocked', { detail: hit }));
}

export function installBudgetGate() {
  if (installed) return;
  installed = true;
  window.addEventListener('click', onClick, true);
}
