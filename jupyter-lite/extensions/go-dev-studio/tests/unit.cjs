// Unit tests of the extension's pure logic (no browser): the go test -v parser and helpers. TypeScript is transpiled on the fly.
const ts = require('typescript'), fs = require('fs'), path = require('path'), assert = require('assert');
function load(rel) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', rel), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', 'require', js)(m, m.exports, require);
  return m.exports;
}
const { TestParser, runPattern } = load('tools/test-lab/parse.ts');
const out = `=== RUN   TestDoble
=== RUN   TestDoble/dos
=== RUN   TestDoble/falla
    value.go:584: esperaba 5
    calc_test.go:9: con archivo real
--- FAIL: TestDoble (0.00s)
    --- PASS: TestDoble/dos (0.00s)
    --- FAIL: TestDoble/falla (0.01s)
=== RUN   TestSalta
    value.go:584: todavía no
--- SKIP: TestSalta (0.00s)
goos: js
goarch: wasm
BenchmarkDoble
     100	        28.29 ns/op
BenchmarkOtra 	 2000	 5.5 ns/op	 0 B/op
FAIL
`;
const p = new TestParser(new Set(['calc_test.go']));
for (let i = 0; i < out.length; i += 7) p.push(out.slice(i, i + 7)); // arbitrary chunks
const r = p.end();
assert.equal(r.final, 'FAIL');
assert.deepEqual([r.passed, r.failed, r.skipped], [1, 1, 1]);
const doble = r.tests.find(t => t.name === 'TestDoble');
assert.equal(doble.status, 'fail');
assert.equal(doble.children.length, 2);
const falla = doble.children.find(c => c.name === 'TestDoble/falla');
assert.deepEqual(falla.output, ['esperaba 5', 'calc_test.go:9: con archivo real']);
assert.equal(falla.seconds, 0.01);
assert.deepEqual(r.benches.map(b => [b.name, b.n, b.nsPerOp]), [['BenchmarkDoble', 100, 28.29], ['BenchmarkOtra', 2000, 5.5]]);
assert.equal(runPattern('TestDoble/caso 1'), '^TestDoble$/^caso 1$');
assert.equal(runPattern('TestX.Y'), '^TestX\\.Y$');
const { plainSnippet } = (() => { const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'tools/completion/provider.ts'), 'utf8'); const m = /export function plainSnippet[^\n]*\n/.exec(src)[0]; return load_inline(m); })();
function load_inline(code) { const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText; const m = { exports: {} }; new Function('module', 'exports', js)(m, m.exports); return m.exports; }
assert.equal(plainSnippet('for ${1:i}, ${2:v} := range xs {\n\t$0\n}'), 'for i, v := range xs {\n\t\n}');
console.log('OK extension unit tests: test output parser, run patterns, snippets');
