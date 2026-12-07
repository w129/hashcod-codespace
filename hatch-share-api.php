<?php
declare(strict_types=1);
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/hatch-share-lib.php';

// /api/hatch-share — POST {slug, code, ...} or {slug, label, files:[...]}: needs real Hashcod Pro
// (platformPaidGuard). GET ?action=check&slug=...: anyone can check whether a slug is free before
// submitting the form. Reading a share itself happens on the public page route in router.php, not here.
$method = (string)($_SERVER['REQUEST_METHOD'] ?? 'GET');
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
policyConsentGuard();

$action = $method === 'GET' ? (string)($_GET['action'] ?? 'check') : (string)(hcsBody()['action'] ?? 'create');

if ($action === 'check') {
    $rate = securityRateAllowSliding('hatch_share_check', 60, 60);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);
    $slug = is_string($_GET['slug'] ?? null) ? strtolower(trim($_GET['slug'])) : '';
    if (!hatchShareSlugValid($slug)) hcsJson(['ok' => true, 'valid' => false, 'available' => false]);
    $available = !in_array($slug, HATCH_SHARE_RESERVED_SLUGS, true) && hatchShareGet($slug) === null;
    hcsJson(['ok' => true, 'valid' => true, 'available' => $available]);
}

if ($action !== 'create') hcsJson(['ok' => false, 'error' => 'Acción no soportada.'], 400);
if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);

platformPaidGuard();
$rate = securityRateAllowSliding('hatch_share_create', 20, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);

$body = hcsBody();
$slug = is_string($body['slug'] ?? null) ? strtolower(trim($body['slug'])) : '';
if (!hatchShareSlugValid($slug)) hcsJson(['ok' => false, 'error' => 'El nombre solo puede tener letras minúsculas, números y guiones (2 a 40 caracteres).'], 400);

if (array_key_exists('files', $body)) {
    $files = hatchShareTustFiles($body['files']);
    $label = $body['label'] ?? 'Tust';
    if ($files === null || !hatchTustTextValid($label, HATCH_SHARE_MAX_LABEL, false)
        || array_diff(array_keys($body), ['action', 'slug', 'label', 'files']) !== []) {
        hcsJson(['ok' => false, 'error' => 'Selecciona de 1 a 58 bloques válidos, con un máximo total de 80 000 bytes de código.'], 400);
    }
    $payload = ['version' => 1, 'kind' => 'tust', 'files' => $files, 'label' => $label];
} else {
    $code = is_string($body['code'] ?? null) ? $body['code'] : '';
    $oldCode = is_string($body['oldCode'] ?? null) ? $body['oldCode'] : $code;
    $lang = is_string($body['lang'] ?? null) ? substr($body['lang'], 0, 40) : '';
    $filename = is_string($body['filename'] ?? null) ? substr($body['filename'], 0, HATCH_SHARE_MAX_FILENAME) : '';
    $label = is_string($body['label'] ?? null) ? substr($body['label'], 0, HATCH_SHARE_MAX_LABEL) : '';

    if ($code === '') hcsJson(['ok' => false, 'error' => 'No hay código para compartir.'], 400);
    if (strlen($code) > HATCH_SHARE_MAX_CODE_BYTES) hcsJson(['ok' => false, 'error' => 'El código es demasiado largo para compartir.'], 400);
    if (strlen($oldCode) > HATCH_SHARE_MAX_CODE_BYTES) hcsJson(['ok' => false, 'error' => 'El código es demasiado largo para compartir.'], 400);
    $payload = [
        'code' => $code,
        'oldCode' => $oldCode,
        'lang' => $lang,
        'filename' => $filename !== '' ? $filename : 'code.txt',
        'label' => $label !== '' ? $label : $slug,
    ];
}
$ownerToken = (string)(platformPeriodData()['token'] ?? '');
$payload['ownerUid'] = $ownerToken !== '' ? hash('sha256', $ownerToken) : null;
$payload['createdAt'] = gmdate('Y-m-d\TH:i:s\Z');
$result = hatchShareCreate($slug, $payload);

if ($result === 'taken') hcsJson(['ok' => false, 'code' => 'slug_taken', 'error' => 'Ese nombre ya está en uso. Elige otro.'], 409);
if ($result === 'invalid') hcsJson(['ok' => false, 'error' => 'Datos no válidos.'], 400);
if ($result !== 'created') hcsJson(['ok' => false, 'error' => 'No se pudo crear el enlace. Intenta de nuevo.'], 503);

$host = (string)($_SERVER['HTTP_HOST'] ?? 'hashcodcodespace.dev');
$scheme = mldsaHttps() ? 'https' : 'http';
hcsJson(['ok' => true, 'slug' => $slug, 'url' => $scheme . '://' . $host . '/' . $slug]);
