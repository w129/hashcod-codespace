<?php
/** HIN Factory entry gate: a rotating code derived from a real ML-DSA-87 signature over each 5-minute window. */
$_SERVER['HTTP_HOST'] = 'localhost';
define('HIN_GATE_TEST', true);
require_once __DIR__ . '/../hin-factory-gate-lib.php';
require_once __DIR__ . '/../hin-gate-api.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// Caching: the same window must always return the SAME code (ML-DSA-87 signing is randomized/hedged, so
// without caching, two reads of "the current code" could disagree and nobody could ever pass the gate).
$now = time();
$window = hinGateWindowStart($now);
$r1 = hinGateForWindow($window);
$r2 = hinGateForWindow($window);
check($r1['code'] === $r2['code'] && $r1['code'] !== '', 'the same window always returns the identical cached code');
check((bool)preg_match('/^[0-9A-F]{4}-[0-9A-F]{4}$/', $r1['code']), 'the code has the expected XXXX-XXXX hex shape');
check($r1['algorithm'] === 'ML-DSA-87', 'the record discloses the real signing algorithm');
check($r1['expiresAt'] === $window + HIN_GATE_WINDOW_SECONDS, 'expiresAt is exactly one window (5 min) after windowStart');

// A different window gets a DIFFERENT code (not a static/guessable value).
$other = hinGateForWindow($window - 10 * HIN_GATE_WINDOW_SECONDS);
check($other['code'] !== $r1['code'], 'a different window produces a different code');

// Verification: correct code (any casing/whitespace/dashes), wrong code, empty, grace window, outside grace.
check(hinGateVerifyCode($r1['code']), 'the current window code verifies');
check(hinGateVerifyCode(' ' . strtolower(str_replace('-', '', $r1['code'])) . ' '), 'verification is case-insensitive and ignores whitespace/dashes');
check(!hinGateVerifyCode('0000-0000'), 'a wrong code is rejected');
check(!hinGateVerifyCode(''), 'an empty code is rejected');
check(!hinGateVerifyCode('ABC'), 'a too-short code is rejected without even checking the window');

$prevRecord = hinGateForWindow($window - HIN_GATE_WINDOW_SECONDS);
check(hinGateVerifyCode($prevRecord['code']), 'the immediately-previous window code still verifies (clock-edge grace)');
$twoAgoRecord = hinGateForWindow($window - 2 * HIN_GATE_WINDOW_SECONDS);
check(!hinGateVerifyCode($twoAgoRecord['code']), 'a code from two windows ago is rejected (outside the grace period)');

// Cleanup: old window files must not pile up forever.
hinGateCleanup($window);
$remainingOld = glob(hinGateDir() . '/*.json') ?: [];
$staleCount = 0;
foreach ($remainingOld as $f) { $ws = (int)basename($f, '.json'); if ($ws > 0 && $ws < $window - HIN_GATE_WINDOW_SECONDS) $staleCount++; }
check($staleCount === 0, 'stale window files are cleaned up (data_storage/hin_gate does not grow unbounded)');

// API glue.
function gateReq(array $body, array $headers = []): array {
    return ['method' => 'POST', 'headers' => $headers, 'body' => (string)json_encode($body)];
}
[$status, $payload] = hinGateHandle(gateReq(['code' => $r1['code']]), fn() => true);
check($status === 200 && $payload['ok'] === true, 'api gate-check: the real current code is accepted');
[$wrongStatus, $wrongPayload] = hinGateHandle(gateReq(['code' => 'FFFF-FFFF']), fn() => true);
check($wrongStatus === 200 && $wrongPayload['ok'] === false, 'api gate-check: a wrong code is rejected with ok:false (not an error status)');
check(!isset($wrongPayload['code']) && !array_key_exists('expected', $wrongPayload), 'api gate-check never leaks the real code back in its response');
[$badMethod] = hinGateHandle(['method' => 'GET', 'headers' => [], 'body' => '{}'], fn() => true);
check($badMethod === 405, 'api gate-check: only POST is allowed');
[$badOrigin] = hinGateHandle(['method' => 'POST', 'headers' => ['sec-fetch-site' => 'cross-site'], 'body' => '{}'], fn() => true);
check($badOrigin === 403, 'api gate-check: a cross-site request is rejected');
[$badJson] = hinGateHandle(['method' => 'POST', 'headers' => [], 'body' => 'not json'], fn() => true);
check($badJson === 400, 'api gate-check: malformed JSON is rejected');
[$rateLimited] = hinGateHandle(gateReq(['code' => $r1['code']]), fn() => false);
check($rateLimited === 429, 'api gate-check: exceeding the rate limit is refused before touching the code');

echo $failed === 0 ? "\nALL PASSED\n" : "\n$failed FAILED\n";
exit($failed === 0 ? 0 : 1);
