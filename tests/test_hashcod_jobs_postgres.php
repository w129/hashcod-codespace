<?php
/**
 * C# OpenTimestamps job (hashcod-jobs ots-maintenance) end to end on PostgreSQL, against local HTTPS calendars: it anchors the
 * constancias PHP left without a proof, writes the rows exactly as PHP writes them, and its upgrade gives the same bytes as
 * constanciaOtsUpgrade. The target database is WIPED.
 *   CONSTANCIA_TEST_PG=postgres://postgres:postgres@127.0.0.1:5432/postgres HASHCOD_JOBS_BIN=… php tests/test_hashcod_jobs_postgres.php
 */
require __DIR__ . '/fixtures/https-test.php'; $tls = hcodTestTls();
$bin = getenv('HASHCOD_JOBS_BIN') ?: __DIR__ . '/../hashcod-jobs/out/hashcod-jobs';
if (!is_executable($bin)) { fwrite(STDERR, "hashcod-jobs binary not found (HASHCOD_JOBS_BIN)\n"); exit(2); }
if (!getenv('CONSTANCIA_TEST_PG')) { echo "  [SKIP] set CONSTANCIA_TEST_PG to a throwaway PostgreSQL database\n"; exit(0); }
$tmp = sys_get_temp_dir() . '/hcjobs_pg_' . getmypid();
mkdir("$tmp/state", 0700, true);
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-ots.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

