<?php
// Per-user state with several instances and NO Supabase: device usage, access keys, text editor, chat, workspace state, durable objects.
// Each "instance" is a separate PHP process running from its OWN copy of the code (own data_storage), like a replica; they only share PostgreSQL.
// Needs a throwaway PostgreSQL: CONSTANCIA_TEST_PG=postgres://user:pass@127.0.0.1:5432/db php tests/security/test-user-state-shared.php
$pgUrl = getenv('CONSTANCIA_TEST_PG');
if (!is_string($pgUrl) || $pgUrl === '' || !extension_loaded('pdo_pgsql')) { echo "SKIP: set CONSTANCIA_TEST_PG (and pdo_pgsql)\n"; exit(0); }
$root = dirname(__DIR__, 2); $n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
require_once $root . '/constancia-db.php';
$c = constanciaPgParse($pgUrl); (new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]))->exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public');

$dirs = [];
function instanceDir(): string {
    global $root, $dirs; $d = sys_get_temp_dir() . '/l8-us-' . bin2hex(random_bytes(4)); mkdir($d, 0700, true);
    foreach (glob("$root/*.php") as $f) copy($f, "$d/" . basename($f));
    return $dirs[] = $d;
}
/** Loads a module's functions without running its HTTP handler (cut at $cutRe). */
$loader = <<<'PHP'
function l8load(string $dir, string $file, ?string $cutRe = null): void {
    $src = preg_replace('/^<\?php/', '', file_get_contents("$dir/$file"), 1);
    if ($cutRe !== null && preg_match($cutRe, $src, $m, PREG_OFFSET_CAPTURE)) $src = substr($src, 0, $m[0][1]);
    $src = preg_replace('/platformPeriodGuard\([^;]*\);/', '', $src);   // the consent/period gate belongs to the HTTP entry, not to the storage functions under test
    eval(str_replace('__DIR__', var_export($dir, true), $src));
}
$_SERVER['HTTP_HOST'] = 'localhost';
PHP;
function procEnv(bool $shared): array { global $pgUrl; return ['PATH' => getenv('PATH'), 'L8_VAULT_MASTER_KEY' => 'k-for-tests', 'L8_AUTH_PEPPER' => 'p-for-tests'] + ($shared ? ['HASHCOD_STATE_DATABASE_URL' => $pgUrl] : []); }
function run(string $dir, string $code, bool $shared = true): string {
    global $loader; $f = tempnam(sys_get_temp_dir(), 'us'); file_put_contents($f, "<?php\nerror_reporting(E_ERROR);\n$loader\n$code");
    $e = ''; foreach (procEnv($shared) as $k => $v) $e .= $k . '=' . escapeshellarg($v) . ' ';
    $out = shell_exec("cd " . escapeshellarg($dir) . " && env -i $e php " . escapeshellarg($f) . ' 2>/dev/null'); @unlink($f);
    return trim((string)$out);
}
$cut = '/\n\$method = strtoupper/';
[$A, $B] = [instanceDir(), instanceDir()];

// 1. device usage
$w = "l8load(__DIR__, 'device-usage.php', '/\\n\\\$method = strtoupper/');";
$w = "l8load('$A', 'device-usage.php', '/\\n\\\$method = strtoupper/');";
$put = fn($d) => "l8load('$d', 'device-usage.php', '/\\n\\\$method = strtoupper/'); \$s = hduDefaultState(); \$s['touches'] = 77; \$s['updated_at_ms'] = 1700000000000; hduLocalSave('dev-1', \$s);";
$get = fn($d) => "l8load('$d', 'device-usage.php', '/\\n\\\$method = strtoupper/'); \$s = hduLocalLoad('dev-1'); echo \$s ? \$s['touches'] : 'none';";
run($A, $put($A), false); check(run($B, $get($B), false) === 'none', 'control sin almacen: otra instancia NO ve el uso de dispositivo');
run($A, $put($A)); check(run($B, $get($B)) === '77', 'uso de dispositivo: otra instancia lo ve con el almacen compartido');

