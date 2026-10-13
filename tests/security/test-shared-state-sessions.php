<?php
// PHP sessions in Redis: valid across instances, locked against lost updates, sliding TTL, strict mode, fallbacks.
$root = dirname(__DIR__, 2);
$n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
$port = random_int(30000, 60000);
$redis = proc_open(['redis-server', '--port', (string)$port, '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $p);
for ($i = 0; $i < 50; $i++) { $s = @fsockopen('127.0.0.1', $port, $e, $m, 0.1); if ($s) { fclose($s); break; } usleep(100000); }
$env = ['REDIS_URL' => "redis://127.0.0.1:$port/0", 'L8_REDIS_PREFIX' => 't' . bin2hex(random_bytes(3)) . ':', 'PATH' => getenv('PATH')];

function php(string $code, array $env): string {
    $f = tempnam(sys_get_temp_dir(), 'ss'); file_put_contents($f, "<?php\n" . $code);
    $pr = proc_open(['php', $f], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, null, $env);
    $out = trim((string)stream_get_contents($pipes[1])); fclose($pipes[1]); proc_close($pr); @unlink($f);
    return $out;
}
function race(string $code, array $env, int $count): array {
    $procs = []; $files = [];
    for ($i = 0; $i < $count; $i++) {
        $f = tempnam(sys_get_temp_dir(), 'ss'); file_put_contents($f, "<?php\n" . $code); $files[] = $f;
        $pr = proc_open(['php', $f], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, null, $env);
        $procs[] = [$pr, $pipes];
    }
    $out = [];
    foreach ($procs as [$pr, $pipes]) { $out[] = trim((string)stream_get_contents($pipes[1])); fclose($pipes[1]); proc_close($pr); }
    foreach ($files as $f) @unlink($f);
    return $out;
}
// Each instance has its own copy of the code and its own (empty) session dir.
$inst = [];
foreach (['A', 'B'] as $name) {
    $d = sys_get_temp_dir() . "/l8-sess-$name-" . getmypid(); @mkdir($d . '/sessions', 0700, true);
    copy($root . '/shared-state.php', $d . '/shared-state.php');
    $inst[$name] = $d;
}
$boot = fn(string $dir, string $sid = '') => "ini_set('session.use_strict_mode','1'); ini_set('session.use_cookies','0'); ini_set('session.save_path'," . var_export($dir . '/sessions', true) . ");\nrequire " . var_export($dir . '/shared-state.php', true) . ";\n\$redisSessions = sharedStateUseSessions(900);\n" . ($sid === '' ? '' : "session_id('$sid'); ") . "session_start();\n";

try {
    // 1) created on A (strict mode assigns the id, like a first request without cookie), read on B (no shared files)
    $out = php($boot($inst['A']) . "\$_SESSION['admin_until']=1234; \$_SESSION['who']='admin'; \$id=session_id(); session_write_close(); echo json_encode([\$redisSessions, \$id]);", $env);
    [$usesRedis, $sid] = json_decode($out, true);
    check($usesRedis === true && preg_match('/^[A-Za-z0-9,-]{20,}$/', $sid), 'sessions use Redis when configured');
    check(php($boot($inst['B'], $sid) . "echo json_encode([session_id() === '$sid', \$_SESSION['admin_until'] ?? null, \$_SESSION['who'] ?? null]);", $env) === '[true,1234,"admin"]', 'a session started on instance A is valid on instance B');
    check(count(glob($inst['A'] . '/sessions/*')) === 0 && count(glob($inst['B'] . '/sessions/*')) === 0, 'no session file is written locally');

    // 2) control: without Redis the session is NOT visible to the other instance
    $noRedis = ['PATH' => getenv('PATH')];
    $sidF = php($boot($inst['A']) . "\$_SESSION['who']='admin'; \$id=session_id(); session_write_close(); echo \$id;", $noRedis);
    check(php($boot($inst['B'], $sidF) . "echo json_encode([session_id() === '$sidF', \$_SESSION['who'] ?? null]);", $noRedis) === '[false,null]', 'CONTROL: without Redis the other instance does not accept or see the session');

    // 3) strict mode: an unknown id is replaced, never adopted
    $unknown = bin2hex(random_bytes(16));
    check(php($boot($inst['B'], $unknown) . "echo json_encode(session_id() === '$unknown');", $env) === 'false', 'strict mode: an unknown session id is not adopted');

    // 4) the lock prevents lost updates: 8 processes x 10 read-modify-write = 80
    $sid2 = php($boot($inst['A']) . "\$_SESSION['n']=0; \$id=session_id(); session_write_close(); echo \$id;", $env);
    $code = "ini_set('session.use_strict_mode','1'); ini_set('session.use_cookies','0'); ini_set('session.save_path'," . var_export($inst['A'] . '/sessions', true) . ");\nrequire " . var_export($inst['A'] . '/shared-state.php', true) . ";\nfor (\$i=0;\$i<10;\$i++) { sharedStateUseSessions(900); session_id('$sid2'); session_start(); \$_SESSION['n']++; session_write_close(); }";
    race($code, $env, 8);
    check(php($boot($inst['B'], $sid2) . "echo \$_SESSION['n'];", $env) === '80', 'session lock: 8 concurrent writers x 10 updates = 80 (none lost)');

    // 5) sliding TTL, destroy
    $sid3 = php($boot($inst['A']) . "\$_SESSION['x']=1; \$id=session_id(); session_write_close(); echo \$id;", $env);
    $key = $env['L8_REDIS_PREFIX'] . 'sess:' . $sid3;
    $ttl = (int)shell_exec('redis-cli -p ' . $port . ' TTL ' . escapeshellarg($key));
    check($ttl > 800 && $ttl <= 900, 'session expires by itself after the configured TTL (900 s)');
    php($boot($inst['B'], $sid3) . "session_destroy();", $env);
    check(trim((string)shell_exec('redis-cli -p ' . $port . ' EXISTS ' . escapeshellarg($key))) === '0', 'session_destroy removes it for every instance');

    // 6) fallbacks
    $dead = ['REDIS_URL' => 'redis://127.0.0.1:1/0', 'PATH' => getenv('PATH')];
    check(php($boot($inst['A']) . "\$_SESSION['k']=1; session_write_close(); echo json_encode(\$redisSessions);", $dead) === 'false', 'Redis down: sessions fall back to local files');
    check(php("require " . var_export($inst['A'] . '/shared-state.php', true) . "; echo json_encode(sharedStateUseSessions(900));", $noRedis) === 'false', 'no REDIS_URL: PHP default sessions are untouched');
} finally {
    proc_terminate($redis); proc_close($redis);
    foreach ($inst as $d) shell_exec('rm -rf ' . escapeshellarg($d));
}
echo "shared state sessions: $n checks OK\n";
