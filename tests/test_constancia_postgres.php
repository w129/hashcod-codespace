<?php
/** Constancias on PostgreSQL: concurrent writers, append-only triggers, SQLite->PostgreSQL migration, configuration guards.
 *  Needs a THROWAWAY database (it is wiped):  CONSTANCIA_TEST_PG=postgres://user:pass@127.0.0.1:5432/db php tests/test_constancia_postgres.php */
require __DIR__ . '/fixtures/https-test.php'; hcodTestTls();   // HTTPS only, also in tests
$pgUrl = getenv('CONSTANCIA_TEST_PG');
if (!is_string($pgUrl) || $pgUrl === '') { echo "SKIP: set CONSTANCIA_TEST_PG\n"; exit(0); }
if (!extension_loaded('pdo_pgsql')) { echo "SKIP: pdo_pgsql not loaded\n"; exit(0); }
$root = dirname(__DIR__);
$tmp = sys_get_temp_dir() . '/constancia_pg_' . getmypid();
mkdir($tmp, 0700, true);
$seed = base64_encode(random_bytes(32));
foreach (['HASHCOD_SEAL_DATA_DIR' => "$tmp/data", 'HASHCOD_SEAL_DOMAIN' => 'hashcodcodespace.dev', 'HASHCOD_TSA2_URL' => 'off', 'HASHCOD_SEAL_KEY_ID' => 'key-2026-01', 'HASHCOD_SEAL_ED25519_SEED_B64' => $seed] as $k => $v) putenv("$k=$v");
require_once $root . '/constancia-lib.php';
require_once $root . '/constancia.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
function resetPg(string $url): void { $c = constanciaPgParse($url); (new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]))->exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;' . ($c['schema'] !== '' && $c['schema'] !== 'public' ? ' DROP SCHEMA IF EXISTS "' . $c['schema'] . '" CASCADE;' : '')); }   // with ?schema= (private schema, e.g. Supabase) that one is emptied too
resetPg($pgUrl);

// --- local TSA + full seal
$tsaDir = $tmp . '/tsa'; mkdir($tsaDir);
$sh = fn($cmd) => constanciaRun(['bash', '-c', $cmd])[0] === 0;
$ok = $sh("cd $tsaDir && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null"
    . " && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null"
    . " && printf 'extendedKeyUsage=critical,timeStamping\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial");
file_put_contents("$tsaDir/tsa.cnf", "[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = $tsaDir\nserial = \$dir/tsaserial\ncrypto_device = builtin\nsigner_cert = \$dir/tsa.crt\ncerts = \$dir/cacert.pem\nsigner_key = \$dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n");
$port = random_int(20000, 40000);
[$tsaUrl, $srv] = hcodHttpsServe(__DIR__ . '/fixtures/local-tsa.php', $tsaDir, ['TSA_DIR' => $tsaDir]);
usleep(700000);
check($ok, 'local test CA/TSA created');
putenv("HASHCOD_TSA_URL=$tsaUrl/");

$env = ['PATH' => getenv('PATH'), 'HASHCOD_SEAL_DATA_DIR' => "$tmp/data", 'HASHCOD_SEAL_DOMAIN' => 'hashcodcodespace.dev', 'HASHCOD_TSA2_URL' => 'off', 'HASHCOD_SEAL_KEY_ID' => 'key-2026-01',
    'HASHCOD_SEAL_ED25519_SEED_B64' => $seed, 'HASHCOD_TSA_URL' => "$tsaUrl/"];
function spawn(string $code, array $env, int $n): array {
    $ps = []; $fs = [];
    for ($i = 0; $i < $n; $i++) {
        $f = tempnam(sys_get_temp_dir(), 'pg'); file_put_contents($f, "<?php\n" . $code); $fs[] = $f;
        $ca = getenv('HASHCOD_TEST_TLS_DIR') . '/cert.pem';   // the workers reach the HTTPS test TSA too
        $ps[] = [proc_open(['php', '-d', "curl.cainfo=$ca", '-d', "openssl.cafile=$ca", $f], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, null, $env), $pipes];
    }
    $out = [];
    foreach ($ps as [$p, $pipes]) { $out[] = trim((string)stream_get_contents($pipes[1])); fclose($pipes[1]); proc_close($p); }
    foreach ($fs as $f) @unlink($f);
    return $out;
}
$lib = "require " . var_export($root . '/constancia-lib.php', true) . ";\n";
$valid = "['holderType'=>'persona_juridica','holderName'=>'Acme SRL','assetName'=>'Modelo X','assetType'=>'model','version'=>'1','aiUse'=>'assisted','visibility'=>'private','declaration'=>true,'digest'=>hash('sha512','asset')]";
$pgEnv = $env + ['HASHCOD_SEAL_DATABASE_URL' => $pgUrl];

