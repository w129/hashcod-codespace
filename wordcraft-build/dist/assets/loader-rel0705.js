// Starts Hashcod Craft (WordCraft). The engine download and the first-visit font copy run at the same time; a real progress figure is shown.
// First visit only: the 300 bundled typefaces (fonts/manifest.json, WOFF2, OFL/Apache) are copied into the same IndexedDB store WordCraft already
// uses for fonts a user adds ("wordcraft" / "fonts"); the app installs them at start-up, so they appear in the font list.
import init from './wordcraft-rel0705.js?v=0705';

const WASM_URL = new URL('./wordcraft_bg-rel0705.wasm?v=0705', import.meta.url);
const WASM_BYTES = 53740056;                     // size of the engine once decompressed (progress is counted on decoded bytes)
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

// ---- Cloud copy (the platform database): the document saved while AutoSave was on, and the bridge the engine calls to save it again.
const CRAFT_API = '/api/hashcod-craft';
const b64 = (u8) => { let out = ''; for (let i = 0; i < u8.length; i += 0x8000) out += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(out); };
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
function toast(text) {
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.style.cssText = 'position:fixed;left:50%;bottom:44px;transform:translateX(-50%);background:#141413;color:#faf9f5;font:13px system-ui,sans-serif;padding:8px 14px;border-radius:8px;z-index:9;max-width:90vw';
  el.textContent = text; document.body.appendChild(el); setTimeout(() => el.remove(), 6000);
}
async function loadSaved() {
  try {
    const r = await fetch(CRAFT_API, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j.ok || !j.doc || !j.doc.data) return null;
    return { name: j.doc.name, bytes: unb64(j.doc.data), state: j.doc.state || '', autosave: !!j.doc.autosave };
  } catch (e) { console.warn('cloud copy unavailable', e); return null; }
}
let pending = null, busy = false;
async function flush() {
  if (busy || !pending) return;
  busy = true;
  const job = pending; pending = null;
  try {
    const body = JSON.stringify({ name: job.name, data: job.bytes ? b64(job.bytes) : null, state: job.state, autosave: job.autosave });
    const r = await fetch(CRAFT_API, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body });
    if (!r.ok && r.status !== 409) { const j = await r.json().catch(() => ({})); toast('No se pudo guardar en la nube: ' + (j.error || r.status)); }
  } catch (e) { toast('No se pudo guardar en la nube (sin conexión).'); }
  finally { busy = false; if (pending) flush(); }
}
// Called by the engine (name, .docx bytes or null, view state JSON, AutoSave on). Saves are coalesced: only the latest document and view state are sent.
function save(name, bytes, state, autosave) {
  pending = { name, bytes: bytes ? new Uint8Array(bytes) : (pending && pending.bytes) || null, state, autosave };
  flush();
}

show();
try {
  const [engine, saved] = await Promise.all([fetchEngine(), loadSaved(), seedFonts().catch((e) => console.warn('bundled fonts unavailable', e))]);
  window.__hashcodCraft = { saved, save };
  note('Abriendo el editor…');
  await init({ module_or_path: engine });
  document.getElementById('wordcraft_loading')?.remove();
} catch (e) {
  const el = document.getElementById('wordcraft_loading');
  if (el) { el.style.pointerEvents = 'auto'; el.textContent = 'Hashcod Craft no pudo iniciar: se necesita un navegador con WebGPU o WebGL2.'; }
  console.error(e);
}
