<?php
declare(strict_types=1);
/**
 * /api/label-inbox — el buzón de etiquetas de la cuenta con sesión iniciada (label-inbox-lib.php, docs/LABEL_INBOX.md).
 *   GET                      lista (sin imágenes) y cuántas sin leer
 *   GET  ?svg=<id>[&dl=1]    la imagen SVG de una etiqueta (para <img> o para descargarla)
 *   POST {action: read|read-all|delete, id}
 * Solo se lee y se cambia el buzón del uid de la sesión: una cuenta no puede ver el de otra.
 */
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/label-inbox-lib.php';
require_once __DIR__ . '/platform-auth-lib.php';
if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';

function lbxJson(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
try {
    securityBootstrap('api');
    $session = hashcodAuthSession();
    if ($session === null) lbxJson(['ok' => false, 'code' => 'signin_required', 'error' => 'Inicia sesión para ver tu buzón de etiquetas.'], 401);
    $uid = (string)$session['uid'];

    if ($method === 'GET') {
        $items = labelInboxLoad($uid);
        $svgId = (string)($_GET['svg'] ?? '');
        if ($svgId !== '') {
            $it = labelInboxValidId($svgId) ? labelInboxFind($items, $svgId) : null;
            if ($it === null) lbxJson(['ok' => false, 'error' => 'Esa etiqueta no está en tu buzón.'], 404);
            // El SVG lo generó OpencriptG, pero se sirve aislado igualmente: sin scripts, sin recursos externos, sin poder enmarcarse.
            header('Content-Type: image/svg+xml; charset=utf-8');
            header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox");
            header('X-Content-Type-Options: nosniff');
            header('Cache-Control: no-store, private');
            header('Cross-Origin-Resource-Policy: same-origin');
            if (!empty($_GET['dl'])) {
                $name = preg_replace('/[^A-Za-z0-9._-]+/', '-', (string)($it['ref'] ?? 'etiqueta')) ?: 'etiqueta';
                header('Content-Disposition: attachment; filename="etiqueta-' . $name . '.svg"');
            }
            echo (string)$it['svg'];
            exit;
        }
        $view = array_map('labelInboxView', $items);
        lbxJson(['ok' => true, 'items' => $view, 'unread' => count(array_filter($view, fn($v) => !$v['read']))]);
    }

    if ($method !== 'POST') lbxJson(['ok' => false, 'error' => 'Método no permitido.'], 405);
    if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) lbxJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $rate = securityRateAllowSliding('label_inbox', 120, 60, $uid);
    if (empty($rate['allowed'])) lbxJson(['ok' => false, 'error' => 'Demasiadas acciones seguidas. Espera un momento.'], 429);
    $raw = (string)file_get_contents('php://input', false, null, 0, 4097);
    $in = strlen($raw) <= 4096 ? json_decode($raw, true) : null;
    if (!is_array($in)) lbxJson(['ok' => false, 'error' => 'Solicitud no válida.'], 400);
    $action = (string)($in['action'] ?? '');
    $id = (string)($in['id'] ?? '');
    if (in_array($action, ['read', 'delete'], true) && !labelInboxValidId($id)) lbxJson(['ok' => false, 'error' => 'Etiqueta no válida.'], 400);
    $now = time();
    if ($action === 'read' || $action === 'read-all') {
        $items = labelInboxMutate($uid, function (array $items) use ($action, $id, $now) {
            $changed = false;
            foreach ($items as &$it) {
                if ((int)($it['readAt'] ?? 0) === 0 && ($action === 'read-all' || ($it['id'] ?? '') === $id)) { $it['readAt'] = $now; $changed = true; }
            }
            unset($it);
            return $changed ? $items : null;
        });
    } elseif ($action === 'delete') {
        $items = labelInboxMutate($uid, function (array $items) use ($id) {
            $next = array_values(array_filter($items, fn($it) => ($it['id'] ?? '') !== $id));
            return count($next) === count($items) ? null : $next;
        });
    } else {
        lbxJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
    }
    $view = array_map('labelInboxView', $items);
    lbxJson(['ok' => true, 'items' => $view, 'unread' => count(array_filter($view, fn($v) => !$v['read']))]);
} catch (RuntimeException $e) {
    error_log('[label-inbox] ' . $e->getMessage());
    lbxJson(['ok' => false, 'error' => 'El buzón no está disponible ahora. Intenta de nuevo.'], 503);
}
