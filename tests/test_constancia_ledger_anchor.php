<?php
/** Public anchoring of the ledger: signed head + RFC 3161 tokens, offline verification, tamper detection, idempotence. */
$tmp = sys_get_temp_dir() . '/constancia_test_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
require __DIR__ . '/fixtures/constancia-test-db.php';
putenv('HASHCOD_SEAL_DOMAIN=hashcodcodespace.dev');
putenv('HASHCOD_TSA2_URL=off');
putenv('HASHCOD_SEAL_KEY_ID=key-2026-01');
putenv('HASHCOD_SEAL_ED25519_SEED_B64=' . base64_encode(random_bytes(32)));
require_once __DIR__ . '/../constancia-lib.php';
require_once __DIR__ . '/../constancia-ledger-anchor.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
$f = fn($c) => hash('sha512', $c);
// --- local TSA + full seal
$tsaDir = $tmp . '/tsa'; mkdir($tsaDir);
$sh = fn($cmd) => constanciaRun(['bash', '-c', $cmd])[0] === 0;
$ok = $sh("cd $tsaDir && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null"
    . " && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null"
    . " && printf 'extendedKeyUsage=critical,timeStamping\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial");
file_put_contents("$tsaDir/tsa.cnf", "[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = $tsaDir\nserial = \$dir/tsaserial\ncrypto_device = builtin\nsigner_cert = \$dir/tsa.crt\ncerts = \$dir/cacert.pem\nsigner_key = \$dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n");
$port = random_int(20000, 40000);
$srv = proc_open(['php', '-S', "127.0.0.1:$port", __DIR__ . '/fixtures/local-tsa.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pp, null, ['TSA_DIR' => $tsaDir, 'PATH' => getenv('PATH')]);
usleep(700000);
check($ok, 'local test CA/TSA created');
putenv("HASHCOD_TSA_URL=http://127.0.0.1:$port/");

$valid = ['holderType' => 'persona_juridica', 'holderName' => 'Acme SRL', 'taxId' => '1-31-12345-6', 'holderDid' => 'did:web:acme.example', 'assetName' => 'Modelo X', 'assetType' => 'model', 'version' => '1',
    'description' => 'Pruebas', 'aiUse' => 'assisted', 'visibility' => 'private', 'license' => 'MIT', 'declaration' => true, 'digest' => $f('asset-bytes')];
$pdo = constanciaDb();
check(constanciaLedgerAnchor($pdo) === null && constanciaLedgerAnchorPublic($pdo) === null, 'empty ledger: nothing to anchor');
constanciaSeal($valid); constanciaSeal($valid);
$ca = "$tsaDir/cacert.pem";
$did = constanciaDidDocument();

$a1 = constanciaLedgerAnchor($pdo);
check($a1 !== null && (int)$a1['ledger_seq'] === 2, 'head anchored at ledger position 2');
check((int)$pdo->query('SELECT COUNT(*) FROM ledger_anchors')->fetchColumn() === 2, 'every issuance anchored the new head automatically (positions 1 and 2)');
check(constanciaLedgerAnchor($pdo)['id'] === $a1['id'] && (int)$pdo->query('SELECT COUNT(*) FROM ledger_anchors')->fetchColumn() === 2, 'same position is anchored only once (idempotent)');
$pub = constanciaLedgerAnchorPublic($pdo);
$json = json_encode($pub);
check(!str_contains($json, 'Acme') && !str_contains($json, '1-31-12345-6') && !str_contains($json, 'HC-'), 'public head leaks no holder, tax id or constancia numbers');
$v = constanciaLedgerAnchorVerify($pub, $did, $ca);
check($v['ok'] && $v['checks']['signature'] && $v['checks']['fingerprint'] && $v['checks']['tsa_primary'], 'signature, fingerprint and TSA token verify offline (CA chain)');
check(str_starts_with($v['checks']['tsa_primary_time'], gmdate('Y-m-d')), 'TSA time is reported');
check(!constanciaLedgerAnchorVerify($pub, $did, null)['ok'], 'without the TSA CA the timestamp is not accepted as chained');

$bad = $pub; $bad['head']['ledger']['count'] = 99;
check(!constanciaLedgerAnchorVerify($bad, $did, $ca)['ok'] && !constanciaLedgerAnchorVerify($bad, $did, $ca)['checks']['signature'], 'edited head fails the signature');
$bad = $pub; $bad['fingerprint'] = str_repeat('a', 128);
check(!constanciaLedgerAnchorVerify($bad, $did, $ca)['ok'], 'wrong fingerprint is rejected');
$bad = $pub; $bad['timestampTokens'] = ['primary' => base64_encode('junk')];
check(!constanciaLedgerAnchorVerify($bad, $did, $ca)['ok'], 'garbage timestamp token is rejected');
$other = ['verificationMethod' => []] + $did; $other['verificationMethod'] = [];
check(!constanciaLedgerAnchorVerify($pub, $other, $ca)['checks']['signature'], 'a DID without the signing key cannot verify');

check(constanciaLedgerContainsHead($pdo, $pub['head']), 'auditor copy of the ledger contains the published head');
constanciaSeal($valid);
check(constanciaLedgerContainsHead($pdo, $pub['head']), 'a later ledger still contains the older head');
$a2 = constanciaLedgerAnchor($pdo);
check((int)$a2['ledger_seq'] === 3 && (int)$a2['id'] > (int)$a1['id'], 'a new ledger position gets a new anchor');
$forged = $pub['head']; $forged['ledger']['headHash'] = str_repeat('f', 64);
check(!constanciaLedgerContainsHead($pdo, $forged), 'a head the ledger does not contain is rejected');

try { $pdo->exec("UPDATE ledger_anchors SET head_hash='x'"); check(false, 'anchors are append-only'); } catch (Throwable) { check(true, 'anchors cannot be updated'); }
try { $pdo->exec('DELETE FROM ledger_anchors'); check(false, 'anchors are append-only'); } catch (Throwable) { check(true, 'anchors cannot be deleted'); }


// CLI verifier: the published JSON + did.json + CA bundle + an auditor's ledger copy are enough, no access to the issuer.
$pub = constanciaLedgerAnchorPublic($pdo);
$anchorFile = "$tmp/anchor.json"; $didFile = "$tmp/did.json";
file_put_contents($anchorFile, json_encode($pub)); file_put_contents($didFile, json_encode($did));
$cli = fn(string $a) => constanciaRun(['bash', '-c', 'php ' . escapeshellarg(__DIR__ . '/../scripts/ledger-anchor.php') . ' --verify ' . $a . ' 2>&1'])[0];
check($cli(escapeshellarg($anchorFile) . ' --did ' . escapeshellarg($didFile) . ' --ca ' . escapeshellarg($ca) . ' --ledger ' . escapeshellarg(constanciaDbUrl() !== '' ? constanciaDbUrl() : "$tmp/db.sqlite")) === 0, 'CLI verifies the published anchor offline, including the ledger copy');
$tampered = $pub; $tampered['head']['ledger']['seq'] = 1;
file_put_contents($anchorFile, json_encode($tampered));
check($cli(escapeshellarg($anchorFile) . ' --did ' . escapeshellarg($didFile) . ' --ca ' . escapeshellarg($ca)) === 1, 'CLI exits 1 for a tampered anchor');
check($cli(escapeshellarg($anchorFile)) === 2, 'CLI exits 2 without did.json');

$pdo->exec("INSERT INTO ledger (" . (constanciaIsPg($pdo) ? 'seq, ' : '') . "entry_json, prev_hash, entry_hash, created_at) VALUES (" . (constanciaIsPg($pdo) ? '(SELECT MAX(seq)+1 FROM ledger), ' : '') . "'{}', '" . $pdo->query('SELECT entry_hash FROM ledger ORDER BY seq DESC LIMIT 1')->fetchColumn() . "', 'x', 1)");
putenv('HASHCOD_TSA_URL=http://127.0.0.1:1/');
$before = (int)$pdo->query('SELECT COUNT(*) FROM ledger_anchors')->fetchColumn();
constanciaLedgerAnchorQuietly($pdo);
check((int)$pdo->query('SELECT COUNT(*) FROM ledger_anchors')->fetchColumn() === $before, 'TSA down: quiet anchor does not throw and stores nothing unstamped');
try { constanciaLedgerAnchor($pdo); check(false, 'TSA down aborts anchoring'); } catch (RuntimeException $x) { check($x->getMessage() === 'tsa_unreachable', 'TSA down aborts anchoring (no server-clock fallback)'); }

proc_terminate($srv); proc_close($srv);
constanciaRun(['rm', '-rf', $tmp]);
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
