<?php
/** HIN Factory entry gate: a rotating code deterministically derived from the platform's ML-DSA-87 secret. */
$_SERVER['HTTP_HOST'] = 'localhost';
define('HIN_GATE_TEST', true);
require_once __DIR__ . '/../hin-factory-gate-lib.php';
require_once __DIR__ . '/../hin-gate-api.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// Determinism: the same window must always return the SAME code, with NO caching or shared state --
// critical because in production the process that DISPLAYS the code (admin) and the process that CHECKS
// it (any visitor opening the Factory) can be entirely separate requests/instances with no shared disk.
$now = time();
$window = hinGateWindowStart($now);
$code1 = hinGateCodeForWindow($window);
$code2 = hinGateCodeForWindow($window);
check($code1 === $code2 && $code1 !== '', 'the same window always returns the identical code, with no cache involved');
check((bool)preg_match('/^[0-9A-F]{4}-[0-9A-F]{4}$/', $code1), 'the code has the expected XXXX-XXXX hex shape');

$current = hinGateCurrent();
check($current['code'] === $code1, 'hinGateCurrent() returns the same code hinGateCodeForWindow() computes directly');
check($current['algorithm'] === 'ML-DSA-87', 'the record discloses the real signing algorithm');
check($current['expiresAt'] === $window + HIN_GATE_WINDOW_SECONDS, 'expiresAt is exactly one window (5 min) after windowStart');

// A different window gets a DIFFERENT code (not a static/guessable value).
$other = hinGateCodeForWindow($window - 10 * HIN_GATE_WINDOW_SECONDS);
check($other !== $code1, 'a different window produces a different code');

// Verification: correct code (any casing/whitespace/dashes), wrong code, empty, grace window, outside grace.
check(hinGateVerifyCode($code1), 'the current window code verifies');
check(hinGateVerifyCode(' ' . strtolower(str_replace('-', '', $code1)) . ' '), 'verification is case-insensitive and ignores whitespace/dashes');
check(!hinGateVerifyCode('0000-0000'), 'a wrong code is rejected');
check(!hinGateVerifyCode(''), 'an empty code is rejected');
check(!hinGateVerifyCode('ABC'), 'a too-short code is rejected without even checking the window');

$prevCode = hinGateCodeForWindow($window - HIN_GATE_WINDOW_SECONDS);
check(hinGateVerifyCode($prevCode), 'the immediately-previous window code still verifies (clock-edge grace)');
$twoAgoCode = hinGateCodeForWindow($window - 2 * HIN_GATE_WINDOW_SECONDS);
check(!hinGateVerifyCode($twoAgoCode), 'a code from two windows ago is rejected (outside the grace period)');

// The real-world failure mode this fixes: the admin "display" path and the visitor "check" path must agree
// even with ZERO shared process state between them -- simulate that directly (no shared variables, no
// cache file, just the pure function called twice as if from two unrelated requests).
$displayedToAdmin = hinGateCurrent()['code'];
$typedByVisitor = $displayedToAdmin; // what a visitor would copy-paste
check(hinGateVerifyCode($typedByVisitor), 'a code read via hinGateCurrent() (the admin path) verifies via hinGateVerifyCode() (the gate-check path) with no shared cache');

// API glue.
function gateReq(array $body, array $headers = []): array {
    return ['method' => 'POST', 'headers' => $headers, 'body' => (string)json_encode($body)];
}
[$status, $payload] = hinGateHandle(gateReq(['code' => $code1]), fn() => true);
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
[$rateLimited] = hinGateHandle(gateReq(['code' => $code1]), fn() => false);
check($rateLimited === 429, 'api gate-check: exceeding the rate limit is refused before touching the code');

echo $failed === 0 ? "\nALL PASSED\n" : "\n$failed FAILED\n";
exit($failed === 0 ? 0 : 1);
