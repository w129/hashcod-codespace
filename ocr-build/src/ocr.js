import { createWorker, OEM } from 'tesseract.js';

// Tesseract (Apache-2.0, https://github.com/tesseract-ocr/tesseract) compiled to WebAssembly by tesseract.js-core, running in a Web Worker in the user's own browser.
// The engine, the worker and the language models are static files of this app (nothing is fetched from a CDN, nothing leaves the browser).
const ASSETS = typeof __OCR_ASSETS__ === 'string' ? __OCR_ASSETS__ : '/apps/ocr/assets/tesseract/';
export const LANGS = Object.freeze([
  { code: 'spa', name: 'Español' }, { code: 'eng', name: 'Inglés' }, { code: 'fra', name: 'Francés' }, { code: 'deu', name: 'Alemán' }, { code: 'por', name: 'Portugués' }, { code: 'ita', name: 'Italiano' },
  { code: 'ell', name: 'Griego' }, { code: 'rus', name: 'Ruso' }, { code: 'ukr', name: 'Ucraniano' },
  { code: 'chi_sim', name: 'Chino simplificado' }, { code: 'chi_tra', name: 'Chino tradicional' }, { code: 'jpn', name: 'Japonés' }, { code: 'kor', name: 'Coreano' }, { code: 'ara', name: 'Árabe' },
]);
const STATUS = { 'loading tesseract core': 'Cargando el motor', 'initializing tesseract': 'Iniciando el motor', 'loading language traineddata': 'Cargando el idioma', 'initializing api': 'Preparando', 'recognizing text': 'Reconociendo el texto' };

function absolute(path) { return new URL(path, location.href).href; }

/** Flattens Tesseract's blocks → paragraphs → lines → words into plain word boxes (image pixels). */
export function wordsOf(blocks) {
  const words = [];
  for (const b of blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) for (const w of l.words ?? []) {
    if (w.text && w.text.trim() && w.bbox) words.push({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, confidence: w.confidence ?? 0, line: l.bbox ? l.bbox.y0 : w.bbox.y0 });
  }
  return words;
}

/**
 * Recognises `total` pages one after another; `getPng(i)` returns (a promise of) the PNG Blob of page i, so only one page is in memory at a time.
 * `onProgress({ page, pages, status, fraction })`. Resolves to [{ text, words, confidence }]. `signal` aborts (the worker is terminated).
 */
export async function recognize(total, getPng, { langs = ['spa'], onProgress = () => {}, signal } = {}) {
  const pages = { length: total };
  let index = 0;
  const worker = await createWorker(langs.join('+'), OEM.LSTM_ONLY, {
    workerPath: absolute(ASSETS + 'worker.min.js'), corePath: absolute(ASSETS + 'core/'), langPath: absolute(ASSETS + 'lang/'),
    gzip: true, workerBlobURL: false, cacheMethod: 'none',
    logger: m => {
      if (!m || typeof m.progress !== 'number') return;
      const fraction = m.status === 'recognizing text' ? (index + m.progress) / pages.length : index / pages.length;
      onProgress({ page: index + 1, pages: pages.length, status: STATUS[m.status] ?? 'Trabajando', fraction: Math.min(1, fraction) });
    },
  });
  const stop = () => { worker.terminate().catch(() => {}); };
  signal?.addEventListener('abort', stop, { once: true });
  const results = [];
  try {
    for (; index < pages.length; index++) {
      if (signal?.aborted) throw Object.assign(new Error('Cancelado'), { name: 'AbortError' });
      onProgress({ page: index + 1, pages: pages.length, status: STATUS['recognizing text'], fraction: index / pages.length });
      const png = await getPng(index);
      const { data } = await worker.recognize(png, {}, { text: true, blocks: true });
      results.push({ text: (data.text || '').replace(/\s+$/g, ''), words: wordsOf(data.blocks), confidence: Math.round(data.confidence ?? 0) });
    }
    onProgress({ page: pages.length, pages: pages.length, status: 'Listo', fraction: 1 });
    return results;
  } catch (error) {
    if (signal?.aborted) throw Object.assign(new Error('Cancelado'), { name: 'AbortError' });
    throw error;
  } finally { signal?.removeEventListener('abort', stop); await worker.terminate().catch(() => {}); }
}
