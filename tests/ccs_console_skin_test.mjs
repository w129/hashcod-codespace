// La piel del laboratorio /CCS vive en el dist que sirve el servidor Go.
// Comprueba el enlace, que el cromo ya no es Tk, y que no pide recursos externos.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'ccs-botica/ipv6-web/dist/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'ccs-botica/ipv6-web/dist/assets/ccs-console.css'), 'utf8');
const bundle = fs.readFileSync(path.join(root, 'ccs-botica/ipv6-web/dist/assets/index-D9izIdr0.js'), 'utf8');
const iconsJs = fs.readFileSync(path.join(root, 'ccs-botica/ipv6-web/dist/assets/ccs-icons.js'), 'utf8');

assert.match(html, /class="[^"]*\bccs-console\b/);
assert.match(html, /href="\.\/assets\/ccs-console\.css"/);
assert.match(css, /section\[aria-label="Terminal interactiva #!ccs"\]/);
assert.match(css, /--ccs-line/);
assert.match(css, /--ccs-radius:\s*16px/);
assert.match(css, /Inter, ui-sans-serif/);
assert.match(css, /caret-shape:\s*block/);
assert.match(css, /caret-color:\s*var\(--ccs-caret\)/);
assert.match(css, /prefers-reduced-motion:\s*reduce/);
assert.match(css, /button:active/);
assert.match(css, /color-scheme:\s*light dark/);
assert.doesNotMatch(css, /groove|Tahoma|#d9d9d9/);
assert.doesNotMatch(css, /https?:\/\//);
assert.doesNotMatch(css, /@import/);

const scriptAt = html.indexOf('src="./assets/ccs-icons.js"');
const moduleAt = html.indexOf('src="./assets/index-D9izIdr0.js"');
assert.ok(scriptAt > -1 && scriptAt < moduleAt, 'ccs-icons.js debe cargarse antes del módulo');
assert.match(bundle, /window\.__ccsIcons&&window\.__ccsIcons\.icons/);
assert.doesNotMatch(iconsJs, /https?:\/\/|fetch\(|XMLHttpRequest|new Image|@import/);

const needed = new Set();
for (const match of bundle.matchAll(/name:"([a-z0-9-]+)"/g)) {
  if (match[1] !== 'a') needed.add(match[1]);
}
const declared = [...iconsJs.matchAll(/"([a-z0-9-]+)":\s*\{/g)].map((m) => m[1]);
for (const name of needed) {
  assert.ok(declared.includes(name), `falta el icono original ${name}`);
}

console.log('ccs console skin: ok');
