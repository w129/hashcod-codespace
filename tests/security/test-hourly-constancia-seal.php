<?php
declare(strict_types=1);

/**
 * Security & unit test for:
 *  1. Mandatory page-3 cryptographic codes (Dilithium-5 / ML-DSA-87, HMAC-SHA-512, AES-256-GCM)
 *     in constancia-lib.php (`constanciaBuildCryptoCodes`, `constanciaMergeMandatoryCodes`).
 *  2. Hourly-plan-only (`5h` / `15h` / `24h`) gate on `GET /api/constancia/mine` (`canIssue`)
 *     and `POST /api/constancia/mine/seal` (401 unauth, 403 for RaaS/expired, passes gate for active hourly).
 */

$root = dirname(__DIR__, 2);
$passed = 0;

function check(bool $cond, string $label): void {
    global $passed;
    if (!$cond) {
        fwrite(STDERR, "FAIL: {$label}\n");
        exit(1);
    }
    $passed++;
}

$cookieSecret = 'test-hourly-constancia-secret-32chars-xyz';
putenv('L8_ACCESS_GATE_COOKIE_SECRET=' . $cookieSecret);
$_ENV['L8_ACCESS_GATE_COOKIE_SECRET'] = $cookieSecret;

require_once $root . '/constancia-lib.php';
require_once $root . '/platform-auth-lib.php';

// ── 1. Unit tests: Page 3 mandatory crypto codes ──
$seed = random_bytes(SODIUM_CRYPTO_SIGN_SEEDBYTES);
$keypair = sodium_crypto_sign_seed_keypair($seed);
$digest = hash('sha512', 'test-asset-bytes');
$merkle = hash('sha512', 'test-merkle-root');
$validFrom = '2026-12-08T12:00:00Z';

$codes = constanciaBuildCryptoCodes('HC-2026-000001', $digest, $merkle, $validFrom, $keypair);
check(count($codes) === 3, 'constanciaBuildCryptoCodes returns exactly 3 mandatory codes');
check($codes[0]['label'] === 'Dilithium-5 (ML-DSA-87)', 'code 1 is Dilithium-5 (ML-DSA-87)');
check($codes[1]['label'] === 'HMAC-SHA-512', 'code 2 is HMAC-SHA-512');
check($codes[2]['label'] === 'AES-256-GCM', 'code 3 is AES-256-GCM');

check(str_contains($codes[0]['value'], 'ALG:ML-DSA-87'), 'Dilithium-5 value identifies ML-DSA-87');
check(preg_match('/MAC:[0-9A-F]{128}/', $codes[1]['value']) === 1, 'HMAC-SHA-512 value has 128-hex MAC');
check(str_contains($codes[2]['value'], 'ALG:AES-256-GCM') && str_contains($codes[2]['value'], 'IV:') && str_contains($codes[2]['value'], 'TAG:'), 'AES-256-GCM value has IV and TAG');

// All 3 codes must pass constanciaValidateCodes() cleanly
[$validated, $vErrors] = constanciaValidateCodes($codes);
check($vErrors === [] && is_array($validated) && count($validated) === 3, 'all 3 mandatory crypto codes pass constanciaValidateCodes()');

// Different constancia numbers produce distinct HMAC and Dilithium-5 values
$codes2 = constanciaBuildCryptoCodes('HC-2026-000002', $digest, $merkle, $validFrom, $keypair);
check($codes[0]['value'] !== $codes2[0]['value'], 'Dilithium-5 code differs per constancia number');
check($codes[1]['value'] !== $codes2[1]['value'], 'HMAC-SHA-512 code differs per constancia number');
check($codes[2]['value'] !== $codes2[2]['value'], 'AES-256-GCM ciphertext/IV differs per call');

// constanciaMergeMandatoryCodes deduplicates and caps at CONSTANCIA_CODES_MAX (6)
$custom = [
    ['kind' => 'text', 'label' => 'HMAC-SHA-512', 'value' => 'spoofed'],
    ['kind' => 'text', 'label' => 'Custom 1', 'value' => 'abc'],
    ['kind' => 'text', 'label' => 'Custom 2', 'value' => 'def'],
    ['kind' => 'text', 'label' => 'Custom 3', 'value' => 'ghi'],
    ['kind' => 'text', 'label' => 'Custom 4', 'value' => 'jkl'],
];
$merged = constanciaMergeMandatoryCodes($custom, $codes);
check(count($merged) === CONSTANCIA_CODES_MAX, 'merged codes capped at CONSTANCIA_CODES_MAX (6)');
check($merged[0]['label'] === 'Dilithium-5 (ML-DSA-87)' && $merged[1]['label'] === 'HMAC-SHA-512' && $merged[2]['label'] === 'AES-256-GCM', 'mandatory 3 codes come first in order');
check($merged[1]['value'] !== 'spoofed', 'caller cannot spoof mandatory HMAC-SHA-512 code');

