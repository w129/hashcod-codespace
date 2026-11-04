const assert = require('node:assert/strict');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const root = path.resolve(__dirname, '../..');
const esbuild = require(path.join(root, 'center-empty-state-build/node_modules/esbuild'));
(async () => {
  const build = await esbuild.build({ entryPoints: [path.join(root, 'center-empty-state-build/hashcod-command-language.js')], bundle: true, write: false, format: 'esm', platform: 'neutral' });
  const { parseHashcodCommand: parse, completeHashcodCommand: complete, COMMAND_EXAMPLES } = await import('data:text/javascript;base64,' + Buffer.from(build.outputFiles[0].contents).toString('base64'));
  const python = '\r\nimport numpy as np\r\ndef red(x):\r\n    return np.maximum(x, 0)\r\n';
  const js = '\r\nconst skills = ["python", "docker"];\r\nconst text = `inside\n;\n template`;\r\n';
  const source = `st-net (${python};${js})`;
  const ast = parse(source);
  assert.equal(ast.id, 'stnet'); assert.equal(ast.source, source);
  assert.ok(Object.isFrozen(ast) && Object.isFrozen(ast.args.items));
  assert.deepEqual(ast.args.items.map(item => item.language), ['python', 'javascript']);
  assert.deepEqual(ast.args.items.map(item => item.code), [python, js]);
  assert.equal(parse('st-net (const a = 1; const b = 2;)').args.items.length, 1);
  assert.equal(parse('st-net (\nconst a = /[;()]/;\n/*\n;\n*/\n)').args.items.length, 1);
  assert.equal(parse('st-net (\ndef red(x):\n    """\n;\n    """\n    return x\n)').args.items.length, 1);
  assert.equal(parse('st-net (\n<!doctype html><html><!--\n;\n--><body></body></html>\n)').args.items.length, 1);
  assert.equal(parse('st-net (x = 1)').args.items[0].language, null);
  assert.equal(parse('st-net (const a = 1;\n;\nbody { color: red; }\n)').args.items.length, 2);
  for (const bad of ['st-net ()', 'st-net (\n;\nconst x = 1;)', 'st-net (const x = 1;\n;\n)', 'st-net (const x = 1;\n;\nconst y = 2;)', 'st-net (fn main() {})', 'st-net (const x = 1;) extra', 'st-net (const x = "' + 'x'.repeat(65536) + '";)', 'st-net (\0)']) assert.throws(() => parse(bad), bad.slice(0, 80));
  assert.throws(() => parse('st-net (' + Array(27).fill('x = 1').join('\n;\n') + ')'));
  assert.equal(complete('st-net (').length, 0);
  assert.ok(complete('st-').some(item => item.value.startsWith('st-net (')));
  assert.equal(parse(COMMAND_EXAMPLES.find(example => example.startsWith('st-net'))).args.items.length, 2);
  const start = performance.now(); parse('st-net (const x = "' + 'x'.repeat(65000) + '";)');
  assert.ok(performance.now() - start < 250, 'near-limit parse must remain responsive');
  console.log('st-net grammar passed: exact CRLF/multiline source, statement separators, quoted/comment/regex semicolons, 26-block bound, ambiguity, unsupported/duplicate targets, limits and completion.');
})().catch(error => { console.error(error); process.exitCode = 1; });


