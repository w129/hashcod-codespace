// Every palette element / ready-made section / starter site must survive the server sanitiser unchanged (nothing the editor produces is silently dropped).
import assert from 'node:assert/strict';
import { sanitizeSite, emptyPage, DEFAULT_TOKENS, renderBody } from '../supabase/functions/hashcod-shared-cloud/builder-model.ts';
import { ELEMENTS, SECTIONS, starterChildren, osmUrl, parseOsm, videoEmbed, embedFrom } from '../builder-build/src/library.js';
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
assert(ELEMENTS.length + SECTIONS.length >= 45, 'palette size');
assert.equal(videoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'); assert.equal(videoEmbed('https://youtu.be/dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
assert.equal(videoEmbed('https://vimeo.com/123456789'), 'https://player.vimeo.com/video/123456789'); assert.equal(videoEmbed('https://evil.example/watch?v=dQw4w9WgXcQ'), null);
for (const [lat, lon, zoom] of [[40.4168, -3.7038, 14], [-33.8688, 151.2093, 10], [0, 0, 1], [64.1466, -21.9426, 19]]) {
  const url = osmUrl(lat, lon, zoom), back = parseOsm(url), site = siteWith([n(url)]);
  assert(Math.abs(back.lat - lat) < 1e-5 && Math.abs(back.lon - lon) < 1e-5 && back.zoom === zoom, `osm round trip ${lat},${lon},${zoom}`);
  assert(sanitizeSite(site).pages[0].root.c[0].a?.src === url, 'server accepts every map URL the editor builds');
}
assert.equal(embedFrom('<iframe width="560" src="https://www.youtube.com/embed/dQw4w9WgXcQ?si=abc" title="x"></iframe>'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
assert.equal(embedFrom('<iframe src="https://example.com/w?a=1&amp;b=2"></iframe>'), 'https://example.com/w?a=1&b=2'); assert.equal(embedFrom('//example.com/x'), 'https://example.com/x');
assert.equal(embedFrom('https://www.openstreetmap.org/#map=15/40.4168/-3.7038'), osmUrl(40.4168, -3.7038, 15));
for (const bad of ['', 'http://example.com', 'javascript:alert(1)', 'ftp://x.com', 'texto sin enlace', 'https://exa mple.com']) assert.equal(embedFrom(bad), null, 'embedFrom rejects ' + bad);
for (const url of [embedFrom('https://example.com/w?a=1&b=2'), embedFrom('https://vimeo.com/123456789')]) assert(sanitizeSite(siteWith([n(url)])).pages[0].root.c[0].a?.src === url, 'the server accepts what the editor stores');
function n(src) { return { id: 'nmap1', t: 'iframe', a: { src, title: 'Mapa' } }; }
console.log('builder library/tree tests passed');
