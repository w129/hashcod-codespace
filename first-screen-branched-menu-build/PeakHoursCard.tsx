// «Horas pico»: en el sitio del MCSI skill-creation de la pantalla principal (que ahora vive en Jupyter MFA y en /skills-editor).
// Las 48 medias horas de hoy, en hora de la plataforma (RD), en cuatro filas: ERDT (12:00, la plataforma va lenta), TBU (00:00, 16:00,
// 18:00, 20:00, las herramientas en pausa), HUM (las horas en que más usas la plataforma) y Database (las horas en que más guardas).
// Rojo: el evento (o tus horas de más uso / más guardado); amarillo: la hora anterior (o horas con menos). Datos reales del servidor
// (/api/platform-peak, platform-peak-lib.php, docs/PEAK_HOURS.md), que también frena las herramientas; lib/peak-gate.js lo hace aquí.
//
// Adaptado de «Uptime Card» de Kokonut UI (@dorianbaffier, kokonutui.com, github.com/kokonut-labs/kokonutui, licencia MIT): la lupa que
// ensancha las barras bajo el puntero (MAGNIFY, SPREAD, EASE, swell, barAt), el deslizador con teclado y la media hora fijada con su
// detalle. Aquí, sin Tailwind ni lucide: los tokens de la pantalla principal (peak-hours.css), textos en español y medias horas en vez
// de días.
import React from 'react';
import { installPeakGate, setPeakSchedule, setPeakZone, serverNow, peakNow, clockOf } from './lib/peak-gate';
import './peak-hours.css';

const MAGNIFY = 5, SPREAD = 2.4, EASE = 18;
const SLOTS = 48, SLOT = 1800;
const REFRESH_MS = 60000;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** Anchos objetivo: una lupa alrededor del foco, planos sin foco (Kokonut UI). */
function swell(count, focus, out) {
  for (let i = 0; i < count; i++) out[i] = focus === null ? 1 : 1 + MAGNIFY * Math.exp(-(((i - focus) / SPREAD) ** 2));
  return out;
}
/** La barra bajo x (0 a 1) con estos anchos (Kokonut UI). */
function barAt(weights, x) {
  let total = 0;
  for (const w of weights) total += w;
  let at = x * total;
  for (let i = 0; i < weights.length; i++) { at -= weights[i]; if (at <= 0) return i; }
  return weights.length - 1;
}

const STATUS_TEXT = {
  erdt: { down: 'Lenta', degraded: 'Aviso', up: 'Normal' },
  tbu: { down: 'Pausa', degraded: 'Aviso', up: 'Libre' },
  hum: { down: 'Uso alto', degraded: 'Uso bajo', none: 'Sin uso' },
  database: { down: 'Guarda mucho', degraded: 'Guarda poco', none: 'Sin guardar' },
};
const EFFECT = { erdt: 'lenta 30 min', tbu: 'pausa 30 min', hum: 'tu uso', database: 'tus guardados' };

const IconOk = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" /></svg>;
const IconWarn = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4M12 17h.01" /></svg>;
const IconStop = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M8 12h8" /></svg>;
const IconClose = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>;

const minutesUntil = t => Math.max(1, Math.ceil((t - serverNow()) / 60));

/** La cabecera: lo que pasa ahora, con la hora a la que termina o empieza. */
function headline(data, clock) {
  const now = peakNow();
  if (now.mode === 'pause') return { tone: 'down', Icon: IconStop, text: `Herramientas en pausa · vuelven ${clock(now.end)}` };
  if (now.mode === 'slow') return { tone: 'degraded', Icon: IconWarn, text: `Plataforma lenta · hasta ${clock(now.end)}` };
  const next = (data.windows || []).find(w => w.start > serverNow() && w.start - serverNow() <= 3600);
  if (next) return { tone: 'degraded', Icon: IconWarn, text: `${next.effect === 'pause' ? 'Pausa' : 'Lenta'} a las ${clock(next.start)} · ${minutesUntil(next.start)} min` };
  return { tone: 'up', Icon: IconOk, text: 'Todo disponible' };
}

/** Qué significa una media hora en una fila, para el resumen y el detalle. */
function explain(service, slot, label, data) {
  const status = service.slots[slot];
  if (service.key === 'erdt' || service.key === 'tbu') {
    if (status === 'down') return service.key === 'erdt' ? 'La plataforma va lenta: las herramientas tardan en abrir.' : 'Las herramientas no se pueden usar.';
    if (status === 'degraded') {
      let k = slot; while (service.slots[k % SLOTS] !== 'down' && k < slot + SLOTS) k++;
      return `Falta menos de una hora: ${service.key === 'erdt' ? 'se pone lenta' : 'pausa'} a las ${label(k % SLOTS)}.`;
    }
    return service.key === 'erdt' ? 'Velocidad normal.' : 'Herramientas disponibles.';
  }
  const n = service.counts?.[Math.floor(slot / 2)] || 0;
  const what = service.key === 'hum' ? (n === 1 ? 'acción' : 'acciones') : (n === 1 ? 'archivo guardado' : 'archivos guardados');
  return n ? `${n} ${what} a esta hora en ${data.days} días.` : `Nada a esta hora en ${data.days} días.`;
}

