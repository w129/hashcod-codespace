<?php
/** Shared key-value store (PostgreSQL) and the modules that use it: many instances, atomicity, TTL, fallbacks.
 *  Needs a THROWAWAY database (its schema is wiped):  CONSTANCIA_TEST_PG=postgres://user:pass@127.0.0.1:5432/db php tests/test_shared_kv.php */
$pgUrl = getenv('CONSTANCIA_TEST_PG');
if (!is_string($pgUrl) || $pgUrl === '') { echo "SKIP: set CONSTANCIA_TEST_PG\n"; exit(0); }
if (!extension_loaded('pdo_pgsql')) { echo "SKIP: pdo_pgsql not loaded\n"; exit(0); }
$root = dirname(__DIR__);
putenv('HASHCOD_STATE_DATABASE_URL=' . $pgUrl);
require_once $root . '/shared-kv.php';
$failed = 0;
function check($ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
function resetPg(string $url): void { $c = constanciaPgParse($url); (new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]))->exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); }
resetPg($pgUrl);
$env = ['PATH' => getenv('PATH'), 'HASHCOD_STATE_DATABASE_URL' => $pgUrl];
function spawn(string $code, array $env, int $n): array {
    $ps = []; $fs = [];
    for ($i = 0; $i < $n; $i++) {
        $f = tempnam(sys_get_temp_dir(), 'kv'); file_put_contents($f, "<?php\n" . $code); $fs[] = $f;
        $ps[] = [proc_open(['php', $f], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, null, $env), $pipes];
    }
    $out = [];
    foreach ($ps as [$p, $pipes]) { $out[] = trim((string)stream_get_contents($pipes[1])); fclose($pipes[1]); proc_close($p); }
    foreach ($fs as $f) @unlink($f);
    return $out;
}
$kv = "require " . var_export($root . '/shared-kv.php', true) . ";\n";
$thrown = function (callable $f): string { try { $f(); return 'no exception'; } catch (Throwable $e) { return $e->getMessage(); } };

// --- basics
check(sharedKvEnabled(), 'enabled by HASHCOD_STATE_DATABASE_URL');
sharedKvPut('t', 'a', 'hello');
check(sharedKvGet('t', 'a') === 'hello' && sharedKvGet('t', 'missing') === null && sharedKvGet('other', 'a') === null, 'put / get, missing key and namespaces are separate');
sharedKvPut('t', 'a', 'again'); check(sharedKvGet('t', 'a') === 'again', 'put overwrites');
check(sharedKvDelete('t', 'a') === true && sharedKvDelete('t', 'a') === false && sharedKvGet('t', 'a') === null, 'delete');
check($thrown(fn() => sharedKvPut('t', 'k', '')) === 'shared_kv_empty_value', 'empty values are rejected');
check($thrown(fn() => sharedKvGet('Bad NS', 'k')) === 'shared_kv_namespace' && $thrown(fn() => sharedKvGet('t', '')) === 'shared_kv_key' && $thrown(fn() => sharedKvGet('t', str_repeat('x', 201))) === 'shared_kv_key', 'namespace and key are validated');
sharedKvPut('t', "wéird/key %_'\"", 'v'); check(sharedKvGet('t', "wéird/key %_'\"") === 'v', 'unusual keys are bound safely (no injection)');

// --- TTL
sharedKvPut('ttl', 'x', 'live', 1); check(sharedKvGet('ttl', 'x') === 'live' && sharedKvCount('ttl') === 1, 'entry with TTL is visible');
sleep(2);
check(sharedKvGet('ttl', 'x') === null && sharedKvCount('ttl') === 0 && sharedKvList('ttl') === [], 'expired entries are invisible to get / count / list');
check(sharedKvInsertOnce('ttl', 'x', 'again', 60) === true && sharedKvGet('ttl', 'x') === 'again', 'an expired key can be claimed again');

// --- atomic claim across instances
$res = spawn($kv . "echo json_encode(sharedKvInsertOnce('race', 'k1', 'p' . getmypid()));", $env, 12);
check(count(array_filter($res, fn($r) => $r === 'true')) === 1 && count(array_filter($res, fn($r) => $r === 'false')) === 11, '12 instances racing for one key: exactly one wins');

// --- read-modify-write under a row lock
$res = spawn($kv . "for (\$i=0;\$i<25;\$i++) sharedKvUpdate('cnt', 'n', function(?string \$cur) { return ['write', (string)((int)\$cur + 1)]; }, true);", $env, 8);
check(sharedKvGet('cnt', 'n') === '200', 'counter is exact with 8 instances x 25 updates (no lost updates)');
$called = false;
check(sharedKvUpdate('cnt', 'nope', function () use (&$called) { $called = true; return ['write', 'x']; }) === false && !$called && sharedKvGet('cnt', 'nope') === null, 'update of a missing key does nothing');
sharedKvUpdate('cnt', 'n', fn() => ['keep']); check(sharedKvGet('cnt', 'n') === '200', 'keep leaves the value');
sharedKvUpdate('cnt', 'n', fn() => ['delete']); check(sharedKvGet('cnt', 'n') === null, 'delete from inside an update');
sharedKvUpdate('cnt', 'fresh', fn(?string $c) => ['keep'], true); check(sharedKvGet('cnt', 'fresh') === null, 'a created-then-kept placeholder leaves no row behind');

