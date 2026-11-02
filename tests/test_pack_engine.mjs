// Pack engine: one document from many files, secret redaction, comment stripping, structure-only compression, deterministic output.
import assert from 'node:assert/strict';
import { classify, scanSecrets, stripComments, compressCode, buildTree, pack, estimateTokens, extOf } from '../center-empty-state-build/pack-engine.js';

assert.equal(classify('a.PDF'), 'pdf'); assert.equal(classify('x.ts'), 'text'); assert.equal(classify('x.png', 'image/png'), 'binary'); assert.equal(classify('notas', 'text/plain'), 'text');
assert.equal(extOf('dir/File.Name.TXT'), 'txt'); assert.equal(extOf('Dockerfile'), 'dockerfile');

// secrets
const pemHead = '-----BEGIN ' + 'PRIVATE KEY-----';   // split so the repository secret scanner does not flag this fake fixture
const aws = 'AKIA' + 'ABCDEFGHIJKLMNOP', gh = 'ghp_' + 'a'.repeat(36), ant = 'sk-ant-' + 'x'.repeat(30);
const sample = `const a = "${aws}";\nconst t = '${gh}';\nANTHROPIC=${ant}\npassword = "hunter2hunter2"\n${pemHead}\nMIIabc\n-----END PRIVATE KEY-----\nurl=https://user:pa55word@host.example/x\nok = 12345`;
const r = scanSecrets(sample, true);
assert(!r.text.includes(aws) && !r.text.includes(gh) && !r.text.includes(ant) && !r.text.includes('hunter2hunter2') && !r.text.includes('MIIabc') && !r.text.includes('pa55word'), 'every secret is redacted');
assert(r.text.includes('ok = 12345'), 'ordinary text is untouched');
assert(r.findings.length >= 6 && r.findings.every(f => f.line >= 1), 'findings carry rule and line');
assert.equal(scanSecrets(sample, false).text, sample, 'with redaction off the text is unchanged but secrets are still reported');
assert(scanSecrets(sample, false).findings.length >= 6);

// transforms
assert.equal(stripComments('a // x\n// full\nb /* c */ d', 'js').trim().replace(/\s+/g, ' '), 'a // x b d'.replace('// x', '// x'));
assert(!stripComments('x = 1\n# note\ny = 2', 'py').includes('note'));
assert(stripComments('#!/bin/sh\n# c\necho', 'sh').includes('#!/bin/sh'), 'shebang kept');
const code = 'import fs from "fs";\n\nexport function add(a, b) {\n  const s = a + b;\n  return s;\n}\n\nclass Foo {\n  run() {\n    doWork();\n  }\n}\n';
const compressed = compressCode(code, 'js');
assert(compressed.includes('import fs') && compressed.includes('export function add') && compressed.includes('class Foo') && !compressed.includes('doWork') && compressed.includes('⋮----'), 'compression keeps structure only');
assert.equal(buildTree(['b.txt', 'a/z.md', 'a/y/q.js']), 'a/\n  y/\n    q.js\n  z.md\nb.txt');

// pack
const entries = [{ path: 'src/b.js', text: code + '\n// c\n' }, { path: 'a.txt', text: 'hola\n\n\n\nmundo' }, { path: 'cfg.env', text: 'API_KEY=' + 'z'.repeat(20) }];
const skipped = [{ path: 'foto.png', reason: 'archivo binario' }];
const when = { generatedAt: '2026-10-11T00:00:00Z' };
for (const format of ['xml', 'markdown', 'plain']) {
  const out = pack(entries, skipped, { format, header: 'Resume el proyecto.' }, when);
  assert(out.text.indexOf('a.txt') < out.text.indexOf('src/b.js'), format + ': sorted by path');
  assert(!out.text.includes('z'.repeat(20)), format + ': secret hidden');
  assert(out.text.includes('foto.png') && out.text.includes('Resume el proyecto.') && out.text.includes('hola\n\nmundo'), format + ': skipped, instructions and normalized blank lines');
  assert.equal(out.stats.files, 3); assert.equal(out.stats.skipped, 1); assert.equal(out.stats.secrets, 1);
  assert.equal(JSON.stringify(out), JSON.stringify(pack(entries, skipped, { format, header: 'Resume el proyecto.' }, when)), format + ': deterministic');
}
const small = pack(entries, [], { compress: true, removeComments: true, lineNumbers: true, redact: false }, when);
assert(small.text.includes('   1: ') && small.text.includes('z'.repeat(20)) && small.stats.secrets === 1, 'options apply; redaction can be disabled');
const cut = pack([{ path: 'big.txt', text: 'x'.repeat(5000) }], [], { maxCharsPerFile: 1000 }, when);
assert(cut.files[0].truncated && cut.files[0].chars <= 1000 && cut.text.includes('se cortaron'), 'oversized files are cut and said so');
assert.equal(pack([], [], {}, when).stats.files, 0);
assert.equal(estimateTokens('x'.repeat(40)), 10);
console.log('Pack engine: OK');
