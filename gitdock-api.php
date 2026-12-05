<?php
declare(strict_types=1);
/**
 * GitDock (gitdock-lib.php, docs/GITDOCK.md).
 *
 * 1) Protocolo de gitdock, con token Bearer (o X-API-Key) y sin cookies — gitdockProtocolServe():
 *      GET    /gitdock/api/health
 *      GET    /gitdock/api/resources[?category=&language=&source_repo=&mode=&as_of=]   (con mode: solo lo que admite la compuerta)
 *      POST   /gitdock/api/resources                 (409 si ya existe)
 *      GET    /gitdock/api/resources/{id}
 *      PUT    /gitdock/api/resources/{id}            (crea o reemplaza)
 *      DELETE /gitdock/api/resources/{id}
 *      GET    /gitdock/api/sync/changes?since=RFC3339
 *      GET    /gitdock/api/events?after=N            (lo usa el relevo WSS; /gitdock/api/ws lo atiende ai-relay)
 *      GET    /gitdock/api/search?q=&category=&language=&source_repo=&mode=   (BM25 con facetas)
 *      GET    /gitdock/api/stats
 *      GET    /gitdock/api/skills · /gitdock/api/skills/{id}/export        (mercury-agent-skills/v1, SKILL.md)
 *      GET    /gitdock/api/agent/context?q=&max_tokens=&mode=&as_of=      (contexto para agentes con tope de tokens)
 *      GET    /gitdock/api/audit                     (actividad de la bóveda)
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
        $via = 'gitdock:' . substr($token, 0, 9);
        $q = fn(string $k) => is_string($_GET[$k] ?? null) ? trim((string)$_GET[$k]) : '';
        $filters = ['category' => $q('category'), 'language' => $q('language'), 'source_repo' => $q('source_repo') !== '' ? $q('source_repo') : $q('repo')];

        $body = static function (): array {
            $raw = file_get_contents('php://input', false, null, 0, GD_MAX_BODY * 2 + 8192);
            if (!is_string($raw) || strlen($raw) > GD_MAX_BODY * 2 + 8191) throw new GdError('too_large', 'Request body too large.', 413);
            $in = json_decode($raw, true);
            if (!is_array($in)) throw new GdError('validation_error', 'Body must be a JSON object.', 422);
            return $in;
        };
        if ($route === '/api/resources') {
            if ($method === 'GET') {
                $res = gdRecall(gdVault($owner)['resources'], $filters, $q('mode'), gdAsOf($q('as_of')));
                gdSend(['items' => $res['items'], 'total' => $res['total'], 'mode' => $res['mode'], 'as_of' => $res['as_of'], 'rejected' => count($res['rejected'])]);
            }
            if ($method === 'POST') gdSend(gdUpsert($owner, gdPayload($body()), true, $via), 201);
            gdSend(['error' => 'method_not_allowed', 'message' => 'Method not allowed'], 405);
        }
        if (preg_match('~^/api/resources/([^/]+)$~D', $route, $m) === 1) {
            $id = rawurldecode($m[1]);
            if ($method === 'GET') {
                $res = gdResource(gdVault($owner), $id, gdMode($q('mode')), gdAsOf($q('as_of')));
                if ($res === null) gdSend(['error' => 'not_found', 'message' => 'Resource not found'], 404);
                gdSend($res);
            }
            if ($method === 'PUT') {
                if (preg_match(GD_SLUG, $id) !== 1) gdSend(['error' => 'invalid_id', 'message' => 'Invalid slug'], 400);
                gdSend(gdUpsert($owner, gdPayload($body() + ['id' => $id], $id), false, $via));
            }
            if ($method === 'DELETE') gdSend(gdDelete($owner, $id, $via));
            gdSend(['error' => 'method_not_allowed', 'message' => 'Method not allowed'], 405);
        }
        if ($route === '/api/sync/changes' && $method === 'GET') {
            gdSend(gdChanges(gdVault($owner), is_string($_GET['since'] ?? null) ? trim((string)$_GET['since']) : ''));
        }
        if ($route === '/api/events' && $method === 'GET') {
            $after = is_string($_GET['after'] ?? null) && ctype_digit((string)$_GET['after']) ? (int)$_GET['after'] : 0;
            gdSend(gdEventsAfter(gdVault($owner), $after) + ['server_time' => gdNow()]);
        }
        if ($method === 'GET') {
            $res = gdVault($owner)['resources'];
            $modeOrNull = $q('mode') === '' ? null : gdMode($q('mode'));
            if ($route === '/api/search') gdSend(gdSearch($res, $q('q'), $filters, $modeOrNull, gdAsOf($q('as_of'))));
            if ($route === '/api/stats') gdSend(gdStats($res));
            if ($route === '/api/skills') gdSend(gdSkills($res));
            if (preg_match('~^/api/skills/([^/]+)/export$~D', $route, $m) === 1) gdSend(gdSkillExport($res, rawurldecode($m[1])));
            if ($route === '/api/agent/context') {
                $max = ctype_digit($q('max_tokens')) ? (int)$q('max_tokens') : 2000;
                gdSend(gdContext($res, $q('q'), gdMode($q('mode')), $max, gdAsOf($q('as_of'))));
            }
            if ($route === '/api/audit') gdSend(['entries' => array_reverse(gdVault($owner)['audit'])]);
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
        $resources = array_map(fn($r) => gdSummary($r), gdSorted($v['resources'], true));
        $tokens = array_map(fn($t) => ['id' => $t['id'], 'label' => $t['label'], 'prefix' => $t['prefix'], 'created' => $t['created'], 'lastUsed' => $t['lastUsed']], $v['tokens']);
        return ['url' => 'https://' . $host . '/gitdock', 'tokens' => $tokens, 'resources' => $resources, 'last_event_id' => gdLastEventId($v),
            'stats' => gdStats($v['resources']), 'owner_tag' => substr(hash('sha256', 'gitdock-outbox|' . $owner), 0, 16), 'limits' => ['resources' => GD_MAX_RESOURCES, 'bytes' => GD_MAX_BODY, 'tokens' => GD_MAX_TOKENS]];
    };
    try {
        $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
        if ($method === 'GET') {
            $rate = securityRateAllowSliding('gitdock_account_read', 90, 60);
            if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas consultas. Espera un minuto.'], 429);
            hcsJson(['ok' => true] + $view());
        }
        if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Método no permitido'], 405);
        $raw = file_get_contents('php://input', false, null, 0, GD_MAX_BODY * 2 + 8192);
        $in = is_string($raw) ? json_decode($raw, true) : null;
        if (!is_array($in)) hcsJson(['ok' => false, 'error' => 'Solicitud no válida.'], 400);
        $action = (string)($in['action'] ?? '');
        $str = fn(string $k) => is_string($in[$k] ?? null) ? trim($in[$k]) : '';
        $filters = is_array($in['filters'] ?? null) ? array_map(fn($x) => is_string($x) ? $x : '', $in['filters']) : [];
        // consultas (no cambian nada): bóveda con compuertas, un recurso, búsqueda BM25, skills, contexto, actividad
        if (in_array($action, ['get', 'recall', 'search', 'skills', 'export-skill', 'context', 'audit'], true)) {
            $rate = securityRateAllowSliding('gitdock_account_read', 120, 60);
            if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas consultas. Espera un minuto.'], 429);
            $v = gdVault($owner);
            $asOf = gdAsOf($str('as_of'));
            if ($action === 'get') {
                $res = gdResource($v, $str('id'), gdMode($str('mode')), $asOf);
                if ($res === null) throw new GdError('not_found', 'Ese recurso ya no está en tu bóveda de GitDock.', 404);
                hcsJson(['ok' => true, 'resource' => $res]);
            }
            if ($action === 'recall') hcsJson(['ok' => true, 'recall' => gdRecall($v['resources'], $filters, $str('mode'), $asOf)]);
            if ($action === 'search') hcsJson(['ok' => true, 'search' => gdSearch($v['resources'], mb_substr($str('q'), 0, 300), $filters, $str('mode') === '' ? null : gdMode($str('mode')), $asOf)]);
            if ($action === 'skills') hcsJson(['ok' => true, 'skills' => gdSkills($v['resources'])]);
            if ($action === 'export-skill') hcsJson(['ok' => true] + gdSkillExport($v['resources'], $str('id')));
            if ($action === 'context') {
                $max = is_int($in['max_tokens'] ?? null) ? $in['max_tokens'] : 2000;
                hcsJson(['ok' => true, 'context' => gdContext($v['resources'], mb_substr($str('q'), 0, 300), gdMode($str('mode')), $max, $asOf)]);
            }
            hcsJson(['ok' => true, 'audit' => array_reverse($v['audit'])]);
        }
        $rate = securityRateAllowSliding('gitdock_account_write', 60, 60);
        if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados cambios seguidos. Espera un minuto.'], 429);
        $extra = [];
        if ($action === 'save') {
            // crear o editar con todos los campos de gitdock; «base_sha256» evita pisar un cambio hecho mientras tanto
            $r = is_array($in['resource'] ?? null) ? $in['resource'] : [];
            $p = gdPayload($r);
            $base = $str('base_sha256');
            $extra = ['saved' => gdUpsert($owner, $p, !empty($in['create']), 'web', $base !== '' ? $base : null)];
        } elseif ($action === 'import-seed') {
            // la biblioteca inicial de gitdock (sus resources/): solo lo que todavía no tienes, nada se reemplaza
            $seed = json_decode((string)@file_get_contents(__DIR__ . '/gitdock-seed.json'), true);
            $have = gdVault($owner)['resources'];
            $added = [];
            foreach (is_array($seed['resources'] ?? null) ? $seed['resources'] : [] as $r) {
                if (!is_array($r) || isset($have[$r['id'] ?? ''])) continue;
                gdUpsert($owner, gdPayload($r), true, 'web:biblioteca-inicial');
                $added[] = $r['id'];
            }
            $extra = ['imported' => $added];
        } elseif ($action === 'create-token') {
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
            $extra = ['pushed' => gdUpsert($owner, $p, false, 'web')];
        } elseif ($action === 'pull') {
            $res = gdResource(gdVault($owner), (string)($in['id'] ?? ''));
            if ($res === null) throw new GdError('not_found', 'Ese recurso ya no está en tu bóveda de GitDock.', 404);
            $extra = ['resource' => ['id' => $res['frontmatter']['id'], 'title' => $res['frontmatter']['title'], 'body' => $res['body'], 'sha256' => $res['frontmatter']['sha256']]];
        } elseif ($action === 'delete') {
            gdDelete($owner, (string)($in['id'] ?? ''), 'web');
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
