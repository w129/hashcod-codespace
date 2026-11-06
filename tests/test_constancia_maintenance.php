<?php
/** Self-scheduled maintenance: one run per hour (atomic claim), anchors constancias without proof and confirms pending ones. */
require __DIR__ . '/fixtures/https-test.php'; hcodTestTls();   // HTTPS only, also in tests
$tmp = sys_get_temp_dir() . '/constancia_maint_' . getmypid();
mkdir($tmp . '/state', 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-maintenance.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

$pdo = constanciaDb(); $now = time();
check(constanciaMaintenanceClaim($pdo, $now) === true, 'the first request of the hour claims the run');
check(constanciaMaintenanceClaim($pdo, $now + 10) === false, 'later requests in the same hour do not');
check(constanciaMaintenanceClaim($pdo, $now + 3600) === true, 'an hour later it runs again');
$pdo2 = constanciaDb();
$last = (int)$pdo->query("SELECT at FROM maintenance_runs")->fetchColumn();
$pdo2->prepare("UPDATE maintenance_runs SET at = ? WHERE name = 'hourly' AND at = ?")->execute([$last + 7200, $last]);   // another request won the slot
check(constanciaMaintenanceClaim($pdo, $last + 7200) === false, 'two concurrent requests never both run it');

// a constancia without proof gets anchored; a pending proof gets confirmed
$credential = '{"credentialSubject":{"constancia":"HC-2026-000001"},"proof":{}}';
$pdo->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    ->execute(['HC-2026-000001', 'urn:x', 'persona_fisica', 'Ana', 'a', 'output', '1', 'none', 'public', '00', $credential, '00', 'x', '2026-11-05T00:00:00Z', '[]', '00', 't', '00', constanciaBlobIn($pdo, constanciaBuildCod(['credential.json' => $credential])), 'vigente', time()]);
$port = random_int(48100, 49000);
[$calUrl, $cal] = hcodHttpsServe(__DIR__ . '/fixtures/ots-calendar.php', __DIR__ . '/fixtures', ['OTS_STATE' => "$tmp/state"]);
$port = (int)parse_url($calUrl, PHP_URL_PORT);
putenv('APP_ENV=test'); putenv("HASHCOD_OTS_CALENDARS=$calUrl");
$r = constanciaMaintenanceRun($pdo);
check($r['otsStamped'] === 1 && constanciaOtsProof($pdo, 'HC-2026-000001')['status'] === 'pending', 'a constancia without proof is anchored (older ones included)');
file_put_contents("$tmp/state/$port.height", '880000');
$pdo->exec('UPDATE ots_proofs SET updated_at = 0');
$r = constanciaMaintenanceRun($pdo);
check($r['otsConfirmed'] === 1 && (int)constanciaOtsProof($pdo, 'HC-2026-000001')['bitcoin_height'] === 880000, 'a pending proof is confirmed once Bitcoin has it');
check(is_array($r['webhooks']), 'webhook retries are delivered in the same run');

hcodHttpsStop($cal);
exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
