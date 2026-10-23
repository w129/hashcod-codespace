// JS side of the stack machine (stack-vm/vm.c, compiled to stack-vm/vm.wasm, a Forth-like interpreter with
// no dependency on the VM or on any provider — it runs synchronously in this page). __STACKVM_WASM_URL__ is
// injected at build time (build.mjs) with the asset's real, content-hashed URL.
const WASM_URL = typeof __STACKVM_WASM_URL__ !== 'undefined' ? __STACKVM_WASM_URL__ : '';
const IN_PTR = 0, IN_CAP = 8192, OUT_PTR = 8192, OUT_CAP = 8192;

let instancePromise = null;
async function instance() {
  if (!instancePromise) {
    instancePromise = fetch(WASM_URL, { credentials: 'same-origin' })
      .then(r => { if (!r.ok) throw new Error(`No se pudo cargar la VM de pilas (${r.status}).`); return r.arrayBuffer(); })
      .then(bytes => WebAssembly.instantiate(bytes, {}))
      .then(({ instance: i }) => i)
      .catch(e => { instancePromise = null; throw e; });
  }
  return instancePromise;
}

/** Runs a Forth-like program and returns its printed output (or throws on a program too large for the fixed input buffer). */
export async function stackEval(program) {
  const i = await instance();
  const bytes = new TextEncoder().encode(String(program ?? ''));
  if (bytes.length > IN_CAP) throw new Error(`Programa demasiado largo (máx ${IN_CAP} bytes).`);
  const mem = new Uint8Array(i.exports.memory.buffer);
  mem.set(bytes, IN_PTR);
  const outLen = i.exports.run(IN_PTR, bytes.length, OUT_PTR, OUT_CAP);
  const out = new Uint8Array(i.exports.memory.buffer, OUT_PTR, outLen);
  return new TextDecoder().decode(out);
}
