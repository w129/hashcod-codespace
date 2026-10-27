import { tokenizeMarkdownSource } from './markdown-highlight-engine.js';
self.onmessage = event => {
  const { id, text, language } = event.data || {};
  if (!Number.isSafeInteger(id) || id < 0) return;
  try { self.postMessage({ id, ...tokenizeMarkdownSource(text, language) }); }
  catch { self.postMessage({ id, error: 'No se pudo preparar el resaltado.' }); }
};
