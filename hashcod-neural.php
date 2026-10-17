<?php
/**
 * Routes of the mini neural network (see neural-net.php):
 *   GET  /api/neural/estado    weights + current evaluation (public, exempt from the platform-period guard — see router.php)
 *   POST /api/neural/sesion    session pulses from the browser (hb / bye, optional prev = a session that never closed)
 *   POST /api/neural/webhook   GitHub activity, signed (HMAC-SHA256 over "<timestamp>.<body>" with HASHCOD_NEURAL_WEBHOOK_SECRET); disabled without that secret
 */
require_once __DIR__ . '/neural-net.php';
if (!defined('NEURAL_TEST')) require_once __DIR__ . '/security.php';

function neuralSameOrigin(array $h): bool {
    $site = strtolower(trim((string)($h['sec-fetch-site'] ?? '')));
    if (!in_array($site, ['', 'same-origin', 'same-site', 'none'], true)) return false;
    $origin = trim((string)($h['origin'] ?? '')); if ($origin === '') return true;
    $o = parse_url($origin); $host = strtolower(trim((string)($h['x-forwarded-host'] ?? $h['host'] ?? ''))); $host = preg_replace('/\s*,.*$/', '', $host);
    return is_array($o) && !empty($o['host']) && strtolower($o['host'] . (isset($o['port']) ? ':' . $o['port'] : '')) === $host;
}

/**
 * @param array $req method, route (estado|sesion|webhook), headers (lower-case keys), body (raw), period (['active'=>bool,'days'=>int]), secret
 * @param callable $rate fn(string $bucket, int $limit, int $windowSec): bool  (false = limit exceeded)
 * @return array [int status, array payload]
 */
function neuralHandle(array $req, callable $rate): array {
    if (!neuralEnabled()) return [404, ['ok' => false, 'error' => 'disabled']];
    $m = strtoupper($req['method'] ?? 'GET'); $h = $req['headers'] ?? []; $body = (string)($req['body'] ?? '');
    switch ($req['route'] ?? '') {
        case 'estado':
            if ($m !== 'GET') return [405, ['ok' => false, 'error' => 'method']];
            if (!$rate('neural_read', 60, 60)) return [429, ['ok' => false, 'error' => 'rate_limited']];
            return [200, ['ok' => true] + neuralStatus()];
        case 'sesion':
            if ($m !== 'POST') return [405, ['ok' => false, 'error' => 'method']];
            if (!neuralSameOrigin($h)) return [403, ['ok' => false, 'error' => 'origin']];
            if (strlen($body) > 4096) return [413, ['ok' => false, 'error' => 'too_large']];
            if (!$rate('neural_pulse', 40, 60)) return [429, ['ok' => false, 'error' => 'rate_limited']];
            $d = json_decode($body, true); if (!is_array($d)) return [400, ['ok' => false, 'error' => 'json']];
            $sid = (string)($d['sid'] ?? ''); $tipo = (string)($d['tipo'] ?? '');
            if (!preg_match('/^[a-f0-9]{16,32}$/', $sid) || !in_array($tipo, ['hb', 'bye'], true)) return [400, ['ok' => false, 'error' => 'invalid']];
            // The period (active? how many days?) comes from the signed platform cookie the server already verified, never from the body.
            $d['periodo_activo'] = !empty($req['period']['active']); $d['periodo_dias'] = (int)($req['period']['days'] ?? 0);
            $trained = false; $canTrain = $rate('neural_train', 10, 3600);   // at most 10 training steps per IP per hour
            if (!empty($d['prev']) && is_string($d['prev']) && $d['prev'] !== $sid && $canTrain) $trained = neuralDropped($d['prev']) !== null;
            if ($tipo === 'bye' && !$canTrain) { neuralPulse($sid, 'hb', $d); return [200, ['ok' => true, 'learned' => false]]; }   // keep the data, skip the step
            $r = neuralPulse($sid, $tipo, $d);
            return [200, ['ok' => true, 'learned' => $trained || $r !== null]];
        case 'webhook':
            if ($m !== 'POST') return [405, ['ok' => false, 'error' => 'method']];
            $secret = (string)($req['secret'] ?? ''); if ($secret === '') return [404, ['ok' => false, 'error' => 'disabled']];
            if (strlen($body) > 65536) return [413, ['ok' => false, 'error' => 'too_large']];
            if (!$rate('neural_webhook', 30, 60)) return [429, ['ok' => false, 'error' => 'rate_limited']];
            $ts = (int)($h['x-neural-timestamp'] ?? 0);
            if (!neuralVerifyWebhook($body, (string)($h['x-neural-signature'] ?? ''), $secret, $ts)) return [401, ['ok' => false, 'error' => 'signature']];
            $delivery = preg_replace('/[^A-Za-z0-9_-]/', '', (string)($h['x-neural-delivery'] ?? '')); if ($delivery === '') return [400, ['ok' => false, 'error' => 'delivery']];
            $fresh = false; neuralUpdate('neural-dlv', substr($delivery, 0, 60), function (?array $d) use (&$fresh) { if ($d !== null) return null; $fresh = true; return ['at' => time()]; }, 86400);
            if (!$fresh) return [200, ['ok' => true, 'duplicate' => true]];   // a replay of a delivery already counted
            $e = json_decode($body, true); $event = is_array($e) ? (string)($e['event'] ?? '') : '';
            $counts = $event === 'push' ? ($e['ref'] ?? '') === 'refs/heads/main' : ($event === 'pull_request' && !empty($e['merged']));
            if ($counts) neuralNoteRepoEvent(time());
            return [200, ['ok' => true, 'counted' => $counts]];
    }
    return [404, ['ok' => false, 'error' => 'route']];
}

if (!defined('NEURAL_TEST')) {
    $path = (string)parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
    $route = preg_match('~^/api/neural/(estado|sesion|webhook)$~', $path, $mm) ? $mm[1] : '';
    $headers = []; foreach ($_SERVER as $k => $v) if (strpos($k, 'HTTP_') === 0) $headers[strtolower(str_replace('_', '-', substr($k, 5)))] = (string)$v;
    $period = ['active' => false, 'days' => 0];
    if ($route === 'sesion') { require_once __DIR__ . '/platform-period-lib.php'; $period = ['active' => platformPeriodActive(), 'days' => (int)((platformPeriodData()['days'] ?? 0))]; }
    $ip = securityClientIp();
    if (securityIpIsBanned($ip)) { http_response_code(403); header('Content-Type: application/json'); echo '{"ok":false}'; exit; }
    [$status, $payload] = neuralHandle(['method' => $_SERVER['REQUEST_METHOD'] ?? 'GET', 'route' => $route, 'headers' => $headers, 'body' => (string)file_get_contents('php://input', false, null, 0, 70000),
        'period' => $period, 'secret' => $route === 'webhook' ? (string)secretGet('HASHCOD_NEURAL_WEBHOOK_SECRET', '') : ''],
        fn(string $b, int $l, int $w) => securityRateAllowSliding($b, $l, $w, $ip)['allowed']);
    http_response_code($status); header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store'); header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE); exit;
}
