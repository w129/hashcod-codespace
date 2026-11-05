'use strict';
// CSV exports (admin Resumen and /verificar-lote) neutralize cells that a spreadsheet would run as a formula
// (= + - @ tab CR at the start; OWASP «CSV injection»), keep numbers as numbers and quote ; and ".
const assert = require('node:assert/strict');
const path = require('node:path'), fs = require('node:fs'), vm = require('node:vm');
const build = path.resolve(__dirname, '../center-empty-state-build');
const esbuild = require(path.join(build, 'node_modules/esbuild'));
const out = esbuild.buildSync({ entryPoints: [path.join(build, 'SealSummary.jsx')], bundle: true, format: 'cjs', platform: 'node', jsx: 'automatic', write: false, absWorkingDir: build, logLevel: 'silent' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, id => require(require.resolve(id, { paths: [build] })));
const { toCsv } = mod.exports;
const text = toCsv(['Periodo', 'Valor'], [['=HYPERLINK("x")', 1], ['+1', -2], ['@SUM(A1)', 3], ['\tTAB', 4], ['2026-11', 5], ['a;b', 6]]);
const lines = text.replace(/^\uFEFF/, '').trim().split('\r\n');
assert.equal(lines[1], `"'=HYPERLINK(""x"")";1`, 'a formula is neutralized and quoted');
assert.equal(lines[2], "'+1;-2", 'a leading + is neutralized; a negative NUMBER stays a number');
assert.equal(lines[3], "'@SUM(A1);3");
assert.equal(lines[4], "'\tTAB;4");
assert.equal(lines[5], '2026-11;5', 'dates are untouched');
assert.equal(lines[6], '"a;b";6', 'the separator is quoted');
// /verificar-lote builds its CSV in the browser: same rule
const batch = fs.readFileSync(path.resolve(__dirname, '../components/constancia-batch.js'), 'utf8');
assert(/\^\[=\+\\-@\\t\\r\]/.test(batch), '/verificar-lote neutralizes = + - @ tab CR too');
console.log('CSV injection: formulas neutralized, numbers kept, separator quoted');
