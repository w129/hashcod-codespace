// The Linux VM (v86 emulator) that runs OpenCode's agent tools. Vendored from bash-vm-build/src/vm.js
// (same repository) with one change: assets are discovered at RUNTIME from /apps/bash/manifest.json instead
// of being baked in at build time, so this app reuses the EXACT SAME already-built, already-cached boot
// image that Hashcod Bash serves — no second copy of the kernel/rootfs is shipped or downloaded.
import { V86 } from 'v86/build/libv86.mjs';

const enc = new TextEncoder(), dec = new TextDecoder();
const DB = 'hashcod-opencode-vm', STORE = 'kv';
const idb = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
async function db() { const open = indexedDB.open(DB, 1); open.onupgradeneeded = () => open.result.createObjectStore(STORE); return idb(open); }
async function kvGet(key) { const d = await db(); try { return await idb(d.transaction(STORE).objectStore(STORE).get(key)); } finally { d.close(); } }
async function kvSet(key, value) { const d = await db(); try { await idb(d.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key)); } finally { d.close(); } }
async function kvKeys() { const d = await db(); try { return await idb(d.transaction(STORE).objectStore(STORE).getAllKeys()); } finally { d.close(); } }
async function kvDel(key) { const d = await db(); try { await idb(d.transaction(STORE, 'readwrite').objectStore(STORE).delete(key)); } finally { d.close(); } }
const gzip = async buffer => new Response(new Blob([buffer]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
const gunzip = async buffer => new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

async function fetchBytes(url, onProgress) {
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`No se pudo descargar ${url.split('/').pop()} (${response.status}).`);
  const total = Number(response.headers.get('content-length')) || 0, reader = response.body.getReader(), chunks = [];
  let loaded = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); loaded += value.length; onProgress?.(loaded, total); }
  const out = new Uint8Array(loaded); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; }
  return out.buffer;
}

/** Reads /apps/bash/manifest.json: {warm: [wasm, seabios, vgabios, kernel, initrd]} (exact order build.mjs writes it in). */
export async function bashAssets() {
  const response = await fetch('/apps/bash/manifest.json', { credentials: 'same-origin' });
  if (!response.ok) throw new Error('Hashcod Bash no está compilado en este servidor (necesario para los comandos de OpenCode).');
  const manifest = await response.json();
  const [wasm, seabios, vgabios, kernel, initrd] = manifest.warm || [];
  if (!wasm || !seabios || !vgabios || !kernel || !initrd) throw new Error('El manifiesto de Hashcod Bash no tiene los 5 archivos esperados.');
  return { wasm, seabios, vgabios, kernel, initrd };
}

export async function startVm(assets, { onOutput, onProgress, memoryMb = 256 } = {}) {
  if (typeof WebAssembly !== 'object') throw new Error('Este navegador no admite WebAssembly.');
  const sizes = new Map(), report = name => (loaded, total) => { sizes.set(name, [loaded, total]); let l = 0, t = 0; for (const [a, b] of sizes.values()) { l += a; t += b || a; } onProgress?.(l, t); };
  const [wasm, seabios, vgabios, kernel, initrd] = await Promise.all([
    fetchBytes(assets.wasm, report('wasm')), fetchBytes(assets.seabios, report('seabios')), fetchBytes(assets.vgabios, report('vgabios')),
    fetchBytes(assets.kernel, report('kernel')), fetchBytes(assets.initrd, report('initrd'))]);
  const snapKey = `snap:${assets.initrd}:${memoryMb}`;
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
  if (initial) emu.serial0_send('\n');
  return api;
}

function makeApi(emu, snapKey) {
  const send = text => { const bytes = enc.encode(text); emu.serial0_send(String.fromCharCode(...bytes)); };
  const read = async path => { try { return await emu.read_file(path); } catch { return null; } };
  return {
    send,
    run(command) { send(` ${command}\n`); },
    read, write: (path, data) => emu.create_file(path, typeof data === 'string' ? enc.encode(data) : data),
    async text(path) { const bytes = await read(path); return bytes ? dec.decode(bytes) : ''; },
    async makeSnapshot() {
      try {
        const keys = await kvKeys(); for (const k of keys) if (String(k).startsWith('snap:') && k !== snapKey) await kvDel(k);
        await kvSet(snapKey, await gzip(await emu.save_state()));
      } catch { /* storage full or unsupported: next start just boots normally */ }
    },
    stop() { try { emu.stop(); } catch { /* already stopped */ } },
  };
}
