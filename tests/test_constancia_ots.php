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
mkdir("$tmp/state");
foreach ($ports as $p) $srv[] = proc_open(['php', '-S', "127.0.0.1:$p", __DIR__ . '/fixtures/ots-calendar.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pp, null, ['OTS_STATE' => "$tmp/state", 'PATH' => getenv('PATH')]);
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

// parser round trip on the stored proof
$head = strlen(CONSTANCIA_OTS_MAGIC) + 2;
$tree = constanciaOtsParse(new ConstanciaOtsReader(substr($bin, $head + 32)), substr($bin, $head, 32));
check(substr($bin, 0, $head + 32) . constanciaOtsSerialize($tree) === $bin, 'parse + serialize gives back the exact proof bytes');
try { constanciaOtsParse(new ConstanciaOtsReader("\xf0\x05ab"), 'x'); check(false, 'truncated proof refused'); } catch (RuntimeException) { check(true, 'truncated proof refused'); }

// upgrade: not in a block yet -> still pending; one calendar confirms -> complete with its height
check(constanciaOtsUpgrade($pdo, 'HC-2026-000001') === null && constanciaOtsProof($pdo, 'HC-2026-000001')['status'] === 'pending', 'while Bitcoin has not confirmed, the proof stays pending');
file_put_contents("$tmp/state/{$ports[1]}.height", '871234');
check(constanciaOtsUpgrade($pdo, 'HC-2026-000001') === 871234, 'a calendar confirmation upgrades the proof (block 871234)');
$up = constanciaOtsProof($pdo, 'HC-2026-000001');
check($up['status'] === 'complete' && (int)$up['bitcoin_height'] === 871234 && strlen($up['proof']) > strlen($bin), 'stored as complete with the block height');
check(substr_count($up['proof'], CONSTANCIA_OTS_BITCOIN) === 1 && substr_count($up['proof'], CONSTANCIA_OTS_PENDING) === 2, 'Bitcoin attestation merged next to the pending ones (as the official client does)');
$calls = 0;
check(constanciaOtsUpgrade($pdo, 'HC-2026-000001', function () use (&$calls) { $calls++; return null; }) === 871234 && $calls === 0, 'a complete proof is not fetched again');
// a proof pointing at an untrusted calendar is never contacted
$evil = constanciaOtsBuild(hash('sha256', 'x', true), ["\xf0\x01a\x08\x00" . CONSTANCIA_OTS_PENDING . constanciaOtsVarbytes(constanciaOtsVarbytes('http://169.254.169.254'))]);
$pdo->prepare("INSERT INTO ots_proofs (number, sha256, proof_b64, calendars, status, created_at, updated_at) VALUES ('HC-2026-000077', '00', ?, '[]', 'pending', 0, 0)")->execute([base64_encode($evil)]);
$asked = [];
constanciaOtsUpgrade($pdo, 'HC-2026-000077', function ($u) use (&$asked) { $asked[] = $u; return null; });
check($asked === [], 'URIs inside a proof are not trusted: only known calendars are contacted');

if ($ots = getenv('OTS_BIN')) {
    file_put_contents("$tmp/up.jsonld", $credential); file_put_contents("$tmp/up.jsonld.ots", $up['proof']);
    exec(escapeshellarg($ots) . ' info ' . escapeshellarg("$tmp/up.jsonld.ots") . ' 2>&1', $upInfo, $rc2);
    check($rc2 === 0 && str_contains(implode("\n", $upInfo), 'BitcoinBlockHeaderAttestation(871234)'), 'the official client reads the upgraded proof with the Bitcoin attestation');
}
if ($ots = getenv('OTS_BIN')) {
    file_put_contents("$tmp/c.jsonld", $credential); file_put_contents("$tmp/c.jsonld.ots", $bin);
    exec(escapeshellarg($ots) . ' info ' . escapeshellarg("$tmp/c.jsonld.ots") . ' 2>&1', $info, $rc);
    check($rc === 0 && str_contains(implode("\n", $info), hash('sha256', $credential)) && substr_count(implode("\n", $info), 'PendingAttestation') === 2, 'the official OpenTimestamps client parses the proof');
} else echo "  [SKIP] official client (set OTS_BIN=/path/to/ots)\n";

foreach ($srv as $s) proc_terminate($s);
exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
