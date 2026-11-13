// Unit tests of the core (no browser): TypeScript transpiled on the fly, imports between src/ files resolved here, and the REAL
// engine (go/dist/cns.wasm: libcni + host-local allocator) loaded with Go's wasm_exec.js. Build the engine first:
//   bash scripts/build-engine.sh        then        node tests/unit/run.cjs
const ts = require('typescript'), fs = require('fs'), path = require('path');
const SRC = path.join(__dirname, '..', '..', 'src');
const cache = new Map();
function load(file) {
  const abs = path.resolve(SRC, file.endsWith('.ts') ? file : file + '.ts');
  if (cache.has(abs)) return cache.get(abs).exports;
  const js = ts.transpileModule(fs.readFileSync(abs, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const m = { exports: {} };
  cache.set(abs, m);
  const req = id => id.startsWith('.') ? load(path.relative(SRC, path.resolve(path.dirname(abs), id))) : require(id);
  new Function('module', 'exports', 'require', js)(m, m.exports, req);
  return m.exports;
}
async function engine() {
  const dist = process.env.CNS_DIST || path.join(__dirname, '..', '..', 'go', 'dist');
  require(path.join(dist, 'wasm_exec.js'));
  const go = new globalThis.Go();
  globalThis.dispatchEvent = () => true; globalThis.Event = class { constructor(t) { this.type = t; } };
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(path.join(dist, 'cns.wasm')), go.importObject);
  go.run(instance);
  await new Promise(r => setTimeout(r, 50));
  const e = globalThis.cnsEngine;
  return { validate: t => JSON.parse(e.validate(t)), allocate: async q => JSON.parse(e.allocate(JSON.stringify(q))), capabilities: () => JSON.parse(e.capabilities()) };
}
global.__load = load;
(async () => {
  const eng = await engine();
  let n = 0;
  for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith('.test.cjs')).sort()) {
    const tests = require(path.join(__dirname, f));
    for (const [name, fn] of Object.entries(tests)) {
      try { await fn({ load, eng }); n++; } catch (e) { console.error(`FAIL ${f} › ${name}\n`, e); process.exit(1); }
    }
    console.log(`ok ${f}`);
  }
  console.log(`Container Network Studio unit: ${n} tests OK`);
  process.exit(0);
})();