// 1) many instances opening an EMPTY database at the same moment: schema creation is safe and idempotent
$res = spawn($lib . "try { constanciaDb(); echo 'ok'; } catch (Throwable \$e) { echo 'ERR ' . \$e->getMessage(); }", $pgEnv, 8);
check($res === array_fill(0, 8, 'ok'), '8 instances creating the schema at once: no errors');
putenv("HASHCOD_SEAL_DATABASE_URL=$pgUrl");
$pdo = constanciaDb();
check(constanciaIsPg($pdo) && $pdo->query("SELECT v FROM schema_meta WHERE k='constancia'")->fetchColumn() === '1', 'schema version recorded');

// 2) concurrent issuance: 6 instances x 3 certificates
$res = spawn($lib . "\$ok=[]; for (\$i=0;\$i<3;\$i++) { \$num=null; \$err=''; for (\$t=0;\$t<5 && \$num===null;\$t++) { try { \$num=constanciaSeal($valid)['number']; } catch (Throwable \$e) { \$err=\$e->getMessage(); } } \$ok[]=\$num??('ERR '.\$err); } echo json_encode(\$ok);", $pgEnv, 6);
$numbers = array_merge(...array_map(fn($j) => json_decode($j, true) ?: ['BAD:' . $j], $res));
sort($numbers);
$expected = array_map(fn($i) => sprintf('HC-%04d-%06d', (int)gmdate('Y'), $i), range(1, 18));
if ($numbers !== $expected) fwrite(STDERR, 'issuance ' . json_encode($res) . "\n");
check($numbers === $expected, 'concurrent issuance: 18 certificates, numbers unique and consecutive');
$ledger = $pdo->query('SELECT COUNT(*) c, MIN(seq) lo, MAX(seq) hi FROM ledger')->fetch();
check((int)$ledger['c'] === 18 && (int)$ledger['lo'] === 1 && (int)$ledger['hi'] === 18, 'ledger positions are contiguous (1..18), no gaps');
check(constanciaLedgerCheck($pdo) === null, 'the hash chain is intact after concurrent writers');
check((int)$pdo->query('SELECT COUNT(*) FROM ledger_anchors')->fetchColumn() >= 1, 'the public anchor was created');
$a = constanciaLedgerAnchorPublic($pdo);
check($a && constanciaLedgerAnchorVerify($a, constanciaDidDocument(), "$tsaDir/cacert.pem")['ok'], 'the anchor verifies offline against did.json and the TSA CA');

// 3) append-only is enforced by the DATABASE (not just by the application)
foreach (['ledger' => ["UPDATE ledger SET entry_json='{}' WHERE seq=1", 'DELETE FROM ledger WHERE seq=1', 'TRUNCATE ledger'],
          'ledger_anchors' => ["UPDATE ledger_anchors SET head_hash='x'", 'DELETE FROM ledger_anchors', 'TRUNCATE ledger_anchors']] as $table => $stmts) {
    foreach ($stmts as $sql) { try { $pdo->exec($sql); check(false, "$table: $sql rejected"); } catch (PDOException $e) { check(str_contains($e->getMessage(), 'append-only'), "$table: " . strtok($sql, ' ') . ' rejected by a trigger'); } }
}
check((int)$pdo->query('SELECT COUNT(*) FROM ledger')->fetchColumn() === 18, 'nothing was changed by the rejected statements');

// 4) binary data round-trips byte for byte
$row = constanciaRowByNumber($pdo, 'HC-' . gmdate('Y') . '-000001');
check($row && strlen($row['cod']) > 100 && constanciaReadCod($row['cod']) !== null && strlen($row['tsa_reply']) > 50, '.cod and timestamp token come back as the exact bytes');

