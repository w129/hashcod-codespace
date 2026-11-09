<?php
declare(strict_types=1);

// Floci is a development emulator, not a tenant boundary. Each owner must have a separate
// private console/API and runtime set. Only the operator-controlled registry selects it.
const FLOCI_CONSOLE_MAX_REGISTRY = 131072;
const FLOCI_CONSOLE_MAX_REQUEST = 8388608;
const FLOCI_CONSOLE_MAX_RESPONSE = 20971520;
const FLOCI_CONSOLE_PREFIX = '/cloud-services';

function flociConsoleOwner(?array $session): ?string {
    $uid = $session['uid'] ?? null;
    return is_string($uid) && preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $uid)
        && (int)($session['guestUntil'] ?? 0) === 0 ? $uid : null;
}

function flociConsoleOrigin(string $url): ?string {
    if (strlen($url) > 1024 || preg_match('/[\x00-\x20\x7f\\\\]/', $url)) return null;
    $parts = parse_url($url);
    if (!is_array($parts) || !in_array($parts['scheme'] ?? '', ['http', 'https'], true)
        || isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment'])
        || !in_array($parts['path'] ?? '', ['', '/'], true)) return null;
    $host = strtolower((string)($parts['host'] ?? ''));
    if ($host === '' || !preg_match('/^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[[a-f0-9:]+\])$/D', $host)
        || str_contains($host, '..') || in_array(trim($host, '[]'), ['169.254.169.254', '100.100.100.200', 'metadata.google.internal'], true)) return null;
    $port = $parts['port'] ?? ($parts['scheme'] === 'https' ? 443 : 80);
    if ($port < 1 || $port > 65535) return null;
    return $parts['scheme'] . '://' . $host . ':' . $port;
}

/** Invalid configuration fails closed, including accidentally sharing one instance between owners. */
function flociConsoleRegistry(string $raw): ?array {
    if ($raw === '') return [];
    if (strlen($raw) > FLOCI_CONSOLE_MAX_REGISTRY) return null;
    try { $map = json_decode($raw, true, 16, JSON_THROW_ON_ERROR); } catch (JsonException $e) { return null; }
    if (!is_array($map) || (array_is_list($map) && $map !== []) || count($map) > 256) return null;
    $registry = []; $origins = [];
    foreach ($map as $uid => $entry) {
        if (!is_string($uid) || flociConsoleOwner(['uid' => $uid]) === null || !is_array($entry)
            || array_diff(array_keys($entry), ['url', 'token']) !== [] || !is_string($entry['url'] ?? null)) return null;
        $url = flociConsoleOrigin($entry['url']); $token = $entry['token'] ?? '';
        if ($url === null || !is_string($token) || strlen($token) < 32 || strlen($token) > 512 || preg_match('/[\x00-\x20\x7f]/', $token)
            || isset($origins[$url])) return null;
        $origins[$url] = true;
        $registry[$uid] = ['url' => $url, 'token' => $token, 'workspaceId' => substr(hash('sha256', 'floci-v1|' . $uid . '|' . $url), 0, 32)];
    }
    return $registry;
}

function flociConsoleWorkspace(string $uid, ?string $raw = null): ?array {
    if (flociConsoleOwner(['uid' => $uid]) === null) return null;
    $registry = flociConsoleRegistry($raw ?? (string)(getenv('HASHCOD_FLOCI_WORKSPACES') ?: ''));
    return $registry[$uid] ?? null;
}

/** Encoded separators are data only in upstream's explicitly named resource/child ID slots. */
function flociConsoleEncodedIds(string $path): bool {
    $segments = explode('/', $path);
    foreach ($segments as $index => $segment) {
        if (!preg_match('/%2f/i', $segment)) continue;
        if (($segments[1] ?? '') !== 'api' || ($segments[2] ?? '') !== 'clouds'
            || !in_array($segments[3] ?? '', ['aws', 'azure', 'gcp', 'oci'], true) || ($segments[4] ?? '') !== 'services') return false;
        if ($index === 7 && ($segments[6] ?? '') === 'resources') continue;
        if ($index === 9 && ($segments[6] ?? '') === 'resources'
            && in_array($segments[8] ?? '', ['containers', 'collections', 'items', 'nodegroups', 'fargate-profiles', 'triggers', 'environments', 'configuration-profiles'], true)) continue;
        if ($index === 11 && ($segments[6] ?? '') === 'resources'
            && in_array($segments[8] ?? '', ['containers', 'collections'], true) && ($segments[10] ?? '') === 'items') continue;
        if ($index === 7 && ($segments[5] ?? '') === 'configuration' && ($segments[6] ?? '') === 'deployment-strategies') continue;
        return false;
    }
    return true;
}

