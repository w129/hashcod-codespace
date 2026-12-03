<?php
declare(strict_types=1);
/**
 * /api/files-cli — comando de terminal de Files (hashcod-files-cli-lib.php, docs/FILES_CLI.md).
 *
 * Desde la plataforma (sesión + misma página):
 *   GET  ?action=status                  paquete, tokens y cuántos archivos tiene vinculados la cuenta
 *   POST {action: token.create, label}   token nuevo (se muestra una sola vez)
 *   POST {action: token.revoke, id}
 * Desde el terminal (Authorization: Bearer hcf_…; sin cookies):
 *   GET  ?action=whoami | ?action=files  la cuenta y SOLO sus archivos
 *   POST {action: download, id, code}    descarga uno de sus archivos con su código (el mismo que en la web)
 *   POST {action: link, name, code}      vincula un archivo subido antes de existir el comando, demostrando su código
 */
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/hashcod-files-cli-lib.php';
if (!defined('HCS_LIBRARY_ONLY')) define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
$GLOBALS['hcsThrowOnUnavailable'] = true;

function hfcJson(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function hfcLimit(string $bucket, int $limit, int $window, ?string $key = null): void {
    $rate = securityRateAllowSliding($bucket, $limit, $window, $key);
    if (empty($rate['allowed'])) hfcJson(['ok' => false, 'error' => 'Demasiadas peticiones seguidas. Espera un momento.'], 429);
}
function hfcMask(string $id): string {
    $length = mb_strlen($id);
    return $length <= 6 ? $id : mb_substr($id, 0, 4) . str_repeat('•', min(6, $length - 7)) . mb_substr($id, -3);
}
/** Llamada a la nube de Files en nombre del comando: con su período y su cuenta; renueva el período técnico si caducó. */
function hfcEdge(string $action, ?array $body, array $auth): array {
    $GLOBALS['hcsAccountUidOverride'] = (string)$auth['uid'];
    if ($body !== null) $body['token'] = (string)$auth['periodToken'];
    $result = hcsCallOnce($action, $body);
    if ($result['status'] === 403 && $body !== null && $auth['periodToken'] !== '' && hcsPeriodExpired($result['raw'])) {
        $renewal = json_decode(hcsCallOnce('period.free', ['token' => $auth['periodToken']])['raw'], true);
        if (is_array($renewal) && !empty($renewal['ok']) && ($renewal['token'] ?? null) === $auth['periodToken']) $result = hcsCallOnce($action, $body);
    }
    return $result;
}
/** La lista de la nube (común a todas las cuentas) reducida a los archivos de esta cuenta. */
function hfcOwnFiles(array $auth): array {
    $list = json_decode(hcsCallOnce('files.list', null)['raw'], true);
    if (!is_array($list) || empty($list['ok']) || !is_array($list['files'] ?? null)) hfcJson(['ok' => false, 'error' => 'Files no responde ahora. Intenta de nuevo.'], 503);
    $owned = array_flip(hfcliOwnedIds((string)$auth['uid'], (string)$auth['periodToken']));
    $out = [];
    foreach ($list['files'] as $file) {
        if (!is_array($file) || !is_string($file['id'] ?? null) || !isset($owned[$file['id']])) continue;
        $out[] = ['id' => $file['id'], 'name' => (string)($file['name'] ?? ''), 'size' => (int)($file['size'] ?? 0), 'type' => (string)($file['type'] ?? ''), 'uploadedAt' => (string)($file['uploadedAt'] ?? '')];
    }
    return ['files' => $out, 'all' => $list['files']];
}

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
try {
    securityBootstrap('api');
    $bearer = '';
    if (preg_match('/^Bearer\s+(\S+)$/i', (string)($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? ''), $m)) $bearer = $m[1];
    elseif (is_string($_SERVER['HTTP_X_HASHCOD_TOKEN'] ?? null)) $bearer = trim($_SERVER['HTTP_X_HASHCOD_TOKEN']);   // por si un proxy quita Authorization
    $in = [];
    if ($method === 'POST') {
        if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 4096) hfcJson(['ok' => false, 'error' => 'Solicitud demasiado grande.'], 413);
        $in = json_decode((string)file_get_contents('php://input', false, null, 0, 4097), true);
        if (!is_array($in)) hfcJson(['ok' => false, 'error' => 'Solicitud no válida.'], 400);
    }
    $action = $method === 'GET' ? (string)($_GET['action'] ?? '') : (string)($in['action'] ?? '');

    // ——— terminal ———
    if ($bearer !== '') {
        hfcLimit('files-cli-ip', 240, 600);
        $auth = hfcliAuth($bearer);
        if ($auth === null) hfcJson(['ok' => false, 'reason' => 'token', 'error' => 'Token no válido o revocado. Crea uno nuevo en la plataforma (Files › Terminal).'], 401);
        hfcLimit('files-cli-token', 180, 600, (string)$auth['id']);
        // deuda RaaS (docs/RAAS_DEBT.md): con la cuenta bloqueada el comando no responde; con deuda no descarga
        require_once __DIR__ . '/raas-debt-lib.php';
        raasDebtNotBlocked((string)$auth['uid']);
        if ($action === 'download' || $action === 'link') raasDebtNoDownload((string)$auth['uid']);
        if ($method === 'GET' && $action === 'whoami') {
            hfcJson(['ok' => true, 'dni' => hfcMask((string)($auth['dni'] ?? '')), 'linked' => count(hfcliOwnedIds((string)$auth['uid'], (string)$auth['periodToken'])), 'token' => ['id' => $auth['id'], 'label' => $auth['label'] ?? '']]);
        }
        if ($method === 'GET' && $action === 'files') hfcJson(['ok' => true, 'files' => hfcOwnFiles($auth)['files']]);
        if ($method === 'POST' && $action === 'download') {
            $id = (string)($in['id'] ?? ''); $code = (string)($in['code'] ?? '');
            if (!hfcliValidFileId($id) || !in_array($id, hfcliOwnedIds((string)$auth['uid'], (string)$auth['periodToken']), true)) hfcJson(['ok' => false, 'error' => 'Ese archivo no es de tu cuenta.'], 404);
            $response = hfcEdge('files.download', ['id' => $id, 'code' => $code], $auth);
            if ($response['status'] === 200) hcsForwardResponse($response, true);
            $data = json_decode($response['raw'], true);
            hfcJson(['ok' => false, 'error' => $response['status'] === 401 ? 'Código incorrecto: usa el código exacto de ese archivo.' : (is_array($data) && is_string($data['error'] ?? null) ? $data['error'] : 'No se pudo descargar el archivo.')], $response['status'] >= 400 ? $response['status'] : 502);
        }
        if ($method === 'POST' && $action === 'link') {
            hfcLimit('files-cli-link', 20, 600, (string)$auth['uid']);
            $name = trim((string)($in['name'] ?? '')); $code = (string)($in['code'] ?? '');
            if ($name === '' || mb_strlen($name) > 255 || $code === '') hfcJson(['ok' => false, 'error' => 'Escribe el nombre exacto del archivo y su código.'], 400);
            $own = hfcOwnFiles($auth);
            $ownedIds = array_column($own['files'], 'id');
            $candidates = array_values(array_filter($own['all'], fn($f) => is_array($f) && ($f['name'] ?? null) === $name && !in_array($f['id'] ?? '', $ownedIds, true)));
            foreach (array_slice($candidates, 0, 5) as $file) {
                // Demostrar el código es demostrar que el archivo es tuyo: es el que eligió quien lo subió.
                $response = hfcEdge('files.download', ['id' => (string)$file['id'], 'code' => $code], $auth);
                if ($response['status'] === 200) { hfcliLink((string)$auth['uid'], (string)$file['id']); hfcJson(['ok' => true, 'linked' => ['id' => $file['id'], 'name' => $name]]); }
            }
            hfcJson(['ok' => false, 'error' => $candidates ? 'El código no corresponde a ningún archivo con ese nombre.' : 'No hay ningún archivo sin vincular con ese nombre exacto.'], 404);
        }
        hfcJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
    }

    // ——— plataforma (sesión de la cuenta, misma página) ———
    if (!mldsaOriginAllowed() && ($method === 'POST' || isset($_SERVER['HTTP_ORIGIN']))) hfcJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    if (strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) hfcJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $session = hashcodAuthSession();
    if ($session === null) hfcJson(['ok' => false, 'reason' => 'signin_required', 'error' => 'Inicia sesión para usar tus archivos desde el terminal.'], 401);
    if (($session['guestUntil'] ?? 0) > 0) hfcJson(['ok' => false, 'reason' => 'guest', 'error' => 'Las cuentas de invitado no pueden usar el terminal.'], 403);
    $uid = (string)$session['uid'];
    require_once __DIR__ . '/platform-period-lib.php';
    $periodToken = (string)(platformPeriodData()['token'] ?? '');
    $origin = hfcliOrigin();
    $package = ['name' => HFCLI_PACKAGE, 'version' => HFCLI_VERSION, 'tarball' => $origin . '/npm/hashcod-files.tgz', 'run' => 'npx -y ' . $origin . '/npm/hashcod-files.tgz'];
    if ($method === 'GET' && $action === 'status') {
        hfcLimit('files-cli-status', 120, 600, $uid);
        hfcJson(['ok' => true, 'package' => $package, 'tokens' => hfcliTokens($uid), 'linked' => count(hfcliOwnedIds($uid, $periodToken)), 'maxTokens' => HFCLI_MAX_TOKENS]);
    }
    if ($method === 'POST' && $action === 'token.create') {
        hfcLimit('files-cli-create', 10, 600, $uid);
        $label = trim(preg_replace('/[\x00-\x1f\x7f]/u', '', (string)($in['label'] ?? '')) ?? '');
        $label = mb_substr($label !== '' ? $label : 'Mi computadora', 0, 40);
        try { $created = hfcliCreateToken($uid, (string)($session['email'] ?? ''), $periodToken, $label); }
        catch (LengthException $e) { hfcJson(['ok' => false, 'error' => $e->getMessage()], 409); }
        hfcJson(['ok' => true, 'token' => $created['token'], 'id' => $created['id'], 'login' => $package['run'] . ' login ' . $created['token'], 'tokens' => hfcliTokens($uid)]);
    }
    if ($method === 'POST' && $action === 'token.revoke') {
        $id = (string)($in['id'] ?? '');
        if (preg_match('/^[a-f0-9]{12}$/D', $id) !== 1 || !hfcliRevoke($uid, $id)) hfcJson(['ok' => false, 'error' => 'Ese token no existe.'], 404);
        hfcJson(['ok' => true, 'tokens' => hfcliTokens($uid)]);
    }
    hfcJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
} catch (RuntimeException $e) {
    error_log('[files-cli] ' . $e->getMessage());
    hfcJson(['ok' => false, 'error' => $e->getMessage() === 'files_cloud_unavailable' ? 'Files no responde ahora. Intenta de nuevo en un momento.' : 'El servicio no está disponible ahora. Intenta de nuevo.'], 503);
} catch (Throwable $e) {
    error_log('[files-cli] ' . get_class($e));
    hfcJson(['ok' => false, 'error' => 'El servicio no está disponible ahora. Intenta de nuevo.'], 503);
}
