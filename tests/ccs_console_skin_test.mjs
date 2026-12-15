// La piel de consola Tk de /CCS vive en el dist que sirve el servidor Go.
// Comprueba el enlace, el relieve y que no pide recursos externos (CSP self).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'ccs-botica/ipv6-web/dist/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'ccs-botica/ipv6-web/dist/assets/ccs-console.css'), 'utf8');

assert.match(html, /class="[^"]*\bccs-console\b/);
assert.match(html, /href="\.\/assets\/ccs-console\.css"/);
assert.match(css, /section\[aria-label="Terminal interactiva #!ccs"\]/);
assert.match(css, /border-bottom:\s*2px groove/);
assert.match(css, /caret-shape:\s*block/);
assert.match(css, /caret-color:\s*var\(--ccs-caret\)/);
assert.match(css, /prefers-reduced-motion:\s*reduce/);
assert.match(css, /button:active/);
assert.match(css, /color-scheme:\s*light dark/);
assert.doesNotMatch(css, /https?:\/\//);
assert.doesNotMatch(css, /@import/);

console.log('ccs console skin: ok');
