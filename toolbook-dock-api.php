<?php
declare(strict_types=1);
/**
 * /api/toolbook — la tooldock de la Toolbook (toolbook-dock-lib.php, docs/TOOLDOCK.md). router.php ya exige una sesión activa de la
 * plataforma (gratis o Premium+; sin pausa de horas pico: guardar la dock no es usar una herramienta).
 *   GET  /api/toolbook                → {items, v, limits, langs}
 *   POST /api/toolbook {action, ...}  → add-repo {url} · refresh {id} · add-code {title, lang, code} · update-code {id, ...} · remove {id} · order {ids}
 *   GET  /api/toolbook/avatar?id=N    → la foto del dueño de un repositorio de tu dock
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/toolbook-dock-lib.php';

$path = (string)parse_url((string)($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
$owner = pjOwner();

try {
    if ($path === '/api/toolbook/avatar') {
        if ($method !== 'GET') hcsJson(['ok' => false, 'error' => 'Método no permitido'], 405);
        $rate = securityRateAllowSliding('toolbook_avatar', 240, 60);
        if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas consultas.'], 429);
        $id = (string)($_GET['id'] ?? '');
        $img = ctype_digit($id) && strlen($id) <= 12 ? tbdAvatar($owner, (int)$id) : null;
        if ($img === null) { http_response_code(404); header('Cache-Control: no-store'); exit; }
        header('Content-Type: ' . $img[1]);
        header('X-Content-Type-Options: nosniff');
        header('Content-Security-Policy: default-src \'none\'; sandbox');
        header('Cache-Control: private, max-age=86400');
        header('Content-Length: ' . strlen($img[0]));
        echo $img[0];
        exit;
    }
    if ($path !== '/api/toolbook') hcsJson(['ok' => false, 'error' => 'No encontrado'], 404);
    if ($method === 'GET') {
        $rate = securityRateAllowSliding('toolbook_read', 60, 60);
        if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas consultas. Espera un minuto.'], 429);
        hcsJson(['ok' => true] + tbdPublic(tbdRead($owner)));
    }
    if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Método no permitido'], 405);
    $raw = file_get_contents('php://input', false, null, 0, TBD_CODE_BYTES * 2 + 4096);
    $in = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($in)) hcsJson(['ok' => false, 'error' => 'Solicitud no válida.'], 400);
    // agregar o refrescar un repositorio consulta a GitHub: con su propio límite, más bajo
    $github = in_array($in['action'] ?? '', ['add-repo', 'refresh'], true);
    $rate = securityRateAllowSliding($github ? 'toolbook_github_' . substr(hash('sha256', $owner), 0, 16) : 'toolbook_write', $github ? 30 : 120, $github ? 600 : 60);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'code' => 'rate', 'error' => $github ? 'Agregaste muchos repositorios seguidos. Espera unos minutos.' : 'Demasiados cambios seguidos. Espera un minuto.'], 429);
    $result = tbdAction($owner, $in);
    hcsJson(['ok' => true] + $result + tbdPublic(tbdRead($owner)));
} catch (TbdError $e) {
    hcsJson(['ok' => false, 'code' => $e->codeName, 'error' => $e->getMessage()] + ($e->codeName === 'stale' ? tbdPublic(tbdRead($owner)) : []), $e->status);
} catch (RuntimeException $e) {
    error_log('[toolbook] ' . $e->getMessage());
    hcsJson(['ok' => false, 'error' => 'Tu tooldock no está disponible ahora. Intenta de nuevo.'], 503);
}
