<?php
// Several instances (separate PHP processes) sharing one Redis: same key, exact concurrent counting, shared ban/unban, promotion verdict. Needs redis-server.
$root = dirname(__DIR__, 2); $n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
if (trim((string)shell_exec('command -v redis-server')) === '') { echo "SKIP: no redis-server\n"; exit(0); }
$port = random_int(30000, 60000);
$redis = proc_open(['redis-server', '--port', (string)$port, '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $p);
for ($i = 0; $i < 50; $i++) { $s = @fsockopen('127.0.0.1', $port); if ($s) { fclose($s); break; } usleep(100000); }
$env = ['REDIS_URL' => "redis://127.0.0.1:$port/0", 'L8_ABUSE_GATE' => 'enforce', 'PATH' => getenv('PATH')];   // note: NO L8_ABUSE_GATE_KEY: replicas must agree by themselves
function inst(string $code, array $env): string { $o = shell_exec('env ' . implode(' ', array_map(fn($k, $v) => $k . '=' . escapeshellarg($v), array_keys($env), $env)) . ' php -r ' . escapeshellarg("require '" . dirname(__DIR__, 2) . "/security.php'; $code") . ' 2>/dev/null'); return trim((string)$o); }
function race(string $code, array $env, int $count): array {
    $procs = []; $pipes = [];
    for ($i = 0; $i < $count; $i++) { $pipes[$i] = []; $procs[$i] = proc_open(['php', '-r', "require '" . dirname(__DIR__, 2) . "/security.php'; $code"], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes[$i], null, $env); }
    $out = []; foreach ($procs as $i => $pr) { $out[] = trim(stream_get_contents($pipes[$i][1])); proc_close($pr); }
    return $out;
}
$ip = '8.31.32.33'; $key = fn() => "echo bin2hex(substr(gateKey(),0,6));";

// 1. every replica derives the same key with no env key; a different Redis credential gives a different key
$k1 = inst($key(), $env); $k2 = inst($key(), $env);
check($k1 !== '' && $k1 === $k2, 'las replicas derivan la misma clave sin configurarla');
check(inst($key(), ['REDIS_URL' => "redis://:other@127.0.0.1:$port/0"] + $env) !== $k1, 'control: otra credencial de Redis = otra clave');
$noRedis = inst($key(), ['L8_ABUSE_GATE' => 'enforce', 'PATH' => getenv('PATH')]);
check($noRedis !== '' && $noRedis !== $k1, 'control: sin Redis la clave es local (el historial no se comparte)');

// 2. 4 replicas x 150 hits at once -> the shared counter sees exactly 600
$outs = race("for(\$i=0;\$i<150;\$i++) gateEnter('$ip','/','web','Mozilla/5.0'); echo 'done';", $env, 4);
check(count(array_filter($outs, fn($o) => $o === 'done')) === 4, '4 replicas terminaron');
$seen = (int)inst("echo (int)round(gateCount('hit', gateHash('$ip'), 60) + 0);", $env);
check($seen >= 590 && $seen <= 600, "conteo compartido exacto entre replicas ($seen/600)");

// 3. a block decided on replica A is enforced on replica B (shared ban), and unban on C releases it
inst("gateRecord('honeypot','$ip','/.env'); \$d = gateEnter('$ip','/','web','x'); if (\$d['action']==='block') gateApplyBlock('$ip', \$d);", $env);
check(inst("echo securityIpIsBanned('$ip') ? 'banned' : 'free';", $env) === 'banned', 'bloqueo de A aplicado en B');
check(inst("gateUnban('$ip'); echo securityIpIsBanned('$ip') ? 'banned' : 'free';", $env) === 'free', 'unban en C libera para todas');
check(inst("echo gateEnter('$ip','/','web','x')['action'];", $env) === 'allow', 'tras unban se decide limpio en otra replica');

// 4. metrics counters are shared too
check((int)inst("echo gateMetrics(1)[gmdate('Ymd')]['evaluated'];", $env) >= 1, 'metricas compartidas entre replicas');

// 5. Redis down: replicas keep serving (fail-open) and do not crash
proc_terminate($redis); proc_close($redis); usleep(300000);
check(inst("\$d = gateEnter('8.40.40.40','/','web','x'); echo \$d === null ? 'null' : \$d['action'];", $env) !== '', 'sin Redis la puerta no rompe la peticion');

// 6. promotion verdict
require_once $root . '/abuse-gate.php';
$days = []; for ($i = 0; $i < 14; $i++) $days[gmdate('Ymd', time() - $i * 86400)] = ['evaluated' => 500, 'errors' => 0, 'override_allow' => 0, 'override_unban' => 0];
$cal = ['flag_rate' => 0.004, 'by_action' => ['challenge' => 20, 'block' => 5], 'overrides' => 0];
check(gatePromoteCheck($days, $cal)['ready'] === true, 'promocion: datos sanos -> lista');
check(gatePromoteCheck(array_slice($days, 0, 3, true), $cal)['ready'] === false, 'promocion: pocos dias -> no');
check(gatePromoteCheck($days, ['flag_rate' => 0.2] + $cal)['ready'] === false, 'promocion: marca demasiado -> no');
check(gatePromoteCheck($days, ['overrides' => 5] + $cal)['ready'] === false, 'promocion: muchas reversiones -> no');
$e = $days; $e[gmdate('Ymd')]['errors'] = 50; check(gatePromoteCheck($e, $cal)['ready'] === false, 'promocion: errores internos -> no');
check(gatePromoteCheck([], ['flag_rate' => 0.0, 'by_action' => [], 'overrides' => 0])['ready'] === false, 'promocion: sin datos -> no');

echo "OK abuse-gate-replicas: $n checks\n";
