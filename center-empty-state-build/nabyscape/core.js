/*!
MIT License

Copyright (c) 2026 BillyNabil

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/
// Browser port of NabyScape (MIT), BillyNabil, pinned at 7efdbdbe1b1672e8a2fd14366b07ce150530f418.
// Sources: Countdown in Application/Models.cs; Activities/StopwatchState.cs;
// LyricTiming in Media/LyricsService.cs; Motion/IslandGeometry.cs. See third_party/nabyscape.
const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const clamp = (value, min, max) => Math.max(min, Math.min(max, finite(value, min)));
export const MAX_LRC_BYTES = 512 * 1024;
export const emptyCountdown = () => ({ deadline: null, remaining: 0, duration: 0, phase: '' });
export const emptyStopwatch = () => ({ elapsed: 0, anchor: null, running: false });
export function remaining(timer, now = Date.now()) { return Math.max(0, timer.deadline === null ? timer.remaining : (timer.deadline - now) / 1000); }
export function startCountdown(seconds, phase = 'Enfoque', now = Date.now()) {
  const duration = clamp(seconds, 1, 86400);
  return { duration, remaining: duration, deadline: now + duration * 1000, phase };
}
export function pauseCountdown(timer, now = Date.now()) { return { ...timer, remaining: remaining(timer, now), deadline: null }; }
export function resumeCountdown(timer, now = Date.now()) { return { ...timer, deadline: timer.remaining > 0 ? now + timer.remaining * 1000 : null }; }
export function elapsed(watch, now = Date.now()) { return watch.elapsed + (watch.running && watch.anchor !== null ? Math.max(0, now - watch.anchor) / 1000 : 0); }
export function toggleStopwatch(watch, now = Date.now()) { return { elapsed: elapsed(watch, now), running: !watch.running, anchor: watch.running ? null : now }; }
export function formatTime(value, roundUp = true) {
  const seconds = Math.min(3599999, Math.max(0, (roundUp ? Math.ceil : Math.floor)(finite(value))));
  const pad = number => String(number).padStart(2, '0');
  return seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}` : `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}
export function parseLrc(source) {
  if (typeof source !== 'string' || new TextEncoder().encode(source).length > MAX_LRC_BYTES) throw new Error('Las letras deben ocupar como máximo 512 KiB.');
  const offset = Number(/\[offset:([+-]?\d{1,6})\]/i.exec(source)?.[1] || 0) / 1000;
  const result = [], seen = new Set();
  for (const raw of source.split('\n').slice(0, 5000)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const text = raw.replace(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g, '').trim().slice(0, 500);
    for (const stamp of stamps) {
      if (result.length >= 10000) break;
      const seconds = Number(stamp[2]), fraction = stamp[3] || '';
      const at = Number(stamp[1]) * 60 + seconds + (fraction ? Number(fraction) / 10 ** fraction.length : 0) + offset;
      const key = `${at}\n${text}`;
      if (seconds < 60 && at >= 0 && at <= 86400 && !seen.has(key)) { result.push({ at, text }); seen.add(key); }
    }
  }
  return result.sort((a, b) => a.at - b.at);
}
export function lyricIndex(lines, seconds) {
  let low = 0, high = lines.length - 1, result = -1;
  while (low <= high) { const middle = (low + high) >> 1; if (lines[middle].at <= seconds) { result = middle; low = middle + 1; } else high = middle - 1; }
  return result;
}
export function vocalIndex(lines, seconds) {
  let index = lyricIndex(lines, seconds); if (index < 0) return -1;
  let text = lines[index].text.trim();
  if (!text && index > 0 && index + 1 < lines.length && lines[index + 1].at - lines[index].at <= 1 && lines[index + 1].text.trim() && lines[index - 1].text.trim()) text = lines[--index].text.trim();
  if (!text || !text.replace(/[♪♫♬♩ \t]/g, '') || ['🎵', '🎶'].includes(text)) return -1;
  const marker = text.replace(/^[\[\( \t]+|[\]\) \t]+$/g, '').toLowerCase();
  if (['instrumental', 'instrumental break'].includes(marker) || /^[\[(]/.test(text) && ['music', 'interlude', 'intro', 'outro', 'solo'].includes(marker)) return -1;
  return index;
}
export function islandPath(width, height, radius = 22) {
  // Same concave shoulders and cubic control points as IslandGeometry.Create.
  const w = Math.max(1, width), h = Math.max(1, height), shoulder = Math.min(16, h * .36);
  const r = Math.max(0, Math.min(radius, h - shoulder, (w - 2 * shoulder) / 2)), left = shoulder, right = w - shoulder;
  return `M0 0H${w}C${right} 0 ${right} ${shoulder * .38} ${right} ${shoulder}V${h-r}C${right} ${h-r*.448} ${right-r*.448} ${h} ${right-r} ${h}H${left+r}C${left+r*.448} ${h} ${left} ${h-r*.448} ${left} ${h-r}V${shoulder}C${left} ${shoulder*.38} ${left} 0 0 0Z`;
}
export function cleanLink(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Introduce un enlace público http o https sin credenciales.');
  for (const key of [...url.searchParams.keys()]) if (/^utm_/i.test(key) || /^(fbclid|gclid|dclid|msclkid|mc_cid|mc_eid)$/i.test(key)) url.searchParams.delete(key);
  return url.href;
}
export function initialState() { return { note: '', tasks: [], focus: emptyCountdown(), timer: emptyCountdown(), stopwatch: emptyStopwatch(), volume: .7, x: .5, y: 12, theme: 'dark' }; }
export function normalizeState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Datos locales no válidos.');
  const state = initialState();
  if (typeof value.note === 'string') state.note = value.note.slice(0, 50000);
  if (Array.isArray(value.tasks)) state.tasks = value.tasks.slice(0, 100).filter(t => t && typeof t.id === 'string' && typeof t.text === 'string').map(t => ({ id: t.id.slice(0, 64), text: t.text.slice(0, 500), done: t.done === true }));
  for (const key of ['timer', 'focus']) {
  const timer = value[key];
  if (timer && Number.isFinite(timer.remaining) && Number.isFinite(timer.duration)) state[key] = { remaining: clamp(timer.remaining, 0, 86400), duration: clamp(timer.duration, 0, 86400), deadline: Number.isFinite(timer.deadline) && timer.deadline > 0 ? timer.deadline : null, phase: typeof timer.phase === 'string' ? timer.phase.slice(0, 40) : '' };
  }
  const watch = value.stopwatch;
  if (watch && Number.isFinite(watch.elapsed)) state.stopwatch = { elapsed: clamp(watch.elapsed, 0, 3599999), running: watch.running === true && Number.isFinite(watch.anchor), anchor: Number.isFinite(watch.anchor) ? watch.anchor : null };
  state.theme = value.theme === 'light' ? 'light' : 'dark';
  state.volume = clamp(value.volume ?? .7, 0, 1); state.x = clamp(value.x ?? .5, 0, 1); state.y = clamp(value.y ?? 12, 8, 10000);
  return state;
}
export function loadState(owner, storage) {
  const key = `hashcod:nabyscape:v1:${owner}`;
  try { const backend = storage ?? globalThis.localStorage; const raw = backend.getItem(key); if (!raw) return { key, state: initialState(), error: '' }; if (raw.length > 200000) throw new Error(); return { key, state: normalizeState(JSON.parse(raw)), error: '' }; }
  catch { return { key, state: initialState(), error: 'No se pudieron leer los datos locales. Puedes seguir trabajando sin guardarlos o reiniciar este almacenamiento desde Ajustes.' }; }
}
