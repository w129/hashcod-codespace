import { MODERN_LANGUAGES } from './hatch-modern-languages.js';
// Draft-code routing, not a compiler: ambiguous syntax always requires an explicit editor choice.
export const CONDAT_MAX_CODE_BYTES = 64 * 1024;
export const CONDAT_MAX_SOURCE_LENGTH = CONDAT_MAX_CODE_BYTES + 1024;
export const CONDAT_LANGUAGES = Object.freeze([
  ['tsx', 'TSX / TypeScript / JSX'], ['javascript', 'JavaScript'], ['java', 'Java'],
  ['css', 'CSS'], ['html', 'HTML'], ['python', 'Python'],
  ...MODERN_LANGUAGES.map(({ id, label }) => [id, label]),
].map(([id, label]) => Object.freeze({ id, label })));

function fail(message) { throw new Error(message); }
function choices(ids) { return Object.freeze(CONDAT_LANGUAGES.filter(item => ids.includes(item.id))); }
function result(code, language, ids, reason) { return Object.freeze({ code, language, candidates: choices(ids), reason }); }

// Keep newlines/positions but hide comments, quoted strings, templates and likely JS regex literals.
export function structuralCode(code, { splitFragments = false } = {}) {
  const out = code.split(''); let i = 0, lineStart = 0;
  const dialectAt = start => {
    let at = start; while (at < code.length && /\s/.test(code[at])) at++;
    let redAt = at + 3, moduleAt = at + 6;
    while (redAt < code.length && /\s/.test(code[redAt])) redAt++;
    while (moduleAt < code.length && /\s/.test(code[moduleAt])) moduleAt++;
    return { red: code.startsWith('Red', at) && code[redAt] === '[', austral: code.startsWith('module', at) && moduleAt > at + 6 && code.startsWith('body', moduleAt) };
  };
  let dialect = dialectAt(0);
  const hasNimCommentEnd = code.includes(']#');

  const blank = (start, end) => {
    for (let n = start; n < end; n++) {
      if (out[n] === '\n' || out[n] === '\r') lineStart = n + 1;
      else out[n] = ' ';
    }
  };
  while (i < code.length) {
    if (code[i] === '\n' || code[i] === '\r') { lineStart = ++i; continue; }
    const start = i;
    if (splitFragments && code[i] === ';' && /^[ \t]*$/.test(code.slice(lineStart, i))) {
      let end = i + 1; while (end < code.length && /[ \t\r]/.test(code[end])) end++;
      if (end === code.length || code[end] === '\n') { dialect = dialectAt(end); i++; continue; }
    }
    if (hasNimCommentEnd && code.startsWith('#[', i)) {
      let depth = 1; i += 2;
      while (i < code.length && depth) {
        if (hasNimCommentEnd && code.startsWith('#[', i)) { depth++; i += 2; }
        else if (code.startsWith(']#', i)) { depth--; i += 2; }
        else i++;
      }
      blank(start, i); continue;
    }
    if (dialect.red && code[i] === '{') {
      let depth = 1; i++;
      while (i < code.length && depth) {
        if (code[i] === '^') { i = Math.min(code.length, i + 2); continue; }
        if (code[i] === '{') depth++; else if (code[i] === '}') depth--;
        i++;
      }
      blank(start, i); continue;
    }
    if (dialect.red && code[i] === ';' || dialect.austral && code.startsWith('--', i)) {
      const end = code.indexOf('\n', i); i = end < 0 ? code.length : end; blank(start, i); continue;
    }
    if (code.startsWith('<!--', i)) {
      const end = code.indexOf('-->', i + 4); i = end < 0 ? code.length : end + 3; blank(start, i); continue;
    }
    if (code.startsWith('//', i)) {
      const end = code.indexOf('\n', i + 2); i = end < 0 ? code.length : end; blank(start, i); continue;
    }
    if (code.startsWith('/*', i)) {
      const end = code.indexOf('*/', i + 2); i = end < 0 ? code.length : end + 2; blank(start, i); continue;
    }
    if (code[i] === '#') {
      const line = code.slice(lineStart, i);
      const end = code.indexOf('\n', i + 1), lineEnd = end < 0 ? code.length : end;
      // CSS ID selectors remain structural; Python/shell comments disappear.
      const lineFragment = code.slice(i, lineEnd), brace = lineFragment.indexOf('{');
      const cssId = /^[ \t]*$/.test(line) && brace > 1 && /^#[A-Za-z_][\w\s.:#>[\]"'=-]*$/.test(lineFragment.slice(0, brace));
      let previousAt = i - 1; while (previousAt >= lineStart && /[ \t]/.test(code[previousAt])) previousAt--;
      const cssColor = code[previousAt] === ':' && /^#[\da-f]{3,8}\b/i.test(code.slice(i));
      if (!cssId && !cssColor) { i = lineEnd; blank(start, i); continue; }
    }
    const quote = code[i];
    if (quote === '"' || !dialect.red && (quote === "'" || quote === '`')) {
      const triple = quote !== '`' && code.slice(i, i + 3) === quote.repeat(3), delimiter = triple ? quote.repeat(3) : quote;
      i += delimiter.length;
      while (i < code.length) {
        if (code[i] === (dialect.red ? '^' : '\\')) { i = Math.min(code.length, i + 2); continue; }
        if (code.startsWith(delimiter, i)) { i += delimiter.length; break; }
        i++;
      }
      blank(start, Math.min(i, code.length)); continue;
    }
    if (quote === '/') {
      let previousAt = i - 1; while (previousAt >= 0 && /\s/.test(code[previousAt])) previousAt--;
      const previous = code[previousAt] || '', before = code.slice(Math.max(0, previousAt - 7), previousAt + 1);
      if (!previous || /[=(:,[!&|?;{}]/.test(previous) || /\b(?:return|yield|case)$/.test(before)) {
        let n = i + 1, characterClass = false, closed = false;
        while (n < code.length && code[n] !== '\n' && code[n] !== '\r') {
          if (code[n] === '\\') { n += 2; continue; }
          if (code[n] === '[') characterClass = true;
          if (code[n] === ']') characterClass = false;
          if (code[n] === '/' && !characterClass) { n++; closed = true; break; }
          n++;
        }
        if (closed) { while (/[a-z]/i.test(code[n] || '')) n++; i = n; blank(start, i); continue; }
      }
    }
    i++;
  }
  return out.join('');
}


// Match argument boundaries once: repeated incomplete signatures must not rescan the tail.
function parameterEvidence(clean) {
  const closes = new Int32Array(clean.length).fill(-1), stack = [];
  for (let at = 0; at < clean.length; at++) {
    if (clean[at] === '(') stack.push(at);
    else if (clean[at] === ')' && stack.length) closes[stack.pop()] = at;
  }
  const typed = new Uint32Array(clean.length + 1);
  for (const match of clean.matchAll(/\b[A-Za-z_$][\w$]*[ \t]*:[ \t]*[A-Za-z_$]/g)) typed[match.index + 1] = 1;
  for (let at = 1; at < typed.length; at++) typed[at] += typed[at - 1];
  let typedFunction = false, javaMethod = false, cMain = false, goReceiver = false;
  for (const match of clean.matchAll(/\bfunction\s+\w+\s*\(/g)) {
    const open = match.index + match[0].length - 1, end = closes[open] < 0 ? clean.length : closes[open];
    if (typed[end] > typed[open + 1]) { typedFunction = true; break; }
  }
  for (const match of clean.matchAll(/\b(?:void|int|boolean|String|double)\s+\w+\s*\(/g)) {
    const close = closes[match.index + match[0].length - 1];
    if (close < 0) continue;
    let after = close + 1; while (after < clean.length && /\s/.test(clean[after])) after++;
    if (clean[after] === '{') { javaMethod = true; break; }
  }
  for (const match of clean.matchAll(/^[ \t]*(?:int|void)\s+main\s*\(/gm)) {
    const close = closes[match.index + match[0].length - 1];
    if (close < 0) continue;
    let after = close + 1; while (after < clean.length && /\s/.test(clean[after])) after++;
    if (clean[after] === '{') { cMain = true; break; }
  }
  for (const match of clean.matchAll(/\bfunc\s*\(/g)) {
    const close = closes[match.index + match[0].length - 1];
    if (close >= 0 && /^\s*\w+\s*\(/.test(clean.slice(close + 1))) { goReceiver = true; break; }
  }
  return { typedFunction, javaMethod, cMain, goReceiver };
}

function detect(code) {
  const clean = structuralCode(code).trim(), ids = CONDAT_LANGUAGES.map(item => item.id);
  const parameters = parameterEvidence(clean);
  const modern = MODERN_LANGUAGES.filter(item => item.detect.test(clean) && (!item.requires || item.requires.test(clean))).map(item => item.id);
  const python = /^(?:[ \t]*)(?:(?:async\s+)?def\s+\w+\s*\([^\r\n]*\)\s*(?:->[^:\r\n]+)?\s*:|class\s+\w+(?:\([^\r\n]*\))?\s*:|from\s+[\w.]+\s+import\b|(?:for|async\s+for)\s+\w+\s+in\s+[^\r\n]+:|if\s+__name__\s*==[^\r\n]*:)/m.test(clean)
    || /^[ \t]*import[ \t]+[\w.]+(?:[ \t]+as[ \t]+\w+)?[ \t]*$/m.test(clean)
    || /^#![^\r\n]*\bpython(?:[\d.]*)\b/.test(code);
  const htmlDocument = /<!doctype\s+html\b|<html(?:\s|>)/i.test(clean);
  if (htmlDocument) return result(code, 'html', ['html'], 'Documento HTML reconocido por su doctype o elemento html.');

  const unsupported = [
    ['Rust', /\b(?:pub\s+)?fn\s+\w+\s*\(|\buse\s+(?:std|crate|super)::|\bprintln!\s*\(/],
    ['Go', /\bfunc\s+\w+\s*\(|^[ \t]*package[ \t]+\w+[ \t]*$/m],
    ['C#', /^[ \t]*using\s+System(?:\.|\s*;)|\bConsole\.Write(?:Line)?\s*\(|^[ \t]*namespace\s+[\w.]+/m],
    ['C / C++', /\bstd::|\btemplate\s*<\s*(?:typename|class)\b/],
    ['PHP', /<\?php\b/],
    ['SQL', /^[ \t]*(?:SELECT\b[^;\r\n]*\bFROM\b|CREATE\s+TABLE\b|INSERT\s+INTO\b|UPDATE\s+\w+\s+SET\b)/im],
  ].find(([language, pattern]) => pattern.test(clean) || language === 'Go' && parameters.goReceiver || language === 'C / C++' && parameters.cMain);
  if (unsupported && !python && !modern.length) fail(`Se reconoció sintaxis de ${unsupported[0]}, pero Hashcod Command todavía no tiene un bloque para ese lenguaje. No se modificó ningún editor.`);
  if (!modern.length && !/^#!/.test(code) && /^[ \t]*echo[ \t]+/m.test(clean)) return result(code, null, ['nim'], 'echo puede pertenecer a Nim o a Shell. Confirma Nim solo si ese es el lenguaje de tu código.');
  if (!modern.length && (/^#![^\r\n]*\b(?:ba|z|k)?sh\b/.test(code) || /^[ \t]*(?:echo\s+|set\s+-[a-zA-Z]+\b|export\s+[A-Za-z_]\w*=)/m.test(clean))) {
    fail('Se reconoció sintaxis de Bash / Shell, pero Hashcod Command todavía no tiene un bloque para ese lenguaje. No se modificó ningún editor.');
  }

  const java = /\b(?:public|protected|private)\s+(?:(?:static|final|abstract)\s+)*(?:class|enum|record)\s+\w+|\bpublic\s+static\s+void\s+main\s*\(|\bSystem\.out\.(?:print|println|printf)\s*\(|^[ \t]*import\s+javax?\./m.test(clean)
    || /\bclass\s+\w+/.test(clean) && parameters.javaMethod;
  const typescript = /(?:^|[;\n}])[ \t]*(?:export\s+)?(?:interface\s+\w+\s*(?:extends[^{}]+)?\{|type\s+\w+(?:<[^>\r\n]+>)?\s*=)/m.test(clean)
    || /\b(?:const|let|var)\s+\w+\s*:\s*[A-Za-z_$][\w$<>[\]| ]*\s*=/.test(clean)
    || parameters.typedFunction;
  const javascript = /(?:^|[;\n{}])[ \t]*(?:export\s+(?:default\s+)?)?(?:(?:const|let|var)\s+[A-Za-z_$[{]|(?:async\s+)?function\s*[A-Za-z_$*(])/m.test(clean)
    || /\bconsole\.(?:log|warn|error|info|debug)\s*\(|=>|^[ \t]*import\b[^\r\n]*\bfrom\b/m.test(clean);
  const fragmentAt = clean.indexOf('<>');
  const markup = /<\/?[A-Za-z][\w.-]*(?:\s|\/?\s*>)/.test(clean) || fragmentAt >= 0 && clean.indexOf('</>', fragmentAt + 2) >= 0;
  const jsx = markup && (javascript || typescript || /\b(?:className|htmlFor)\s*=|\bon[A-Z]\w*\s*=\s*\{|\breturn\s*\(?\s*</.test(clean));
  let css = false;
  let segmentStart = 0;
  for (let at = 0; at < clean.length; at++) {
    const char = clean[at];
    if (char === '{') {
      const selector = clean.slice(segmentStart, at).trim();
      if (selector && !/[=()]/.test(selector) && !/^(?:const|let|var|function|class|public|private|export)\b/.test(selector) && !/:$/.test(selector)
        && /^\s*(?:--[\w-]+|[A-Za-z][\w-]*)\s*:/.test(clean.slice(at + 1))) { css = true; break; }
    }
    if (char === '{' || char === '}' || char === ';' || char === '\n' || char === '\r') segmentStart = at + 1;
  }
  css ||= /^[ \t]*@(?:media|supports|keyframes|font-face|import|tailwind|layer|container)\b/m.test(clean);

  const matches = [...modern];
  // Mojo shares Python's function syntax; distinctive var/alias evidence belongs to Mojo.
  if (python && !modern.some(id => ['mojo', 'crystal'].includes(id))) {
    matches.push('python');
    if (!modern.length && /^[ \t]*def[ \t]+main\(\)[ \t]*:/m.test(clean)) matches.push('mojo');
  }
  if (java) matches.push('java');
  if (!modern.length) { if (jsx || typescript) matches.push('tsx'); else if (javascript) matches.push('javascript'); }
  if (!modern.length && css && !javascript && !typescript && !java) matches.push('css');
  if (matches.length === 1) return result(code, matches[0], matches, `Sintaxis de ${CONDAT_LANGUAGES.find(item => item.id === matches[0]).label} reconocida. La detección es orientativa; el código no se ejecuta.`);
  if (matches.length > 1) return result(code, null, matches, 'Hay señales de varios lenguajes. Elige el bloque de destino antes de importar.');
  if (markup) return result(code, null, ['html', 'tsx'], 'Un fragmento de etiquetas puede ser HTML o JSX. Elige el bloque de destino.');
  return result(code, null, ids, 'La sintaxis no permite identificar un único lenguaje. Elige el bloque de destino; no se modificó ningún editor.');
}

export function parseConDat(source) {
  if (typeof source !== 'string' || source.length > CONDAT_MAX_SOURCE_LENGTH) fail('con.dat admite hasta 64 KiB de código.');
  const prefix = /^\s*con\.dat\s*\{/i.exec(source), trimmedEnd = source.trimEnd();
  if (!prefix || !trimmedEnd.endsWith('}')) fail('Usa con.dat { código } y cierra la llave exterior.');
  const code = source.slice(prefix[0].length, trimmedEnd.length - 1);
  if (!code.trim()) fail('Escribe código dentro de con.dat { ... }.');
  if (new TextEncoder().encode(code).byteLength > CONDAT_MAX_CODE_BYTES) fail('con.dat admite hasta 64 KiB de código.');
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(code)) fail('El bloque contiene caracteres de control no admitidos.');
  return detect(code);
}


