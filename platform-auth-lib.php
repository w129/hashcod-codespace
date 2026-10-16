<?php
declare(strict_types=1);
/**
 * Hashcod accounts on Supabase Auth (GoTrue): e-mail + password and GitHub sign-in.
 *
 * The browser never talks to Supabase: PHP calls GoTrue with the publishable key, and what the browser keeps is one signed, HttpOnly cookie
 * (`hashcod_auth_v1`: user id, e-mail, expiry). With HASHCOD_REQUIRE_LOGIN=1 `platformPeriodActive()` needs that cookie, so every guard that
 * already depends on the platform period (tools, files, editor assets) is closed to anyone without an account. Cloud-only for now: the desktop
 * edition does not set the flag and behaves as before.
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
    return ['uid' => $d['uid'], 'email' => is_string($d['email'] ?? null) ? $d['email'] : '', 'exp' => $d['exp']];
}

/** True when no account is needed, or the visitor has one. */
function hashcodAuthOk(): bool {
    return !hashcodAuthRequired() || hashcodAuthSession() !== null;
}

function hashcodAuthStart(string $uid, string $email): void {
    $exp = time() + HASHCOD_AUTH_TTL;
    mldsaCookie(HASHCOD_AUTH_COOKIE, mldsaSeal(['kind' => 'auth-v1', 'host' => mldsaHost(), 'uid' => $uid, 'email' => $email, 'exp' => $exp]), $exp);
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
