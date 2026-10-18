<?php
/**
 * POST /api/hin/train
 * Trains a HIN network on a small deterministic demo dataset (hinDemoDataset(), hin-prune-lib.php -- this
 * is a preview/demo tool, not a live telemetry trainer) for the requested steps, then optionally prunes it
 * with Optimal Brain Damage or Optimal Brain Surgeon at the requested sparsity. Stateless: nothing is
 * persisted, the response carries the before/after losses and which parameters were removed. Same origin-
 * check/rate-limit idiom as hin-card-api.php. Runs behind the normal platform-period guard (router.php).
 */
require_once __DIR__ . '/hin-prune-lib.php';
if (!defined('HIN_TRAIN_TEST')) require_once __DIR__ . '/security.php';

function hinTrainSameOrigin(array $h): bool {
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
function hinTrainHandle(array $req, callable $rate): array {
    $m = strtoupper($req['method'] ?? 'GET');
    $h = $req['headers'] ?? [];
    $body = (string)($req['body'] ?? '');
    if ($m !== 'POST') return [405, ['ok' => false, 'error' => 'method']];
    if (!hinTrainSameOrigin($h)) return [403, ['ok' => false, 'error' => 'origin']];
    if (strlen($body) > 2048) return [413, ['ok' => false, 'error' => 'too_large']];
    if (!$rate('hin_train', 15, 3600)) return [429, ['ok' => false, 'error' => 'rate_limited']];
    $d = json_decode($body, true);
    if (!is_array($d)) return [400, ['ok' => false, 'error' => 'json']];

    try {
        $r = hinTrainAndPrune(
            (int)($d['mrn'] ?? 0),
            (float)($d['Ymrn'] ?? ($d['y'] ?? 0)),
            (int)($d['steps'] ?? 0),
            (string)($d['technique'] ?? 'none'),
            (float)($d['sparsity'] ?? 0)
        );
    } catch (Throwable $e) {
        return [400, ['ok' => false, 'error' => 'invalid_request']];
    }

    return [200, [
        'ok' => true, 'mrn' => $r['mrn'], 'Ymrn' => $r['Ymrn'], 'regions' => $r['regions'],
        'paramCount' => $r['paramCount'], 'technique' => $r['technique'], 'steps' => $r['steps'],
        'lossBefore' => $r['lossBefore'], 'lossTrained' => $r['lossTrained'], 'lossPruned' => $r['lossPruned'],
        'removedCount' => $r['removedCount'], 'removedLabels' => $r['removedLabels'], 'sparsity' => $r['sparsity'],
        // The real trained (and, if pruned, post-compensation) parameters -- not just the loss numbers --
        // so a caller can actually USE this network afterward (e.g. /api/hin/export-package), instead of
        // only reporting how training went and discarding the result.
        'state' => ['w' => $r['state']['w'], 'v' => $r['state']['v'], 'b' => $r['state']['b']],
    ]];
}

if (!defined('HIN_TRAIN_TEST')) {
    $headers = [];
    foreach ($_SERVER as $k => $v) if (strpos($k, 'HTTP_') === 0) $headers[strtolower(str_replace('_', '-', substr($k, 5)))] = (string)$v;
    $ip = securityClientIp();
    if (securityIpIsBanned($ip)) { http_response_code(403); header('Content-Type: application/json'); echo '{"ok":false}'; exit; }
    [$status, $payload] = hinTrainHandle([
        'method' => $_SERVER['REQUEST_METHOD'] ?? 'GET', 'headers' => $headers,
        'body' => (string)file_get_contents('php://input', false, null, 0, 70000),
    ], fn(string $b, int $l, int $w) => securityRateAllowSliding($b, $l, $w, $ip)['allowed']);
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}
