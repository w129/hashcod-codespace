// Runs the compiled analysis engine (dist/godev-analysis.wasm) in Node the way the browser worker does, and checks real answers.
const fs = require('fs'), path = require('path'), assert = require('assert');
const dist = path.join(__dirname, '..', 'dist');
globalThis.postMessage = () => {};
require(path.join(dist, 'wasm_exec.js'));
(async () => {
  const go = new Go();
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(path.join(dist, 'godev-analysis.wasm')), go.importObject);
  go.run(instance);
  const A = globalThis.godevAnalysis;
  assert.equal(A.load(new Uint8Array(fs.readFileSync(path.join(dist, 'std.types.gz')))), '');
  const call = (m, p) => { const r = JSON.parse(A.call(m, JSON.stringify(p))); if (r.error) throw new Error(m + ': ' + r.error); return r.result; };
  const src = 'package main\n\nimport "fmt"\n\nfunc main() {\n\tn := 65\n\tfmt.Printf("%d\\n", "x")\n\tfmt.Println(string(n))\n}\n';
  let t = Date.now();
  const d = call('diagnostics', { files: { 'a/main.go': src }, file: 'a/main.go' });
  const first = Date.now() - t;
  assert(d.findings.some(f => f.source.includes('printf')), 'printf finding');
  assert(d.findings.some(f => f.source.includes('stringintconv')), 'stringintconv finding');
  t = Date.now();
  const c = call('complete', { files: { 'a/main.go': src.replace('n := 65', 'n := 65\n\tfmt.Pr') }, file: 'a/main.go', offset: src.indexOf('n := 65') + 'n := 65\n\tfmt.Pr'.length });
  assert(c.items.some(i => i.label === 'Printf'), 'completion Printf');
  console.log(`OK wasm engine: ${d.findings.length} findings (first ${first} ms), completion ${Date.now() - t} ms, ${c.items.length} items`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