// 5) SQLite -> PostgreSQL migration
$sqlite = "$tmp/old.sqlite";
$lenv = ['HASHCOD_SEAL_DB' => $sqlite] + $env;     // no HASHCOD_SEAL_DATABASE_URL: SQLite mode
$res = spawn($lib . "for (\$i=0;\$i<3;\$i++) constanciaSeal($valid); echo 'done';", $lenv, 1);
check($res === ['done'], 'a SQLite database with 3 certificates (and anchors) to migrate');
$lite = new PDO('sqlite:' . $sqlite, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
resetPg($pgUrl);
$mig = fn(string $extra = '', ?string $source = null) => (function () use ($root, $pgEnv, $sqlite, $extra, $source) {
    $cmd = 'php ' . escapeshellarg($root . '/scripts/constancia-migrate-to-postgres.php') . ' --source ' . escapeshellarg($source ?? $sqlite) . ' ' . $extra . ' 2>&1';
    $o = []; $code = 0; exec('env ' . implode(' ', array_map(fn($k, $v) => $k . '=' . escapeshellarg($v), array_keys($pgEnv), $pgEnv)) . ' ' . $cmd, $o, $code); return [$code, implode("\n", $o)];
})();
[$code, $out] = $mig('--dry-run'); check($code === 0 && str_contains($out, '"dryRun":true'), 'dry run reports counts');
$pdo = constanciaDb(); check((int)$pdo->query('SELECT COUNT(*) FROM ledger')->fetchColumn() === 0, 'dry run wrote nothing');
[$code, $out] = $mig(); check($code === 0 && str_contains($out, '"migrated":true') && str_contains($out, '"chainOk":true'), 'migration succeeds and verifies the hash chain');
$pdo = constanciaDb();
check((int)$pdo->query('SELECT COUNT(*) FROM constancias')->fetchColumn() === 3 && constanciaLedgerCheck($pdo) === null, 'all certificates and the whole ledger arrived');
$same = true;
foreach ($lite->query('SELECT * FROM constancias ORDER BY seq') as $r) { $p = constanciaRowByNumber($pdo, $r['number']); foreach (['fingerprint', 'cod', 'tsa_reply', 'credential_json', 'ledger_hash', 'status'] as $c) if ($p[$c] !== $r[$c]) $same = false; }
check($same, 'fingerprints, .cod and timestamp tokens are byte-identical after migration');
$anchorsOld = (int)$lite->query('SELECT COUNT(*) FROM ledger_anchors')->fetchColumn();
check((int)$pdo->query('SELECT COUNT(*) FROM ledger_anchors')->fetchColumn() === $anchorsOld, 'public anchors migrated');
$res = spawn($lib . "echo constanciaSeal($valid)['number'];", $pgEnv, 1);
check($res === [sprintf('HC-%04d-%06d', (int)gmdate('Y'), 4)], 'numbering continues after the migrated certificates');
[$code, $out] = $mig(); check($code === 1 && str_contains($out, 'ya tiene filas'), 'running it again is refused (never merges evidence)');

$bad = "$tmp/tampered.sqlite"; copy($sqlite, $bad);
$tp = new PDO('sqlite:' . $bad, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]); $tp->exec('DROP TRIGGER ledger_no_update'); $tp->exec("UPDATE ledger SET entry_json='{\"event\":\"x\"}' WHERE seq=1");
resetPg($pgUrl);
[$code, $out] = $mig('', $bad); check($code === 1 && str_contains($out, 'cadena de hashes') , 'a tampered source ledger is not migrated');
check((int)constanciaDb()->query('SELECT COUNT(*) FROM ledger')->fetchColumn() === 0, 'nothing was written from the tampered source');

// 6) configuration guards
check(constanciaDbUrl() === $pgUrl, 'HASHCOD_SEAL_DATABASE_URL selects PostgreSQL');
putenv('HASHCOD_SEAL_DATABASE_URL'); putenv('DATABASE_URL=' . $pgUrl);
check(constanciaDbUrl() === '', 'a generic DATABASE_URL is ignored on purpose');
putenv('DATABASE_URL');
foreach (['mysql://x/y', 'postgres://host', 'postgres://host/', 'not a url'] as $u) { try { constanciaPgParse($u); check(false, "invalid URL refused: $u"); } catch (RuntimeException $e) { check($e->getMessage() === 'seal_db_url_invalid', "invalid URL refused: $u"); } }
$p = constanciaPgParse('postgres://us%40er:p%3Ass@db.internal:6543/hash%20db?sslmode=require');
check($p['user'] === 'us@er' && $p['pass'] === 'p:ss' && str_contains($p['dsn'], 'host=db.internal') && str_contains($p['dsn'], 'port=6543') && str_contains($p['dsn'], 'dbname=hash db') && str_contains($p['dsn'], 'sslmode=require'), 'URL parsing (encoded credentials, port, ssl mode)');
$noExt = trim((string)shell_exec('php -n -r ' . escapeshellarg('require ' . var_export($root . '/constancia-db.php', true) . '; try { constanciaOpenPg("postgres://u:p@127.0.0.1/db"); } catch (Throwable $e) { echo $e->getMessage(); }') . ' 2>&1'));
check($noExt === 'seal_db_pdo_pgsql_missing', 'without pdo_pgsql the database refuses to open (no silent fallback to SQLite)');

hcodHttpsStop($srv);
shell_exec('rm -rf ' . escapeshellarg($tmp));
resetPg($pgUrl);
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
