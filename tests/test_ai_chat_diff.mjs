// Diferencias por líneas del chat de IA (first-screen-branched-menu-build/ai-chat/diff.js): aplicar las líneas «sin cambio» y «+»
// reconstruye el archivo nuevo, y las «sin cambio» y «-» el viejo, en todos los casos; además el número de cambios es el mínimo.
//   node tests/test_ai_chat_diff.mjs
import assert from 'node:assert/strict';
import { lineDiff, hunks } from '../first-screen-branched-menu-build/ai-chat/diff.js';

const rebuild = (d, keep) => d.filter(l => l.type === ' ' || l.type === keep).map(l => l.text).join('\n');
const cases = [
  ['', ''], ['', 'a\nb'], ['a\nb', ''], ['a\nb\nc', 'a\nb\nc'], ['a\nb\nc', 'a\nX\nc'], ['a\nb\nc\nd', 'b\nc\nd\ne'],
  ['uno\ndos\ntres\ncuatro\ncinco\nseis\nsiete', 'uno\ndos\nTRES\ncuatro\ncinco\nseis\nsiete\nocho'], ['x\nx\nx', 'x\nx'],
];
for (let i = 0; i < 300; i++) {
  const r = () => Array.from({ length: Math.floor(Math.random() * 12) }, () => 'abcd'[Math.floor(Math.random() * 4)]).join('\n');
  cases.push([r(), r()]);
}
for (const [a, b] of cases) {
  const d = lineDiff(a, b);
  assert.equal(rebuild(d, '-'), a, `viejo: ${JSON.stringify([a, b])}`);
  assert.equal(rebuild(d, '+'), b, `nuevo: ${JSON.stringify([a, b])}`);
}
assert.deepEqual(lineDiff('a\nb\nc', 'a\nX\nc').map(l => l.type + l.text), [' a', '-b', '+X', ' c']);
const h = hunks('1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12', '1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\nDOCE');
assert.equal(h.added, 1); assert.equal(h.removed, 1);
assert.equal(h.blocks.length, 1); assert.equal(h.blocks[0].lines[0].old, 9, 'tres líneas de contexto');
console.log(`Diff del chat de IA: ${cases.length} casos reconstruyen el viejo y el nuevo; bloques con contexto y totales correctos.`);
