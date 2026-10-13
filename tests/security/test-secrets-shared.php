<?php
// Runtime-generated secrets with several instances (vault.enc is per instance): with the shared store every instance uses the same value.
// Each "instance" is a separate PHP process running from its OWN copy of the code (own data_storage / own local vault.enc).
// Needs a throwaway PostgreSQL: CONSTANCIA_TEST_PG=postgres://user:pass@127.0.0.1:5432/db php tests/security/test-secrets-shared.php
$pgUrl = getenv('CONSTANCIA_TEST_PG');
if (!is_string($pgUrl) || $pgUrl === '' || !extension_loaded('pdo_pgsql')) { echo "SKIP: set CONSTANCIA_TEST_PG (and pdo_pgsql)\n"; exit(0); }
$root = dirname(__DIR__, 2); $n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
require_once $root . '/constancia-db.php';
$c = constanciaPgParse($pgUrl); (new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]))->exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public');

$dirs = [];
function instanceDir(): string {   // a replica = its own copy of the code and its own data_storage
    global $root, $dirs; $d = sys_get_temp_dir() . '/l8-inst-' . bin2hex(random_bytes(4)); mkdir($d, 0700, true);
    foreach (['secrets.php', 'supabase.php', 'cache.php', 'shared-state.php', 'shared-kv.php', 'constancia-db.php'] as $f) copy("$root/$f", "$d/$f");
    return $dirs[] = $d;
}
function run(string $dir, string $code, array $env): string {
    $e = ''; foreach ($env as $k => $v) $e .= $k . '=' . escapeshellarg($v) . ' ';
    return trim((string)shell_exec("env -i PATH=" . escapeshellarg(getenv('PATH')) . " $e php -r " . escapeshellarg("require '$dir/secrets.php'; $code") . ' 2>/dev/null'));
}
$base = ['L8_VAULT_MASTER_KEY' => 'shared-master-key-for-tests'];
$shared = $base + ['HASHCOD_STATE_DATABASE_URL' => $pgUrl];
$ensure = "echo secretEnsure('L8_ACCESS_GATE_COOKIE_SECRET', fn()=>bin2hex(random_bytes(16)));";

// control: without the shared store each instance invents its own secret (the problem)
[$a, $b] = [instanceDir(), instanceDir()];
$x = run($a, $ensure, $base); $y = run($b, $ensure, $base);
check($x !== '' && $y !== '' && $x !== $y, 'control sin almacen: cada instancia genera un secreto distinto');
check(run($a, $ensure, $base) === $x, 'control: una instancia es estable consigo misma');

// with the shared store: same value everywhere, 6 instances racing for the first write
$dirsRace = array_map(fn() => instanceDir(), range(1, 6)); $procs = []; $pipes = [];
foreach ($dirsRace as $i => $d) {
    $pipes[$i] = [];
    $procs[$i] = proc_open(['env', '-i', 'PATH=' . getenv('PATH'), 'L8_VAULT_MASTER_KEY=' . $base['L8_VAULT_MASTER_KEY'], 'HASHCOD_STATE_DATABASE_URL=' . $pgUrl, 'php', '-r', "require '$d/secrets.php'; " . str_replace('L8_ACCESS_GATE_COOKIE_SECRET', 'HASHCOD_PQC_ACTION_HMAC_SECRET', $ensure)], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes[$i]);
}
$vals = []; foreach ($procs as $i => $pr) { $vals[] = trim(stream_get_contents($pipes[$i][1])); proc_close($pr); }
check(count(array_unique($vals)) === 1 && strlen($vals[0]) === 32, '6 instancias compitiendo: todas terminan con el mismo secreto');
$late = instanceDir(); check(run($late, "echo secretGet('HASHCOD_PQC_ACTION_HMAC_SECRET','');", $shared) === $vals[0], 'una instancia nueva lee el mismo secreto');

