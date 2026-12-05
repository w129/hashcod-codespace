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
assert.deepEqual(lineKinds(doc), ['front', 'front', 'front', 'front', 'text', 'code', 'code:js', 'code', 'math', 'math', 'math', 'html', 'html', 'text', 'text', 'table-sep', 'ref', 'alert', 'text', 'code', 'code', 'code', 'text']);
for (const k of ['front', 'code', 'math', 'html', 'table-sep', 'ref', 'alert']) assert.equal(await translateMarkdownLine('hola mundo', k, async () => 'hello world'), null, `no se traduce: ${k}`);
assert.equal(await translateMarkdownLine('---', 'text', async () => 'x'), null, 'sin letras: nada');

// 2b) componentes del editor: Trace, diagrama, tarjeta de repositorio y comentarios de los bloques de código
const comp = ['~~~hashcod-trace', '{"id":"trace-h0ml6bel","icon":"pencil","color":"default","status":"normal","language":"typescript","diff":false,"open":true}',
  'Nacimiento del proceso', 'Se crea **el proceso** y se valida', '\\---code---', '---code---', '// Escribe tu código aquí', 'const url = "https://x.y/hola"; // al final no',
  '~~~', '~~~hashcod-diagram', 'title "Flujo de alta"', 'node inicio "Inicio" start', 'inicio -> fin "sigue"', '# nota del diagrama', '~~~',
  '~~~hashcod-repo', 'https://github.com/owner/repositorio', '~~~', '```python', '#!/usr/bin/env python', '# Calcula el total', 'total = suma("hola")', '```',
  '```sql', '-- Busca los usuarios', '```', '```css', '/* Color principal */', '```', '```', '// sin lenguaje', '```'].join('\n');
assert.deepEqual(lineKinds(comp), ['code', 'code', 'trace-title', 'trace-text', 'code', 'code', 'code:typescript', 'code:typescript', 'code',
  'code', 'diagram', 'diagram', 'diagram', 'diagram', 'code', 'code', 'code', 'code', 'code', 'code:python', 'code:python', 'code:python', 'code',
  'code', 'code:sql', 'code', 'code', 'code:css', 'code', 'code', 'code', 'code']);
const en = { 'Nacimiento del proceso': 'Birth of the process', 'Escribe tu código aquí': 'Write your code here', 'Flujo de alta': 'Sign-up flow', 'Inicio': 'Start',
  'sigue': 'continues', 'Calcula el total': 'Calculates the total', 'Busca los usuarios': 'Find the users', 'Color principal': 'Main color' };
const cdict = async html => en[html] ?? html.replace('el proceso', 'the process').replace('Se crea ', 'It creates ').replace(' y se valida', ' and validates it');
const k = lineKinds(comp), L = comp.split('\n'), tr = async n => translateMarkdownLine(L[n], k[n], cdict);
assert.equal(await tr(1), null, 'los datos JSON de Trace no se tocan');
assert.equal(await tr(2), 'Birth of the process', 'título de Trace');
assert.equal(await tr(3), 'It creates **the process** and validates it', 'descripción de Trace (Markdown)');
assert.equal(await tr(4), null, 'línea escapada de la descripción');
assert.equal(await tr(6), '// Write your code here', 'comentario del código de Trace');
assert.equal(await tr(7), null, 'una línea con código no se toca, aunque lleve comentario al final');
assert.equal(await tr(10), 'title "Sign-up flow"');
assert.equal(await tr(11), 'node inicio "Start" start', 'la etiqueta sí, el id y la forma no');
assert.equal(await tr(12), 'inicio -> fin "continues"');
assert.equal(await tr(13), null, 'comentario del diagrama: se queda');
assert.equal(await tr(16), null, 'tarjeta de repositorio');
assert.equal(await tr(19), null, 'shebang');
assert.equal(await tr(20), '# Calculates the total');
assert.equal(await tr(21), null, 'código Python');
assert.equal(await tr(24), '-- Find the users');
assert.equal(await tr(27), '/* Main color */');
assert.equal(await tr(30), null, 'bloque sin lenguaje: nada');
assert.equal(await translateMarkdownLine('node a "Dice \\"hola\\""', 'diagram', async h => h.replace('hola', 'hi').replace('Dice', 'Says')), 'node a "Says \\"hi\\""', 'comillas escapadas en la etiqueta');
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
// 3b) lo que antes se perdía: emojis, citas dentro de listas (y al revés) y tablas dentro de una cita
assert.deepEqual(splitLine('2. > una cita importante'), { lead: '2. > ', body: 'una cita importante', tail: '' });
assert.deepEqual(splitLine('- > cita en lista'), { lead: '- > ', body: 'cita en lista', tail: '' });
assert.deepEqual(splitLine('> > ## Título anidado'), { lead: '> > ## ', body: 'Título anidado', tail: '' });
assert.deepEqual(splitLine('2024. fue un año'), { lead: '2024. ', body: 'fue un año', tail: '' }, 'como antes: «N. » es una lista');
assert.deepEqual(splitLine('1.5 metros'), { lead: '', body: '1.5 metros', tail: '' });
assert.equal(mdToHtml('Hola 😀 y 👨‍👩‍👧 y ❤️ y 🇪🇸 fin').html, 'Hola <img data-k="0"> y <img data-k="1"> y <img data-k="2"> y <img data-k="3"> fin', 'cada emoji es una pieza entera');
const emo = async html => html.replace('Texto con emoji', 'Text with emoji').replace('al final', 'at the end');
assert.equal(await translateMarkdownLine('Texto con emoji 😀 al final', 'text', emo), 'Text with emoji 😀 at the end');
assert.equal(await translateMarkdownLine('Texto con emoji 😀 al final', 'text', async () => 'Text with emoji at the end'), 'Text with emoji at the end 😀', 'si el motor lo pierde, vuelve al final');
assert.equal(await translateMarkdownLine('2. > una cita', 'text', async h => h.replace('una cita', 'a quote')), '2. > a quote');
assert.equal(await translateMarkdownLine('> | Nombre | Edad |', 'text', table), '> | Name | Age |', 'tabla dentro de una cita');
const { html } = mdToHtml('a <b>&</b> "c"');
assert.equal(html, 'a <img data-k="0">&amp;<img data-k="1"> &quot;c&quot;', 'el HTML del usuario no llega al motor como etiqueta');
assert.equal(htmlToMd('x &amp; y &lt;z&gt;', []), 'x & y <z>');
console.log('OK translate-md: tipos de línea, ida y vuelta exacta, marcas y piezas protegidas tras traducir');
