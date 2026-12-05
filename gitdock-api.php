<?php
declare(strict_types=1);
/**
 * GitDock (gitdock-lib.php, docs/GITDOCK.md).
 *
 * 1) Protocolo de gitdock, con token Bearer (o X-API-Key) y sin cookies — gitdockProtocolServe():
 *      GET    /gitdock/api/health
 *      GET    /gitdock/api/resources[?category=&language=&repo=&mode=]
 *      POST   /gitdock/api/resources                 (409 si ya existe)
 *      GET    /gitdock/api/resources/{id}
 *      PUT    /gitdock/api/resources/{id}            (crea o reemplaza)
 *      DELETE /gitdock/api/resources/{id}
 *      GET    /gitdock/api/sync/changes?since=RFC3339
 *      GET    /gitdock/api/events?after=N            (lo usa el relevo WSS; /gitdock/api/ws lo atiende ai-relay)
 * 2) La ventanita GitDock del MCSI skill-creation, con la sesión de la cuenta — gitdockAccountServe(): GET/POST /api/gitdock.
 */
require_once __DIR__ . '/gitdock-lib.php';

function gdSend(array $payload, int $status = 200): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function gitdockProtocolServe(string $path): never {
    // CORS como el servidor de referencia: cualquier origen, sin cookies (la credencial es el token, nunca una cookie).
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Authorization, Content-Type, X-API-Key');
    header('Access-Control-Max-Age: 600');
    header('Vary: Authorization, X-API-Key');
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if ($method === 'OPTIONS') { http_response_code(204); exit; }
    try {
        require_once __DIR__ . '/security.php';
        $rate = securityRateAllowSliding('gitdock_ip', 300, 60);
        if (empty($rate['allowed'])) gdSend(['error' => 'rate_limited', 'message' => 'Too many requests; wait a minute.'], 429);
        $route = substr($path, strlen('/gitdock'));

        $auth = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? '');
        $token = stripos($auth, 'bearer ') === 0 ? trim(substr($auth, 7)) : trim((string)($_SERVER['HTTP_X_API_KEY'] ?? ''));
        $who = $token !== '' ? gdOwnerForToken($token) : null;
        if ($token !== '' && $who === null) {
            $bad = securityRateAllowSliding('gitdock_badtoken', 30, 600);   // quien prueba tokens se frena pronto
            if (empty($bad['allowed'])) gdSend(['error' => 'rate_limited', 'message' => 'Too many invalid tokens.'], 429);
            gdSend(['detail' => ['error' => 'unauthorized', 'message' => 'Invalid Bearer token']], 401);
        }

        if ($route === '/api/health' && $method === 'GET') {
            gdSend(['status' => 'ok', 'service' => 'hashcod-gitdock-https-platform', 'tls' => true,
                'resource_count' => $who ? count(gdVault($who['owner'])['resources']) : 0, 'ws_clients' => 0, 'server_time' => gdNow()]);
        }
        if ($who === null) gdSend(['detail' => ['error' => 'unauthorized', 'message' => 'Valid Bearer token required']], 401);
        $owner = $who['owner'];
        $perToken = securityRateAllowSliding('gitdock_token', 600, 60, 't' . substr(gdTokenHash($token), 0, 24));
        if (empty($perToken['allowed'])) gdSend(['error' => 'rate_limited', 'message' => 'Too many requests for this token; wait a minute.'], 429);
        gdTouchToken($owner, $who['id']);

        $body = static function (): array {
            $raw = file_get_contents('php://input', false, null, 0, GD_MAX_BODY * 2 + 8192);
            if (!is_string($raw) || strlen($raw) > GD_MAX_BODY * 2 + 8191) throw new GdError('too_large', 'Request body too large.', 413);
            $in = json_decode($raw, true);
            if (!is_array($in)) throw new GdError('validation_error', 'Body must be a JSON object.', 422);
            return $in;
        };
        if ($route === '/api/resources') {
            if ($method === 'GET') {
                $f = fn(string $k) => is_string($_GET[$k] ?? null) ? (string)$_GET[$k] : '';
                $items = [];
                foreach (gdSorted(gdVault($owner)['resources'], true) as $r) {
                    if (($f('category') !== '' && $r['category'] !== $f('category')) || ($f('language') !== '' && $r['language'] !== $f('language'))
                        || ($f('repo') !== '' && $r['source_repo'] !== $f('repo'))) continue;
                    $items[] = gdSummary($r);
                }
                gdSend(['items' => $items, 'total' => count($items), 'mode' => $f('mode') !== '' ? $f('mode') : 'strict']);
            }
            if ($method === 'POST') gdSend(gdUpsert($owner, gdPayload($body()), true), 201);
            gdSend(['error' => 'method_not_allowed', 'message' => 'Method not allowed'], 405);
        }
        if (preg_match('~^/api/resources/([^/]+)$~D', $route, $m) === 1) {
            $id = rawurldecode($m[1]);
            if ($method === 'GET') {
                $res = gdResource(gdVault($owner), $id);
                if ($res === null) gdSend(['error' => 'not_found', 'message' => 'Resource not found'], 404);
                gdSend($res);
            }
            if ($method === 'PUT') {
                if (preg_match(GD_SLUG, $id) !== 1) gdSend(['error' => 'invalid_id', 'message' => 'Invalid slug'], 400);
                gdSend(gdUpsert($owner, gdPayload($body() + ['id' => $id], $id), false));
            }
            if ($method === 'DELETE') gdSend(gdDelete($owner, $id));
            gdSend(['error' => 'method_not_allowed', 'message' => 'Method not allowed'], 405);
        }
        if ($route === '/api/sync/changes' && $method === 'GET') {
            gdSend(gdChanges(gdVault($owner), is_string($_GET['since'] ?? null) ? trim((string)$_GET['since']) : ''));
        }
        if ($route === '/api/events' && $method === 'GET') {
            $after = is_string($_GET['after'] ?? null) && ctype_digit((string)$_GET['after']) ? (int)$_GET['after'] : 0;
            gdSend(gdEventsAfter(gdVault($owner), $after) + ['server_time' => gdNow()]);
        }
        gdSend(['error' => 'not_found', 'message' => 'Endpoint not found'], 404);
    } catch (GdError $e) {
        if ($e->status === 422) gdSend(['detail' => [['type' => 'value_error', 'msg' => $e->getMessage()]]], 422);
        gdSend(['error' => $e->codeName, 'message' => $e->getMessage()], $e->status);
    } catch (Throwable $e) {
        error_log('[gitdock] ' . get_class($e) . ': ' . $e->getMessage());
        gdSend(['error' => 'unavailable', 'message' => 'GitDock storage is unavailable; try again.'], 503);
    }
}

