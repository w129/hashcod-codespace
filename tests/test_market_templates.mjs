// Plantillas de Admin › Mercado (center-empty-state-build/admin/market-templates.mjs): cada una es Python válido, las de
// Python continuo siguen el contrato del ejecutor y el filtro lo acepta el intérprete restringido del servidor.
// Uso: node tests/test_market_templates.mjs   (necesita python3 y php)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARKET_TEMPLATES } from '../center-empty-state-build/admin/market-templates.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'market-templates-'));
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failures++; };

check(new Set(MARKET_TEMPLATES.map(t => t.id)).size === MARKET_TEMPLATES.length, 'identificadores únicos');
for (const t of MARKET_TEMPLATES) {
  const file = join(dir, t.file);
  writeFileSync(file, t.source);
  let parsed = true;
  try { execFileSync('python3', ['-I', '-c', 'import ast,sys; ast.parse(open(sys.argv[1]).read())', file]); } catch { parsed = false; }
  check(parsed, `${t.id}: Python válido`);
  check(/\.py$/.test(t.file) && ['runner', 'filter'].includes(t.recipeMode) && ['live', 'demo'].includes(t.runnerMode), `${t.id}: metadatos`);
  if (t.recipeMode === 'runner') {
    check(t.source.includes('"type": "status", "status": "started"') && t.source.includes('"interval_ms": 1000') && t.source.includes('"closed": True'), `${t.id}: contrato del ejecutor`);
    check(t.source.includes(`"synthetic": ${t.runnerMode === 'demo' ? 'True' : 'False'}`), `${t.id}: marca sintética coherente con el modo`);
  } else {
    const php = `require ${JSON.stringify(join(root, 'hashcod-market-recipe.php'))};
      $f = HashcodMarketRecipe::compile(file_get_contents($argv[1]));
      $k = fn(...$v) => HashcodMarketRecipe::keeps($f, array_combine(['time','open','high','low','close','volume'], $v));
      echo json_encode([$k(1,10,12,9,11,5), $k(1,10,12,9,11,0), $k(1,10,8,9,11,3)]);`;
    const out = execFileSync('php', ['-r', php, file], { encoding: 'utf8' });
    check(out === '[true,false,false]', `${t.id}: el servidor compila y aplica el filtro (${out})`);
  }
}
import { readFileSync } from 'node:fs';
const live = MARKET_TEMPLATES.find(t => t.id === 'live');
check(readFileSync(join(root, 'scripts/market-runner/templates/indice-cotizaciones.py'), 'utf8') === live.source, 'la plantilla que usa el conector (scripts/market-runner/templates) es la misma que la del Admin');
check(live.feed?.source === 'coinbase' && /^[A-Z0-9]+-[A-Z0-9]+$/.test(live.feed.product), 'la plantilla de cotizaciones reales viene conectada a Coinbase');
for (const t of MARKET_TEMPLATES.filter(t => t.runnerMode === 'demo')) check(t.source.includes('os.environ.get("MARKET_LAST_CLOSE")'), `${t.id}: continúa desde el último cierre tras un reinicio`);
if (failures) { console.error(`${failures} comprobaciones fallaron`); process.exit(1); }
console.log('Plantillas de mercado correctas.');
