// La matemática del dial de «Tu hora en Hashcod» (HabitPlanner.jsx), sin React para poder probarla sola.
// Derivado de Kokonut UI «Timezone Planner» (@dorianbaffier, MIT, kokonutui.com): geometría del dial, husos con cambio de hora y la
// búsqueda de la mejor hora. Adaptado: cada anillo puede ser una persona (jornada/noche), la plataforma (Horas pico: pausa TBU y
// lentitud ERDT, platform-peak-lib.php) o tus horas de más uso (HUM, la bitácora real), y la mejor hora pesa los tres.

export const DAY = 1440;
export const STEP = 15;
export const MIN_DURATION = 30;
export const MAX_DURATION = 480;
export const NIGHT_FROM = 22;
export const NIGHT_TO = 7;
export const PEAK_SLOT = 30;
export const WEEKDAYS = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá'];
export const WEEKDAYS_LONG = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const OFFSET = /GMT([+-])(\d{1,2})(?::?(\d{2}))?/;

// Geometría del dial, en unidades del viewBox (las de Kokonut).
export const SIZE = 340;
export const C = SIZE / 2;
export const R_OUT = 134;
export const R_IN = 60;
export const RING_GAP = 4;
export const WEDGE_IN = R_IN - 7;
export const WEDGE_OUT = R_OUT + 6;
export const LABEL_R = 160;
const TAU = Math.PI * 2;

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const snap = v => Math.round(v / STEP) * STEP;
export const mod = (v, m) => ((v % m) + m) % m;
export const pad = n => String(n).padStart(2, '0');
/** El camino corto del dial de `from` a `to`, en minutos. */
export const turn = (from, to) => mod(to - from + DAY / 2, DAY) - DAY / 2;
const round = n => Math.round(n * 100) / 100;

export function clock(minutes) {
  const m = mod(Math.round(minutes), DAY);
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}
export const cityOf = tz => String(tz || 'UTC').split('/').pop().replace(/_/g, ' ');

export function offsetOf(timeZone, at) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(at).find(p => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = OFFSET.exec(name);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

export function shiftLabel(shift) {
  if (shift === 0) return 'misma hora';
  const abs = Math.abs(shift);
  return `${shift > 0 ? '+' : '−'}${Math.floor(abs / 60)} h${abs % 60 ? ` ${pad(abs % 60)}` : ''}`;
}

/** Campos de reloj de un instante en una zona. */
export function fieldsIn(timeZone, at) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric',
    minute: 'numeric', weekday: 'short', hourCycle: 'h23' }).formatToParts(at);
  const get = type => parts.find(p => p.type === type)?.value ?? '0';
  return { year: Number(get('year')), month: Number(get('month')), day: Number(get('day')),
    minutes: Number(get('hour')) * 60 + Number(get('minute')), weekday: EN_WEEKDAYS.indexOf(get('weekday')) };
}

/** El día que se planea, en tu reloj: el desfase de cada anillo (con su cambio de hora) y «ahora». */
export function buildDay(rings, date, today) {
  const ref = rings[0]?.timeZone ?? 'UTC';
  const f = fieldsIn(ref, date);
  const noon = new Date(Date.UTC(f.year, f.month - 1, f.day, 12));
  const refOffset = offsetOf(ref, noon);
  const shifts = rings.map(r => offsetOf(r.timeZone, noon) - refOffset);
  const t = fieldsIn(ref, today);
  const sameDay = t.year === f.year && t.month === f.month && t.day === f.day;
  return {
    shifts, shiftLabels: shifts.map(shiftLabel), weekday: f.weekday,
    label: new Intl.DateTimeFormat('es', { timeZone: ref, weekday: 'long', day: 'numeric', month: 'long' }).format(noon),
    now: sameDay ? t.minutes : null,
    midnight: Date.UTC(f.year, f.month - 1, f.day) - refOffset * 60000,
  };
}

const inWindows = (windows, local) => {
  const m = mod(local, DAY);
  return windows.some(w => m >= w.minute && m < w.minute + PEAK_SLOT);
};

/** Qué es ese minuto (en la hora local del anillo) para el anillo. */
export function kindAt(ring, local) {
  if (ring.type === 'platform') {
    if (inWindows(ring.pause, local)) return 'pause';
    if (inWindows(ring.slow, local)) return 'slow';
    return 'open';
  }
  if (ring.type === 'hum') {
    const level = ring.levels[Math.floor(mod(local, DAY) / 60)];
    return level === 'down' ? 'hot' : level === 'degraded' ? 'warm' : 'quiet';
  }
  const hour = mod(local, DAY) / 60;
  if (hour >= (ring.workStart ?? 9) && hour < (ring.workEnd ?? 18)) return 'work';
  if (hour >= NIGHT_FROM || hour < NIGHT_TO) return 'night';
  return 'off';
}