// 2. access keys (sealed with the vault key, same on every instance)
$kput = fn($d) => "l8load('$d', 'hashcod-keys.php'); hashcodKeysWriteLocal('acct-1', ['entries' => [['id' => 'k1', 'name' => 'Mi clave', 'secret' => 's3cret-value', 'code' => 'C0DE']]]);";
$kget = fn($d) => "l8load('$d', 'hashcod-keys.php'); \$b = hashcodKeysReadLocal('acct-1'); echo count(\$b['entries']), '|', \$b['entries'][0]['secret'] ?? '', '|', \$b['entries'][0]['name'] ?? '';";
run($A, $kput($A), false); check(run($B, $kget($B), false) === '0||', 'control sin almacen: otra instancia NO ve las claves');
run($A, $kput($A)); check(run($B, $kget($B)) === '1|s3cret-value|Mi clave', 'claves de acceso: otra instancia las ve y las descifra');
$pdo = new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$rawKeys = (string)$pdo->query("SELECT v FROM hc_kv WHERE ns='hckeys'")->fetchColumn();
check($rawKeys !== '' && strpos($rawKeys, 's3cret-value') === false && strpos($rawKeys, 'l8e1:') !== false, 'claves: en la base el secreto va cifrado, no en claro');

// 3. text editor
$tput = fn($d) => "l8load('$d', 'hashcod-text-editor.php', '/\\n\\\$method = strtoupper/'); hteLocalSave('owner-1', 'hola desde A', '2026-10-13T10:00:00Z');";
$tget = fn($d) => "l8load('$d', 'hashcod-text-editor.php', '/\\n\\\$method = strtoupper/'); \$r = hteLocalLoad('owner-1'); echo \$r['content'];";
run($A, $tput($A), false); check(run($B, $tget($B), false) === '', 'control sin almacen: otra instancia NO ve el texto');
run($A, $tput($A)); check(run($B, $tget($B)) === 'hola desde A', 'editor de texto: otra instancia lo ve');

// 4. chat room: 6 instances append at once -> nothing lost, one shared room
$procs = []; $pipes = [];
for ($i = 0; $i < 6; $i++) {
    $d = instanceDir(); $pipes[$i] = [];
    $code = "l8load('$d', 'hashcod-comments.php', '/\\n\\\$method = strtoupper/'); echo hccLocalAppend(['id' => 'm$i', 'room_id' => HCC_ROOM, 'content' => 'msg$i', 'created_at' => '2026-10-13T10:00:0' . $i . 'Z']) ? 'ok' : 'fail';";
    $f = tempnam(sys_get_temp_dir(), 'us'); file_put_contents($f, "<?php\nerror_reporting(E_ERROR);\n$loader\n$code");
    $procs[$i] = proc_open(['php', $f], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes[$i], $d, procEnv(true));
}
$oks = 0; foreach ($procs as $i => $pr) { $oks += trim(stream_get_contents($pipes[$i][1])) === 'ok' ? 1 : 0; proc_close($pr); }
check($oks === 6, '6 instancias escriben en el chat a la vez sin error');
check(run($B, "l8load('$B', 'hashcod-comments.php', '/\\n\\\$method = strtoupper/'); echo count(hccLocalRows(50));") === '6', 'chat: otra instancia ve los 6 mensajes (ninguno perdido)');
check(run($B, "l8load('$B', 'hashcod-comments.php', '/\\n\\\$method = strtoupper/'); echo count(hccLocalRows(50));", false) === '0', 'control sin almacen: el chat de otra instancia esta vacio');

// 5. workspace state (no Supabase -> shared store instead of "cloud unavailable")
$wput = fn($d) => "l8load('$d', 'hashcod-workspace-state.php', '/\\n\\\$workspace = hcwsRequireAccess/'); echo hcwsSave('ws-1', ['theme' => ['value' => 'dark', 'updatedAt' => 5, 'deleted' => false]], 3) ? 'saved' : 'fail';";
$wget = fn($d, $s = true) => "l8load('$d', 'hashcod-workspace-state.php', '/\\n\\\$workspace = hcwsRequireAccess/'); \$r = hcwsLoad('ws-1'); echo (\$r['ok'] ? 'ok' : 'err'), '|', \$r['revision'], '|', \$r['entries']['theme']['value'] ?? '-';";
check(run($B, $wget($B), true) === 'ok|0|-', 'workspace: sin datos devuelve vacio (no error)');
check(run($A, $wput($A)) === 'saved', 'workspace: guarda en el almacen');
check(run($B, $wget($B)) === 'ok|3|dark', 'workspace: otra instancia lee revision y valor');

