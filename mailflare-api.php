<?php
declare(strict_types=1);
/**
 * /api/mailflare — the platform's mail (Mailflare, mailflare-lib.php) for the signed-in account.
 *   GET                                       → {url, domain, online, provisioning, mailbox: {address}|null}
 *   POST {action: create, username, password} → creates <username>@<domain> in Mailflare for this account (one per account)
 * Same origin (X-Requested-With), signed-in account, 20 actions a minute.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/mailflare-lib.php';
if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
try {
    securityBootstrap('api');
    require_once __DIR__ . '/platform-auth-lib.php';
    $session = hashcodAuthSession();
    if ($session === null) hcsJson(['ok' => false, 'code' => 'signin_required', 'error' => 'Inicia sesión con tu cuenta para usar el correo.'], 401);
    $uid = (string)$session['uid'];
    $pdo = constanciaDb();
    $mailbox = mailflareAccountGet($pdo, $uid);
    if ($method === 'GET') {
        hcsJson(['ok' => true, 'url' => mailflareUrl(), 'domain' => mailflareDomain(), 'mailbox' => $mailbox ? ['address' => $mailbox['address']] : null] + mailflareStatus());
    }
    if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $rate = securityRateAllowSliding('mailflare', 20, 60, $uid);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos seguidos. Espera un momento.'], 429);
    $body = hcsBody();
    if ((string)($body['action'] ?? '') !== 'create') hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
    if ($mailbox) hcsJson(['ok' => false, 'error' => 'Tu cuenta ya tiene su correo: ' . $mailbox['address']], 409);
    $name = mailflareCheckUsername((string)($body['username'] ?? ''));
    if (!preg_match('/^[a-z0-9._-]+$/', $name)) hcsJson(['ok' => false, 'error' => $name], 422);
    $password = (string)($body['password'] ?? '');
    if (strlen($password) < 10 || strlen($password) > 128) hcsJson(['ok' => false, 'error' => 'La contraseña del correo debe tener entre 10 y 128 caracteres.'], 422);
    if (mailflareKey() === '') hcsJson(['ok' => false, 'code' => 'needs_key', 'error' => 'El administrador aún no conectó la plataforma con Mailflare.'], 503);
    $domainId = mailflareDomainId();
    if ($domainId === null) hcsJson(['ok' => false, 'code' => 'no_domain', 'error' => 'El dominio ' . mailflareDomain() . ' aún no está añadido en Mailflare.'], 503);
    $r = mailflareCall('POST', '/api/v1/accounts', ['username' => $name, 'domainId' => $domainId, 'password' => $password, 'role' => 'user', 'useAllDomains' => false]);
    if ($r['status'] === 403 && str_contains(strtolower((string)($r['data']['error'] ?? '')), 'license'))
        hcsJson(['ok' => false, 'code' => 'license_required', 'error' => 'Mailflare necesita una licencia Pro o Team para crear buzones a otras personas. Pide tu correo al administrador.'], 403);
    if ($r['status'] === 409) hcsJson(['ok' => false, 'code' => 'taken', 'error' => 'Esa dirección ya existe. Elige otro nombre.'], 409);
    if ($r['status'] < 200 || $r['status'] >= 300) hcsJson(['ok' => false, 'error' => 'Mailflare no creó el buzón (' . ($r['status'] ?: 'sin respuesta') . ').'], 502);
    $address = $name . '@' . mailflareDomain();
    $accountId = (string)($r['data']['account']['id'] ?? $r['data']['user']['id'] ?? $r['data']['id'] ?? '');
    mailflareAccountSave($pdo, $uid, $address, $accountId);
    hcsJson(['ok' => true, 'mailbox' => ['address' => $address]]);
} catch (Throwable $e) {
    error_log('mailflare: ' . $e->getMessage());
    hcsJson(['ok' => false, 'error' => 'No se pudo completar la acción.'], 500);
}
