<?php
declare(strict_types=1);
/**
 * Hashcod accounts on Supabase Auth (GoTrue): e-mail + password and GitHub sign-in.
 *
 * The browser never talks to Supabase: PHP calls GoTrue with the publishable key, and what the browser keeps is one signed, HttpOnly cookie
 * (`hashcod_auth_v1`: user id, e-mail, expiry). With HASHCOD_REQUIRE_LOGIN=1 `platformPeriodActive()` needs that cookie, so every guard that
 * already depends on the platform period (tools, files, editor assets) is closed to anyone without an account. Cloud-only for now: the desktop
 * edition does not set the flag and behaves as before.
 *
 * With a service key (HASHCOD_AUTH_SUPABASE_SERVICE_KEY, used only here, only server side) the account also gets: a recovery signature (ML-DSA-87, unique per
 * account, rotated when used), sessions the platform can revoke, and a free month counted from the account's creation. Without it those three are off and
 * everything else works.
 */
require_once __DIR__ . '/mldsa-access.php';
require_once __DIR__ . '/supabase.php';   // envValue()

const HASHCOD_AUTH_COOKIE = 'hashcod_auth_v1';
const HASHCOD_AUTH_PKCE_COOKIE = 'hashcod_auth_pkce_v1';
const HASHCOD_AUTH_TTL = 7 * 86400;
/** Social providers the platform offers (each must also be switched on in Supabase › Authentication › Providers). */
const HASHCOD_AUTH_PROVIDERS = ['github'];

/**
 * Which Supabase project holds the accounts. Its own variables come first (HASHCOD_AUTH_SUPABASE_URL / HASHCOD_AUTH_SUPABASE_KEY) so accounts can be
 * switched on WITHOUT defining SUPABASE_URL: defining that one also moves the platform's other stores (access keys, editor state, durable objects) to
 * Supabase, which production does not use today. The key is the publishable (anon) key, never the service-role key: GoTrue needs nothing more.
 */
function hashcodAuthConfig(): array {
    if (!function_exists('secretGet')) require_once __DIR__ . '/secrets.php';
    $get = static fn(string $name): string => trim((string)secretGet($name, envValue($name)));
    $url = rtrim($get('HASHCOD_AUTH_SUPABASE_URL') ?: $get('SUPABASE_URL'), '/');
    $key = $get('HASHCOD_AUTH_SUPABASE_KEY') ?: ($get('SUPABASE_PUBLISHABLE_KEY') ?: $get('SUPABASE_ANON_KEY'));
    return ['url' => $url, 'key' => $key];
}

/** The flag alone decides: if it is on and Supabase is not reachable, entry stays closed (fail closed) and the UI says the account service is down. */
function hashcodAuthRequired(): bool {
    return in_array(strtolower(trim((string)envValue('HASHCOD_REQUIRE_LOGIN', ''))), ['1', 'true', 'yes', 'on'], true);
}

function hashcodAuthSession(): ?array {
    $raw = (string)($_COOKIE[HASHCOD_AUTH_COOKIE] ?? '');
    if ($raw === '') return null;
    $d = mldsaOpen($raw);
    if (!is_array($d) || ($d['kind'] ?? '') !== 'auth-v1' || !hash_equals((string)($d['host'] ?? ''), mldsaHost())) return null;
    if (!is_int($d['exp'] ?? null) || $d['exp'] <= time()) return null;
    if (!is_string($d['uid'] ?? null) || preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $d['uid']) !== 1) return null;
    $rental = hashcodAuthRentalFromArray($d['rental'] ?? null);
    $session = ['uid' => $d['uid'], 'email' => is_string($d['email'] ?? null) ? $d['email'] : '', 'exp' => $d['exp'],
        'ca' => is_int($d['ca'] ?? null) ? $d['ca'] : 0, 'ep' => is_int($d['ep'] ?? null) ? $d['ep'] : 0, 'guestUntil' => is_int($d['guestUntil'] ?? null) ? $d['guestUntil'] : 0,
        'rental' => $rental];
    if ($session['guestUntil'] > 0 && ($session['guestUntil'] <= time() || $session['exp'] > $session['guestUntil'])) return null;
    return hashcodAuthStillValid($session) ? $session : null;
}

