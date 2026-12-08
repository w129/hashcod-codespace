<?php
declare(strict_types=1);
/**
 * Security & unit test suite for per-plan 5-minute rotating rental codes:
 * - rental-codes-lib.php (distinctness, determinism, 5-min rotation, cross-plan rejection, grace window, fallback key)
 * - GET /api/admin/rental-codes (403 unauthenticated vs 200 with desktop loopback bridge + no-store headers)
 * - POST /api/platform-auth action=pq-signup (rejects missing/invalid plan, missing/wrong/cross-plan/expired code, never leaks expected code)
 */

$root = dirname(__DIR__, 2);
$secret = bin2hex(random_bytes(32));
$vaultKey = bin2hex(random_bytes(32));
putenv('HASHCOD_RENTAL_CODE_SECRET=' . $secret);
putenv('L8_VAULT_MASTER_KEY=' . $vaultKey);

require_once $root . '/rental-codes-lib.php';

$passed = 0;
function check(bool $cond, string $label): void {
    global $passed;
    if (!$cond) {
        fwrite(STDERR, "FAIL: {$label}\n");
        exit(1);
    }
    $passed++;
}

// 1. Unit tests on rental-codes-lib.php
$baseWindow = 1700000100; // divisible by 300
$snap = rentalCodesCurrent($baseWindow + 42);
check($snap['windowStart'] === $baseWindow, 'windowStart aligned to 300s boundary');
check($snap['expiresAt'] === $baseWindow + 300, 'expiresAt is windowStart + 300');
check($snap['windowSeconds'] === 300, 'windowSeconds is 300');
check($snap['serverNow'] === $baseWindow + 42, 'serverNow matches input');

$c5  = $snap['codes']['5h']['code'] ?? '';
$c15 = $snap['codes']['15h']['code'] ?? '';
$c24 = $snap['codes']['24h']['code'] ?? '';

$pattern = '/^[' . preg_quote(RENTAL_CODE_ALPHABET, '/') . ']{4}-[' . preg_quote(RENTAL_CODE_ALPHABET, '/') . ']{4}$/';
check(preg_match($pattern, $c5) === 1, '5h code matches XXXX-XXXX unambiguous Base32');
check(preg_match($pattern, $c15) === 1, '15h code matches XXXX-XXXX unambiguous Base32');
check(preg_match($pattern, $c24) === 1, '24h code matches XXXX-XXXX unambiguous Base32');
check($c5 !== $c15 && $c5 !== $c24 && $c15 !== $c24, 'all 3 plan codes are distinct in the same window');

// Determinism
$snap2 = rentalCodesCurrent($baseWindow + 199);
check($snap2['codes']['5h']['code'] === $c5, '5h code deterministic within same 5-minute window');
check($snap2['codes']['15h']['code'] === $c15, '15h code deterministic within same 5-minute window');
check($snap2['codes']['24h']['code'] === $c24, '24h code deterministic within same 5-minute window');

// 5-minute rotation (+300s)
$nextSnap = rentalCodesCurrent($baseWindow + 300);
check($nextSnap['windowStart'] === $baseWindow + 300, 'next windowStart advances by 300s');
check($nextSnap['codes']['5h']['code'] !== $c5, '5h code rotates after 300s');
check($nextSnap['codes']['15h']['code'] !== $c15, '15h code rotates after 300s');
check($nextSnap['codes']['24h']['code'] !== $c24, '24h code rotates after 300s');