// stored encrypted, not in clear
$pdo = new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$raw = (string)$pdo->query("SELECT v FROM hc_kv WHERE ns='vault' ORDER BY updated_at LIMIT 1")->fetchColumn();
check(strpos($raw, 'l8e1:') === 0 && strpos($raw, $vals[0]) === false, 'en la base el secreto va cifrado (l8e1), no en claro');
check(run(instanceDir(), "echo secretGet('HASHCOD_PQC_ACTION_HMAC_SECRET','');", ['L8_VAULT_MASTER_KEY' => 'otra-clave', 'HASHCOD_STATE_DATABASE_URL' => $pgUrl]) === '', 'con otra clave maestra no se puede leer');

// migration: an instance that already had a local secret promotes it; a new replica adopts it (nothing already signed is invalidated)
$old = instanceDir(); $mine = run($old, "echo secretEnsure('L8_COUPON_X_TEST', fn()=>'x');", $base);   // not a shared name: stays local (unchanged behaviour)
check($mine === 'x', 'secretos no incluidos en la lista siguen locales');
$m1 = instanceDir(); run($m1, "secretPutVault('L8_ACCESS_GATE_COOKIE_SECRET', 'legacy-local-value');", $base);
$localVal = run($m1, "echo secretGet('L8_ACCESS_GATE_COOKIE_SECRET','');", $base);
check($localVal === 'legacy-local-value', 'previo: valor local antiguo');
check(run($m1, "echo secretGet('L8_ACCESS_GATE_COOKIE_SECRET','');", $shared) === 'legacy-local-value', 'migracion: el valor local existente se promociona al almacen');
check(run(instanceDir(), "echo secretGet('L8_ACCESS_GATE_COOKIE_SECRET','');", $shared) === 'legacy-local-value', 'migracion: una replica nueva adopta ese valor');

// the environment variable always wins
check(run(instanceDir(), "echo secretGet('L8_ACCESS_GATE_COOKIE_SECRET','');", $shared + ['L8_ACCESS_GATE_COOKIE_SECRET' => 'from-env']) === 'from-env', 'la variable de entorno tiene prioridad');

// store unreachable: falls back to the local vault, no crash
$down = ['HASHCOD_STATE_DATABASE_URL' => 'postgres://x:y@127.0.0.1:1/none'] + $base;
check(run(instanceDir(), "echo strlen(secretEnsure('L8_ACCESS_GATE_COOKIE_SECRET', fn()=>bin2hex(random_bytes(16))));", $down) === '32', 'almacen caido: usa la boveda local sin romper');

// the keypair is ONE entry: concurrent writers can never leave a mixed pk/sk
$kp = fn($i) => "echo secretsSharedInsertOnce('PQC_ACTION_KEYPAIR', json_encode(['pk'=>'PK$i','sk'=>'SK$i']));";
$procs = []; $pipes = [];
for ($i = 0; $i < 6; $i++) { $d = instanceDir(); $pipes[$i] = []; $procs[$i] = proc_open(['env', '-i', 'PATH=' . getenv('PATH'), 'L8_VAULT_MASTER_KEY=' . $base['L8_VAULT_MASTER_KEY'], 'HASHCOD_STATE_DATABASE_URL=' . $pgUrl, 'php', '-r', "require '$d/secrets.php'; " . $kp($i)], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes[$i]); }
$out = []; foreach ($procs as $i => $pr) { $out[] = trim(stream_get_contents($pipes[$i][1])); proc_close($pr); }
$decoded = array_map(fn($o) => json_decode($o, true), $out);
check(count(array_unique($out)) === 1 && preg_match('/^PK(\d)$/', $decoded[0]['pk'], $m1m) && $decoded[0]['sk'] === 'SK' . $m1m[1], 'par de claves: todos ven el MISMO par completo (nunca pk de uno y sk de otro)');

// static wiring
$pq = file_get_contents($root . '/pqc-actions-lib.php');
check(strpos($pq, "secretsSharedInsertOnce('PQC_ACTION_KEYPAIR'") !== false && strpos($pq, 'return null;   // shared store unreachable') !== false, 'pqc-actions usa el par compartido y no entrega un par que nadie mas vea');

foreach ($dirs as $d) shell_exec('rm -rf ' . escapeshellarg($d));
echo "OK secrets-shared: $n checks\n";
