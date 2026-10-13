<?php
/** Constancia durability: automatic issuer key + DID, and rebuilding an empty database from the off-container mirror (Storage is an in-memory array here). */
$tmp = sys_get_temp_dir() . '/constancia_store_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/a.sqlite');
require __DIR__ . '/fixtures/constancia-test-db.php';
putenv('HASHCOD_SEAL_DATA_DIR=' . $tmp . '/data');
putenv('HASHCOD_SEAL_DOMAIN=plataforma.example');
putenv('HASHCOD_TSA2_URL=off');
putenv('HASHCOD_SEAL_ED25519_SEED_B64=');
require_once __DIR__ . '/../secrets.php';
require_once __DIR__ . '/../constancia-lib.php';
$GLOBALS['CONSTANCIA_MIRROR_TEST'] = [];

$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// --- automatic key + DID
check(!constanciaEnvSeedConfigured(), 'no seed in the environment');
$pair = constanciaIssuerKeypair();
check($pair !== null, 'the issuer key is created automatically');
$seedFile = $tmp . '/data/issuer.seed';
check(is_file($seedFile) && (fileperms($seedFile) & 0777) === 0600, 'the seed is stored with 0600 permissions');
$doc = constanciaDidDocument();
check($doc['id'] === 'did:web:plataforma.example' && count($doc['verificationMethod']) === 1 && $doc['assertionMethod'] === [$doc['verificationMethod'][0]['id']], 'did.json lists the generated key as assertion method');
check(str_starts_with(constanciaKeyId(), 'auto-') && $doc['verificationMethod'][0]['id'] === constanciaIssuerDid() . '#' . constanciaKeyId(), 'the key id is derived from the public key');
check(isset($GLOBALS['CONSTANCIA_MIRROR_TEST']['keys.json']) && isset($GLOBALS['CONSTANCIA_MIRROR_TEST']['issuer.seed.enc']), 'public keys and the (encrypted) seed are mirrored');
check(!str_contains(json_encode($GLOBALS['CONSTANCIA_MIRROR_TEST']['issuer.seed.enc']), base64_encode(substr($pair, 0, 32))), 'the mirrored seed is not plaintext');

// --- seal against a local TSA
$sh = fn($cmd) => constanciaRun(['bash', '-c', $cmd])[0] === 0;
$tsaDir = $tmp . '/tsa'; mkdir($tsaDir);
$ok = $sh("cd $tsaDir && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null"
    . " && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null"
    . " && printf 'extendedKeyUsage=critical,timeStamping\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial");
file_put_contents("$tsaDir/tsa.cnf", "[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = $tsaDir\nserial = \$dir/tsaserial\ncrypto_device = builtin\nsigner_cert = \$dir/tsa.crt\ncerts = \$dir/cacert.pem\nsigner_key = \$dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n");
$port = random_int(20000, 40000);
$srv = proc_open(['php', '-S', "127.0.0.1:$port", __DIR__ . '/fixtures/local-tsa.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pp, null, ['TSA_DIR' => $tsaDir, 'PATH' => getenv('PATH')]);
usleep(700000);
check($ok, 'local test CA/TSA created');
putenv("HASHCOD_TSA_URL=http://127.0.0.1:$port/");
$valid = ['holderType' => 'persona_fisica', 'holderName' => 'Ana', 'assetName' => 'Modelo X', 'assetType' => 'model', 'version' => '1.0.0', 'aiUse' => 'none', 'visibility' => 'public', 'declaration' => true, 'digest' => hash('sha512', 'x')];
$r1 = constanciaSeal($valid);
$r2 = constanciaSeal(['assetName' => 'Dos'] + $valid);
$mirror = $GLOBALS['CONSTANCIA_MIRROR_TEST'];
check(isset($mirror['c/' . $r1['number'] . '.json'], $mirror['c/' . $r2['number'] . '.json']) && count($mirror['ledger.json']) === 2, 'every issued certificate and the ledger are mirrored');
$pdo = constanciaDb();
$files = constanciaReadCod((string)constanciaRowOut($pdo, $pdo->query("SELECT * FROM constancias WHERE number='{$r1['number']}'")->fetch())['cod']);
check(constanciaVerifyPackage($files, constanciaDidDocument(), $tsaDir . '/cacert.pem')['ok'] ?? false, 'a certificate verifies against the automatic DID');

// --- a brand-new container: empty database AND no seed file, only the mirror
unlink($seedFile); unlink($tmp . '/data/keys.json');
putenv('HASHCOD_SEAL_DB=' . $tmp . '/b.sqlite');
if (constanciaDbUrl() !== '') {   // PostgreSQL run: a brand-new empty database (and a different URL, so the once-per-process maintenance runs again)
    $c = constanciaPgParse(constanciaDbUrl());
    (new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]))->exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    putenv('HASHCOD_SEAL_DATABASE_URL=' . constanciaDbUrl() . '?application_name=fresh');
}
$pdo2 = constanciaDb();
check((int)$pdo2->query('SELECT COUNT(*) FROM constancias')->fetchColumn() === 2, 'an empty database is rebuilt from the mirror');
check(constanciaLedgerCheck($pdo2) === null, 'the restored ledger keeps its hash chain');
$row = constanciaRowOut($pdo2, $pdo2->query("SELECT * FROM constancias WHERE number='{$r2['number']}'")->fetch());
check($row && $row['fingerprint'] === $r2['fingerprint'], 'restored certificates are byte-identical');
$r3 = constanciaSeal(['assetName' => 'Tres'] + $valid);
check(substr($r3['number'], -6) === '000003', 'numbering continues where it stopped');
$pair2 = constanciaAutoKeypair();
check($pair2 === $pair, 'the same issuer key comes back from the encrypted mirror');
check(constanciaVerifyPackage(constanciaReadCod((string)$row['cod']), constanciaDidDocument(), $tsaDir . '/cacert.pem')['ok'] ?? false, 'old certificates still verify after the restore');

// --- mirror down: queue and retry
$saved = $GLOBALS['CONSTANCIA_MIRROR_TEST']; unset($GLOBALS['CONSTANCIA_MIRROR_TEST']);   // mirror not configured: nothing to write, but the number is queued
$pdo3 = constanciaDb();
check(constanciaMirrorCertificate($pdo3, $r3['number']) === false && in_array($r3['number'], constanciaPendingList(), true), 'an unreachable mirror queues the certificate');
$GLOBALS['CONSTANCIA_MIRROR_TEST'] = $saved;
check(constanciaMirrorCertificate($pdo3, $r3['number']) === true && constanciaPendingList() === [] && isset($GLOBALS['CONSTANCIA_MIRROR_TEST']['c/' . $r3['number'] . '.json']), 'the queue is flushed when the mirror is back');

proc_terminate($srv); proc_close($srv);
constanciaRun(['rm', '-rf', $tmp]);
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
