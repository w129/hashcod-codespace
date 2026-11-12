<?php
declare(strict_types=1);

// Administrator: assign or remove the tools sold apart (PSOT certificate, Jupyter MFA, Hashcod Craft) on existing accounts.
// Every change is audited (admin hashed, account id, masked e-mail), like the Pro grants (admin-pro-lib.php).

require_once __DIR__ . '/admin-accounts-lib.php';
require_once __DIR__ . '/account-addons-lib.php';

/** Days of one assignment: the add-on's default, or a custom count. Null when invalid. Pure. */
function adminAddonDays(string $addon, $days): ?int {
    if (!isset(ACCOUNT_ADDONS[$addon])) return null;
    if ($days === null) return ACCOUNT_ADDONS[$addon][1];
    return is_int($days) && $days >= 1 && $days <= ACCOUNT_ADDONS_MAX_DAYS ? $days : null;
}

/** Writes one add-on record (or removes it) keeping the rest of app_metadata. */
function adminAddonWrite(array $user, string $addon, ?array $record): bool {
    $meta = is_array($user['app_metadata'] ?? null) ? $user['app_metadata'] : [];
    $addons = is_array($meta['hashcod_addons'] ?? null) ? $meta['hashcod_addons'] : [];
    if ($record === null) unset($addons[$addon]); else $addons[$addon] = $record;
    if ($addons === []) unset($meta['hashcod_addons']); else $meta['hashcod_addons'] = $addons;
    $r = hashcodAuthAdmin('PUT', '/users/' . rawurlencode((string)$user['id']), ['app_metadata' => $meta], 8);
    if ($r['status'] < 200 || $r['status'] >= 300) return false;
    if (function_exists('l8CacheSet')) l8CacheSet(accountAddonsCacheKey((string)$user['id']), ['addons' => accountAddonsFromUser(['app_metadata' => $meta], time())], 1);
    return true;
}

function adminAddonGrant(string $id, string $email, $addon, $days): array {
    $addon = is_string($addon) ? $addon : '';
    $span = adminAddonDays($addon, $days);
    if ($span === null) return ['ok' => false, 'status' => 400, 'error' => 'Herramienta o duración no válida.'];
    $loaded = adminAccountsLoad($id, $email);
    if ($loaded['user'] === null) return ['ok' => false, 'status' => $loaded['status'], 'error' => $loaded['error']];
    $now = time();
    $current = accountAddonsFromUser($loaded['user'], $now)[$addon] ?? 0;
    $until = max($now, $current) + $span * 86400;   // renewing before it ends adds to the time left
    $record = ['until' => $until, 'by' => substr(hash('sha256', 'admin-audit|' . adminClientIp($_SERVER)), 0, 16), 'at' => $now];
    if (!adminAddonWrite($loaded['user'], $addon, $record)) return ['ok' => false, 'status' => 502, 'error' => 'Supabase no guardó la asignación. Inténtalo de nuevo.'];
    adminAccountsAudit('addon-grant:' . $addon . ':' . $span . 'd', $id, (string)$loaded['user']['email']);
    return ['ok' => true, 'status' => 200, 'addon' => $addon, 'until' => $until];
}

function adminAddonRevoke(string $id, string $email, $addon): array {
    $addon = is_string($addon) ? $addon : '';
    if (!isset(ACCOUNT_ADDONS[$addon])) return ['ok' => false, 'status' => 400, 'error' => 'Herramienta no válida.'];
    $loaded = adminAccountsLoad($id, $email);
    if ($loaded['user'] === null) return ['ok' => false, 'status' => $loaded['status'], 'error' => $loaded['error']];
    if (!isset($loaded['user']['app_metadata']['hashcod_addons'][$addon])) return ['ok' => true, 'status' => 200, 'addon' => $addon];
    if (!adminAddonWrite($loaded['user'], $addon, null)) return ['ok' => false, 'status' => 502, 'error' => 'Supabase no quitó la asignación. Inténtalo de nuevo.'];
    adminAccountsAudit('addon-revoke:' . $addon, $id, (string)$loaded['user']['email']);
    return ['ok' => true, 'status' => 200, 'addon' => $addon];
}
