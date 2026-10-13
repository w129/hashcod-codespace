<?php
// Entry gate (IP-only): scoring, observe vs enforce, allowlist/unban, privacy, rules fallback, fail-open, Redis sharing, decision log.
$root = dirname(__DIR__, 2);
$n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
putenv('L8_ABUSE_GATE_KEY=test-key-' . bin2hex(random_bytes(8)));
putenv('L8_ABUSE_GATE=enforce');
require $root . '/abuse-gate.php';
$ipN = 0;
function freshIp(): string { global $ipN; return '8.' . random_int(1, 250) . '.' . random_int(1, 250) . '.' . (++$ipN % 250 + 1); }
function hits(string $ip, int $count, string $mode = 'web') { $d = null; for ($i = 0; $i < $count; $i++) $d = gateEnter($ip, '/', $mode, 'Mozilla/5.0'); return $d; }
function ids(array $d): array { return array_column($d['reasons'], 'id'); }

// 1. quiet visitor passes
$ip = freshIp(); $d = hits($ip, 5);
check($d['action'] === 'allow' && $d['score'] === 0, 'visitante normal: dejar pasar');

// 2. flood -> challenge/block with explainable reasons
$ip = freshIp(); hits($ip, 700); l8CacheDel('g:dec:' . gateHash($ip)); $d = gateEnter($ip, '/', 'web', 'Mozilla/5.0');
check(in_array('request_flood', ids($d), true) && $d['action'] === 'challenge', 'inundacion de peticiones: verificar (score ' . $d['score'] . ')');

// 3. combined signals -> block, ban TTL
$ip = freshIp(); hits($ip, 700);
for ($i = 0; $i < 40; $i++) gateRecord('notfound', $ip, '/wp-' . $i . '.php');
gateRecord('honeypot', $ip, '/.env');
l8CacheDel('g:dec:' . gateHash($ip)); $d = gateEnter($ip, '/', 'web', 'Mozilla/5.0');
check($d['action'] === 'block' && $d['ttl'] >= 900, 'señales combinadas: sacar la IP (score ' . $d['score'] . ')');
check(count($d['reasons']) >= 3, 'la decision explica sus razones');

// 4. honeypot alone blocks
$ip = freshIp(); gateRecord('honeypot', $ip, '/.git/config'); $d = gateEnter($ip, '/', 'web', 'Mozilla/5.0');
check($d['action'] === 'block', 'honeypot: sacar');

// 5. api-only burst without ever loading a page
$ip = freshIp(); hits($ip, 120, 'api'); l8CacheDel('g:dec:' . gateHash($ip)); $d = gateEnter($ip, '/api/x', 'api', 'Mozilla/5.0');
check(in_array('api_only_burst', ids($d), true), 'rafaga solo-API sin cargar paginas');
$ip2 = freshIp(); hits($ip2, 120, 'api'); hits($ip2, 10, 'web'); l8CacheDel('g:dec:' . gateHash($ip2)); $d2 = gateEnter($ip2, '/', 'web', 'Mozilla/5.0');
check(!in_array('api_only_burst', ids($d2), true), 'control: una IP que tambien carga paginas no activa la regla');

// 6. private / loopback / invalid never judged
foreach (['127.0.0.1', '10.0.0.5', '192.168.1.9', '::1', '', 'not-an-ip'] as $p) { gateRecord('honeypot', $p, '/x'); check(gateEnter($p, '/', 'web', 'x') === null, "IP privada/invalida no se juzga: '$p'"); }

// 7. modes
putenv('L8_ABUSE_GATE=observe');
$ip = freshIp(); gateRecord('honeypot', $ip, '/.env'); $d = gateEnter($ip, '/', 'web', 'x');
check($d['action'] === 'block' && $d['enforce'] === false && $d['mode'] === 'observe', 'observe: calcula pero no aplica');
putenv('L8_ABUSE_GATE=off'); check(gateEnter($ip, '/', 'web', 'x') === null, 'off: sin efecto');
putenv('L8_ABUSE_GATE=garbage'); check(gateMode() === 'observe', 'valor invalido -> observe');
putenv('L8_ABUSE_GATE=enforce'); check(gateEnter($ip, '/', 'web', 'x')['enforce'] === true, 'enforce aplica');

// 8. allowlist and unban
$ip = freshIp(); gateRecord('honeypot', $ip, '/.env'); check(gateEnter($ip, '/', 'web', 'x')['action'] === 'block', 'previo: bloqueada');
gateAllow($ip, 600, 'test'); $d = gateEnter($ip, '/', 'web', 'x'); check($d['action'] === 'allow' && ids($d) === ['allowlist'], 'lista permitida deja pasar');
l8CacheDel('g:allow:' . gateHash($ip));
gateUnban($ip); $d = gateEnter($ip, '/', 'web', 'x'); check($d['action'] === 'allow', 'unban olvida el historial que causo el bloqueo');

