<?php
declare(strict_types=1);
/**
 * /api/platform-auth — Hashcod accounts (Supabase Auth). GET ?action=session|oauth|callback, POST {action: signup|login|logout}.
 * Same-origin only, rate limited, answers with stable Spanish messages (see hashcodAuthError). Passwords go PHP → GoTrue over TLS and are never stored here.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/policy-consent-lib.php';

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (($method === 'POST' || isset($_SERVER['HTTP_ORIGIN'])) && !mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if ($method === 'POST' && isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 2048) hcsJson(['ok' => false, 'error' => 'Request too large.'], 413);
securityBootstrap('api');

function hashcodAuthLimit(string $bucket, int $limit, int $window): void {
    $r = securityRateAllowSliding($bucket, $limit, $window);
    if (empty($r['allowed'])) {
        header('Retry-After: ' . (int)($r['retry_after'] ?? $window));
        hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera unos minutos e intenta de nuevo.'], 429);
    }
}

/** A small page (not a 302) so the next navigation starts from our own document and the SameSite=Strict cookies travel with it. */
function hashcodAuthLanding(string $to): void {
    http_response_code(200);
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('Referrer-Policy: no-referrer');
    echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=' . htmlspecialchars($to, ENT_QUOTES, 'UTF-8') . '"><title>Hashcod</title></head><body style="font:16px system-ui;background:#141413;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0">Entrando…</body></html>';
    exit;
}

$action = $method === 'GET' ? (string)($_GET['action'] ?? 'session') : '';
$body = [];
if ($method === 'POST') {
    $body = hcsBody();
    $action = is_string($body['action'] ?? null) ? $body['action'] : '';
}

if ($method === 'GET' && $action === 'session') {
    $session = hashcodAuthSession();
    $out = ['ok' => true, 'required' => hashcodAuthRequired(), 'signedIn' => $session !== null, 'email' => $session['email'] ?? null];
    if ($out['required'] && !$out['signedIn']) {
        $settings = hashcodAuthSettings();
        $out['providers'] = ['google' => $settings['google'], 'discord' => $settings['discord'], 'email' => $settings['email']];
        $out['available'] = $settings['reachable'];
    }
    hcsJson($out);
}

if ($method === 'GET' && $action === 'oauth') {
    hashcodAuthLimit('auth-oauth', 20, 600);
    $provider = (string)($_GET['provider'] ?? '');
    if (!in_array($provider, HASHCOD_AUTH_PROVIDERS, true)) hcsJson(['ok' => false, 'error' => 'Método de acceso no válido.'], 400);
    $pkce = hashcodAuthPkce();
    $url = hashcodAuthOAuthUrl($provider, $pkce['challenge']);
    if ($url === null || !hashcodAuthSettings()[$provider]) hcsJson(['ok' => false, 'error' => 'Ese método de acceso no está disponible ahora.'], 503);
    // Lax on purpose: Supabase brings the browser back from another site, and this cookie has to arrive with that visit. It lives 10 minutes and only on this path.
    setcookie(HASHCOD_AUTH_PKCE_COOKIE, mldsaSeal(['kind' => 'auth-pkce-v1', 'host' => mldsaHost(), 'v' => $pkce['verifier'], 'exp' => time() + 600]), [
        'expires' => time() + 600, 'path' => '/api/platform-auth', 'secure' => mldsaHttps(), 'httponly' => true, 'samesite' => 'Lax',
    ]);
    header('Cache-Control: no-store');
    header('Referrer-Policy: no-referrer');
    header('Location: ' . $url, true, 302);
    exit;
}

if ($method === 'GET' && $action === 'callback') {
    hashcodAuthLimit('auth-callback', 30, 600);
    setcookie(HASHCOD_AUTH_PKCE_COOKIE, '', ['expires' => time() - 3600, 'path' => '/api/platform-auth', 'secure' => mldsaHttps(), 'httponly' => true, 'samesite' => 'Lax']);
    $pending = mldsaOpen((string)($_COOKIE[HASHCOD_AUTH_PKCE_COOKIE] ?? ''));
    $code = (string)($_GET['code'] ?? '');
    $valid = is_array($pending) && ($pending['kind'] ?? '') === 'auth-pkce-v1' && hash_equals((string)($pending['host'] ?? ''), mldsaHost())
        && is_int($pending['exp'] ?? null) && $pending['exp'] > time() && is_string($pending['v'] ?? null)
        && preg_match('/^[A-Za-z0-9._~-]{8,512}$/D', $code) === 1 && !isset($_GET['error']);
    if (!$valid) hashcodAuthLanding('/?auth=failed');
    $r = hashcodAuthRequest('POST', '/token?grant_type=pkce', ['auth_code' => $code, 'code_verifier' => $pending['v']]);
    $uid = $r['data']['user']['id'] ?? null;
    $email = hashcodAuthEmail($r['data']['user']['email'] ?? null);
    if ($r['status'] !== 200 || !is_string($uid) || $email === null) hashcodAuthLanding('/?auth=failed');
    hashcodAuthStart($uid, $email);
    hashcodAuthLanding('/');
}

if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);

if ($action === 'logout') {
    hashcodAuthEnd();
    hcsJson(['ok' => true]);
}

if ($action !== 'signup' && $action !== 'login') hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
policyConsentGuard();
hashcodAuthLimit('auth-' . $action, $action === 'signup' ? 8 : 15, 600);
$email = hashcodAuthEmail($body['email'] ?? null);
if ($email === null) hcsJson(['ok' => false, 'error' => 'Escribe un correo válido.'], 400);
if (!hashcodAuthPasswordOk($body['password'] ?? null)) hcsJson(['ok' => false, 'error' => 'La contraseña debe tener entre 8 y 72 caracteres.'], 400);

$r = $action === 'signup'
    ? hashcodAuthRequest('POST', '/signup', ['email' => $email, 'password' => $body['password']])
    : hashcodAuthRequest('POST', '/token?grant_type=password', ['email' => $email, 'password' => $body['password']]);
if ($r['status'] < 200 || $r['status'] >= 300) {
    [$status, $message] = hashcodAuthError($r, $action);
    hcsJson(['ok' => false, 'error' => $message], $status);
}
// Login answers with the session; signup does too when the project does not ask for e-mail confirmation, and answers with the bare user when it does.
$user = is_array($r['data']['user'] ?? null) ? $r['data']['user'] : ($action === 'signup' && isset($r['data']['id']) ? $r['data'] : null);
$hasSession = is_string($r['data']['access_token'] ?? null) && $r['data']['access_token'] !== '';
$uid = is_array($user) ? ($user['id'] ?? null) : null;
if (!is_string($uid) || ($action === 'login' && !$hasSession)) hcsJson(['ok' => false, 'error' => 'El servicio de cuentas no respondió como se esperaba. Intenta de nuevo.'], 503);
if (!$hasSession) hcsJson(['ok' => true, 'confirm' => true, 'message' => 'Te enviamos un correo para confirmar tu cuenta. Ábrelo y luego inicia sesión.']);
hashcodAuthStart($uid, $email);
hcsJson(['ok' => true, 'signedIn' => true, 'email' => $email]);
