<?php
declare(strict_types=1);
require_once __DIR__ . '/mldsa-access.php';

// Version of the Use and Privacy Policy shown at /privacy. Bump it to require a fresh acceptance.
// 2026.12.03-1: Políticas de uso (Privacidad, RaaS con deuda/descargas/bloqueo/retención, Conservación, Cookies), platform-policies.php.
require_once __DIR__ . '/platform-policies.php';
const POLICY_CONSENT_VERSION = HASHCOD_POLICIES_VERSION;
const POLICY_CONSENT_COOKIE = 'hashcod_policy_consent_v1';
// Browsers cap cookie lifetime at 400 days; the durable proof is the append-only server record.
const POLICY_CONSENT_TTL = 34560000;

function policyConsentData(): ?array {
    $raw = (string)($_COOKIE[POLICY_CONSENT_COOKIE] ?? '');
    if ($raw === '') return null;
    $data = mldsaOpen($raw);
    if (!is_array($data) || ($data['kind'] ?? '') !== 'policy-consent-v1'
        || !hash_equals(mldsaHost(), (string)($data['host'] ?? ''))
        || ($data['version'] ?? '') !== POLICY_CONSENT_VERSION
        || !is_string($data['receipt'] ?? null) || !preg_match('/^[a-f0-9-]{36}$/D', $data['receipt'])
        || !is_int($data['acceptedAt'] ?? null)) return null;
    return $data;
}

function policyConsentValid(): bool {
    return policyConsentData() !== null;
}

function policyConsentGuard(): void {
    if (policyConsentValid()) return;
    http_response_code(403);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(['ok' => false, 'code' => 'policy_consent_required', 'error' => 'Acepta las Políticas de uso y privacidad para continuar.'], JSON_UNESCAPED_UNICODE);
    exit;
}

// Salted hash of the client address: evidence of who accepted without storing the address itself.
function policyConsentClientHash(string $ip): string {
    return hash_hmac('sha256', 'policy-consent|' . $ip, mldsaAccessSecret());
}

function policyConsentIssueCookie(array $evidence): void {
    mldsaCookie(POLICY_CONSENT_COOKIE, mldsaSeal([
        'kind' => 'policy-consent-v1',
        'host' => mldsaHost(),
        'version' => POLICY_CONSENT_VERSION,
        'receipt' => $evidence['receipt'],
        'acceptedAt' => $evidence['acceptedAt'],
    ]), time() + POLICY_CONSENT_TTL);
}

/*
 * Acceptance bound to the account. The cookie above only proves it for one browser; a signed-in account also keeps its acceptance in Supabase
 * Auth `app_metadata.hashcod_policy_consent` (writable only with the service key, like the sign-in history): policy version, receipt of the
 * append-only evidence row and the time it was accepted. So the bar does not come back after clearing cookies or on another device of the same
 * account, and it does come back for everyone when POLICY_CONSENT_VERSION changes. Visitors without an account keep the cookie alone.
 */
const POLICY_CONSENT_META_KEY = 'hashcod_policy_consent';

/** The account's acceptance of the current version, or null. */
function policyConsentFromUser(array $user): ?array {
    $r = $user['app_metadata'][POLICY_CONSENT_META_KEY] ?? null;
    if (!is_array($r) || ($r['version'] ?? null) !== POLICY_CONSENT_VERSION
        || !is_string($r['receipt'] ?? null) || !preg_match('/^[a-f0-9-]{36}$/D', $r['receipt'])
        || !is_int($r['acceptedAt'] ?? null)) return null;
    return ['receipt' => $r['receipt'], 'acceptedAt' => $r['acceptedAt']];
}

function policyConsentAccountCacheKey(string $uid): string {
    return 'hashcod_policy_consent_acct_v1_' . hash('sha256', $uid . '|' . POLICY_CONSENT_VERSION);
}

