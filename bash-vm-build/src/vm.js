// The Linux VM (v86 emulator): boots the image served by the platform, restores the user's saved files, exposes the serial line and the 9p share.
// Everything runs in this page; no command, file or output is sent to any server.
import { V86 } from 'v86/build/libv86.mjs';

const enc = new TextEncoder(), dec = new TextDecoder();
const DB = 'hashcod-bash', STORE = 'kv';
const idb = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
async function db() { const open = indexedDB.open(DB, 1); open.onupgradeneeded = () => open.result.createObjectStore(STORE); return idb(open); }
export async function kvGet(key) { const d = await db(); try { return await idb(d.transaction(STORE).objectStore(STORE).get(key)); } finally { d.close(); } }
export async function kvSet(key, value) { const d = await db(); try { await idb(d.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key)); } finally { d.close(); } }
export async function kvKeys() { const d = await db(); try { return await idb(d.transaction(STORE).objectStore(STORE).getAllKeys()); } finally { d.close(); } }
export async function kvDel(key) { const d = await db(); try { await idb(d.transaction(STORE, 'readwrite').objectStore(STORE).delete(key)); } finally { d.close(); } }
const gzip = async buffer => new Response(new Blob([buffer]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
const gunzip = async buffer => new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
export async function kvClear() { await new Promise(resolve => { const r = indexedDB.deleteDatabase(DB); r.onsuccess = r.onerror = r.onblocked = () => resolve(); }); }

async function fetchBytes(url, onProgress) {
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`No se pudo descargar ${url.split('/').pop()} (${response.status}).`);
  const total = Number(response.headers.get('content-length')) || 0, reader = response.body.getReader(), chunks = [];
  let loaded = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); loaded += value.length; onProgress?.(loaded, total); }
  const out = new Uint8Array(loaded); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; }
  return out.buffer;
}

export async function startVm(assets, { onOutput, onProgress, memoryMb = 256, devpack = false }) {
  if (typeof WebAssembly !== 'object') throw new Error('Este navegador no admite WebAssembly.');
  const sizes = new Map(), report = name => (loaded, total) => { sizes.set(name, [loaded, total]); let l = 0, t = 0; for (const [a, b] of sizes.values()) { l += a; t += b || a; } onProgress?.(l, t); };
  const [wasm, seabios, vgabios, kernel, base, extra] = await Promise.all([
    fetchBytes(assets.wasm, report('wasm')), fetchBytes(assets.seabios, report('seabios')), fetchBytes(assets.vgabios, report('vgabios')),
    fetchBytes(assets.kernel, report('kernel')), fetchBytes(assets.initrd, report('initrd')), devpack ? fetchBytes(assets.devpack, report('devpack')) : null]);
  // the kernel unpacks concatenated initramfs archives in order: the optional pack just adds files on top of the base image
  let initrd = base;
  if (extra) { const both = new Uint8Array(base.byteLength + extra.byteLength); both.set(new Uint8Array(base), 0); both.set(new Uint8Array(extra), base.byteLength); initrd = both.buffer; }
  // quick start: a snapshot of the booted machine (taken once, after the first boot) is restored instead of booting Linux again
  const snapKey = `snap:${assets.initrd}:${memoryMb}:${devpack ? 'dev' : 'base'}`;
  let initial = null;
  try { const packed = await kvGet(snapKey); if (packed) initial = await gunzip(packed); } catch { initial = null; await kvDel(snapKey).catch(() => {}); }
  const emu = new V86({
    ...(initial ? { initial_state: { buffer: initial } } : {}),
    wasm_fn: async imports => (await WebAssembly.instantiate(wasm, imports)).instance.exports,
    bios: { buffer: seabios }, vga_bios: { buffer: vgabios }, bzimage: { buffer: kernel }, initrd: { buffer: initrd },
    memory_size: memoryMb * 1024 * 1024, vga_memory_size: 2 * 1024 * 1024, filesystem: {},
    cmdline: 'console=ttyS0 rdinit=/init quiet', autostart: true, disable_keyboard: true, disable_mouse: true, disable_speaker: true,
  });
  let pending = [], scheduled = false;
  emu.add_listener('serial0-output-byte', byte => { pending.push(byte); if (!scheduled) { scheduled = true; setTimeout(() => { scheduled = false; const chunk = Uint8Array.from(pending); pending = []; onOutput(chunk); }, 8); } });
  await new Promise(resolve => emu.add_listener('emulator-ready', resolve));
  const api = makeApi(emu, snapKey);
  api.fromSnapshot = !!initial;
  if (initial) emu.serial0_send('\n');                      // the restored shell is idle at its prompt: ask for a fresh one so the page sees it
  return api;
}

function makeApi(emu, snapKey) {
  const send = text => { const bytes = enc.encode(text); emu.serial0_send(String.fromCharCode(...bytes)); };    // the UART takes bytes: UTF-8 input as latin-1 characters
  let restoring = false, saving = false;
  const read = async path => { try { return await emu.read_file(path); } catch { return null; } };
  const api = {
    send,
    /** Typed into the shell with a leading space (kept out of the history). */
    run(command) { send(` ${command}\n`); },
    read, write: (path, data) => emu.create_file(path, typeof data === 'string' ? enc.encode(data) : data),
    async text(path) { const bytes = await read(path); return bytes ? dec.decode(bytes) : ''; },
    /** Stores the booted (still pristine) machine so the next visit starts in ~2 s instead of booting Linux. */
    async makeSnapshot() {
      try {
        const keys = await kvKeys(); for (const k of keys) if (String(k).startsWith('snap:') && k !== snapKey) await kvDel(k);   // drop snapshots of older images
        await kvSet(snapKey, await gzip(await emu.save_state()));
      } catch { /* storage full or unsupported: the next start just boots normally */ }
    },
    /** Hands the user's saved files to the guest (it unpacks them with _hv_restore) and only then lets the page keep its saved copy up to date. */
    async restoreUserState() {
      const saved = await kvGet('state').catch(() => null);
      if (saved?.length) { await emu.create_file('/restore.tgz', saved); restoring = true; send(' _hv_restore\n'); }
      else saving = true;
    },
    finishRestore() { restoring = false; saving = true; },
    get restoring() { return restoring; },
    async saveNow() { if (!saving) return 0; const bytes = await read('/state.tgz'); if (bytes?.length) await kvSet('state', bytes); return bytes?.length || 0; },
    stop() { try { emu.stop(); } catch { /* already stopped */ } },
  };
  // keep the saved copy in this browser's storage once the guest has written a stable archive
  let last = '';
  const timer = setInterval(async () => {
    if (!saving) return;
    const bytes = await read('/state.tgz'); if (!bytes?.length) return;
    const stamp = `${bytes.length}:${bytes[bytes.length - 1]}:${bytes[Math.floor(bytes.length / 2)]}`;
    if (stamp === last) return; last = stamp;
    setTimeout(async () => { const again = await read('/state.tgz'); if (again && again.length === bytes.length) kvSet('state', again).catch(() => {}); }, 1500);
  }, 4000);
  api.dispose = () => clearInterval(timer);
  return api;
}