/** True when no account is needed, or the visitor has one. */
function hashcodAuthOk(): bool {
    return !hashcodAuthRequired() || hashcodAuthSession() !== null;
}

/** Validates an hourly rental metadata record (5h, 15h, 24h) from trusted server state or sealed session cookie. */
function hashcodAuthRentalFromArray($raw): ?array {
    if (!is_array($raw)) return null;
    $plan = $raw['plan'] ?? null;
    $hours = $raw['hours'] ?? null;
    $startedAt = $raw['startedAt'] ?? null;
    $expiresAt = $raw['expiresAt'] ?? null;
    if (!is_string($plan) || !in_array($plan, ['5h', '15h', '24h'], true)) return null;
    if (!is_int($hours) || $hours <= 0 || !is_int($startedAt) || !is_int($expiresAt) || $expiresAt <= $startedAt) return null;
    return ['plan' => $plan, 'hours' => $hours, 'startedAt' => $startedAt, 'expiresAt' => $expiresAt];
}

/** Trusted admin metadata for hourly rental plans (5h, 15h, 24h). */
function hashcodAuthRental(array $user): ?array {
    return hashcodAuthRentalFromArray($user['app_metadata']['hashcod_rental'] ?? null);
}

/** Returns the active hourly rental plan for the session (or null for RaaS, free, guest, or expired hourly plans). */
function hashcodAuthRentalActive(?array $session = null): ?array {
    $session ??= hashcodAuthSession();
    if ($session === null) return null;
    $rental = hashcodAuthRentalFromArray($session['rental'] ?? null);
    // Pre-deploy sessions may not carry `rental` in the cookie yet: check local account record or GoTrue once per 60 s.
    if ($rental === null && is_string($session['uid'] ?? null) && $session['uid'] !== '') {
        $cacheKey = 'hashcod_auth_rental_v1_' . hash('sha256', $session['uid']);
        $cached = function_exists('l8CacheGet') ? l8CacheGet($cacheKey) : null;
        if (is_array($cached) && array_key_exists('rental', $cached)) {
            $rental = hashcodAuthRentalFromArray($cached['rental']);
        } else {
            if (is_file(__DIR__ . '/pq-accounts-lib.php')) {
                require_once __DIR__ . '/pq-accounts-lib.php';
                $dni = pqAccountsNormalizeDni($session['email'] ?? null);
                if ($dni !== null) {
                    $acc = pqAccountsReadJson(pqAccountsAccountPath($dni));
                    if (is_array($acc) && hash_equals((string)($acc['uid'] ?? ''), $session['uid'])) {
                        $rental = hashcodAuthRentalFromArray($acc['rental'] ?? null);
                    }
                }
            }
            if ($rental === null && hashcodAuthAdminKey() !== '') {
                $r = hashcodAuthAdmin('GET', '/users/' . rawurlencode($session['uid']), null, 3);
                if ($r['status'] === 200 && is_array($r['data'])) {
                    $rental = hashcodAuthRental($r['data']);
                }
            }
            if (function_exists('l8CacheSet')) l8CacheSet($cacheKey, ['rental' => $rental], 60);
        }
    }
    if ($rental === null || $rental['expiresAt'] <= time()) return null;
    return $rental;
}

/** Trusted admin metadata; the original 72-hour window is never extended by a login. */
function hashcodAuthGuestUntil(array $user): int {
    $guest = $user['app_metadata']['hashcod_guest'] ?? null;
    if (!is_array($guest) || !is_int($guest['issuedAt'] ?? null) || !is_int($guest['until'] ?? null)
        || $guest['until'] !== $guest['issuedAt'] + 3 * 86400) return 0;
    return $guest['until'];
}

/** What a session remembers about the account: its creation date starts the free month and its `hashcod_epoch` lets a recovery end older sessions. */
function hashcodAuthFields(array $user): array {
    $created = is_string($user['created_at'] ?? null) ? strtotime($user['created_at']) : false;
    $epoch = $user['app_metadata']['hashcod_epoch'] ?? 0;
    return ['ca' => isset($user['app_metadata']['hashcod_guest']) ? 0 : ($created !== false ? (int)$created : 0), 'ep' => is_int($epoch) ? $epoch : 0, 'guestUntil' => hashcodAuthGuestUntil($user), 'rental' => hashcodAuthRental($user)];
}

