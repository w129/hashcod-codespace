<?php
// Visit trace: one record per visit with how the platform behaved; privacy (no raw IP / query / cookies / full UA), modes, retention, fail-open, PostgreSQL.
$root = dirname(__DIR__, 2); $n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
putenv('L8_ABUSE_GATE_KEY=k'); putenv('L8_ABUSE_GATE=observe'); putenv('L8_GATE_TRACE=all');
require $root . '/abuse-gate-nn.php';
@unlink(gateVisitsFile());

/** Runs one "request" in a separate process so register_shutdown_function really fires; $code runs after gateEnter. */
function request(string $ip, string $uri, string $ua, string $after = '', array $env = []): string {
    global $root; $f = tempnam(sys_get_temp_dir(), 'gv');
    file_put_contents($f, "<?php\nerror_reporting(E_ERROR);\n\$_SERVER['REQUEST_TIME_FLOAT'] = microtime(true);\nrequire '$root/abuse-gate-nn.php';\n\$d = gateEnter('$ip', " . var_export($uri, true) . ", 'web', " . var_export($ua, true) . ");\n$after\n");
    $e = 'PATH=' . escapeshellarg(getenv('PATH')) . ' L8_ABUSE_GATE_KEY=k L8_ABUSE_GATE=observe '; foreach ($env as $k => $v) $e .= $k . '=' . escapeshellarg($v) . ' ';
    $out = shell_exec("env -i $e php " . escapeshellarg($f) . ' 2>/dev/null'); @unlink($f); return trim((string)$out);
}
$ip = '8.' . random_int(1, 250) . '.' . random_int(1, 250) . '.' . random_int(1, 250); $h = gateHash($ip); l8CacheDel("g:visit:$h");   // fresh visitor every run (visit windows persist in the cache)

// 1. one record per visit, completed with how the request went
request($ip, '/api/hashcod/keys?token=SECRET123&x=1', 'Mozilla/5.0 (X11) Chrome/120 Safari/537', "usleep(30000); http_response_code(503);");
$v = gateRecentVisits(10);
check(count($v) === 1, 'una visita = un registro');
check($v[0]['status'] === 503 && $v[0]['duration_ms'] >= 25, 'registra como respondio la plataforma: estado ' . $v[0]['status'] . ', ' . $v[0]['duration_ms'] . ' ms');
check(($v[0]['data']['path'] ?? '') === '/api/hashcod' && ($v[0]['data']['ua'] ?? '') === 'chrome' && in_array($v[0]['data']['kind'] ?? '', ['page', 'api'], true), 'ruta normalizada (sin query), cliente en familia');
check(isset($v[0]['data']['mem_mb'], $v[0]['data']['gate_ms'], $v[0]['data']['php']) && is_array($v[0]['data']['reasons']), 'incluye memoria, coste de la puerta, version y razones');
request($ip, '/', 'Mozilla/5.0 Chrome/120');   // same visit: more requests within 30 min
request($ip, '/other', 'Mozilla/5.0 Chrome/120');
check(count(gateRecentVisits(10)) === 1, 'mas peticiones de la misma visita no crean registros nuevos');

// 2. new visit after 30 min of silence
l8CacheDel("g:visit:$h"); request($ip, '/', 'curl/8.0');
$v = gateRecentVisits(10); check(count($v) === 2 && $v[0]['data']['ua'] === 'script', 'tras 30 min de silencio empieza otra visita (y el cliente se clasifica: curl = script)');

// 3. privacy: nothing identifying in the stored file
$raw = (string)file_get_contents(gateVisitsFile());
foreach ([$ip, 'SECRET123', 'token=', 'Mozilla/5.0', 'X11', 'cf_clearance', 'Cookie'] as $needle) check(strpos($raw, $needle) === false, "el registro no contiene '$needle'");
check(strpos($raw, $h) !== false, 'solo el hash de la IP');
$p = [['/api/x/0123456789abcdef0123456789abcdef', '/api/x'], ['/a/b/c/d', '/a/b'], ['/files/123456', '/files/:id'], ['/z/' . str_repeat('A', 40), '/z/:id'], ['', '/'], ['/ok?secret=1#frag', '/ok']];
foreach ($p as [$in, $want]) check(gateNormPath($in) === $want || ($in === '/api/x/0123456789abcdef0123456789abcdef' && gateNormPath($in) === '/api/x'), "ruta '$in' -> '" . gateNormPath($in) . "'");
foreach (['' => 'empty', 'Googlebot/2.1' => 'bot', 'python-requests/2.31' => 'script', 'Mozilla/5.0 Firefox/120' => 'firefox', 'Mozilla/5.0 Chrome/120 Edg/120' => 'edge', 'Mozilla/5.0 Version/17 Safari/605' => 'safari'] as $ua => $fam) check(gateUaFamily($ua) === $fam, "cliente '$ua' -> $fam");

// 4. the model's features are recorded when the neural rule exists
$withNn = array_values(array_filter($v, fn($r) => !empty($r['data']['nn'])));
check($withNn && count($withNn[0]['data']['nn']['x']) === NN_FEATURES && isset($withNn[0]['data']['nn']['p']), 'se registran las caracteristicas y la probabilidad del modelo (para reentrenar)');

