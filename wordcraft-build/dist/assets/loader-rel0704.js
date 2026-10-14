// Starts Hashcod Craft (WordCraft). The engine download and the first-visit font copy run at the same time; a real progress figure is shown.
// First visit only: the 300 bundled typefaces (fonts/manifest.json, WOFF2, OFL/Apache) are copied into the same IndexedDB store WordCraft already
// uses for fonts a user adds ("wordcraft" / "fonts"); the app installs them at start-up, so they appear in the font list.
import init from './wordcraft-rel0704.js?v=0704';

const WASM_URL = new URL('./wordcraft_bg-rel0704.wasm?v=0704', import.meta.url);
const WASM_BYTES = 53542967;                     // size of the engine once decompressed (progress is counted on decoded bytes)
const SEED_KEY = '__hashcod_fonts_seed_v1';
const note = (text) => { const el = document.getElementById('wordcraft_loading'); if (el) el.textContent = text; };
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let engineShare = 0, fontShare = 0;
const show = () => note(`Cargando Hashcod Craft… ${Math.min(99, Math.round(100 * (engineShare * 0.9 + fontShare * 0.1)))} %`);

async function fetchEngine() {
  const res = await fetch(WASM_URL, { credentials: 'same-origin' });
  if (!res.ok || !res.body) throw new Error('engine ' + res.status);
  let got = 0;
  const counted = res.body.pipeThrough(new TransformStream({ transform(chunk, ctl) { got += chunk.byteLength; engineShare = Math.min(1, got / WASM_BYTES); show(); ctl.enqueue(chunk); } }));
  return new Response(counted, { headers: { 'Content-Type': 'application/wasm' } });
}

async function seedFonts() {
  const db = await new Promise((ok, no) => {
    const r = indexedDB.open('wordcraft', 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('fonts')) r.result.createObjectStore('fonts'); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  try {
    const keys = new Set(await req(db.transaction('fonts').objectStore('fonts').getAllKeys()));
    if (keys.has(SEED_KEY)) { fontShare = 1; return; }
    const manifest = await (await fetch('./fonts/manifest.json', { cache: 'no-cache' })).json();
    const todo = manifest.fonts.filter((f) => !keys.has('hc-' + f.file));
    let done = 0, next = 0;
    const worker = async () => {
      while (next < todo.length) {
        const f = todo[next++];
        try {
          const bytes = new Uint8Array(await (await fetch('./fonts/' + f.file)).arrayBuffer());
          await req(db.transaction('fonts', 'readwrite').objectStore('fonts').put(bytes, 'hc-' + f.file));
        } catch (e) { console.warn('font skipped', f.file, e); }
        fontShare = ++done / todo.length; show();
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    if (done === todo.length) await req(db.transaction('fonts', 'readwrite').objectStore('fonts').put(1, SEED_KEY));   // a number: the app's loader skips non-font entries
  } finally { db.close(); }
}

show();
try {
  const [engine] = await Promise.all([fetchEngine(), seedFonts().catch((e) => console.warn('bundled fonts unavailable', e))]);
  note('Abriendo el editor…');
  await init({ module_or_path: engine });
  document.getElementById('wordcraft_loading')?.remove();
} catch (e) {
  const el = document.getElementById('wordcraft_loading');
  if (el) { el.style.pointerEvents = 'auto'; el.textContent = 'Hashcod Craft no pudo iniciar: se necesita un navegador con WebGPU o WebGL2.'; }
  console.error(e);
}