/** El anillo cortado donde cambia de tipo, en minutos de tu reloj. */
export function segmentsFor(ring, shift) {
  const out = [];
  for (let m = 0; m < DAY; m += STEP) {
    const kind = kindAt(ring, m + shift);
    const last = out.at(-1);
    if (last && last.kind === kind) last.to = m + STEP;
    else out.push({ from: m, to: m + STEP, kind });
  }
  return out;
}

const kindsIn = (ring, shift, start, duration) => {
  const seen = new Set();
  for (let m = start; m < start + duration; m += STEP) seen.add(kindAt(ring, m + shift));
  return seen;
};

/** Cómo le queda la sesión a cada anillo. */
export function statusFor(ring, shift, start, duration) {
  if (ring.type === 'platform') {
    const k = kindsIn(ring, shift, start, duration);
    return k.has('pause') ? 'pause' : k.has('slow') ? 'slow' : 'open';
  }
  if (ring.type === 'hum') {
    const k = kindsIn(ring, shift, start, duration);
    return k.has('hot') ? 'hot' : k.has('warm') ? 'warm' : 'quiet';
  }
  const ws = (ring.workStart ?? 9) * 60, we = (ring.workEnd ?? 18) * 60;
  const local = start + shift;
  const day = Math.floor(local / DAY) * DAY;
  if (local >= day + ws && local + duration <= day + we) return 'working';
  if (kindAt(ring, local) === 'night') return 'asleep';
  return mod(local, DAY) < ws ? 'early' : 'late';
}
export const GOOD = new Set(['working', 'open', 'hot', 'warm']);

/** Puntos de una hora: dentro de la jornada de todos, nunca en una pausa TBU, mejor sin ERDT y mejor si es cuando ya sueles venir. */
export function scoreAt(rings, shifts, start, duration) {
  let score = 0;
  rings.forEach((ring, i) => {
    const shift = shifts[i] ?? 0;
    for (let m = start; m < start + duration; m += STEP) {
      const k = kindAt(ring, m + shift);
      if (ring.type === 'platform') score += k === 'pause' ? -1000 * STEP : k === 'slow' ? -40 * STEP : 0;
      else if (ring.type === 'hum') score += k === 'hot' ? 20 * STEP : k === 'warm' ? 8 * STEP : 0;
      else if (k !== 'work') score -= STEP * (i === 0 ? 2 : 1);
    }
    if (ring.type === 'person' && statusFor(ring, shift, start, duration) === 'working') score += i === 0 ? 20000 : 10000;
  });
  return score;
}
export function bestStart(rings, shifts, duration) {
  let best = 0, top = -Infinity;
  for (let s = 0; s < DAY; s += STEP) {
    const score = scoreAt(rings, shifts, s, duration);
    if (score > top) { top = score; best = s; }
  }
  return best;
}

/** Un punto del dial: los minutos corren en el sentido del reloj desde medianoche arriba. */
export function polar(r, minutes) {
  const a = (minutes / DAY) * TAU;
  return [round(C + r * Math.sin(a)), round(C - r * Math.cos(a))];
}
/** Un sector de corona entre dos radios y dos horas. */
export function slice(r0, r1, from, to) {
  const span = to - from;
  if (span >= DAY) {
    return `M ${C} ${C - r1} A ${r1} ${r1} 0 1 1 ${C} ${C + r1} A ${r1} ${r1} 0 1 1 ${C} ${C - r1} M ${C} ${C - r0} A ${r0} ${r0} 0 1 0 ${C} ${C + r0} A ${r0} ${r0} 0 1 0 ${C} ${C - r0} Z`;
  }
  const large = span > DAY / 2 ? 1 : 0;
  const [ax, ay] = polar(r1, from), [bx, by] = polar(r1, to), [cx, cy] = polar(r0, to), [dx, dy] = polar(r0, from);
  return `M ${ax} ${ay} A ${r1} ${r1} 0 ${large} 1 ${bx} ${by} L ${cx} ${cy} A ${r0} ${r0} 0 ${large} 0 ${dx} ${dy} Z`;
}
export function ringBounds(index, count) {
  const width = (R_OUT - R_IN - RING_GAP * (count - 1)) / count;
  const outer = R_OUT - index * (width + RING_GAP);
  return { outer, inner: outer - width };
}

