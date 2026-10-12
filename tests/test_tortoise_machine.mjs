// Machina Speculatrix control law behind the Tortoise button (center-empty-state-build/tortoise-machine.js).
import assert from 'node:assert/strict';
import { PARAMS, initial, stimulus, bump, modeAt, brightThreshold, faceLightness, inkFor, serialize, restore } from '../center-empty-state-build/tortoise-machine.js';

const T0 = 1_000_000;
// 1. more use => lighter, monotonically, with diminishing returns and a ceiling of 1
let s = initial(T0), previous = 0, now = T0, steps = [];
for (let i = 1; i <= 600; i++) { now += 5000; s = stimulus(s, now); assert(s.charge >= previous, 'charge never goes down with use'); if ([1, 10, 50, 200, 600].includes(i)) steps.push(s.charge); previous = s.charge; }
assert(steps[0] > 0 && steps[0] < 0.02, 'one interaction charges a little'); assert(steps[1] > steps[0] && steps[2] > steps[1] && steps[3] > steps[2] && steps[4] > steps[3], 'lighter and lighter');
assert(steps[3] > 0.85 && steps[4] < 1, 'about 200 interactions give a nearly full battery, never above 1');
assert(steps[2] - steps[1] < (steps[1] - steps[0]) * 40 && (steps[4] - steps[3]) < (steps[3] - steps[2]), 'diminishing returns near full');
assert(faceLightness(0) < 10 && faceLightness(1) === 100, 'face goes from almost black to white'); assert(faceLightness(0.3) < faceLightness(0.6));
assert.equal(inkFor(0), '#fafafa'); assert.equal(inkFor(1), '#0a0a0a', 'icon keeps contrast on both ends');

// 2. phototaxis: idle = seek, normal use = approach, a burst = retreat and it does not charge
s = initial(T0); assert.equal(modeAt(s, T0), 'seek', 'no light: the eye scans');
s = stimulus(s, T0); assert.equal(modeAt(s, T0), 'approach', 'moderate light: approach'); assert(s.charge > 0);
let bursty = initial(T0), t = T0; for (let i = 0; i < 12; i++) { t += 100; bursty = stimulus(bursty, t); }
assert.equal(modeAt(bursty, t), 'retreat', 'too much light at once: retreat'); const afterBurst = bursty.charge;
assert(afterBurst < 8 * PARAMS.gain, 'a burst of 12 clicks charges far less than 12 interactions'); assert(bursty.ignored >= 5, 'ignored bursts are counted');
let spam = initial(T0); t = T0; for (let i = 0; i < 5000; i++) { t += 10; spam = stimulus(spam, t); }
assert(spam.charge < 0.08, 'mashing buttons for 50 s cannot inflate the battery'); assert(spam.ignored > 4000);
assert.equal(modeAt(bursty, t + 60000), 'seek', 'once the light fades the tortoise explores again');
const later = stimulus(bursty, t + 60000); assert(later.charge > afterBurst, 'and charges again with the next normal interaction');

// 3. homeostasis: a hungry tortoise tolerates brighter light than a full one
assert(brightThreshold(0) > brightThreshold(0.5) && brightThreshold(0.5) > brightThreshold(1)); assert(brightThreshold(0) === PARAMS.brightBase + PARAMS.brightSpread);
const light = 4.5; const hungry = { ...initial(T0), light, charge: 0 }, full = { ...initial(T0), light, charge: 1 };
assert.equal(modeAt(hungry, T0), 'approach'); assert.equal(modeAt(full, T0), 'retreat', 'the same light is too bright for a full battery');

// 4. touch reflex: an obstacle makes it flinch for a few seconds, charge untouched
s = stimulus(initial(T0), T0); const before = s.charge; s = bump(s, T0 + 1000);
assert.equal(modeAt(s, T0 + 1500), 'obstacle'); assert.equal(s.charge, before); assert.notEqual(modeAt(s, T0 + 1000 + PARAMS.obstacleMs + 1), 'obstacle');

// 5. persistence round trip, tolerant of garbage, and elapsed time fades the light
s = initial(T0); for (let i = 1; i <= 30; i++) s = stimulus(s, T0 + i * 4000);
const back = restore(serialize(s), T0 + 31 * 4000 + 120000);
assert.equal(back.charge, s.charge); assert.equal(back.events, s.events); assert(back.light < 0.01, 'light fades while the page was closed');
for (const junk of ['', 'nope', '{"v":2}', '{"v":1,"charge":"x"}', 'null']) { const r = restore(junk, T0); assert(r.charge >= 0 && r.charge <= 1); }
assert.equal(restore('{"v":1,"charge":5,"light":-3,"events":-9}', T0).charge, 1, 'values are clamped');
console.log('Machina Speculatrix: lighter with use, diminishing returns, burst retreat, homeostatic threshold, obstacle reflex and persistence OK');