// --- list / count (LIKE metacharacters are literal)
foreach (['a%1', 'a_1', 'ab1', 'b1'] as $k) sharedKvPut('lst', $k, '1');
check(sharedKvList('lst', 'a%') === ['a%1'] && sharedKvList('lst', 'a_') === ['a_1'] && sharedKvList('lst', 'a') === ['a%1', 'a_1', 'ab1'] && sharedKvCount('lst') === 4, 'prefix list treats % and _ literally; count');

// --- configuration
putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL=' . $pgUrl);
check(sharedKvEnabled() && sharedKvUrl() === $pgUrl, 'falls back to HASHCOD_SEAL_DATABASE_URL');
putenv('HASHCOD_SEAL_DATABASE_URL'); check(!sharedKvEnabled(), 'without a URL it is off (callers keep their local files)');
putenv('HASHCOD_STATE_DATABASE_URL=off'); putenv('HASHCOD_SEAL_DATABASE_URL=' . $pgUrl); check(!sharedKvEnabled(), 'HASHCOD_STATE_DATABASE_URL=off disables it even when the seal database is set'); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
putenv('HASHCOD_STATE_DATABASE_URL=postgres://u:p@127.0.0.1:1/none');
check($thrown(fn() => sharedKvGet('t', 'a')) === 'shared_kv_unavailable', 'database unreachable: shared_kv_unavailable (never a silent local fallback)');
putenv('HASHCOD_STATE_DATABASE_URL=' . $pgUrl);

// --- modules ---------------------------------------------------------------------------------------------------------------------
// OpenCriptG: global uniqueness of generated codes, even with simultaneous instances
$oc = "require " . var_export($root . '/opencrypt-gen.php', true) . ";\n";
$res = spawn($oc . "\$r = ocgClaimCodes([['type_id'=>'t1','code'=>'SAME-CODE'],['type_id'=>'t1','code'=>'uniq-' . getmypid()]]); echo json_encode([count(\$r['accepted']), count(\$r['rejected'])]);", $env, 10);
$acceptedSame = 0; foreach ($res as $r) { [$a, $rej] = json_decode($r, true); $acceptedSame += $a - 1; }   // each instance also accepts its own unique code
check($acceptedSame === 1, 'OpenCriptG: the same code is accepted by exactly one of 10 concurrent instances');
require_once $root . '/opencrypt-gen.php';
check(ocgClaimCodes([['type_id' => 't', 'code' => 'SAME-CODE']])['rejected'][0]['reason'] === 'duplicate', 'OpenCriptG: a later instance rejects it as duplicate');
check(ocgStatus()['ledger_count'] === 11, 'OpenCriptG: the count is global (1 shared + 10 unique)');
check(sharedKvCount('opencrypt') === 11, 'OpenCriptG: stored in the shared database, not in local files');

// drawDB share: a gist created on one instance is read and patched on another
require_once $root . '/drawdb-share.php';
$id = bin2hex(random_bytes(16));
$doc = ['created' => 'now', 'files' => ['share.json' => [['version' => bin2hex(random_bytes(10)), 'committed_at' => 'now', 'content' => 'v1']]]];
sharedKvInsertOnce('drawdb-share', $id, json_encode($doc));
$res = spawn($kv . "require " . var_export($root . '/drawdb-share.php', true) . ";\n[\$c] = drawdbSharePatchShared('$id', ['filename' => 'share.json', 'content' => 'from-' . getmypid()], 'now'); echo \$c;", $env, 6);
check($res === array_fill(0, 6, '200'), 'drawDB: 6 instances patch the same gist');
[$loaded] = drawdbShareLoad($id);
check($loaded && count($loaded['files']['share.json']) === 7, 'drawDB: all 6 concurrent versions are kept (no lost updates) on top of the first');
[$code, $payload] = drawdbSharePatchShared($id, ['filename' => 'bad.json', 'content' => 'x'], 'now'); check($code === 422, 'drawDB: invalid file name is rejected');
[$code] = drawdbSharePatchShared(bin2hex(random_bytes(16)), ['filename' => 'share.json', 'content' => 'x'], 'now'); check($code === 404, 'drawDB: unknown gist is 404');
[$code, $payload] = drawdbSharePatchShared($id, ['filename' => 'share.json'], 'now');
check($code === 200 && $payload['deleted'] === true && sharedKvGet('drawdb-share', $id) === null, 'drawDB: removing the last file deletes the gist');

// Diagrams: preview tokens and job status are visible from any instance
require_once $root . '/diagram-design.php';
$token = ddStoreHtml('<svg id="x"></svg>');
$res = spawn($kv . "require " . var_export($root . '/diagram-design.php', true) . ";\necho ddLoadHtml('$token');", $env, 1);
check($res === ['<svg id="x"></svg>'], 'Diagrams: a preview stored by one instance is served by another');
$job = bin2hex(random_bytes(16));
ddJobWrite($job, ['status' => 'running', 'period' => ddPeriod()]);
spawn($kv . "require " . var_export($root . '/diagram-design.php', true) . ";\nddJobWrite('$job', ['stage' => 'check']);", $env, 1);
$d = ddJobRead($job); check($d && $d['status'] === 'running' && $d['stage'] === 'check' && isset($d['updated']), 'Diagrams: job updates from another instance are merged');
check(ddRunning() === 1, 'Diagrams: running jobs are counted across instances');
ddJobWrite($job, ['status' => 'done']); check(ddRunning() === 0, 'Diagrams: a finished job stops counting');

resetPg($pgUrl);
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
