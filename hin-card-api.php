<?php
/**
 * HIN card crypto API (see hin-card-sign.php):
 *   POST /api/hin/sign-card      sign a HIN network package (ML-DSA-87) and store it; returns its id
 *   GET  /api/hin/activate-card  re-verify a card by id -- what scanning its QR hits -- and mark it active
 * Runs behind the normal platform-period guard like the rest of /api/* (router.php); its own origin check
 * and rate limits apply on top, same idiom as hashcod-neural.php.
 */
require_once __DIR__ . '/hin-card-sign.php';
if (!defined('HIN_CARD_TEST')) require_once __DIR__ . '/security.php';

function hinCardSameOrigin(array $h): bool {
    $site = strtolower(trim((string)($h['sec-fetch-site'] ?? '')));
    if (!in_array($site, ['', 'same-origin', 'same-site', 'none'], true)) return false;
    $origin = trim((string)($h['origin'] ?? '')); if ($origin === '') return true;
    $o = parse_url($origin); $host = strtolower(trim((string)($h['x-forwarded-host'] ?? $h['host'] ?? ''))); $host = preg_replace('/\s*,.*$/', '', $host);
    return is_array($o) && !empty($o['host']) && strtolower($o['host'] . (isset($o['port']) ? ':' . $o['port'] : '')) === $host;
}

/**
 * @param array $req method, route (sign-card|activate-card), headers (lower-case keys), body (raw), id (query string)
 * @param callable $rate fn(string $bucket, int $limit, int $windowSec): bool  (false = limit exceeded)
 * @return array [int status, array payload]
 */
function hinCardHandle(array $req, callable $rate): array {
    $m = strtoupper($req['method'] ?? 'GET'); $h = $req['headers'] ?? []; $body = (string)($req['body'] ?? '');
    switch ($req['route'] ?? '') {
        case 'sign-card':
            if ($m !== 'POST') return [405, ['ok' => false, 'error' => 'method']];
            if (!hinCardSameOrigin($h)) return [403, ['ok' => false, 'error' => 'origin']];
            if (strlen($body) > 2048) return [413, ['ok' => false, 'error' => 'too_large']];
            if (!$rate('hin_card_sign', 20, 3600)) return [429, ['ok' => false, 'error' => 'rate_limited']];
            $d = json_decode($body, true); if (!is_array($d)) return [400, ['ok' => false, 'error' => 'json']];
            try {
                $record = hinCardSign((int)($d['mrn'] ?? 0), (float)($d['Ymrn'] ?? ($d['y'] ?? 0)), (int)($d['steps'] ?? 0), (string)($d['status'] ?? ''));
            } catch (Throwable $e) {
                return [400, ['ok' => false, 'error' => 'invalid_card']];
            }
            $sig = $record['package']['signature'];
            return [200, [
                'ok' => true, 'id' => $record['id'], 'algorithm' => $sig['algorithm'],
                'public_key_b64' => $sig['public_key_b64'], 'signature_b64' => $sig['signature_b64'],
                'created_at' => $record['created_at'], 'package' => $record['package'],
            ]];
        case 'activate-card':
            if ($m !== 'GET') return [405, ['ok' => false, 'error' => 'method']];
            if (!$rate('hin_card_activate', 60, 3600)) return [429, ['ok' => false, 'error' => 'rate_limited']];
            $id = (string)($req['id'] ?? '');
            if (!preg_match('/^[a-f0-9]{24}$/', $id)) return [400, ['ok' => false, 'error' => 'invalid_id']];
            $result = hinCardActivate($id);
            if (empty($result['ok'])) return [404, ['ok' => false, 'error' => $result['error'] ?? 'not_found']];
            $package = $result['record']['package'];
            return [200, ['ok' => true, 'status' => $result['record']['status'], 'activated_at' => $result['record']['activated_at'],
                'network' => ['name' => $package['name'], 'mrn' => $package['mrn'], 'Ymrn' => $package['Ymrn'],
                    'regions' => $package['capacity']['regions'], 'training' => $package['training']]]];
    }
    return [404, ['ok' => false, 'error' => 'route']];
}

if (!defined('HIN_CARD_TEST')) {
    $path = (string)parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
    $route = preg_match('~^/api/hin/(sign-card|activate-card)$~', $path, $mm) ? $mm[1] : '';
    $headers = []; foreach ($_SERVER as $k => $v) if (strpos($k, 'HTTP_') === 0) $headers[strtolower(str_replace('_', '-', substr($k, 5)))] = (string)$v;
    $ip = securityClientIp();
    if (securityIpIsBanned($ip)) { http_response_code(403); header('Content-Type: application/json'); echo '{"ok":false}'; exit; }
    [$status, $payload] = hinCardHandle([
        'method' => $_SERVER['REQUEST_METHOD'] ?? 'GET', 'route' => $route, 'headers' => $headers,
        'body' => (string)file_get_contents('php://input', false, null, 0, 70000),
        'id' => $_GET['id'] ?? '',
    ], fn(string $b, int $l, int $w) => securityRateAllowSliding($b, $l, $w, $ip)['allowed']);
    http_response_code($status); header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store'); header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE); exit;
}
