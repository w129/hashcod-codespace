<?php
declare(strict_types=1);

require_once __DIR__ . '/floci-console-lib.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/platform-period-lib.php';

try {
    securityBootstrap('api');
    header('Cache-Control: private, no-store'); header('Vary: Cookie');
    $session = hashcodAuthSession(); $uid = flociConsoleOwner($session);
    if ($uid === null) flociConsoleJson(['ok' => false, 'code' => 'signin_required', 'error' => 'Inicia sesión con tu cuenta para usar Cloud Services.'], 401);
    platformPeriodGuard(true);
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if (!in_array($method, ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'], true)) flociConsoleJson(['ok' => false, 'code' => 'method_not_allowed', 'error' => 'Método no permitido.'], 405);
    if (!in_array($method, ['GET', 'HEAD'], true) && (!mldsaOriginAllowed() || strtolower((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')) === 'cross-site'))
        flociConsoleJson(['ok' => false, 'code' => 'same_origin_required', 'error' => 'La petición debe salir de la plataforma.'], 403);
    $rate = securityRateAllowSliding('floci_console', 240, 60, $uid);
    if (empty($rate['allowed'])) flociConsoleJson(['ok' => false, 'code' => 'rate_limited', 'error' => 'Demasiadas peticiones. Espera un momento.'], 429);
    $workspace = flociConsoleWorkspace($uid);
    $requestPath = (string)(parse_url((string)($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH) ?? '');
    if ($requestPath === FLOCI_CONSOLE_PREFIX && $method === 'GET') {
        header('Location: ' . FLOCI_CONSOLE_PREFIX . '/', true, 307); exit;
    }
    if ($requestPath === '/api/floci-console') {
        if ($method !== 'GET' || ($_GET['action'] ?? 'status') !== 'status' || array_diff(array_keys($_GET), ['action']) !== [])
            flociConsoleJson(['ok' => false, 'code' => 'invalid_request', 'error' => 'Acción no permitida.'], 400);
        flociConsoleJson(flociConsoleStatus($workspace));
    }
    $path = flociConsolePath($requestPath);
    if ($path === null) flociConsoleJson(['ok' => false, 'code' => 'invalid_path', 'error' => 'Ruta no válida.'], 404);
    if ($workspace === null) flociConsoleJson(['ok' => false, 'code' => 'not_provisioned', 'error' => 'Tu entorno aislado todavía no está aprovisionado.'], 503);
    $api = str_starts_with($path, '/api/');
    if (!$api && !in_array($method, ['GET', 'HEAD'], true)) flociConsoleJson(['ok' => false, 'code' => 'method_not_allowed', 'error' => 'Método no permitido.'], 405);
    if ($api && !flociConsoleMarker($workspace, $_SERVER, $_GET))
        flociConsoleJson(['ok' => false, 'code' => 'workspace_changed', 'error' => 'La cuenta o el entorno cambió. Vuelve a abrir Cloud Services.'], 409);
    $query = flociConsoleQuery((string)($_SERVER['QUERY_STRING'] ?? ''));
    if ($query === null) flociConsoleJson(['ok' => false, 'code' => 'invalid_query', 'error' => 'Consulta no válida.'], 400);
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > FLOCI_CONSOLE_MAX_REQUEST)
        flociConsoleJson(['ok' => false, 'code' => 'request_too_large', 'error' => 'La petición supera 8 MB.'], 413);
    $body = file_get_contents('php://input', false, null, 0, FLOCI_CONSOLE_MAX_REQUEST + 1);
    if ($body === false || strlen($body) > FLOCI_CONSOLE_MAX_REQUEST)
        flociConsoleJson(['ok' => false, 'code' => 'request_too_large', 'error' => 'La petición supera 8 MB.'], 413);
    if (stripos((string)($_SERVER['CONTENT_TYPE'] ?? ''), 'multipart/form-data') === 0)
        flociConsoleJson(['ok' => false, 'code' => 'unsupported_media_type', 'error' => 'Sube el archivo desde el navegador de objetos de Cloud Services.'], 415);
    $response = flociConsoleRequest($workspace, $method, $path, $query, $body, $_SERVER);
    if (isset($response['code'])) flociConsoleJson(['ok' => false, 'code' => $response['code'], 'message' => $response['code'] === 'operation_not_supported'
        ? 'El vaciado masivo no está disponible en esta conexión. No se inició ninguna eliminación.'
        : 'El entorno no pudo confirmar la operación. Comprueba el estado del recurso antes de repetirla.'], $response['status']);
    http_response_code($response['status']);
    header_remove('X-Frame-Options'); header('X-Frame-Options: SAMEORIGIN');
    header('Content-Security-Policy: default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; font-src \'self\' data:; connect-src \'self\'; worker-src \'self\' blob:; frame-src \'none\'; frame-ancestors \'self\'; base-uri \'self\'; form-action \'self\'; object-src \'none\'');
    header('X-Content-Type-Options: nosniff'); header('Referrer-Policy: no-referrer');
    $type = $response['type'];
    if (preg_match('/[\r\n\x00]/', $type) || strlen($type) > 200) $type = 'application/octet-stream';
    // User-stored SVG/HTML must download as data, never become a same-origin executable document.
    if ($api && !preg_match('#^application/json(?:\s*;|$)#i', $type)) {
        if (flociConsolePreviewAllowed($method, $path, $query, $response)) {
            $type = 'image/png';
            header('Content-Disposition: inline');
        } else {
            require_once __DIR__ . '/raas-debt-lib.php'; raasDebtNoDownload();   // con deuda RaaS no se descarga nada
            $type = 'application/octet-stream';
            header('Content-Disposition: ' . flociConsoleDownloadDisposition($response['disposition']));
        }
    }
    header('Content-Type: ' . $type);
    if ($method !== 'HEAD') echo !$api && stripos($type, 'text/html') === 0
        ? flociConsoleHtml($response['body'], $workspace['workspaceId']) : $response['body'];
} catch (Throwable $e) {
    error_log('[floci-console] request failed');
    flociConsoleJson(['ok' => false, 'code' => 'service_unavailable', 'error' => 'Cloud Services no está disponible en este momento.'], 503);
}

