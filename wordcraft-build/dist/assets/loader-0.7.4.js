// Starts WordCraft. First visit only: the 300 bundled typefaces (fonts/manifest.json, WOFF2, OFL/Apache) are copied into the same IndexedDB store
// WordCraft already uses for fonts a user adds ("wordcraft" / "fonts"); the app installs them at start-up, so they appear in the font list.
import init from './wordcraft-0.7.4.js';

const SEED_KEY = '__hashcod_fonts_seed_v1';
const note = (text) => { const el = document.getElementById('wordcraft_loading'); if (el) el.textContent = text; };
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

async function seedFonts() {
  const db = await new Promise((ok, no) => {
    const r = indexedDB.open('wordcraft', 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('fonts')) r.result.createObjectStore('fonts'); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  try {
    const keys = new Set(await req(db.transaction('fonts').objectStore('fonts').getAllKeys()));
    if (keys.has(SEED_KEY)) return;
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
        note(`Preparando tipografías (solo la primera vez)… ${++done}/${todo.length}`);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    if (done === todo.length) await req(db.transaction('fonts', 'readwrite').objectStore('fonts').put(1, SEED_KEY));   // a number: the app's loader skips non-font entries
  } finally { db.close(); }
}

try { await seedFonts(); } catch (e) { console.warn('bundled fonts unavailable', e); }
init({ module_or_path: new URL('./wordcraft_bg-0.7.4.wasm', import.meta.url) }).then(() => { document.getElementById('wordcraft_loading')?.remove(); }).catch((e) => {
  const el = document.getElementById('wordcraft_loading');
  if (el) { el.style.pointerEvents = 'auto'; el.textContent = 'WordCraft no pudo iniciar: se necesita un navegador con WebGPU o WebGL2.'; }
  console.error(e);
});
