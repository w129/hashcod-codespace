// Traductor del MCSI skill-creation (code-editor/translate-md.mjs): qué líneas se traducen, que el viaje Markdown → HTML → Markdown
// no cambia nada (con un motor que devuelve lo mismo) y que lo protegido sale intacto aunque el motor traduzca y mueva palabras.
//   node tests/test_translate_md.mjs
import assert from 'node:assert/strict';
import { lineKinds, mdToHtml, htmlToMd, splitLine, translateMarkdownLine } from '../first-screen-branched-menu-build/code-editor/translate-md.mjs';

const same = async html => html;
// 1) ida y vuelta exacta
const lines = [
  '# Título del documento', '## Paso 2: instala **todo** con `npm install` y ya', '- Una lista con *cursiva* y _otra_',
  '1. Primero abre [la guía](https://example.com/guía "Guía") y sigue', '- [ ] Tarea pendiente con ~~tachado~~ y ==resaltado==',
  '> Cita con __negrita__ y un enlace <https://hashcodcodespace.dev>', 'Correo: ayuda@hashcod.dev y la nota[^1] y $x^2$ y \\*literal\\*',
  'Texto con <kbd>Ctrl</kbd>+<kbd>S</kbd> y ![logo](/img/logo.png) y {{variable}} y :rocket:', '| Columna | Otra |',
  '   - sangría con **`código` en negrita**  ', 'Línea con salto duro\\',
];
for (const l of lines) assert.equal(await translateMarkdownLine(l, 'text', same), null, `ida y vuelta: ${l}`);

// 2) tipos de línea
const doc = ['---', 'Name: Prueba', 'icon: rocket', '---', '# Hola', '```js', 'const a = "hola";', '```', '$$', 'x = 1', '$$', '<details>', 'oculto', '', '| a | b |', '|---|:--:|', '[ref]: https://x.y', '> [!NOTE]', '> Nota normal', '~~~hashcod-trace', '{}', '~~~', 'fin'].join('\n');
assert.deepEqual(lineKinds(doc), ['front', 'front', 'front', 'front', 'text', 'code', 'code', 'code', 'math', 'math', 'math', 'html', 'html', 'text', 'text', 'table-sep', 'ref', 'alert', 'text', 'code', 'code', 'code', 'text']);
for (const k of ['front', 'code', 'math', 'html', 'table-sep', 'ref', 'alert']) assert.equal(await translateMarkdownLine('hola mundo', k, async () => 'hello world'), null, `no se traduce: ${k}`);
assert.equal(await translateMarkdownLine('---', 'text', async () => 'x'), null, 'sin letras: nada');
assert.equal(await translateMarkdownLine('- ', 'text', async () => 'x'), null, 'marca sola: nada');

// 3) un motor que traduce y reordena (como Bergamot): las marcas y lo protegido quedan en su sitio
const dict = { 'Escribe el ': 'Type the file ', 'nombre': 'name', ' del archivo y pulsa ': ' and press ', ' para guardar.': 'to save.' };
const engine = async html => html.replace(/Escribe el <b>nombre<\/b> del archivo y pulsa (<img data-k="0">) para guardar\./, 'Type the file <b>name</b> and press $1to save.');
assert.equal(await translateMarkdownLine('- Escribe el **nombre** del archivo y pulsa `Enter` para guardar.', 'text', engine), '- Type the file **name** and press `Enter` to save.');
assert.ok(dict);
const linkEngine = async html => html.replace('Abre <a data-k="0">la guía</a> ahora', 'Open <a data-k="0"> the guide </a> now');
assert.equal(await translateMarkdownLine('1. Abre [la guía](https://ex.com/a_b) ahora', 'text', linkEngine), '1. Open [the guide](https://ex.com/a_b) now');
const boldSpaces = async () => 'Install<b> everything </b>now';
assert.equal(await translateMarkdownLine('## Instala **todo** ya', 'text', boldSpaces), '## Install **everything** now', 'espacios fuera de la marca');
const lost = async () => 'Hello';
assert.equal(await translateMarkdownLine('Hola `x`', 'text', lost), 'Hello `x`', 'lo protegido que el motor pierde vuelve al final');
const table = async html => ({ 'Nombre': 'Name', 'Edad': 'Age' })[html] || html;
assert.equal(await translateMarkdownLine('| Nombre | Edad | 42 |', 'text', table), '| Name | Age | 42 |', 'tabla celda por celda');
assert.deepEqual(splitLine('> - [x] hecho  '), { lead: '> - [x] ', body: 'hecho', tail: '  ' });
const { html } = mdToHtml('a <b>&</b> "c"');
assert.equal(html, 'a <img data-k="0">&amp;<img data-k="1"> &quot;c&quot;', 'el HTML del usuario no llega al motor como etiqueta');
assert.equal(htmlToMd('x &amp; y &lt;z&gt;', []), 'x & y <z>');
console.log('OK translate-md: tipos de línea, ida y vuelta exacta, marcas y piezas protegidas tras traducir');
