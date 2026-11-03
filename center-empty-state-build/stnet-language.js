import { parseConDat, structuralCode, CONDAT_MAX_CODE_BYTES, CONDAT_LANGUAGES } from './condat-language.js';

export const STNET_MAX_SOURCE_LENGTH = CONDAT_MAX_CODE_BYTES + 1024;

// Separators occupy their own line. Statement semicolons remain part of the source.
export function parseStNet(source) {
  if (typeof source !== 'string' || source.length > STNET_MAX_SOURCE_LENGTH) throw new Error('st-net admite hasta 64 KiB de código en total.');
  const prefix = /^\s*st-net\s*\(/i.exec(source), end = source.trimEnd();
  if (!prefix || !end.endsWith(')')) throw new Error('Usa st-net ( código\n;\notro código ) con ; en una línea independiente.');
  const body = source.slice(prefix[0].length, end.length - 1);
  if (new TextEncoder().encode(body).length > CONDAT_MAX_CODE_BYTES) throw new Error('st-net admite hasta 64 KiB de código en total.');
  const masked = structuralCode(body, { splitFragments: true }), separators = [];
  // A literal semicolon survives masking; strings/comments containing ; do not.
  const lines = /^[\t ]*;[\t ]*(?=\r?$)/gm;
  let match;
  while ((match = lines.exec(body))) {
    const at = match.index + match[0].indexOf(';');
    if (masked[at] === ';') separators.push(at);
  }
  if (separators.length >= CONDAT_LANGUAGES.length) throw new Error(`Usa como máximo ${CONDAT_LANGUAGES.length} fragmentos, uno por bloque de lenguaje.`);
  const items = []; let start = 0;
  for (const at of [...separators, body.length]) {
    const code = body.slice(start, at);
    if (!code.trim()) throw new Error('Hay un fragmento vacío. Coloca código a ambos lados de cada separador ;.');
    const data = parseConDat(`con.dat {${code}}`);
    items.push(Object.freeze({ ...data, index: items.length }));
    start = at + 1;
  }
  const known = items.filter(item => item.language).map(item => item.language);
  if (new Set(known).size !== known.length) throw new Error('Dos fragmentos van al mismo lenguaje. Únelos en un solo fragmento antes de importar.');
  return Object.freeze({ items: Object.freeze(items), reason: 'Prepara los bloques de la minired con tu código. Separa fragmentos con ; en una línea independiente. No entrena ni ejecuta código.' });
}

