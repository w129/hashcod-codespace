<?php
declare(strict_types=1);
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/mldsa-access.php';

header('Cache-Control: no-store, max-age=0');
header('X-Content-Type-Options: nosniff');
header('Content-Type: application/json; charset=utf-8');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    http_response_code(405);
    header('Allow: POST');
    exit;
}
if (!mldsaOriginAllowed()
    || (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && !in_array($_SERVER['HTTP_SEC_FETCH_SITE'], ['same-origin', 'none'], true))
    || ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'XMLHttpRequest') {
    http_response_code(403);
    exit;
}
securityBootstrap('api');

// This passive audit is cloud-only until the desktop package includes pqcrypto.
if (trim((string)getenv('RAILWAY_ENVIRONMENT_ID')) === ''
    || (string)secretGet('HASHCOD_ROTATING_SENTINEL_ENABLED', '1') === '0') {
    http_response_code(204);
    exit;
}
$rate = securityRateAllowSliding('rotating_sentinel_pulse', 36, 60);
if (empty($rate['allowed'])) {
    http_response_code(429);
    exit;
}
if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 64) {
    http_response_code(413);
    exit;
}
$raw = (string)file_get_contents('php://input', false, null, 0, 65);
if (strlen($raw) > 64) {
    http_response_code(413);
    exit;
}
$payload = json_decode($raw, true);
if (!is_array($payload) || count($payload) !== 1 || !isset($payload['index']) || !is_int($payload['index'])
    || $payload['index'] < 0 || $payload['index'] > 11) {
    http_response_code(400);
    exit;
}

require_once __DIR__ . '/rotating-sentinel-lib.php';
try {
    rotatingSentinelPulse($payload['index']);
    // Never reveal a signature, public/private key, hash, filename or audit state to the client.
    http_response_code(204);
} catch (Throwable $e) {
    error_log('rotating_sentinel_unavailable');
    http_response_code(503);
}
exit;
