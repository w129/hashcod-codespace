<?php
declare(strict_types=1);
/**
 * /api/inbox — el buzón de la cuenta con sesión iniciada (inbox-lib.php, docs/INBOX.md).
 *   GET                         lista (sin contenido) y cuántos sin leer
 *   GET  ?file=<id>             descarga el archivo de un envío
 *   GET  ?file=<id>&view=1      vista previa: imágenes (para <img>) y texto plano; el resto se descarga
 *   POST {action: read|read-all|delete, id}
 * Solo se lee y se cambia el buzón del uid de la sesión: una cuenta no puede ver el de otra.
 */
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/inbox-lib.php';
require_once __DIR__ . '/platform-auth-lib.php';
if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';

function ibxJson(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function ibxList(array $items): void {
    $view = array_map('inboxView', $items);
    ibxJson(['ok' => true, 'items' => $view, 'unread' => count(array_filter($view, fn($v) => !$v['read']))]);
}

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
try {
    securityBootstrap('api');
    $session = hashcodAuthSession();
    if ($session === null) ibxJson(['ok' => false, 'code' => 'signin_required', 'error' => 'Inicia sesión para ver tu buzón.'], 401);
    $uid = (string)$session['uid'];

    if ($method === 'GET') {
        $items = inboxLoad($uid);
        $fileId = (string)($_GET['file'] ?? '');
        if ($fileId === '') ibxList($items);
        $it = inboxValidId($fileId) ? inboxFind($items, $fileId) : null;
        if ($it === null) ibxJson(['ok' => false, 'error' => 'Ese envío no está en tu buzón.'], 404);
        // Todo se sirve aislado: sin scripts, sin recursos externos, sin poder enmarcarse. Solo imágenes y texto se muestran en la página;
        // el texto va siempre como text/plain (un .html o .svg nunca se interpreta como página). El archivo sale trozo a trozo.
        $preview = (string)($it['preview'] ?? 'none');
        $inline = !empty($_GET['view']) && in_array($preview, ['image', 'text'], true);
        if (!$inline) { require_once __DIR__ . '/raas-debt-lib.php'; raasDebtNoDownload(); }   // con deuda RaaS no se descarga nada (la vista previa sí se ve)
        $limit = $inline && $preview === 'text' ? 524288 : 0;   // la vista previa de texto muestra los primeros 512 KB
        @set_time_limit(0);
        header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox");
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store, private');
        header('Cross-Origin-Resource-Policy: same-origin');
        header('Content-Type: ' . ($inline ? ($preview === 'text' ? 'text/plain; charset=utf-8' : (string)$it['mime']) : 'application/octet-stream'));
        $name = (string)($it['name'] ?? 'archivo');
        $ascii = preg_replace('/[^A-Za-z0-9._-]+/', '-', $name) ?: 'archivo';
        header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode($name));
        if ($limit === 0 || (int)$it['size'] <= $limit) header('Content-Length: ' . (int)$it['size']);
        while (ob_get_level() > 0) ob_end_flush();
        $ok = inboxStream($uid, $it, function (string $b) { echo $b; flush(); }, $limit);
        if (!$ok) error_log('[inbox] contenido incompleto ' . $fileId);
        exit;
    }

    if ($method !== 'POST') ibxJson(['ok' => false, 'error' => 'Método no permitido.'], 405);
    if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) ibxJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $rate = securityRateAllowSliding('inbox', 120, 60, $uid);
    if (empty($rate['allowed'])) ibxJson(['ok' => false, 'error' => 'Demasiadas acciones seguidas. Espera un momento.'], 429);
    $raw = (string)file_get_contents('php://input', false, null, 0, 4097);
    $in = strlen($raw) <= 4096 ? json_decode($raw, true) : null;
    if (!is_array($in)) ibxJson(['ok' => false, 'error' => 'Solicitud no válida.'], 400);
    $action = (string)($in['action'] ?? '');
    $id = (string)($in['id'] ?? '');
    if (in_array($action, ['read', 'delete'], true) && !inboxValidId($id)) ibxJson(['ok' => false, 'error' => 'Envío no válido.'], 400);
    $now = time();
    if ($action === 'read' || $action === 'read-all') {
        ibxList(inboxMutate($uid, function (array $items) use ($action, $id, $now) {
            $changed = false;
            foreach ($items as &$it) {
                if ((int)($it['readAt'] ?? 0) === 0 && ($action === 'read-all' || ($it['id'] ?? '') === $id)) { $it['readAt'] = $now; $changed = true; }
            }
            unset($it);
            return $changed ? $items : null;
        }));
    }
    if ($action === 'delete') {
        ibxList(inboxMutate($uid, function (array $items) use ($id) {
            $next = array_values(array_filter($items, fn($it) => ($it['id'] ?? '') !== $id));
            return count($next) === count($items) ? null : $next;
        }));
    }
    ibxJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
} catch (RuntimeException $e) {
    error_log('[inbox] ' . $e->getMessage());
    ibxJson(['ok' => false, 'error' => 'El buzón no está disponible ahora. Intenta de nuevo.'], 503);
}
