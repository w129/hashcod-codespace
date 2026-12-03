<?php
declare(strict_types=1);
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/hashcod-cloud-lib.php';

// Hashcod Cloud: GET ?action=status|list|download, POST (multipart) ?action=upload.
// The tool itself is free to open; only upload() requires real, paid Hashcod Pro (platformPaidGuard
// below). Nothing here ever deletes an object — there is no delete action, on purpose.
$method = (string)($_SERVER['REQUEST_METHOD'] ?? 'GET');
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
policyConsentGuard();

$action = $method === 'GET' ? (string)($_GET['action'] ?? 'status') : (string)($_POST['action'] ?? 'upload');

if ($action === 'status') {
    hcsJson(['ok' => true, 'configured' => hcloudConfigured(), 'canUpload' => hcloudCanUpload()]);
}

$ownerId = hcloudOwnerId();
if ($ownerId === null) hcsJson(['ok' => false, 'error' => 'Recarga la plataforma antes de usar Hashcod Cloud.'], 409);

$cfg = hcloudConfig();
if ($cfg === null) hcsJson(['ok' => false, 'code' => 'not_configured', 'error' => 'El administrador todavía no configuró el almacenamiento de Hashcod Cloud.'], 503);

if ($action === 'list') {
    $rate = securityRateAllowSliding('hcloud_list', 30, 60);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);
    hcsJson(['ok' => true, 'files' => hcloudListOwned($cfg, $ownerId)]);
}

if ($action === 'download') {
    $rate = securityRateAllowSliding('hcloud_download', 30, 60);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);
    $key = is_string($_GET['key'] ?? null) ? $_GET['key'] : '';
    if ($key === '' || !hcloudOwnsKey($ownerId, $key)) hcsJson(['ok' => false, 'error' => 'Archivo no encontrado.'], 404);
    require_once __DIR__ . '/raas-debt-lib.php'; raasDebtNoDownload();   // con deuda RaaS no se descarga nada
    header('Content-Disposition: attachment; filename="' . addslashes(hcloudKeyFilename($key)) . '"');
    header('Cache-Control: private, no-store');
    header('X-Content-Type-Options: nosniff');
    $status = hcloudGetToStream($cfg, $key, fopen('php://output', 'wb'));
    if ($status !== 200) { http_response_code(404); }
    exit;
}

if ($action !== 'upload') hcsJson(['ok' => false, 'error' => 'Acción no soportada.'], 400);
if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);

platformPaidGuard();   // storage itself is the paid part — the tool above this point stays free to open
$rate = securityRateAllowSliding('hcloud_upload', 20, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);

if (empty($_FILES['file']) || !is_array($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
    $tooBig = ($_FILES['file']['error'] ?? null) === UPLOAD_ERR_INI_SIZE || ($_FILES['file']['error'] ?? null) === UPLOAD_ERR_FORM_SIZE;
    hcsJson(['ok' => false, 'error' => $tooBig ? 'El archivo supera el límite permitido.' : 'No se recibió ningún archivo.'], 400);
}
$tmpPath = (string)$_FILES['file']['tmp_name'];
$originalName = (string)$_FILES['file']['name'];
$contentType = (string)($_FILES['file']['type'] ?: 'application/octet-stream');
$size = (int)$_FILES['file']['size'];
if ($size <= 0 || $size > 500 * 1024 * 1024) hcsJson(['ok' => false, 'error' => 'El archivo debe pesar entre 1 byte y 500 MB.'], 413);
if ($originalName === '') hcsJson(['ok' => false, 'error' => 'El archivo no tiene nombre.'], 400);

$key = hcloudBuildKey($ownerId, $originalName);
if (!hcloudPutFile($cfg, $key, $tmpPath, $contentType)) hcsJson(['ok' => false, 'error' => 'No se pudo guardar el archivo. Intenta de nuevo.'], 502);

hcsJson(['ok' => true, 'file' => ['key' => $key, 'filename' => $originalName, 'size' => $size, 'lastModified' => gmdate('Y-m-d\TH:i:s\Z')]]);
