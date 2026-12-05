// Traductor del MCSI skill-creation: una línea de Markdown → HTML con lo intocable protegido → el motor (Bergamot, el de Firefox
// Translations) → de vuelta a Markdown. Solo se traduce el texto: la marca de la línea (#, listas, citas, tareas), el código en línea,
// las URL de enlaces e imágenes, el HTML, las fórmulas y los escapes salen tal cual; negrita, cursiva, tachado y resaltado se
// conservan alrededor de las palabras traducidas. La cabecera «---», el código y las fórmulas no se tocan; de los componentes
// (Trace, diagramas) se traduce su texto: título, descripción, etiquetas y los comentarios del código. Sin dependencias: lo prueban tests/test_translate_md.mjs (reglas) y el e2e (motor real).

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = s => s.replace(/[&<>"]/g, c => ESC[c]);
const unesc = s => s.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' })[e]);
const LETTER = /\p{L}/u;

/** La marca del principio de la línea (sangría, citas, título, viñeta, número, casilla) y lo que va detrás. */
export function splitLine(line) {
  // citas y viñetas en cualquier orden («> - », «2. > », «- > [ ] »), y el título al final
  const m = /^([ \t]*(?:>[ \t]*|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)*(?:#{1,6}[ \t]+)?)(.*?)([ \t]*\\?[ \t]*)$/.exec(line);
  return { lead: m[1], body: m[2], tail: m[3] };
}

// Lo que no se traduce dentro de una línea, en el orden en que se prueba.
const PROTECT = [
  /^\\[\\`*_{}\[\]()#+\-.!|~=<>$"]/,                        // escapes
  /^(`+)[\s\S]*?[^`]\1(?!`)|^(`+)\2(?!`)/,                    // código en línea
  /^!\[[^\]]*\]\([^)]*\)/,                                     // imágenes (con su texto alternativo)
  /^\[\^[^\]]+\]/,                                             // notas al pie
  /^<\/?[A-Za-z][^>]*>|^<!--[\s\S]*?-->/,                      // HTML y comentarios
  /^<(?:https?:\/\/|mailto:)[^>\s]+>/,                         // enlaces automáticos
  /^https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/,                   // URL sueltas
  /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+/,                             // correos
  /^\$[^$\s][^$]*?\$(?!\d)/,                                   // fórmulas en línea
  /^:[a-z0-9_+-]+:/,                                           // emojis :nombre:
  /^\{\{[^}]*\}\}/,                                            // variables {{así}}
  /^\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]*(?:\u200D\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]*)*|^\p{Regional_Indicator}{2}/u, // emojis 😀 👨‍👩‍👧 ❤️ 🇪🇸
];
const LINK = /^\[((?:[^\[\]]|\\[\[\]])*)\](\([^)]*\)|\[[^\]]*\])/;

/**
 * El texto de una línea (sin su marca) como HTML para el motor. Devuelve {html, slots}; cada pieza protegida es un
 * <img data-k="N"> (el motor no traduce ni mueve su contenido) y cada enlace un <a data-k="N"> cuyo texto sí se traduce.
 */
export function mdToHtml(body) {
  const slots = [];
  let out = '';
  for (let i = 0; i < body.length;) {
    const rest = body.slice(i);
    const link = LINK.exec(rest);
    if (link) {
      const k = slots.push({ kind: 'link', target: link[2] }) - 1;
      out += `\u0001${k}\u0002${link[1]}\u0003`;
      i += link[0].length;
      continue;
    }
    const hit = PROTECT.map(re => re.exec(rest)).find(Boolean);
    if (hit) {
      const k = slots.push({ kind: 'keep', text: hit[0], before: /\s/.test(body[i - 1] || ''), after: /\s/.test(body[i + hit[0].length] || '') }) - 1;
      out += `\u0004${k}\u0005`;
      i += hit[0].length;
      continue;
    }
    out += body[i++];
  }
  let html = esc(out)
    .replace(/(\*\*|__)(?=\S)(.*?\S)\1/g, (_, m, t) => `<b${m === '__' ? ' data-u=""' : ''}>${t}</b>`)
    .replace(/(^|[^\w*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![\w*])/g, '$1<i>$2</i>')
    .replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, '$1<i data-u="">$2</i>')
    .replace(/~~(?=\S)(.*?\S)~~/g, '<s>$1</s>')
    .replace(/==(?=\S)(.*?\S)==/g, '<mark>$1</mark>');
  html = html.replace(/\u0004(\d+)\u0005/g, (_, k) => `<img data-k="${k}">`).replace(/\u0001(\d+)\u0002/g, (_, k) => `<a data-k="${k}">`).replace(/\u0003/g, '</a>');
  return { html, slots };
}

