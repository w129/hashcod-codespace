// «Exportar como skill» del MCSI (code-editor/skill-export.mjs): la cabecera sale en el formato abierto de Agent Skills
// (name en minúsculas con guiones ≤ 64, description ≤ 1024 sin < ni >, solo las claves admitidas; lo demás en metadata).
//   node tests/test_skill_export.mjs
import assert from 'node:assert/strict';
import { skillFromMarkdown, skillSlug, splitFrontMatter } from '../first-screen-branched-menu-build/code-editor/skill-export.mjs';

const ALLOWED = new Set(['name', 'description', 'license', 'allowed-tools', 'metadata', 'compatibility']);
function check(md) { // las mismas reglas que el validador oficial de skills
  const { fields } = splitFrontMatter(md);
  const top = md.split('\n---\n')[0].split('\n').filter(l => /^[A-Za-z][\w-]*:/.test(l)).map(l => l.split(':')[0]);
  for (const k of top) assert.ok(ALLOWED.has(k), `clave no admitida: ${k}`);
  const name = fields.find(f => f.key === 'name').value, description = fields.find(f => f.key === 'description').value;
  assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/); assert.ok(name.length <= 64);
  assert.ok(description && description.length <= 1024 && !/[<>]/.test(description));
  return { name, description };
}

// 1) Cabecera del MCSI: Name con acentos → name en kebab-case; icon, icon-color → metadata; el texto, igual.
const doc = '---\nName: Instalación de la Herramienta ñandú\ndescription: Instala la herramienta de Hashcod paso a paso. Úsala cuando pidan "instalar".\nicon: rocket\nicon-color: "#D44C47"\nlicense: MIT\n---\n\n# Instalación\n\n1. Abre la terminal.\n';
const r = skillFromMarkdown(doc, 'instalar.md');
assert.equal(r.ok, true);
assert.equal(r.name, 'instalacion-de-la-herramienta-nandu');
assert.equal(r.path, 'instalacion-de-la-herramienta-nandu/SKILL.md');
assert.deepEqual(r.warnings, []);
assert.equal(r.skillMd, '---\nname: instalacion-de-la-herramienta-nandu\ndescription: "Instala la herramienta de Hashcod paso a paso. Úsala cuando pidan \\"instalar\\"."\nlicense: "MIT"\nmetadata:\n  title: "Instalación de la Herramienta ñandú"\n  icon: "rocket"\n  icon-color: "#D44C47"\n---\n\n# Instalación\n\n1. Abre la terminal.\n');
assert.equal(check(r.skillMd).description, 'Instala la herramienta de Hashcod paso a paso. Úsala cuando pidan "instalar".');

// 2) Sin cabecera: nombre del primer título, descripción del primer párrafo (sin marcas), con aviso.
const plain = skillFromMarkdown('# Revisar PR de API\n\n```js\nx()\n```\n\nRevisa **cambios** de la [API](https://x.y) y avisa de `breaking changes` <ojo>.\nSigue aquí.\n\nOtro párrafo.', 'a.md');
assert.equal(plain.ok, true);
assert.equal(plain.name, 'revisar-pr-de-api');
assert.equal(plain.description, 'Revisa cambios de la API y avisa de breaking changes ojo. Sigue aquí.');
assert.equal(plain.warnings.length, 1);
check(plain.skillMd);
assert.ok(plain.skillMd.endsWith('Otro párrafo.\n'));

// 3) Nombre del archivo si no hay otro; largo recortado a 64 sin guion al final; palabras reservadas avisan.
assert.equal(skillFromMarkdown('Hace algo útil.', 'carpeta/Mi Skill_v2.md').name, 'mi-skill-v2');
assert.equal(skillSlug('a'.repeat(63) + ' b c'), 'a'.repeat(63));
assert.equal(skillSlug('--¡Hola!  Mundo--'), 'hola-mundo');
assert.match(skillFromMarkdown('---\nName: Claude helper\ndescription: x\n---\ntexto').warnings[0], /reservada/);
const long = skillFromMarkdown('# T\n\n' + 'palabra '.repeat(300));
assert.ok(long.description.length <= 1024 && long.description.endsWith('…'));

// 4) Lo que no se puede exportar: vacía, sin nombre, descripción con < > o demasiado larga, sin descripción posible.
assert.match(skillFromMarkdown('---\nName: x\n---\n\n').error, /vacía/);
assert.match(skillFromMarkdown('---\nName: ¿?\ndescription: d\n---\ntexto', '¿?.md').error, /nombre/);
assert.match(skillFromMarkdown('---\nName: x\ndescription: usa <b>\n---\ntexto').error, /< ni >/);
assert.match(skillFromMarkdown(`---\nName: x\ndescription: ${'d'.repeat(1025)}\n---\ntexto`).error, /1024/);
assert.match(skillFromMarkdown('---\nName: x\n---\n```\ncódigo\n```').error, /descripción/);
// CRLF y BOM
assert.equal(skillFromMarkdown('﻿---\r\nName: Hola\r\ndescription: d\r\n---\r\nTexto\r\n').skillMd, '---\nname: hola\ndescription: "d"\nmetadata:\n  title: "Hola"\n---\n\nTexto\n');
console.log('OK skill-export: cabecera Agent Skills válida, metadata, nombre y descripción, errores claros');