/** La ventanita del MCSI: tokens, recursos de la bóveda, subir y abrir. Solo cuentas con sesión (no visitas). */
function gitdockAccountServe(): never {
    if (!defined('HCS_LIBRARY_ONLY')) define('HCS_LIBRARY_ONLY', true);
    require_once __DIR__ . '/hashcod-shared-cloud.php';
    require_once __DIR__ . '/platform-auth-lib.php';
    if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') hcsJson(['ok' => false, 'error' => 'Petición de otro sitio.'], 403);
    securityBootstrap('api');
    $session = hashcodAuthSession();
    if ($session === null || ($session['guestUntil'] ?? 0) !== 0) hcsJson(['ok' => false, 'code' => 'login', 'error' => 'Inicia sesión en tu cuenta de Hashcod para conectar GitDock.'], 401);
    $owner = 'u:' . strtolower((string)$session['uid']);
    // la dirección que gitdock.exe usa: este mismo sitio (con su puerto si no es el 443)
    $host = strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
    if (preg_match('/^[a-z0-9.-]{1,253}(:\d{1,5})?$/D', $host) !== 1) $host = 'hashcodcodespace.dev';
    $host = (string)preg_replace('/:443$/', '', $host);
    $view = static function () use ($owner, $host): array {
        $v = gdVault($owner);
        $resources = array_map(fn($r) => ['id' => $r['id'], 'title' => $r['title'], 'category' => $r['category'], 'privacy_level' => $r['privacy_level'],
            'updated_at' => $r['updated_at'], 'sha256' => $r['sha256'], 'bytes' => strlen((string)$r['body'])], gdSorted($v['resources'], true));
        $tokens = array_map(fn($t) => ['id' => $t['id'], 'label' => $t['label'], 'prefix' => $t['prefix'], 'created' => $t['created'], 'lastUsed' => $t['lastUsed']], $v['tokens']);
        return ['url' => 'https://' . $host . '/gitdock', 'tokens' => $tokens, 'resources' => $resources, 'last_event_id' => gdLastEventId($v),
            'limits' => ['resources' => GD_MAX_RESOURCES, 'bytes' => GD_MAX_BODY, 'tokens' => GD_MAX_TOKENS]];
    };
    try {
        $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
        if ($method === 'GET') {
            $rate = securityRateAllowSliding('gitdock_account_read', 90, 60);
            if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas consultas. Espera un minuto.'], 429);
            hcsJson(['ok' => true] + $view());
        }
        if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Método no permitido'], 405);
        $rate = securityRateAllowSliding('gitdock_account_write', 60, 60);
        if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados cambios seguidos. Espera un minuto.'], 429);
        $raw = file_get_contents('php://input', false, null, 0, GD_MAX_BODY * 2 + 8192);
        $in = is_string($raw) ? json_decode($raw, true) : null;
        if (!is_array($in)) hcsJson(['ok' => false, 'error' => 'Solicitud no válida.'], 400);
        $action = (string)($in['action'] ?? '');
        $extra = [];
        if ($action === 'create-token') {
            $extra = ['created' => gdCreateToken($owner, is_string($in['label'] ?? null) ? $in['label'] : 'gitdock')];
        } elseif ($action === 'revoke-token') {
            gdRevokeToken($owner, (string)($in['id'] ?? ''));
        } elseif ($action === 'push') {
            // subir el .md abierto: su nombre da el id; el título, el Name de la cabecera o el primer título del documento
            $name = is_string($in['name'] ?? null) ? $in['name'] : '';
            $id = is_string($in['id'] ?? null) && preg_match(GD_SLUG, $in['id']) === 1 ? $in['id'] : gdSlug($name);
            $title = is_string($in['title'] ?? null) && trim($in['title']) !== '' ? $in['title'] : $id;
            $p = gdPayload(['id' => $id, 'title' => $title, 'body' => $in['body'] ?? '', 'category' => $in['category'] ?? 'engineering',
                'language' => 'markdown', 'source_repo' => 'hashcod-mcsi', 'tags' => $in['tags'] ?? [], 'privacy_level' => $in['privacy_level'] ?? 'private'], $id);
            $extra = ['pushed' => gdUpsert($owner, $p, false)];
        } elseif ($action === 'pull') {
            $res = gdResource(gdVault($owner), (string)($in['id'] ?? ''));
            if ($res === null) throw new GdError('not_found', 'Ese recurso ya no está en tu bóveda de GitDock.', 404);
            $extra = ['resource' => ['id' => $res['frontmatter']['id'], 'title' => $res['frontmatter']['title'], 'body' => $res['body'], 'sha256' => $res['frontmatter']['sha256']]];
        } elseif ($action === 'delete') {
            gdDelete($owner, (string)($in['id'] ?? ''));
        } else {
            hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
        }
        hcsJson(['ok' => true] + $extra + $view());
    } catch (GdError $e) {
        hcsJson(['ok' => false, 'code' => $e->codeName, 'error' => $e->getMessage()], $e->status === 422 ? 400 : $e->status);
    } catch (Throwable $e) {
        error_log('[gitdock] ' . get_class($e) . ': ' . $e->getMessage());
        hcsJson(['ok' => false, 'error' => 'GitDock no está disponible ahora. Intenta de nuevo.'], 503);
    }
}
