// JS side of the data-structure engine: gods-vm/main.go, the REAL github.com/emirpasic/gods/v2 (BSD-2-Clause)
// stack/queue/list/set/map/binary-heap types, compiled with GOOS=js GOARCH=wasm. The Go runtime's own glue
// (gods-vm/wasm_exec.js, vendored verbatim) is loaded as a plain <script> in index.html, before this bundle,
// so `Go` is already a global by the time this module runs. __GODSVM_WASM_URL__ is injected at build time
// (build.mjs) with gods.wasm's real, content-hashed URL.
const WASM_URL = typeof __GODSVM_WASM_URL__ !== 'undefined' ? __GODSVM_WASM_URL__ : '';

let readyPromise = null;
async function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      if (typeof window.Go !== 'function') throw new Error('wasm_exec.js no cargó (falta el runtime de Go).');
      const response = await fetch(WASM_URL, { credentials: 'same-origin' });
      if (!response.ok) throw new Error(`No se pudo cargar la VM de estructuras de datos (${response.status}).`);
      const go = new window.Go();
      const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), go.importObject);
      go.run(instance); // never resolves: main.go blocks forever in `select {}` to keep godsEval registered
      for (let i = 0; i < 200 && typeof window.godsEval !== 'function'; i++) await new Promise(r => setTimeout(r, 10));
      if (typeof window.godsEval !== 'function') throw new Error('El programa de Go no registró godsEval a tiempo.');
    })().catch(e => { readyPromise = null; throw e; });
  }
  return readyPromise;
}

/** Runs a data-structure script (one command per line: stack/queue/list/set/map/heap) and returns its printed output. */
export async function dsEval(script) {
  await ready();
  return window.godsEval(String(script ?? ''));
}
