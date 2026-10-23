// JS side of the data-structure engine: gods-vm/main.go, the REAL github.com/emirpasic/gods/v2 (BSD-2-Clause)
// stack/queue/list/set/map/binary-heap types, compiled with GOOS=js GOARCH=wasm. __GODSVM_WASM_URL__ and
// __WASM_EXEC_JS_URL__ are injected at build time (build.mjs) with the real, content-hashed asset URLs.
//
// wasm_exec.js (the Go runtime's own glue, vendored verbatim) is fetched and evaluated LAZILY here, the
// first time `dsEval` actually runs — never as an eager <script> tag in index.html. It polyfills
// globalThis.process, which trips a dormant `typeof process !== 'undefined'` branch inside v86 (bundled
// into this same app.js for the bash tool) that calls `global.setImmediate`, undefined in a browser. By the
// time anyone calls ds_eval, v86 has long since finished that check at its own module init, so this never
// collides with it.
const WASM_URL = typeof __GODSVM_WASM_URL__ !== 'undefined' ? __GODSVM_WASM_URL__ : '';
const WASM_EXEC_URL = typeof __WASM_EXEC_JS_URL__ !== 'undefined' ? __WASM_EXEC_JS_URL__ : '';

let readyPromise = null;
async function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      if (typeof window.Go !== 'function') {
        // A dynamically inserted <script src> (same-origin), not fetch+eval: the CSP's script-src allows
        // 'self' but not 'unsafe-eval', and wasm_exec.js is a plain script (not an ES module) that defines
        // globalThis.Go as a side effect.
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = WASM_EXEC_URL;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error('No se pudo cargar el runtime de Go.'));
          document.head.appendChild(script);
        });
        if (typeof window.Go !== 'function') throw new Error('wasm_exec.js no definió window.Go.');
      }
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
