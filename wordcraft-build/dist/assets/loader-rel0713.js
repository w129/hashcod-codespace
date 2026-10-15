// Starts Hashcod Craft (WordCraft). The engine download and the first-visit font copy run at the same time; a real progress figure is shown.
// First visit only: the 1300 bundled typefaces (fonts/manifest.json, WOFF2, OFL/Apache) are copied into the same IndexedDB store WordCraft already
// uses for fonts a user adds ("wordcraft" / "fonts"); the app installs them at start-up, so they appear in the font list.
import init from './wordcraft-rel0713.js?v=0713';

const WASM_URL = new URL('./wordcraft_bg-rel0713.wasm?v=0713', import.meta.url);
const WASM_BYTES = 53971221;                     // size of the engine once decompressed (progress is counted on decoded bytes)
const SEED_KEY = '__hashcod_fonts_seed_v2';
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

// ---- Cloud copies (the platform database): the documents saved while AutoSave was on, and the bridge the engine calls to save and list them.
// Every save is first written to this browser (IndexedDB, "pending") and then uploaded; a tab closed before the upload ends is finished on the next visit.
const CRAFT_API = '/api/hashcod-craft';
const bridge = { saved: null, docs: [], save, action };
let latest = null;
function toast(text) {
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.style.cssText = 'position:fixed;left:50%;bottom:44px;transform:translateX(-50%);background:#141413;color:#faf9f5;font:13px system-ui,sans-serif;padding:8px 14px;border-radius:8px;z-index:9;max-width:90vw';
  el.textContent = text; document.body.appendChild(el); setTimeout(() => el.remove(), 6000);
}
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
const post = (init) => fetch(CRAFT_API, { method: 'POST', credentials: 'same-origin', ...init });
const postJson = async (body) => { const r = await post({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.status); return j; };

let pendingDb;
const pdb = () => pendingDb || (pendingDb = new Promise((ok, no) => {
  const r = indexedDB.open('hashcod-craft-cloud', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('pending', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
const pdbDo = async (mode, fn) => { try { const db = await pdb(); return await req(fn(db.transaction('pending', mode).objectStore('pending'))); } catch (e) { return undefined; } };
const pendingAll = async () => (await pdbDo('readonly', (s) => s.getAll())) || [];

async function listDocs() {
  const r = await fetch(CRAFT_API, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('list ' + r.status);
  const j = await r.json();
  bridge.docs = j.docs || []; latest = j.latest || null;
  return j;
}
async function fetchBytes(id) {
  const r = await fetch(CRAFT_API + '?id=' + encodeURIComponent(id), { credentials: 'same-origin' });
  if (!r.ok) throw new Error('doc ' + r.status);
  return new Uint8Array(await r.arrayBuffer());
}
function form(job) {
  const f = new FormData();
  f.set('id', job.id); f.set('name', job.name); f.set('autosave', job.autosave ? '1' : '0'); f.set('state', job.state || '');
  if (job.bytes) f.set('doc', new Blob([job.bytes], { type: 'application/octet-stream' }), 'doc.docx');
  return f;
}
async function upload(job) {
  const r = await post({ body: form(job) });
  if (r.ok) return true;
  const j = await r.json().catch(() => ({}));
  if (r.status === 409) return true;                       // a view-only update for a copy that is not there: nothing to do
  throw new Error(j.error || r.status);
}

async function loadSaved() {
  try {
    await listDocs();
    // A save the last tab did not finish uploading: send it now when it is newer than the server's copy.
    for (const job of await pendingAll()) {
      const known = bridge.docs.find((d) => d.id === job.id);
      if (job.bytes && (!known || job.at / 1000 > known.updatedAt)) { try { if (await upload(job)) { await pdbDo('readwrite', (s) => s.delete(job.id)); } } catch (e) { console.warn('pending save', e); } }
      else await pdbDo('readwrite', (s) => s.delete(job.id));
    }
    await listDocs();
    // The newest document comes back on its own only while its AutoSave is on; the others (and an AutoSave-off one) are in File › Open.
    if (!latest || !latest.autosave) return null;
    return { id: latest.id, name: latest.name, bytes: await fetchBytes(latest.id), state: latest.state || '', autosave: true };
  } catch (e) { console.warn('cloud copy unavailable', e); return null; }
}

const queue = new Map(); let sending = false;
async function flush() {
  if (sending) return;
  sending = true;
  try {
    while (queue.size) {
      const [id, job] = queue.entries().next().value; queue.delete(id);
      try {
        await upload(job);
        const stored = await pdbDo('readonly', (s) => s.get(id));
        if (!stored || stored.at === job.at) await pdbDo('readwrite', (s) => s.delete(id));
        const known = bridge.docs.find((d) => d.id === id);
        const entry = { id, name: job.name, size: job.bytes ? job.bytes.length : (known ? known.size : 0), updatedAt: Math.floor(Date.now() / 1000), autosave: job.autosave };
        bridge.docs = [entry, ...bridge.docs.filter((d) => d.id !== id)];
      } catch (e) { toast('No se pudo guardar en la nube: ' + (e.message || e)); }
    }
  } finally { sending = false; if (queue.size) flush(); }
}
// Called by the engine (cloud id or "", name, .docx bytes or null, view state JSON, AutoSave on); returns the id. Saves are coalesced per document.
function save(id, name, bytes, state, autosave) {
  id = id || newId();
  const before = queue.get(id);
  const job = { id, name, bytes: bytes ? new Uint8Array(bytes) : (before && before.bytes) || null, state, autosave, at: Date.now() };
  queue.set(id, job);
  if (job.bytes) pdbDo('readwrite', (s) => s.put(job));
  flush();
  return id;
}
// Asked by File › Open: "open" / "delete" a document, "refresh" the list, "recovery.create" / "recovery.use" (carry the documents to another browser).
async function action(what, id) {
  try {
    if (what === 'refresh') { await listDocs(); return null; }
    if (what === 'open') {
      const meta = bridge.docs.find((d) => d.id === id); if (!meta) return null;
      return { id, name: meta.name, bytes: await fetchBytes(id), state: latest && latest.id === id ? latest.state || '' : '', autosave: !!meta.autosave };
    }
    if (what === 'delete') {
      if (!window.confirm('¿Borrar este documento de la nube? No se puede deshacer.')) return null;
      const j = await postJson({ action: 'delete', id }); bridge.docs = j.docs || []; latest = j.latest || null; return null;
    }
    if (what === 'recovery.create') {
      const j = await postJson({ action: 'recovery.create' });
      try { await navigator.clipboard.writeText(j.code); } catch (e) { /* the code is also shown */ }
      window.alert('Tu código de recuperación:\n\n' + j.code + '\n\nGuárdalo en un lugar seguro: quien lo tenga puede leer tus documentos de la nube. En otro navegador, usa «Use a recovery code» para traerlos.');
      return null;
    }
    if (what === 'recovery.use') {
      const code = window.prompt('Escribe tu código de recuperación (20 letras y números):');
      if (!code) return null;
      const j = await postJson({ action: 'recovery.use', code }); bridge.docs = j.docs || []; latest = j.latest || null;
      toast(j.copied ? `Se recuperaron ${j.copied} documento(s).` : 'No había documentos nuevos que recuperar.'); return null;
    }
  } catch (e) { toast('No se pudo completar: ' + (e.message || e)); }
  return null;
}
// A closing tab: finish small pending uploads now (browsers allow ~64 KB for this); larger ones stay in this browser and go up on the next visit.
addEventListener('pagehide', () => { for (const job of queue.values()) { try { fetch(CRAFT_API, { method: 'POST', credentials: 'same-origin', body: form(job), keepalive: true }); } catch (e) { /* too big for keepalive */ } } });

show();
try {
  const [engine, saved] = await Promise.all([fetchEngine(), loadSaved(), seedFonts().catch((e) => console.warn('bundled fonts unavailable', e))]);
  bridge.saved = saved; window.__hashcodCraft = bridge;
  note('Abriendo el editor…');
  await init({ module_or_path: engine });
  document.getElementById('wordcraft_loading')?.remove();
} catch (e) {
  const el = document.getElementById('wordcraft_loading');
  if (el) { el.style.pointerEvents = 'auto'; el.textContent = 'Hashcod Craft no pudo iniciar: se necesita un navegador con WebGPU o WebGL2.'; }
  console.error(e);
}