function hashcodAuthStartRaw(string $uid, string $email, int $ca, int $ep, int $guestUntil = 0, ?array $rental = null): void {
    $exp = $guestUntil > 0 ? min(time() + HASHCOD_AUTH_TTL, $guestUntil) : time() + HASHCOD_AUTH_TTL;
    $payload = ['kind' => 'auth-v1', 'host' => mldsaHost(), 'uid' => $uid, 'email' => $email, 'exp' => $exp, 'ca' => $ca, 'ep' => $ep, 'guestUntil' => $guestUntil];
    $cleanRental = hashcodAuthRentalFromArray($rental);
    if ($cleanRental !== null) $payload['rental'] = $cleanRental;
    mldsaCookie(HASHCOD_AUTH_COOKIE, mldsaSeal($payload), $exp);
    // The account was just checked by the login itself: record the "yes" for this session.
    if (function_exists('l8CacheSet') && hashcodAuthAdminKey() !== '') l8CacheSet(hashcodAuthLiveKey($uid, $ep), ['ok' => true], hashcodAuthRevalidateSeconds());
}

/** $user is the GoTrue user object. */
function hashcodAuthStart(string $uid, string $email, array $user = []): void {
    $f = hashcodAuthFields($user);
    hashcodAuthStartRaw($uid, $email, $f['ca'], $f['ep'], $f['guestUntil'], $f['rental']);
    // The policy acceptance belongs to the account: carry it to this browser, or hand this browser's acceptance to the account
    // (policy-consent-lib.php, loaded by the sign-in endpoints; page loads also sync through policyConsentSyncAccount).
    if (function_exists('policyConsentOnLogin')) policyConsentOnLogin($uid, $user);
}

/**
 * Sign-in history for the administrator's Sesiones view. The account keeps a counter and its last 30 sign-ins (time + method) in `app_metadata`
 * (writable only with the service key), so it needs no extra table and survives redeploys. Best effort: a slow or failing service never blocks a sign-in.
 * Counting starts when this was deployed; Supabase only remembers the very last sign-in of older accounts.
 */
const HASHCOD_LOGIN_HISTORY_MAX = 30;

function hashcodAuthRecordLogin(string $uid, string $method): void {
    if (hashcodAuthAdminKey() === '' || !in_array($method, ['e', 'g'], true)) return;
    $cur = hashcodAuthAdmin('GET', '/users/' . rawurlencode($uid), null, 3);
    if ($cur['status'] !== 200 || !is_array($cur['data'])) return;
    $meta = is_array($cur['data']['app_metadata'] ?? null) ? $cur['data']['app_metadata'] : [];
    $old = is_array($meta['hashcod_logins'] ?? null) ? $meta['hashcod_logins'] : [];
    $times = is_array($old['t'] ?? null) ? array_values(array_filter($old['t'], fn($e) => is_array($e) && is_int($e[0] ?? null) && in_array($e[1] ?? null, ['e', 'g'], true))) : [];
    $times[] = [time(), $method];
    $meta['hashcod_logins'] = ['n' => (is_int($old['n'] ?? null) ? $old['n'] : 0) + 1, 't' => array_slice($times, -HASHCOD_LOGIN_HISTORY_MAX)];
    hashcodAuthAdmin('PUT', '/users/' . rawurlencode($uid), ['app_metadata' => $meta], 3);
}

/** A password account (not a GitHub-only one) that has no recovery signature yet. */
function hashcodAuthNeedsRecovery(array $user): bool {
    if (isset($user['app_metadata']['hashcod_guest'])) return false;
    // An xu.dni account has no password to recover: its GoTrue e-mail is the synthetic one the server itself assigned through the admin API
    // (pq-accounts-lib.php), which nobody can sign up with. Without this its session was closed at the first revalidation.
    if (is_string($user['email'] ?? null) && str_ends_with(strtolower($user['email']), '@accounts.hashcod.internal')) return false;
    $providers = is_array($user['app_metadata']['providers'] ?? null) ? $user['app_metadata']['providers'] : [];
    return in_array('email', $providers, true) && !isset($user['app_metadata']['hashcod_recovery']);
}