/** Preserve encoded IDs for Hono; reject traversal, nested encoding and separators in route literals. */
function flociConsolePath(string $path): ?string {
    if (strlen($path) > 4096 || !str_starts_with($path, FLOCI_CONSOLE_PREFIX . '/')) return null;
    $relative = substr($path, strlen(FLOCI_CONSOLE_PREFIX));
    if (preg_match('/[\x00-\x20\x7f\\\\?#]/', $relative) || preg_match('/%(?![a-f0-9]{2})/i', $relative)) return null;
    $decoded = rawurldecode($relative);
    if (preg_match('/[\x00-\x20\x7f\\\\%?#]/', $decoded) || !flociConsoleEncodedIds($relative)
        || preg_match('#(?:^|/)\.{1,2}(?:/|$)#', $decoded) || str_contains($decoded, '//')) return null;
    if ($relative === '/' || preg_match('#^/(?:console|cloud-explorer)(?:/[a-zA-Z0-9._~-]+)*$#D', $decoded)
        || preg_match('#^/(?:settings|hashcod-(?:brand|mark)\.svg|favicon\.ico)$#D', $decoded)
        || preg_match('#^/assets/[a-zA-Z0-9._~/-]+$#D', $decoded)
        || str_starts_with($relative, '/api/')) return $relative;
    return null;
}

/** Strip Floci's unauthenticated account namespaces; the private instance already IS the workspace. */
function flociConsoleQuery(string $query): ?string {
    if (strlen($query) > 8192 || preg_match('/[\x00-\x20\x7f#]/', $query)) return null;
    $parts = [];
    foreach (explode('&', $query) as $part) {
        if ($part === '') continue;
        $key = strtolower(urldecode(explode('=', $part, 2)[0]));
        if (in_array($key, ['account', 'workspace'], true)) continue;
        if (str_starts_with($key, 'account[') || str_starts_with($key, 'workspace[') || str_contains($part, ';')) return null;
        $parts[] = $part;
    }
    return implode('&', $parts);
}

function flociConsoleMarker(array $workspace, array $server, array $query): bool {
    $marker = $server['HTTP_X_HASHCOD_FLOCI_WORKSPACE'] ?? ($query['workspace'] ?? null);
    return is_string($marker) && hash_equals($workspace['workspaceId'], $marker);
}

/** A fixed allow-list: no browser cookie, auth, account override, upstream host or forwarded header. */
function flociConsoleRequestHeaders(array $workspace, array $server): array {
    $headers = ['Accept: */*', 'X-Requested-With: XMLHttpRequest'];
    $contentType = (string)($server['CONTENT_TYPE'] ?? '');
    if ($contentType !== '' && strlen($contentType) <= 200 && !preg_match('/[\r\n\x00]/', $contentType)) $headers[] = 'Content-Type: ' . $contentType;
    if ($workspace['token'] !== '') $headers[] = 'Authorization: Bearer ' . $workspace['token'];
    // This is a server-to-server call authenticated by the instance token. Browser Origin and
    // CORS do not cross this boundary; Hashcod has already checked writes against its own origin.
    return $headers;
}

/** Bounded transport; injectable only for local unit tests, never supplied by the HTTP API. */
function flociConsoleRequest(array $workspace, string $method, string $path, string $query = '', string $body = '', array $server = [], ?callable $transport = null, int $timeout = 25): array {
    // Upstream bulk empty can keep deleting for 120 seconds. Do not start it behind a 25-second
    // relay, where a timeout could suggest a retry while deletion was still running.
    if ($method === 'POST' && preg_match('#^/api/clouds/aws/services/storage/resources/[^/]+/empty$#D', $path))
        return ['status' => 501, 'code' => 'operation_not_supported'];
    if (!in_array($method, ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'], true) || strlen($body) > FLOCI_CONSOLE_MAX_REQUEST
        || flociConsoleOrigin((string)($workspace['url'] ?? '')) === null || $query !== (flociConsoleQuery($query) ?? false)
        || ($path !== '/api/health' && flociConsolePath(FLOCI_CONSOLE_PREFIX . $path) !== $path)) return ['status' => 400, 'code' => 'invalid_request'];
    $request = ['url' => $workspace['url'] . $path . ($query === '' ? '' : '?' . $query), 'method' => $method,
        'headers' => flociConsoleRequestHeaders($workspace, $server), 'body' => $body, 'timeout' => max(1, min(25, $timeout))];
    $response = $transport ? $transport($request) : flociConsoleCurl($request);
    if (!is_array($response) || !is_int($response['status'] ?? null) || !is_string($response['body'] ?? null)
        || strlen($response['body']) > FLOCI_CONSOLE_MAX_RESPONSE) return ['status' => 502, 'code' => 'invalid_response'];
    if ($response['status'] >= 300 && $response['status'] < 400) return ['status' => 502, 'code' => 'redirect_refused'];
    if ($response['status'] < 200 || $response['status'] >= 300) {
        $status = in_array($response['status'], [400, 401, 403, 404, 409, 413, 422, 429, 501, 503], true) ? $response['status'] : 502;
        return ['status' => $status, 'code' => $status === 501 ? 'operation_not_implemented' : 'runtime_unavailable'];
    }
    return ['status' => $response['status'], 'body' => $response['body'], 'type' => (string)($response['type'] ?? 'application/octet-stream'),
        'disposition' => (string)($response['disposition'] ?? ''), 'thumbnail' => (string)($response['thumbnail'] ?? '')];
}

function flociConsoleCurl(array $request): array {
    if (!function_exists('curl_init')) return ['status' => 0, 'body' => ''];
    $out = ''; $headers = []; $oversized = false;
    $ch = curl_init($request['url']);
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $request['method'], CURLOPT_HTTPHEADER => $request['headers'],
        CURLOPT_FOLLOWLOCATION => false, CURLOPT_MAXREDIRS => 0, CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS, CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_CONNECTTIMEOUT => min(5, $request['timeout']), CURLOPT_TIMEOUT => $request['timeout'], CURLOPT_NOSIGNAL => true,
        CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$out, &$oversized): int {
            if (strlen($out) + strlen($chunk) > FLOCI_CONSOLE_MAX_RESPONSE) { $oversized = true; return 0; }
            $out .= $chunk; return strlen($chunk);
        },
        CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$headers): int {
            $length = strlen($line); $pair = explode(':', $line, 2);
            if (count($pair) === 2 && in_array(strtolower($pair[0]), ['content-type', 'content-disposition', 'x-hashcod-thumbnail'], true)) $headers[strtolower($pair[0])] = trim($pair[1]);
            return $length;
        }]);
    if (in_array($request['method'], ['POST', 'PUT', 'PATCH', 'DELETE'], true)) curl_setopt($ch, CURLOPT_POSTFIELDS, $request['body']);
    if ($request['method'] === 'HEAD') curl_setopt($ch, CURLOPT_NOBODY, true);
    curl_exec($ch); $errno = curl_errno($ch); $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE); curl_close($ch);
    return ['status' => $errno || $oversized ? 0 : $status, 'body' => $out, 'type' => $headers['content-type'] ?? 'application/octet-stream',
        'disposition' => $headers['content-disposition'] ?? '', 'thumbnail' => $headers['x-hashcod-thumbnail'] ?? ''];
}