export default function PeakHoursCard() {
  const [data, setData] = React.useState(null), [failed, setFailed] = React.useState(false), [, setTick] = React.useState(0);
  const [active, setActive] = React.useState(null), [pinned, setPinned] = React.useState(null);
  const barsRef = React.useRef(null);
  const lastPinned = React.useRef(null);   // el detalle sigue mostrando la última media hora mientras se cierra (Kokonut UI)
  if (pinned !== null) lastPinned.current = pinned;
  const sim = React.useRef({ weights: new Float64Array(SLOTS).fill(1), target: new Float64Array(SLOTS).fill(1), raf: 0, last: 0, reduceMotion: false });

  const load = React.useCallback(async () => {
    try {
      const response = await fetch('/api/platform-peak', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
      const json = await response.json();
      if (!response.ok || !json?.ok || !Array.isArray(json.services)) throw new Error('peak');
      setPeakSchedule(json); setPeakZone(json.timeZone);
      setData(json); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  React.useEffect(() => {
    installPeakGate();
    void load();
    const refresh = setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
    const second = setInterval(() => setTick(t => t + 1), 15000);   // la cabecera cuenta los minutos sin pedir nada al servidor
    const events = ['hashcod:raas-recorded', 'hashcod:file-vault-saved', 'hashcod:signed-in', 'hashcod:visit-recorded'];
    events.forEach(name => window.addEventListener(name, load));
    const wake = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', wake);
    const s = sim.current;
    s.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return () => {
      clearInterval(refresh); clearInterval(second); cancelAnimationFrame(s.raf);
      events.forEach(name => window.removeEventListener(name, load)); document.removeEventListener('visibilitychange', wake);
    };
  }, [load]);

  // Los anchos se escriben directo en las barras, un flex-grow por barra (Kokonut UI).
  const paint = React.useCallback(() => {
    const rows = barsRef.current?.querySelectorAll('[data-row]') || [];
    const { weights } = sim.current;
    for (const row of rows) for (let i = 0; i < row.children.length; i++) row.children[i].style.flexGrow = weights[i].toFixed(3);
  }, []);
  const tick = React.useCallback(now => {
    const s = sim.current;
    s.raf = 0;
    const dt = s.last ? Math.min((now - s.last) / 1000, 1 / 30) : 1 / 60;
    s.last = now;
    const k = 1 - Math.exp(-EASE * dt);
    let moving = false;
    for (let i = 0; i < s.weights.length; i++) {
      const gap = s.target[i] - s.weights[i];
      if (Math.abs(gap) > 0.002) { s.weights[i] += gap * k; moving = true; } else s.weights[i] = s.target[i];
    }
    paint();
    if (moving) s.raf = requestAnimationFrame(tick); else s.last = 0;
  }, [paint]);
  const focusOn = React.useCallback(focus => {
    const s = sim.current;
    swell(SLOTS, focus, s.target);
    if (s.reduceMotion) { s.weights.set(s.target); paint(); } else if (!s.raf) s.raf = requestAnimationFrame(tick);
  }, [paint, tick]);

  if (failed && !data) return <section className="v-calendar-example v-peak" aria-label="Horas pico"><span className="v-calendar-example__eyebrow">Horas pico</span><p className="v-peak__muted">Las horas pico no están disponibles ahora.</p></section>;
  if (!data) return <section className="v-calendar-example v-peak" aria-label="Horas pico" aria-busy="true"><span className="v-calendar-example__eyebrow">Horas pico</span><div className="v-peak__card v-peak__card--loading"><span /><span /><span /><span /></div></section>;

  const clock = t => clockOf(t, data.timeZone);
  const label = slot => clock(data.dayStart + slot * SLOT);
  const nowSlot = clamp(Math.floor((serverNow() - data.dayStart) / SLOT), 0, SLOTS - 1);
  const head = headline(data, clock);
  const slotAt = clientX => {
    const rect = barsRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    const x = clamp((clientX - rect.left) / rect.width, 0, 1);
    const probe = new Float64Array(SLOTS);
    let slot = Math.round(x * (SLOTS - 1));
    for (let pass = 0; pass < 3; pass++) slot = barAt(swell(SLOTS, slot, probe), x);   // centra la lupa en la barra que queda bajo el puntero
    return slot;
  };
  const show = slot => { setActive(slot); focusOn(slot); };
  const leave = () => { setActive(null); focusOn(pinned); };
  const onPointerMove = e => {
    if (e.pointerType !== 'mouse' && !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const slot = slotAt(e.clientX);
    if (slot !== active) show(slot);
  };
  const onPointerDown = e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType !== 'mouse') e.currentTarget.setPointerCapture(e.pointerId);
    show(slotAt(e.clientX));
  };
  const onKeyDown = e => {
    const from = active ?? pinned ?? nowSlot;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPinned(p => (p === from ? null : from)); return; }
    if (e.key === 'Escape') { setPinned(null); setActive(null); focusOn(null); return; }
    const move = { ArrowLeft: -1, ArrowRight: 1, Home: -SLOTS, End: SLOTS }[e.key];
    if (move === undefined) return;
    e.preventDefault();
    show(clamp(from + move, 0, SLOTS - 1));
  };

  const shown = active ?? pinned;
  const logSlot = pinned ?? lastPinned.current;
  const red = shown === null ? [] : data.services.filter(s => s.slots[shown] === 'down');
  const summary = shown === null
    ? `Ahora ${clock(serverNow())} · toca una barra para ver más`
    : `${label(shown)}–${label((shown + 1) % SLOTS)} · ${red.length ? red.map(s => `${s.name} ${STATUS_TEXT[s.key].down.toLowerCase()}`).join(', ') : data.services.some(s => s.slots[shown] === 'degraded') ? 'aviso' : 'todo disponible'}`;
  const right = s => {
    if (s.key === 'erdt' || s.key === 'tbu') return s.active ? 'ahora' : s.next ? s.next.clock : '—';
    return s.top ? `pico ${s.top}` : 'sin datos';
  };

  return <section id="d5FirstScreenPeak" className="v-calendar-example v-peak" aria-label="Horas pico">
    <div className="v-calendar-example__intro">
      <span className="v-calendar-example__eyebrow">Horas pico</span>
      <p>Las herramientas se frenan a estas horas. Rojo: la hora; amarillo: la hora antes.</p>
    </div>
    <div className="v-peak__card">
      <div className="v-peak__head">
        <p className="v-peak__title">Hoy · hora RD</p>
        <p className="v-peak__state" data-tone={head.tone} data-mode={peakNow().mode}><head.Icon />{head.text}</p>
      </div>
      <p className="v-peak__summary" aria-live="polite">{summary}</p>

      <div ref={barsRef} className="v-peak__bars" role="slider" tabIndex={0}
        aria-label="Las 48 medias horas de hoy. Flechas para moverte, Enter para ver el detalle."
        aria-valuemin={1} aria-valuemax={SLOTS} aria-valuenow={(shown ?? nowSlot) + 1} aria-valuetext={summary}
        onBlur={() => { if (active !== null) leave(); }}
        onClick={() => { if (active !== null) setPinned(p => (p === active ? null : active)); }}
        onKeyDown={onKeyDown}
        onLostPointerCapture={e => { if (e.target === e.currentTarget) leave(); }}
        onPointerDown={onPointerDown}
        onPointerLeave={e => { if (e.pointerType === 'mouse') leave(); }}
        onPointerMove={onPointerMove}>
        {data.services.map(service => <div className="v-peak__row" key={service.key} data-service={service.key}>
          <div className="v-peak__label">
            <span><abbr title={service.full}>{service.name}</abbr><small>{EFFECT[service.key]}</small></span>
            <span className="v-peak__value">{right(service)}</span>
          </div>
          <div className="v-peak__track" data-row="">
            {service.slots.map((status, slot) => <div key={slot} className="v-peak__bar" data-status={status}
              data-now={slot === nowSlot ? '' : undefined} data-lit={shown === slot ? '' : undefined} data-dim={shown !== null && shown !== slot ? '' : undefined} />)}
          </div>
        </div>)}
        <div className="v-peak__axis"><span>00:00</span><span>12:00</span><span>24:00</span></div>
      </div>

      <div className="v-peak__log" data-open={pinned !== null ? 'true' : 'false'} inert={pinned === null}>
        <div>
          {logSlot !== null && <div className="v-peak__log-card">
            <div className="v-peak__log-head">
              <p>{label(logSlot)}–{label((logSlot + 1) % SLOTS)}{logSlot === nowSlot ? ' · ahora' : ''}</p>
              <button type="button" aria-label="Cerrar media hora" onClick={() => { setPinned(null); focusOn(null); }}><IconClose /></button>
            </div>
            <ul>
              {data.services.map(service => {
                const status = service.slots[logSlot];
                return <li key={service.key}>
                  <span className="v-peak__chip" data-status={status}>{STATUS_TEXT[service.key][status]}</span>
                  <span><b><abbr title={service.full}>{service.name}</abbr></b> {explain(service, logSlot, label, data)}</span>
                </li>;
              })}
            </ul>
          </div>}
        </div>
      </div>
    </div>
  </section>;
}