function hashcodAuthEnd(): void {
    mldsaCookie(HASHCOD_AUTH_COOKIE, '', time() - 3600);
}

function hashcodAuthEmail($value): ?string {
    if (!is_string($value)) return null;
    $v = strtolower(trim($value));
    return strlen($v) <= 254 && filter_var($v, FILTER_VALIDATE_EMAIL) !== false ? $v : null;
}

/** 8 to 72 bytes (GoTrue hashes with bcrypt, which ignores anything past 72). */
function hashcodAuthPasswordOk($value): bool {
    return is_string($value) && strlen($value) >= 8 && strlen($value) <= 72;
}

function hashcodAuthB64u(string $raw): string {
    return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
}

function hashcodAuthPkce(): array {
    $verifier = hashcodAuthB64u(random_bytes(48));
    return ['verifier' => $verifier, 'challenge' => hashcodAuthB64u(hash('sha256', $verifier, true))];
}

/** The URL Supabase sends the user back to after GitHub; it must be listed under Authentication › URL Configuration. */
function hashcodAuthCallbackUrl(): string {
    $host = mldsaHost();
    if (preg_match('/^[a-z0-9.-]+(:[0-9]{1,5})?$/D', $host) !== 1) $host = 'localhost';
    return mldsaScheme() . '://' . $host . '/api/platform-auth?action=callback';
}

function hashcodAuthOAuthUrl(string $provider, string $challenge): ?string {
    $cfg = hashcodAuthConfig();
    if ($cfg['url'] === '' || !in_array($provider, HASHCOD_AUTH_PROVIDERS, true)) return null;
    return $cfg['url'] . '/auth/v1/authorize?' . http_build_query([
        'provider' => $provider, 'redirect_to' => hashcodAuthCallbackUrl(), 'code_challenge' => $challenge, 'code_challenge_method' => 's256',
    ], '', '&', PHP_QUERY_RFC3986);
}

/** One GoTrue call. Returns ['status' => int (0 = unreachable), 'data' => array|null]; raw upstream text never leaves this function. */
function hashcodAuthRequest(string $method, string $path, ?array $body = null, int $timeout = 8): array {
    $cfg = hashcodAuthConfig();
    $key = $cfg['key'];
    if ($cfg['url'] === '' || $key === '') return ['status' => 0, 'data' => null];
    $ch = curl_init($cfg['url'] . '/auth/v1' . $path);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 3, CURLOPT_TIMEOUT => $timeout, CURLOPT_MAXFILESIZE => 1048576,
        CURLOPT_HTTPHEADER => ['apikey: ' . $key, 'Authorization: Bearer ' . $key, 'Content-Type: application/json', 'Accept: application/json'],
    ]);
    if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body, JSON_UNESCAPED_SLASHES));
    $raw = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    if ($raw === false) return ['status' => 0, 'data' => null];
    $data = json_decode((string)$raw, true);
    return ['status' => $status, 'data' => is_array($data) ? $data : null];
}

/**
 * Which sign-in methods the Supabase project has switched on (public GoTrue settings). Cached for a minute (and a failure for 15 s) so visitors
 * cannot make every page load wait on Supabase: PHP serves one request at a time here.
 */
function hashcodAuthSettings(): array {
    $key = 'hashcod_auth_settings_v1_' . substr(hash('sha256', hashcodAuthConfig()['url']), 0, 16);   // per project: a test or a changed project never reads another one's answer
    $cached = function_exists('l8CacheGet') ? l8CacheGet($key) : null;
    if (is_array($cached)) return $cached;
    $r = hashcodAuthRequest('GET', '/settings', null, 3);
    $ext = is_array($r['data']['external'] ?? null) ? $r['data']['external'] : [];
    $out = ['reachable' => $r['status'] === 200, 'github' => ($ext['github'] ?? false) === true, 'email' => ($ext['email'] ?? true) !== false];
    if (function_exists('l8CacheSet')) l8CacheSet($key, $out, $out['reachable'] ? 60 : 15);
    return $out;
}

