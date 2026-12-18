<?php
declare(strict_types=1);
/**
 * /api/issue-tickets — la herramienta Issue ticket (issue-ticket-lib.php, docs/ISSUE_TICKETS.md). Solo lectura:
 *   POST {action: "list"}                 los tickets de la cuenta con sesión (el administrador: todos)
 *   POST {action: "get", number: "TK-…"}  un ticket con su log completo y la comprobación de su sello
 * No existe ninguna acción para crear, editar ni borrar: los tickets los emite el servidor al enviar un archivo a tokenizar.
 */
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/admin-device.php';
if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';
require_once __DIR__ . '/issue-ticket-lib.php';

function itkJson(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') itkJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site'
    || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) itkJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 2048) itkJson(['ok' => false, 'error' => 'Request too large.'], 413);
$body = json_decode((string)file_get_contents('php://input', false, null, 0, 2049), true);
if (!is_array($body)) itkJson(['ok' => false, 'error' => 'Invalid JSON.'], 400);
$action = $body['action'] ?? '';
if (!in_array($action, ['list', 'get'], true)) itkJson(['ok' => false, 'code' => 'read_only', 'error' => 'Los tickets no se pueden crear, editar ni borrar desde aquí.'], 400);

$admin = adminCredentialAuthorized();
$session = hashcodAuthSession();
if (!$admin && (!$session || !empty($session['guestUntil']))) itkJson(['ok' => false, 'code' => 'signin_required', 'error' => 'Inicia sesión con tu cuenta para ver tus tickets.'], 401);
$owner = $admin ? null : (string)$session['uid'];
$rate = securityRateAllowSliding('issue_tickets', 90, 60);
if (empty($rate['allowed'])) itkJson(['ok' => false, 'error' => 'Demasiadas consultas. Espera un minuto.'], 429);

try {
    if ($action === 'list') itkJson(['ok' => true, 'admin' => $admin, 'tickets' => itkList($owner)]);
    $number = is_string($body['number'] ?? null) ? strtoupper($body['number']) : '';
    if (!itkValidNumber($number)) itkJson(['ok' => false, 'error' => 'Número de ticket incorrecto.'], 400);
    $ticket = itkGet($number, $owner);
    if ($ticket === null) itkJson(['ok' => false, 'error' => 'Ese ticket no existe o no es de tu cuenta.'], 404);
    itkJson(['ok' => true, 'admin' => $admin, 'ticket' => $ticket]);
} catch (Throwable $error) {
    error_log('[issue-ticket] read failed: ' . get_class($error));
    itkJson(['ok' => false, 'error' => 'No se pudieron leer los tickets ahora. Intenta de nuevo.'], 503);
}
