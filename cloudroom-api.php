<?php
declare(strict_types=1);
/**
 * /api/cloudroom — the signed-in account's Cloudroom room (cloudroom-lib.php).
 *   GET                       → {connected, url}                      (never the token)
 *   POST {action: connect, url, token}                               checks /v1/health with that token, then stores it encrypted
 *   POST {action: disconnect}
 *   POST {action: capabilities | sessions}
 *   POST {action: start, harness, model?, reasoning?, title?, workspace?, prompt?}   a new agent in the room (shared folder)
 *   POST {action: prompt, session, text} | {action: interrupt, session, target} | {action: close, session}
 *   POST {action: events, session, after}                            up to 256 records after `after`
 * Same origin (X-Requested-With), signed-in account, 120 actions a minute per account.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/cloudroom-lib.php';
if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
try {
    securityBootstrap('api');
    require_once __DIR__ . '/platform-auth-lib.php';
    $session = hashcodAuthSession();
    if ($session === null) hcsJson(['ok' => false, 'code' => 'signin_required', 'error' => 'Inicia sesión con tu cuenta para usar Cloudroom.'], 401);
    $uid = (string)$session['uid'];
    $pdo = constanciaDb();
    if ($method === 'GET') {
        $link = cloudroomLinkGet($pdo, $uid);
        hcsJson(['ok' => true, 'connected' => $link !== null, 'url' => $link['url'] ?? null]);
    }
    if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $rate = securityRateAllowSliding('cloudroom', 120, 60, $uid);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas acciones seguidas. Espera un momento.'], 429);
    $body = hcsBody();
    $action = (string)($body['action'] ?? '');
    $relay = static function (array $r): void {
        $ok = $r['status'] >= 200 && $r['status'] < 300;
        hcsJson($ok ? ['ok' => true, 'status' => $r['status'], 'data' => $r['data']]
            : ['ok' => false, 'status' => $r['status'], 'code' => (string)($r['data']['code'] ?? 'core_error'), 'error' => (string)($r['data']['error'] ?? 'El core de Cloudroom rechazó la petición.')], $ok ? 200 : 502);
    };

    if ($action === 'connect') {
        $check = cloudroomCheckUrl((string)($body['url'] ?? ''));
        if (!is_array($check)) hcsJson(['ok' => false, 'error' => $check], 422);
        $token = trim((string)($body['token'] ?? ''));
        if ($token === '' || strlen($token) > 512 || preg_match('/[\x00-\x20\x7f]/', $token)) hcsJson(['ok' => false, 'error' => 'Pega el token del core (CLOUDROOM_TOKEN).'], 422);
        $health = cloudroomCall(['url' => $check['url'], 'token' => $token], 'GET', '/v1/health');
        if ($health['status'] === 401) hcsJson(['ok' => false, 'error' => 'El core rechazó el token. Copia el valor exacto de CLOUDROOM_TOKEN.'], 422);
        if ($health['status'] < 200 || $health['status'] >= 300) hcsJson(['ok' => false, 'error' => (string)($health['data']['error'] ?? 'No se pudo conectar con el core.')], 502);
        cloudroomLinkSave($pdo, $uid, $check['url'], $token);
        hcsJson(['ok' => true, 'connected' => true, 'url' => $check['url']]);
    }
    if ($action === 'disconnect') { cloudroomLinkDelete($pdo, $uid); hcsJson(['ok' => true, 'connected' => false]); }

    $link = cloudroomLinkGet($pdo, $uid);
    if ($link === null) hcsJson(['ok' => false, 'code' => 'not_connected', 'error' => 'Conecta primero tu core de Cloudroom.'], 409);
    $sessionId = (string)($body['session'] ?? '');
    $needSession = static function () use ($sessionId): void { if (!cloudroomSessionOk($sessionId)) hcsJson(['ok' => false, 'error' => 'Agente no válido.'], 422); };

    if ($action === 'capabilities') $relay(cloudroomCall($link, 'GET', '/v1/capabilities'));
    if ($action === 'sessions') $relay(cloudroomCall($link, 'GET', '/v1/sessions'));
    if ($action === 'start') {
        $harness = (string)($body['harness'] ?? '');
        if (!in_array($harness, CLOUDROOM_HARNESSES, true)) hcsJson(['ok' => false, 'error' => 'Elige un agente de la lista.'], 422);
        $start = ['request_id' => cloudroomRequestId(), 'harness' => $harness, 'workspace_name' => 'hashcod-sala', 'system_prompt' => CLOUDROOM_ROOM_PROMPT];
        foreach (['model' => 200, 'reasoning' => 40] as $k => $max) { $v = trim((string)($body[$k] ?? '')); if ($v !== '') $start[$k] = mb_substr($v, 0, $max); }
        $workspace = trim((string)($body['workspace'] ?? ''));   // join the room: the folder of an agent already in it
        if ($workspace !== '' && strlen($workspace) <= 400 && !preg_match('/[\x00-\x1f]/', $workspace)) $start['workspace'] = $workspace;
        $r = cloudroomCall($link, 'POST', '/v1/sessions', $start);
        if ($r['status'] < 200 || $r['status'] >= 300) $relay($r);
        $id = (string)($r['data']['session_id'] ?? ('cr_' . $start['request_id']));
        $prompt = trim((string)($body['prompt'] ?? ''));
        if ($prompt !== '' && cloudroomSessionOk($id)) cloudroomCall($link, 'POST', '/v1/sessions/' . $id . '/prompts', ['request_id' => cloudroomRequestId(), 'text' => mb_strcut($prompt, 0, 32768)]);
        hcsJson(['ok' => true, 'session' => $id, 'data' => $r['data']]);
    }
    if ($action === 'prompt') {
        $needSession();
        $text = trim((string)($body['text'] ?? ''));
        if ($text === '' || strlen($text) > 32768) hcsJson(['ok' => false, 'error' => 'Escribe un mensaje (hasta 32 KB).'], 422);
        $relay(cloudroomCall($link, 'POST', '/v1/sessions/' . $sessionId . '/prompts', ['request_id' => cloudroomRequestId(), 'text' => $text]));
    }
    if ($action === 'interrupt') {
        $needSession();
        $target = (string)($body['target'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_-]{1,64}$/', $target)) hcsJson(['ok' => false, 'error' => 'No hay ningún turno en curso.'], 422);
        $relay(cloudroomCall($link, 'POST', '/v1/sessions/' . $sessionId . '/interrupt', ['request_id' => cloudroomRequestId(), 'target_request_id' => $target]));
    }
    if ($action === 'close') { $needSession(); $relay(cloudroomCall($link, 'POST', '/v1/sessions/' . $sessionId . '/close', ['request_id' => cloudroomRequestId()])); }
    if ($action === 'events') {
        $needSession();
        $after = max(0, (int)($body['after'] ?? 0));
        $relay(cloudroomCall($link, 'GET', '/v1/sessions/' . $sessionId . '/events?after=' . $after));
    }
    hcsJson(['ok' => false, 'error' => 'Acción desconocida.'], 422);
} catch (Throwable $e) {
    error_log('[cloudroom] ' . $e->getMessage());
    hcsJson(['ok' => false, 'error' => 'No se pudo completar la acción.'], 500);
}
