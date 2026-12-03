// La matemática de «Tu hora en Hashcod» (center-empty-state-build/habit/planner-math.mjs), sin navegador:
// anillos reales (persona, plataforma con TBU/ERDT, horas de uso), la mejor hora, el texto de la intención y el .ics.
//   node tests/test_habit_planner_math.mjs
import assert from 'node:assert/strict';
import * as M from '../center-empty-state-build/habit/planner-math.mjs';

const peak = { timeZone: 'America/Santo_Domingo', services: [
  { key: 'erdt', times: ['12:00'] }, { key: 'tbu', times: ['00:00', '16:00', '18:00', '20:00'] },
  { key: 'hum', total: 9, slots: Array.from({ length: 48 }, (_, i) => (Math.floor(i / 2) === 10 ? 'down' : Math.floor(i / 2) === 11 ? 'degraded' : 'none')) },
] };
const rings = M.buildRings({ timeZone: 'America/Santo_Domingo', people: [{ name: 'Lucía', timeZone: 'Europe/Madrid' }], peak });
assert.deepEqual(rings.map(r => r.id), ['you', 'platform', 'hum', 'p0']);
assert.deepEqual(rings[1].pause.map(w => w.minute), [0, 960, 1080, 1200]);

const at = new Date('2026-12-07T15:00:00Z');   // lunes, 11:00 en Santo Domingo
const day = M.buildDay(rings, at, at);
assert.deepEqual(day.shifts, [0, 0, 0, 300], 'Madrid va 5 h por delante en diciembre');
assert.equal(day.now, 11 * 60);
assert.equal(day.shiftLabels[3], '+5 h');

// estados de la plataforma y de tus horas
assert.equal(M.statusFor(rings[1], 0, 16 * 60, 60), 'pause', 'una sesión a las 16:00 cae en la pausa TBU');
assert.equal(M.statusFor(rings[1], 0, 12 * 60 + 15, 30), 'slow', '12:15 es ERDT');
assert.equal(M.statusFor(rings[1], 0, 14 * 60, 60), 'open');
assert.equal(M.statusFor(rings[2], 0, 10 * 60, 60), 'hot', 'las 10:00 son tu hora fuerte');
assert.equal(M.statusFor(rings[2], 0, 11 * 60, 60), 'warm');
assert.equal(M.statusFor(rings[3], 300, 10 * 60, 60), 'working', 'Lucía: 15:00 en Madrid');
assert.equal(M.statusFor(rings[3], 300, 17 * 60, 60), 'asleep', 'Lucía: 22:00 en Madrid');

// la mejor hora: nunca en una pausa, dentro de la jornada de los dos, y cuando ya sueles venir (10:00)
const best = M.bestStart(rings, day.shifts, 60);
assert.equal(best, 10 * 60, `la mejor hora es las 10:00 (salió ${M.clock(best)})`);
for (const s of [0, 960, 1080, 1200]) assert.ok(M.scoreAt(rings, day.shifts, s, 60) < M.scoreAt(rings, day.shifts, best, 60));
// sin historia ni plataforma: dentro de tu jornada y la de Lucía (09:00–13:00 tuyas)
const plain = M.buildRings({ timeZone: 'America/Santo_Domingo', people: [{ name: 'Lucía', timeZone: 'Europe/Madrid' }] });
const b2 = M.bestStart(plain, [0, 300], 60);
assert.ok(b2 >= 9 * 60 && b2 + 60 <= 13 * 60, `jornadas compartidas (salió ${M.clock(b2)})`);

// dial
assert.deepEqual(M.polar(100, 0), [170, 70]);
assert.match(M.slice(50, 100, 0, 60), /^M 170 70 A 100 100 0 0 1 /);
assert.equal(M.turn(1430, 10), 20, 'cruzar medianoche es el camino corto');
assert.equal(M.clock(-15), '23:45');

// la intención
assert.equal(M.daysText([1, 3, 5]), 'lunes, miércoles y viernes');
assert.equal(M.daysText([1, 2, 3, 4, 5]), 'de lunes a viernes');
assert.equal(M.daysText([0, 6]), 'sábado y domingo');
assert.equal(M.daysText([0, 1, 2, 3, 4, 5, 6]), 'todos los días');

// .ics: hora local con su zona, días, duración, aviso, líneas ≤ 75 octetos y CRLF
const ics = M.buildIcs({ plan: { start: 10 * 60, duration: 60, days: [1, 3, 5], timeZone: 'America/Santo_Domingo', intent: 'terminar el diseño, con calma; y probarlo' },
  firstDate: '2026-12-07', url: 'https://hashcod.example/', uid: 'tu-hora@hashcod.example', now: at });
assert.ok(ics.includes('DTSTART;TZID=America/Santo_Domingo:20261207T100000\r\n'));
assert.ok(ics.includes('RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR\r\n'));
assert.ok(ics.includes('DURATION:PT60M\r\n') && ics.includes('TRIGGER:-PT10M\r\n'));
assert.ok(ics.includes('TZOFFSETTO:-0400'), 'Santo Domingo no cambia de hora: VTIMEZONE fija');
assert.ok(ics.includes('terminar el diseño\\, con calma\\; y probarlo'), 'comas y punto y coma escapados');
for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `línea larga: ${line}`);
assert.ok(!/[^\r]\n/.test(ics), 'solo CRLF');
const madrid = M.buildIcs({ plan: { start: 600, duration: 30, days: [0], timeZone: 'Europe/Madrid', intent: '' }, firstDate: '2026-12-06', url: 'https://x/', uid: 'u@x', now: at });
assert.ok(!madrid.includes('VTIMEZONE') && madrid.includes('DTSTART;TZID=Europe/Madrid:20261206T100000'), 'con cambio de hora: TZID de IANA');

console.log('OK habit planner math');
