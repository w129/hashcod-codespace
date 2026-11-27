<?php
declare(strict_types=1);
/**
 * /api/account-qr — QR de cuenta (account-qr-lib.php, docs/ACCOUNT_QR.md).
 *   GET  ?action=issue              cuenta con sesión → {token, url, code, expiresAt, step}  (cambia cada 2 minutos)
 *   POST {action: open, token}      el token escaneado → {ticket, code, expiresAt}            (sin sesión; no dice de quién es)
 *   POST {action: verify, ticket}   con la sesión de la MISMA cuenta → {valid, type, proUntil, dni}
 * Mismo origen, límites por IP y por cuenta; nada se guarda.
 */
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/account-pro-lib.php';
require_once __DIR__ . '/account-qr-lib.php';

function aqrJson(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function aqrLimit(string $bucket, int $limit, int $window, ?string $key = null): void {
    $rate = securityRateAllowSliding($bucket, $limit, $window, $key);
    if (empty($rate['allowed'])) aqrJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un momento.'], 429);
}

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
try {
    securityBootstrap('api');
    if (!mldsaOriginAllowed() && ($method === 'POST' || isset($_SERVER['HTTP_ORIGIN']))) aqrJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    if (strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) aqrJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $session = hashcodAuthSession();

    if ($method === 'GET') {
        if (($_GET['action'] ?? '') !== 'issue') aqrJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
        if ($session === null) aqrJson(['ok' => false, 'reason' => 'signin_required', 'error' => 'Inicia sesión para ver el QR de tu cuenta.'], 401);
        if (($session['guestUntil'] ?? 0) > 0) aqrJson(['ok' => false, 'reason' => 'guest', 'error' => 'Las cuentas de invitado no tienen QR de cuenta.'], 403);
        aqrLimit('account-qr-issue', 90, 600, (string)$session['uid']);
        aqrJson(['ok' => true] + accountQrIssue((string)$session['uid']));
    }
    if ($method !== 'POST') aqrJson(['ok' => false, 'error' => 'Método no permitido.'], 405);
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 2048) aqrJson(['ok' => false, 'error' => 'Solicitud demasiado grande.'], 413);
    $in = json_decode((string)file_get_contents('php://input', false, null, 0, 2049), true);
    if (!is_array($in)) aqrJson(['ok' => false, 'error' => 'Solicitud no válida.'], 400);
    $action = (string)($in['action'] ?? '');

    if ($action === 'open') {
        aqrLimit('account-qr-open', 30, 60);
        $scan = accountQrScan((string)($in['token'] ?? ''));
        if ($scan === null) aqrJson(['ok' => false, 'reason' => 'invalid', 'error' => 'Este QR no es de Hashcod Codespace o está dañado.'], 400);
        if (!empty($scan['expired'])) aqrJson(['ok' => false, 'reason' => 'expired', 'error' => 'Este QR caducó: cambia cada 2 minutos. Escanea el que se ve ahora.'], 410);
        aqrJson(['ok' => true] + $scan);
    }
    if ($action === 'verify') {
        aqrLimit('account-qr-verify', 20, 60);
        $ticket = accountQrTicket((string)($in['ticket'] ?? ''));
        if ($ticket === null) aqrJson(['ok' => false, 'reason' => 'invalid', 'error' => 'La validación no es válida. Vuelve a escanear el QR.'], 400);
        if (!empty($ticket['expired'])) aqrJson(['ok' => false, 'reason' => 'expired', 'error' => 'Pasaron más de 10 minutos desde el escaneo. Vuelve a escanear el QR.'], 410);
        if ($session === null) aqrJson(['ok' => false, 'reason' => 'signin_required', 'error' => 'Inicia sesión con tu xu.dni para validar.'], 401);
        if (!hash_equals((string)$ticket['uid'], (string)$session['uid'])) aqrJson(['ok' => false, 'reason' => 'other_account', 'error' => 'Este QR pertenece a otra cuenta. Inicia sesión con el xu.dni de la cuenta que muestra el QR.'], 403);
        $guest = ($session['guestUntil'] ?? 0) > 0;
        $lookup = $guest ? ['verified' => true, 'until' => null] : accountProLookup((string)$session['uid']);
        if (empty($lookup['verified'])) aqrJson(['ok' => false, 'reason' => 'unavailable', 'error' => 'No se pudo comprobar el plan de la cuenta ahora. Intenta de nuevo en un momento.'], 503);
        $proUntil = $lookup['until'];
        $type = $guest ? 'guest' : ($proUntil !== null ? 'pro' : 'trial');
        aqrJson(['ok' => true, 'valid' => $type === 'pro', 'type' => $type, 'proUntil' => $proUntil, 'dni' => accountQrMask((string)($session['email'] ?? '')),
            'code' => accountQrCode((string)$session['uid'], (int)$ticket['w']), 'checkedAt' => time()]);
    }
    aqrJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
} catch (Throwable $e) {
    error_log('[account-qr] ' . get_class($e));
    aqrJson(['ok' => false, 'error' => 'La validación no está disponible ahora. Intenta de nuevo.'], 503);
}
