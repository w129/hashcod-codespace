import { renderTraceBlocks } from './trace-render';
import { decorateCodeBlocks } from './code-language-headers';
import { decorateRepoCards } from './repo-card.mjs';
import { decorateDiagrams } from './hfm-diagram.mjs';
import { readFrontMatter, titleIconSvg } from './title-icons.mjs';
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

// Una instancia propia de marked con lo que entiende el editor: «==resaltado==» → <mark> y casillas de tarea que se pueden marcar.
let mdParser = null;
async function parser() {
  if (mdParser) return mdParser;
  const { Marked } = await import('marked');
  mdParser = new Marked({ gfm: true, breaks: false }, {
    extensions: [{
      name: 'mark', level: 'inline',
      start: src => src.indexOf('=='),
      tokenizer(src) {
        const m = /^==(?=[^\s=])([\s\S]*?[^\s=])==(?!=)/.exec(src);
        return m ? { type: 'mark', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) } : undefined;
      },
      renderer(token) { return `<mark>${this.parser.parseInline(token.tokens)}</mark>`; },
    }],
    renderer: { checkbox: ({ checked }) => `<span class="hce-md-task-src"${checked ? ' data-checked="1"' : ''}></span>` },
  });
  return mdParser;
}

/** La cabecera YAML como tabla (clave arriba, valor abajo, como GitHub); si no es «clave: valor» simple, como bloque de código. */
function frontMatter(yaml) {
  // El icono del título («icon» / «icon-color») no es una columna de datos: va fuera de la tabla, al final de la fila del título.
  const fmInfo = readFrontMatter(`---\n${yaml}\n---`);
  const pairs = [];
  let simple = true;
  for (const line of yaml.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const m = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line);
    if (m && /^icon(-color|-size)?$/i.test(m[1])) continue;
    if (m) pairs.push([m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')]);
    else if (pairs.length && /^\s+\S/.test(line)) pairs[pairs.length - 1][1] += ` ${line.trim().replace(/^-\s+/, '· ')}`;
    else simple = false;
  }
  const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  if (!simple || !pairs.length) { const pre = el('pre', undefined, 'hce-md-frontmatter-raw'); pre.append(el('code', yaml)); return pre; }
  const table = el('table', undefined, 'hce-md-frontmatter'), head = el('tr'), body = el('tr');
  for (const [k, v] of pairs) { head.append(el('th', k)); body.append(el('td', v)); }
  if (fmInfo?.icon && fmInfo.title) {
    // Una celda más, vacía y sin borde, en la fila del título: de ahí toma su altura el icono, que se ancla al borde derecho de la
    // vista previa (al final de esa fila, fuera de la tabla) y queda centrado con ella aunque el texto ocupe varias líneas.
    const th = el('th', undefined, 'hce-md-fm-iconcell'), td = el('td', undefined, 'hce-md-fm-iconcell'), icon = el('span', undefined, 'hce-md-title-icon');
    th.setAttribute('aria-hidden', 'true');
    icon.dataset.icon = fmInfo.icon;
    icon.title = 'Icono del título';
    icon.dataset.size = String(fmInfo.size);
    icon.append(titleIconSvg(document, fmInfo.icon, fmInfo.color, fmInfo.size));
    td.append(icon); head.append(th); body.append(td);
  }
  table.append(el('thead'), el('tbody'));
  table.tHead.append(head); table.tBodies[0].append(body);
  if (!(fmInfo?.icon && fmInfo.title)) return table;
  const wrap = el('div', undefined, 'hce-md-fm');
  wrap.setAttribute('style', `--hce-ti-size:${fmInfo.size}px`);
  wrap.append(table);
  return wrap;
}

const ALERTS = { NOTE: 'Nota', TIP: 'Consejo', IMPORTANT: 'Importante', WARNING: 'Advertencia', CAUTION: 'Precaución' };

/**
 * Markdown → HTML saneado (sin scripts, sin manejadores, enlaces externos en pestaña nueva). Además, como en GitHub: anclas en los
 * títulos (las del índice que inserta el editor), avisos «> [!NOTE]» y casillas de tarea (data-task = su orden en el documento).
 */
export async function renderMarkdown(md, {readOnly=false} = {}) {
  const [md2, { default: DOMPurify }, { slugger }] = await Promise.all([parser(), import('dompurify'), import('./md-slug.js')]);
  // Cabecera YAML («---» al principio, como en las skills y en muchos README): GitHub la muestra como tabla, no como título.
  const fm = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(md);
  if (fm) md = md.slice(fm[0].length);
  const raw = await md2.parse(md);
  // Sin manejadores en línea (on…=) antes de analizar el HTML: DOMPurify los quitaría igual, pero Chrome avisa una violación de la
  // CSP solo por verlos al analizar. DOMPurify sigue siendo quien sanea de verdad.
  const html = raw.replace(/<[^>]*>/g, tag => tag.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ''));
  const clean = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['style', 'id', 'name'] });
  const box = document.createElement('div');
  box.innerHTML = clean;
  box.querySelectorAll('a[href]').forEach(a => {
    if (a.getAttribute('href').startsWith('#')) return;
    a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
  });
  if(readOnly){
    // Strip user-supplied control markers before trusted Trace controls are constructed.
    box.querySelectorAll('[data-trace-action],[data-trace-id],[data-trace-block]').forEach(node=>{for(const attr of ['data-trace-action','data-trace-id','data-trace-block'])node.removeAttribute(attr);});
  }
  if (fm) box.prepend(frontMatter(fm[1]));
  const slug = slugger();
  box.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach(h => { h.id = `hce-md-${slug(h.textContent)}`; });
  box.querySelectorAll('blockquote').forEach(q => {
    const p = q.firstElementChild, first = p?.firstChild;
    const m = first?.nodeType === 3 && /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(first.textContent);
    if (!m) return;
    const type = m[1].toUpperCase();
    first.textContent = first.textContent.slice(m[0].length);
    if (p.firstChild?.nodeName === 'BR') p.firstChild.remove();
    if (!p.textContent.trim() && !p.querySelector('img')) p.remove();
    const title = document.createElement('p');
    title.className = 'hce-md-alert-title'; title.textContent = ALERTS[type];
    q.className = `hce-md-alert is-${type.toLowerCase()}`;
    q.prepend(title);
  });
  [...box.querySelectorAll('.hce-md-task-src')].forEach((s, i) => {
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.className = 'hce-md-task'; cb.dataset.task = String(i); cb.checked = s.hasAttribute('data-checked');
    if (cb.checked) cb.setAttribute('checked', ''); // el atributo: el HTML se pasa como texto y la propiedad sola se perdería
    if(readOnly)cb.disabled=true;
    cb.setAttribute('aria-label', cb.checked ? 'Tarea hecha: desmarcar' : 'Tarea pendiente: marcar');
    s.closest('li')?.classList.add('hce-md-task-item');
    s.replaceWith(cb);
  });
  renderTraceBlocks(box, md2, (html, options) => DOMPurify.sanitize(html, options), {readOnly});
  decorateCodeBlocks(box);
  // Trusted selectors are generated only after sanitization.
  box.querySelectorAll('[data-hfm-diagram-source],[data-hfm-diagram-action],[data-hfm-node]').forEach(n=>{for(const a of ['data-hfm-diagram-source','data-hfm-diagram-action','data-hfm-node'])n.removeAttribute(a);});
  decorateDiagrams(box,{readOnly});
  await decorateRepoCards(box);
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