/** El HTML que devuelve el motor, de vuelta a Markdown con las piezas protegidas en su sitio. */
export function htmlToMd(html, slots) {
  let s = String(html)
    // los espacios que el motor deja dentro de una marca, fuera (Markdown no admite «** texto**»)
    .replace(/<(b|i|s|mark)(\s[^>]*)?>(\s+)/g, '$3<$1$2>').replace(/(\s+)<\/(b|i|s|mark)>/g, '</$2>$1')
    .replace(/<(b|i|s|mark)(\s[^>]*)?>\s*<\/\1>/g, '');
  s = s.replace(/<b(\s[^>]*)?>/g, (_, a) => (/data-u/.test(a || '') ? '\u0006U' : '\u0006B')).replace(/<\/b>/g, '\u0007B')
    .replace(/<i(\s[^>]*)?>/g, (_, a) => (/data-u/.test(a || '') ? '\u0006u' : '\u0006I')).replace(/<\/i>/g, '\u0007I')
    .replace(/<s(\s[^>]*)?>/g, '~~').replace(/<\/s>/g, '~~').replace(/<mark(\s[^>]*)?>/g, '==').replace(/<\/mark>/g, '==')
    .replace(/<a\b[^>]*data-k="(\d+)"[^>]*>/g, (_, k) => `\u0001${k}\u0002`).replace(/<\/a>/g, '\u0003')
    .replace(/<img\b[^>]*data-k="(\d+)"[^>]*\/?>/g, (_, k) => `\u0004${k}\u0005`)
    .replace(/<[^>]*>/g, '');
  s = unesc(s);
  // la marca de cierre usa la misma forma que la de apertura (** o __, * o _)
  const open = [];
  s = s.replace(/\u0006([BUIu])|\u0007([BI])/g, (_, o, c) => {
    if (o) { open.push(o); return { B: '**', U: '__', I: '*', u: '_' }[o]; }
    const at = open.map(x => ({ B: 'B', U: 'B', I: 'I', u: 'I' })[x]).lastIndexOf(c);
    const kind = at >= 0 ? open.splice(at, 1)[0] : (c === 'B' ? 'B' : 'I');
    return { B: '**', U: '__', I: '*', u: '_' }[kind];
  });
  // enlaces: [texto traducido](el destino de siempre); un enlace que el motor perdió vuelve al final, sin traducir su destino
  const seen = new Set();
  s = s.replace(/\u0001(\d+)\u0002([\s\S]*?)\u0003/g, (_, k, text) => { seen.add(+k); return `[${text.trim()}]${slots[k].target}`; });
  // piezas protegidas, con el espacio que tenían alrededor
  s = s.replace(/(\S?)\u0004(\d+)\u0005(\S?)/g, (_, b, k, a) => {
    const slot = slots[k]; seen.add(+k);
    const pre = b && slot.before && /[\p{L}\p{N})\]]/u.test(b) ? ' ' : '';
    const post = a && slot.after && /[\p{L}\p{N}(\[]/u.test(a) ? ' ' : '';
    return `${b}${pre}${slot.text}${post}${a}`;
  });
  const lost = slots.map((slot, k) => (seen.has(k) ? '' : slot.kind === 'keep' ? slot.text : '')).filter(Boolean);
  if (lost.length) s = `${s.trimEnd()} ${lost.join(' ')}`;
  return s.replace(/[\u0000-\u0008]/g, '').replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * Qué es cada línea del documento: 'front' (cabecera ---), 'code' (bloque de código, también Trace y diagramas), 'math' ($$),
 * 'html', 'table-sep', 'ref' (definición de enlace), 'alert' ([!NOTE]…) o 'text'. Índices 0…n-1.
 */
export function lineKinds(doc) {
  const lines = String(doc).split('\n');
  const kinds = new Array(lines.length).fill('text');
  let i = 0;
  if (/^﻿?---[ \t]*\r?$/.test(lines[0] || '')) {
    let close = -1;
    for (let j = 1; j < Math.min(lines.length, 80); j++) if (/^(?:---|\.\.\.)[ \t]*\r?$/.test(lines[j])) { close = j; break; }
    if (close > 0) { for (; i <= close; i++) kinds[i] = 'front'; }
  }
  let fence = null, math = false, html = false;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (new RegExp(`^[ \\t]{0,3}${fence.mark[0] === '`' ? '`' : '~'}{${fence.mark.length},}[ \\t]*$`).test(line)) { kinds[i] = 'code'; fence = null; continue; }
      kinds[i] = fenceKind(fence, line);
      continue;
    }
    const f = /^[ \t]{0,3}(?:>[ \t]?)*[ \t]*(`{3,}|~{3,})[ \t]*([^\s`]*)/.exec(line);
    if (f) { fence = { mark: f[1], info: f[2].toLowerCase(), n: 0, part: 'head', lang: '' }; kinds[i] = 'code'; continue; }
    if (math) { kinds[i] = 'math'; if (/^\s*\$\$\s*$/.test(line)) math = false; continue; }
    if (/^\s*\$\$/.test(line)) { kinds[i] = 'math'; if (!/^\s*\$\$.*\$\$\s*$/.test(line)) math = true; continue; }
    if (html) { if (!line.trim()) html = false; else kinds[i] = 'html'; continue; }
    if (/^[ \t]{0,3}<(?:\/?(?:div|details|summary|table|pre|script|style|section|figure|svg|p|center|picture)\b|!--)/i.test(line)) { kinds[i] = 'html'; html = !/<\/\w+>\s*$|-->\s*$/.test(line); continue; }
    if (/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line) && line.includes('|')) { kinds[i] = 'table-sep'; continue; }
    if (/^[ \t]{0,3}\[[^\]]+\]:\s*\S/.test(line)) { kinds[i] = 'ref'; continue; }
    if (/^[ \t]*(?:>[ \t]?)+\[![A-Za-z]+\][ \t]*$/.test(line)) { kinds[i] = 'alert'; continue; }
  }
  return kinds;
}

