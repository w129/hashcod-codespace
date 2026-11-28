// Herramientas del editor que viven en el núcleo diferido (components/code-editor/): formatear con Prettier (MIT), vista previa de
// Markdown con marked (MIT) saneada con DOMPurify (Apache-2.0/MPL-2.0) y ejecutar JavaScript en un worker aparte, con su consola.

// Prettier: cada lenguaje carga solo sus plugins (trozos aparte).
const FORMATTERS = {
  javascript: () => Promise.all([import('prettier/plugins/babel'), import('prettier/plugins/estree')]).then(p => ({ parser: 'babel', plugins: p })),
  react: () => Promise.all([import('prettier/plugins/babel'), import('prettier/plugins/estree')]).then(p => ({ parser: 'babel', plugins: p })),
  json: () => Promise.all([import('prettier/plugins/babel'), import('prettier/plugins/estree')]).then(p => ({ parser: 'json', plugins: p })),
  typescript: () => Promise.all([import('prettier/plugins/typescript'), import('prettier/plugins/estree')]).then(p => ({ parser: 'typescript', plugins: p })),
  css: () => import('prettier/plugins/postcss').then(p => ({ parser: 'css', plugins: [p] })),
  html: () => Promise.all([import('prettier/plugins/html'), import('prettier/plugins/postcss'), import('prettier/plugins/babel'), import('prettier/plugins/estree')]).then(p => ({ parser: 'html', plugins: p })),
  markdown: () => import('prettier/plugins/markdown').then(p => ({ parser: 'markdown', plugins: [p] })),
  yaml: () => import('prettier/plugins/yaml').then(p => ({ parser: 'yaml', plugins: [p] })),
  graphql: () => import('prettier/plugins/graphql').then(p => ({ parser: 'graphql', plugins: [p] })),
};
export const FORMAT_LANGS = Object.keys(FORMATTERS);

/** Devuelve el código formateado. langId: el lenguaje del archivo (code-editor/languages.js); tsx usa TypeScript. */
export async function formatCode(code, langId, filename = '') {
  const key = /\.tsx$/i.test(filename) ? 'typescript' : langId;
  if (!FORMATTERS[key]) throw new Error('Formatear está disponible para JavaScript, TypeScript, React, CSS, HTML, Markdown, JSON, YAML y GraphQL.');
  const [{ format }, cfg] = await Promise.all([import('prettier/standalone'), FORMATTERS[key]()]);
  try {
    return await format(code, { ...cfg, filepath: filename || undefined, printWidth: 100, singleQuote: false, proseWrap: 'preserve' });
  } catch (e) {
    const m = String(e?.message || e).split('\n')[0];
    const loc = e?.loc?.start ? ` (línea ${e.loc.start.line})` : '';
    throw new Error(`No se pudo formatear: el código tiene un error${loc}. ${m}`);
  }
}

/** Markdown → HTML saneado (sin scripts, sin manejadores, enlaces en pestaña nueva). */
export async function renderMarkdown(md) {
  const [{ marked }, { default: DOMPurify }] = await Promise.all([import('marked'), import('dompurify')]);
  const raw = await marked.parse(md, { gfm: true, breaks: false });
  // Sin manejadores en línea (on…=) antes de analizar el HTML: DOMPurify los quitaría igual, pero Chrome avisa una violación de la
  // CSP solo por verlos al analizar. DOMPurify sigue siendo quien sanea de verdad.
  const html = raw.replace(/<[^>]*>/g, tag => tag.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ''));
  const clean = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['style'] });
  const box = document.createElement('div');
  box.innerHTML = clean;
  box.querySelectorAll('a[href]').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer nofollow'; });
  return box.innerHTML;
}

/**
 * Ejecuta JavaScript en un worker aparte (sin acceso a la página, a las cookies del DOM ni a la red: fetch, XMLHttpRequest,
 * WebSocket e importScripts quedan anulados) y devuelve lo que escribió en la consola. Admite await en el nivel superior.
 * Se detiene a los timeoutMs. onLine({type, text, t}) recibe cada línea al momento.
 */
export function runJavaScript(code, { timeoutMs = 5000, onLine } = {}) {
  const prelude = `"use strict";
const __fmt = v => { if (typeof v === 'string') return v; if (v instanceof Error) return v.stack || String(v); try { return JSON.stringify(v, (k, x) => typeof x === 'bigint' ? x + 'n' : x === undefined ? '[undefined]' : x, 2) ?? String(v); } catch { return String(v); } };
const __send = (type, args) => postMessage({ type, text: args.map(__fmt).join(' ') });
console.log = (...a) => __send('log', a); console.info = (...a) => __send('info', a); console.debug = (...a) => __send('log', a);
console.warn = (...a) => __send('warn', a); console.error = (...a) => __send('error', a); console.table = (...a) => __send('log', a);
for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel']) { try { Object.defineProperty(self, k, { value: undefined, configurable: false }); } catch {} }
`;
  const body = `${prelude}\n(async () => {\n${code}\n})().then(() => postMessage({ type: 'done' }), e => postMessage({ type: 'error', text: __fmt(e), done: true }));\n`;
  const url = URL.createObjectURL(new Blob([body], { type: 'text/javascript' }));
  const started = performance.now(), lines = [];
  return new Promise(resolve => {
    let worker;
    const finish = status => { clearTimeout(timer); worker?.terminate(); URL.revokeObjectURL(url); resolve({ status, lines, ms: Math.round(performance.now() - started) }); };
    const push = (type, text) => { const line = { type, text, t: Math.round(performance.now() - started) }; lines.push(line); onLine?.(line); };
    const timer = setTimeout(() => { push('error', `Se detuvo: tardó más de ${timeoutMs / 1000} s (¿un bucle infinito?).`); finish('timeout'); }, timeoutMs);
    try { worker = new Worker(url); } catch (e) { push('error', 'Este navegador no permitió ejecutar el código: ' + e.message); finish('error'); return; }
    worker.onmessage = e => {
      const m = e.data || {};
      if (m.type === 'done') finish('ok');
      else { push(m.type, m.text); if (m.done) finish('error'); }
    };
    // Errores de sintaxis (no llega a correr): el mensaje del navegador, con su línea dentro del archivo.
    worker.onerror = e => { e.preventDefault(); push('error', `${e.message || 'Error'}${e.lineno ? ` (línea ${Math.max(1, e.lineno - prelude.split('\n').length - 1)})` : ''}`); finish('error'); };
  });
}
