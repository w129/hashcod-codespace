const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const build = path.join(root, 'center-empty-state-build');
const esbuild = require(path.join(build, 'node_modules/esbuild'));

async function main() {
  const compiled = path.join(build, '.formula-test.cjs');
  const clientCompiled = path.join(build, '.formula-client-test.cjs');
  try {
    await esbuild.build({ entryPoints: [path.join(build, 'formula-engine.js')], outfile: compiled, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
    await esbuild.build({ entryPoints: [path.join(build, 'formula-client.js')], outfile: clientCompiled, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
    const { evaluateFormulaExpression: evaluate } = require(compiled);
    const { evaluateFormula, FORMULA_FUNCTIONS } = require(clientCompiled);
    assert(FORMULA_FUNCTIONS.length >= 50);
    const value = expression => evaluate(expression).result;
    assert.equal(value('=SUM(1,2,3)'), 6);
    assert.equal(value('SUM([1,2,3],4)'), 10);
    assert.equal(value('SUM(1;2;3)'), 6);
    assert.equal(value('1+2*3'), 7);
    assert.equal(value('-2^2'), -4);
    assert.equal(value('2^3^2'), 512);
    assert.equal(value('2^-2'), 0.25);
    assert.equal(value('SUM(1,2)*SQRT(9)'), 9);
    assert.equal(value('AVERAGE([2,4,6])'), 4);
    assert.equal(value('MEDIAN([9,1,4])'), 4);
    assert.equal(value('STDEV.P([2,4,6])'), Math.sqrt(8 / 3));
    assert.equal(value('FACT(5)'), 120);
    assert.equal(value('COUNT([1,2,"a"])'), 2);
    assert.equal(value('TRUE'), true);
    assert.equal(value('"texto"'), 'texto');
    for (const { id, example } of FORMULA_FUNCTIONS) {
      const result = value(example);
      assert(['number', 'boolean', 'string'].includes(typeof result), id);
      if (typeof result === 'number') assert(Number.isFinite(result), id);
    }
    for (const input of ['', ' ', '=SUM(', '1/0', '1e999', 'SQRT(-1)', 'SUM([1,2]) trailing', 'A1+2', '[1,2]', 'SUM([1][0])', 'SUM(1).constructor', 'constructor("return 1")()', '__proto__', 'Math.pow(2,3)', 'this', 'window.alert(1)', 'import("x")', 'SUM({x:1})', 'x=2', '"a\\n"', '"unterminated']) {
      assert.throws(() => evaluate(input), error => ['INVALID', 'CALCULATION', 'UNSUPPORTED', 'LIMIT'].includes(error.code), input);
    }
    assert.throws(() => evaluate('x'.repeat(4097)), { code: 'INVALID' });
    assert.throws(() => evaluate('('.repeat(18) + '1' + ')'.repeat(18)), { code: 'LIMIT' });
    assert.throws(() => evaluate(Array(65).fill('PI()').join('+')), { code: 'LIMIT' });
    assert.throws(() => evaluate('SUM([' + Array(257).fill('1').join(',') + '])'), { code: 'LIMIT' });
    assert.throws(() => evaluate('1+'.repeat(256) + '1'), { code: 'LIMIT' });
    assert.throws(() => evaluate('COUNTA("' + 'a'.repeat(257) + '")'), { code: 'LIMIT' });
    assert.equal(global.formulaExecuted, undefined);

    const instances = [];
    global.Worker = class {
      constructor(url, options) { assert.equal(url, '/components/markdown/formula-worker.js?v=1'); assert.equal(options.type, 'module'); instances.push(this); }
      postMessage(message) { this.message = message; }
      terminate() { this.terminated = true; }
      reply(data) { this.onmessage({ data: { id: this.message.id, expression: this.message.expression.trim(), ...data } }); }
    };
    const result = evaluateFormula('=SUM(1,2,3)');
    instances.at(-1).reply({ ok: true, result: 6 });
    assert.deepEqual(await result, { expression: '=SUM(1,2,3)', result: 6 });
    assert(instances.at(-1).terminated);
    const bad = evaluateFormula('1'); instances.at(-1).reply({ ok: true, result: Infinity }); await assert.rejects(bad, { code: 'CALCULATION' });
    const wrong = evaluateFormula('1'); instances.at(-1).reply({ id: -1, ok: true, result: 1 }); await assert.rejects(wrong, { code: 'CALCULATION' });
    const mathError = evaluateFormula('SQRT(-1)'); instances.at(-1).reply({ ok: false, code: 'CALCULATION', error: 'Argumentos inválidos.' }); await assert.rejects(mathError, { code: 'CALCULATION' });
    const controller = new AbortController(), cancelled = evaluateFormula('1', { signal: controller.signal }); controller.abort(); await assert.rejects(cancelled, { name: 'AbortError' }); assert(instances.at(-1).terminated);
    const abortBefore = new AbortController(); abortBefore.abort(); await assert.rejects(evaluateFormula('1', { signal: abortBefore.signal }), { name: 'AbortError' });
    const requests = Array.from({ length: 3 }, () => evaluateFormula('1').then(value => value, error => error));
    assert.equal((await requests[0]).name, 'AbortError');
    for (const instance of instances.slice(-2)) instance.reply({ ok: true, result: 1 });
    await Promise.all(requests);
    const timeout = evaluateFormula('FACT(1000000000)'); await assert.rejects(timeout, { code: 'TIMEOUT' }); assert(instances.at(-1).terminated);
    delete global.Worker;
    await assert.rejects(evaluateFormula('1'), { code: 'UNAVAILABLE' });
    console.log('PASS: original Formula.js functions, bounded expression parser, no arbitrary code/cell references, finite results, cancellation, concurrency and Worker timeout');
  } finally { await fs.rm(compiled, { force: true }); await fs.rm(clientCompiled, { force: true }); delete global.Worker; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
