import { PGlite } from '@electric-sql/pglite';
import { worker } from '@electric-sql/pglite/worker';

const assets = '/components/markdown/';
async function resource(name) {
  const response = await fetch(`${assets}${name}?v=2`, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('No se pudo cargar el motor local de Markdown.');
  return response;
}

worker({
  async init(options) {
    const [wasm, initdb, bundle] = await Promise.all([
      resource('pglite.wasm').then(response => response.arrayBuffer()).then(bytes => WebAssembly.compile(bytes)),
      resource('initdb.wasm').then(response => response.arrayBuffer()).then(bytes => WebAssembly.compile(bytes)),
      resource('pglite.data').then(response => response.blob()),
    ]);
    return new PGlite({
      ...options,
      relaxedDurability: false,
      pgliteWasmModule: wasm,
      initdbWasmModule: initdb,
      fsBundle: bundle,
      extensions: {
        vector: {
          name: 'vector',
          async setup(_pg, emscriptenOpts) {
            return { emscriptenOpts, bundlePath: new URL(`${assets}vector.tar.gz?v=2`, self.location.origin) };
          },
        },
      },
    });
  },
});
