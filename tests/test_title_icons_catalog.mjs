// Catálogo de iconos del título (MCSI skill-creation): 300 iconos reales de Hugeicons, ids únicos y legibles en la cabecera «---»,
// nombres en español, ninguna forma repetida, y cada uno se guarda y se vuelve a leer de la cabecera.
//   node tests/test_title_icons_catalog.mjs
import assert from 'node:assert/strict';
import { TITLE_ICON_GROUPS, titleIcon, readFrontMatter, titleIconEdits } from '../first-screen-branched-menu-build/code-editor/title-icons.mjs';
import { MORE_TITLE_ICON_GROUPS } from '../first-screen-branched-menu-build/code-editor/title-icons-more.mjs';

const all = TITLE_ICON_GROUPS.flatMap(g => g.icons.map(i => ({ group: g.name, id: i[0], name: i[1], icon: i[2], keys: i[3] })));
assert.equal(all.length, 300, '100 + 200 iconos');
assert.equal(MORE_TITLE_ICON_GROUPS.flatMap(g => g.icons).length, 200, '200 nuevos');
assert.equal(new Set(all.map(i => i.id)).size, all.length, 'ids únicos');
assert.equal(new Set(TITLE_ICON_GROUPS.map(g => g.name)).size, TITLE_ICON_GROUPS.length, 'grupos sin repetir');
const shapes = new Map();
for (const i of all) {
  assert.match(i.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `id legible: ${i.id}`);
  assert.ok(i.name && i.keys, `nombre y palabras: ${i.id}`);
  assert.ok(Array.isArray(i.icon) && i.icon.length && i.icon.every(([tag, attrs]) => typeof tag === 'string' && attrs && typeof attrs === 'object'), `icono real: ${i.id}`);
  const shape = JSON.stringify(i.icon);
  assert.ok(!shapes.has(shape), `forma repetida: ${i.id} = ${shapes.get(shape)}`);
  shapes.set(shape, i.id);
  // se guarda en la cabecera y se vuelve a leer
  const doc = '---\nName: Prueba\n---\n';
  const plan = titleIconEdits(doc, i.id, '#337EA9', 24);
  const lines = doc.split('\n'); lines.splice(plan.closeLine - 1, 0, ...plan.add);
  const fm = readFrontMatter(lines.join('\n'));
  assert.deepEqual([fm.icon, fm.color, fm.size], [i.id, '#337EA9', 24], `cabecera: ${i.id}`);
  assert.equal(titleIcon(i.id).name, i.name);
}
console.log(`OK iconos del título: ${all.length} en ${TITLE_ICON_GROUPS.length} grupos, sin formas repetidas`);
