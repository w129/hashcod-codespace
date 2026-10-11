// The no-AI builder must reproduce the skill's design: every kind x variant passes the skill's own checkers (self_check.py, verify-geometry.py),
// and randomized graphs keep passing the geometry rules (no diagonals, no border-riding segments, no label masks over later nodes).
// Run: node tests/test_diagram_builder.mjs [kindId ...]   (needs python3). DDB_OUT=<dir> keeps the generated HTML files (for screenshots).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildHtml, renderDiagram, KINDS, REGISTRY, TREATMENTS } from '../center-empty-state-build/diagram-builder.js';
import '../center-empty-state-build/diagram-kinds.js';
import { SAMPLES } from '../center-empty-state-build/diagram-samples.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/diagram-design');
const tpl = { light: 'template.html', dark: 'template-dark.html', full: 'template-full.html' };
const dir = process.env.DDB_OUT ? (fs.mkdirSync(process.env.DDB_OUT, { recursive: true }), process.env.DDB_OUT) : fs.mkdtempSync(path.join(os.tmpdir(), 'ddb-'));
const only = process.argv.slice(2);
const py = fs.existsSync('/opt/l8-py/bin/python') ? '/opt/l8-py/bin/python' : 'python3';
let count = 0;
function check(name, model, variant) {
  const rendered = renderDiagram(model, variant === 'dark' ? 'dark' : 'light');
  assert(rendered.svg && rendered.width > 0 && rendered.height > 0, `${name}: rendered`);
  const html = buildHtml(fs.readFileSync(`${root}/assets/${tpl[variant]}`, 'utf8'), rendered, { eyebrow: model.eyebrow, title: model.title, subtitle: model.desc, cards: [{ title: 'Notas', dot: 'coral', items: ['Uno'] }] });
  assert(!/<script|\son\w+=/i.test(html), `${name}: static output`);
  const file = path.join(dir, `${name}-${variant}.html`);
  fs.writeFileSync(file, html);
  for (const script of ['self_check.py', 'verify-geometry.py']) {
    try { execFileSync(py, [`${root}/scripts/${script}`, file], { encoding: 'utf8', stdio: 'pipe' }); }
    catch (e) { assert.fail(`${name} ${variant} ${script}\n${e.stdout}${e.stderr}`); }
  }
  count++;
}

assert.deepEqual(Object.keys(KINDS).sort(), ['bar', 'graph', 'layers', 'pyramid', 'quadrant', 'sequence', 'timeline']);
const all = { ...SAMPLES, ...Object.fromEntries(Object.entries(REGISTRY).map(([id, k]) => [id, k.sample])) };
for (const [name, model] of Object.entries(all)) if (!only.length || only.includes(name)) for (const variant of ['light', 'dark', 'full']) {
  check(name, model, variant);
  if (REGISTRY[name]) {                                                           // registered kinds must survive empty / partial models
    for (const partial of [{ kind: name }, { ...model, ...Object.fromEntries((REGISTRY[name].spec?.lists || []).map(l => [l.key, []])) }]) assert(renderDiagram(partial, 'light').svg, `${name}: renders an empty model`);
  }
}
if (only.length) { console.log(`Diagram builder (${only.join(', ')}): OK (${count} documents)`); process.exit(0); }

// untrusted text is escaped, never markup
const evil = { kind: 'graph', title: '<img src=x onerror=alert(1)>', nodes: [{ id: 'a', name: '"><script>alert(1)</script>' }, { id: 'b', name: 'B' }], edges: [{ from: 'a', to: 'b', label: '<b>' }] };
const evilSvg = renderDiagram(evil).svg;
assert(!/<script|<img|<b>/i.test(evilSvg), 'text is escaped');

// randomized graphs (seeded): the router must keep every rule
let seed = 20261011; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const kinds = Object.keys(TREATMENTS);
for (let n = 0; n < 12; n++) {
  const size = 3 + Math.floor(rnd() * 6), nodes = Array.from({ length: size }, (_, i) => ({ id: `n${i}`, name: `Nodo ${i}`, sub: rnd() > .5 ? 'detalle' : '', treatment: kinds[Math.floor(rnd() * kinds.length)] }));
  const edges = []; for (let i = 1; i < size; i++) edges.push({ from: `n${Math.floor(rnd() * i)}`, to: `n${i}`, label: rnd() > .5 ? 'FLUJO' : '', style: ['default', 'accent', 'link'][Math.floor(rnd() * 3)], dashed: rnd() > .8 });
  if (size > 4 && rnd() > .4) edges.push({ from: `n${size - 1}`, to: 'n0', label: 'RET', dashed: true });
  check(`random${n}`, { kind: 'graph', direction: rnd() > .5 ? 'LR' : 'TB', title: `Aleatorio ${n}`, desc: 'Grafo aleatorio para probar el enrutado.', nodes, edges }, 'light');
}
console.log(`Diagram builder: OK (${count} documents checked by the skill's own scripts)`);
