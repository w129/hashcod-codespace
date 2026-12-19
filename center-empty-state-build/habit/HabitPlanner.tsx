import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion, useTransform, AnimatePresence } from 'motion/react';
import {
  DAY, STEP, MIN_DURATION, MAX_DURATION, SIZE, C, R_IN, R_OUT, RING_GAP, WEDGE_IN, WEDGE_OUT, LABEL_R, WEEKDAYS, WEEKDAYS_LONG, GOOD,
  bestStart, buildDay, buildIcs, buildRings, clamp, clock, daysText, mod, pad, polar, ringBounds, segmentsFor, slice, snap, statusFor, turn,
} from './planner-math.mjs';
import './habit-planner.css';

/*
 * «Tu hora en Hashcod», en lugar del Mercado de la pantalla principal (docs/HABIT_PLANNER.md).
 * Derivado de Kokonut UI «Timezone Planner» (@dorianbaffier, MIT, kokonutui.com): el dial de 24 h con un anillo por reloj, la cuña que
 * se arrastra (bordes para alargar, inercia al soltar), los dígitos que ruedan, el teclado y «Mejor hora». Adaptado sin Tailwind a los
 * tokens de la plataforma (habit-planner.css, como el Mercado al que sustituye), en español y con anillos reales: tú, la plataforma
 * (Horas pico) y tus horas de más uso (tu bitácora).
 *
 * Para que vuelvas (Fogg: motivación × capacidad × aviso; Eyal, «Hooked»: aviso, acción, recompensa, inversión), todo con datos reales:
 * - Aviso: una intención concreta («si es lunes a las 16:00, abro Hashcod y …», Gollwitzer y Sheeran 2006), un .ics con alarma para tu
 *   calendario y, con la página abierta, la tarjeta te dice cuándo es tu hora.
 * - Capacidad: «Mejor hora» busca la hora sin pausas TBU, dentro de tu jornada y cuando ya sueles venir.
 * - Recompensa: la asistencia la apunta el servidor con su reloj; rachas, fuerza (fórmula de Loop Habit Tracker) y hitos ganados.
 * - Inversión: tu plan, tus personas y tu historia se guardan en tu cuenta.
 * Sin trucos: nada de contadores inventados, escasez falsa ni culpa. Un día perdido se dice tal cual: no borra tu fuerza.
 */

const API = '/api/platform-habit';
const GLIDE = { type: 'spring' as const, duration: 0.5, bounce: 0.15 };
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const EDGE_REACH = 13;
const COAST = 0.14;
const DIGITS = '0123456789'.split('');
const USER_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
const ZONES = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return [USER_TZ, 'UTC']; } })();

const STATUS = {
  working: 'Trabajando', early: 'Temprano', late: 'Tarde', asleep: 'Durmiendo',
  open: 'Libre', slow: 'Lenta · ERDT', pause: 'Pausa · TBU',
  hot: 'Tu hora fuerte', warm: 'Sueles venir', quiet: 'Fuera de tu costumbre',
};