/**
 * El tipo de una línea dentro de un bloque ``` o ~~~ (los componentes del editor también son bloques):
 *   · Trace (~~~hashcod-trace): 1.ª línea los datos JSON (no), 2.ª el título («trace-title»), luego la descripción hasta
 *     «---code---» («trace-text», Markdown normal) y después el código en su lenguaje («code:<lenguaje>»: solo sus comentarios).
 *   · Diagrama (~~~hashcod-diagram, forma de texto): «diagram» (se traducen los "textos" de node, -> y title; nunca los ids).
 *   · Tarjeta de repositorio (~~~hashcod-repo) y diagramas en JSON: nada.
 *   · Cualquier otro bloque con lenguaje: «code:<lenguaje>» (solo comentarios de línea completa).
 */
function fenceKind(fence, line) {
  const n = fence.n++;
  if (fence.info === 'hashcod-trace') {
    if (n === 0) { try { fence.lang = String(JSON.parse(line).language || ''); } catch { fence.lang = ''; } return 'code'; }
    if (n === 1) return 'trace-title';
    if (fence.part !== 'code') {
      if (line === '---code---') { fence.part = 'code'; return 'code'; }
      return line.startsWith('\\') ? 'code' : 'trace-text';
    }
    return fence.lang ? `code:${fence.lang}` : 'code';
  }
  if (fence.info === 'hashcod-diagram') {
    if (fence.part === 'head' && line.trim()) fence.part = line.trim().startsWith('{') ? 'json' : 'source';
    return fence.part === 'json' ? 'code' : 'diagram';
  }
  if (fence.info === 'hashcod-repo' || !fence.info) return 'code';
  return `code:${fence.info}`;
}

