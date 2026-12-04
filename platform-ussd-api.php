<?php
declare(strict_types=1);
/**
 * La parte de la cuenta del acceso USSD (platform-ussd-lib.php, docs/USSD.md), para la tarjeta «Acceso USSD»:
 *   GET    /api/ussd/config    → {linked, phone (enmascarado), locked, updatedAt, usedAt, shortcode}
 *   POST   /api/ussd/vincular  {phone, pin} → vincula, o cambia el PIN (y desbloquea); {pin} solo cambia el PIN del número ya vinculado
 *   DELETE /api/ussd/vincular  → desvincula
 * Solo cuentas con sesión (nunca un invitado), solo el mismo origen.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-ussd-lib.php';

$path = (string)($_SERVER['HASHCOD_USSD_PATH'] ?? '');
$method = (string)($_SERVER['REQUEST_METHOD'] ?? '');
$allowed = $path === '/api/ussd/config' ? ['GET'] : ['POST', 'DELETE'];
if (!in_array($method, $allowed, true)) { header('Allow: ' . implode(', ', $allowed)); hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405); }
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
$rate = securityRateAllowSliding('ussd_account_' . strtolower($method), $method === 'GET' ? 30 : 10, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);

$uid = ussdSessionUid();
if ($uid === null) hcsJson(['ok' => false, 'code' => 'session', 'error' => 'Entra a tu cuenta para usar el acceso USSD.', 'shortcode' => ussdShortcode(), 'sms' => ussdSmsNumber()], 401);
try {
    if ($method === 'GET') hcsJson(['ok' => true] + ussdPublic(ussdGet($uid)));
    if ($method === 'DELETE') { ussdUnlink($uid); hcsJson(['ok' => true] + ussdPublic(null)); }
    $body = hcsBody();
    // cambiar solo el PIN: sin «phone», se queda el número ya vinculado (la tarjeta solo conoce el número enmascarado)
    $phone = $body['phone'] ?? null;
    if (($phone === null || $phone === '') && ($cur = ussdGet($uid)) !== null) $phone = $cur['phone'];
    ussdLink($uid, $phone, $body['pin'] ?? null);
    hcsJson(['ok' => true, 'saved' => true] + ussdPublic(ussdGet($uid)));
} catch (UssdInvalid $e) {
    hcsJson(['ok' => false, 'error' => $e->getMessage()], 400);
} catch (Throwable $e) {
    error_log('[ussd] ' . get_class($e));
    hcsJson(['ok' => false, 'error' => 'El acceso USSD no está disponible ahora. Intenta de nuevo.'], 503);
}