/** Runs the C# job; returns its JSON summary. */
function jobs(array $env, string ...$args): array {
    global $bin, $tls;
    $base = ['PATH' => getenv('PATH'), 'HOME' => sys_get_temp_dir(), 'SSL_CERT_FILE' => "$tls/cert.pem", 'NO_PROXY' => '127.0.0.1,localhost', 'no_proxy' => '127.0.0.1,localhost'];
    $p = proc_open(array_merge([$bin], $args), [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, null, $env + $base);
    $out = stream_get_contents($pipes[1]); $err = stream_get_contents($pipes[2]);
    proc_close($p);
    if (trim($err) !== '') echo "    (stderr) " . trim($err) . "\n";
    return json_decode(trim((string)$out), true) ?? ['raw' => $out];
}

$pdo = constanciaDb();
check(constanciaIsPg($pdo), 'the ledger is on PostgreSQL');
$insert = function (string $number, string $credential) use ($pdo) {
    $cod = constanciaBuildCod(['credential.json' => $credential, 'receipt.json' => '{}']);
    $pdo->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        ->execute([$number, (int)substr($number, -6), 'urn:x', 'persona_fisica', 'Ana', 'a', 'output', '1', 'none', 'public', '00', $credential, '00', constanciaBlobIn($pdo, 'x'), '2026-11-05T00:00:00Z', '[]', '00', 't', '00', constanciaBlobIn($pdo, $cod), 'vigente', time()]);
};
$creds = [];
foreach (['HC-2026-000001', 'HC-2026-000002', 'HC-2026-000003'] as $i => $n) { $creds[$n] = '{"credentialSubject":{"constancia":"' . $n . '"},"n":' . $i . '}'; $insert($n, $creds[$n]); }
constanciaOtsSchema($pdo);
// HC-2026-000003 already has a proof that only points at an unknown calendar: it must never be contacted and stays pending
$evil = constanciaOtsBuild(hash('sha256', $creds['HC-2026-000003'], true), ["\xf0\x01a\x08\x00" . CONSTANCIA_OTS_PENDING . constanciaOtsVarbytes(constanciaOtsVarbytes('https://169.254.169.254'))]);
$pdo->prepare("INSERT INTO ots_proofs (number, sha256, proof_b64, calendars, status, created_at, updated_at) VALUES ('HC-2026-000003', '00', ?, '[]', 'pending', 0, 0)")->execute([base64_encode($evil)]);

$calendars = []; $ports = []; $srv = [];
for ($i = 0; $i < 2; $i++) { [$url, $srv[]] = hcodHttpsServe(__DIR__ . '/fixtures/ots-calendar.php', __DIR__ . '/fixtures', ['OTS_STATE' => "$tmp/state"]); $calendars[] = $url; $ports[] = (int)parse_url($url, PHP_URL_PORT); }
putenv('APP_ENV=test'); putenv('HASHCOD_OTS_CALENDARS=' . implode(',', $calendars));
$env = ['HASHCOD_SEAL_DATABASE_URL' => getenv('HASHCOD_SEAL_DATABASE_URL'), 'HASHCOD_OTS_CALENDARS' => implode(',', $calendars)];

check(jobs(['HASHCOD_OTS_CALENDARS' => 'off'], 'ots-maintenance') === ['ok' => true, 'skipped' => 'no_postgres'], 'without PostgreSQL the job leaves everything to PHP');
check(jobs($env + ['HASHCOD_MAINTENANCE' => 'off'], 'ots-maintenance') === ['ok' => true, 'skipped' => 'maintenance_off'], 'HASHCOD_MAINTENANCE=off stops it too');

$run = jobs($env, 'ots-maintenance');
check(($run['ok'] ?? false) === true && ($run['otsStamped'] ?? null) === 2 && ($run['otsConfirmed'] ?? null) === 0, 'first run anchors the two constancias without a proof (' . json_encode($run) . ')');
check(jobs($env, 'ots-maintenance') === ['ok' => true, 'skipped' => 'not_due'], 'a second run right away finds its slot taken');
foreach (['HC-2026-000001', 'HC-2026-000002'] as $n) {
    $p = constanciaOtsProof($pdo, $n);
    $bin2 = $p['proof'] ?? '';
    $head = strlen(CONSTANCIA_OTS_MAGIC) + 2;
    check($p && str_starts_with($bin2, CONSTANCIA_OTS_MAGIC . "\x01\x08") && substr($bin2, $head, 32) === hash('sha256', $creds[$n], true) && $p['sha256'] === hash('sha256', $creds[$n]),
        "$n: header and digest of the exact JSON-LD bytes");
    check($bin2[$head + 32] === "\xff" && substr_count($bin2, CONSTANCIA_OTS_PENDING) === 2, "$n: one fork and a pending attestation per calendar");
    check($p['status'] === 'pending' && $p['calendars'] === json_encode($calendars) && (int)$p['created_at'] === (int)$p['updated_at'], "$n: stored as PHP stores it (calendars " . $p['calendars'] . ')');
    $tree = constanciaOtsParse(new ConstanciaOtsReader(substr($bin2, $head + 32)), substr($bin2, $head, 32));
    check(substr($bin2, 0, $head + 32) . constanciaOtsSerialize($tree) === $bin2, "$n: PHP reads the proof back byte for byte");
}

// Bitcoin confirms on the second calendar: C# upgrades; PHP upgrading a copy of the same proof must give the same bytes
file_put_contents("$tmp/state/{$ports[1]}.height", '871234');
$before = constanciaOtsProof($pdo, 'HC-2026-000001')['proof'];
$pdo->exec("UPDATE ots_proofs SET updated_at = 0");
$run = jobs($env, 'ots-maintenance', '--force');
check(($run['otsConfirmed'] ?? null) === 2 && ($run['otsStamped'] ?? null) === 0, 'the forced run confirms both proofs (' . json_encode($run) . ')');
$csharp = constanciaOtsProof($pdo, 'HC-2026-000001');
$pdo->prepare("INSERT INTO ots_proofs (number, sha256, proof_b64, calendars, status, created_at, updated_at) VALUES ('HC-2026-900001', '00', ?, '[]', 'pending', 0, 0)")->execute([base64_encode($before)]);
$phpHeight = constanciaOtsUpgrade($pdo, 'HC-2026-900001');
$php = constanciaOtsProof($pdo, 'HC-2026-900001');
check($csharp['status'] === 'complete' && (int)$csharp['bitcoin_height'] === 871234 && $phpHeight === 871234, 'complete at block 871234, as PHP');
check($csharp['proof'] === $php['proof'], 'the upgraded proof is byte for byte the one PHP writes');
$evilRow = constanciaOtsProof($pdo, 'HC-2026-000003');
check($evilRow['status'] === 'pending' && (int)$evilRow['updated_at'] > 0 && $evilRow['proof'] === $evil, 'a proof that names an unknown calendar stays pending, untouched (only its check time moves)');
if ($ots = getenv('OTS_BIN')) {
    file_put_contents("$tmp/c.jsonld", $creds['HC-2026-000001']); file_put_contents("$tmp/c.jsonld.ots", $csharp['proof']);
    exec(escapeshellarg($ots) . ' info ' . escapeshellarg("$tmp/c.jsonld.ots") . ' 2>&1', $info, $rc);
    check($rc === 0 && str_contains(implode("\n", $info), 'BitcoinBlockHeaderAttestation(871234)'), 'the official OpenTimestamps client reads the proof C# upgraded');
} else echo "  [SKIP] official client (set OTS_BIN=/path/to/ots)\n";

foreach ($srv as $s) hcodHttpsStop($s);
exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