// Verification: exact match, normalization (lowercase / no hyphen), cross-plan rejection
check(rentalCodeVerify('5h', $c5, $baseWindow + 50), 'valid 5h code verifies');
check(rentalCodeVerify('15h', strtolower(str_replace('-', '', $c15)), $baseWindow + 50), 'lowercase unhyphenated 15h code verifies');
check(rentalCodeVerify('24h', '  ' . $c24 . '  ', $baseWindow + 50), 'trimmed 24h code verifies');
check(!rentalCodeVerify('15h', $c5, $baseWindow + 50), '5h code rejected for 15h');
check(!rentalCodeVerify('24h', $c5, $baseWindow + 50), '5h code rejected for 24h');
check(!rentalCodeVerify('5h', $c15, $baseWindow + 50), '15h code rejected for 5h');
check(!rentalCodeVerify('24h', $c15, $baseWindow + 50), '15h code rejected for 24h');
check(!rentalCodeVerify('5h', $c24, $baseWindow + 50), '24h code rejected for 5h');
check(!rentalCodeVerify('15h', $c24, $baseWindow + 50), '24h code rejected for 15h');
check(!rentalCodeVerify('1h', $c5, $baseWindow + 50), 'invalid plan rejected');
check(!rentalCodeVerify('5h', '', $baseWindow + 50), 'empty code rejected');
check(!rentalCodeVerify('5h', 'ABCD-123', $baseWindow + 50), 'short code rejected');
check(!rentalCodeVerify('5h', substr($c5, 0, 4) . "\x00" . substr($c5, 5, 4), $baseWindow + 50), 'NUL byte inside code rejected');
check(!rentalCodeVerify('5h', substr($c5, 0, 4) . "';--" . substr($c5, 5, 4), $baseWindow + 50), 'SQL punctuation inside code rejected');
check(!rentalCodeVerify('5h', substr($c5, 0, 4) . "\n" . substr($c5, 5, 4), $baseWindow + 50), 'newline inside code rejected');

// Negative timestamp flooring (windowStart <= $now always holds)
check(rentalCodeWindowStart(-1) === -300, 'negative timestamp -1 floors to -300');
check(rentalCodeWindowStart(-299) === -300, 'negative timestamp -299 floors to -300');
check(rentalCodeWindowStart(-300) === -300, 'negative timestamp -300 aligns to -300');
check(rentalCodeWindowStart(-301) === -600, 'negative timestamp -301 floors to -600');

// Grace window (30s) and post-grace expiry
check(rentalCodeVerify('5h', $c5, $baseWindow + 310), 'previous window code accepted within 30s grace');
check(!rentalCodeVerify('5h', $c5, $baseWindow + 335), 'previous window code rejected after 30s grace');
check(!rentalCodeVerify('5h', $c5, $baseWindow + 310, 0), 'previous window code rejected when grace=0');

// Fallback key test when HASHCOD_RENTAL_CODE_SECRET is unset
putenv('HASHCOD_RENTAL_CODE_SECRET=');
$fallbackSnap = rentalCodesCurrent($baseWindow + 42);
check(preg_match($pattern, $fallbackSnap['codes']['5h']['code']) === 1, 'fallback vault master key derives valid code');
check($fallbackSnap['codes']['5h']['code'] !== $c5, 'fallback key produces different code than explicit secret');
putenv('HASHCOD_RENTAL_CODE_SECRET=' . $secret);

// 2. Live HTTP tests against router.php (loopback desktop bridge + signup enforcement)
$port = 45000 + random_int(0, 2000);
$origin = "http://127.0.0.1:{$port}";
$desktopToken = bin2hex(random_bytes(24));
$cookieSecret = bin2hex(random_bytes(32));
$tmpDir = sys_get_temp_dir() . '/hashcod-rental-test-' . bin2hex(random_bytes(6));
$cacheDir = $tmpDir . '/cache';
$securityDir = $tmpDir . '/security';
check(@mkdir($cacheDir, 0700, true) && @mkdir($securityDir, 0700, true), 'created isolated temp cache/security dirs');

$env = array_merge($_ENV, [
    'PATH' => getenv('PATH') ?: '/usr/local/bin:/usr/bin:/bin',
    'APP_ENV' => 'local',
    'HASHCOD_DESKTOP' => '1',
    'HASHCOD_DESKTOP_ORIGIN' => $origin,
    'HASHCOD_DESKTOP_ADMIN_TOKEN' => $desktopToken,
    'HASHCOD_RENTAL_CODE_SECRET' => $secret,
    'HASHCOD_CACHE_DIR' => $cacheDir,
    'HASHCOD_SECURITY_DIR' => $securityDir,
    'L8_VAULT_MASTER_KEY' => $vaultKey,
    'L8_ACCESS_GATE_COOKIE_SECRET' => $cookieSecret,
    'L8_TRUST_PROXY' => '0',
    'HASHCOD_REQUIRE_LOGIN' => '1',
    'CF_TURNSTILE_SITE_KEY' => '',
    'CF_TURNSTILE_SECRET_KEY' => '',
]);

