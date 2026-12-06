<?php
declare(strict_types=1);

// Tools sold apart from Hashcod Pro (the checkout's «Se contratan aparte»), assigned to an account by an administrator.
// The assignment lives in the account's Supabase `app_metadata.hashcod_addons` ({key: {until, by, at}}); users cannot write
// app_metadata, so only the service key (admin endpoints) can change it. An account without an assignment never sees the tool:
// the page hides its button and the server refuses its files (accountAddonGuard). HASHCOD_ADDONS_OPEN=1 opens every add-on
// (the desktop edition, which has no administrator, and tests).

require_once __DIR__ . '/platform-auth-lib.php';

/** key => [label, default days of one assignment]. Jupyter MFA and Hashcod Craft are yearly; the PSOT certificate is kept month by month. */
const ACCOUNT_ADDONS = [
    'psot' => ['Certificado PSOT', 30],
    'jupyter' => ['Jupyter MFA', 365],
    'craft' => ['Hashcod Craft', 365],
];
const ACCOUNT_ADDONS_MAX_DAYS = 3650;
const ACCOUNT_ADDONS_CACHE_SECONDS = 60;

function accountAddonsOpen(): bool { return getenv('HASHCOD_ADDONS_OPEN') === '1'; }

/** The active add-ons of a GoTrue user object: {key: until}. Pure. */
function accountAddonsFromUser(array $user, int $now): array {
    $raw = $user['app_metadata']['hashcod_addons'] ?? null;
    $out = [];
    if (!is_array($raw)) return $out;
    foreach (ACCOUNT_ADDONS as $key => $_) {
        $until = is_array($raw[$key] ?? null) ? ($raw[$key]['until'] ?? null) : null;
        if (is_int($until) && $until > $now) $out[$key] = $until;
    }
    return $out;
}

function accountAddonsCacheKey(string $uid): string {
    return 'hashcod_account_addons_v1_' . hash('sha256', $uid . '|' . hashcodAuthConfig()['url']);
}

/** {key: until} of an account; empty when it has none or the account service cannot confirm them (fail closed). */
function accountAddonsLookup(string $uid): array {
    if (hashcodAuthAdminKey() === '') return [];
    $key = accountAddonsCacheKey($uid);
    $known = function_exists('l8CacheGet') ? l8CacheGet($key) : null;
    if (is_array($known) && is_array($known['addons'] ?? null)) return array_filter($known['addons'], fn($until) => is_int($until) && $until > time());
    $r = hashcodAuthAdmin('GET', '/users/' . rawurlencode($uid), null, 3);
    if ($r['status'] !== 200 || !is_array($r['data']) || !is_string($r['data']['id'] ?? null) || !hash_equals($uid, $r['data']['id'])) return [];
    $addons = accountAddonsFromUser($r['data'], time());
    if (function_exists('l8CacheSet')) l8CacheSet($key, ['addons' => $addons], ACCOUNT_ADDONS_CACHE_SECONDS);
    return $addons;
}

/** Keys of the add-ons the signed-in visitor has, in ACCOUNT_ADDONS order. */
function accountAddonsActive(): array {
    if (accountAddonsOpen()) return array_keys(ACCOUNT_ADDONS);
    $session = hashcodAuthSession();
    if ($session === null || ($session['guestUntil'] ?? 0) > 0) return [];   // an invited guest never borrows the owner's paid tools
    require_once __DIR__ . '/platform-period-lib.php';
    return accountAddonsWithPro(array_keys(accountAddonsLookup((string)$session['uid'])), platformProActive());
}

/**
 * Hashcod Craft comes with Hashcod Pro (owner decision, 2026-12-02): a paid Pro account has it without an assignment; other accounts
 * still need one. The free month and invited guests do not open it. Jupyter MFA is open to every account (owner decision, 2026-12-02)
 * and billed by RaaS per access window (raasChargeEntry), so it needs no assignment. Pure: keeps ACCOUNT_ADDONS order.
 */
function accountAddonsWithPro(array $assigned, bool $pro): array {
    $assigned[] = 'jupyter';
    if ($pro) $assigned[] = 'craft';
    return array_values(array_filter(array_keys(ACCOUNT_ADDONS), fn($key) => in_array($key, $assigned, true)));
}

function accountAddonActive(string $key): bool { return in_array($key, accountAddonsActive(), true); }

/** Ends the request with 403 when the visitor has not been assigned this add-on. */
function accountAddonGuard(string $key): void {
    if (accountAddonActive($key)) return;
    http_response_code(403);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(['ok' => false, 'code' => 'addon_required', 'addon' => $key,
        'error' => ACCOUNT_ADDONS[$key][0] . ' se contrata aparte y aún no está asignado a tu cuenta. Pídelo al asesor por WhatsApp.'], JSON_UNESCAPED_UNICODE);
    exit;
}
