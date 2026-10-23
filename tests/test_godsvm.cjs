// The data-structure VM (opencode-build/gods-vm/main.go, the REAL github.com/emirpasic/gods/v2 types
// compiled with GOOS=js GOARCH=wasm via gods-vm/build.sh): runs gods.wasm directly in Node with Go's own
// wasm_exec.js glue, the same way opencode-build/src/godsvm.js runs it in the browser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '../opencode-build/gods-vm');
const wasmPath = path.join(dir, 'gods.wasm');
const execPath = path.join(dir, 'wasm_exec.js');

async function makeEval() {
  assert.ok(fs.existsSync(wasmPath), 'gods.wasm must be built (run gods-vm/build.sh) and committed');
  assert.ok(fs.existsSync(execPath), 'wasm_exec.js must be vendored (run gods-vm/build.sh) and committed');
  const sandbox = {};
  // wasm_exec.js is a plain browser script (sets globalThis.Go); give it a minimal globalThis-like object.
  global.require ??= require; // wasm_exec_node fallback paths aren't used by the browser build, but be safe
  const code = fs.readFileSync(execPath, 'utf8');
  // eslint-disable-next-line no-new-func
  new Function(code)(); // runs in this module's real global scope, defining global.Go
  const Go = global.Go;
  const go = new Go();
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasmPath), go.importObject);
  const donePromise = go.run(instance); // never resolves (main.go blocks in `select {}`); don't await it
  void donePromise;
  for (let i = 0; i < 500 && typeof global.godsEval !== 'function'; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(typeof global.godsEval, 'function', 'godsEval must be registered by main.go');
  void sandbox;
  return script => global.godsEval(script);
}

test('stack: real LIFO order from arraystack', async () => {
  const run = await makeEval();
  const out = run('stack push a\nstack push b\nstack push c\nstack pop\nstack pop\nstack peek');
  assert.match(out, /stack pop -> c/);
  assert.match(out, /stack pop -> b/);
  assert.match(out, /stack peek -> a/);
});

test('queue: real FIFO order from arrayqueue', async () => {
  const run = await makeEval();
  const out = run('queue enqueue x\nqueue enqueue y\nqueue enqueue z\nqueue dequeue\nqueue dequeue');
  assert.match(out, /queue dequeue -> x/);
  assert.match(out, /queue dequeue -> y/);
});

test('list: indexed access from arraylist', async () => {
  const run = await makeEval();
  const out = run('list add a\nlist add b\nlist add c\nlist get 1\nlist get 99\nlist contains b\nlist contains zzz');
  assert.match(out, /list get 1 -> b/);
  assert.match(out, /list get 99: fuera de rango/);
  assert.match(out, /list contains b -> true/);
  assert.match(out, /list contains zzz -> false/);
});

test('set: real dedup from hashset', async () => {
  const run = await makeEval();
  const out = run('set add x\nset add x\nset add y\nvalues set');
  const m = out.match(/set values: \[(.*)\]/);
  assert.ok(m, 'values line present');
  const items = m[1].split(' ').filter(Boolean);
  assert.deepEqual([...items].sort(), ['x', 'y'], 'duplicate add did not create a second entry');
});

test('map: put/get/remove from hashmap', async () => {
  const run = await makeEval();
  const out = run('map put k1 v1\nmap get k1\nmap remove k1\nmap get k1');
  assert.match(out, /map get k1 -> v1/);
  assert.match(out, /map get k1 -> \(no existe\)/);
});

test('heap: real min-heap ordering from binaryheap, independent of push order', async () => {
  const run = await makeEval();
  const out = run('heap push 5\nheap push 1\nheap push 9\nheap push 3\nheap pop\nheap pop\nheap pop\nheap pop');
  const pops = [...out.matchAll(/heap pop -> (-?\d+)/g)].map(m => Number(m[1]));
  assert.deepEqual(pops, [1, 3, 5, 9], 'pops come out in ascending order regardless of push order');
});

test('unknown commands fail closed with a message, not a crash', async () => {
  const run = await makeEval();
  assert.match(run('nope'), /comando desconocido: "nope"/);
  assert.match(run('stack frobnicate'), /operación de stack desconocida/);
  assert.equal(run('# just a comment\n\n'), '', 'comments and blank lines are no-ops');
});
