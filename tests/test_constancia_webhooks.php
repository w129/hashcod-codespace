<?php
/** Constancia webhooks: SSRF guard, HMAC signature, delivery to a local HTTPS receiver, retries with backoff, final failure. */
require __DIR__ . '/fixtures/https-test.php'; hcodTestTls();   // HTTPS only, also in tests
$tmp = sys_get_temp_dir() . '/constancia_wh_' . getmypid();
mkdir($tmp . '/recv', 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
putenv('APP_ENV=test');
putenv('L8_DATA_ENCRYPTION_KEY=' . bin2hex(random_bytes(32)));
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-webhooks.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
function refused(string $url): bool { try { constanciaWebhookTarget($url); return false; } catch (InvalidArgumentException) { return true; } }

// --- SSRF guard
foreach (['http://example.com/h', 'https://127.0.0.1/h', 'https://10.0.0.5/h', 'https://[::1]/h', 'https://localhost/h', 'https://api.internal/h',
          'https://example.com:8443/h', 'https://user:pass@example.com/h', 'ftp://example.com/h', 'https://intranet/h', 'http://127.0.0.1:9/h?x' . str_repeat('a', 600)] as $bad) {
    check(refused($bad), "refused: " . substr($bad, 0, 40));
}
putenv('HASHCOD_WEBHOOK_ALLOW_TEST_LOOPBACK=1');
check(!refused('https://127.0.0.1:9/h') && refused('http://127.0.0.1:9/h'), 'the local test receiver must be HTTPS too');
putenv('APP_ENV=production');
check(refused('https://127.0.0.1:9/h'), 'the local test exception needs APP_ENV=test');
putenv('APP_ENV=test');
foreach (['198.18.0.1', '64:ff9b::a00:1', '10.1.2.3', '192.168.0.1', '172.16.5.4', '127.0.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'] as $ip) check(!constanciaWebhookPublicIp($ip), "not public: $ip");
check(constanciaWebhookPublicIp('8.8.8.8') && constanciaWebhookPublicIp('2606:4700:4700::1111'), 'public addresses accepted');

// --- signature
check(constanciaWebhookSign('s3cr3t', 1700000000, '{"a":1}') === 'sha256=' . hash_hmac('sha256', '1700000000.{"a":1}', 's3cr3t'), 'signature = HMAC-SHA256(secret, "ts.body")');

// --- delivery to a local receiver
[$receiverUrl, $srv] = hcodHttpsServe(__DIR__ . '/fixtures/webhook-receiver.php', __DIR__ . '/fixtures', ['WEBHOOK_DIR' => "$tmp/recv"]);
$pdo = constanciaDb();
[$hook, $secret] = constanciaWebhookCreate($pdo, "$receiverUrl/hook", ['constancia.issued', 'invented']);
check($hook['events'] === ['constancia.issued'] && str_starts_with($secret, 'whsec_'), 'webhook created with known events only');
$stored = $pdo->query('SELECT secret_enc FROM webhooks')->fetchColumn();
check(!str_contains((string)$stored, $secret) && secretsDecrypt($stored) === $secret, 'the secret is stored encrypted');
check(!str_contains(json_encode(constanciaWebhookList($pdo)), 'whsec_'), 'the list never returns the secret');
check(constanciaWebhookEnqueue($pdo, 'constancia.revoked', ['number' => 'HC-2026-000001']) === 0, 'events the webhook did not subscribe to are not queued');
check(constanciaWebhookEnqueue($pdo, 'constancia.issued', ['number' => 'HC-2026-000001', 'status' => 'vigente']) === 1, 'subscribed event queued');
$r = constanciaWebhookDeliverDue($pdo);
$got = array_map(fn($f) => json_decode(file_get_contents($f), true), glob("$tmp/recv/*.json"));
$h = $got[0]['headers'] ?? [];
check($r['delivered'] === 1 && count($got) === 1, 'delivered once');
check(($h['x-hashcod-event'] ?? '') === 'constancia.issued' && hash_equals(constanciaWebhookSign($secret, (int)($h['x-hashcod-timestamp'] ?? 0), $got[0]['body']), $h['x-hashcod-signature'] ?? ''), 'the receiver can verify the signature');
check(json_decode($got[0]['body'], true)['data']['number'] === 'HC-2026-000001' && !str_contains($got[0]['body'], 'holder'), 'payload carries the constancia, no holder data');

// --- concurrent runs never send the same delivery twice (atomic claim)
constanciaWebhookEnqueue($pdo, 'constancia.issued', ['number' => 'HC-2026-000009']);
$before = count(glob("$tmp/recv/*.json"));
$pdo2 = constanciaDb();
$row = $pdo->query("SELECT id, next_at FROM webhook_deliveries WHERE state='pending'")->fetch(PDO::FETCH_ASSOC);
$pdo2->prepare("UPDATE webhook_deliveries SET next_at = ? WHERE id = ? AND state = 'pending' AND next_at = ?")->execute([time() + 120, $row['id'], $row['next_at']]);  // another runner claimed it first
$r = constanciaWebhookDeliverDue($pdo);
check($r['delivered'] === 0 && count(glob("$tmp/recv/*.json")) === $before, 'a delivery claimed by another runner is not sent again');
$pdo->exec("UPDATE webhook_deliveries SET next_at = 0 WHERE state='pending'");
check(constanciaWebhookDeliverDue($pdo)['delivered'] === 1 && count(glob("$tmp/recv/*.json")) === $before + 1, 'and is sent exactly once when it is due again');

// --- retries: the receiver fails; growing waits; final failure after 6 attempts
file_put_contents("$tmp/recv/status", '503');
constanciaWebhookEnqueue($pdo, 'constancia.issued', ['number' => 'HC-2026-000002']);
$r = constanciaWebhookDeliverDue($pdo);
$row = $pdo->query("SELECT * FROM webhook_deliveries WHERE state='pending'")->fetch(PDO::FETCH_ASSOC);
check($r['retrying'] === 1 && (int)$row['attempts'] === 1 && (int)$row['next_at'] >= time() + 55 && $row['last_error'] === 'HTTP 503', 'a failure is retried later (1 min)');
for ($i = 0; $i < 5; $i++) { $pdo->exec("UPDATE webhook_deliveries SET next_at = 0 WHERE state='pending'"); constanciaWebhookDeliverDue($pdo); }
$row = $pdo->query("SELECT * FROM webhook_deliveries WHERE payload LIKE '%000002%'")->fetch(PDO::FETCH_ASSOC);
check($row['state'] === 'failed' && (int)$row['attempts'] === 6, 'after 6 attempts the delivery is marked failed');
check(constanciaWebhookDelete($pdo, $hook['id']) && !constanciaWebhookList($pdo), 'webhook deleted');

hcodHttpsStop($srv);
exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
