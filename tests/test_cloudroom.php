<?php
/** Cloudroom relay: only https cores on public addresses, tokens stored encrypted, calls to a real (fake) core over HTTPS. */
require __DIR__ . '/fixtures/https-test.php'; hcodTestTls();   // HTTPS only, also in tests
$tmp = sys_get_temp_dir() . '/cloudroom_' . getmypid();
mkdir("$tmp/core", 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
putenv('HASHCOD_SEAL_DATA_DIR=' . $tmp . '/data');
putenv('L8_DATA_ENCRYPTION_KEY=' . bin2hex(random_bytes(32)));
putenv('APP_ENV=test');
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../cloudroom-lib.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// addresses: https only, public only
$pub = fn(string $h) => ['93.184.216.34'];
check(is_array(cloudroomCheckUrl('https://cloudroom.example.com', $pub)) && cloudroomCheckUrl('https://cloudroom.example.com:8443/', $pub)['port'] === 8443, 'an https core on a public address is accepted (with port, trailing slash trimmed)');
foreach (['http://cloudroom.example.com', 'ftp://x.example', 'https://x.example/v1/../admin', 'https://user@x.example', 'cloudroom.example.com', 'https://x.example?#'] as $bad)
    check(is_string(cloudroomCheckUrl($bad, $pub)), 'refused: ' . $bad);
foreach (['127.0.0.1', '10.0.0.5', '172.16.3.4', '192.168.1.10', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'] as $ip)
    check(is_string(cloudroomCheckUrl('https://evil.example.com', fn() => [$ip])), 'a name resolving to ' . $ip . ' is refused (no internal networks)');
check(is_string(cloudroomCheckUrl('https://evil.example.com', fn() => ['93.184.216.34', '10.0.0.1'])), 'one private address among several is enough to refuse');
check(is_string(cloudroomCheckUrl('https://127.0.0.1')) && is_string(cloudroomCheckUrl('https://[::1]')), 'loopback literals are refused');
check(is_string(cloudroomCheckUrl('https://nowhere.invalid', fn() => [])), 'an unknown name is refused');

// the token is stored encrypted and never in clear
$pdo = constanciaDb();
cloudroomLinkSave($pdo, 'u1', 'https://cloudroom.example.com', 'secret-token-123');
$raw = $pdo->query("SELECT token_enc FROM cloudroom_links WHERE uid = 'u1'")->fetchColumn();
check(str_starts_with($raw, 'l8e1:') && !str_contains($raw, 'secret-token-123'), 'the token is stored encrypted (AES-256-GCM)');
check(cloudroomLinkGet($pdo, 'u1')['token'] === 'secret-token-123' && cloudroomLinkGet($pdo, 'u2') === null, 'only its account reads it back');
cloudroomLinkDelete($pdo, 'u1');
check(cloudroomLinkGet($pdo, 'u1') === null, 'disconnect forgets it');
check(cloudroomSessionOk('cr_demo') && cloudroomSessionOk('cr_child_ab-1') && !cloudroomSessionOk('cr_../x') && !cloudroomSessionOk('demo'), 'session IDs are validated before they reach a path');

// a real call to a core over HTTPS (local fake; loopback allowed only in tests with the flag)
[$url, $srv] = hcodHttpsServe(__DIR__ . '/fixtures/cloudroom-fake.php', __DIR__ . '/fixtures', ['CR_DIR' => "$tmp/core", 'CR_TOKEN' => 'tok-1']);
try {
    check(is_string(cloudroomCheckUrl($url)), 'without the test flag even the local fake is refused');
    putenv('HASHCOD_CLOUDROOM_ALLOW_TEST_LOOPBACK=1');
    $link = ['url' => $url, 'token' => 'tok-1'];
    check(cloudroomCall($link, 'GET', '/v1/health')['status'] === 200, 'health over https with the token');
    check(cloudroomCall(['url' => $url, 'token' => 'wrong'], 'GET', '/v1/health')['status'] === 401, 'a wrong token gets 401 from the core');
    $start = cloudroomCall($link, 'POST', '/v1/sessions', ['request_id' => 'demo', 'harness' => 'claude-code', 'system_prompt' => CLOUDROOM_ROOM_PROMPT]);
    check($start['status'] === 202 && $start['data']['session_id'] === 'cr_demo', 'start an agent');
    cloudroomCall($link, 'POST', '/v1/sessions/cr_demo/prompts', ['request_id' => 'p1', 'text' => 'Escribe una nota']);
    $events = cloudroomCall($link, 'GET', '/v1/sessions/cr_demo/events?after=0')['data']['records'];
    check(count(array_filter($events, fn($r) => $r['kind'] === 'item_started' && isset($r['data']['input']['content']))) === 1, 'its events carry the file it wrote');
    check(str_contains(CLOUDROOM_ROOM_PROMPT, 'Files'), 'agents are told that what they write goes to Files');
} finally {
    hcodHttpsStop($srv);
    exec('rm -rf ' . escapeshellarg($tmp));
}
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
