#!/usr/bin/env node
// Comprobación de tipos de un proyecto del front con presupuesto de errores (docs/TYPESCRIPT.md).
//
//   node ../scripts/typecheck-budget.cjs [--update]     (desde la carpeta del proyecto, p. ej. center-empty-state-build)
//
// Las vistas pasaron de .jsx a .tsx tal cual; los errores de tipos que quedan están anotados por archivo en
// typecheck-budget.json, junto al tsconfig.json del proyecto. Esta comprobación falla si un archivo tiene más errores que su presupuesto (o si aparece uno
// nuevo con errores), así el número solo puede bajar. `--update` reescribe el presupuesto con los números actuales
// (úsalo solo cuando bajen). Cuando el presupuesto quede vacío, basta con `tsc -p .`.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const here = process.cwd();
const budgetFile = path.join(here, 'typecheck-budget.json');
const tsc = path.join(here, 'node_modules', 'typescript', 'bin', 'tsc');
const run = spawnSync(process.execPath, [tsc, '-p', here, '--pretty', 'false'], { cwd: here, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const output = (run.stdout || '') + (run.stderr || '');

const counts = {};
for (const line of output.split('\n')) {
  const m = /^(.+?)\(\d+,\d+\): error TS\d+/.exec(line);
  if (m) counts[m[1].replace(/\\/g, '/')] = (counts[m[1].replace(/\\/g, '/')] || 0) + 1;
}
if (run.status !== 0 && Object.keys(counts).length === 0) {
  console.error(output);
  console.error('tsc no terminó bien y no informó errores de archivo.');
  process.exit(1);
}

const total = Object.values(counts).reduce((a, b) => a + b, 0);
const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));

if (process.argv.includes('--update')) {
  fs.writeFileSync(budgetFile, JSON.stringify(sorted, null, 2) + '\n');
  console.log(`typecheck-budget.json: ${total} errores en ${Object.keys(sorted).length} archivos.`);
  process.exit(0);
}

const budget = fs.existsSync(budgetFile) ? JSON.parse(fs.readFileSync(budgetFile, 'utf8')) : {};
const over = Object.entries(counts).filter(([file, n]) => n > (budget[file] || 0));
const allowed = Object.values(budget).reduce((a, b) => a + b, 0);
if (over.length) {
  for (const [file, n] of over) console.error(`${file}: ${n} errores de tipos (presupuesto ${budget[file] || 0})`);
  console.error('\n' + output.split('\n').filter(line => over.some(([file]) => line.startsWith(file + '('))).join('\n'));
  process.exit(1);
}
console.log(`Tipos: ${total} errores (presupuesto ${allowed}).` + (total < allowed ? ' Bajó: actualiza con `npm run typecheck -- --update`.' : ''));
