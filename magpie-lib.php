<?php
declare(strict_types=1);
/** Pure validation and encryption for the per-user Magpie connector; no platform state or credentials are read here. */
const MAGPIE_MAX_UPLOAD = 16777216;
const MAGPIE_MAX_RESPONSE = 33554432;

function magpieB64(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
function magpieUnb64(string $s): ?string {
    if ($s === '' || preg_match('/^[A-Za-z0-9_-]+$/D', $s) !== 1) return null;
    $v = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
    return is_string($v) && magpieB64($v) === $s ? $v : null;
}
function magpieSeal(array $data, string $secret, string $purpose, string $binding): string {
    $iv = random_bytes(12);
    $key = hash_hkdf('sha256', $secret, 32, 'hashcod-magpie-v1|' . $purpose);
    $plain = json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
    $cipher = openssl_encrypt($plain, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag, 'hashcod-magpie-v1|' . $purpose . '|' . $binding, 16);
    if (!is_string($cipher)) throw new RuntimeException('Magpie encryption unavailable');
    return magpieB64($iv . $tag . $cipher);
}
function magpieOpen(string $token, string $secret, string $purpose, string $binding, int $now, int $maxTtl): ?array {
    if (strlen($token) > 4096) return null;
    $raw = magpieUnb64($token);
    if ($raw === null || strlen($raw) < 30) return null;
    $key = hash_hkdf('sha256', $secret, 32, 'hashcod-magpie-v1|' . $purpose);
    $plain = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16), 'hashcod-magpie-v1|' . $purpose . '|' . $binding);
    $data = is_string($plain) ? json_decode($plain, true) : null;
    if (!is_array($data) || !is_int($data['exp'] ?? null) || $data['exp'] <= $now || $data['exp'] > $now + $maxTtl) return null;
    return $data;
}
function magpieOrigin(string $url): ?string {
    if (strlen($url) > 300 || preg_match('/[\x00-\x20\x7f\\\\]/', $url)) return null;
    $u = parse_url($url);
    if (!is_array($u) || ($u['scheme'] ?? '') !== 'https' || isset($u['user']) || isset($u['pass']) || isset($u['query']) || isset($u['fragment']) || (isset($u['port']) && $u['port'] !== 443) || !in_array($u['path'] ?? '', ['', '/'], true)) return null;
    $host = strtolower($u['host'] ?? '');
    if (strlen($host) > 253 || preg_match('/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/D', $host) !== 1) return null;
    return 'https://' . $host;
}
function magpieIpIn(string $ip, string $cidr): bool {
    [$network, $bits] = explode('/', $cidr);
    $a = @inet_pton($ip); $b = @inet_pton($network); $bits = (int)$bits;
    if ($a === false || $b === false || strlen($a) !== strlen($b)) return false;
    $bytes = intdiv($bits, 8); $rem = $bits % 8;
    return substr($a, 0, $bytes) === substr($b, 0, $bytes) && ($rem === 0 || ((ord($a[$bytes]) ^ ord($b[$bytes])) & (255 << (8 - $rem))) === 0);
}
function magpiePublicIp(string $ip): bool {
    if (!filter_var($ip, FILTER_VALIDATE_IP)) return false;
    if (strpos($ip, ':') !== false) {
        if (!magpieIpIn($ip, '2000::/3')) return false;
        foreach (['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20'] as $net) if (magpieIpIn($ip, $net)) return false;
    } else {
        foreach (['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3'] as $net) if (magpieIpIn($ip, $net)) return false;
    }
    return true;
}
function magpieResolve(string $origin): string {
    $host = (string)parse_url($origin, PHP_URL_HOST);
    $records = @dns_get_record($host, DNS_A | DNS_AAAA);
    if (!is_array($records) || $records === []) throw new RuntimeException('Magpie DNS unavailable');
    $ips = [];
    foreach ($records as $record) {
        $ip = $record['ip'] ?? $record['ipv6'] ?? null;
        if ($ip === null) continue;
        if (!is_string($ip) || !magpiePublicIp($ip)) throw new RuntimeException('Magpie address unavailable');
        $ips[] = $ip;
    }
    if ($ips === []) throw new RuntimeException('Magpie address unavailable');
    return $ips[0];
}
/** Preserve percent-encoding for upstream while rejecting traversal at every decoding depth. */
function magpiePath(string $path): ?string {
    if ($path === '' || $path[0] !== '/' || strlen($path) > 8192 || str_contains($path, ' ') || strpbrk($path, '?#') !== false) return null;
    $test = $path;
    for ($i = 0; $i < 6; $i++) {
        if (preg_match('/[\x00-\x1f\x7f\\\\]/', $test) || str_starts_with($test, '//') || preg_match('~(?:^|/)\.{1,2}(?:/|$)~', $test)) return null;
        $decoded = rawurldecode($test);
        if ($decoded === $test) return $path;
        $test = $decoded;
    }
    return null;
}
/** Go's URL.Path is decoded once; classify reserved routes the same way. */
function magpiePluginToken(string $path): ?string {
    return preg_match('~^/_magpie/plugin/([a-f0-9]{32})(?:/|$)~D', rawurldecode($path), $m) === 1 ? $m[1] : null;
}
function magpieScopeAllows(array $ticket, string $path, string $method): bool {
    if (($ticket['scope'] ?? '') === 'window') return true;
    return ($ticket['scope'] ?? '') === 'plugin'
        && in_array($method, ['GET', 'HEAD', 'OPTIONS'], true)
        && is_string($ticket['pluginToken'] ?? null)
        && magpiePluginToken($path) !== null
        && hash_equals($ticket['pluginToken'], (string)magpiePluginToken($path));
}
function magpieQuery(string $query): bool {
    if (strlen($query) > 8192 || preg_match('/[\x00-\x20\x7f#]/', $query)) return false;
    // The connector supplies the upstream cookie itself; never accept a login key from the embedded page's URL.
    parse_str($query, $parsed);
    return !array_key_exists('k', $parsed);
}
function magpieKeyValid(string $key): bool { return preg_match('/^[A-Za-z0-9._~-]{16,256}$/D', $key) === 1; }
function magpieConfigValid(array $data, ?string $owner = null): bool {
    return is_string($data['url'] ?? null) && magpieOrigin($data['url']) === $data['url']
        && is_string($data['key'] ?? null) && magpieKeyValid($data['key'])
        && is_string($data['cookieName'] ?? null) && preg_match('/^magpie_web_[0-9]{1,5}$/D', $data['cookieName']) === 1
        && is_string($data['owner'] ?? null) && $data['owner'] !== ''
        && ($owner === null || hash_equals($owner, $data['owner']));
}
function magpieSameOrigin(array $server, string $expected): bool {
    if (($server['HTTP_X_REQUESTED_WITH'] ?? '') !== 'XMLHttpRequest') return false;
    $site = $server['HTTP_SEC_FETCH_SITE'] ?? '';
    if ($site !== '' && $site !== 'same-origin') return false;
    $origin = $server['HTTP_ORIGIN'] ?? '';
    return $origin !== '' ? hash_equals($expected, $origin) : $site === 'same-origin';
}
function magpieRedirect(string $location, string $origin, string $prefix): ?string {
    if (str_starts_with($location, $origin . '/')) $location = substr($location, strlen($origin));
    $u = parse_url($location);
    if (!is_array($u) || isset($u['scheme']) || isset($u['host']) || isset($u['fragment']) || magpiePath($u['path'] ?? '') === null || !magpieQuery($u['query'] ?? '')) return null;
    return $prefix . ltrim($location, '/');
}
/** The transport pins a freshly checked public DNS address and never follows redirects or environment proxies. */
function magpieRequest(string $origin, string $target, string $method = 'GET', string $body = '', array $headers = [], int $timeout = 45): array {
    if (!function_exists('curl_init')) throw new RuntimeException('Magpie transport unavailable');
    if (magpieOrigin($origin) !== $origin || strlen($body) > MAGPIE_MAX_UPLOAD || !in_array($method, ['GET', 'HEAD', 'POST'], true)) throw new RuntimeException('Magpie request invalid');
    $ip = magpieResolve($origin);
    $host = (string)parse_url($origin, PHP_URL_HOST);
    $ch = curl_init($origin . $target);
    if ($ch === false) throw new RuntimeException('Magpie transport unavailable');
    $response = ''; $responseHeaders = []; $headerBytes = 0;
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROXY => '', CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => max(1, min(45, $timeout)), CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_RESOLVE => [$host . ':443:' . (strpos($ip, ':') !== false ? '[' . $ip . ']' : $ip)],
        CURLOPT_HTTPHEADER => array_merge(['Accept-Encoding: identity', 'Origin: ' . $origin], $headers), CURLOPT_NOBODY => $method === 'HEAD',
        CURLOPT_HEADERFUNCTION => static function ($ch, string $line) use (&$responseHeaders, &$headerBytes): int {
            $headerBytes += strlen($line); if ($headerBytes > 65536) return 0;
            if (preg_match('/^HTTP\//', $line)) $responseHeaders = [];
            $parts = explode(':', $line, 2);
            if (count($parts) === 2) $responseHeaders[strtolower(trim($parts[0]))][] = trim($parts[1]);
            return strlen($line);
        },
        CURLOPT_WRITEFUNCTION => static function ($ch, string $chunk) use (&$response): int {
            if (strlen($response) + strlen($chunk) > MAGPIE_MAX_RESPONSE) return 0;
            $response .= $chunk; return strlen($chunk);
        },
    ]);
    if ($method === 'POST') curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    $ok = curl_exec($ch); $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE); curl_close($ch);
    if ($ok === false || $status < 100) throw new RuntimeException('Magpie instance unavailable');
    return ['status' => $status, 'headers' => $responseHeaders, 'body' => $response];
}
