<?php
declare(strict_types=1);

// Administrator: assign or revoke Hashcod Pro on existing accounts. Every change is audited (admin hashed, account id, masked e-mail).

require_once __DIR__ . '/admin-accounts-lib.php';
require_once __DIR__ . '/account-pro-lib.php';

/** Writes `hashcod_pro` (or removes it) keeping the rest of app_metadata. */
function adminProWrite(array $user, ?array $pro): bool {
    $meta = is_array($user['app_metadata'] ?? null) ? $user['app_metadata'] : [];
    if ($pro === null) unset($meta['hashcod_pro']); else $meta['hashcod_pro'] = $pro;
    $r = hashcodAuthAdmin('PUT', '/users/' . rawurlencode((string)$user['id']), ['app_metadata' => $meta], 8);
    if ($r['status'] < 200 || $r['status'] >= 300) return false;
    if (function_exists('l8CacheSet')) l8CacheSet(accountProCacheKey((string)$user['id']), ['until' => $pro['until'] ?? 0], 1);
    return true;
}

function adminProGrant(string $id, string $email, $plan, $days): array {
    $span = accountProDays($plan, $days);
    if ($span === null) return ['ok' => false, 'status' => 400, 'error' => 'Plan no válido.'];
    $loaded = adminAccountsLoad($id, $email);
    if ($loaded['user'] === null) return ['ok' => false, 'status' => $loaded['status'], 'error' => $loaded['error']];
    $now = time();
    $current = accountProFromUser($loaded['user'], $now);
    $until = max($now, $current['until'] ?? 0) + $span * 86400;   // renewing before it ends adds to the time left
    $record = ['until' => $until, 'plan' => is_string($plan) ? $plan : 'custom', 'by' => substr(hash('sha256', 'admin-audit|' . adminClientIp($_SERVER)), 0, 16), 'at' => $now];
    if (!adminProWrite($loaded['user'], $record)) return ['ok' => false, 'status' => 502, 'error' => 'Supabase no guardó el plan. Inténtalo de nuevo.'];
    adminAccountsAudit('pro-grant:' . $record['plan'] . ':' . $span . 'd', $id, (string)$loaded['user']['email']);
    return ['ok' => true, 'status' => 200, 'pro' => ['until' => $until, 'plan' => $record['plan']]];
}

function adminProRevoke(string $id, string $email): array {
    $loaded = adminAccountsLoad($id, $email);
    if ($loaded['user'] === null) return ['ok' => false, 'status' => $loaded['status'], 'error' => $loaded['error']];
    if (!isset($loaded['user']['app_metadata']['hashcod_pro'])) return ['ok' => true, 'status' => 200];
    if (!adminProWrite($loaded['user'], null)) return ['ok' => false, 'status' => 502, 'error' => 'Supabase no quitó el plan. Inténtalo de nuevo.'];
    adminAccountsAudit('pro-revoke', $id, (string)$loaded['user']['email']);
    return ['ok' => true, 'status' => 200];
}
