// Runs tests/*.test.ts: each file is transpiled with TypeScript (CommonJS) and so are the src/ modules it imports.
// Pure modules only (no browser); the editor itself is tested in the browser by tests/e2e/test_vim_motion_studio.js.
const ts = require('typescript'), fs = require('fs'), path = require('path');
const cache = {};
function load(file) {
  if (cache[file]) return cache[file].exports;
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const mod = { exports: {} };
  cache[file] = mod;
  const req = p => {
    if (!p.startsWith('.')) return require(p);
    const base = path.resolve(path.dirname(file), p);
    for (const f of [base + '.ts', base + '/index.ts', base]) if (fs.existsSync(f) && fs.statSync(f).isFile()) return load(f);
    throw new Error('cannot resolve ' + p + ' from ' + file);
  };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports;
}
let passed = 0, failed = 0;
global.test = (name, fn) => { try { fn(); passed++; } catch (e) { failed++; console.error('✗', name, '\n ', e.message); } };
const dir = __dirname;
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.test.ts')).sort()) load(path.join(dir, f));
console.log(`${failed ? 'FAIL' : 'OK'} Vim Motion Studio unit tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
