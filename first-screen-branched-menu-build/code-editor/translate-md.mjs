// Traductor del MCSI skill-creation: una línea de Markdown → HTML con lo intocable protegido → el motor (Bergamot, el de Firefox
// Translations) → de vuelta a Markdown. Solo se traduce el texto: la marca de la línea (#, listas, citas, tareas), el código en línea,
// las URL de enlaces e imágenes, el HTML, las fórmulas y los escapes salen tal cual; negrita, cursiva, tachado y resaltado se
// conservan alrededor de las palabras traducidas. Las líneas de la cabecera «---», de los bloques de código (también Trace) y de
// fórmulas no se tocan. Sin dependencias: lo prueban tests/test_translate_md.mjs (reglas) y el e2e (motor real).

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = s => s.replace(/[&<>"]/g, c => ESC[c]);
const unesc = s => s.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' })[e]);
const LETTER = /\p{L}/u;

/** La marca del principio de la línea (sangría, citas, título, viñeta, número, casilla) y lo que va detrás. */
export function splitLine(line) {
  const m = /^([ \t]*(?:>[ \t]?)*[ \t]*(?:#{1,6}[ \t]+|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+(?:\[[ xX]\][ \t]+)?)?)(.*?)([ \t]*\\?[ \t]*)$/.exec(line);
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
      kinds[i] = 'code';
      if (new RegExp(`^[ \\t]{0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`).test(line)) fence = null;
      continue;
    }
    const f = /^[ \t]{0,3}(?:>[ \t]?)*[ \t]*(`{3,}|~{3,})/.exec(line);
    if (f) { fence = f[1]; kinds[i] = 'code'; continue; }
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
  if (kind !== 'text' || !LETTER.test(line)) return null;
  let next;
  if (/^\s*\|/.test(line)) {
    // fila de tabla: cada celda por su lado, las barras y la alineación tal cual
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