// ── 2. Unit tests: hashcodAuthRentalFromArray / hashcodAuthRentalActive ──
$now = time();
check(hashcodAuthRentalFromArray(['plan' => '5h', 'hours' => 5, 'startedAt' => $now - 60, 'expiresAt' => $now + 3600]) !== null, 'valid 5h rental accepted');
check(hashcodAuthRentalFromArray(['plan' => '99h', 'hours' => 99, 'startedAt' => $now - 60, 'expiresAt' => $now + 3600]) === null, 'invalid 99h rental rejected');
check(hashcodAuthRentalActive(['uid' => '11111111-1111-4111-8111-111111111111', 'rental' => null]) === null, 'RaaS/null rental is not active');
check(hashcodAuthRentalActive(['uid' => '11111111-1111-4111-8111-111111111111', 'rental' => ['plan' => '5h', 'hours' => 5, 'startedAt' => $now - 7200, 'expiresAt' => $now - 10]]) === null, 'expired rental is not active');
check(hashcodAuthRentalActive(['uid' => '11111111-1111-4111-8111-111111111111', 'rental' => ['plan' => '15h', 'hours' => 15, 'startedAt' => $now - 60, 'expiresAt' => $now + 3600]])['plan'] === '15h', 'active 15h rental recognized');

// ── 3. Live HTTP tests against router.php ──
function pickPort(): int {
    $sock = stream_socket_server('tcp://127.0.0.1:0');
    $name = stream_socket_get_name($sock, false);
    fclose($sock);
    return (int)substr((string)$name, strrpos((string)$name, ':') + 1);
}

function httpCall(string $method, string $url, array $headers = [], ?string $body = null): array {
    $hdrLines = [];
    foreach ($headers as $k => $v) {
        $hdrLines[] = "{$k}: {$v}";
    }
    $ctx = stream_context_create([
        'http' => [
            'method' => $method,
            'header' => implode("\r\n", $hdrLines),
            'content' => $body ?? '',
            'ignore_errors' => true,
            'timeout' => 8,
        ],
    ]);
    $resp = @file_get_contents($url, false, $ctx);
    $status = 0;
    if (isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m)) {
        $status = (int)$m[1];
    }
    return ['status' => $status, 'body' => is_string($resp) ? $resp : ''];
}

$tmpDir = sys_get_temp_dir() . '/hashcod-hourly-constancia-' . bin2hex(random_bytes(6));
$cacheDir = $tmpDir . '/cache';
$securityDir = $tmpDir . '/security';
$constanciaDir = $tmpDir . '/constancia';
@mkdir($cacheDir, 0700, true);
@mkdir($securityDir, 0700, true);
@mkdir($constanciaDir, 0700, true);

$port = pickPort();
$cookieSecret = 'test-hourly-constancia-secret-32chars-xyz';
$env = array_merge($_ENV, getenv(), [
    'L8_ACCESS_GATE_COOKIE_SECRET' => $cookieSecret,
    'HASHCOD_CACHE_DIR' => $cacheDir,
    'HASHCOD_SECURITY_DIR' => $securityDir,
    'HASHCOD_CONSTANCIA_DIR' => $constanciaDir,
    'HASHCOD_SEAL_ED25519_SEED_B64' => base64_encode($seed),
]);