/** Los anillos: tú, la plataforma (si Horas pico respondió), tus horas de uso (si hay historia) y las personas del plan. */
export function buildRings({ timeZone, workStart = 9, workEnd = 18, people = [], peak = null }) {
  const rings = [{ id: 'you', type: 'person', name: 'Tú', city: cityOf(timeZone), timeZone, workStart, workEnd }];
  if (peak?.timeZone && Array.isArray(peak.services)) {
    const at = key => (peak.services.find(s => s.key === key)?.times ?? []).map(t => {
      const [h, m] = String(t).split(':').map(Number);
      return { minute: h * 60 + m };
    });
    rings.push({ id: 'platform', type: 'platform', name: 'Plataforma', city: cityOf(peak.timeZone), timeZone: peak.timeZone, pause: at('tbu'), slow: at('erdt') });
    const hum = peak.services.find(s => s.key === 'hum');
    if (hum?.total > 0 && Array.isArray(hum.slots)) {
      rings.push({ id: 'hum', type: 'hum', name: 'Tus horas de uso', city: 'últimos 30 días', timeZone: peak.timeZone,
        levels: Array.from({ length: 24 }, (_, h) => hum.slots[h * 2]) });
    }
  }
  people.forEach((p, i) => rings.push({ id: `p${i}`, type: 'person', name: p.name, city: cityOf(p.timeZone), timeZone: p.timeZone, workStart: 9, workEnd: 18, removable: i }));
  return rings;
}

// ---- Calendario (.ics, RFC 5545): el recordatorio que vive fuera de la plataforma ----
const ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const icsText = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Pliega cada línea a 75 octetos (RFC 5545 §3.1). */
export function icsFold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let cur = '', size = 0, limit = 75;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > limit) { out.push(cur); cur = ''; size = 0; limit = 74; }
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const icsUtc = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/**
 * Un evento semanal con la hora, los días y la zona del plan, y un aviso 10 minutos antes. `firstDate` es «AAAA-MM-DD» (la próxima
 * sesión). Para una zona sin cambio de hora va su VTIMEZONE fija; con cambio de hora, el TZID de IANA (Google, Apple y Outlook lo leen).
 */
export function buildIcs({ plan, firstDate, url, uid, now = new Date() }) {
  const [y, mo, d] = firstDate.split('-');
  const local = `${y}${mo}${d}T${pad(Math.floor(plan.start / 60))}${pad(plan.start % 60)}00`;
  const jan = offsetOf(plan.timeZone, new Date(Date.UTC(Number(y), 0, 15)));
  const jul = offsetOf(plan.timeZone, new Date(Date.UTC(Number(y), 6, 15)));
  const off = m => `${m < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(m) / 60))}${pad(Math.abs(m) % 60)}`;
  const tz = jan === jul ? ['BEGIN:VTIMEZONE', `TZID:${plan.timeZone}`, 'BEGIN:STANDARD', 'DTSTART:19700101T000000',
    `TZOFFSETFROM:${off(jan)}`, `TZOFFSETTO:${off(jan)}`, 'END:STANDARD', 'END:VTIMEZONE'] : [];
  const what = plan.intent ? `Voy a ${plan.intent}.` : 'Mi sesión en Hashcod.';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hashcod Codespace//Tu hora//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...tz,
    'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${icsUtc(now)}`, `DTSTART;TZID=${plan.timeZone}:${local}`, `DURATION:PT${plan.duration}M`,
    `RRULE:FREQ=WEEKLY;BYDAY=${plan.days.map(i => ICS_DAYS[i]).join(',')}`, `SUMMARY:${icsText('Tu hora en Hashcod')}`,
    `DESCRIPTION:${icsText(`${what} Abre Hashcod a esta hora y la sesión se apunta sola.`)}`, `URL:${url}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT10M', `DESCRIPTION:${icsText('Tu hora en Hashcod empieza en 10 minutos')}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'];
  return lines.map(icsFold).join('\r\n') + '\r\n';
}

/** «lunes, miércoles y viernes». */
export function daysText(days) {
  const names = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(i => WEEKDAYS_LONG[i]);
  if (names.length === 7) return 'todos los días';
  if (names.length === 5 && !days.includes(0) && !days.includes(6)) return 'de lunes a viernes';
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names.at(-1)}` : names[0] ?? '';
}
