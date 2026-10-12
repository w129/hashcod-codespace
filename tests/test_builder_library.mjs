// Every palette element / ready-made section / starter site must survive the server sanitiser unchanged (nothing the editor produces is silently dropped).
import assert from 'node:assert/strict';
import { sanitizeSite, emptyPage, DEFAULT_TOKENS, renderBody } from '../supabase/functions/hashcod-shared-cloud/builder-model.ts';
import { ELEMENTS, SECTIONS, starterChildren } from '../builder-build/src/library.js';
import { insert, remove, move, duplicate, find, insertionPoint, shift } from '../builder-build/src/tree.js';

const siteWith = children => { const page = emptyPage(); page.root = { ...page.root, c: children }; return { v: 1, name: 'T', tokens: JSON.parse(JSON.stringify(DEFAULT_TOKENS)), pages: [page] }; };
const strip = n => JSON.parse(JSON.stringify(n));
for (const item of [...ELEMENTS, ...SECTIONS]) {
  const node = item.make(), site = siteWith([node]), clean = sanitizeSite(site);
  assert.deepEqual(strip(clean.pages[0].root.c[0]), strip(node), `${item.key} changed by the sanitiser`);
  assert.ok(renderBody(node).length > 20, item.key);
}
const starter = siteWith(starterChildren());
assert.deepEqual(strip(sanitizeSite(starter).pages[0].root.c), strip(starter.pages[0].root.c));
// tree operations
const a = ELEMENTS[0].make(), b = ELEMENTS[1].make();
let root = siteWith([a, b]).pages[0].root;
root = insert(root, a.id, 0, ELEMENTS[5].make()); assert.equal(find(root, a.id).c.length, 1);
const inner = find(root, a.id).c[0];
root = move(root, inner.id, b.id, 0); assert.equal(find(root, b.id).c[0].id, inner.id); assert.ok(!find(root, a.id).c);
assert.equal(move(root, b.id, inner.id, 0), root, 'cannot move into itself/descendant');
const dup = duplicate(root, b.id); assert.equal(dup.root.c.length, 3); assert.notEqual(dup.id, b.id);
root = shift(root, b.id, -1); assert.equal(root.c[0].id, b.id);
root = remove(root, b.id); assert.ok(!find(root, b.id));
assert.deepEqual(insertionPoint(root, null), { parentId: root.id, index: root.c.length });
console.log('builder library/tree tests passed');
