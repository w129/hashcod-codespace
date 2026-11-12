// Runs dist/godev-runner.wasm in Node the way the browser worker does: a fresh instance per job, output captured from fs.writeSync.
const fs = require('fs'), path = require('path'), assert = require('assert');
const dist = path.join(__dirname, '..', 'dist');
require(path.join(dist, 'wasm_exec.js'));
const mod = new WebAssembly.Module(fs.readFileSync(path.join(dist, 'godev-runner.wasm')));
let out = '';
const realWrite = globalThis.fs.writeSync;
globalThis.fs.writeSync = (fd, buf) => { if (fd === 1 || fd === 2) { out += Buffer.from(buf).toString(); return buf.length; } return realWrite(fd, buf); };
async function fresh() {
  const go = new Go();
  const inst = await WebAssembly.instantiate(mod, go.importObject);
  go.run(inst);
  await new Promise(r => setTimeout(r, 0));
  return globalThis.godevRunner;
}
const files = {
  'p/go.mod': 'module example.com/p\n\ngo 1.24\n',
  'p/main.go': 'package main\n\nimport "fmt"\n\nfunc suma(a, b int) int { return a + b }\n\nfunc main() {\n\tx := suma(2, 3)\n\tfmt.Println("resultado", x)\n}\n',
  'p/calc/calc.go': 'package calc\n\nfunc Doble(n int) int { return n * 2 }\n',
  'p/calc/calc_test.go': 'package calc\n\nimport "testing"\n\nfunc TestDoble(t *testing.T) {\n\tt.Run("dos", func(t *testing.T) { if Doble(2) != 4 { t.Fatal("mal") } })\n\tt.Run("falla", func(t *testing.T) { t.Errorf("esperaba %d", 5) })\n}\n\nfunc TestSalta(t *testing.T) { t.Skip("todavía no") }\n\nfunc BenchmarkDoble(b *testing.B) { for i := 0; i < b.N; i++ { Doble(i) } }\n',
};
(async () => {
  let R = await fresh();
  let res = JSON.parse(await R.run(JSON.stringify({ files, dir: 'p' })));
  assert(res.result && res.result.ok, JSON.stringify(res));
  assert(out.includes('resultado 5'), out);
  out = '';
  R = await fresh();
  const list = JSON.parse(R.tests(JSON.stringify({ files, dir: 'p/calc' }))).result;
  assert.deepEqual(list, { tests: ['TestDoble', 'TestSalta'], benchmarks: ['BenchmarkDoble'] });
  R = await fresh();
  res = JSON.parse(await R.test(JSON.stringify({ files, dir: 'p/calc' })));
  assert(res.result && res.result.ok === false, JSON.stringify(res));
  for (const s of ['=== RUN   TestDoble/dos', '--- PASS: TestDoble/dos', '--- FAIL: TestDoble/falla', 'esperaba 5', '--- SKIP: TestSalta', 'FAIL'])
    assert(out.includes(s), 'test output lacks ' + s + ':\n' + out);
  out = '';
  R = await fresh();
  res = JSON.parse(await R.test(JSON.stringify({ files, dir: 'p/calc', run: '^$', bench: '.', benchtime: '100x' })));
  assert(res.result && res.result.ok, JSON.stringify(res));
  assert(/BenchmarkDoble\s+100\s+[\d.]+ ns\/op/.test(out), 'benchmark line:\n' + out);
  out = '';
  R = await fresh();
  res = JSON.parse(await R.test(JSON.stringify({ files, dir: 'p/calc', run: 'TestDoble/dos' })));
  assert(res.result.ok && out.includes('--- PASS: TestDoble/dos') && !out.includes('falla'), 'single subtest:\n' + out);
  out = '';
  R = await fresh();
  const events = [];
  let wake;
  const bps = JSON.parse(R.debug(JSON.stringify({ files, dir: 'p', breakpoints: { 'p/main.go': [9] } }), e => { const ev = JSON.parse(e); if (!ev.reason.startsWith('goroutine')) { events.push(ev); wake && wake(); } }));
  assert(bps.result[0].valid, JSON.stringify(bps));
  const next = () => new Promise(r => { if (events.length) return r(events.shift()); wake = () => { wake = null; r(events.shift()); }; });
  let ev = await next();
  assert.equal(ev.reason, 'breakpoint'); assert.equal(ev.line, 9);
  const vars = JSON.parse(R.dbg(JSON.stringify({ op: 'variables', g: ev.goroutine, frame: 0 }))).result;
  assert(vars.some(v => v.name === 'x' && v.value === '5'), JSON.stringify(vars));
  R.dbg(JSON.stringify({ op: 'continue', g: ev.goroutine }));
  do { ev = await next(); } while (ev.reason !== 'terminated');
  assert(out.includes('resultado 5'));
  console.log('OK wasm runner: run, tests (subtests, skip, failure), benchmark, debugger');
  process.exit(0);
})().catch(e => { console.error(e); console.error(out); process.exit(1); });
