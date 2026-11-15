<?php
declare(strict_types=1);

// Hashcod Pro granted to an account by an administrator. The grant lives in the account's Supabase `app_metadata.hashcod_pro`
// ({until, plan, by, at}); users cannot write app_metadata, so only the service key (admin endpoints) can change it.

require_once __DIR__ . '/platform-auth-lib.php';

const ACCOUNT_PRO_PLANS = ['monthly' => 30, 'yearly' => 365];
const ACCOUNT_PRO_MAX_DAYS = 3650;
const ACCOUNT_PRO_CACHE_SECONDS = 60;

/** The active grant of a GoTrue user object, or null (absent, malformed or expired). Pure. */
function accountProFromUser(array $user, int $now): ?array {
    $pro = $user['app_metadata']['hashcod_pro'] ?? null;
    if (!is_array($pro) || ($pro['plan'] ?? null) === 'guest' || !is_int($pro['until'] ?? null) || $pro['until'] <= $now) return null;
    return ['until' => $pro['until'], 'plan' => is_string($pro['plan'] ?? null) ? substr($pro['plan'], 0, 16) : 'custom'];
}

/** Days for a plan name or a custom count; null when invalid. */
function accountProDays($plan, $days): ?int {
    if (is_string($plan) && isset(ACCOUNT_PRO_PLANS[$plan])) return ACCOUNT_PRO_PLANS[$plan];
    if ($plan === 'custom' && is_int($days) && $days >= 1 && $days <= ACCOUNT_PRO_MAX_DAYS) return $days;
    return null;
}

function accountProCacheKey(string $uid): string {
    return 'hashcod_account_pro_v1_' . hash('sha256', $uid . '|' . hashcodAuthConfig()['url']);
}

/** Distinguish a confirmed absent grant from a temporary verification failure. */
function accountProLookup(string $uid, bool $fresh = false): array {
    // Admin grants are an optional feature; without an admin credential there is no grant source to query.
    if (hashcodAuthAdminKey() === '') return ['verified' => true, 'until' => null];
    $key = accountProCacheKey($uid);
    $known = !$fresh && function_exists('l8CacheGet') ? l8CacheGet($key) : null;
    if (is_array($known) && is_int($known['until'] ?? null)) return ['verified' => true, 'until' => $known['until'] > time() ? $known['until'] : null];
    $r = hashcodAuthAdmin('GET', '/users/' . rawurlencode($uid), null, 3);
    if ($r['status'] === 404) return ['verified' => true, 'until' => null];
    if ($r['status'] !== 200 || !is_array($r['data']) || !is_string($r['data']['id'] ?? null) || !hash_equals($uid, $r['data']['id'])) return ['verified' => false, 'until' => null];
    $pro = accountProFromUser($r['data'], time());
    if (function_exists('l8CacheSet')) l8CacheSet($key, ['until' => $pro['until'] ?? 0], ACCOUNT_PRO_CACHE_SECONDS);
    return ['verified' => true, 'until' => $pro['until'] ?? null];
}

/** Existing authorization callers still fail closed on unavailable verification. */
function accountProEnds(string $uid): ?int {
    return accountProLookup($uid)['until'];
}
