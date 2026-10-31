<?php
declare(strict_types=1);
/**
 * /api/hashcod-file-code — POST {action:"issue"} → {code}: a new platform-generated file code, never issued
 * before (see hashcod-file-code-lib.php). POST {action:"contact", code, name, email, phone}: the uploader's
 * details for that file, admin-only (hashcod-uploader-contact-lib.php). Same access as Files uploads (platformPeriodGuard(true)).
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/hashcod-file-code-lib.php';

if (strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET')) !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
platformPeriodGuard(true);
$body = hcsBody();
if (($body['action'] ?? '') === 'contact') {
    // The uploader's name, email and phone for this file — stored encrypted, shown only in the admin dashboard.
    $rate = securityRateAllowSliding('hashcod_file_code_contact', 120, 600);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera unos minutos.'], 429);
    $field = static fn(string $n): string => is_string($body[$n] ?? null) ? substr($body[$n], 0, 300) : '';
    $state = hucSave($field('code'), ['name' => $field('name'), 'email' => $field('email'), 'phone' => $field('phone')]);
    if ($state === 'ok') hcsJson(['ok' => true]);
    if (str_starts_with($state, 'invalid:')) hcsJson(['ok' => false, 'code' => 'contact_invalid', 'error' => substr($state, 8)], 400);
    if ($state === 'locked') hcsJson(['ok' => false, 'code' => 'contact_locked', 'error' => 'Este archivo ya tiene sus datos de contacto.'], 409);
    if ($state === 'not_issued') hcsJson(['ok' => false, 'code' => 'file_code_not_issued', 'error' => hfcRefusal('not_issued')], 400);
    hcsJson(['ok' => false, 'error' => 'No se pudieron guardar tus datos. Intenta de nuevo.'], 503);
}
if (($body['action'] ?? '') !== 'issue') hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
$rate = securityRateAllowSliding('hashcod_file_code_issue', 120, 600);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados códigos seguidos. Espera unos minutos.'], 429);
$code = hfcIssue();
if ($code === '') hcsJson(['ok' => false, 'error' => 'No se pudo generar el código. Intenta de nuevo.'], 503);
hcsJson(['ok' => true, 'code' => $code]);
