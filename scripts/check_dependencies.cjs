#!/usr/bin/env node
// Dependency and shipped-asset guard (ISO 27001 SGSI-05: R-04, R-06; REG-01 INC-2026-002).
//  1. Every npm package in the repository must have no known vulnerability of moderate severity or above in the
//     dependencies that reach production (`npm audit --omit=dev`). Dev-only findings are listed, not fatal.
//  2. Assets the platform serves from Git must still be in the tree (a commit once deleted them by mistake).
// Run: node scripts/check_dependencies.cjs   (needs network access to the npm registry)
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const SKIP = /(^|\/)node_modules\//;
const REQUIRED_ASSETS = [
  'components/markdown/formula-worker.js',
  'components/markdown/markdown-highlight-worker.js',
  'components/markdown/math-fonts/stix-two-math.woff2',
  'components/center-empty-state.bundle.js',
  'components/center-empty-state.bundle.css',
];

function lockfiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name), rel = path.relative(root, full);
    if (entry.isDirectory()) { if (!SKIP.test(rel + '/') && !entry.name.startsWith('.')) lockfiles(full, out); }
    else if (entry.name === 'package-lock.json') out.push(path.dirname(full));
  }
  return out;
}

function audit(dir, omitDev) {
  const args = ['audit', '--package-lock-only', '--json', ...(omitDev ? ['--omit=dev'] : [])];
  let raw;
  try { raw = execFileSync('npm', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { raw = e.stdout; }   // npm audit exits 1 when it finds something
  const data = JSON.parse(raw || '{}');
  if (data.error) throw new Error(`${path.relative(root, dir) || '.'}: ${data.error.summary || 'npm audit failed'}`);
  const v = data.metadata?.vulnerabilities || {};
  return { counts: v, names: Object.entries(data.vulnerabilities || {}).map(([n, x]) => `${x.severity} ${n}`) };
}

/** pnpm workspaces (skill-chat): production dependencies only, same moderate-or-worse bar. */
function pnpmWorkspaces(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name), rel = path.relative(root, full);
    if (entry.isDirectory()) { if (!SKIP.test(rel + '/') && !entry.name.startsWith('.')) pnpmWorkspaces(full, out); }
    else if (entry.name === 'pnpm-lock.yaml') out.push(path.dirname(full));
  }
  return out;
}
function pnpmAudit(dir) {
  let raw;
  try { raw = execFileSync('pnpm', ['audit', '--prod', '--json'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { if (e.code === 'ENOENT') return null; raw = e.stdout; }
  const data = JSON.parse(raw || '{}');
  return Object.values(data.advisories || {}).filter(a => ['moderate', 'high', 'critical'].includes(a.severity)).map(a => `${a.severity} ${a.module_name}`);
}

let failed = false;
for (const file of REQUIRED_ASSETS) {
  if (!fs.existsSync(path.join(root, file))) { console.error(`✗ missing shipped asset: ${file}`); failed = true; }
}
for (const dir of lockfiles(root).sort()) {
  const name = path.relative(root, dir) || '.';
  const prod = audit(dir, true), all = audit(dir, false);
  const blocking = (prod.counts.moderate || 0) + (prod.counts.high || 0) + (prod.counts.critical || 0);
  if (blocking) { console.error(`✗ ${name}: production dependencies with known vulnerabilities → ${prod.names.join(', ')}`); failed = true; }
  else if (all.counts.total) console.log(`• ${name}: production clean; dev-only findings (not shipped): ${all.names.join(', ')}`);
  else console.log(`✓ ${name}`);
}
for (const dir of pnpmWorkspaces(root).sort()) {
  const name = path.relative(root, dir);
  const found = pnpmAudit(dir);
  if (found === null) console.log(`• ${name}: pnpm not installed here, skipped (verify-skill-chat.yml audits it)`);
  else if (found.length) { console.error(`✗ ${name}: production dependencies with known vulnerabilities → ${[...new Set(found)].join(', ')}`); failed = true; }
  else console.log(`✓ ${name} (pnpm)`);
}
if (failed) { console.error('\nFix: npm audit fix in that folder, or pin a patched version with "overrides" and rerun the tests.'); process.exit(1); }
console.log('\nOK dependencies: no moderate/high/critical vulnerability reaches production; shipped assets present.');