/** Only validated worker thumbnails may render inline; originals keep the attachment policy. */
function flociConsolePreviewAllowed(string $method, string $path, string $query, array $response): bool {
    if ($method !== 'GET' || ($response['thumbnail'] ?? '') !== '1' || ($response['status'] ?? 0) !== 200
        || ($response['type'] ?? '') !== 'image/png'
        || !preg_match('#^/api/clouds/(?:aws|azure|gcp)/services/storage/resources/[^/]+/object$#D', $path)) return false;
    $flags = [];
    foreach (explode('&', $query) as $part) {
        $pair = explode('=', $part, 2);
        if (urldecode($pair[0]) === 'hashcod_thumbnail') $flags[] = urldecode($pair[1] ?? '');
    }
    if ($flags !== ['768']) return false;
    $body = $response['body'] ?? '';
    if (!is_string($body) || strlen($body) < 33 || strlen($body) > 2 * 1024 * 1024
        || substr($body, 0, 16) !== "\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR") return false;
    $size = unpack('Nwidth/Nheight', substr($body, 16, 8));
    return $size['width'] > 0 && $size['width'] <= 768 && $size['height'] > 0 && $size['height'] <= 768;
}

function flociConsoleStatus(?array $workspace, ?callable $transport = null): array {
    if ($workspace === null) return ['ok' => true, 'configured' => false, 'ready' => false, 'code' => 'not_provisioned'];
    $response = flociConsoleRequest($workspace, 'GET', '/api/health', '', '', [], $transport, 8);
    $data = isset($response['body']) ? json_decode($response['body'], true) : null;
    $ready = $response['status'] === 200 && is_array($data) && ($data['status'] ?? '') === 'ok';
    return ['ok' => true, 'configured' => true, 'ready' => $ready, 'code' => $ready ? 'ready' : 'runtime_unavailable',
        'workspaceId' => $workspace['workspaceId']];
}

function flociConsoleHtml(string $html, string $workspaceId): string {
    $tag = '<meta name="hashcod-floci-workspace" content="' . htmlspecialchars($workspaceId, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') . '">';
    return str_ireplace('</head>', $tag . '</head>', $html);
}

function flociConsoleDownloadDisposition(string $value): string {
    $name = '';
    if (preg_match("/filename\\*=UTF-8''([^;]+)/i", $value, $match)) $name = rawurldecode(trim($match[1]));
    elseif (preg_match('/filename="([^"\r\n]*)"/i', $value, $match)) $name = $match[1];
    elseif (preg_match('/filename=([^;\r\n]+)/i', $value, $match)) $name = trim($match[1]);
    $name = basename(str_replace('\\', '/', $name));
    $name = trim((string)preg_replace('/[\x00-\x1f\x7f"]/', '_', $name), '. ');
    if ($name === '' || strlen($name) > 180 || preg_match('//u', $name) !== 1) $name = 'cloud-download.bin';
    $ascii = (string)preg_replace('/[^\x20-\x7e]/', '_', $name);
    return 'attachment; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode($name);
}

function flociConsoleJson(array $data, int $status = 200): never {
    http_response_code($status); header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: private, no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit;
}

