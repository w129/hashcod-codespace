<?php
declare(strict_types=1);
require_once __DIR__ . '/magpie-lib.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/platform-period-lib.php';

const MAGPIE_CONFIG_COOKIE = 'hashcod_magpie_v1';
function magpiePlatformOrigin(): string { return mldsaScheme() . '://' . mldsaHost(); }
function magpieJson(array $data, int $status = 200): void {
    http_response_code($status); header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store'); header('X-Content-Type-Options: nosniff'); header('Referrer-Policy: no-referrer');
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
}
function magpieOwner(): string {
    $session = hashcodAuthSession();
    if ($session !== null) return 'account:' . $session['uid'];
    if (hashcodAuthRequired() || !platformPeriodActive()) throw new RuntimeException('Platform session required');
    return 'desktop:' . hash('sha256', (string)($_COOKIE['hashcod_platform_period_v1'] ?? '') . '|' . mldsaUa());
}
function magpieSaved(string $owner): ?array {
    $data = magpieOpen((string)($_COOKIE[MAGPIE_CONFIG_COOKIE] ?? ''), mldsaAccessSecret(), 'config', magpiePlatformOrigin() . '|' . $owner, time(), 30 * 86400);
    return $data !== null && magpieConfigValid($data, $owner) ? $data : null;
}
function magpieConfigCookie(string $token, int $expires): void {
    setcookie(MAGPIE_CONFIG_COOKIE, $token, ['expires' => $expires, 'path' => '/api/magpie', 'secure' => mldsaHttps(), 'httponly' => true, 'samesite' => 'Strict']);
}
function magpieRate(string $bucket, int $limit, string $identity): bool {
    $rate = securityRateAllowSliding('magpie_' . $bucket, $limit, 60, hash('sha256', $identity));
    if ($rate['allowed']) return true;
    header('Retry-After: ' . max(1, (int)$rate['retry_after']));
    magpieJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un momento.'], 429); return false;
}
function magpieSession(array $data): array {
    $expires = time() + 600;
    $data['exp'] = $expires; $data['nonce'] = magpieB64(random_bytes(18)); $data['scope'] = 'window';
    $ticket = magpieSeal($data, mldsaAccessSecret(), 'session', magpiePlatformOrigin() . '|' . mldsaUa());
    if (strlen($ticket) > 4096) throw new RuntimeException('Magpie session unavailable');
    return ['ok' => true, 'configured' => true, 'url' => $data['url'], 'src' => '/apps/magpie/' . $ticket . '/', 'expiresAt' => $expires];
}
function magpieVerifyInstance(string $origin, string $key): string {
    $login = magpieRequest($origin, '/?k=' . rawurlencode($key), 'GET', '', [], 10);
    $location = $login['headers']['location'][0] ?? '';
    if (!in_array($login['status'], [302, 303], true) || !in_array($location, ['/', $origin . '/'], true)) throw new RuntimeException('Magpie login unavailable');
    $name = null;
    foreach ($login['headers']['set-cookie'] ?? [] as $cookie) {
        if (preg_match('/^(magpie_web_[0-9]{1,5})=([A-Za-z0-9._~-]+);/', $cookie, $m) === 1 && hash_equals($key, $m[2])) { $name = $m[1]; break; }
    }
    if ($name === null) throw new RuntimeException('Magpie login unavailable');
    $response = magpieRequest($origin, '/api/state', 'GET', '', ['Cookie: ' . $name . '=' . $key, 'Accept: application/json'], 25);
    $state = json_decode($response['body'], true);
    if ($response['status'] !== 200 || !is_array($state) || !array_key_exists('agents', $state) || (!is_array($state['agents']) && $state['agents'] !== null)
        || !array_key_exists('clients', $state) || (!is_array($state['clients']) && $state['clients'] !== null)
        || !is_array($state['settings'] ?? null) || !is_string($state['catalog'] ?? null)) throw new RuntimeException('Magpie state unavailable');
    return $name;
}
/** The early router delegates account/period checks and strict CSRF validation here. */
function magpieApiServe(): void {
    platformPeriodGuard(true);
    try { $owner = magpieOwner(); } catch (Throwable $e) { magpieJson(['ok' => false, 'error' => 'Inicia sesión para abrir Magpie.'], 403); return; }
    $method = (string)($_SERVER['REQUEST_METHOD'] ?? 'GET');
    if ($method === 'GET') {
        $data = magpieSaved($owner);
        magpieJson($data === null ? ['ok' => true, 'configured' => false] : ['ok' => true, 'configured' => true, 'url' => $data['url']]); return;
    }
    if ($method !== 'POST') { header('Allow: GET, POST'); magpieJson(['ok' => false, 'error' => 'Método no permitido.'], 405); return; }
    if (!magpieSameOrigin($_SERVER, magpiePlatformOrigin())) { magpieJson(['ok' => false, 'error' => 'Solicitud no permitida.'], 403); return; }
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 4096 || !str_starts_with(strtolower((string)($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) { magpieJson(['ok' => false, 'error' => 'Datos no válidos.'], 400); return; }
    $raw = file_get_contents('php://input', false, null, 0, 4097);
    $input = is_string($raw) && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
    if (!is_array($input)) { magpieJson(['ok' => false, 'error' => 'Datos no válidos.'], 400); return; }
    $action = $input['action'] ?? '';
    try {
        if ($action === 'disconnect') {
            magpieConfigCookie('', time() - 3600); magpieJson(['ok' => true, 'configured' => false]); return;
        }
        if ($action === 'session') {
            if (!magpieRate('session', 20, $owner)) return;
            $data = magpieSaved($owner);
            if ($data === null) { magpieJson(['ok' => false, 'error' => 'Conecta tu instancia personal de Magpie.'], 409); return; }
            magpieJson(magpieSession($data)); return;
        }
        if ($action !== 'connect') { magpieJson(['ok' => false, 'error' => 'Acción no válida.'], 400); return; }
        if (!magpieRate('connect', 10, $owner)) return;
        $origin = is_string($input['url'] ?? null) ? magpieOrigin(trim($input['url'])) : null;
        $key = is_string($input['key'] ?? null) ? trim($input['key']) : '';
        if ($origin === null || !magpieKeyValid($key)) { magpieJson(['ok' => false, 'error' => 'Usa el origen HTTPS público de tu instancia y su clave web de Magpie.'], 422); return; }
        $cookieName = magpieVerifyInstance($origin, $key);
        $data = ['url' => $origin, 'key' => $key, 'cookieName' => $cookieName, 'owner' => $owner, 'exp' => time() + 30 * 86400];
        $token = magpieSeal($data, mldsaAccessSecret(), 'config', magpiePlatformOrigin() . '|' . $owner);
        if (strlen($token) > 3800) throw new RuntimeException('Magpie configuration unavailable');
        magpieConfigCookie($token, $data['exp']); magpieJson(magpieSession($data));
    } catch (Throwable $e) { magpieJson(['ok' => false, 'error' => 'No se pudo conectar con Magpie. Comprueba la dirección, la clave y que tu instancia esté disponible.'], 502); }
}
function magpieAppHeaders(bool $plugin, string $path, string $origin, string $prefix): void {
    header('Cache-Control: no-store'); header('X-Content-Type-Options: nosniff'); header('Referrer-Policy: no-referrer');
    header('Access-Control-Allow-Origin: null'); header('Vary: Origin');
    header('Access-Control-Expose-Headers: X-Magpie-Reading, Content-Disposition');
    header_remove('X-Frame-Options'); header_remove('Cross-Origin-Resource-Policy');
    $policy = "sandbox allow-scripts allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox; frame-ancestors 'self'";
    if ($plugin) {
        // Enforce the original plugin restrictions even if an untrusted server sends a permissive CSP.
        $own = "'none'";
        $pluginToken = magpiePluginToken($path);
        if ($pluginToken !== null) {
            $own = magpiePlatformOrigin() . $prefix . '_magpie/plugin/' . $pluginToken . '/';
        }
        $policy = "sandbox allow-scripts; default-src 'none'; script-src " . $own . '; style-src ' . $own . " 'unsafe-inline'; img-src " . $own . " data:; font-src " . $own . '; media-src ' . $own
            . "; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
    }
    header('Content-Security-Policy: ' . $policy);
}
/** Plugin frames receive a separate capability that cannot open the window or its API. */
function magpiePluginRoutes($value, array $parent, array &$scopes = []) {
    if (is_string($value) && str_starts_with($value, '/_magpie/plugin/') && ($token = magpiePluginToken($value)) !== null) {
        if (!isset($scopes[$token])) {
            $child = $parent; $child['scope'] = 'plugin'; $child['pluginToken'] = $token;
            $scopes[$token] = '/apps/magpie/' . magpieSeal($child, mldsaAccessSecret(), 'session', magpiePlatformOrigin() . '|' . mldsaUa()) . '/';
        }
        return $scopes[$token] . ltrim($value, '/');
    }
    if (is_array($value) || $value instanceof stdClass) foreach ($value as $key => $entry) {
        if (is_array($value)) $value[$key] = magpiePluginRoutes($entry, $parent, $scopes);
        else $value->$key = magpiePluginRoutes($entry, $parent, $scopes);
    }
    return $value;
}
/** Capability requests intentionally do not use Hashcod cookies: the original UI runs in an opaque sandbox. */
function magpieAppServe(string $uri): void {
    header('Cache-Control: no-store'); header('X-Content-Type-Options: nosniff'); header('Referrer-Policy: no-referrer');
    header('Content-Security-Policy: sandbox; frame-ancestors \'self\'');
    $parts = explode('?', $uri, 2); $query = $parts[1] ?? '';
    if (preg_match('~^/apps/magpie/([A-Za-z0-9_-]{40,4096})(/.*)$~D', $parts[0], $m) !== 1 || magpiePath($m[2]) === null || !magpieQuery($query)) { magpieJson(['ok' => false, 'error' => 'Ruta no válida.'], 400); return; }
    $ticket = magpieOpen($m[1], mldsaAccessSecret(), 'session', magpiePlatformOrigin() . '|' . mldsaUa(), time(), 600);
    if ($ticket === null || !magpieConfigValid($ticket) || !is_string($ticket['nonce'] ?? null) || preg_match('/^[A-Za-z0-9_-]{24}$/D', $ticket['nonce']) !== 1) { magpieJson(['ok' => false, 'error' => 'La sesión de Magpie ha caducado. Vuelve a abrir la herramienta.'], 401); return; }
    $method = (string)($_SERVER['REQUEST_METHOD'] ?? 'GET');
    if (!magpieScopeAllows($ticket, $m[2], $method)) { magpieJson(['ok' => false, 'error' => 'Acceso no permitido.'], 403); return; }
    if (!in_array($method, ['GET', 'HEAD', 'POST', 'OPTIONS'], true)) { header('Allow: GET, HEAD, POST, OPTIONS'); magpieJson(['ok' => false, 'error' => 'Método no permitido.'], 405); return; }
    $incomingOrigin = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($incomingOrigin !== '' && $incomingOrigin !== 'null' && !hash_equals(magpiePlatformOrigin(), $incomingOrigin)) { magpieJson(['ok' => false, 'error' => 'Solicitud no permitida.'], 403); return; }
    if (!magpieRate('proxy', 1200, $ticket['nonce'])) return;
    if ($method === 'OPTIONS') {
        header('Access-Control-Allow-Origin: null'); header('Access-Control-Allow-Methods: GET, HEAD, POST, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type, X-Requested-With'); header('Access-Control-Max-Age: 300'); header('Vary: Origin'); http_response_code(204); return;
    }
    try {
        if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > MAGPIE_MAX_UPLOAD) { magpieJson(['ok' => false, 'error' => 'El archivo supera el límite de 16 MB.'], 413); return; }
        $body = $method === 'POST' ? file_get_contents('php://input', false, null, 0, MAGPIE_MAX_UPLOAD + 1) : '';
        if (!is_string($body) || strlen($body) > MAGPIE_MAX_UPLOAD) { magpieJson(['ok' => false, 'error' => 'El archivo supera el límite de 16 MB.'], 413); return; }
        $headers = ['Cookie: ' . $ticket['cookieName'] . '=' . $ticket['key']];
        foreach (['HTTP_ACCEPT' => 'Accept', 'CONTENT_TYPE' => 'Content-Type'] as $source => $name) {
            $value = (string)($_SERVER[$source] ?? '');
            if ($value !== '' && strlen($value) < 1024 && !preg_match('/[\r\n\x00]/', $value)) $headers[] = $name . ': ' . $value;
        }
        $target = $m[2] . ($query !== '' ? '?' . $query : '');
        $response = magpieRequest($ticket['url'], $target, $method, $body, $headers);
        $prefix = '/apps/magpie/' . $m[1] . '/'; $plugin = magpiePluginToken($m[2]) !== null;
        magpieAppHeaders($plugin, $m[2], $ticket['url'], $prefix);
        if ($response['status'] >= 300 && $response['status'] < 400) {
            $location = magpieRedirect($response['headers']['location'][0] ?? '', $ticket['url'], $prefix);
            if ($location === null) throw new RuntimeException('Magpie redirect unavailable');
            header('Location: ' . $location); http_response_code($response['status']); return;
        }
        $contentType = $response['headers']['content-type'][0] ?? 'application/octet-stream';
        if (strlen($contentType) > 200 || preg_match('/[\r\n\x00]/', $contentType)) $contentType = 'application/octet-stream';
        header('Content-Type: ' . $contentType);
        $reading = $response['headers']['x-magpie-reading'][0] ?? '';
        if ($reading !== '' && preg_match('/^[A-Za-z0-9, ._-]{1,128}$/D', $reading)) header('X-Magpie-Reading: ' . $reading);
        if (isset($response['headers']['content-disposition'][0]) && preg_match('/[\r\n\x00]/', $response['headers']['content-disposition'][0]) !== 1) header('Content-Disposition: ' . $response['headers']['content-disposition'][0]);
        http_response_code($response['status']); $html = $response['body'];
        if (in_array(rawurldecode($m[2]), ['/api/plugin-pages', '/api/plugin-panels'], true) && $response['status'] === 200) {
            $entries = json_decode($html, false, 512, JSON_THROW_ON_ERROR);
            $html = json_encode(magpiePluginRoutes($entries, $ticket), JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        }
        if (!$plugin && $m[2] === '/' && stripos($contentType, 'text/html') !== false && $response['status'] === 200) {
            $bridge = file_get_contents(__DIR__ . '/magpie-build/bridge.js');
            $library = file_get_contents(__DIR__ . '/magpie-build/library.js');
            if (!is_string($bridge) || !is_string($library)) throw new RuntimeException('Magpie bridge unavailable');
            $config = json_encode(['prefix' => $prefix, 'origin' => magpiePlatformOrigin(), 'upstream' => $ticket['url']], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
            $inject = '<script>window.HASHCOD_MAGPIE=' . $config . ';</script><script>' . str_ireplace('</script', '<\/script', $library . "\n" . $bridge) . '</script><base href="' . htmlspecialchars($prefix, ENT_QUOTES, 'UTF-8') . '">';
            $html = preg_replace_callback('/<head\b[^>]*>/i', static fn(array $m): string => $m[0] . $inject, $html, 1, $count);
            if ($count !== 1 || !is_string($html)) throw new RuntimeException('Magpie document unavailable');
        }
        if ($method !== 'HEAD') echo $html;
    } catch (Throwable $e) { magpieJson(['ok' => false, 'error' => 'Magpie no está disponible en este momento. Vuelve a abrir la herramienta.'], 502); }
}
