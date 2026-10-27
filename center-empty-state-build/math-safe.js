import katex from 'katex';

export const MAX_FORMULA_BYTES = 8192;
const unsafeCommands = /\\(?:href|url|includegraphics|htmlClass|htmlId|htmlStyle|htmlData|html@mathml|def|gdef|edef|xdef|newcommand|renewcommand|providecommand|let|futurelet|csname|input|include|write|require)\b/i;
const cache = new Map();
export function renderMathMarkup(value, displayMode = false, output = 'htmlAndMathml') {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || new TextEncoder().encode(value).length > MAX_FORMULA_BYTES) throw new Error('Escribe una fórmula de hasta 8 KB.');
  if (unsafeCommands.test(value)) throw new Error('La fórmula contiene una extensión no permitida. Usa notación matemática sin enlaces, HTML ni macros personalizadas.');
  if (!['htmlAndMathml', 'mathml', 'html'].includes(output)) throw new Error('El formato matemático no es válido.');
  const key = `${output}:${displayMode ? 1 : 0}:${value}`;
  if (cache.has(key)) { const entry = cache.get(key); cache.delete(key); cache.set(key, entry); if (entry.error) throw new Error(entry.error); return entry.html; }
  let entry;
  try {
    const html = katex.renderToString(value, { displayMode: Boolean(displayMode), output, throwOnError: true, trust: false, strict: 'ignore', maxExpand: 100, maxSize: 20, globalGroup: false, macros: Object.create(null) });
    if (new TextEncoder().encode(html).length > 65536 || (html.match(/<[a-z][\w:-]*(?:\s|>)/gi) || []).length > 4000) entry = { error: 'La fórmula es demasiado compleja para la vista previa. Divídela en partes.' };
    else entry = { html };
  } catch { entry = { error: 'No se pudo interpretar la fórmula. Revisa las llaves, comandos y delimitadores.' }; }
  cache.set(key, entry); while (cache.size > 12) cache.delete(cache.keys().next().value);
  if (entry.error) throw new Error(entry.error);
  return entry.html;
}

// Math node values are rendered through React components after the normal sanitizer.
export function remarkBoundedMath() {
  return tree => {
    const pending = [tree], parents = []; let count = 0, bytes = 0, htmlBytes = 0, visited = 0, limitShown = false;
    while (pending.length && visited++ < 100000) {
      const node = pending.pop();
      if (node.type === 'code' && /^math-(?:inline|display|literal)$/i.test(/^([\w-]+)/.exec(node.lang || '')?.[1] || '')) {
        node.lang = 'text';
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, className: ['language-text'] } };
      }
      if (node.type === 'math' || node.type === 'inlineMath') {
        const size = new TextEncoder().encode(node.value || '').length;
        let allowed = count < 100 && size <= MAX_FORMULA_BYTES && bytes + size <= 32768;
        if (allowed) { try { const html = renderMathMarkup(node.value || '', node.type === 'math'); const length = new TextEncoder().encode(html).length; if (htmlBytes + length > 262144) allowed = false; else htmlBytes += length; } catch {} }
        count++; bytes += size;
        if (!allowed && limitShown) { const fence = node.type === 'math' ? '$$' : '$'; node.type = 'text'; node.value = `${fence}${node.value || ''}${fence}`; delete node.data; }
        else { const kind = allowed ? node.type === 'math' ? 'display' : 'inline' : 'literal'; if (!allowed) limitShown = true; node.data = { hName: 'code', hProperties: { className: [`language-math-${kind}`], dataMathKind: kind }, hChildren: [{ type: 'text', value: node.value || '' }] }; }
      }
      if (Array.isArray(node.children)) { parents.push(node); for (let index = node.children.length - 1; index >= 0; index--) pending.push(node.children[index]); }
    }
    for (const parent of parents) { const compact = []; for (const child of parent.children) { const previous = compact[compact.length - 1]; if (child.type === 'text' && previous?.type === 'text') previous.value += child.value; else compact.push(child); } parent.children = compact; }
  };
}