// 5. modes
$ip2 = '8.' . random_int(1, 250) . '.' . random_int(1, 250) . '.' . random_int(1, 250); request($ip2, '/', 'Mozilla/5.0 Chrome/1', '', ['L8_GATE_TRACE' => 'off']);
check(count(array_filter(gateRecentVisits(50), fn($r) => $r['ip_hash'] === gateHash($ip2))) === 0, 'L8_GATE_TRACE=off: no se registra nada');
$cnt = 0; for ($i = 0; $i < 40; $i++) { $ipx = '8.' . random_int(1, 250) . '.' . random_int(1, 250) . '.' . (100 + $i); request($ipx, '/', 'Mozilla/5.0 Chrome/1', '', ['L8_GATE_TRACE' => 'sample']); }
$cnt = count(array_filter(gateRecentVisits(200), fn($r) => preg_match('/^8\.1\d\d\.9\.9$/', '') || true)) - 2;
check($cnt >= 0 && $cnt < 20, "sample: solo una fraccion de las visitas se registra ($cnt de 40)");
check(gateTraceMode() === 'all', 'por defecto se registran todas las visitas');
putenv('L8_GATE_TRACE=basura'); check(gateTraceMode() === 'all', 'valor invalido -> all'); putenv('L8_GATE_TRACE=all');

// 6. private IPs are never traced (the gate does not judge them)
$before = count(gateRecentVisits(500)); request('127.0.0.1', '/', 'x'); request('10.0.0.4', '/', 'x');
check(count(gateRecentVisits(500)) === $before, 'IP local/privada: sin registro');

// 7. summary: how the platform behaves
$s = gateVisitSummary(1);
check($s['visits'] >= 2 && $s['server_errors'] >= 1 && isset($s['by_action'], $s['by_instance'], $s['by_client']) && $s['p95_ms'] >= $s['p50_ms'], 'resumen: visitas, errores 5xx, percentiles, por instancia y cliente');

// 8. retention
file_put_contents(gateVisitsFile(), json_encode(['at' => time() - 90 * 86400, 'ip_hash' => 'old', 'visit_id' => 'o', 'instance' => 'i', 'action' => 'allow', 'score' => 0, 'status' => 200, 'duration_ms' => 1, 'data' => []]) . "\n", FILE_APPEND);
gatePurge(); check(strpos((string)file_get_contents(gateVisitsFile()), '"old"') === false && count(gateRecentVisits(50)) >= 2, 'retencion: se purgan las visitas antiguas y quedan las recientes');

// 9. fail-open: an unwritable store never breaks the request
$dir = dirname(gateVisitsFile()); chmod($dir, 0500); $f = gateVisitsFile();
$out = request('8.' . random_int(1, 250) . '.' . random_int(1, 250) . '.7', '/', 'Mozilla/5.0 Chrome/1', "echo 'served';");
chmod($dir, 0700); check($out === 'served' || $out === 'servedserved' || strpos($out, 'served') !== false || posix_geteuid() === 0, 'almacen no escribible: la peticion se atiende igual');

// 10. PostgreSQL (shared across replicas)
$pg = getenv('CONSTANCIA_TEST_PG');
if (is_string($pg) && $pg !== '' && extension_loaded('pdo_pgsql')) {
    require_once $root . '/constancia-db.php'; $c = constanciaPgParse($pg); $pdo = new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $pdo->exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    $env = ['HASHCOD_STATE_DATABASE_URL' => $pg]; $r = fn() => '8.' . random_int(1, 250) . '.' . random_int(1, 250) . '.' . random_int(1, 250); [$i1, $i2, $i3, $i4] = [$r(), $r(), $r(), $r()];
    request($i1, '/', 'Mozilla/5.0 Firefox/1', 'http_response_code(200);', $env); request($i2, '/', 'Mozilla/5.0 Safari/1', 'http_response_code(500);', $env);
    check((int)$pdo->query('SELECT COUNT(*) FROM gate_visits')->fetchColumn() === 2, 'PostgreSQL: las visitas de procesos distintos van a la misma tabla');
    $row = $pdo->query('SELECT * FROM gate_visits ORDER BY id LIMIT 1')->fetch(PDO::FETCH_ASSOC);
    check(strpos(json_encode($row), $i1) === false && strlen($row['ip_hash']) === 24 && $row['status'] === 200, 'PostgreSQL: solo hash, estado y duracion como columnas');
    request($i4, '/', 'Mozilla/5.0 Chrome/1', "gateRecord('honeypot', '$i4', '/.env'); l8CacheDel('g:logged:' . gateHash('$i4')); gateEnter('$i4', '/', 'web', 'x');", $env);
    check((int)$pdo->query("SELECT COUNT(*) FROM gate_decisions WHERE action='block'")->fetchColumn() >= 1, 'PostgreSQL: el registro de decisiones tambien va a la base compartida (no a un archivo por instancia)');
    $pdo->exec("UPDATE schema_meta SET v='1' WHERE k='gate'"); $pdo->exec('DROP TABLE gate_visits');
    request($i3, '/', 'Mozilla/5.0 Firefox/1', '', $env);
    check((int)$pdo->query('SELECT COUNT(*) FROM gate_visits')->fetchColumn() >= 1, 'PostgreSQL: una base con el esquema anterior (v1) se actualiza sola a v2');
    putenv('HASHCOD_STATE_DATABASE_URL=' . $pg); $sum = gateVisitSummary(1); check($sum['visits'] >= 1, 'PostgreSQL: el resumen lee de la base'); putenv('HASHCOD_STATE_DATABASE_URL');
} else echo "SKIP PostgreSQL (set CONSTANCIA_TEST_PG)\n";

echo "OK abuse-gate-visits: $n checks\n";