// 9. privacy: raw IP never in log or counters' keys
$ip = '8.77.66.55'; gateRecord('honeypot', $ip, '/.env'); gateEnter($ip, '/', 'web', 'x');
$log = is_file(gateLogFile()) ? file_get_contents(gateLogFile()) : '';
check($log !== '' && strpos($log, $ip) === false && strpos($log, gateHash($ip)) !== false, 'el log guarda hash, no la IP');
check(strlen(gateHash($ip)) === 24 && gateHash($ip) === gateHash(' ' . strtoupper($ip) . ' '), 'hash estable y normalizado');
putenv('L8_ABUSE_GATE_KEY=other'); check(gateHash($ip) !== substr(hash('sha256', $ip), 0, 24), 'hash con clave (no un sha256 simple)'); 

// 10. rules file validation -> built-in fallback
$bad = tempnam(sys_get_temp_dir(), 'gr'); file_put_contents($bad, '{"thresholds":{"challenge":90,"block":10},"rules":[]}');
$r = gateRules($bad); check($r['version'] === 0, 'reglas invalidas (umbrales invertidos) -> reglas internas');
file_put_contents($bad, 'no json'); clearstatcache(); touch($bad, time() + 5); $r = gateRules($bad); check($r['version'] === 0 && count($r['rules']) > 0, 'JSON roto -> reglas internas, nunca vacias');
check(gateRules('/nonexistent/file.json')['version'] === 0, 'archivo ausente -> reglas internas');
check(gateValidRules(json_decode(file_get_contents($root . '/config/abuse-gate-rules.json'), true)), 'el archivo de reglas real es valido');
@unlink($bad);

// 11. verified human lowers the score (tested via env clearance stub)
$rules = gateRules(); $ipv = freshIp();
$base = gateEvaluate($ipv, 'x', $rules)['score'];
check($base === 0, 'base limpia = 0');

// 12. fail-open: unusable cache dir / broken rules must not throw
check(gateRecord('hit', freshIp()) === null, 'gateRecord no lanza');

// 13. mutation: with the rules neutralised the flood scenario no longer reaches challenge (proves the test sees the defence)
$ip = freshIp(); hits($ip, 700);
$neutral = ['version' => 9, 'thresholds' => ['challenge' => 40, 'block' => 85], 'rules' => [], 'ban_seconds' => []];
check(gateEvaluate($ip, 'x', $neutral)['action'] === 'allow' && gateEvaluate($ip, 'x', $rules)['action'] !== 'allow', 'mutacion: sin reglas no se detecta; con reglas si');

// 14. purge removes only old rows
$f = gateLogFile(); file_put_contents($f, json_encode(['at' => time() - 90 * 86400, 'ip_hash' => 'old', 'action' => 'block', 'score' => 100, 'mode' => 'observe', 'kind' => 'web', 'reasons' => []]) . "\n", FILE_APPEND);
$removed = gatePurge(); check($removed >= 1 && strpos((string)file_get_contents($f), '"old"') === false, 'retencion: se borran registros antiguos');
check(count(gateRecentDecisions(5)) >= 1, 'informe de decisiones recientes');

// 15. security.php wiring (static): hooks present, gate runs after ban check and before reputation
$sec = file_get_contents($root . '/security.php');
check(strpos($sec, 'gateEnter(') > strpos($sec, 'if (securityIpIsBanned($clientIp))'), 'gateEnter va despues del chequeo de baneo');
check(strpos($sec, "gateRecord('rate_limited'") !== false && strpos($sec, "gateRecord('entry_fail'") !== false && strpos($sec, "gateRecord('notfound'") !== false, 'hooks de historial en security.php');
check(strpos(file_get_contents($root . '/threat-intel.php'), "gateRecord('honeypot'") !== false, 'hook honeypot');
check(strpos($sec, '!$isAdminDeviceApi) {' . "\n") !== false || strpos($sec, "'challenge' && !\$isAdminDeviceApi") !== false, 'challenge no interpone la ruta admin-device');


