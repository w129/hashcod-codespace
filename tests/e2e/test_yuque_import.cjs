const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const esbuild = require('../../center-empty-state-build/node_modules/esbuild');
const root = path.resolve(__dirname, '../..');
const output = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'yuque-import-')), 'import.cjs');
esbuild.buildSync({ entryPoints: [path.join(root, 'center-empty-state-build/yuque-import.js')], outfile: output, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
const { prepareYuqueImport } = require(output);
const MiB = 1024 * 1024;
let reads = 0;
function file(name, content = '# Texto', size) {
  const bytes = typeof content === 'string' ? Buffer.from(content) : content;
  return { name: name.split('/').pop(), webkitRelativePath: name.includes('/') ? name : '', size: size ?? bytes.length, async arrayBuffer() { reads++; return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); } };
}
async function rejects(input, pattern) { await assert.rejects(prepareYuqueImport(input), pattern); }
async function main() {
  const original = '---\ntitle: "Notas de Emil: nube"\nurl: https://www.yuque.com/emil/arquitectura/docker\n---\n\n# Docker\n\n[Enlace](../Otra.md)\n![imagen](../assets/cover.png)';
  reads = 0;
  const result = await prepareYuqueImport([file('storage/Cuaderno/Notas.md', original), file('storage/.meta/repo.json', '{}'), file('storage/assets/Imagen.md', 'no leer'), file('storage/Cuaderno/Otra.markdown', '# Otra'), file('storage/image.png', Buffer.from([0, 1]))]);
  assert.equal(result.documents.length, 2); assert.equal(result.skipped, 3); assert.equal(reads, 2);
  assert.equal(result.documents[0].title, 'Notas de Emil: nube'); assert.equal(result.documents[0].content, original);
  assert.equal(result.documents[0].sourceUrl, 'https://www.yuque.com/emil/arquitectura/docker');
  assert.equal(result.documents[1].title, 'Otra');
  assert.deepEqual(result.warnings, []);
  const unicode = '\ufeff---\r\ntitle: >-\r\n  Introducción a\r\n  la nube ☁\r\nurl: https://yuque.com/emil/book/doc\r\n---\r\n\r\nContenido';
  const parsed = (await prepareYuqueImport([file('Título.md', unicode)])).documents[0];
  assert.equal(parsed.title, 'Introducción a la nube ☁'); assert.equal(parsed.content, unicode);
  assert.equal((await prepareYuqueImport([file('Sin cabecera.md', '# Buen día')])).documents[0].title, 'Sin cabecera');
  for (const url of ['javascript:alert(1)', 'https://www.yuque.com.evil.test/x', 'https://user:pass@yuque.com/x', 'https://yuque.com:8443/x', 'http://yuque.com/x']) {
    const warning = await prepareYuqueImport([file('unsafe.md', `---\ntitle: Seguro\nurl: ${url}\n---\nTexto`)]);
    assert.equal(warning.documents[0].sourceUrl, ''); assert.equal(warning.warnings.length, 1);
  }
  for (const content of ['---\ntitle: Uno\ntitle: Dos\n---\nTexto', '---\ntitle: {x: uno}\n---\nTexto', '---\nurl: [a,b]\n---\nTexto', '---\ntitle: &x Hola\nother: *x\n---\nTexto', '---\n- uno\n---\nTexto', '---\ntitle: x\nTexto', `---\ntitle: ${'a'.repeat(17 * 1024)}\n---\nTexto`]) await rejects([file('invalid.md', content)], /cabecera|campo/);
  for (const name of ['../escape.md', '/absolute.md', 'C:/absolute.md', 'folder\\escape.md', 'a//b.md', 'a/./b.md', 'a/../b.md', 'a/\0x.md', `${'a'.repeat(513)}.md`]) await rejects([file(name)], /ruta/);
  await rejects([file('bad.md', Buffer.from([0xc3, 0x28]))], /UTF-8/);
  await rejects([file('bad.md', '# x\0')], /nulos/);
  await rejects([file('same.md'), file('same.md')], /duplicadas/);
  await rejects([file('large.md', 'x', MiB + 1)], /1 MB/);
  await rejects([file('fake.md', 'x'.repeat(MiB + 1), 1)], /UTF-8/);
  await rejects(Array.from({ length: 17 }, (_, i) => file(`${i}.md`, 'x', MiB)), /16 MB/);
  // File bytes alone fit 16 MiB; titles count towards the same store quota.
  await rejects(Array.from({ length: 16 }, (_, i) => file(`${i}.md`, 'x'.repeat(MiB))), /UTF-8|16 MB/);
  const previousTitleBytes = 15 * Buffer.byteLength('00');
  await rejects(Array.from({ length: 16 }, (_, i) => file(`${String(i).padStart(2, '0')}.md`, 'x'.repeat(i === 15 ? MiB - previousTitleBytes : MiB))), /16 MB de Markdown y títulos/);
  await rejects(Array.from({ length: 201 }, (_, i) => file(`${i}.md`)), /200/);
  await rejects(Array.from({ length: 5001 }, (_, i) => file(`${i}.txt`)), /5000/);
  await rejects([file('.hidden.md'), file('assets/image.png', 'x')], /No se encontraron/);
  const edge = await prepareYuqueImport([file('edge.md', 'é'.repeat(MiB / 2))]); assert.equal(Buffer.byteLength(edge.documents[0].content), MiB);
  console.log('PASS: Yuque exporter front matter, UTF-8, local paths, ignored assets, hostile YAML and batch bounds');
}
main().finally(() => fs.rmSync(path.dirname(output), { recursive: true, force: true })).catch(error => { console.error(error); process.exitCode = 1; });
