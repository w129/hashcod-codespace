<?php
/**
 * GET /api/hin/export-package?mrn=N&Ymrn=Y&steps=S&status=ST
 * Streams the single signed export .zip (card.svg + hin-package.json, hin-package-lib.php) for a HIN
 * network -- the one export this tool offers now, replacing the old per-framework/format buttons. Read-
 * only, no server-side state changes. Runs behind the normal platform-period guard like the rest of
 * /api/* (router.php).
 */
require_once __DIR__ . '/hin-package-lib.php';
if (!defined('HIN_PACKAGE_TEST')) require_once __DIR__ . '/security.php';

/**
 * @param array $req method, mrn, Ymrn, steps, status (raw query-string strings)
 * @param callable $rate fn(string $bucket, int $limit, int $windowSec): bool  (false = limit exceeded)
 * @return array [int status, string contentType, string body, ?string filename]
 */
function hinPackageHandle(array $req, callable $rate): array {
    if (strtoupper($req['method'] ?? 'GET') !== 'GET') {
        return [405, 'application/json', json_encode(['ok' => false, 'error' => 'method']), null];
    }
    if (!$rate('hin_export_package', 20, 3600)) {
        return [429, 'application/json', json_encode(['ok' => false, 'error' => 'rate_limited']), null];
    }
    $mrn = (int)($req['mrn'] ?? 0);
    $y = (float)($req['Ymrn'] ?? ($req['y'] ?? 0));
    $steps = max(0, min(10_000_000, (int)($req['steps'] ?? 0)));
    $status = (string)($req['status'] ?? 'sin entrenar');

    try {
        $out = hinPackageBuild($mrn, $y, $steps, $status);
    } catch (Throwable $e) {
        return [400, 'application/json', json_encode(['ok' => false, 'error' => 'invalid_network']), null];
    }
    return [200, 'application/zip', $out['zip'], $out['filename']];
}

if (!defined('HIN_PACKAGE_TEST')) {
    $ip = securityClientIp();
    if (securityIpIsBanned($ip)) { http_response_code(403); header('Content-Type: application/json'); echo '{"ok":false}'; exit; }
    [$status, $contentType, $body, $filename] = hinPackageHandle(
        ['method' => $_SERVER['REQUEST_METHOD'] ?? 'GET', 'mrn' => $_GET['mrn'] ?? '', 'Ymrn' => $_GET['Ymrn'] ?? '', 'steps' => $_GET['steps'] ?? '', 'status' => $_GET['status'] ?? ''],
        fn(string $b, int $l, int $w) => securityRateAllowSliding($b, $l, $w, $ip)['allowed']
    );
    http_response_code($status);
    header('Content-Type: ' . $contentType);
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    if ($filename !== null) header('Content-Disposition: attachment; filename="' . $filename . '"');
    echo $body;
    exit;
}
