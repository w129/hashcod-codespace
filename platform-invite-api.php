<?php
declare(strict_types=1);
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-period-lib.php';

// POST {action:'create'}: only a real, paid Hashcod Pro account may mint an invite (never trial, never
// an existing guest). POST {action:'redeem', code}: anyone, reachable before any period exists — the
// invite code itself is the credential, one-time use, and grants the current browser its own 5-day
// guest window (platform-invite-lib.php), never the owner's subscription or RaaS quota.
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');

$body = hcsBody();
$action = $body['action'] ?? '';
if (!in_array($action, ['create', 'redeem'], true)) hcsJson(['ok' => false, 'error' => 'Acción no soportada.'], 400);

$rate = securityRateAllowSliding('platform_invite_' . $action, $action === 'create' ? 10 : 20, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);

if ($action === 'create') {
    policyConsentGuard();
    if ((hashcodAuthSession()['guestUntil'] ?? 0) > 0 || !platformPeriodActive() || !platformProActive()) {
        hcsJson(['ok' => false, 'error' => 'Solo las cuentas con Hashcod Pro activo pueden invitar.'], 403);
    }
    $owner = (string)(platformPeriodData()['token'] ?? '');
    $code = $owner !== '' ? inviteCreate($owner) : null;
    if ($code === null) hcsJson(['ok' => false, 'error' => 'No se pudo crear la invitación. Intenta de nuevo.'], 503);
    hcsJson(['ok' => true, 'code' => $code]);
}

// redeem
$code = is_string($body['code'] ?? null) ? $body['code'] : '';
if (!inviteRedeem($code)) hcsJson(['ok' => false, 'error' => 'Esta invitación no es válida o ya fue usada.'], 410);
$guest = guestGrant();
hcsJson(['ok' => true, 'guest' => $guest]);