$descriptors = [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']];
$proc = proc_open(['php', '-S', "127.0.0.1:{$port}", 'router.php'], $descriptors, $pipes, $root, $env);
check(is_resource($proc), 'started local php router server');

function httpCall(string $method, string $url, array $headers = [], ?string $body = null): array {
    $hdrs = [];
    foreach ($headers as $k => $v) {
        $hdrs[] = "{$k}: {$v}";
    }
    $opts = [
        'http' => [
            'method' => $method,
            'header' => implode("\r\n", $hdrs),
            'ignore_errors' => true,
            'timeout' => 5,
        ],
    ];
    if ($body !== null) {
        $opts['http']['content'] = $body;
    }
    $ctx = stream_context_create($opts);
    $raw = @file_get_contents($url, false, $ctx);
    $status = 0;
    $respHeaders = [];
    if (isset($http_response_header) && is_array($http_response_header)) {
        if (preg_match('/^HTTP\/\S+\s+(\d{3})/', $http_response_header[0] ?? '', $m)) {
            $status = (int)$m[1];
        }
        foreach (array_slice($http_response_header, 1) as $line) {
            $pos = strpos($line, ':');
            if ($pos !== false) {
                $respHeaders[strtolower(trim(substr($line, 0, $pos)))] = trim(substr($line, $pos + 1));
            }
        }
    }
    return ['status' => $status, 'headers' => $respHeaders, 'body' => $raw === false ? '' : $raw];
}

try {
    $ready = false;
    for ($i = 0; $i < 40; $i++) {
        $r = httpCall('GET', "{$origin}/robots.txt");
        if ($r['status'] === 200) {
            $ready = true;
            break;
        }
        usleep(100000);
    }
    check($ready, 'local php server responded on /robots.txt');

    // Unauthenticated GET /api/admin/rental-codes -> 403
    $unauth = httpCall('GET', "{$origin}/api/admin/rental-codes", ['Origin' => $origin]);
    check($unauth['status'] === 403, 'GET /api/admin/rental-codes returns 403 without admin auth');
    check(stripos($unauth['headers']['cache-control'] ?? '', 'no-store') !== false, 'unauthenticated 403 has no-store');

    // Authenticated GET /api/admin/rental-codes via desktop loopback bridge -> 200
    $auth = httpCall('GET', "{$origin}/api/admin/rental-codes", [
        'Origin' => $origin,
        'X-Hashcod-Desktop-Token' => $desktopToken,
    ]);
    check($auth['status'] === 200, 'GET /api/admin/rental-codes returns 200 with desktop bridge token');
    check(stripos($auth['headers']['cache-control'] ?? '', 'no-store') !== false, '200 response includes Cache-Control: no-store');
    check(stripos($auth['headers']['vary'] ?? '', 'Cookie') !== false, '200 response includes Vary: Cookie');

    $adminData = json_decode($auth['body'], true);
    check(is_array($adminData) && ($adminData['ok'] ?? false) === true, 'admin JSON ok=true');
    check(($adminData['windowSeconds'] ?? 0) === 300, 'admin JSON windowSeconds=300');
    $live5  = (string)($adminData['codes']['5h']['code'] ?? '');
    $live15 = (string)($adminData['codes']['15h']['code'] ?? '');
    $live24 = (string)($adminData['codes']['24h']['code'] ?? '');
    check($live5 !== '' && $live15 !== '' && $live24 !== '', 'admin JSON returns all 3 plan codes');
    check($live5 !== $live15 && $live5 !== $live24 && $live15 !== $live24, 'admin JSON 3 plan codes are distinct');
    check(!str_contains($unauth['body'], $live5) && !str_contains($unauth['body'], $live15) && !str_contains($unauth['body'], $live24), '403 body never leaks any code');

    // Prepare valid policy consent cookie so pq-signup reaches rental plan/code checks
    putenv('L8_ACCESS_GATE_COOKIE_SECRET=' . $cookieSecret);
    require_once $root . '/mldsa-access.php';
    $consentCookie = mldsaSeal([
        'kind' => 'policy-consent-v1',
        'host' => "127.0.0.1:{$port}",
        'version' => '2026.12.03-1',
        'receipt' => '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f',
        'acceptedAt' => time(),
    ]);

    $signupHeaders = [
        'Content-Type' => 'application/json',
        'Origin' => $origin,
        'Cookie' => "hashcod_policy_consent_v1={$consentCookie}",
    ];

    // Missing plan -> 400
    $rMissingPlan = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup']));
    check($rMissingPlan['status'] === 400, 'pq-signup rejects missing rentalPlan with 400');

    // Invalid plan -> 400
    $rBadPlan = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup', 'rentalPlan' => '99h', 'rentalCode' => $live5]));
    check($rBadPlan['status'] === 400, 'pq-signup rejects invalid rentalPlan with 400');

    // Trailing space / NUL byte in rentalPlan -> 400 (no silent trim)
    $rPaddedPlan = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup', 'rentalPlan' => '5h ', 'rentalCode' => $live5]));
    check($rPaddedPlan['status'] === 400, 'pq-signup rejects space-padded rentalPlan with 400');

    $rNulPlan = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup', 'rentalPlan' => "5h\x00", 'rentalCode' => $live5]));
    check($rNulPlan['status'] === 400, 'pq-signup rejects NUL-suffixed rentalPlan with 400');

    // Missing code -> 403, no leak
    $rMissingCode = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup', 'rentalPlan' => '5h', 'rentalCode' => '']));
    check($rMissingCode['status'] === 403, 'pq-signup rejects empty rentalCode with 403');
    check(!str_contains($rMissingCode['body'], $live5), 'empty-code 403 never leaks expected code');

    // Wrong code -> 403, no leak
    $rWrongCode = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup', 'rentalPlan' => '5h', 'rentalCode' => '2222-3333']));
    check($rWrongCode['status'] === 403, 'pq-signup rejects wrong rentalCode with 403');
    check(!str_contains($rWrongCode['body'], $live5), 'wrong-code 403 never leaks expected code');

    // Cross-plan code (5h code submitted for 15h) -> 403, no leak
    $rCrossPlan = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup', 'rentalPlan' => '15h', 'rentalCode' => $live5]));
    check($rCrossPlan['status'] === 403, 'pq-signup rejects 5h code submitted for 15h with 403');
    check(!str_contains($rCrossPlan['body'], $live15), 'cross-plan 403 never leaks expected 15h code');

    // Expired code (2 windows ago) -> 403, no leak
    $expiredCode = rentalCodeForPlanWindow('24h', rentalCodeWindowStart() - 600);
    $rExpired = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup', 'rentalPlan' => '24h', 'rentalCode' => $expiredCode]));
    check($rExpired['status'] === 403, 'pq-signup rejects expired 24h code with 403');
    check(!str_contains($rExpired['body'], $live24), 'expired-code 403 never leaks expected 24h code');

    // Look-alike billing values are NOT RaaS: they still need a valid plan + code.
    // (Kept to 3 calls: with the 8 above and the RaaS call below this run uses exactly the 12/600s code-attempt budget.)
    foreach (['RAAS', "raas\x00"] as $fake) {
        $rFake = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup', 'billing' => $fake]));
        check($rFake['status'] === 400, 'pq-signup treats billing ' . json_encode($fake) . ' as non-RaaS (400)');
    }
    $rFakeArr = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup', 'billing' => ['raas']]));
    check($rFakeArr['status'] === 400, 'pq-signup treats array billing as non-RaaS (400)');

    // RaaS (exact): no rental code required — passes the plan/code gate and reaches account creation
    // (200 with a real auth backend, 503 when GoTrue/keygen is unavailable in this sandbox; never 400/403)
    $rRaas = httpCall('POST', "{$origin}/api/platform-auth", $signupHeaders, json_encode(['action' => 'pq-signup', 'billing' => 'raas']));
    check(!in_array($rRaas['status'], [400, 403], true), 'pq-signup billing=raas skips the rental code gate (got ' . $rRaas['status'] . ')');
    check(in_array($rRaas['status'], [200, 503], true), 'pq-signup billing=raas reaches account creation');
    check(!str_contains($rRaas['body'], $live5) && !str_contains($rRaas['body'], $live15) && !str_contains($rRaas['body'], $live24), 'RaaS signup response never leaks any rental code');
} finally {
    foreach ($pipes as $p) {
        if (is_resource($p)) fclose($p);
    }
    proc_terminate($proc);
    proc_close($proc);
    if (is_dir($tmpDir)) {
        $it = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($tmpDir, FilesystemIterator::SKIP_DOTS),
            RecursiveIteratorIterator::CHILD_FIRST
        );
        foreach ($it as $entry) {
            if ($entry->isDir()) {
                @rmdir($entry->getPathname());
            } else {
                @unlink($entry->getPathname());
            }
        }
        @rmdir($tmpDir);
    }
}

echo "PASS: test-rental-codes.php ({$passed} checks)\n";
