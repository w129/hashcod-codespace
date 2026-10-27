export { HIGHLIGHT_LANGUAGES, normalizeHighlightLanguage } from './markdown-highlight-languages.js';
import { normalizeHighlightLanguage } from './markdown-highlight-languages.js';

let nextId = 0;
const active = new Set();
const fallback = text => ({ engine: 'plain', segments: [{ text, types: [] }], truncated: true });
const abortError = () => Object.assign(new Error('Resaltado cancelado.'), { name: 'AbortError' });

export function highlightSource(text, language = 'markdown', { signal } = {}) {
  if (typeof text !== 'string' || text.length > 1024 * 1024 || new TextEncoder().encode(text).length > 1024 * 1024) return Promise.reject(new Error('El resaltado admite hasta 1 MiB.'));
  if (signal?.aborted) return Promise.reject(abortError());
  if (!globalThis.Worker) return Promise.resolve({ engine: 'plain', segments: [{ text, types: [] }], truncated: false });
  while (active.size >= 3) active.values().next().value.cancel();
  return new Promise((resolve, reject) => {
    let worker, timer, done = false;
    const id = nextId++;
    const request = { cancel: () => finish(false, abortError()) };
    function finish(ok, value) {
      if (done) return;
      done = true; clearTimeout(timer); signal?.removeEventListener('abort', request.cancel); active.delete(request); worker?.terminate();
      (ok ? resolve : reject)(value);
    }
    try {
      worker = new Worker('/components/markdown/markdown-highlight-worker.js?v=1', { type: 'module', name: 'hashcod-markdown-highlight' });
      active.add(request); signal?.addEventListener('abort', request.cancel, { once: true });
      timer = setTimeout(() => finish(true, fallback(text)), 1500);
      worker.onerror = () => finish(true, fallback(text));
      worker.onmessage = event => {
        const data = event.data;
        if (!data || data.id !== id || !['prism', 'rainbow', 'plain'].includes(data.engine) || !Array.isArray(data.segments) || data.segments.length > 12000) return finish(true, fallback(text));
        let total = 0;
        for (const part of data.segments) {
          if (!part || typeof part.text !== 'string' || !Array.isArray(part.types) || part.types.length > 8 || part.types.some(type => typeof type !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/i.test(type))) return finish(true, fallback(text));
          total += part.text.length; if (total > text.length) return finish(true, fallback(text));
        }
        if (data.segments.map(part => part.text).join('') !== text) return finish(true, fallback(text));
        finish(true, { engine: data.engine, segments: data.segments, truncated: Boolean(data.truncated) });
      };
      worker.postMessage({ id, text, language: normalizeHighlightLanguage(language) });
    } catch { finish(true, fallback(text)); }
  });
}
