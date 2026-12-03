<?php
/**
 * POST /api/hin/export-package   body: {mrn, Ymrn, steps, status, state?: {w,v,b}}
 * Streams the single signed export .zip (card.svg + hin-package.json, hin-package-lib.php) for a HIN
 * network -- the one export this tool offers now, replacing the old per-framework/format buttons. POST
 * (not GET) because an optional `state` carries the REAL trained/pruned parameters from /api/hin/train
 * (hinTrainHandle's response): without it the package ships the untrained default state, same as before.
 * No server-side state changes (nothing is persisted). Same origin-check/rate-limit idiom as
 * hin-train-api.php. Runs behind the normal platform-period guard like the rest of /api/* (router.php).
 */
require_once __DIR__ . '/hin-package-lib.php';
if (!defined('HIN_PACKAGE_TEST')) require_once __DIR__ . '/security.php';

function hinPackageSameOrigin(array $h): bool {
    $site = strtolower(trim((string)($h['sec-fetch-site'] ?? '')));
    if (!in_array($site, ['', 'same-origin', 'same-site', 'none'], true)) return false;
    $origin = trim((string)($h['origin'] ?? '')); if ($origin === '') return true;
    $o = parse_url($origin); $host = strtolower(trim((string)($h['x-forwarded-host'] ?? $h['host'] ?? ''))); $host = preg_replace('/\s*,.*$/', '', $host);
    return is_array($o) && !empty($o['host']) && strtolower($o['host'] . (isset($o['port']) ? ':' . $o['port'] : '')) === $host;
}

/**
 * @param array $req method, headers (lower-case keys), body (raw)
 * @param callable $rate fn(string $bucket, int $limit, int $windowSec): bool  (false = limit exceeded)
 * @return array [int status, string contentType, string body, ?string filename]
 */
function hinPackageHandle(array $req, callable $rate): array {
    $m = strtoupper($req['method'] ?? 'GET'); $h = $req['headers'] ?? []; $body = (string)($req['body'] ?? '');
    if ($m !== 'POST') return [405, 'application/json', json_encode(['ok' => false, 'error' => 'method']), null];
    if (!hinPackageSameOrigin($h)) return [403, 'application/json', json_encode(['ok' => false, 'error' => 'origin']), null];
    if (strlen($body) > 8192) return [413, 'application/json', json_encode(['ok' => false, 'error' => 'too_large']), null];
    if (!$rate('hin_export_package', 20, 3600)) return [429, 'application/json', json_encode(['ok' => false, 'error' => 'rate_limited']), null];
    $d = json_decode($body, true);
    if (!is_array($d)) return [400, 'application/json', json_encode(['ok' => false, 'error' => 'json']), null];

    $mrn = (int)($d['mrn'] ?? 0);
    $y = (float)($d['Ymrn'] ?? ($d['y'] ?? 0));
    $steps = max(0, min(10_000_000, (int)($d['steps'] ?? 0)));
    $status = (string)($d['status'] ?? 'sin entrenar');
    $state = isset($d['state']) && is_array($d['state']) ? $d['state'] : null;

    try {
        $out = hinPackageBuild($mrn, $y, $steps, $status, $state);
    } catch (Throwable $e) {
        return [400, 'application/json', json_encode(['ok' => false, 'error' => 'invalid_network']), null];
    }
    return [200, 'application/zip', $out['zip'], $out['filename']];
}

if (!defined('HIN_PACKAGE_TEST')) {
    $headers = [];
    foreach ($_SERVER as $k => $v) if (strpos($k, 'HTTP_') === 0) $headers[strtolower(str_replace('_', '-', substr($k, 5)))] = (string)$v;
    $ip = securityClientIp();
    if (securityIpIsBanned($ip)) { http_response_code(403); header('Content-Type: application/json'); echo '{"ok":false}'; exit; }
    [$status, $contentType, $body, $filename] = hinPackageHandle([
        'method' => $_SERVER['REQUEST_METHOD'] ?? 'GET', 'headers' => $headers,
        'body' => (string)file_get_contents('php://input', false, null, 0, 70000),
    ], fn(string $b, int $l, int $w) => securityRateAllowSliding($b, $l, $w, $ip)['allowed']);
    if ($filename !== null) { require_once __DIR__ . '/raas-debt-lib.php'; raasDebtNoDownload(); }   // con deuda RaaS no se descarga nada
    http_response_code($status);
    header('Content-Type: ' . $contentType);
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    if ($filename !== null) header('Content-Disposition: attachment; filename="' . $filename . '"');
    echo $body;
    exit;
}
