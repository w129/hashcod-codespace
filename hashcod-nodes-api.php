<?php
declare(strict_types=1);
/**
 * /api/nodes        — the signed-in account's servers. GET list; POST {action: pair-start | open | rename | pause | resume | settings | delete, id, …}
 * /api/nodes/report — public abuse report (POST {server, reason, details, url?, contact?}) from /denunciar
 * /api/nodes/agent  — the local agent on the user's machine. POST {action: claim, code, name, os, agent, port}
 *                     or (Authorization: Bearer <id>.<secret>) {action: heartbeat, os, agent, uptime}
 * Administrator routes (/api/admin/nodes, /api/admin/node) live in router.php behind adminRequire().
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/hashcod-nodes-lib.php';
if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';   // same-origin checks (report form, account actions)

$path = (string)($_SERVER['HASHCOD_NODES_PATH'] ?? '/api/nodes');
$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$reply = static function (array $out): void { $status = (int)($out['status'] ?? 200); unset($out['status']); hcsJson($out, $status); };

try {
    if ($path === '/api/nodes/report') {
        // Public abuse reports from /denunciar (no session needed; same-origin form, rate limited per IP).
        if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
        securityBootstrap('api');
        if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
        $rate = securityRateAllowSliding('hnodes_report', 5, 3600);
        if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Ya enviaste varias denuncias. Espera un rato antes de enviar otra.'], 429);
        $reply(hnodesReport(hcsBody()));
    }
    if ($path === '/api/nodes/agent') {
        // Machine to machine: no cookies, no browser. Authenticated by the pairing code (claim) or the server token.
        if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
        securityBootstrap('api');
        $body = hcsBody();
        $action = (string)($body['action'] ?? '');
        if ($action === 'claim') {
            $rate = securityRateAllowSliding('hnodes_claim', 30, 600);
            if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera unos minutos.'], 429);
            $reply(hnodesClaim($body));
        }
        $node = hnodesAuth((string)($_SERVER['HTTP_AUTHORIZATION'] ?? ''));
        if (!$node) hcsJson(['ok' => false, 'code' => 'unknown_server', 'error' => 'Este equipo ya no está conectado a ninguna cuenta.'], 401);
        if ($action === 'heartbeat') {
            $rate = securityRateAllowSliding('hnodes_hb_' . $node['id'], 12, 60);
            if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas señales seguidas.'], 429);
            $reply(hnodesHeartbeat($node, $body));
        }
        hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
    }

    // The account's own servers.
    securityBootstrap('api');
    require_once __DIR__ . '/platform-auth-lib.php';
    $session = hashcodAuthSession();
    if ($session === null) hcsJson(['ok' => false, 'code' => 'signin_required', 'error' => 'Inicia sesión con tu cuenta para conectar tus servidores.'], 401);
    $uid = (string)$session['uid'];
    // Pro on this device (paid subscription in the period cookie) or on the account: recorded on the owner's servers so
    // the agents (which have no browser session) get the right plan.
    require_once __DIR__ . '/platform-period-lib.php';
    $sessionPro = platformProActive() ? (int)(platformPeriodData()['proExpiresAt'] ?? 0) : 0;
    $proUntil = hnodesRecordOwnerPro($uid, $sessionPro);
    if ($method === 'GET') {
        $plan = hnodesPlanConfig($proUntil > time());
        hcsJson(['ok' => true, 'servers' => array_map('hnodesView', hnodesForOwner($uid)), 'max' => $plan['servers'], 'plan' => $plan,
            'plans' => ['free' => hnodesPlanConfig(false), 'pro' => hnodesPlanConfig(true)], 'heartbeatSeconds' => HNODES_HEARTBEAT_SECONDS]);
    }
    if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $rate = securityRateAllowSliding('hnodes_owner', 60, 60, $uid);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas acciones seguidas. Espera un momento.'], 429);
    $body = hcsBody();
    $action = (string)($body['action'] ?? '');
    if ($action === 'pair-start') $reply(hnodesPairStart($uid, (string)$session['email'], $proUntil));
    if ($action === 'open') $reply(hnodesOpenLink($uid, (string)($body['id'] ?? '')));
    $reply(hnodesOwnerAction($uid, (string)($body['id'] ?? ''), $action, $body));
} catch (RuntimeException $e) {
    error_log('[hnodes] ' . $e->getMessage());
    hcsJson(['ok' => false, 'error' => 'El registro de servidores no está disponible ahora. Intenta de nuevo.'], 503);
}
