// The builder's site document: sanitiser (whitelists, limits, no injection) and renderer (plain HTML + layered CSS, breakpoints, hover, no scripts).
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const esbuild = require('../center-empty-state-build/node_modules/esbuild');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-model-'));
fs.writeFileSync(path.join(dir, 'm.mjs'), esbuild.transformSync(fs.readFileSync('supabase/functions/hashcod-shared-cloud/builder-model.ts', 'utf8'), { loader: 'ts', format: 'esm' }).code);
const M = await import(path.join(dir, 'm.mjs'));

// empty site and a normal one survive a round trip unchanged
const site = M.emptySite('Demo'); assert.equal(site.pages.length, 1); assert.equal(site.pages[0].root.t, 'main');
site.pages[0].root.c = [
  M.newNode('section', { s: { base: { display: 'flex', flexDirection: 'column', gap: '24px', padding: '48px 24px', backgroundColor: 'var(--b-surface)' }, mobile: { padding: '24px 16px' } }, c: [
    M.newNode('h1', { text: 'Hola <mundo> & "amigos"', s: { base: { fontSize: '48px', fontWeight: '800', color: '#111827' }, mobile: { fontSize: '32px' }, hover: { color: '#2563eb' } } }),
    M.newNode('a', { text: 'Contacto', a: { href: 'https://example.com/x?y=1&z=2', target: '_blank' }, s: { base: { padding: '12px 20px', backgroundColor: '#2563eb', color: '#ffffff', borderRadius: '8px', boxShadow: 'md' } } }),
    M.newNode('img', { a: { src: 'https://example.com/a.png', alt: 'Logo "A"' }, s: { base: { aspectRatio: '16 / 9', objectFit: 'cover' } } })] })];
const clean = M.sanitizeSite(JSON.parse(JSON.stringify(site)));
assert.deepEqual(clean.pages[0].root.c[0].s, site.pages[0].root.c[0].s, 'valid styles are kept'); assert.equal(clean.pages[0].root.c[0].c[0].text, 'Hola <mundo> & "amigos"');
assert.equal(M.sanitizeSite(clean).pages[0].root.c[0].id, clean.pages[0].root.c[0].id, 'idempotent: ids are kept');