// Comentarios de línea completa por lenguaje (lo de delante y detrás se queda igual; nunca se toca código ni comentarios al final
// de una línea con código, que podrían ser parte de una cadena o de una URL).
const SLASH = 'js javascript jsx mjs cjs ts typescript tsx c cpp c++ cc h hpp cs csharp java kotlin kt swift scala go rust rs php dart scss less groovy'.split(' ');
const HASH = 'python py bash sh shell zsh console yaml yml ruby rb r toml dockerfile makefile perl pl powershell ps1 elixir ex nim julia'.split(' ');
const DASH = 'sql lua haskell hs ada'.split(' ');
const ANGLE = 'html xml svg vue svelte markdown md'.split(' ');
function commentParts(line, lang) {
  let m = null;
  if (SLASH.includes(lang)) m = /^(\s*\/\*+\s*)(.*?)(\s*\*\/\s*)$/.exec(line) || /^(\s*\/\/+!?\s*)(.*?)(\s*)$/.exec(line) || /^(\s*\*+\s+)(.*?)(\s*)$/.exec(line);
  else if (lang === 'css') m = /^(\s*\/\*+\s*)(.*?)(\s*\*\/\s*)$/.exec(line);
  else if (HASH.includes(lang)) m = /^#!/.test(line.trim()) ? null : /^(\s*#+\s*)(.*?)(\s*)$/.exec(line);
  else if (DASH.includes(lang)) m = /^(\s*--+\s*)(.*?)(\s*)$/.exec(line);
  else if (ANGLE.includes(lang)) m = /^(\s*<!--\s*)(.*?)(\s*-->\s*)$/.exec(line);
  return m && LETTER.test(m[2]) ? { lead: m[1], body: m[2], tail: m[3] } : null;
}

/** Traduce los "textos" entre comillas de una línea de diagrama (node id "Texto" forma · a -> b "Relación" · title "…"). */
async function translateDiagramLine(line, translateHtml) {
  const m = /^(\s*node\s+[A-Za-z_][A-Za-z0-9_.-]{0,63}\s+)("(?:[^"\\]|\\.)*")(.*)$/.exec(line)
    || /^(\s*[A-Za-z_][A-Za-z0-9_.-]{0,63}\s*->\s*[A-Za-z_][A-Za-z0-9_.-]{0,63}\s+)("(?:[^"\\]|\\.)*")(\s*)$/.exec(line)
    || /^(\s*title\s+)("(?:[^"\\]|\\.)*")(\s*)$/.exec(line);
  if (!m) return line;
  let text;
  try { text = JSON.parse(m[2]); } catch { return line; }
  if (typeof text !== 'string' || !LETTER.test(text)) return line;
  return m[1] + JSON.stringify(await translateBody(text, translateHtml)) + m[3];
}

/** Traduce el texto de un trozo (una celda, o el cuerpo de una línea) con translateHtml(html) → Promise<html>. */
async function translateBody(body, translateHtml) {
  if (!LETTER.test(body.replace(/`[^`]*`|\]\([^)]*\)|https?:\/\/\S+/g, ''))) return body;
  const { html, slots } = mdToHtml(body);
  const out = await translateHtml(html);
  return htmlToMd(out, slots);
}

/**
 * Traduce una línea de Markdown al inglés. kind es su tipo según lineKinds. Devuelve la línea nueva, o null si no hay nada que
 * traducir (cabecera, código, fórmulas, HTML, líneas sin letras) o si el motor la dejó igual.
 */
export async function translateMarkdownLine(line, kind, translateHtml) {
  if (!LETTER.test(line)) return null;
  let next;
  if (kind === 'trace-title') {
    const lead = /^\s*/.exec(line)[0], tail = /\s*$/.exec(line)[0], body = line.trim();
    next = lead + await translateBody(body, translateHtml) + tail;
  } else if (kind === 'diagram') {
    next = await translateDiagramLine(line, translateHtml);
  } else if (typeof kind === 'string' && kind.startsWith('code:')) {
    const c = commentParts(line, kind.slice(5));
    if (!c) return null;
    next = c.lead + await translateBody(c.body, translateHtml) + c.tail;
  } else if (kind !== 'text' && kind !== 'trace-text') {
    return null;
  } else if (/^[ \t]*(?:>[ \t]*)*\|/.test(line)) {
    // fila de tabla (también dentro de una cita): cada celda por su lado; las barras, la alineación y el «> » tal cual
    const cells = line.split(/(?<!\\)\|/);
    const done = await Promise.all(cells.map(async (c, n) => {
      if (n === 0 || n === cells.length - 1 || !LETTER.test(c)) return c;
      const lead = /^\s*/.exec(c)[0], tail = /\s*$/.exec(c)[0];
      return lead + await translateBody(c.trim(), translateHtml) + tail;
    }));
    next = done.join('|');
  } else {
    const { lead, body, tail } = splitLine(line);
    if (!body.trim()) return null;
    next = lead + await translateBody(body, translateHtml) + tail;
  }
  return next === line ? null : next;
}