/** Writes `app_metadata` keys without trusting how GoTrue merges: read the current object, change only $patch, send it back (also $extra, e.g. a new password). */
function hashcodAuthPatchMeta(string $uid, array $patch, array $extra = []): array {
    $cur = hashcodAuthAdmin('GET', '/users/' . rawurlencode($uid));
    if ($cur['status'] !== 200 || !is_array($cur['data'])) return ['status' => $cur['status'] ?: 502, 'data' => null];
    $meta = is_array($cur['data']['app_metadata'] ?? null) ? $cur['data']['app_metadata'] : [];
    return hashcodAuthAdmin('PUT', '/users/' . rawurlencode($uid), ['app_metadata' => array_merge($meta, $patch)] + $extra);
}

/** The service key lives in Railway only and is used by this file alone; without it recovery, revocation and the account-bound month are off. */
function hashcodAuthAdminKey(): string {
    if (!function_exists('secretGet')) require_once __DIR__ . '/secrets.php';
    foreach (['HASHCOD_AUTH_SUPABASE_SERVICE_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as $name) {
        $v = trim((string)secretGet($name, envValue($name)));
        if ($v !== '') return $v;
    }
    return '';
}

/** GoTrue admin call (service key). Same return shape as hashcodAuthRequest. */
function hashcodAuthAdmin(string $method, string $path, ?array $body = null, int $timeout = 5): array {
    $cfg = hashcodAuthConfig();
    $key = hashcodAuthAdminKey();
    if ($cfg['url'] === '' || $key === '') return ['status' => 0, 'data' => null];
    $ch = curl_init($cfg['url'] . '/auth/v1/admin' . $path);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 3, CURLOPT_TIMEOUT => $timeout, CURLOPT_MAXFILESIZE => 1048576,
        CURLOPT_HTTPHEADER => ['apikey: ' . $key, 'Authorization: Bearer ' . $key, 'Content-Type: application/json', 'Accept: application/json'],
    ]);
    if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body, JSON_UNESCAPED_SLASHES));
    $raw = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    if ($raw === false) return ['status' => 0, 'data' => null];
    $data = json_decode((string)$raw, true);
    return ['status' => $status, 'data' => is_array($data) ? $data : null];
}

/**
 * Sessions the platform can end: every ten minutes (per instance) a live session is checked against the account. A deleted or banned account, or one
 * whose epoch moved (a recovery), stops being valid; a service that does not answer never locks anyone out.
 */
function hashcodAuthRevalidateSeconds(): int {
    $v = (int)envValue('HASHCOD_AUTH_REVALIDATE_SECONDS', '600');
    return $v >= 1 && $v <= 3600 ? $v : 600;
}

function hashcodAuthLiveKey(string $uid, int $ep): string {
    return 'hashcod_auth_live_v2_' . hash('sha256', $uid . '|' . $ep);
}

function hashcodAuthStillValid(array $session): bool {
    if (!hashcodAuthRequired() || hashcodAuthAdminKey() === '') return true;
    $key = hashcodAuthLiveKey($session['uid'], $session['ep']);   // per session epoch: a new session after a recovery never reads the old answer
    $known = function_exists('l8CacheGet') ? l8CacheGet($key) : null;
    if (is_array($known)) return ($known['ok'] ?? false) === true;
    $r = hashcodAuthAdmin('GET', '/users/' . rawurlencode($session['uid']), null, 3);
    if ($r['status'] === 0 || $r['status'] >= 500) return true;
    $user = $r['data'];
    $ok = $r['status'] === 200 && is_array($user) && empty($user['banned_until']) && empty($user['deleted_at']);
    $epoch = is_array($user) && is_int($user['app_metadata']['hashcod_epoch'] ?? null) ? $user['app_metadata']['hashcod_epoch'] : 0;
    $ok = $ok && $epoch === $session['ep'];
    // A password account that never kept its recovery signature signs in again: the login is where it is shown (and kept) once.
    if ($ok && ($session['guestUntil'] ?? 0) > 0) $ok = hashcodAuthGuestUntil($user) === $session['guestUntil'] && $session['guestUntil'] > time();
    if ($ok && hashcodRecoveryReady() && hashcodAuthNeedsRecovery($user)) $ok = false;
    // A "no" is remembered only a few seconds, so a fresh sign-in (which records its own "yes") is never held back by the answer for the old session.
    if (function_exists('l8CacheSet')) l8CacheSet($key, ['ok' => $ok], $ok ? hashcodAuthRevalidateSeconds() : min(5, hashcodAuthRevalidateSeconds()));
    return $ok;
}