$proc = proc_open(
    ['php', '-S', "127.0.0.1:{$port}", $root . '/router.php'],
    [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
    $pipes,
    $root,
    $env
);
check(is_resource($proc), 'started local PHP server');

try {
    $origin = "http://127.0.0.1:{$port}";
    $ready = false;
    for ($i = 0; $i < 40; $i++) {
        $probe = @fsockopen('127.0.0.1', $port, $errno, $errstr, 0.2);
        if (is_resource($probe)) { fclose($probe); $ready = true; break; }
        usleep(100000);
    }
    check($ready, 'local PHP server listening');

    putenv('L8_ACCESS_GATE_COOKIE_SECRET=' . $cookieSecret);
    require_once $root . '/mldsa-access.php';

    $makeAuthCookie = static function (?array $rental) use ($port): string {
        $payload = [
            'kind' => 'auth-v1',
            'host' => "127.0.0.1:{$port}",
            'uid' => '11111111-2222-4333-8444-555555555555',
            'email' => '12345-67890-1@accounts.hashcod.internal',
            'exp' => time() + 3600,
            'ca' => time() - 60,
            'ep' => 0,
            'guestUntil' => 0,
        ];
        if ($rental !== null) $payload['rental'] = $rental;
        return HASHCOD_AUTH_COOKIE . '=' . mldsaSeal($payload);
    };

    // Unauthenticated POST /api/constancia/mine/seal -> 401
    $rUnauth = httpCall('POST', "{$origin}/api/constancia/mine/seal", ['Origin' => $origin, 'Content-Type' => 'application/json'], '{}');
    check($rUnauth['status'] === 401, 'unauthenticated POST /api/constancia/mine/seal returns 401');

    // RaaS / non-hourly account: GET /mine -> canIssue=false; POST /mine/seal -> 403 rental_plan_required
    $raasCookie = $makeAuthCookie(null);
    $rMineRaas = httpCall('GET', "{$origin}/api/constancia/mine", ['Cookie' => $raasCookie]);
    $dMineRaas = json_decode($rMineRaas['body'], true);
    check($rMineRaas['status'] === 200 && ($dMineRaas['canIssue'] ?? true) === false && array_key_exists('rental', $dMineRaas) && $dMineRaas['rental'] === null, 'RaaS account GET /mine returns canIssue=false');

    $rSealRaas = httpCall('POST', "{$origin}/api/constancia/mine/seal", ['Origin' => $origin, 'Content-Type' => 'application/json', 'Cookie' => $raasCookie], '{}');
    $dSealRaas = json_decode($rSealRaas['body'], true);
    check($rSealRaas['status'] === 403 && ($dSealRaas['code'] ?? '') === 'rental_plan_required', 'RaaS account POST /mine/seal blocked with 403 rental_plan_required');

    // Expired hourly plan: GET /mine -> canIssue=false; POST /mine/seal -> 403 rental_plan_required
    $expiredCookie = $makeAuthCookie(['plan' => '5h', 'hours' => 5, 'startedAt' => time() - 20000, 'expiresAt' => time() - 60]);
    $rMineExp = httpCall('GET', "{$origin}/api/constancia/mine", ['Cookie' => $expiredCookie]);
    $dMineExp = json_decode($rMineExp['body'], true);
    check($rMineExp['status'] === 200 && ($dMineExp['canIssue'] ?? true) === false, 'expired 5h rental GET /mine returns canIssue=false');

    $rSealExp = httpCall('POST', "{$origin}/api/constancia/mine/seal", ['Origin' => $origin, 'Content-Type' => 'application/json', 'Cookie' => $expiredCookie], '{}');
    $dSealExp = json_decode($rSealExp['body'], true);
    check($rSealExp['status'] === 403 && ($dSealExp['code'] ?? '') === 'rental_plan_required', 'expired 5h rental POST /mine/seal blocked with 403');

    // Active hourly plan (5h, 15h, 24h): GET /mine -> canIssue=true; POST /mine/seal passes gate (reaches 422 validation)
    foreach (['5h' => 5, '15h' => 15, '24h' => 24] as $plan => $hrs) {
        $activeCookie = $makeAuthCookie(['plan' => $plan, 'hours' => $hrs, 'startedAt' => time() - 60, 'expiresAt' => time() + $hrs * 3600]);
        $rMine = httpCall('GET', "{$origin}/api/constancia/mine", ['Cookie' => $activeCookie]);
        $dMine = json_decode($rMine['body'], true);
        check($rMine['status'] === 200 && ($dMine['canIssue'] ?? false) === true && ($dMine['rental']['plan'] ?? '') === $plan, "active {$plan} GET /mine returns canIssue=true");

        $rSeal = httpCall('POST', "{$origin}/api/constancia/mine/seal", ['Origin' => $origin, 'Content-Type' => 'application/json', 'Cookie' => $activeCookie], '{}');
        $dSeal = json_decode($rSeal['body'], true);
        check($rSeal['status'] === 422 && ($dSeal['code'] ?? '') === 'invalid', "active {$plan} POST /mine/seal passes hourly gate and reaches validation (422)");
    }
} finally {
    foreach ($pipes as $p) { if (is_resource($p)) fclose($p); }
    proc_terminate($proc);
    proc_close($proc);
    if (is_dir($tmpDir)) {
        $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($tmpDir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
        foreach ($it as $entry) { $entry->isDir() ? @rmdir($entry->getPathname()) : @unlink($entry->getPathname()); }
        @rmdir($tmpDir);
    }
}

echo "PASS: test-hourly-constancia-seal.php ({$passed} checks)\n";
