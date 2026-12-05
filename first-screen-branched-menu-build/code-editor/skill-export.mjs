// «Exportar como skill» (barra de Markdown del MCSI skill-creation, docs/CODE_EDITOR.md): el .md abierto pasa a una carpeta
// <nombre>/SKILL.md con la cabecera del formato abierto de Agent Skills, el que leen Claude Code, Open Vetta (openvetta/open-vetta,
// Apache-2.0; solo seguimos su formato público, no usamos su código) y otros agentes:
//   · name: minúsculas, números y guiones, 1–64, sin guiones al principio, al final ni dobles (sale de «Name:», del primer título
//     o del nombre del archivo; «Instalación rápida» → «instalacion-rapida»);
//   · description: hasta 1024 caracteres y sin < ni > (si la cabecera no la trae, el primer párrafo del texto, con aviso);
//   · solo se admiten name, description, license, allowed-tools, metadata y compatibility: las demás claves de la cabecera del
//     MCSI (Name, icon, icon-color…) van dentro de metadata, así no se pierden y la skill sigue siendo válida.
// Sin dependencias: lo prueban tests/test_skill_export.mjs y el e2e del editor.

const TOP = new Set(['license', 'allowed-tools', 'compatibility']);
const KEY = /^([A-Za-z][\w-]*)[ \t]*:[ \t]*(.*?)[ \t]*$/;

const unquote = v => (/^"(?:[^"\\]|\\.)*"$/.test(v) ? (() => { try { return JSON.parse(v); } catch { return v.slice(1, -1); } })() : /^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : v);
const yaml = v => JSON.stringify(String(v)); // una cadena JSON es una cadena YAML válida entre comillas dobles

/** Separa la cabecera «---» … «---» (si la hay) del texto. */
export function splitFrontMatter(source) {
  const text = String(source).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!m) return { fields: [], body: text };
  const fields = [];
  for (const line of m[1].split('\n')) {
    const k = KEY.exec(line);
    if (k) fields.push({ key: k[1], value: unquote(k[2]) });
    else if (/^\s+\S/.test(line) && fields.length) fields[fields.length - 1].value += ` ${line.trim()}`; // continuación
  }
  return { fields, body: text.slice(m[0].length) };
}

/** «Instalación de la Herramienta» → «instalacion-de-la-herramienta» (como pide el formato: a-z, 0-9 y guiones, 64 como mucho). */
export function skillSlug(text) {
  return String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');
}

/** El primer párrafo de texto normal, sin marcas de Markdown (para la descripción cuando la cabecera no la trae). */
function firstParagraph(body) {
  const out = [];
  let fence = null;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    const f = /^(`{3,}|~{3,})/.exec(line);
    if (fence) { if (f && line.startsWith(fence)) fence = null; continue; }
    if (f) { if (out.length) break; fence = f[1]; continue; }
    if (!line) { if (out.length) break; continue; }
    if (/^(#{1,6}\s|<|\||>\s*\[!|[-*_]{3,}$|!\[|\[[^\]]+\]:)/.test(line)) { if (out.length) break; continue; }
    out.push(line.replace(/^(?:>\s*)+/, '').replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, ''));
  }
  return out.join(' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|==|`)/g, '').replace(/(^|\W)[*_](\S[^*_]*?)[*_](?=\W|$)/g, '$1$2')
    .replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
}

function clip(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 40)).replace(/[\s,;:.]+$/, '')}…`;
}

/**
 * El documento del editor como skill. Devuelve { ok, name, description, skillMd, path, error, warnings }:
 * ok=false con error (en español, para el aviso) si no se puede exportar; warnings son avisos que no la impiden.
 */
export function skillFromMarkdown(source, filename = 'skill.md') {
  const { fields, body: rawBody } = splitFrontMatter(source);
  const get = k => fields.find(f => f.key.toLowerCase() === k)?.value?.trim() || '';
  const body = rawBody.replace(/^\s*\n/, '').replace(/\s+$/, '');
  const warnings = [];
  if (!body.trim()) return { ok: false, error: 'La skill está vacía: escribe sus instrucciones debajo de la cabecera.' };

  const h1 = /^#[ \t]+(.+?)[ \t#]*$/m.exec(body)?.[1] || '';
  const fromName = get('name') || get('title') || h1 || String(filename).split('/').pop().replace(/\.[^.]*$/, '');
  const name = skillSlug(fromName);
  if (!name) return { ok: false, error: 'Falta el nombre: pon «Name: …» en la cabecera (letras o números).' };
  if (/anthropic|claude/.test(name)) warnings.push(`El nombre «${name}» lleva una palabra reservada (anthropic o claude): Claude Code la acepta, pero la API de Claude no.`);

  let description = get('description').replace(/\s+/g, ' ');
  if (description) {
    if (/[<>]/.test(description)) return { ok: false, error: 'La descripción no puede llevar < ni >: quítalos de «description:».' };
    if (description.length > 1024) return { ok: false, error: `La descripción tiene ${description.length} caracteres; el máximo es 1024.` };
  } else {
    description = clip(firstParagraph(body), 1024);
    if (!description) return { ok: false, error: 'Falta la descripción: añade «description: qué hace y cuándo usarla» a la cabecera.' };
    warnings.push('Sin «description» en la cabecera: usé el primer párrafo. Mejor escribe una que diga qué hace la skill y cuándo usarla.');
  }

  const head = [`name: ${name}`, `description: ${yaml(description)}`];
  const meta = [];
  for (const { key, value } of fields) {
    const k = key.toLowerCase();
    if (k === 'name' || k === 'description' || k === 'metadata') continue;
    if (TOP.has(k)) head.push(k === 'allowed-tools' && /^\[.*\]$/.test(value) ? `${k}: ${value}` : `${k}: ${yaml(value)}`);
    else meta.push(`  ${/^[A-Za-z][\w-]*$/.test(key) ? key : yaml(key)}: ${yaml(value)}`);
  }
  const title = get('name') || get('title');
  if (title && title !== name && !fields.some(f => f.key.toLowerCase() === 'title')) meta.unshift(`  title: ${yaml(title)}`);
  if (meta.length) head.push('metadata:', ...meta);
  const skillMd = `---\n${head.join('\n')}\n---\n\n${body}\n`;
  return { ok: true, name, description, skillMd, path: `${name}/SKILL.md`, warnings };
}
