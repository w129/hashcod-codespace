<?php
declare(strict_types=1);
/**
 * Rutas de la Entrega firmada (signed-intake-lib.php, docs/SIGNED_INTAKE.md).
 *
 * Públicas, antes de iniciar sesión (router.php, junto a /api/ai-access):
 *   GET  /api/intake   → claves públicas, algoritmos y límites
 *   POST /api/intake   → multipart: «data» (JSON con los campos) + «files[]»; 6 envíos por hora y por IP; Turnstile si está activo
 * Del administrador (después de adminRequire()):
 *   GET  /api/admin/intake               → lista (sin datos personales)
 *   GET  /api/admin/intake/open?id=      → verifica, descifra y marca como visto
 *   GET  /api/admin/intake/file?id=&n=   → un archivo descifrado (solo si su firma y su cifrado cuadran)
 *   POST /api/admin/intake/delete {id}   → borrar (con la prueba de acción si la doble entrada está armada)
 */
require_once __DIR__ . '/signed-intake-lib.php';

function intakeReply(array $body, int $status = 200): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function intakeServePublic(): never {
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method === 'GET') intakeReply(['ok' => true] + intakePublic());
        if ($method !== 'POST') intakeReply(['ok' => false, 'error' => 'Método no permitido'], 405);
        $rate = securityRateAllowSliding('intake_submit', 6, 3600);
        if (empty($rate['allowed'])) { header('Retry-After: ' . (int)($rate['retry_after'] ?? 600)); intakeReply(['ok' => false, 'code' => 'rate_limited', 'error' => 'Demasiados envíos desde esta conexión. Espera un poco.'], 429); }
        if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > INTAKE_MAX_TOTAL + 1048576) intakeReply(['ok' => false, 'error' => 'El envío pasa de 25 MB en total.'], 413);
        $in = json_decode((string)($_POST['data'] ?? ''), true);
        if (!is_array($in)) intakeReply(['ok' => false, 'error' => 'Faltan los datos del formulario. Recarga la página.'], 400);

        require_once __DIR__ . '/cloudflare-turnstile.php';
        if (cfTurnstileIsEnabled()) {
            $check = cfTurnstileVerify((string)($in['turnstileToken'] ?? ''), securityClientIp());
            if (empty($check['success'])) intakeReply(['ok' => false, 'code' => 'turnstile', 'error' => 'Completa la verificación de Cloudflare antes de enviar.'], 403);
        }
        $v = intakeValidate($in);
        if (isset($v['errors'])) intakeReply(['ok' => false, 'error' => 'Revisa los campos marcados.', 'fields' => $v['errors']], 400);

        $files = [];
        $up = $_FILES['files'] ?? null;
        if (is_array($up) && is_array($up['name'] ?? null)) {
            foreach ($up['name'] as $i => $name) {
                if (($up['error'][$i] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) continue;
                if ($up['error'][$i] !== UPLOAD_ERR_OK) intakeReply(['ok' => false, 'error' => '«' . intakeFileName((string)$name) . '» no llegó completo. Vuelve a intentarlo.'], 400);
                if (!is_uploaded_file($up['tmp_name'][$i])) intakeReply(['ok' => false, 'error' => 'Archivo no válido.'], 400);
                $files[] = ['name' => (string)$name, 'type' => (string)($up['type'][$i] ?? ''), 'path' => $up['tmp_name'][$i]];
            }
        }
        $why = intakeCheckFiles($files);
        if ($why !== '') intakeReply(['ok' => false, 'error' => $why, 'fields' => ['files' => $why]], 400);
        $out = intakeSubmit($v['fields'], $files, time());
        if (!$out['ok']) intakeReply(['ok' => false, 'error' => $out['error']], $out['status']);
        intakeReply(['ok' => true, 'receipt' => $out['receipt']]);
    } catch (RuntimeException $e) {
        error_log('intake: ' . $e->getMessage());
        intakeReply(['ok' => false, 'error' => 'El buzón no está disponible ahora. Intenta de nuevo en un momento.'], 503);
    }
}

function intakeServeAdmin(string $uri): never {
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($uri === '/api/admin/intake' && $method === 'GET') intakeReply(['ok' => true, 'items' => intakeList()] + intakePublic());
        if ($uri === '/api/admin/intake/open' && $method === 'GET') {
            $o = intakeOpen((string)($_GET['id'] ?? ''));
            error_log('intake: admin abre ' . substr((string)($_GET['id'] ?? ''), 0, 20));
            $o ? intakeReply(['ok' => true] + $o) : intakeReply(['ok' => false, 'error' => 'Envío no encontrado.'], 404);
        }
        if ($uri === '/api/admin/intake/file' && $method === 'GET') {
            $f = intakeFile((string)($_GET['id'] ?? ''), (int)($_GET['n'] ?? -1));
            if (!$f) intakeReply(['ok' => false, 'error' => 'El archivo no está, o no cuadra con su firma: no se entrega.'], 409);
            [$name, $bytes] = $f;
            error_log('intake: admin descarga ' . substr((string)$_GET['id'], 0, 20) . '#' . (int)$_GET['n']);
            header('Content-Type: application/octet-stream');
            header('X-Content-Type-Options: nosniff');
            header('Cache-Control: no-store, private');
            header("Content-Security-Policy: default-src 'none'; sandbox");
            header('Content-Disposition: attachment; filename="' . preg_replace('/[^\w.-]/', '_', $name) . '"; filename*=UTF-8\'\'' . rawurlencode($name));
            header('Content-Length: ' . strlen($bytes));
            echo $bytes;
            exit;
        }
        if ($uri === '/api/admin/intake/delete' && $method === 'POST') {
            $in = json_decode((string)file_get_contents('php://input', false, null, 0, 4096), true);
            $id = is_array($in) ? (string)($in['id'] ?? '') : '';
            if (!intakeValidId($id)) intakeReply(['ok' => false, 'error' => 'Envío no válido.'], 400);
            if (!function_exists('adminRequireAction')) require_once __DIR__ . '/admin-passkey-lib.php';
            adminRequireAction('intake-delete', $id);
            intakeRemove($id) ? intakeReply(['ok' => true]) : intakeReply(['ok' => false, 'error' => 'Envío no encontrado.'], 404);
        }
        intakeReply(['ok' => false, 'error' => 'Ruta no encontrada.'], 404);
    } catch (RuntimeException $e) {
        error_log('intake admin: ' . $e->getMessage());
        intakeReply(['ok' => false, 'error' => 'El buzón no está disponible ahora.'], 503);
    }
}
