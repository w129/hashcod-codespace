<?php
declare(strict_types=1);
/**
 * /api/twindesk — pairing + WebRTC signaling relay for the TwinDesk Toolbook tool.
 *
 * Two callers, two auth models:
 *  - The browser (signed-in account, via the Toolbook panel): action=issue, action=status,
 *    action=signal (role=browser), action=signal-poll (role=phone).
 *  - The Android app (no Hashcod account — the pairing code + the device token claim() returns are
 *    its only credential): action=claim, action=signal (role=phone), action=signal-poll (role=browser).
 * See twindesk-lib.php for the storage/TTL model and why no media ever passes through this endpoint.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/twindesk-lib.php';

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
securityBootstrap('api');

$action = $method === 'GET' ? (string)($_GET['action'] ?? '') : '';
$body = [];
if ($method === 'POST') {
    $body = hcsBody();
    $action = is_string($body['action'] ?? null) ? $body['action'] : '';
}

function twindeskValidCode($code): bool {
    return is_string($code) && $code !== '' && strlen($code) <= 64;
}

// ---- Browser actions (signed-in account) --------------------------------------------------------
if ($action === 'issue' || $action === 'status') {
    $session = hashcodAuthSession();
    if ($session === null) hcsJson(['ok' => false, 'error' => 'Inicia sesión para conectar un teléfono.'], 401);
    $uid = (string)$session['uid'];

    if ($action === 'issue') {
        $r = securityRateAllowSliding('twindesk-issue', 120, 600, $uid);
        if (empty($r['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera unos minutos.'], 429);
        $origin = (mldsaHttps() ? 'https://' : 'http://') . mldsaHost();
        hcsJson(['ok' => true] + twindeskIssuePairing($uid, $origin));
    }

    $code = (string)($_GET['code'] ?? '');
    if (!twindeskValidCode($code)) hcsJson(['ok' => false, 'error' => 'Código inválido.'], 400);
    hcsJson(['ok' => true, 'status' => twindeskPairingStatus($code, $uid)]);
}

// ---- Phone action: claim a pairing code (no Hashcod session — the code is the credential) -------
if ($action === 'claim') {
    if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    $code = (string)($body['code'] ?? '');
    if (!twindeskValidCode($code)) hcsJson(['ok' => false, 'error' => 'Código inválido.'], 400);
    $r = securityRateAllowSliding('twindesk-claim', 30, 600, $code);
    if (empty($r['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera unos minutos.'], 429);
    $deviceName = is_string($body['deviceName'] ?? null) ? $body['deviceName'] : 'Teléfono';
    $result = twindeskClaimPairing($code, $deviceName);
    if (!$result['ok']) {
        $messages = ['not_found' => 'Ese código no existe o ya venció.', 'already_claimed' => 'Ese código ya fue usado por otro teléfono.', 'storage' => 'No se pudo completar la conexión. Intenta de nuevo.'];
        hcsJson(['ok' => false, 'error' => $messages[$result['error']] ?? 'No se pudo conectar.'], 400);
    }
    hcsJson(['ok' => true, 'deviceToken' => $result['deviceToken'], 'iceServers' => $result['iceServers']]);
}

// ---- Signaling relay: both browser and phone go through the same two actions --------------------
if ($action === 'signal' || $action === 'signal-poll') {
    $code = (string)($method === 'POST' ? ($body['code'] ?? '') : ($_GET['code'] ?? ''));
    if (!twindeskValidCode($code)) hcsJson(['ok' => false, 'error' => 'Código inválido.'], 400);
    $deviceToken = (string)($method === 'POST' ? ($body['deviceToken'] ?? '') : ($_GET['deviceToken'] ?? ''));

    if ($deviceToken !== '') {
        // Calling as the phone: the device token issued at claim() time is its only credential.
        if (!twindeskDeviceTokenValid($code, $deviceToken)) hcsJson(['ok' => false, 'error' => 'Sesión no reconocida.'], 403);
        $r = securityRateAllowSliding('twindesk-signal', 300, 60, $code);
        if (empty($r['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas solicitudes.'], 429);
        twindeskTouchSession($code);
        if ($action === 'signal') {
            $message = is_array($body['message'] ?? null) ? $body['message'] : null;
            if ($message === null) hcsJson(['ok' => false, 'error' => 'Mensaje inválido.'], 400);
            $seq = twindeskSignalPush($code, 'phone', $message);
            if ($seq === null) hcsJson(['ok' => false, 'error' => 'No se pudo enviar.'], 503);
            hcsJson(['ok' => true, 'seq' => $seq]);
        }
        // signal-poll: the phone listens for the browser's offer/answer/ICE.
        $since = (int)($_GET['since'] ?? 0);
        hcsJson(['ok' => true, 'items' => twindeskSignalPoll($code, 'browser', $since)]);
    }

    // Calling as the browser: the account session plus ownership of the code.
    $session = hashcodAuthSession();
    if ($session === null) hcsJson(['ok' => false, 'error' => 'Inicia sesión para conectar un teléfono.'], 401);
    $uid = (string)$session['uid'];
    if (twindeskPairingStatus($code, $uid) !== 'connected') hcsJson(['ok' => false, 'error' => 'Ese código no está conectado.'], 400);
    $r = securityRateAllowSliding('twindesk-signal', 300, 60, $uid);
    if (empty($r['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas solicitudes.'], 429);
    twindeskTouchSession($code);
    if ($action === 'signal') {
        $message = is_array($body['message'] ?? null) ? $body['message'] : null;
        if ($message === null) hcsJson(['ok' => false, 'error' => 'Mensaje inválido.'], 400);
        $seq = twindeskSignalPush($code, 'browser', $message);
        if ($seq === null) hcsJson(['ok' => false, 'error' => 'No se pudo enviar.'], 503);
        hcsJson(['ok' => true, 'seq' => $seq]);
    }
    // signal-poll: the browser listens for the phone's offer/answer/ICE.
    $since = (int)($_GET['since'] ?? 0);
    hcsJson(['ok' => true, 'items' => twindeskSignalPoll($code, 'phone', $since)]);
}

hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