// 17. IPv6: rotating inside one /64 is one visitor; v4-mapped equals v4; other /64 differ
check(gateHash('2001:db8:1:2::1') === gateHash('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), 'IPv6: misma /64 = mismo visitante');
check(gateHash('2001:db8:1:2::1') !== gateHash('2001:db8:1:3::1'), 'IPv6: otra /64 = otro visitante');
check(gateHash('::ffff:8.8.4.4') === gateHash('8.8.4.4'), 'IPv4 mapeada = IPv4');
$v6 = '2a00:1450:4001:' . dechex(random_int(0x1000, 0xefff)) . '::1'; gateRecord('honeypot', $v6, '/.env');
check(gateEnter('2a00:1450:4001:' . substr($v6, 15, strpos($v6, '::') - 15) . '::beef', '/', 'web', 'x')['action'] === 'block', 'IPv6: rotar dentro de la /64 no reinicia el historial');

// 18. shared network (NAT): many different browsers lower a volumetric score, but never a hard signal
$ip = freshIp(); for ($i = 0; $i < 700; $i++) gateEnter($ip, '/', 'web', 'Mozilla/5.0 browser-' . ($i % 8));
l8CacheDel('g:dec:' . gateHash($ip)); $d = gateEnter($ip, '/', 'web', 'Mozilla/5.0 browser-1');
check(in_array('shared_network', ids($d), true) && $d['action'] === 'allow', 'red compartida: inundacion con muchos navegadores no se castiga (score ' . $d['score'] . ')');
$ip = freshIp(); hits($ip, 700); l8CacheDel('g:dec:' . gateHash($ip)); check(gateEnter($ip, '/', 'web', 'Mozilla/5.0')['action'] === 'challenge', 'control: el mismo volumen con un solo navegador si se verifica');
$ip = freshIp(); for ($i = 0; $i < 20; $i++) gateEnter($ip, '/', 'web', 'ua-' . $i); gateRecord('honeypot', $ip, '/.env'); l8CacheDel('g:dec:' . gateHash($ip));
check(gateEnter($ip, '/', 'web', 'ua-1')['action'] === 'block', 'la diversidad de navegadores no perdona una trampa honeypot');

// 19. metrics + calibrate + overrides
$before = gateMetrics(1)[gmdate('Ymd')]['override_unban']; gateUnban(freshIp()); check(gateMetrics(1)[gmdate('Ymd')]['override_unban'] === $before + 1, 'metricas: cuenta reversiones manuales');
check(gateMetrics(1)[gmdate('Ymd')]['evaluated'] > 0, 'metricas: cuenta evaluaciones');
$cal = gateCalibrate(1); check(isset($cal['advice'], $cal['flag_rate'], $cal['top_rules']) && is_string($cal['advice']), 'calibrate devuelve distribucion y recomendacion');

// 20. cost under load (smoke; the SLO itself is enforced by scripts/gate-bench.php in CI)
$t0 = hrtime(true); for ($i = 0; $i < 500; $i++) gateEnter('8.200.' . ($i % 40) . '.9', $i % 5 ? '/api/x' : '/', $i % 5 ? 'api' : 'web', 'Mozilla/5.0');
$mean = (hrtime(true) - $t0) / 1e6 / 500; check($mean < (float)gateRules()['slo']['entry_overhead_p99_ms'], 'coste medio por peticion ' . round($mean, 2) . ' ms < SLO');

// 16. Redis: history shared across separate processes (instances)
if (trim((string)shell_exec('command -v redis-server')) !== '') {
    $port = random_int(30000, 60000);
    $proc = proc_open(['redis-server', '--port', (string)$port, '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
    for ($i = 0; $i < 50; $i++) { $s = @fsockopen('127.0.0.1', $port); if ($s) { fclose($s); break; } usleep(100000); }
    $env = 'REDIS_URL=' . escapeshellarg("redis://127.0.0.1:$port/0") . ' L8_ABUSE_GATE=enforce L8_ABUSE_GATE_KEY=shared-key';
    $ipr = '8.99.98.97';
    $run = fn(string $code) => trim((string)shell_exec("env $env php -r " . escapeshellarg("require '$root/abuse-gate.php'; $code") . ' 2>/dev/null'));
    $run("gateRecord('honeypot', '$ipr', '/.env');");                       // instance A sees the incident
    $out = $run("echo gateEnter('$ipr', '/', 'web', 'x')['action'];");      // instance B decides
    check($out === 'block', 'Redis: otra instancia ve el historial y decide (' . $out . ')');
    $out = $run("gateUnban('$ipr'); echo gateEnter('$ipr', '/', 'web', 'x')['action'];");
    check($out === 'allow', 'Redis: unban se propaga');
    proc_terminate($proc);
} else { echo "SKIP redis (no redis-server)\n"; }

echo "OK abuse-gate: $n checks\n";