// rendering: escaped text, whitelisted attributes, CSS layers, breakpoints and hover, no scripts
const page = clean.pages[0], html = M.renderBody(page.root), css = M.renderCss(clean, page), doc = M.renderDocument(clean, page);
assert(html.includes('Hola &lt;mundo&gt; &amp; &quot;amigos&quot;'), 'text is escaped'); assert(html.includes('href="https://example.com/x?y=1&amp;z=2"') && html.includes('rel="noopener noreferrer"'), 'links are checked and hardened');
assert(html.includes('alt="Logo &quot;A&quot;"') && html.includes('referrerpolicy="no-referrer"'), 'image attributes escaped'); assert(!/<script|\son[a-z]+=/i.test(doc), 'no scripts, no handlers');
assert(css.startsWith('@layer reset, tokens, builder;') && /@media \(max-width:1024px\)/.test(css) && /@media \(max-width:640px\)\{\[data-bid="[a-z0-9]+"\]\{padding:24px 16px\}/.test(css), 'cascade layers and mobile override');
assert(/:hover\{color:#2563eb\}/.test(css), 'hover state'); assert(css.includes('box-shadow:0 6px 18px rgba(0,0,0,.14)'), 'shadow preset expands'); assert(css.includes('--b-primary:#2563eb'), 'design tokens');
assert(M.renderCss({ ...clean, tokens: { ...clean.tokens, dark: true } }, page).includes('--b-bg:#0b0f19'), 'dark mode tokens'); assert(M.renderCss(clean, page, { editor: true }).includes('b-selected') && !css.includes('b-selected'), 'editor hooks only in the editor');

// hostile input: every vector is dropped, structure limits hold
const evil = { v: 1, name: '<img onerror=1>', tokens: { colors: { primary: 'red; background:url(javascript:alert(1))', text: '#123456' }, font: 'comic', radius: 999, dark: 'yes' }, pages: [{ id: 'bad id', name: 'x', slug: 'Not A Slug!', root: { t: 'div', c: [
  { t: 'script', text: 'alert(1)' }, { t: 'a', text: 'x', a: { href: 'javascript:alert(1)' } }, { t: 'a', text: 'y', a: { href: 'data:text/html,<script>' } }, { t: 'img', a: { src: 'http://insecure.example/a.png' } }, { t: 'img', a: { src: 'data:image/svg+xml;base64,PHN2Zz4=' } },
  { t: 'p', text: 'ok', s: { base: { color: 'red; } body{display:none', background: 'url(x)', position: 'fixed', padding: '1px 2px 3px 4px 5px', width: 'calc(100vw - 1px)', display: 'flex', fontSize: '12px' }, hover: { color: 'expression(alert(1))' } }, a: { onclick: 'x' } },
  { t: 'main', text: 'nested main', c: [{ t: 'div', c: [] }] }] } }] };
const safe = M.sanitizeSite(evil);
assert.equal(safe.tokens.colors.primary, '#2563eb', 'a malformed colour falls back to the default'); assert.equal(safe.tokens.colors.text, '#123456'); assert.equal(safe.tokens.font, 'system'); assert.equal(safe.tokens.radius, 32); assert.equal(safe.tokens.dark, false);
assert.equal(safe.pages[0].slug, 'pagina-1'); assert.match(safe.pages[0].id, /^p[a-z0-9]+$/);
const kids = safe.pages[0].root.c; assert(!kids.some(k => k.t === 'script'), 'script tags are dropped'); const links = kids.filter(k => k.t === 'a'); assert(links.every(k => !k.a?.href), 'javascript:/data: links are dropped');
assert(kids.filter(k => k.t === 'img').every(k => !k.a?.src), 'insecure or SVG data images are dropped'); const p = kids.find(k => k.t === 'p'); assert.deepEqual(p.s, { base: { display: 'flex', fontSize: '12px' } }, 'only valid declarations survive'); assert(!p.a?.onclick);
assert(!kids.some(k => k.t === 'main'), 'only the page root is <main>'); assert(kids.some(k => k.t === 'div' && k.c?.[0]?.t === 'div'), 'the nested main became a div and kept its child'); assert(!M.renderDocument(safe, safe.pages[0]).match(/javascript:|expression\(|url\(/));
let wide = M.emptySite(); wide.pages[0].root.c = Array.from({ length: 2600 }, () => M.newNode('p', { text: 'x' })); assert.equal(M.sanitizeSite(wide).pages[0].root.c.length, 2499, 'node limit (root counts as one)');
let deep = M.newNode('div'); let cur = deep; for (let i = 0; i < 60; i++) { const n = M.newNode('div'); cur.c = [n]; cur = n; } const dsite = M.emptySite(); dsite.pages[0].root.c = [deep];
let level = 0, node = M.sanitizeSite(dsite).pages[0].root; while (node.c) { node = node.c[0]; level++; } assert(level <= M.LIMITS.depth, 'depth limit');
for (const bad of [null, [], 'x', { pages: [] }, { pages: new Array(21).fill({ root: { t: 'main' } }) }]) assert.throws(() => M.sanitizeSite(bad), /sitio|páginas/i);
const huge = M.emptySite(); huge.pages[0].root.c = Array.from({ length: 400 }, () => M.newNode('p', { text: 'x'.repeat(4900) })); assert.throws(() => M.sanitizeSite(huge), /demasiado grande/);
const dupe = M.emptySite(); dupe.pages.push({ ...M.emptyPage(), slug: dupe.pages[0].slug }); const dd = M.sanitizeSite(dupe); assert.notEqual(dd.pages[0].slug, dd.pages[1].slug, 'slugs stay unique');

// embeds: only three exact shapes; no arbitrary iframes, no scripts, placeholder in the editor, notes bounded
{
  const OSM = 'https://www.openstreetmap.org/export/embed.html?bbox=-3.7%2C40.4%2C-3.6%2C40.5&layer=mapnik&marker=40.4%2C-3.7';
  const good = ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'https://player.vimeo.com/video/123456789', OSM];
  const bad = ['https://evil.example/embed/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ', 'javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1', 'https://www.openstreetmap.org/export/embed.html?bbox=1%2C2%2C3%2C4&layer=mapnik"onload="x', 'https://player.vimeo.com/video/12'];
  const site = M.emptySite(); site.pages[0].root.c = [...good, ...bad].map(src => M.newNode('iframe', { a: { src, title: 'T' }, c: [M.newNode('p', { text: 'x' })] }));
  const out = M.sanitizeSite(site).pages[0].root.c;
  assert.deepEqual(out.map(n => !!n.a?.src), [true, true, true, ...bad.map(() => false)], 'iframe src allowlist'); assert(out.every(n => !n.c), 'iframes have no children');
  const html = M.renderDocument(M.sanitizeSite(site), M.sanitizeSite(site).pages[0]);
  assert.equal((html.match(/<iframe /g) || []).length, 3, 'only allowed frames are emitted'); assert(!/<iframe [^>]*src=""/.test(html)); assert(/sandbox="allow-scripts allow-same-origin allow-presentation"/.test(html));
  const editor = M.renderBody(M.sanitizeSite(site).pages[0].root, { placeholder: true }); assert(!editor.includes('<iframe') && editor.includes('b-embed'), 'editor shows a box instead of loading third parties');
  const det = M.emptySite(); det.pages[0].root.c = [M.newNode('details', { a: { open: 'open', title: 'a"b' }, c: [M.newNode('summary', { text: 'Q' }), M.newNode('p', { text: 'A' })] }), M.newNode('details', { c: [M.newNode('summary', { text: 'Q2' })] })];
  const dh = M.renderBody(M.sanitizeSite(det).pages[0].root); assert(dh.includes('title="a&quot;b"') && /<details [^>]*\bopen\b/.test(dh) && dh.includes('<summary'), 'details/summary with escaped title'); assert.equal((dh.match(/<details [^>]*\bopen\b/g) || []).length, 1, 'only the first starts open');
  const ns = M.emptySite(); ns.notes = [{ id: 'cabc123', node: 'n1abc', text: '  Revisar <b>esto</b>  ', done: true, at: 1700000000000 }, { id: 'bad id', node: '"><x', text: 'ok', done: 'yes', at: 'x' }, { text: '   ' }, null, ...Array.from({ length: 80 }, (_, i) => ({ id: 'c' + i + 'zz', node: '', text: 'n' + i }))];
  const sn = M.sanitizeSite(ns).notes; assert(sn.length > 2 && sn.length <= M.LIMITS.notes, 'notes are capped'); assert.equal(sn[0].text, 'Revisar <b>esto</b>', 'notes are plain text (escaped when shown)'); assert.equal(sn[0].done, true);
  assert.equal(sn[1].node, '', 'a hostile node id is dropped'); assert.equal(sn[1].done, false); assert(!M.renderDocument(M.sanitizeSite(ns), M.sanitizeSite(ns).pages[0]).includes('Revisar'), 'notes never reach the exported page');
  const pos = M.emptySite(); pos.pages[0].root.c = [M.newNode('div', { s: { base: { position: 'absolute', top: '10%', transform: 'translate(-50%, -50%)', overflowX: 'auto', scrollSnapType: 'x mandatory', borderLeft: '2px solid var(--b-primary)' } } }), M.newNode('div', { s: { base: { position: 'fixed', transform: 'rotate(9deg)', top: 'calc(1px)', behavior: 'url(x)' } } })];
  const pc = M.sanitizeSite(pos).pages[0].root.c; assert.deepEqual(pc[0].s.base, { position: 'absolute', top: '10%', transform: 'translate(-50%, -50%)', overflowX: 'auto', scrollSnapType: 'x mandatory', borderLeft: '2px solid var(--b-primary)' }); assert(!pc[1].s, 'fixed position, arbitrary transforms and unknown properties are dropped');
}
console.log('Builder model: whitelists, escaping, layered CSS with breakpoints/hover, limits and hostile-input rejection OK');
