// Velocidad de internet de la persona, medida de verdad contra el servidor de la plataforma (/api/speedtest, speedtest-api.php),
// como fast.com: latencia (mediana de varios pings), bajada (bytes aleatorios en tandas que crecen hasta llenar ~4 s, sin contar
// el arranque de la conexión) y subida (bytes aleatorios). El historial queda solo en este navegador.
const API = '/api/speedtest';
const HEADERS = { 'X-Requested-With': 'XMLHttpRequest' };
const HISTORY_KEY = 'hashcodInternetSpeed';
const MAX_HISTORY = 30;
const mbps = (bytes, ms) => (ms > 0 ? (bytes * 8) / (ms / 1000) / 1e6 : 0);
const median = list => { const s = list.slice().sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function readHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(list) ? list.filter(r => r && Number.isFinite(r.down) && Number.isFinite(r.t)) : [];
  } catch { return []; }
}
function saveHistory(list) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(-MAX_HISTORY))); } catch { /* sin almacenamiento: solo esta medición */ }
}

async function ping(signal) {
  const times = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    const r = await fetch(`${API}?ping=1&r=${Math.random()}`, { headers: HEADERS, cache: 'no-store', credentials: 'same-origin', signal });
    await r.arrayBuffer();
    if (!r.ok) throw new Error(r.status === 429 ? 'Demasiadas mediciones seguidas. Espera un minuto.' : 'El servidor no respondió.');
    if (i > 0) times.push(performance.now() - start); // la primera abre la conexión: no cuenta
  }
  return median(times);
}

/** Una tanda de bajada; onSample(mbps) recibe la velocidad instantánea cada ~150 ms. */
async function downloadOnce(bytes, signal, onSample) {
  const start = performance.now();
  const r = await fetch(`${API}?bytes=${bytes}&r=${Math.random()}`, { headers: HEADERS, cache: 'no-store', credentials: 'same-origin', signal });
  if (!r.ok || !r.body) throw new Error(r.status === 429 ? 'Demasiadas mediciones seguidas. Espera un minuto.' : 'No se pudo medir la bajada.');
  const reader = r.body.getReader();
  let got = 0, firstByte = 0, lastT = 0, lastBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const now = performance.now();
    if (!firstByte) { firstByte = now; lastT = now; }
    got += value.byteLength;
    if (now - lastT >= 150) { onSample?.(mbps(got - lastBytes, now - lastT)); lastT = now; lastBytes = got; }
  }
  const end = performance.now();
  // Desde el primer byte: la latencia ya se mide aparte.
  return { bytes: got, ms: end - (firstByte || start) };
}

async function upload(bytes, signal) {
  const body = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i += 65536) crypto.getRandomValues(body.subarray(i, Math.min(bytes, i + 65536)));
  const start = performance.now();
  const r = await fetch(`${API}?r=${Math.random()}`, { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/octet-stream' }, body, cache: 'no-store', credentials: 'same-origin', signal });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data?.ok || data.bytes !== bytes) throw new Error('No se pudo medir la subida.');
  return { bytes, ms: performance.now() - start };
}

/**
 * Mide y guarda el resultado. onProgress({phase, samples}) va informando (fase «ping», «down», «up») para la gráfica en vivo.
 * Devuelve {t, down, up, ping, samples}.
 */
export async function measureSpeed({ signal, onProgress } = {}) {
  const samples = [];
  onProgress?.({ phase: 'ping', samples });
  const latency = await ping(signal);
  onProgress?.({ phase: 'down', samples });
  const onSample = v => { samples.push(Math.round(v * 10) / 10); onProgress?.({ phase: 'down', samples: samples.slice() }); };
  // Tandas que crecen (1, 4, 12 MB…) hasta que una dure al menos 1,5 s o se lleve ~4 s en total: así una conexión lenta no
  // descarga de más y una rápida llega a su velocidad real. La velocidad es la de la tanda más grande.
  let size = 1 << 20, best = null, spent = 0;
  while (spent < 4000) {
    const before = samples.length;
    const res = await downloadOnce(size, signal, onSample);
    spent += res.ms; best = res;
    // Si la red entregó la tanda de golpe (sin muestras intermedias), su velocidad media es el punto de la gráfica.
    if (samples.length === before) onSample(mbps(res.bytes, res.ms));
    if (res.ms >= 1500 || size >= 24 << 20) break;
    size = Math.min(24 << 20, Math.max(size * 3, Math.round((res.bytes / Math.max(res.ms, 1)) * 2200)));
  }
  const down = mbps(best.bytes, best.ms);
  onProgress?.({ phase: 'up', samples: samples.slice() });
  // Subida proporcional a la bajada (entre 1 y 8 MB) para que dure ~1–2 s.
  const upBytes = Math.max(1 << 20, Math.min(8 << 20, Math.round(down * 1e6 / 8 * 0.6)));
  const up = await upload(upBytes, signal);
  const result = { t: Date.now(), down: Math.round(down * 10) / 10, up: Math.round(mbps(up.bytes, up.ms) * 10) / 10, ping: Math.round(latency), samples };
  saveHistory([...readHistory(), { t: result.t, down: result.down, up: result.up, ping: result.ping }]);
  return result;
}

export function formatMbps(v) {
  if (!Number.isFinite(v)) return '—';
  if (v >= 1000) return `${(v / 1000).toLocaleString('es', { maximumFractionDigits: 2 })} Gbps`;
  return `${v.toLocaleString('es', { maximumFractionDigits: v >= 100 ? 0 : 1 })} Mbps`;
}

/** Cómo se siente esa velocidad en la plataforma. */
export function speedLabel(v) {
  if (v >= 100) return 'Muy rápida';
  if (v >= 25) return 'Rápida';
  if (v >= 8) return 'Buena';
  if (v >= 2) return 'Lenta';
  return 'Muy lenta';
}
