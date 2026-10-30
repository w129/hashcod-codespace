<?php
declare(strict_types=1);
/**
 * /api/hashcod-send — Hashcod Send (Toolbook slot 5-2). See hashcod-send-lib.php for the model.
 *
 * Sender (needs the ownerToken returned by create):
 *   POST {action:create, files:[{name,size,type}], note?, device?}  -> {code, ownerToken, expiresAt}
 *   POST multipart action=upload, code, ownerToken, index, file      -> {uploaded}
 *   POST {action:finish, code, ownerToken}                          -> {package}
 *   POST {action:delete, code, ownerToken}
 *   GET  ?action=status&code=&ownerToken=                           -> {package, downloads}
 * Receiver (any device inside the platform with Toolbook access):
 *   GET  ?action=open&code=XXX-XXX                                  -> {package}
 *   GET  ?action=file&code=&index=&disposition=inline|attachment    -> the bytes
 * Every caller needs Toolbook access (platformPeriodGuard(true)), like every other Toolbook tool.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/hashcod-send-lib.php';

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if ($method === 'POST' && !mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
platformPeriodGuard(true);

$isMultipart = $method === 'POST' && stripos((string)($_SERVER['CONTENT_TYPE'] ?? ''), 'multipart/form-data') === 0;
$body = $method === 'POST' && !$isMultipart ? hcsBody() : [];
$input = static fn(string $key): string => (string)($method === 'GET' ? ($_GET[$key] ?? '') : ($isMultipart ? ($_POST[$key] ?? '') : (is_scalar($body[$key] ?? null) ? $body[$key] : '')));
$action = $input('action');
if (random_int(1, 50) === 1) hsendSweepLocal();

/** Loads the package for an owner action, or answers 403/404. */
function hsendOwnedOrFail(string $code, string $ownerToken): array {
    $meta = hsendMetaRead($code);
    if ($meta === null) hcsJson(['ok' => false, 'error' => 'Ese paquete no existe o ya venció.'], 404);
    if (!hsendOwnerValid($meta, $ownerToken)) hcsJson(['ok' => false, 'error' => 'No eres quien creó este paquete.'], 403);
    return $meta;
}

if ($action === 'create') {
    if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    $rate = securityRateAllowSliding('hashcod_send_create', 30, 3600);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados envíos seguidos. Espera unos minutos.'], 429);
    $files = is_array($body['files'] ?? null) ? $body['files'] : [];
    $result = hsendCreate($files, (string)($body['note'] ?? ''), (string)($body['device'] ?? ''));
    if (!$result['ok']) hcsJson($result, 400);
    hcsJson(['ok' => true, 'code' => hsendFormatCode($result['code']), 'ownerToken' => $result['ownerToken'], 'expiresAt' => $result['expiresAt']]);
}

if ($action === 'upload') {
    if (!$isMultipart) hcsJson(['ok' => false, 'error' => 'Envía el archivo como formulario.'], 400);
    $code = hsendNormalizeCode($input('code'));
    $meta = hsendOwnedOrFail($code, $input('ownerToken'));
    $rate = securityRateAllowSliding('hashcod_send_upload', 120, 600);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas subidas. Espera unos minutos.'], 429);
    $file = $_FILES['file'] ?? null;
    if (!is_array($file) || (int)($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) hcsJson(['ok' => false, 'error' => 'La subida no llegó completa.'], 400);
    $tmp = (string)($file['tmp_name'] ?? '');
    if ($tmp === '' || !is_uploaded_file($tmp)) hcsJson(['ok' => false, 'error' => 'La subida no llegó completa.'], 400);
    $stored = hsendStoreFile($code, $meta, (int)$input('index'), $tmp, (int)($file['size'] ?? -1));
    if (!$stored['ok']) hcsJson($stored, 400);
    hcsJson(['ok' => true, 'uploaded' => (int)$input('index')]);
}

if ($action === 'finish') {
    $code = hsendNormalizeCode($input('code'));
    $meta = hsendOwnedOrFail($code, $input('ownerToken'));
    $done = hsendFinish($code, $meta);
    if (!$done['ok']) hcsJson($done, 400);
    hcsJson(['ok' => true, 'package' => hsendPublicView($code, $done['meta'])]);
}

if ($action === 'delete') {
    if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    $code = hsendNormalizeCode($input('code'));
    $meta = hsendOwnedOrFail($code, $input('ownerToken'));
    hsendDelete($code, $meta);
    hcsJson(['ok' => true, 'deleted' => true]);
}

if ($action === 'status') {
    $code = hsendNormalizeCode($input('code'));
    $meta = hsendMetaRead($code);
    if ($meta === null || !hsendOwnerValid($meta, $input('ownerToken'))) hcsJson(['ok' => true, 'gone' => true]);
    hcsJson(['ok' => true, 'gone' => false, 'package' => hsendPublicView($code, $meta), 'downloads' => (int)($meta['downloads'] ?? 0)]);
}

if ($action === 'open' || $action === 'file') {
    // Lookups are the brute-force surface: cap them per client, and cap misses harder.
    $rate = securityRateAllowSliding('hashcod_send_lookup', $action === 'file' ? 600 : 60, 600);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera unos minutos.'], 429);
    $code = hsendNormalizeCode($input('code'));
    $meta = $code !== '' ? hsendMetaRead($code) : null;
    if ($meta === null) {
        $miss = securityRateAllowSliding('hashcod_send_miss', 15, 600);
        if (empty($miss['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados códigos incorrectos. Espera unos minutos.'], 429);
        hcsJson(['ok' => false, 'code' => 'not_found', 'error' => 'No hay ningún paquete con ese código, o ya venció.'], 404);
    }
    if ($action === 'open') hcsJson(['ok' => true, 'package' => hsendPublicView($code, $meta)]);

    $index = (int)$input('index');
    $entry = $meta['files'][$index] ?? null;
    if (!is_array($entry) || empty($entry['uploaded'])) hcsJson(['ok' => false, 'error' => 'Ese archivo todavía no está disponible.'], 404);
    $data = hsendReadFile($code, $meta, $index);
    if ($data === null) hcsJson(['ok' => false, 'error' => 'No se pudo leer el archivo.'], 502);
    $inline = $input('disposition') === 'inline' && in_array($entry['type'], HSEND_INLINE_TYPES, true);
    if (!$inline) {
        $meta['downloads'] = (int)($meta['downloads'] ?? 0) + 1;
        hsendMetaWrite($code, $meta);
    }
    $name = (string)$entry['name'];
    $ascii = preg_replace('/[^A-Za-z0-9._ -]+/', '_', $name) ?: 'archivo';
    header('Content-Type: ' . ($inline ? $entry['type'] : 'application/octet-stream'));
    header('Content-Length: ' . strlen($data));
    header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode($name));
    header('Cache-Control: private, no-store');
    header('X-Content-Type-Options: nosniff');
    // Chrome's PDF viewer refuses to render under a sandbox CSP; every other type gets one.
    if ($entry['type'] !== 'application/pdf') header("Content-Security-Policy: sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
    header('X-Frame-Options: SAMEORIGIN');
    header('Cross-Origin-Resource-Policy: same-origin');
    if (!empty($entry['sha256'])) header('X-Content-SHA256: ' . $entry['sha256']);
    echo $data;
    exit;
}

hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
