'use strict';
// Static guard over supabase/migrations + schema.sql (no database needed): every table has row level security on, nothing is opened to anon/authenticated/public,
// SECURITY DEFINER functions pin their search_path. A new migration that breaks one of these fails here. Run `node tests/security/test-supabase-rls.cjs --report` for the table.
const fs = require('node:fs'), path = require('node:path');
const dir = path.resolve(__dirname, '../../supabase');
const files = [...fs.readdirSync(path.join(dir, 'migrations')).filter(f => f.endsWith('.sql')).sort().map(f => path.join(dir, 'migrations', f)), path.join(dir, 'schema.sql')];
const norm = n => n.replace(/"/g, '').toLowerCase();
const problems = [], tables = new Map(), rlsOn = new Set();
for (const file of files) {
  const sql = fs.readFileSync(file, 'utf8').replace(/--[^\n]*/g, '');
  const rel = path.relative(dir, file);
  const created = [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)/gi)].map(m => norm(m[1]));
  for (const t of created) tables.set(t, rel);
  for (const m of sql.matchAll(/alter\s+table\s+(?:only\s+)?([\w."]+)\s+enable\s+row\s+level\s+security/gi)) rlsOn.add(norm(m[1]));
  // a loop like `execute format('alter table hashcod_shared.%I enable row level security', t)` covers the tables created in the same file
  if (/format\(\s*'alter\s+table\s+(?:hashcod_shared\.)?%I\s+enable\s+row\s+level\s+security'/i.test(sql)) created.forEach(t => rlsOn.add(t));
  for (const m of sql.matchAll(/create\s+policy\s+("?[\w ]+"?)\s+on\s+([\w."]+)([^;]*);/gi)) {
    const body = m[3].replace(/\s+/g, ' ');
    if (/\bto\s+(anon|authenticated|public)\b/i.test(body) && /using\s*\(\s*true\s*\)|with\s+check\s*\(\s*true\s*\)/i.test(body)) problems.push(`${rel}: policy ${m[1]} on ${m[2]} lets ${body.match(/to (\w+)/i)[1]} in (true)`);
    if (!/to\s+(anon|authenticated|public)\b/i.test(body) && /using\s*\(\s*true\s*\)/i.test(body)) problems.push(`${rel}: policy ${m[1]} on ${m[2]} has no role and using (true): open to everyone`);
  }
  for (const m of sql.matchAll(/\bgrant\s+([^;]+?)\s+to\s+([^;]+);/gi)) if (/\b(anon|authenticated|public)\b/i.test(m[2]) && !/\bservice_role\b/i.test(m[2])) problems.push(`${rel}: grant ${m[1].replace(/\s+/g, ' ').slice(0, 60)} to ${m[2].replace(/\s+/g, ' ').slice(0, 40)}`);
  for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+([\w."]+)([\s\S]*?)\$\w*\$/gi)) {
    if (/security\s+definer/i.test(m[2]) && !/set\s+search_path/i.test(m[2])) problems.push(`${rel}: SECURITY DEFINER function ${m[1]} without a fixed search_path`);
  }
}
for (const [t, rel] of tables) if (![...rlsOn].some(r => r === t || r.split('.').pop() === t.split('.').pop())) problems.push(`${rel}: table ${t} has no row level security`);
if (process.argv.includes('--report')) { console.log(`tables: ${tables.size}, with RLS: ${[...tables.keys()].filter(t => [...rlsOn].some(r => r.split('.').pop() === t.split('.').pop())).length}`); for (const [t, rel] of tables) console.log(' ', t.padEnd(46), rel); }
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`OK supabase RLS audit: ${tables.size} tables, all with row level security, nothing opened to anon/authenticated`);
