<?php
declare(strict_types=1);
require_once __DIR__ . '/open-design-lib.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/platform-period-lib.php';

function openDesignPlatformOrigin(): string { return mldsaScheme() . '://' . mldsaHost(); }
function openDesignOwner(): string {
    $session = hashcodAuthSession();
    if ($session !== null) return 'account:' . $session['uid'];
    if (hashcodAuthRequired() || !platformPeriodActive()) throw new RuntimeException('Session required');
    return 'desktop:' . hash('sha256', (string)($_COOKIE['hashcod_platform_period_v1'] ?? '') . '|' . mldsaUa());
}
function openDesignHeaders(): void {
    header('Cache-Control: private, no-store');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('Cross-Origin-Resource-Policy: same-origin');
}
function openDesignJson(array $data, int $status = 200): void {
    openDesignHeaders(); http_response_code($status); header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
}
function openDesignSaved(string $owner): ?array {
    $data = magpieOpen((string)($_COOKIE[OPEN_DESIGN_CONFIG_COOKIE] ?? ''), mldsaAccessSecret(), 'open-design-config', openDesignPlatformOrigin() . '|' . $owner, time(), OPEN_DESIGN_CONFIG_TTL);
    return $data !== null && openDesignConfig($data, $owner, openDesignPlatformOrigin()) ? $data : null;
}
function openDesignCookie(string $value, int $expires): void {
    setcookie(OPEN_DESIGN_CONFIG_COOKIE, $value, ['expires' => $expires, 'path' => '/', 'secure' => mldsaHttps(), 'httponly' => true, 'samesite' => 'Strict']);
}
function openDesignSession(array $data): array {
    return ['ok' => true, 'configured' => true, 'url' => $data['url'], 'src' => '/apps/open-design/?origin=' . rawurlencode($data['url'])];
}
function openDesignApiServe(): void {
    platformPeriodGuard(true);
    try { $owner = openDesignOwner(); } catch (Throwable $e) { openDesignJson(['ok' => false, 'error' => 'Inicia sesión para abrir OpenDesign.'], 403); return; }
    $method = (string)($_SERVER['REQUEST_METHOD'] ?? 'GET');
    if ($method === 'GET') {
        $data = openDesignSaved($owner);
        openDesignJson($data === null ? ['ok' => true, 'configured' => false] : ['ok' => true, 'configured' => true, 'url' => $data['url']]); return;
    }
    if ($method !== 'POST') { header('Allow: GET, POST'); openDesignJson(['ok' => false, 'error' => 'Método no permitido.'], 405); return; }
    if (!magpieSameOrigin($_SERVER, openDesignPlatformOrigin())) { openDesignJson(['ok' => false, 'error' => 'Solicitud no permitida.'], 403); return; }
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 2048 || !str_starts_with(strtolower((string)($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) {
        openDesignJson(['ok' => false, 'error' => 'Datos no válidos.'], 400); return;
    }
    $raw = file_get_contents('php://input', false, null, 0, 2049);
    $input = is_string($raw) && strlen($raw) <= 2048 ? json_decode($raw, true) : null;
    if (!is_array($input)) { openDesignJson(['ok' => false, 'error' => 'Datos no válidos.'], 400); return; }
    $rate = securityRateAllowSliding('open_design_config', 30, 60, hash('sha256', $owner));
    if (empty($rate['allowed'])) { header('Retry-After: ' . max(1, (int)($rate['retry_after'] ?? 60))); openDesignJson(['ok' => false, 'error' => 'Espera un momento antes de volver a intentarlo.'], 429); return; }
    $action = $input['action'] ?? '';
    if ($action === 'disconnect') { openDesignCookie('', time() - 3600); openDesignJson(['ok' => true, 'configured' => false]); return; }
    if ($action === 'session') {
        $data = openDesignSaved($owner);
        if ($data === null) { openDesignJson(['ok' => false, 'error' => 'Conecta tu instancia personal de OpenDesign.'], 409); return; }
        openDesignJson(openDesignSession($data)); return;
    }
    if ($action !== 'connect') { openDesignJson(['ok' => false, 'error' => 'Acción no válida.'], 400); return; }
    // No provider/API tokens are accepted, persisted or sent to the remote app by Hashcod.
    if (array_diff(array_keys($input), ['action', 'url']) !== []) { openDesignJson(['ok' => false, 'error' => 'Introduce solo la dirección de tu instancia, sin claves.'], 400); return; }
    $origin = is_string($input['url'] ?? null) ? openDesignOrigin(trim($input['url']), openDesignPlatformOrigin()) : null;
    if ($origin === null) { openDesignJson(['ok' => false, 'error' => 'Usa el origen HTTPS público de tu instancia, sin rutas, claves ni parámetros.'], 422); return; }
    try {
        // DNS validation only. No request, cookies or credentials are forwarded to the instance.
        magpieResolve($origin);
        $data = ['url' => $origin, 'owner' => $owner, 'exp' => time() + OPEN_DESIGN_CONFIG_TTL];
        $token = magpieSeal($data, mldsaAccessSecret(), 'open-design-config', openDesignPlatformOrigin() . '|' . $owner);
        openDesignCookie($token, $data['exp']);
        openDesignJson(openDesignSession($data));
    } catch (Throwable $e) { openDesignJson(['ok' => false, 'error' => 'La dirección no resuelve a un servidor HTTPS público. Comprueba el dominio de tu instancia.'], 422); }
}

function openDesignAppServe(): void {
    openDesignHeaders();
    header("Content-Security-Policy: default-src 'none'; frame-ancestors 'self'; base-uri 'none'");
    platformPeriodGuard(true);
    $method = (string)($_SERVER['REQUEST_METHOD'] ?? 'GET');
    if ($method !== 'GET' && $method !== 'HEAD') { header('Allow: GET, HEAD'); openDesignJson(['ok' => false, 'error' => 'Método no permitido.'], 405); return; }
    try { $owner = openDesignOwner(); } catch (Throwable $e) { openDesignJson(['ok' => false, 'error' => 'Inicia sesión para abrir OpenDesign.'], 403); return; }
    $data = openDesignSaved($owner);
    if ($data === null) { openDesignJson(['ok' => false, 'error' => 'Conecta tu instancia desde el círculo 13 del Toolbook.'], 409); return; }
    if (count($_GET) !== 1 || !is_string($_GET['origin'] ?? null) || !hash_equals($data['url'], $_GET['origin'])) {
        openDesignJson(['ok' => false, 'error' => 'Instancia no permitida. Abre OpenDesign desde el Toolbook.'], 403); return;
    }
    // Only this trusted wrapper can frame the configured origin; the platform CSP stays unchanged.
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-src " . $data['url'] . "; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; object-src 'none'");
    header('X-Frame-Options: SAMEORIGIN');
    header('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    header('Content-Type: text/html; charset=utf-8');
    if ($method === 'GET') echo openDesignFrameHtml($data['url']);
}