// 6. durable objects: state, listing, and each alarm fires exactly once across instances
$dput = fn($d) => "l8load('$d', 'durable-objects.php'); echo doSaveRecord('counter', 'abc123', ['name' => 'c1', 'storage' => ['n' => 5], 'alarm_at' => 1000, 'account_key' => 'acct-1'], 'acct-1') ? 'saved' : 'fail';";
$dget = fn($d) => "l8load('$d', 'durable-objects.php'); \$r = doLoadRecord('counter', 'abc123', 'acct-1'); echo \$r['storage']['n'] ?? 'none', '|', \$r['version'], '|', count(doAllRecords());";
run($A, $dput($A), false); check(run($B, $dget($B), false) === 'none|1|0', 'control sin almacen: otra instancia NO ve el durable object');
check(run($A, $dput($A)) === 'saved', 'durable object: se guarda');
$got = run($B, $dget($B)); check($got === '5|1|1', 'durable object: otra instancia lo carga (estado, version) y lo lista (' . $got . ')');
// alarm: dispatcher on 2 instances at the same moment -> one firing in total
$procs = []; $pipes = [];
foreach ([$A, $B] as $i => $d) {
    $pipes[$i] = []; $f = tempnam(sys_get_temp_dir(), 'us');
    file_put_contents($f, "<?php\nerror_reporting(E_ERROR);\n$loader\nl8load('$d', 'durable-objects.php'); echo count(doDispatchPendingAlarms()['dispatched']);");
    $procs[$i] = proc_open(['php', $f], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes[$i], $d, procEnv(true));
}
$fired = 0; foreach ($procs as $i => $pr) { $fired += (int)trim(stream_get_contents($pipes[$i][1])); proc_close($pr); }
check($fired === 1, "la alarma se dispara una sola vez entre 2 instancias (dispararon $fired)");


// 9. switching the store on does not lose what an instance already had in its local files (imported once, then visible to every instance)
$pdo->exec("DELETE FROM hc_kv WHERE ns IN ('chatmsg','texted','hckeys')");   // start from an empty shared store: only the local files exist
[$L, $M] = [instanceDir(), instanceDir()];
run($L, $tput($L), false); run($L, $kput($L), false);
run($L, "l8load('$L', 'hashcod-comments.php', '/\\n\\\$method = strtoupper/'); hccLocalAppend(['id' => 'old1', 'room_id' => HCC_ROOM, 'content' => 'viejo', 'created_at' => '2026-10-01T00:00:00Z']);", false);
check(run($L, $tget($L)) === 'hola desde A', 'migracion: el texto local previo se conserva al activar el almacen');
check(run($M, $tget($M)) === 'hola desde A', 'migracion: y otra instancia lo ve');
check(run($L, $kget($L)) === '1|s3cret-value|Mi clave', 'migracion: las claves locales previas se conservan');
run($L, "l8load('$L', 'hashcod-comments.php', '/\\n\\\$method = strtoupper/'); hccLocalAppend(['id' => 'new1', 'room_id' => HCC_ROOM, 'content' => 'nuevo', 'created_at' => '2026-10-02T00:00:00Z']);");
check(run($M, "l8load('$M', 'hashcod-comments.php', '/\\n\\\$method = strtoupper/'); echo count(hccLocalRows(50));") === '2', 'migracion: el chat previo no se pierde al primer mensaje nuevo');

// 7. with Supabase configured the previous behaviour is kept (shared store not used)
$sup = "putenv('SUPABASE_URL=https://example.invalid'); putenv('SUPABASE_SECRET_KEY=x'); putenv('SUPABASE_PUBLISHABLE_KEY=y'); require '$A/user-state-store.php'; echo l8usEnabled() ? 'shared' : 'supabase-or-local';";
check(run($A, $sup) === 'supabase-or-local', 'con Supabase configurado no se usa el almacen compartido (comportamiento previo)');
check(run($A, "require '$A/user-state-store.php'; echo l8usEnabled() ? 'shared' : 'local';", false) === 'local', 'sin almacen ni Supabase: archivos locales como siempre');

// 8. store unreachable: reads absent / writes fail, no fatal
$down = "putenv('HASHCOD_STATE_DATABASE_URL=postgres://x:y@127.0.0.1:1/none'); require '$A/user-state-store.php'; echo var_export(l8usGet('texted','k'), true), '|', var_export(l8usPut('texted','k','v'), true), '|', var_export(l8usAppendLine('chatmsg','k','l'), true);";
check(run($A, $down, false) === 'NULL|false|false', 'almacen caido: lectura ausente y escritura falla sin romper');

foreach ($dirs as $d) shell_exec('rm -rf ' . escapeshellarg($d));
echo "OK user-state-shared: $n checks\n";
