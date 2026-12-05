<?php
declare(strict_types=1);
/**
 * Rutas de la Entrega firmada (signed-intake-lib.php, docs/SIGNED_INTAKE.md).
 *
 * Públicas, antes de iniciar sesión (router.php, junto a /api/ai-access):
 *   GET  /api/intake   → la llave pública del administrador, la clave de firma, algoritmos y límites
 *   POST /api/intake   → multipart: «envelope» (JSON del sobre v2) + «files[]» YA cifrados por el navegador; 6 por hora y por IP;
 *                        Turnstile si está activo. El servidor no puede leer nada: comprueba la forma, firma y guarda.
 * Del administrador (después de adminRequire()):
 *   GET  /api/admin/intake               → lista (sin datos personales) y la huella de su llave
 *   GET  /api/admin/intake/open?id=      → verifica la firma y las huellas, marca como visto y entrega lo cifrado
 *   GET  /api/admin/intake/file?id=&n=   → un archivo cifrado (solo si su firma cuadra); lo descifra el navegador del administrador
 *   POST /api/admin/intake/key {publicKey}  → registra su llave pública ML-KEM-1024 (prueba de acción «intake-key»)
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
        $env = json_decode((string)($_POST['envelope'] ?? ''), true);
        if (!is_array($env) || (int)($env['v'] ?? 0) !== 2) intakeReply(['ok' => false, 'error' => 'Falta el sobre cifrado. Recarga la página.'], 400);

        require_once __DIR__ . '/cloudflare-turnstile.php';
        if (cfTurnstileIsEnabled()) {
            $check = cfTurnstileVerify((string)($env['turnstileToken'] ?? ''), securityClientIp());
            if (empty($check['success'])) intakeReply(['ok' => false, 'code' => 'turnstile', 'error' => 'Completa la verificación de Cloudflare antes de enviar.'], 403);
        }
        // los archivos llegan YA cifrados (files[] = cifrado‖etiqueta de cada uno, en orden)
        $cts = [];
        $up = $_FILES['files'] ?? null;
        if (is_array($up) && is_array($up['name'] ?? null)) {
            foreach ($up['name'] as $i => $_) {
                if (($up['error'][$i] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file($up['tmp_name'][$i])) intakeReply(['ok' => false, 'error' => 'Un archivo no llegó completo. Vuelve a intentarlo.'], 400);
                if ((int)$up['size'][$i] > INTAKE_MAX_FILE + INTAKE_TAG) intakeReply(['ok' => false, 'error' => 'Un archivo pasa de 10 MB.'], 400);
                $cts[] = (string)file_get_contents($up['tmp_name'][$i]);
            }
        }
        $e = intakeCheckEnvelope($env, $cts);
        if (isset($e['error'])) intakeReply(['ok' => false, 'error' => $e['error']], $e['status']);
        $out = intakeStore($e, time());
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
        if ($uri === '/api/admin/intake' && $method === 'GET') {
            $a = intakeAdminKey(); $k = intakeKeys();
            intakeReply(['ok' => true, 'items' => intakeList(), 'adminKey' => $a ? ['fingerprint' => $a['fingerprint'], 'createdAt' => $a['createdAt'], 'previous' => $a['previous'] ?? []] : null,
                'serverKemKey' => !empty($k['kem_sk'])] + intakePublic());
        }
        if ($uri === '/api/admin/intake/open' && $method === 'GET') {
            $o = intakeOpen((string)($_GET['id'] ?? ''));
            error_log('intake: admin abre ' . substr((string)($_GET['id'] ?? ''), 0, 20));
            $o ? intakeReply(['ok' => true] + $o) : intakeReply(['ok' => false, 'error' => 'Envío no encontrado.'], 404);
        }
        if ($uri === '/api/admin/intake/file' && $method === 'GET') {
            $ct = intakeFile((string)($_GET['id'] ?? ''), (int)($_GET['n'] ?? -1));
            if ($ct === null) intakeReply(['ok' => false, 'error' => 'El archivo no está, o no cuadra con su firma: no se entrega.'], 409);
            header('Content-Type: application/octet-stream');   // cifrado: lo abre el navegador del administrador con su llave
            header('X-Content-Type-Options: nosniff');
            header('Cache-Control: no-store, private');
            header("Content-Security-Policy: default-src 'none'; sandbox");
            header('Content-Length: ' . strlen($ct));
            echo $ct;
            exit;
        }
        if ($uri === '/api/admin/intake/key' && $method === 'POST') {
            $in = json_decode((string)file_get_contents('php://input', false, null, 0, 8192), true);
            $pk = is_array($in) ? (string)($in['publicKey'] ?? '') : '';
            $raw = intakeB64($pk, INTAKE_KEM_PK);
            if ($raw === null) intakeReply(['ok' => false, 'error' => 'La llave pública no es ML-KEM-1024.'], 400);
            if (!function_exists('adminRequireAction')) require_once __DIR__ . '/admin-passkey-lib.php';
            adminRequireAction('intake-key', intakeFp($raw));
            $out = intakeSetAdminKey($pk);
            error_log('intake: llave del administrador registrada ' . substr($out['fingerprint'] ?? '', 0, 16) . ', v1 pasados: ' . ($out['migrated'] ?? 0));
            $out['ok'] ? intakeReply($out) : intakeReply($out, 400);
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
