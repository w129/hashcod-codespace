<?php
declare(strict_types=1);
/**
 * /api/twindesk — GET ?action=issue: a fresh pairing code + QR target for the signed-in account.
 * GET ?action=status&code=...: whether that code has been claimed yet (polled by the Toolbook panel).
 * Signed-in accounts only: pairing a phone to nobody's account makes no sense.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/twindesk-lib.php';

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if ($method !== 'GET') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
securityBootstrap('api');

$session = hashcodAuthSession();
if ($session === null) hcsJson(['ok' => false, 'error' => 'Inicia sesión para conectar un teléfono.'], 401);
$uid = (string)$session['uid'];

$action = (string)($_GET['action'] ?? '');

if ($action === 'issue') {
    $r = securityRateAllowSliding('twindesk-issue', 20, 600, $uid);
    if (empty($r['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera unos minutos.'], 429);
    $origin = (mldsaHttps() ? 'https://' : 'http://') . mldsaHost();
    hcsJson(['ok' => true] + twindeskIssuePairing($uid, $origin));
}

if ($action === 'status') {
    $code = (string)($_GET['code'] ?? '');
    if ($code === '' || strlen($code) > 64) hcsJson(['ok' => false, 'error' => 'Código inválido.'], 400);
    hcsJson(['ok' => true, 'status' => twindeskPairingStatus($code, $uid)]);
}

hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
