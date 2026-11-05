<?php
/** OpenTimestamps anchoring: proof format (magic, SHA-256 of the exact JSON-LD bytes, one fork per extra calendar),
 *  calendar configuration, storage. With OTS_BIN=/path/to/ots the official client also parses the proof. */
$tmp = sys_get_temp_dir() . '/constancia_ots_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-ots.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// configuration
putenv('HASHCOD_OTS_CALENDARS'); putenv('APP_ENV=production');
check(constanciaOtsCalendars() === [], 'under the CLI nothing is sent unless calendars are configured');
putenv('HASHCOD_OTS_CALENDARS=off');
check(constanciaOtsCalendars() === [], '"off" disables anchoring');
putenv('HASHCOD_OTS_CALENDARS=https://a.example,http://127.0.0.1:9,ftp://x');
check(constanciaOtsCalendars() === ['https://a.example'], 'only https calendars outside tests');

// a constancia with a signed credential inside its .cod
$pdo = constanciaDb();
$credential = '{"@context":["https://www.w3.org/ns/credentials/v2"],"credentialSubject":{"constancia":"HC-2026-000001"},"proof":{"type":"DataIntegrityProof"}}';
$cod = constanciaBuildCod(['credential.json' => $credential, 'receipt.json' => '{}']);
$pdo->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    ->execute(['HC-2026-000001', 'urn:x', 'persona_fisica', 'Ana', 'a', 'output', '1', 'none', 'public', '00', $credential, '00', 'x', '2026-11-05T00:00:00Z', '[]', '00', 't', '00', constanciaBlobIn($pdo, $cod), 'vigente', time()]);

// two local calendars
$ports = [random_int(46000, 47000), random_int(47001, 48000)]; $srv = [];
foreach ($ports as $p) $srv[] = proc_open(['php', '-S', "127.0.0.1:$p", __DIR__ . '/fixtures/ots-calendar.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pp);
usleep(600000);
putenv('APP_ENV=test'); putenv('HASHCOD_OTS_CALENDARS=' . implode(',', array_map(fn($p) => "http://127.0.0.1:$p", $ports)));
check(constanciaOtsStamp($pdo, 'HC-2026-000001') === 2, 'both calendars answered');
$proof = constanciaOtsProof($pdo, 'HC-2026-000001');
$bin = $proof['proof'];
check(str_starts_with($bin, CONSTANCIA_OTS_MAGIC . "\x01\x08"), 'proof header: magic, version 1, SHA-256 file hash');
check(substr($bin, strlen(CONSTANCIA_OTS_MAGIC) + 2, 32) === hash('sha256', $credential, true) && $proof['sha256'] === hash('sha256', $credential), 'the digest is the SHA-256 of the exact JSON-LD bytes');
check($bin[strlen(CONSTANCIA_OTS_MAGIC) + 34] === "\xff" && substr_count($bin, "\x83\xdf\xe3\x0d\x2e\xf9\x0c\x8e") === 2, 'one fork and a pending attestation per calendar');
check($proof['status'] === 'pending' && json_decode($proof['calendars'], true) === array_map(fn($p) => "http://127.0.0.1:$p", $ports), 'stored as pending with the calendars that answered');
check(constanciaOtsStamp($pdo, 'HC-2026-999999') === 0 && constanciaOtsProof($pdo, 'HC-2026-999999') === null, 'unknown constancia: nothing stored');

if ($ots = getenv('OTS_BIN')) {
    file_put_contents("$tmp/c.jsonld", $credential); file_put_contents("$tmp/c.jsonld.ots", $bin);
    exec(escapeshellarg($ots) . ' info ' . escapeshellarg("$tmp/c.jsonld.ots") . ' 2>&1', $info, $rc);
    check($rc === 0 && str_contains(implode("\n", $info), hash('sha256', $credential)) && substr_count(implode("\n", $info), 'PendingAttestation') === 2, 'the official OpenTimestamps client parses the proof');
} else echo "  [SKIP] official client (set OTS_BIN=/path/to/ots)\n";

foreach ($srv as $s) proc_terminate($s);
exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
