<?php
declare(strict_types=1);
/**
 * /api/hashcod-send — Hashcod Send (Toolbook slot 5-2). See hashcod-send-lib.php for the model.
 *
 * Sender (needs the ownerToken returned by create):
 *   POST {action:create, files:[{name,size,type}], note?, device?}  -> {code, ownerToken, expiresAt}
 *   POST multipart action=chunk, code, ownerToken, index, offset, chunk -> {received}  (tus-style, 8 MiB)
 *   POST {action:finish, code, ownerToken}                          -> {package}
 *   POST {action:note, code, ownerToken, note, baseRevision}         -> {note, noteRevision, noteUpdatedAt} (409 if stale)
 *   POST {action:delete, code, ownerToken}
 *   GET  ?action=status&code=&ownerToken=                           -> {package (received per file), downloads}
 * Receiver (any device inside the platform with Toolbook access):
 *   GET  ?action=open&code=XXX-XXX                                  -> {package}
 *   GET  ?action=file&code=&index=&disposition=inline|text|attachment -> the bytes (Range on inline)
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
    hcsJson(['ok' => true, 'code' => hsendFormatCode($result['code']), 'ownerToken' => $result['ownerToken'], 'expiresAt' => $result['expiresAt'], 'chunkSize' => $result['chunkSize']]);
}

if ($action === 'chunk') {
    // One tus-style chunk: multipart fields code, ownerToken, index, offset + the bytes as "chunk".
    if (!$isMultipart) hcsJson(['ok' => false, 'error' => 'Envía el trozo como formulario.'], 400);
    $code = hsendNormalizeCode($input('code'));
    $meta = hsendOwnedOrFail($code, $input('ownerToken'));
    // 5 GB = 640 chunks of 8 MiB (more when php.ini forces smaller chunks): generous, still bounded.
    $rate = securityRateAllowSliding('hashcod_send_chunk', 6000, 600);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas subidas. Espera unos minutos.'], 429);
    $file = $_FILES['chunk'] ?? null;
    if (!is_array($file) || (int)($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) hcsJson(['ok' => false, 'error' => 'El trozo no llegó completo.'], 400);
    $tmp = (string)($file['tmp_name'] ?? '');
    if ($tmp === '' || !is_uploaded_file($tmp)) hcsJson(['ok' => false, 'error' => 'El trozo no llegó completo.'], 400);
    $stored = hsendStoreChunk($code, $meta, (int)$input('index'), (int)$input('offset'), $tmp, (int)($file['size'] ?? -1));
    if (!$stored['ok']) hcsJson($stored, ($stored['code'] ?? '') === 'offset_mismatch' ? 409 : 400);
    hcsJson(['ok' => true, 'index' => (int)$input('index'), 'received' => $stored['received']]);
}

if ($action === 'finish') {
    $code = hsendNormalizeCode($input('code'));
    $meta = hsendOwnedOrFail($code, $input('ownerToken'));
    $done = hsendFinish($code, $meta);
    if (!$done['ok']) hcsJson($done, 400);
    // Con sesión de cuenta, el código queda guardado en Notas › Códigos (privado de la cuenta). notes-lib.php
    require_once __DIR__ . '/notes-lib.php';
    $savedToNotes = notesRecordSendCode(hsendFormatCode($code), $done['meta']);
    hcsJson(['ok' => true, 'package' => hsendPublicView($code, $done['meta']), 'savedToNotes' => $savedToNotes]);
}

if ($action === 'note') {
    // Add or edit the package note after (or during) the upload. Sender only; revision-checked.
    if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    $code = hsendNormalizeCode($input('code'));
    $meta = hsendOwnedOrFail($code, $input('ownerToken'));
    $rate = securityRateAllowSliding('hashcod_send_note', 60, 600);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados guardados seguidos. Espera un momento.'], 429);
    $saved = hsendSetNote($code, $meta, (string)($body['note'] ?? ''), (int)($body['baseRevision'] ?? -1));
    if (!$saved['ok']) hcsJson($saved, ($saved['code'] ?? '') === 'stale_note' ? 409 : 400);
    $view = hsendPublicView($code, $saved['meta']);
    hcsJson(['ok' => true, 'note' => $view['note'], 'noteRevision' => $view['noteRevision'], 'noteUpdatedAt' => $view['noteUpdatedAt']]);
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
    $rate = securityRateAllowSliding('hashcod_send_lookup', $action === 'file' ? 1500 : 60, 600);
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
    $disposition = $input('disposition');
    $viewer = hsendViewer($entry);
    // inline: browser-renderable preview types only. text: the code viewer's source, always text/plain.
    $mode = $disposition === 'inline' && in_array($entry['type'], HSEND_INLINE_TYPES, true) ? 'inline'
        : ($disposition === 'text' && $viewer === 'code' ? 'text' : 'attachment');
    $size = (int)$entry['size'];
    $start = 0;
    $end = $size - 1;
    $partial = false;
    $range = (string)($_SERVER['HTTP_RANGE'] ?? '');
    if ($mode === 'inline' && $size > 0 && preg_match('/^bytes=(\d*)-(\d*)$/', $range, $m) && ($m[1] !== '' || $m[2] !== '')) {
        if ($m[1] === '') { $start = max(0, $size - (int)$m[2]); }
        else { $start = (int)$m[1]; if ($m[2] !== '') $end = min($end, (int)$m[2]); }
        if ($start > $end || $start >= $size) {
            header('Content-Range: bytes */' . $size);
            hcsJson(['ok' => false, 'error' => 'Rango no válido.'], 416);
        }
        $partial = true;
    }
    if ($mode === 'attachment') { require_once __DIR__ . '/raas-debt-lib.php'; raasDebtNoDownload(); }   // con deuda RaaS no se descarga nada
    if ($mode === 'attachment') {
        $meta['downloads'] = (int)($meta['downloads'] ?? 0) + 1;
        hsendMetaWrite($code, $meta);
    }
    $name = (string)$entry['name'];
    $ascii = preg_replace('/[^A-Za-z0-9._ -]+/', '_', $name) ?: 'archivo';
    http_response_code($partial ? 206 : 200);
    header('Content-Type: ' . ($mode === 'inline' ? $entry['type'] : ($mode === 'text' ? 'text/plain; charset=utf-8' : 'application/octet-stream')));
    header('Content-Length: ' . max(0, $end - $start + 1));
    header('Accept-Ranges: ' . ($mode === 'inline' ? 'bytes' : 'none'));
    if ($partial) header('Content-Range: bytes ' . $start . '-' . $end . '/' . $size);
    header('Content-Disposition: ' . ($mode === 'attachment' ? 'attachment' : 'inline') . '; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode($name));
    header('Cache-Control: private, no-store');
    header('X-Content-Type-Options: nosniff');
    // Chrome's PDF viewer refuses to render under a sandbox CSP; every other type gets one.
    if ($entry['type'] !== 'application/pdf') header("Content-Security-Policy: sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
    header('X-Frame-Options: SAMEORIGIN');
    header('Cross-Origin-Resource-Policy: same-origin');
    while (ob_get_level() > 0) ob_end_flush();
    $ok = true;
    hsendStream($code, $meta, $index, $start, $end, function (string $bytes): void { echo $bytes; flush(); }, $ok);
    exit;
}

hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
