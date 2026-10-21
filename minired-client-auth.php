<?php
declare(strict_types=1);

/** These capabilities authorize only the minired bridge, never a platform login. */
const MINIRED_CLIENT_KIND = 'minired-client-v1';
const MINIRED_CLIENT_SCOPE = 'minired';
const MINIRED_CLIENT_TTL = 900;

function miniredUid($value): bool {
    return is_string($value) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $value) === 1;
}

function miniredExpectedOrigin(array $server): ?string {
    $host = strtolower((string)($server['HTTP_HOST'] ?? ''));
    if (!preg_match('/^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[[0-9a-f:]+\])(?::[0-9]{1,5})?$/D', $host)) return null;
    $loopback = in_array($server['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true);
    $https = (!empty($server['HTTPS']) && $server['HTTPS'] !== 'off') || (int)($server['SERVER_PORT'] ?? 0) === 443;
    // Only the local reverse proxy may describe its original TLS connection.
    if ($loopback && (strtolower((string)($server['HTTP_X_L8_RAILWAY_PROTO'] ?? '')) === 'https'
        || strtolower((string)($server['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https')) $https = true;
    return ($https ? 'https://' : 'http://') . $host;
}

function miniredOriginAllowed(array $server, string $origin, bool $bearer, bool $mutation): bool {
    $supplied = $server['HTTP_ORIGIN'] ?? null;
    $site = strtolower((string)($server['HTTP_SEC_FETCH_SITE'] ?? ''));
    if ($supplied !== null && (!is_string($supplied) || !hash_equals($origin, $supplied))) return false;
    if (!$mutation) return true;
    if ($site !== '' && $site !== 'same-origin' && $site !== 'none') return false;
    if ($supplied !== null) return true;
    // Native CLI clients use a scoped capability. Cookies alone never prove a CLI origin.
    return $bearer || $site === 'same-origin';
}

function miniredClientClaims(array $session, array $period, string $host, string $origin, string $policy, int $now): ?array {
    if (!miniredUid($session['uid'] ?? null)) return null;
    foreach (['exp', 'ca', 'ep'] as $key) if (!is_int($session[$key] ?? null) || $session[$key] < 0) return null;
    if (($period['state'] ?? '') !== 'active' || !is_int($period['expiresAt'] ?? null)) return null;
    $pro = is_int($period['proExpiresAt'] ?? null) ? $period['proExpiresAt'] : 0;
    $trial = is_int($period['trialEndsAt'] ?? null) ? $period['trialEndsAt'] : 0;
    $tools = min($period['expiresAt'], max($pro, $trial));
    $exp = min($now + MINIRED_CLIENT_TTL, $session['exp'], $period['expiresAt'], $tools);
    if ($exp <= $now) return null;
    return ['kind' => MINIRED_CLIENT_KIND, 'scope' => MINIRED_CLIENT_SCOPE, 'host' => $host, 'origin' => $origin,
        'uid' => $session['uid'], 'iat' => $now, 'exp' => $exp, 'auth_exp' => $session['exp'],
        'period_until' => $period['expiresAt'], 'tools_until' => $tools, 'ca' => $session['ca'], 'ep' => $session['ep'], 'policy' => $policy];
}

function miniredValidateClientClaims(?array $data, string $host, string $origin, string $policy, int $now, callable $stillValid): ?array {
    if ($data === null || ($data['kind'] ?? '') !== MINIRED_CLIENT_KIND || ($data['scope'] ?? '') !== MINIRED_CLIENT_SCOPE
        || ($data['host'] ?? '') !== $host || ($data['origin'] ?? '') !== $origin || ($data['policy'] ?? '') !== $policy
        || !miniredUid($data['uid'] ?? null)) return null;
    foreach (['iat', 'exp', 'auth_exp', 'period_until', 'tools_until', 'ca', 'ep'] as $key) {
        if (!is_int($data[$key] ?? null) || $data[$key] < 0) return null;
    }
    if ($data['iat'] > $now || $data['iat'] < $now - MINIRED_CLIENT_TTL || $data['exp'] <= $now
        || $data['exp'] <= $data['iat'] || $data['exp'] > $data['iat'] + MINIRED_CLIENT_TTL
        || $data['exp'] > min($data['auth_exp'], $data['period_until'], $data['tools_until'])
        || $data['tools_until'] > $data['period_until'] || $data['ca'] > $data['iat']) return null;
    $session = ['uid' => $data['uid'], 'email' => '', 'exp' => $data['auth_exp'], 'ca' => $data['ca'], 'ep' => $data['ep']];
    return $stillValid($session) ? ['uid' => $data['uid'], 'mode' => 'bearer', 'claims' => $data] : null;
}

/** null means no header; false means an invalid header, which must not fall back to cookies. */
function miniredBearerHeader(array $server) {
    $header = $server['HTTP_AUTHORIZATION'] ?? $server['REDIRECT_HTTP_AUTHORIZATION'] ?? null;
    if ($header === null) return null;
    if (!is_string($header) || strlen($header) > 8192 || !preg_match('/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/D', $header, $match)) return false;
    return $match[1];
}