/** Writes the acceptance into the account. Best effort: without the service key or with the service down the cookie still works. */
function policyConsentSaveToAccount(string $uid, array $evidence): bool {
    if (!function_exists('hashcodAuthPatchMeta')) require_once __DIR__ . '/platform-auth-lib.php';
    if (hashcodAuthAdminKey() === '') return false;
    $r = hashcodAuthPatchMeta($uid, [POLICY_CONSENT_META_KEY => [
        'version' => POLICY_CONSENT_VERSION,
        'receipt' => $evidence['receipt'],
        'acceptedAt' => $evidence['acceptedAt'],
        'policySha256' => hashcodPlatformPoliciesSha256(),
    ]]);
    $ok = $r['status'] === 200;
    if ($ok && function_exists('l8CacheSet')) l8CacheSet(policyConsentAccountCacheKey($uid), ['receipt' => $evidence['receipt'], 'acceptedAt' => $evidence['acceptedAt']], 86400);
    return $ok;
}

/** Sets the cookie and makes it visible to the rest of this request. */
function policyConsentAdopt(array $evidence): void {
    $seal = mldsaSeal(['kind' => 'policy-consent-v1', 'host' => mldsaHost(), 'version' => POLICY_CONSENT_VERSION, 'receipt' => $evidence['receipt'], 'acceptedAt' => $evidence['acceptedAt']]);
    mldsaCookie(POLICY_CONSENT_COOKIE, $seal, time() + POLICY_CONSENT_TTL);
    $_COOKIE[POLICY_CONSENT_COOKIE] = $seal;
}

/**
 * Called at sign-in with the GoTrue user object: an account that already accepted gets the cookie on this browser; a browser that accepted
 * before signing in hands its acceptance to the account.
 */
function policyConsentOnLogin(string $uid, array $user): void {
    $fromAccount = policyConsentFromUser($user);
    if ($fromAccount !== null) {
        if (policyConsentData() === null) policyConsentAdopt($fromAccount);
        if (function_exists('l8CacheSet')) l8CacheSet(policyConsentAccountCacheKey($uid), $fromAccount, 86400);
        return;
    }
    $here = policyConsentData();
    if ($here !== null) policyConsentSaveToAccount($uid, ['receipt' => $here['receipt'], 'acceptedAt' => $here['acceptedAt']]);
}

/**
 * For a session that is already open (e.g. signed in before this existed, or on a second device): keeps the browser and the account in step.
 * One GoTrue read per account and policy version, cached; a missing answer never shows the bar to someone who has the cookie.
 */
function policyConsentSyncAccount(): void {
    if (!function_exists('hashcodAuthSession')) require_once __DIR__ . '/platform-auth-lib.php';
    $session = hashcodAuthSession();
    if ($session === null || hashcodAuthAdminKey() === '') return;
    $uid = $session['uid'];
    $key = policyConsentAccountCacheKey($uid);
    $cached = function_exists('l8CacheGet') ? l8CacheGet($key) : null;
    $here = policyConsentData();
    if (is_array($cached) && is_string($cached['receipt'] ?? null)) {   // the account is known to have accepted this version
        if ($here === null && is_int($cached['acceptedAt'] ?? null)) policyConsentAdopt(['receipt' => $cached['receipt'], 'acceptedAt' => $cached['acceptedAt']]);
        return;
    }
    if (is_array($cached) && ($cached['none'] ?? false) === true) return;   // checked a moment ago: not on the account (or the service did not answer)
    $r = hashcodAuthAdmin('GET', '/users/' . rawurlencode($uid), null, 3);
    if ($r['status'] !== 200 || !is_array($r['data'])) { if (function_exists('l8CacheSet')) l8CacheSet($key, ['none' => true], 60); return; }
    $fromAccount = policyConsentFromUser($r['data']);
    if ($fromAccount !== null) {
        if (function_exists('l8CacheSet')) l8CacheSet($key, $fromAccount, 86400);
        if ($here === null) policyConsentAdopt($fromAccount);
        return;
    }
    if ($here !== null && policyConsentSaveToAccount($uid, ['receipt' => $here['receipt'], 'acceptedAt' => $here['acceptedAt']])) return;
    if (function_exists('l8CacheSet')) l8CacheSet($key, ['none' => true], 120);
}
