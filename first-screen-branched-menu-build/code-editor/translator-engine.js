// El motor del traductor (español → inglés): Bergamot, el de Firefox Translations (Mozilla, MPL-2.0), en un Web Worker con WASM.
// Todo lo sirve la plataforma (components/translator/, ver build-translator.mjs): el código, el registro y el modelo, que el
// navegador comprueba con su huella SHA-256 (integridad de subrecursos) antes de usarlo. El texto nunca sale del navegador.
// Se carga solo al encender el botón (unos 22 MB la primera vez; después, de la caché del navegador).
const BASE = '/components/translator/';
let engine = null;

/** Carga el motor y el modelo una sola vez; si falla, el siguiente intento empieza de cero. */
export function loadTranslator() {
  if (!engine) {
    engine = (async () => {
      if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') throw new Error('Este navegador no puede ejecutar el traductor (necesita Web Workers y WebAssembly).');
      const url = BASE + 'translator.js';
      const mod = await import(/* @vite-ignore */ url);
      // onerror va aparte: Bergamot 0.4.9 manda sus opciones al worker y una función no se puede clonar.
      const t = new mod.BatchTranslator({ registryUrl: BASE + 'registry.json', pivotLanguage: null, workers: 1, batchSize: 4, cacheSize: 4096, downloadTimeout: 300000 });
      let fail;
      const failed = new Promise((_, reject) => { fail = reject; });
      failed.catch(() => {}); // sin «rechazo no atendido» si el fallo llega cuando la carrera ya terminó
      t.onerror = err => { console.warn('Traductor:', err?.message || err); fail(err instanceof Error ? err : new Error(String(err?.message || err))); };
      // la primera frase descarga y prepara el modelo; si algo falla (worker, WASM, modelo), se sabe aquí y no a mitad de la escritura
      await Promise.race([t.translate({ from: 'es', to: 'en', text: 'Hola.', html: false }), failed]);
      t.onerror = err => console.warn('Traductor:', err?.message || err);
      return t;
    })();
    engine.catch(() => { engine = null; });
  }
  return engine;
}

/** Traduce HTML (con las piezas protegidas como etiquetas) de español a inglés. */
export async function translateHtml(html) {
  const t = await loadTranslator();
  const res = await t.translate({ from: 'es', to: 'en', text: html, html: true });
  return res.target.text;
}