/** The free month belongs to the account: it counts from the account's creation, so clearing cookies or signing in elsewhere never restarts it. */
function hashcodAuthTrialEnds(?array $session = null): ?int {
    $session ??= hashcodAuthSession();
    if (!hashcodAuthRequired() || $session === null || $session['ca'] <= 0) return null;
    $days = (int)envValue('HASHCOD_TRIAL_DAYS', '30');
    if ($days < 0 || $days > 365) $days = 30;
    return $session['ca'] + $days * 86400;
}

// ---- Recovery signature (ML-DSA-87, FIPS 204)

const HASHCOD_RECOVERY_PREFIX = 'HC-REC1.';

function hashcodRecoveryMessage(string $uid, string $nonce, int $issued): string {
    return 'hashcod|account-recovery|v1|' . $uid . '|' . $nonce . '|' . $issued;
}

/** Recovery needs the service key and the platform's ML-DSA-87 key pair (the same one the PQC actions use). */
function hashcodRecoveryReady(): bool {
    static $ready = [];
    $key = hashcodAuthAdminKey();
    if (isset($ready[$key])) return $ready[$key];
    if ($key === '') return $ready[$key] = false;
    require_once __DIR__ . '/pqc-actions-lib.php';
    return $ready[$key] = pqaPublicKeyB64() !== '';
}

/**
 * Signs (uid, fresh random nonce, time) with the platform key. Nothing is stored yet: the code is shown once, and only when the person confirms they kept it
 * (hashcodRecoveryCommit) does the account keep the nonce, the time and the SHA-256 of the signature (app_metadata is writable by the service key only).
 * Every account, and every rotation, gets a different signature.
 */
function hashcodRecoveryPrepare(string $uid): ?array {
    if (!hashcodRecoveryReady()) return null;
    $nonce = hashcodAuthB64u(random_bytes(24));
    $issued = time();
    $signed = pqaSignMessage(hashcodRecoveryMessage($uid, $nonce, $issued));
    if (!is_array($signed)) return null;
    $sig = (string)$signed['signature_b64'];
    $raw = base64_decode($sig, true);
    if (!is_string($raw) || strlen($raw) !== 4627) return null;
    return ['code' => HASHCOD_RECOVERY_PREFIX . $uid . '.' . $sig, 'record' => ['v' => 1, 'nonce' => $nonce, 'issued' => $issued, 'sig_sha256' => hash('sha256', $raw)]];
}

function hashcodRecoveryCommit(string $uid, array $record): bool {
    return hashcodAuthPatchMeta($uid, ['hashcod_recovery' => $record])['status'] === 200;
}

const HASHCOD_AUTH_PENDING_COOKIE = 'hashcod_auth_pending_v1';

/** The step between "the code was shown" and "the person confirmed they kept it": a signed cookie, 15 minutes, only for /api/platform-auth. */
function hashcodAuthPendingSet(string $mode, string $uid, string $email, array $fields, array $record): void {
    $exp = time() + 900;
    setcookie(HASHCOD_AUTH_PENDING_COOKIE, mldsaSeal(['kind' => 'auth-pending-v1', 'host' => mldsaHost(), 'mode' => $mode, 'uid' => $uid, 'email' => $email,
        'ca' => $fields['ca'], 'ep' => $fields['ep'], 'record' => $record, 'exp' => $exp]), ['expires' => $exp, 'path' => '/api/platform-auth', 'secure' => mldsaHttps(), 'httponly' => true, 'samesite' => 'Strict']);
}

function hashcodAuthPendingGet(): ?array {
    $d = mldsaOpen((string)($_COOKIE[HASHCOD_AUTH_PENDING_COOKIE] ?? ''));
    if (!is_array($d) || ($d['kind'] ?? '') !== 'auth-pending-v1' || !hash_equals((string)($d['host'] ?? ''), mldsaHost())) return null;
    if (!is_int($d['exp'] ?? null) || $d['exp'] <= time() || !in_array($d['mode'] ?? '', ['session', 'rotate'], true)) return null;
    if (!is_string($d['uid'] ?? null) || preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $d['uid']) !== 1) return null;
    $r = $d['record'] ?? null;
    if (!is_array($r) || ($r['v'] ?? null) !== 1 || !is_string($r['nonce'] ?? null) || !is_int($r['issued'] ?? null) || !is_string($r['sig_sha256'] ?? null)) return null;
    return $d + ['ca' => 0, 'ep' => 0];
}

