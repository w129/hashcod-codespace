// Horas pico en la pantalla principal (platform-peak-lib.php, docs/PEAK_HOURS.md): el freno de las herramientas en el navegador.
// - TBU (pausa): un clic en una herramienta no la abre; sale un aviso con la hora a la que vuelven.
// - ERDT (lenta): la herramienta abre, pero tarda SLOW_MS, con un aviso.
// El servidor hace lo mismo en las rutas de las herramientas (403 «peak_pause», espera en ERDT): esto solo evita abrir algo que no
// va a funcionar. Escucha en la fase de captura de window, así corre antes que React y que el cobro RaaS (que entonces no se hace).
const SLOW_MS = 2500;
// Las herramientas de la plataforma: la barra (cada una con data-raas), la Toolbook, Jupyter MFA y las dos del paginador.
const TOOL = '[data-raas], .htb-slot--tool, #d5JupyterTrigger, #d5PdfcraftTrigger, #d5CraftPagerTrigger';

let windows = [], offset = 0, enforced = false, replaying = null, toastTimer = 0;

/** La hora del servidor (la tarjeta guarda la diferencia con este reloj, para que cambiar el reloj del equipo no salte la pausa). */
export const serverNow = () => Date.now() / 1000 + offset;

/** Lo que pasa ahora según el horario recibido: { mode: 'pause' | 'slow' | 'ok', end }. Una pausa manda sobre la lentitud. */
export function peakNow(t = serverNow()) {
  const active = windows.filter(w => w.start <= t && t < w.end);
  const hit = active.find(w => w.effect === 'pause') || active.find(w => w.effect === 'slow');
  return hit ? { mode: hit.effect, key: hit.key, end: hit.end } : { mode: 'ok' };
}

export function setPeakSchedule(report) {
  windows = Array.isArray(report?.windows) ? report.windows : [];
  offset = Number(report?.now) ? Number(report.now) - Date.now() / 1000 : 0;
  enforced = report?.enforced !== false;
}

export const clockOf = (t, timeZone) => new Intl.DateTimeFormat('es-DO', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(t * 1000));

let zone = 'America/Santo_Domingo';
export const setPeakZone = z => { if (z) zone = z; };

function toast(text, tone) {
  let el = document.getElementById('hashcodPeakToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'hashcodPeakToast';
    el.className = 'v-peak-toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.dataset.tone = tone;
  el.dataset.open = 'true';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.dataset.open = 'false'; }, 4200);
}

function onClick(event) {
  if (!enforced) return;
  const tool = event.target instanceof Element ? event.target.closest(TOOL) : null;
  if (!tool || tool.disabled) return;
  if (replaying === tool) { replaying = null; return; }
  const state = peakNow();
  if (state.mode === 'ok') return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (state.mode === 'pause') {
    toast(`Hora pico (TBU): las herramientas están en pausa hasta las ${clockOf(state.end, zone)}.`, 'down');
    window.dispatchEvent(new CustomEvent('hashcod:peak-blocked', { detail: { end: state.end } }));
    return;
  }
  toast(`ERDT: la plataforma va lenta hasta las ${clockOf(state.end, zone)}. Abriendo…`, 'degraded');
  tool.setAttribute('aria-busy', 'true');
  setTimeout(() => {
    tool.removeAttribute('aria-busy');
    if (!tool.isConnected || peakNow().mode === 'pause') return;
    replaying = tool;
    tool.click();
    replaying = null;
  }, SLOW_MS);
}

let installed = false;
export function installPeakGate() {
  if (installed) return;
  installed = true;
  window.addEventListener('click', onClick, true);
}