async function call(method: string, body?: any) {
  const r = await fetch(API, { method, credentials: 'same-origin', cache: 'no-store',
    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data?.ok) throw new Error(data?.error || 'Tu hora no respondió. Intenta de nuevo.');
  // una respuesta «ok» sin reloj del servidor (proxy, caché, otra versión) es un error con reintento, nunca una caída de la página
  if (!Number.isFinite(data.now) || !('plan' in data)) throw new Error('Tu hora no respondió. Intenta de nuevo.');
  return data;
}

/** Cada dígito rueda en su propia rueda; los separadores se quedan quietos (Kokonut «Rolling»). */
function Rolling({ value }) {
  const chars = value.split('');
  return <span aria-hidden="true" className="htp-roll">
    {chars.map((ch, i) => {
      const key = chars.length - i;
      if (!/\d/.test(ch)) return <span className="htp-roll-sep" key={`s${key}`}>{ch}</span>;
      return <span className="htp-roll-digit" key={`d${key}`}>
        <span className="htp-roll-ghost">0</span>
        <span className="htp-roll-wheel" style={{ transform: `translateY(-${Number(ch) * 10}%)` }}>
          {DIGITS.map(d => <span key={d}>{d}</span>)}
        </span>
      </span>;
    })}
  </span>;
}

function Ring({ segments, index, count, shift, lit }) {
  const { outer, inner } = ringBounds(index, count);
  const midnight = mod(-shift, DAY);
  const [x0, y0] = polar(inner, midnight);
  const [x1, y1] = polar(outer, midnight);
  return <>
    {segments.map(s => <path className={`htp-seg htp-seg--${s.kind}${lit ? ' is-lit' : ''}`} d={slice(inner, outer, s.from, s.to)} key={s.from} />)}
    {!lit && shift !== 0 && <line className="htp-midnight" strokeWidth={1.25} x1={x0} x2={x1} y1={y0} y2={y1} />}
  </>;
}

function HourMarks() {
  return <g>{HOURS.map(h => {
    if (h % 3 === 0) {
      const [x, y] = polar(LABEL_R - 6, h * 60);
      return <text className="htp-hour" dominantBaseline="central" key={h} textAnchor="middle" x={x} y={y}>{pad(h)}</text>;
    }
    const [x0, y0] = polar(R_OUT + 11, h * 60);
    const [x1, y1] = polar(R_OUT + 15, h * 60);
    return <line className="htp-tick" key={h} strokeWidth={1} x1={x0} x2={x1} y1={y0} y2={y1} />;
  })}</g>;
}

function Hand({ minutes, now }: { minutes: number; now?: boolean }) {
  const [x0, y0] = polar(now ? WEDGE_IN - 2 : WEDGE_IN, minutes);
  const [x1, y1] = polar(now ? R_OUT + 14 : WEDGE_OUT, minutes);
  return <g className={now ? 'htp-now' : 'htp-hover'}>
    <line strokeLinecap="round" strokeWidth={now ? 1.5 : 1} x1={x0} x2={x1} y1={y0} y2={y1} />
    {now && <circle cx={x1} cy={y1} r={2.5} />}
  </g>;
}

function RingGlyph({ index, count }) {
  return <svg aria-hidden="true" className="htp-glyph" viewBox="0 0 16 16">
    {Array.from({ length: count }, (_, i) => {
      const r = 7 - (i * 4.5) / Math.max(1, count - 1);
      return <circle className={i === index ? 'is-on' : ''} cx={8} cy={8} fill="none" key={i} r={r} strokeWidth={i === index ? 1.5 : 1} />;
    })}
  </svg>;
}

/** El anillo de progreso de la fuerza del hábito. */
function StrengthDial({ value }) {
  const r = 15, len = 2 * Math.PI * r;
  return <svg className="htp-strength" viewBox="0 0 36 36" aria-hidden="true">
    <circle cx="18" cy="18" r={r} className="htp-strength-track" />
    <circle cx="18" cy="18" r={r} className="htp-strength-fill" strokeDasharray={len} strokeDashoffset={len * (1 - clamp(value, 0, 100) / 100)} />
  </svg>;
}

const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const planOf = d => ({ start: d.start, duration: d.duration, days: [...d.days].sort((a, b) => a - b), timeZone: d.timeZone,
  workStart: d.workStart, workEnd: d.workEnd, intent: d.intent.trim(), people: d.people });

function HabitPlannerCard() {
  const reduce = useReducedMotion();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const clipId = `htp${uid}`;
  const titleId = `htpt${uid}`;

  const [server, setServer] = useState(null);       // la respuesta de /api/platform-habit
  const [peak, setPeak] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState('');          // '' | 'save' | 'clear'
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);
  const [adding, setAdding] = useState(false);
  const [newPerson, setNewPerson] = useState({ name: '', timeZone: USER_TZ });
  const skew = useRef(0);                            // reloj del servidor − reloj del navegador, en ms

  const [day, setDay] = useState(null);
  const [slot, setSlot] = useState({ start: 16 * 60, duration: 60 });
  const [hover, setHover] = useState(null);
  const [focus, setFocus] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [keyed, setKeyed] = useState(false);
  const start = useMotionValue(16 * 60);
  const duration = useMotionValue(60);
  const svgRef = useRef(null);
  const grabRef = useRef(null);
  const lastRef = useRef(0);
  const glideRef = useRef(null);
  const movedRef = useRef(false);   // un toque sin arrastre no debe cortar el deslizamiento hacia donde se tocó

  const accept = useCallback(data => {
    skew.current = data.now * 1000 - Date.now();
    setServer(data);
    if (data.counted && data.milestone) setToast(data.milestone);
  }, []);

  // carga: el plan (obligatorio) y Horas pico (si no responde, el dial sigue sin el anillo de la plataforma)
  useEffect(() => {
    let live = true;
    call('GET').then(d => live && accept(d)).catch(e => live && setLoadError(e.message));
    fetch('/api/platform-peak', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(r => r.json()).then(d => live && d?.ok && setPeak(d)).catch(() => {});
    return () => { live = false; };
  }, [accept]);

  // el borrador nace del plan guardado (o de uno nuevo de lunes a viernes)
  useEffect(() => {
    if (!server || draft) return;
    const p = server.plan;
    const next = p ? { ...p, intent: p.intent || '', people: p.people || [] }
      : { start: 16 * 60, duration: 60, days: [1, 2, 3, 4, 5], timeZone: USER_TZ, workStart: 9, workEnd: 18, intent: '', people: [], fresh: true };
    setDraft(next);
    start.set(next.start); duration.set(next.duration);
    setSlot({ start: next.start, duration: next.duration });
  }, [server, draft, start, duration]);

  const rings = useMemo(() => draft ? buildRings({ timeZone: draft.timeZone, workStart: draft.workStart, workEnd: draft.workEnd, people: draft.people, peak }) : [],
    [draft, peak]);
  const zonesKey = rings.map(r => `${r.id}:${r.timeZone}`).join('|');
  const ringsRef = useRef(rings);
  ringsRef.current = rings;
  useEffect(() => { if (rings.length) { const now = new Date(Date.now() + skew.current); setDay(buildDay(ringsRef.current, now, now)); } }, [zonesKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // «ahora» se mueve: la aguja naranja, cada minuto
  useEffect(() => {
    const t = setInterval(() => { if (ringsRef.current.length) { const now = new Date(Date.now() + skew.current); setDay(buildDay(ringsRef.current, now, now)); } }, 60000);
    return () => clearInterval(t);
  }, []);

  const segments = useMemo(() => day ? rings.map((r, i) => segmentsFor(r, day.shifts[i] ?? 0)) : [], [day, rings]);
  const best = useMemo(() => day && rings.length ? bestStart(rings, day.shifts, slot.duration) : null, [day, rings, slot.duration]);

  // un plan nuevo arranca en la mejor hora, no en una cualquiera
  useEffect(() => {
    if (!draft?.fresh || best === null) return;
    start.set(best); setSlot(s => ({ ...s, start: best }));
    setDraft(d => ({ ...d, start: best, fresh: false }));
  }, [best, draft?.fresh, start]);

  const wedge = useTransform([start, duration], ([s, d]: number[]) => slice(WEDGE_IN, WEDGE_OUT, s, s + d));
  const startX = useTransform(start, s => polar(WEDGE_OUT, s)[0]);
  const startY = useTransform(start, s => polar(WEDGE_OUT, s)[1]);
  const endX = useTransform([start, duration], ([s, d]: number[]) => polar(WEDGE_OUT, s + d)[0]);
  const endY = useTransform([start, duration], ([s, d]: number[]) => polar(WEDGE_OUT, s + d)[1]);

  const sync = useCallback(() => {
    const s = mod(snap(start.get()), DAY), d = duration.get();
    setSlot(prev => prev.start === s && prev.duration === d ? prev : { start: s, duration: d });
  }, [start, duration]);
  useEffect(() => () => glideRef.current?.stop(), []);
  useMotionValueEvent(start, 'change', sync);
  useMotionValueEvent(duration, 'change', sync);

  const commit = useCallback((s, d) => setDraft(prev => prev && ({ ...prev, start: mod(snap(s), DAY), duration: d })), []);

  const glideTo = useCallback((target, velocity = 0) => {
    glideRef.current?.stop();
    const from = start.get();
    const to = from + turn(from, snap(target));
    glideRef.current = animate(start, to, reduce ? { duration: 0 } : { ...GLIDE, velocity });
    commit(to, duration.get());
  }, [start, duration, reduce, commit]);

  const pointAt = (x, y) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { minutes: 0, r: 0 };
    const scale = SIZE / rect.width;
    const dx = (x - rect.left) * scale - C, dy = (y - rect.top) * scale - C;
    return { minutes: mod((Math.atan2(dx, -dy) / (Math.PI * 2)) * DAY, DAY), r: Math.hypot(dx, dy) };
  };
  const grabFor = (minutes, r) => {
    const s = start.get(), d = duration.get();
    const reach = (EDGE_REACH / Math.max(r, R_IN)) * (DAY / (Math.PI * 2));
    const inside = Math.min(reach / 2, d / 4);
    const fromStart = turn(s, minutes), fromEnd = turn(s + d, minutes);
    if (fromStart >= -reach && fromStart <= inside) return { mode: 'start', end: s + d };
    if (fromEnd >= -inside && fromEnd <= reach) return { mode: 'end' };
    const into = mod(minutes - s, DAY);
    return into < d ? { mode: 'move', offset: into } : null;
  };
  const ringAt = r => {
    for (let i = 0; i < rings.length; i++) {
      const { outer, inner } = ringBounds(i, rings.length);
      if (r <= outer + RING_GAP / 2 && r >= inner - RING_GAP / 2) return i;
    }
    return null;
  };
  const onPointerDown = e => {
    if (!day || grabRef.current || e.button !== 0) return;
    const { minutes, r } = pointAt(e.clientX, e.clientY);
    if (r < WEDGE_IN - 4 || r > LABEL_R + 8) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    lastRef.current = minutes;
    movedRef.current = false;
    const grab = grabFor(minutes, r);
    if (grab) { glideRef.current?.stop(); grabRef.current = grab; }
    else { const d = duration.get(); glideTo(minutes - d / 2); grabRef.current = { mode: 'move', offset: d / 2 }; }
    setDragging(true); setHover(null);
  };
  const dragTo = (minutes, grab) => {
    const pointer = lastRef.current + turn(lastRef.current, minutes);
    lastRef.current = pointer;
    if (grab.mode === 'move') { start.set(pointer - grab.offset); return; }
    if (grab.mode === 'end') {
      const span = mod(pointer - start.get(), DAY);
      duration.set(clamp(snap(span > (MAX_DURATION + DAY) / 2 ? MIN_DURATION : span), MIN_DURATION, MAX_DURATION));
      return;
    }
    const span = mod(grab.end - pointer, DAY);
    const d = clamp(snap(span > (MAX_DURATION + DAY) / 2 ? MIN_DURATION : span), MIN_DURATION, MAX_DURATION);
    start.set(grab.end - d); duration.set(d);
  };
  const onPointerMove = e => {
    const { minutes, r } = pointAt(e.clientX, e.clientY);
    if (grabRef.current) { glideRef.current?.stop(); movedRef.current = true; dragTo(minutes, grabRef.current); return; }
    if (e.pointerType !== 'mouse') return;
    const onDial = r >= WEDGE_IN - 4 && r <= WEDGE_OUT + 4;
    setHover(onDial ? minutes : null); setFocus(onDial ? ringAt(r) : null);
  };
  const onPointerUp = () => {
    const grab = grabRef.current;
    if (!grab) return;
    grabRef.current = null; setDragging(false);
    if (grab.mode !== 'move') { commit(start.get(), duration.get()); return; }
    if (!movedRef.current) return;
    const v = start.getVelocity();
    glideTo(start.get() + clamp(v * COAST, -120, 120), v);
  };
  const resize = by => {
    const d = clamp(duration.get() + by, MIN_DURATION, MAX_DURATION);
    duration.set(d); commit(start.get(), d);
  };
  const onKeyDown = e => {
    const s = snap(start.get()), step = e.shiftKey ? 60 : STEP;
    const moves = { ArrowLeft: s - step, ArrowDown: s - step, ArrowRight: s + step, ArrowUp: s + step, PageDown: s - 60, PageUp: s + 60 };
    if (e.key === '-' || e.key === '+' || e.key === '=') { e.preventDefault(); resize(e.key === '-' ? -STEP : STEP); return; }
    if (!(e.key in moves)) return;
    e.preventDefault(); glideRef.current?.stop(); start.set(moves[e.key]); commit(moves[e.key], duration.get());
  };

  // ---- el plan ----
  const saved = server?.plan ?? null;
  const stats = server?.stats ?? null;
  const dirty = draft && !draft.fresh ? !saved || !sameList(planOf(draft), planOf({ ...saved, intent: saved.intent || '' })) : false;
  const save = async () => {
    if (!draft || !draft.days.length) { setError('Elige al menos un día.'); return; }
    setSaving('save'); setError('');
    try { const d = await call('POST', { plan: planOf(draft) }); accept(d); if (d.stats?.next?.live) checkin(); }
    catch (e) { setError(e.message); } finally { setSaving(''); }
  };
  const clearPlan = async () => {
    setSaving('clear'); setError('');
    try { accept(await call('POST', { plan: null })); setDraft(null); }
    catch (e) { setError(e.message); } finally { setSaving(''); }
  };
  const checkin = useCallback(() => { call('POST', { checkin: true }).then(accept).catch(() => {}); }, [accept]);

  // la asistencia: cuando la sesión está abierta (según el reloj del servidor) y la página está a la vista, se apunta sola
  useEffect(() => {
    const next = stats?.next;
    if (!saved || !next || next.done) return;
    const grace = (server?.grace ?? 10) * 60;
    const nowSrv = () => (Date.now() + skew.current) / 1000;
    const tryNow = () => { const t = nowSrv(); if (document.visibilityState === 'visible' && t >= next.start - grace && t < next.end) checkin(); };
    tryNow();
    const wait = (next.start - grace - nowSrv()) * 1000;
    const timer = wait > 0 && wait < 2 ** 31 - 1 ? setTimeout(tryNow, wait + 1500) : 0;
    const onVis = () => tryNow();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', onVis); };
  }, [saved, stats?.next?.start, stats?.next?.done, server?.grace, checkin]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 6500);
    return () => clearTimeout(t);
  }, [toast]);

  const downloadIcs = () => {
    if (!saved || !stats?.next) return;
    const text = buildIcs({ plan: saved, firstDate: stats.next.date, url: `${location.origin}/`, uid: `tu-hora-${saved.start}-${saved.days.join('')}@${location.hostname}` });
    const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'tu-hora-hashcod.ics' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const toggleDay = i => setDraft(d => ({ ...d, days: d.days.includes(i) ? d.days.filter(x => x !== i) : [...d.days, i] }));
  const addPerson = e => {
    e.preventDefault();
    const name = newPerson.name.trim();
    if (!name) { setError('Escribe el nombre de la persona.'); return; }
    setDraft(d => ({ ...d, people: [...d.people, { name: name.slice(0, 40), timeZone: newPerson.timeZone }] }));
    setNewPerson({ name: '', timeZone: USER_TZ }); setAdding(false); setError('');
  };
  const removePerson = i => setDraft(d => ({ ...d, people: d.people.filter((_, j) => j !== i) }));

  // ---- lo que se ve ----
  const statuses = day ? rings.map((r, i) => statusFor(r, day.shifts[i] ?? 0, slot.start, slot.duration)) : [];
  const favor = statuses.filter(s => GOOD.has(s)).length;
  const everyone = day !== null && rings.length > 0 && favor === rings.length;
  const atBest = best === slot.start;
  const end = slot.start + slot.duration;
  const lengthLabel = slot.duration % 60 ? `${slot.duration >= 60 ? `${Math.floor(slot.duration / 60)} h ` : ''}${slot.duration % 60} min` : `${slot.duration / 60} h`;
  const localRange = i => {
    const local = slot.start + (day?.shifts[i] ?? 0);
    const shift = Math.floor(local / DAY);
    const prefix = shift !== 0 && day ? `${WEEKDAYS[mod(day.weekday + shift, 7)]} ` : '';
    return `${prefix}${clock(local)}–${clock(local + slot.duration)}`;
  };
  const city = rings[0]?.city ?? '';
  const intention = draft && draft.days.length
    ? `Si es ${daysText(draft.days)} a las ${clock(slot.start)}, abro Hashcod${draft.intent.trim() ? ` y voy a ${draft.intent.trim().replace(/\.$/, '')}` : ''}.`
    : 'Elige al menos un día.';

  const nextWhen = n => {
    if (!n) return '';
    const today = stats.today;
    const startClock = new Intl.DateTimeFormat('es', { timeZone: saved.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(n.start * 1000);
    if (n.date === today) return `hoy a las ${startClock}`;
    const wd = new Date(`${n.date}T12:00:00Z`).getUTCDay();
    return `el ${WEEKDAYS_LONG[wd]} a las ${startClock}`;
  };
  let headline = null;
  if (saved && stats) {
    const n = stats.next;
    if (n?.live && n.done) headline = { tone: 'done', text: `Sesión de hoy apuntada. ${stats.streak > 1 ? `Racha de ${stats.streak}.` : 'Vuelve en tu próxima hora.'}` };
    else if (n?.live) headline = { tone: 'live', text: 'Es tu hora. Quédate en Hashcod y se apunta sola.' };
    else if (stats.missedLast && stats.total > 0) headline = { tone: 'calm', text: `Un día perdido no borra tu hábito: tu fuerza sigue en ${Math.round(stats.strength)} %. La próxima, ${nextWhen(n)}.` };
    else if (stats.landmark) headline = { tone: 'fresh', text: `${stats.landmark === 'mes' ? 'Empieza el mes' : 'Es lunes'}: buen día para empezar de cero. Tu hora, ${nextWhen(n)}.` };
    else if (n && n.date === stats.today && stats.streak >= 2) headline = { tone: 'next', text: `Hoy a las ${clock(saved.start)} mantienes tu racha de ${stats.streak}.` };
    else if (n) headline = { tone: 'next', text: `Tu próxima hora: ${nextWhen(n)}.` };
  }
  const toastText = toast ? (toast.kind === 'total'
    ? (toast.value === 1 ? 'Primera sesión a tu hora. Así empiezan los hábitos.' : `${toast.value} sesiones a tu hora.`)
    : `Racha de ${toast.value} sesiones seguidas.`) : '';

  if (loadError && !server) {
    return <section className="htp" aria-labelledby={titleId} data-testid="habit-planner">
      <Header titleId={titleId} label="" count={0} />
      <div className="htp-state" role="alert"><p>{loadError}</p><button type="button" className="htp-btn" onClick={() => { setLoadError(''); call('GET').then(accept).catch(e => setLoadError(e.message)); }}>Reintentar</button></div>
    </section>;
  }

  return <motion.section initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}
    className="htp" aria-labelledby={titleId} aria-busy={!day} data-testid="habit-planner">
    <Header titleId={titleId} label={day?.label ?? ''} count={rings.length}>
      <button className="htp-btn" disabled={best === null || atBest} onClick={() => best !== null && glideTo(best)} type="button" data-testid="habit-best">
        {atBest ? 'Es la mejor hora' : 'Buscar la mejor hora'}
      </button>
    </Header>

    {headline && <p className={`htp-headline htp-headline--${headline.tone}`} role="status" data-testid="habit-headline">{headline.text}</p>}

    <div className="htp-grid">
      <div className="htp-dial">
        <svg aria-hidden="true" className={`htp-svg${dragging ? ' is-dragging' : ''}`} onPointerCancel={onPointerUp} onPointerDown={onPointerDown}
          onPointerLeave={() => { setHover(null); setFocus(null); }} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
          ref={svgRef} viewBox={`0 0 ${SIZE} ${SIZE}`}>
          <defs><clipPath id={clipId}><motion.path d={wedge} /></clipPath></defs>
          <HourMarks />
          {day && <g className="htp-rings">
            {segments.map((ring, i) => <g className={focus !== null && focus !== i ? 'is-dim' : ''} key={rings[i]?.id ?? i}>
              <Ring count={rings.length} index={i} lit={false} segments={ring} shift={day.shifts[i] ?? 0} />
              <g clipPath={`url(#${clipId})`}><Ring count={rings.length} index={i} lit segments={ring} shift={day.shifts[i] ?? 0} /></g>
            </g>)}
          </g>}
          {day?.now != null && <Hand minutes={day.now} now />}
          {hover !== null && !dragging && <Hand minutes={hover} />}
          <g className={day ? '' : 'htp-hidden'}>
            <motion.path className={`htp-wedge${everyone ? ' is-everyone' : ''}`} d={wedge} strokeLinejoin="round" strokeWidth={keyed ? 2.75 : 1.5} />
            <motion.circle className="htp-knob" cx={startX} cy={startY} r={4.5} strokeWidth={1.5} />
            <motion.circle className="htp-knob" cx={endX} cy={endY} r={4.5} strokeWidth={1.5} />
          </g>
        </svg>
        <div aria-label="Hora de tu sesión" aria-valuemax={DAY - STEP} aria-valuemin={0} aria-valuenow={slot.start}
          aria-valuetext={`${clock(slot.start)} a ${clock(end)}, hora de ${city}; ${favor} de ${rings.length} a favor`}
          className="htp-readout" onBlur={() => setKeyed(false)} onFocus={e => setKeyed(e.currentTarget.matches(':focus-visible'))}
          onKeyDown={onKeyDown} role="slider" tabIndex={0} data-testid="habit-slider">
          <span className="htp-readout-time" data-testid="habit-start"><Rolling value={clock(slot.start)} /></span>
          <span className="htp-readout-end">a <Rolling value={clock(end)} /></span>
          <span aria-hidden="true" className="htp-dots">{rings.map((r, i) => <span className={GOOD.has(statuses[i]) ? 'is-good' : ''} key={r.id} />)}</span>
        </div>
      </div>

      <ul className="htp-people" aria-label="Relojes">
        {rings.map((r, i) => <li className={focus !== null && focus !== i ? 'is-dim' : ''} key={r.id} data-ring={r.id}
          onPointerEnter={e => e.pointerType === 'mouse' && setFocus(i)} onPointerLeave={() => setFocus(null)}>
          <RingGlyph count={rings.length} index={i} />
          <div className="htp-person-main">
            <span className="htp-person-city"><b>{r.type === 'person' ? r.city : r.name}</b><small>{i === 0 ? 'Tú' : day?.shiftLabels[i] ?? ''}</small></span>
            <span className="htp-person-name">{i === 0 ? 'Tu reloj' : r.type === 'person' ? r.name : r.city}</span>
          </div>
          <div className="htp-person-side">
            <span className="htp-person-range">{day ? <Rolling value={localRange(i)} /> : ' '}</span>
            <span className={`htp-status htp-status--${statuses[i] ?? 'none'}`} data-testid={`habit-status-${r.id}`}>{STATUS[statuses[i]] ?? ' '}</span>
          </div>
          {r.removable !== undefined && <button type="button" className="htp-x" aria-label={`Quitar a ${r.name}`} onClick={() => removePerson(r.removable)}>×</button>}
          <span className="htp-sr">{r.name}, {day ? localRange(i) : ''} {STATUS[statuses[i]] ?? ''}</span>
        </li>)}
        <li className="htp-add">
          {draft && draft.people.length < (server?.limits?.people ?? 4) && !adding &&
            <button type="button" className="htp-link" onClick={() => setAdding(true)} data-testid="habit-add-person">+ Añadir a alguien con quien coincidir</button>}
          {adding && <form className="htp-add-form" onSubmit={addPerson}>
            <input className="htp-input" aria-label="Nombre" placeholder="Nombre" maxLength={40} value={newPerson.name} autoFocus
              onChange={e => setNewPerson(p => ({ ...p, name: e.target.value }))} />
            <select className="htp-input" aria-label="Zona horaria" value={newPerson.timeZone} onChange={e => setNewPerson(p => ({ ...p, timeZone: e.target.value }))}>
              {ZONES.map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
            </select>
            <button type="submit" className="htp-btn">Añadir</button>
            <button type="button" className="htp-link" onClick={() => setAdding(false)}>Cancelar</button>
          </form>}
        </li>
      </ul>
    </div>

    <footer className="htp-bar">
      <span className="htp-muted">Hora de {city}</span>
      <div className="htp-stepper">
        <button aria-label="Más corta" disabled={slot.duration <= MIN_DURATION} onClick={() => resize(-STEP)} type="button">−</button>
        <span data-testid="habit-length">{lengthLabel}</span>
        <button aria-label="Más larga" disabled={slot.duration >= MAX_DURATION} onClick={() => resize(STEP)} type="button">+</button>
      </div>
      <span aria-live="polite" className={`htp-favor${everyone ? ' is-everyone' : ''}`} data-testid="habit-favor">
        <b>{day ? favor : '–'}</b> de {rings.length} a favor
      </span>
    </footer>

    {draft && <div className="htp-plan">
      <fieldset className="htp-days">
        <legend>Qué días</legend>
        {[1, 2, 3, 4, 5, 6, 0].map(i => <button type="button" key={i} aria-pressed={draft.days.includes(i)} onClick={() => toggleDay(i)}
          aria-label={WEEKDAYS_LONG[i]} data-testid={`habit-day-${i}`}>{WEEKDAYS[i]}</button>)}
      </fieldset>
      <div className="htp-work">
        <span className="htp-label">Tu jornada</span>
        <select className="htp-input" aria-label="Empieza" value={draft.workStart} onChange={e => setDraft(d => ({ ...d, workStart: Math.min(Number(e.target.value), d.workEnd - 1) }))}>
          {HOURS.map(h => <option key={h} value={h}>{pad(h)}:00</option>)}
        </select>
        <span className="htp-muted">a</span>
        <select className="htp-input" aria-label="Termina" value={draft.workEnd} onChange={e => setDraft(d => ({ ...d, workEnd: Math.max(Number(e.target.value), d.workStart + 1) }))}>
          {HOURS.map(h => h + 1).map(h => <option key={h} value={h}>{pad(h)}:00</option>)}
        </select>
      </div>
      <label className="htp-intent">
        <span className="htp-label">Cuando sea tu hora, voy a…</span>
        <input className="htp-input" maxLength={80} value={draft.intent} placeholder="terminar el diseño en CipherLine"
          onChange={e => setDraft(d => ({ ...d, intent: e.target.value }))} data-testid="habit-intent" />
      </label>
      <p className="htp-sentence" data-testid="habit-sentence">{intention}</p>

      <div className="htp-actions">
        <button type="button" className="htp-btn htp-btn--primary" onClick={save} disabled={saving !== '' || !draft.days.length || (!dirty && !!saved)}
          data-testid="habit-save" data-state={saved && !dirty ? 'saved' : 'ready'}>
          {saving === 'save' ? 'Guardando…' : saved ? (dirty ? 'Guardar cambios' : 'Tu hora está guardada') : 'Guardar mi hora'}
        </button>
        {saved && <button type="button" className="htp-btn" onClick={downloadIcs} disabled={!stats?.next} data-testid="habit-ics">Añadir a mi calendario</button>}
        {saved && <button type="button" className="htp-link htp-link--quiet" onClick={clearPlan} disabled={saving !== ''} data-testid="habit-clear">
          {saving === 'clear' ? 'Quitando…' : 'Quitar mi hora'}</button>}
      </div>
      {error && <p className="htp-error" role="alert">{error}</p>}

      {saved && stats && <dl className="htp-stats" data-testid="habit-stats">
        <div><dt>Racha</dt><dd data-testid="habit-streak"><b>{stats.streak}</b> {stats.streak === 1 ? 'sesión' : 'sesiones'}<small>Mejor: {stats.best}</small></dd></div>
        <div className="htp-stat-strength"><StrengthDial value={stats.strength} /><dt>Fuerza</dt><dd data-testid="habit-strength"><b>{Math.round(stats.strength)} %</b><small>Perdona un día suelto</small></dd></div>
        <div><dt>Hacia el hábito</dt><dd data-testid="habit-total"><b>{Math.min(stats.total, stats.goal)}</b> de {stats.goal}
          <span className="htp-bar-track" aria-hidden="true"><span style={{ width: `${Math.min(100, (stats.total / stats.goal) * 100)}%` }} /></span>
          <small>66 días es el promedio medido</small></dd></div>
        <div className="htp-week-wrap"><dt>Esta semana</dt><dd><ol className="htp-week" data-testid="habit-week">
          {stats.week.map(w => <li key={w.date} data-status={w.status} data-today={w.today || undefined} title={`${WEEKDAYS_LONG[w.weekday]}: ${{ done: 'cumplida', missed: 'no viniste', pending: 'hoy', next: 'por venir', off: 'sin plan' }[w.status]}`}>
            <span aria-hidden="true" />{WEEKDAYS[w.weekday]}</li>)}
        </ol></dd></div>
      </dl>}
      <p className="htp-why">La asistencia la apunta el servidor cuando estás en Hashcod a tu hora (desde {server?.grace ?? 10} min antes). Nada se marca a mano.</p>
    </div>}

    <AnimatePresence>{toast && <motion.div className="htp-toast" role="status" data-testid="habit-toast"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }}
      transition={reduce ? { duration: 0 } : { type: 'spring', duration: 0.45, bounce: 0.3 }}>{toastText}</motion.div>}</AnimatePresence>
  </motion.section>;
}

function Header({ titleId, label, count, children }: { titleId: string; label: string; count: number; children?: React.ReactNode }) {
  return <header className="htp-header">
    <div className="htp-brand">
      <img src="/favicon.svg" width="36" height="36" alt="" />
      <div>
        <span className="htp-eyebrow">HASHCOD / TU HORA</span>
        <h2 id={titleId}>Tu hora en Hashcod</h2>
        <p>{label ? `${label} · ${count} ${count === 1 ? 'reloj' : 'relojes'}` : 'Elige cuándo vienes y vuelve a esa hora'}</p>
      </div>
    </div>
    {children}
  </header>;
}

/** Si algo falla dentro de la tarjeta, se queda en la tarjeta: el resto de la pantalla sigue funcionando. */
class HabitBoundary extends React.Component<{ children?: React.ReactNode }, { failed: boolean }> {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { console.error('[tu-hora]', error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <section className="htp" aria-label="Tu hora en Hashcod" data-testid="habit-planner">
      <div className="htp-state" role="alert"><p>Tu hora no se pudo mostrar.</p>
        <button type="button" className="htp-btn" onClick={() => this.setState({ failed: false })}>Reintentar</button></div>
    </section>;
  }
}

export default function HabitPlanner() {
  return <HabitBoundary><HabitPlannerCard /></HabitBoundary>;
}