function hashcodAuthPendingClear(): void {
    setcookie(HASHCOD_AUTH_PENDING_COOKIE, '', ['expires' => time() - 3600, 'path' => '/api/platform-auth', 'secure' => mldsaHttps(), 'httponly' => true, 'samesite' => 'Strict']);
}

/** HC-REC1.<uid>.<signature>, whitespace and line breaks tolerated. */
function hashcodRecoveryParse($code): ?array {
    if (!is_string($code)) return null;
    $code = preg_replace('/\s+/', '', $code) ?? '';
    if (!str_starts_with($code, HASHCOD_RECOVERY_PREFIX) || strlen($code) > 6400) return null;
    $parts = explode('.', substr($code, strlen(HASHCOD_RECOVERY_PREFIX)), 2);
    if (count($parts) !== 2 || preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $parts[0]) !== 1) return null;
    $raw = base64_decode($parts[1], true);
    return is_string($raw) && strlen($raw) === 4627 ? ['uid' => $parts[0], 'sig' => $parts[1], 'raw' => $raw] : null;
}

/** The user object when the code is this account's current one: same signature hash AND a valid ML-DSA-87 signature over its message. */
function hashcodRecoveryCheck(array $parsed): ?array {
    if (!hashcodRecoveryReady()) return null;
    $r = hashcodAuthAdmin('GET', '/users/' . rawurlencode($parsed['uid']));
    $user = $r['data'];
    $rec = is_array($user) ? ($user['app_metadata']['hashcod_recovery'] ?? null) : null;
    if ($r['status'] !== 200 || !is_array($rec) || ($rec['v'] ?? null) !== 1 || !is_string($rec['nonce'] ?? null) || !is_int($rec['issued'] ?? null) || !is_string($rec['sig_sha256'] ?? null)) return null;
    if (!hash_equals($rec['sig_sha256'], hash('sha256', $parsed['raw']))) return null;
    $ok = pqaRunCrypto('verify-json', ['public_key_b64' => pqaPublicKeyB64(), 'challenge' => hashcodRecoveryMessage($parsed['uid'], $rec['nonce'], $rec['issued']), 'signature_b64' => $parsed['sig']]);
    return is_array($ok) ? $user : null;
}

/** New password + a new epoch (older sessions end within ten minutes, when each instance next checks the account). Returns the NEW code, prepared and not yet kept: the used one dies when this one is confirmed. */
function hashcodRecoveryRedeem(array $parsed, array $user, string $password): ?array {
    $uid = $parsed['uid'];
    $r = hashcodAuthPatchMeta($uid, ['hashcod_epoch' => time()], ['password' => $password]);
    return $r['status'] === 200 ? hashcodRecoveryPrepare($uid) : null;
}

/** Stable Spanish messages; never the upstream text, codes or ids. */
function hashcodAuthError(array $r, string $action): array {
    $code = is_string($r['data']['error_code'] ?? null) ? $r['data']['error_code'] : '';
    $s = (int)$r['status'];
    if ($s === 0 || $s >= 500) return [503, 'El servicio de cuentas no responde. Intenta de nuevo en un momento.'];
    if ($s === 429 || str_starts_with($code, 'over_')) return [429, 'Demasiados intentos. Espera unos minutos e intenta de nuevo.'];
    if ($code === 'email_not_confirmed') return [403, 'Confirma tu correo: te enviamos un enlace. Luego inicia sesión.'];
    if ($code === 'weak_password') return [422, 'La contraseña es demasiado débil. Usa al menos 8 caracteres y mezcla letras y números.'];
    if ($code === 'signup_disabled') return [403, 'El registro está desactivado por ahora.'];
    if ($action === 'signup') return [400, 'No se pudo crear la cuenta. Si ya tienes una, inicia sesión.'];
    return [401, 'Correo o contraseña incorrectos.'];
}

