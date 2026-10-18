<?php
/**
 * GET /api/hin/export-c?mrn=N&Ymrn=Y&steps=S&status=ST
 * Streams the HIN network as a downloadable, self-contained C header (hin-c-export.php). Read-only, no
 * server-side state changes -- same origin-check-free GET idiom as hashcod-neural.php's /estado route,
 * just rate-limited. Runs behind the normal platform-period guard like the rest of /api/* (router.php).
 */
require_once __DIR__ . '/hin-c-export.php';
if (!defined('HIN_C_EXPORT_TEST')) require_once __DIR__ . '/security.php';

/**
 * @param array $req method, mrn, Ymrn, steps, status (all raw query-string strings)
 * @param callable $rate fn(string $bucket, int $limit, int $windowSec): bool  (false = limit exceeded)
 * @return array [int status, string contentType, string body, ?string filename]
 */
function hinCExportHandle(array $req, callable $rate): array {
    if (strtoupper($req['method'] ?? 'GET') !== 'GET') {
        return [405, 'application/json', json_encode(['ok' => false, 'error' => 'method']), null];
    }
    if (!$rate('hin_c_export', 30, 3600)) {
        return [429, 'application/json', json_encode(['ok' => false, 'error' => 'rate_limited']), null];
    }
    $mrn = (int)($req['mrn'] ?? 0);
    $y = (float)($req['Ymrn'] ?? ($req['y'] ?? 0));
    $steps = max(0, min(10_000_000, (int)($req['steps'] ?? 0)));
    $status = (string)($req['status'] ?? 'sin entrenar');
    if (!in_array($status, ['activo', 'entrenando', 'sin entrenar'], true)) $status = 'sin entrenar';

    try {
        $c = hinExportEmbeddedC($mrn, $y, ['steps' => $steps, 'status' => $status]);
    } catch (Throwable $e) {
        return [400, 'application/json', json_encode(['ok' => false, 'error' => 'invalid_network']), null];
    }
    $filename = hinFileName($mrn, $y) . '.h';
    return [200, 'text/x-chdr; charset=utf-8', $c, $filename];
}

if (!defined('HIN_C_EXPORT_TEST')) {
    $ip = securityClientIp();
    if (securityIpIsBanned($ip)) { http_response_code(403); header('Content-Type: application/json'); echo '{"ok":false}'; exit; }
    [$status, $contentType, $body, $filename] = hinCExportHandle(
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
