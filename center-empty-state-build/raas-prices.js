import { useEffect, useState } from 'react';

// Los precios RaaS vigentes, tal como los dice el servidor (GET /api/platform-raas → prices: {clave: {label, price}}). El administrador
// los cambia en Negocio › Precios RaaS (platform-raas-lib.php, raasSetPrice), así que ningún texto de la plataforma los escribe a mano.
// Una sola petición por página; si falla, la siguiente llamada lo vuelve a intentar.
let pending = null;
export function loadRaasPrices() {
  pending ??= fetch('/api/platform-raas', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' } })
    .then(r => r.json()).then(d => (d?.ok ? pricesFrom(d) : null)).catch(() => null)
    .then(p => { if (!p) pending = null; return p; });
  return pending;
}

/** Precios y, cuando corresponde, duración de la entrada que devuelve el servidor. */
export function pricesFrom(data) {
  const p = data?.prices;
  return p && typeof p === 'object' && !Array.isArray(p) && Object.values(p).every(x => Number.isFinite(x?.price)) ? p : null;
}

export function useRaasPrices() {
  const [prices, setPrices] = useState(null);
  useEffect(() => { let live = true; loadRaasPrices().then(p => { if (live) setPrices(p); }); return () => { live = false; }; }, []);
  return prices;
}

/** US$67 / US$0.80: sin decimales cuando el precio es entero. */
export const priceText = n => `US$${Number(n).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

export function raasEntryPriceNote(entry) {
  const hours = entry?.durationSeconds / 3600;
  return Number.isInteger(hours) && hours > 0 ? `por ${hours} ${hours === 1 ? 'hora' : 'horas'}` : 'por entrada';
}

// Lo que se cobra aparte, por entrada o por certificado: no cuenta en el rango «por uso».
export const RAAS_OWN_PRICE_KEYS = Object.freeze(['m-jupyter', 'psot-cert']);

/** El más barato y el más caro de lo que se cobra por uso, o null sin precios. */
export function perUseRange(prices) {
  const list = prices ? Object.entries(prices).filter(([k]) => !RAAS_OWN_PRICE_KEYS.includes(k)).map(([key, p]) => ({ key, ...p })) : [];
  if (!list.length) return null;
  const low = list.reduce((a, b) => (b.price < a.price ? b : a)), high = list.reduce((a, b) => (b.price > a.price ? b : a));
  return { low, high };
}
