<?php
// Shared state (Redis): global anti-replay, atomic counters / rate limits, shared IP bans, safe fallbacks. Needs redis-server on PATH.
$root = dirname(__DIR__, 2);
$n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }

function startRedis(array $extra = []): array {
    $port = random_int(30000, 60000);
    $proc = proc_open(array_merge(['redis-server', '--port', (string)$port, '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], $extra),
        [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
    for ($i = 0; $i < 50; $i++) { $s = @fsockopen('127.0.0.1', $port, $e, $m, 0.1); if ($s) { fclose($s); break; } usleep(100000); }
    return [$proc, $port];
}
[$redis, $port] = startRedis();
$url = "redis://127.0.0.1:$port/0";

/** Runs PHP code in its own process (a separate "instance") with the given env; returns stdout. */
function runPhp(string $code, array $env): string {
    $f = tempnam(sys_get_temp_dir(), 'ss'); file_put_contents($f, "<?php\n" . $code);
    $out = shell_exec('env ' . implode(' ', array_map(fn($k, $v) => $k . '=' . escapeshellarg($v), array_keys($env), $env)) . ' php ' . escapeshellarg($f) . ' 2>/dev/null');
    @unlink($f);
    return trim((string)$out);
}
/** Starts N processes at once and returns their outputs. */
function race(string $code, array $env, int $count): array {
    $procs = []; $files = [];
    for ($i = 0; $i < $count; $i++) {
        $f = tempnam(sys_get_temp_dir(), 'ss'); file_put_contents($f, "<?php\n" . $code); $files[] = $f;
        $e = $env + ['PATH' => getenv('PATH')];
        $procs[] = proc_open(['php', $f], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, null, $e);
        $procs[$i] = [$procs[$i], $pipes];
    }
    $out = [];
    foreach ($procs as [$p, $pipes]) { $out[] = trim((string)stream_get_contents($pipes[1])); fclose($pipes[1]); proc_close($p); }
    foreach ($files as $f) @unlink($f);
    return $out;
}
$env = ['REDIS_URL' => $url, 'L8_REDIS_PREFIX' => 'test:' . bin2hex(random_bytes(3)) . ':', 'PATH' => getenv('PATH')];
$lib = "require " . var_export($root . '/shared-state.php', true) . ";\n";

try {
    // URL parsing
    require $root . '/shared-state.php';
    $c = HashcodRedis::parseUrl('rediss://default:p%40ss@redis.internal:6380/2');
    check($c && $c['tls'] && $c['host'] === 'redis.internal' && $c['port'] === 6380 && $c['user'] === 'default' && $c['pass'] === 'p@ss' && $c['db'] === 2, 'redis URL parsed (TLS, user, encoded password, db)');
    check(HashcodRedis::parseUrl('http://x') === null && HashcodRedis::parseUrl('redis://') === null, 'non-redis URLs are rejected');

    // Claim: once only, per namespace, with TTL
    $k = bin2hex(random_bytes(8));
    $out = runPhp($lib . "echo json_encode([sharedStateClaim('t','$k',60), sharedStateClaim('t','$k',60), sharedStateClaim('other','$k',60)]);", $env);
    check($out === '[true,false,true]', 'claim is once-only per namespace');
    $k2 = bin2hex(random_bytes(8));
    check(runPhp($lib . "echo json_encode(sharedStateClaim('t','$k2',1));", $env) === 'true', 'short-lived claim taken');
    sleep(2);
    check(runPhp($lib . "echo json_encode(sharedStateClaim('t','$k2',1));", $env) === 'true', 'claim expires after its TTL');

    // Race: 12 separate instances claim the same key at once -> exactly one wins
    $k3 = bin2hex(random_bytes(8));
    $res = race($lib . "echo json_encode(sharedStateClaim('race','$k3',60));", $env, 12);
    check(count(array_filter($res, fn($r) => $r === 'true')) === 1 && count(array_filter($res, fn($r) => $r === 'false')) === 11, '12 concurrent instances: exactly one claim wins');

    // Atomic counter: 8 processes x 50 increments = 400, TTL set on creation
    $k4 = bin2hex(random_bytes(8));
    race($lib . "for (\$i=0;\$i<50;\$i++) sharedStateIncr('cnt','$k4',1,30);", $env, 8);
    check(runPhp($lib . "echo sharedStateIncr('cnt','$k4',0,30);", $env) === '400', 'counter is exact under concurrency (8 x 50 = 400)');
    $ttl = (int)runPhp($lib . "echo sharedStateTry(fn(\$r)=>\$r->command(['TTL', sharedStateKey('cnt','$k4')]));", $env);
    check($ttl > 0 && $ttl <= 30, 'counter got a TTL');

    // Cache layer shared across instances
    $cacheLib = "require " . var_export($root . '/cache.php', true) . ";\n";
    runPhp($cacheLib . "l8CacheSet('shared-k', ['a'=>1,'b'=>[1.5,'x']], 60); l8CacheInc('shared-c', 3, 60);", $env);
    check(runPhp($cacheLib . "echo json_encode(l8CacheGet('shared-k'));", $env) === '{"a":1,"b":[1.5,"x"]}', 'cache value written by one instance is read by another');
    check(runPhp($cacheLib . "echo l8CacheInc('shared-c', 2, 60);", $env) === '5', 'cache counter continues across instances');
    check(runPhp($cacheLib . "l8CacheDel('shared-k'); echo json_encode(l8CacheGet('shared-k'));", $env) === 'null', 'cache delete is global');

    // Rate limit shared: limit 5 per window across three instances
    $sec = "require " . var_export($root . '/security.php', true) . ";\n\$_SERVER['REMOTE_ADDR']='198.51.100.7';\n";
    $bucket = 'b' . bin2hex(random_bytes(3));
    $rl = fn(int $times) => runPhp($sec . "\$a=[];for(\$i=0;\$i<$times;\$i++){\$a[]=securityRateAllowSliding('$bucket',5,60,'198.51.100.7')['allowed'];}echo json_encode(\$a);", $env);
    $r1 = json_decode($rl(3), true); $r2 = json_decode($rl(3), true);
    check($r1 === [true, true, true] && $r2 === [true, true, false], 'rate limit is global: 6th request across instances is denied');

    // IP ban set by one instance is seen by another that has no local ban file
    $ip = '203.0.113.' . random_int(2, 250);
    runPhp($sec . "securityIpBan(900,'test','$ip'); @unlink(securityIpBanPath('$ip'));", $env);
    check(runPhp($sec . "echo json_encode(securityIpIsBanned('$ip'));", $env) === 'true', 'IP ban is visible from another instance (no local file)');
    check(runPhp($sec . "echo json_encode(securityIpIsBanned('203.0.113.1'));", $env) === 'false', 'other IPs are not banned');

    // Anti-replay of ML-DSA challenges across instances
    $mldsa = "require " . var_export($root . '/mldsa-access.php', true) . ";\n";
    $jti = bin2hex(random_bytes(16));
    $res = race($mldsa . "echo json_encode(mldsaConsumeJti('$jti', time()+120));", $env, 10);
    check(count(array_filter($res, fn($r) => $r === 'true')) === 1, 'ML-DSA challenge can be consumed by exactly one of 10 concurrent instances');
    $local = $root . '/data_storage/security/mldsa-replay/' . $jti . '.used';
    check(!file_exists($local), 'with Redis the claim does not depend on an instance-local file');

    // Two truly separate instances (own copy of the code and own data_storage): the problem and its fix.
    $inst = [];
    foreach (['A', 'B'] as $name) {
        $d = sys_get_temp_dir() . '/l8-inst-' . $name . '-' . getmypid(); @mkdir($d, 0700, true);
        foreach (glob($root . '/*.php') as $f) if (basename($f) !== 'index.php') copy($f, $d . '/' . basename($f));
        if (is_dir($root . '/config')) shell_exec('cp -r ' . escapeshellarg($root . '/config') . ' ' . escapeshellarg($d . '/config'));
        $inst[$name] = $d;
    }
    $consume = fn(string $dir, string $jti, array $e) => runPhp("require " . var_export($dir . '/mldsa-access.php', true) . ";\necho json_encode(mldsaConsumeJti('$jti', time()+120));", $e);
    $noRedis = ['PATH' => getenv('PATH')];
    $j1 = bin2hex(random_bytes(16));
    check($consume($inst['A'], $j1, $noRedis) === 'true' && $consume($inst['B'], $j1, $noRedis) === 'true', 'CONTROL: without Redis two instances both accept the same challenge (the replay hole)');
    $j2 = bin2hex(random_bytes(16));
    check($consume($inst['A'], $j2, $env) === 'true' && $consume($inst['B'], $j2, $env) === 'false', 'with Redis the second instance rejects the challenge the first consumed');
    $secOf = fn(string $dir) => "require " . var_export($dir . '/security.php', true) . ";\n\$_SERVER['REMOTE_ADDR']='198.51.100.9';\n";
    $ipx = '203.0.113.' . random_int(2, 250);
    runPhp($secOf($inst['A']) . "securityIpBan(900,'t','$ipx');", $noRedis);
    check(runPhp($secOf($inst['B']) . "echo json_encode(securityIpIsBanned('$ipx'));", $noRedis) === 'false', 'CONTROL: without Redis a ban on instance A is invisible to instance B');
    runPhp($secOf($inst['A']) . "securityIpBan(900,'t','$ipx');", $env);
    check(runPhp($secOf($inst['B']) . "echo json_encode(securityIpIsBanned('$ipx'));", $env) === 'true', 'with Redis the ban made on A applies on B');
    $bk = 'c' . bin2hex(random_bytes(3));
    $hits = fn(string $dir, int $t, array $e) => json_decode(runPhp($secOf($dir) . "\$a=[];for(\$i=0;\$i<$t;\$i++){\$a[]=securityRateAllowSliding('$bk',4,60,'198.51.100.9')['allowed'];}echo json_encode(\$a);", $e), true);
    $bkNo = $bk; $a = $hits($inst['A'], 3, $noRedis); $b = $hits($inst['B'], 3, $noRedis);
    check(!in_array(false, array_merge($a, $b), true), 'CONTROL: without Redis each instance has its own rate limit (6 requests all allowed with limit 4)');
    $bk = 'd' . bin2hex(random_bytes(3));
    $a = $hits($inst['A'], 3, $env); $b = $hits($inst['B'], 3, $env);
    check($a === [true, true, true] && $b === [true, false, false], 'with Redis the rate limit is shared by A and B (limit 4: 4th allowed, then denied)');
    foreach ($inst as $d) shell_exec('rm -rf ' . escapeshellarg($d));

    // AUTH
    [$redisAuth, $portAuth] = startRedis(['--requirepass', 's3cret']);
    $okEnv = ['REDIS_URL' => "redis://default:s3cret@127.0.0.1:$portAuth/0"] + $env;
    $badEnv = ['REDIS_URL' => "redis://default:wrong@127.0.0.1:$portAuth/0"] + $env;
    $ka = bin2hex(random_bytes(6));
    check(runPhp($lib . "echo json_encode(sharedStateClaim('a','$ka',60));", $okEnv) === 'true', 'AUTH with the right password works');
    check(runPhp($lib . "echo json_encode(sharedStateClaim('a','$ka',60));", $badEnv) === 'null', 'wrong password: shared state unavailable (not silently accepted)');
    proc_terminate($redisAuth); proc_close($redisAuth);

    // Redis down: local fallback by default, deny in strict mode, circuit keeps requests fast
    $dead = ['REDIS_URL' => 'redis://127.0.0.1:1/0', 'L8_REDIS_PREFIX' => 'x:', 'PATH' => getenv('PATH')];
    $jti2 = bin2hex(random_bytes(16));
    check(runPhp($mldsa . "echo json_encode([mldsaConsumeJti('$jti2', time()+120), mldsaConsumeJti('$jti2', time()+120)]);", $dead) === '[true,false]', 'Redis down: anti-replay falls back to the local file (still once-only per instance)');
    @unlink($root . '/data_storage/security/mldsa-replay/' . $jti2 . '.used');
    check(runPhp($mldsa . "echo json_encode(mldsaConsumeJti('" . bin2hex(random_bytes(16)) . "', time()+120));", $dead + ['L8_SHARED_STATE_STRICT' => '1']) === 'false', 'strict mode: Redis down denies the challenge');
    $t = microtime(true);
    runPhp($lib . "for(\$i=0;\$i<30;\$i++) sharedStateClaim('t','k'.\$i,60);", $dead);
    check((microtime(true) - $t) < 3.0, 'circuit breaker: 30 calls with Redis down do not each wait for a connection timeout');
    check(runPhp($lib . "echo json_encode(sharedStateConfigured());", ['PATH' => getenv('PATH')]) === 'false', 'without REDIS_URL shared state is off (local behaviour unchanged)');
} finally {
    proc_terminate($redis); proc_close($redis);
}
echo "shared state: $n checks OK\n";
