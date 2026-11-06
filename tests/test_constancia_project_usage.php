<?php
/**
 * Monthly traffic per tokenized project: shared counter (one upsert per served file), visits counted for pages only, the
 * owner's view, and the monthly limit (HASHCOD_PROJECT_MONTHLY_GB): over it the project answers 503 until next month.
 * With CONSTANCIA_TEST_PG set, the same upsert is also checked against PostgreSQL.
 */
$tmp = sys_get_temp_dir() . '/constancia_project_usage_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
putenv('HASHCOD_SEAL_DATA_DIR=' . $tmp . '/data');
putenv('HASHCOD_SEAL_DOMAIN=hashcodcodespace.dev');
putenv('HASHCOD_PROJECT_MONTHLY_GB=0.000001');   // 1000 bytes, to reach it in the test
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-projects.php';
require_once __DIR__ . '/../constancia-project-serve.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

$pdo = constanciaDb();
$sha = fn(string $s) => hash('sha512', $s);
$page = '<!doctype html><h1>' . str_repeat('x', 300) . '</h1>';
$pdo->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,merkle_root,manifest_json,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    ->execute(['HC-2026-000001', 'urn:x', 'persona_fisica', 'Ana', 'obra', 'output', '1', 'generated', 'public', $sha($page), null, null, '{}', '00', 'x', '2026-11-05T00:00:00Z', '[]', '00', 't', '00', 'x', 'vigente', time()]);
$row = $pdo->query("SELECT * FROM constancias WHERE number = 'HC-2026-000001'")->fetch(PDO::FETCH_ASSOC);
$project = constanciaProjectCreate($pdo, 'u1', $row, 'trafico');
constanciaProjectAddFile($pdo, $project, $row, 'index.html', $page);
constanciaProjectAction($pdo, $project, $row, 'publish');

check(constanciaProjectMonthlyBytes() === 1000, 'the limit comes from HASHCOD_PROJECT_MONTHLY_GB');
putenv('HASHCOD_PROJECT_MONTHLY_GB'); check(constanciaProjectMonthlyBytes() === 5000000000, 'default limit: 5 GB'); putenv('HASHCOD_PROJECT_MONTHLY_GB=0.000001');
$u = constanciaProjectUsage($pdo, 'HC-2026-000001');
check($u['bytes'] === 0 && $u['hits'] === 0 && !$u['over'] && $u['month'] === gmdate('Y-m'), 'a new project starts the month at zero');

// counting: bytes for every served file, a visit for pages only, months apart
$r = constanciaProjectResolve($pdo, 'trafico', 'GET', '/');
check($r['status'] === 200 && $r['number'] === 'HC-2026-000001' && $r['length'] === strlen($page), 'a served file says which project and how many bytes');
constanciaProjectUsageRecord($pdo, 'HC-2026-000001', strlen($page), true);
constanciaProjectUsageRecord($pdo, 'HC-2026-000001', 100, false);
$u = constanciaProjectUsage($pdo, 'HC-2026-000001');
check($u['bytes'] === strlen($page) + 100 && $u['hits'] === 1, 'bytes add up; only pages count as visits');
constanciaProjectUsageRecord($pdo, 'HC-2026-000001', 0, false);
check(constanciaProjectUsage($pdo, 'HC-2026-000001')['bytes'] === strlen($page) + 100, 'nothing served, nothing counted');
$lastMonth = gmmktime(0, 0, 0, (int)gmdate('n') - 1, 15, (int)gmdate('Y'));
constanciaProjectUsageRecord($pdo, 'HC-2026-000001', 999999, true, $lastMonth);
check(constanciaProjectUsage($pdo, 'HC-2026-000001')['bytes'] === strlen($page) + 100, 'each month is counted apart');
check(constanciaProjectOut($pdo, $project, $row)['usage']['hits'] === 1, 'the owner sees this month\'s visits and traffic');

// the limit
constanciaProjectUsageRecord($pdo, 'HC-2026-000001', 1000, false);
$r = constanciaProjectResolve($pdo, 'trafico', 'GET', '/');
check($r['status'] === 503 && str_contains($r['body'], 'límite de tráfico') && (int)$r['headers']['Retry-After'] > 0 && !isset($r['file']), 'over the limit: 503 with its own page and Retry-After, no file served');
check(constanciaProjectUsage($pdo, 'HC-2026-000001')['over'] === true, 'the owner sees it over the limit');
$feb = gmmktime(12, 0, 0, 2, 27, 2026);
check(constanciaProjectSecondsToNextMonth($feb) === gmmktime(0, 0, 0, 3, 1, 2026) - $feb && constanciaProjectSecondsToNextMonth(gmmktime(23, 0, 0, 12, 31, 2026)) === 3600, 'Retry-After points at the 1st of next month (also across the year)');
putenv('HASHCOD_PROJECT_MONTHLY_GB=1');
check(constanciaProjectResolve($pdo, 'trafico', 'GET', '/')['status'] === 200, 'a higher limit serves it again at once');

// the same upsert on PostgreSQL (production)
$pg = getenv('CONSTANCIA_TEST_PG');
if ($pg) {
    $u = parse_url($pg);
    $p = new PDO(sprintf('pgsql:host=%s;port=%d;dbname=%s', $u['host'], $u['port'] ?? 5432, ltrim($u['path'], '/')), urldecode($u['user'] ?? ''), urldecode($u['pass'] ?? ''), [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $p->exec('DROP TABLE IF EXISTS project_usage_t');
    $p->exec('CREATE TABLE project_usage_t (number TEXT NOT NULL, month TEXT NOT NULL, bytes BIGINT NOT NULL DEFAULT 0, hits BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (number, month))');
    $ins = $p->prepare('INSERT INTO project_usage_t (number, month, bytes, hits) VALUES (?, ?, ?, ?) ON CONFLICT (number, month) DO UPDATE SET bytes = project_usage_t.bytes + excluded.bytes, hits = project_usage_t.hits + excluded.hits');
    $ins->execute(['HC-1', '2026-11', 10, 1]); $ins->execute(['HC-1', '2026-11', 5, 0]);
    $got = $p->query("SELECT bytes, hits FROM project_usage_t WHERE number = 'HC-1'")->fetch(PDO::FETCH_ASSOC);
    $p->exec('DROP TABLE project_usage_t');
    check((int)$got['bytes'] === 15 && (int)$got['hits'] === 1, 'PostgreSQL: the same upsert adds up');
} else echo "  (PostgreSQL check skipped: set CONSTANCIA_TEST_PG)\n";

exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
