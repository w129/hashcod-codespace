// The stack machine (opencode-build/stack-vm/vm.c, a Forth-like interpreter, freestanding C compiled to
// WebAssembly with stack-vm/build.sh): runs vm.wasm directly in Node, the same way opencode-build/src/
// stackvm.js runs it in the browser, and checks real arithmetic/recursion/control-flow/error behavior.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const wasmPath = path.join(__dirname, '../opencode-build/stack-vm/vm.wasm');

async function makeExec() {
  const bytes = fs.readFileSync(wasmPath);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const mem = instance.exports.memory, run = instance.exports.run;
  return program => {
    const inBytes = new TextEncoder().encode(program);
    const inPtr = 0, outPtr = 4096, outCap = 4096;
    new Uint8Array(mem.buffer, inPtr, inBytes.length).set(inBytes);
    const outLen = run(inPtr, inBytes.length, outPtr, outCap);
    return new TextDecoder().decode(new Uint8Array(mem.buffer, outPtr, outLen));
  };
}

test('vm.wasm compiles and exports exactly run + memory', async () => {
  assert.ok(fs.existsSync(wasmPath), 'vm.wasm must be built (run stack-vm/build.sh) and committed');
  const bytes = fs.readFileSync(wasmPath);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  assert.deepEqual(Object.keys(instance.exports).sort(), ['memory', 'run']);
});

test('arithmetic and stack manipulation', async () => {
  const exec = await makeExec();
  assert.equal(exec('2 3 + .'), '5 ');
  assert.equal(exec('10 4 - .'), '6 ');
  assert.equal(exec('6 7 * .'), '42 ');
  assert.equal(exec('17 5 mod .'), '2 ');
  assert.equal(exec('5 0 / .'), '0 ', 'division by zero is guarded, not a trap');
  assert.equal(exec('3 dup + .'), '6 ');
  assert.equal(exec('1 2 swap . .'), '1 2 ');
  assert.equal(exec('1 2 over . . .'), '1 2 1 ');
  assert.equal(exec('1 2 3 rot . . .'), '1 3 2 ');
});

test('word definitions, including recursion', async () => {
  const exec = await makeExec();
  assert.equal(exec(': double dup + ; 5 double .'), '10 ');
  assert.equal(exec(': fact dup 1 > if dup 1 - fact * then ; 5 fact .'), '120 ', 'real recursive word definitions work');
  assert.equal(exec(': inc 1 + ; : inc2 inc inc ; 10 inc2 .'), '12 ', 'a word can call another user word');
});

test('conditionals and comparisons', async () => {
  const exec = await makeExec();
  assert.equal(exec('10 5 > if 111 . else 222 . then'), '111 ');
  assert.equal(exec('5 10 > if 111 . else 222 . then'), '222 ');
  assert.equal(exec('5 5 = if 1 . then'), '1 ');
  assert.equal(exec('5 5 <> if 1 . else 0 . then'), '0 ');
});

test('printing and comments', async () => {
  const exec = await makeExec();
  assert.equal(exec('1 2 3 .s'), '<3> 1 2 3 ');
  assert.equal(exec('65 emit'), 'A');
  assert.equal(exec('1 . cr 2 .'), '1 \n2 ');
  assert.equal(exec('( this is ignored ) 1 2 + .'), '3 ');
  assert.equal(exec('1 2 + . \\ trailing line comment\n'), '3 ');
});

test('errors fail closed with a message instead of crashing', async () => {
  const exec = await makeExec();
  assert.match(exec('nope .'), /palabra desconocida: nope/);
  assert.equal(exec(''), '', 'empty program is a no-op, not an error');
  assert.equal(exec('.'), '0 ', 'popping an empty stack returns 0, never garbage/crash');
});
