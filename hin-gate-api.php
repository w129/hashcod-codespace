<?php
/**
 * POST /api/hin/gate-check   body: {code}
 * Checks a human-entered code against the current (and immediately-previous, for clock-edge UX) 5-minute
 * window's rotating ML-DSA-87-derived code (hin-factory-gate-lib.php). The admin "Seguridad" view
 * (GET /api/admin/factory-gate, router.php) is where that code is actually generated/displayed; this
 * endpoint only answers yes/no -- it never returns the code itself. Same origin-check/rate-limit idiom as
 * the rest of /api/hin/*. Runs behind the normal platform-period guard (router.php).
 */
require_once __DIR__ . '/hin-factory-gate-lib.php';
if (!defined('HIN_GATE_TEST')) require_once __DIR__ . '/security.php';

function hinGateSameOrigin(array $h): bool {
    $site = strtolower(trim((string)($h['sec-fetch-site'] ?? '')));
    if (!in_array($site, ['', 'same-origin', 'same-site', 'none'], true)) return false;
    $origin = trim((string)($h['origin'] ?? '')); if ($origin === '') return true;
    $o = parse_url($origin); $host = strtolower(trim((string)($h['x-forwarded-host'] ?? $h['host'] ?? ''))); $host = preg_replace('/\s*,.*$/', '', $host);
    return is_array($o) && !empty($o['host']) && strtolower($o['host'] . (isset($o['port']) ? ':' . $o['port'] : '')) === $host;
}

/**
 * @param array $req method, headers (lower-case keys), body (raw)
 * @param callable $rate fn(string $bucket, int $limit, int $windowSec): bool  (false = limit exceeded)
 * @return array [int status, array payload]
 */
function hinGateHandle(array $req, callable $rate): array {
    $m = strtoupper($req['method'] ?? 'GET'); $h = $req['headers'] ?? []; $body = (string)($req['body'] ?? '');
    if ($m !== 'POST') return [405, ['ok' => false, 'error' => 'method']];
    if (!hinGateSameOrigin($h)) return [403, ['ok' => false, 'error' => 'origin']];
    if (strlen($body) > 512) return [413, ['ok' => false, 'error' => 'too_large']];
    // Generous enough for a human mistyping a code a few times per window; the code space (32 bits) is
    // what actually stops a guesser, this is just defense in depth.
    if (!$rate('hin_gate_check', 30, 300)) return [429, ['ok' => false, 'error' => 'rate_limited']];
    $d = json_decode($body, true);
    if (!is_array($d)) return [400, ['ok' => false, 'error' => 'json']];

    $ok = hinGateVerifyCode((string)($d['code'] ?? ''));
    return [200, ['ok' => $ok]];
}

if (!defined('HIN_GATE_TEST')) {
    $headers = [];
    foreach ($_SERVER as $k => $v) if (strpos($k, 'HTTP_') === 0) $headers[strtolower(str_replace('_', '-', substr($k, 5)))] = (string)$v;
    $ip = securityClientIp();
    if (securityIpIsBanned($ip)) { http_response_code(403); header('Content-Type: application/json'); echo '{"ok":false}'; exit; }
    [$status, $payload] = hinGateHandle([
        'method' => $_SERVER['REQUEST_METHOD'] ?? 'GET', 'headers' => $headers,
        'body' => (string)file_get_contents('php://input', false, null, 0, 4096),
    ], fn(string $b, int $l, int $w) => securityRateAllowSliding($b, $l, $w, $ip)['allowed']);
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}
