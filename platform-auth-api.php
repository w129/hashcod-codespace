<?php
declare(strict_types=1);
/**
 * /api/platform-auth — Hashcod accounts (Supabase Auth). GET ?action=session|oauth|callback, POST {action: signup|login|logout|recover|confirm-recovery}.
 * Same-origin only, rate limited, answers with stable Spanish messages (see hashcodAuthError). Passwords go PHP → GoTrue over TLS and are never stored here.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/guest-account-lib.php';
require_once __DIR__ . '/policy-consent-lib.php';
require_once __DIR__ . '/platform-session-alert-lib.php';
require_once __DIR__ . '/cloudflare-turnstile.php';
require_once __DIR__ . '/pq-accounts-lib.php';
require_once __DIR__ . '/rental-codes-lib.php';
require_once __DIR__ . '/admin-device.php';

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (($method === 'POST' || isset($_SERVER['HTTP_ORIGIN'])) && !mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if ($method === 'POST' && isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
// Only the recovery signature (about 6.2 KB as text) needs more than a couple of KB; everything else is held to 2 KB below.
if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 8192) hcsJson(['ok' => false, 'error' => 'Request too large.'], 413);
securityBootstrap('api');

function hashcodAuthLimit(string $bucket, int $limit, int $window, ?string $key = null): void {
    $r = securityRateAllowSliding($bucket, $limit, $window, $key);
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
    if (!in_array($action, ['recover', 'pq-signup', 'pq-login'], true) && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 2048) hcsJson(['ok' => false, 'error' => 'Request too large.'], 413);
}

if ($method === 'GET' && $action === 'session') {
    $session = hashcodAuthSession();
    $out = ['ok' => true, 'required' => hashcodAuthRequired(), 'signedIn' => $session !== null, 'email' => $session['email'] ?? null, 'userId' => $session['uid'] ?? null];
    // "Se accedió a tu cuenta desde otra ventana": each signed-in window remembers the newest login
    // time it has already seen (its own sessionStorage) and compares it against this on every poll.
    $out['guest'] = ['active' => ($session['guestUntil'] ?? 0) > time(), 'expiresAt' => $session['guestUntil'] ?? 0];
    $out['serverNow'] = time();
    if ($session !== null) $out['lastLoginAt'] = sessionAlertLatest($session['uid']);
    if ($out['required'] && !$out['signedIn']) {
        $settings = hashcodAuthSettings();
        $out['providers'] = ['github' => false, 'email' => false];   // retired: only the xu.dni opens or creates an account
        $out['available'] = $settings['reachable'];
        $out['recovery'] = hashcodRecoveryReady();
        $out['turnstile'] = ['enabled' => cfTurnstileIsEnabled(), 'siteKey' => cfTurnstileGetSiteKey()];
    }
    hcsJson($out);
}

// GitHub sign-in and sign-up were retired: accounts are created and opened only with their own xu.dni (ML-DSA-87 + Ed448 key file).
// The two OAuth routes stay as closed doors (an old bookmark or a provider redirect lands on the login screen); the code below them
// is kept for reference and is unreachable.
if ($method === 'GET' && ($action === 'oauth' || $action === 'callback')) {
    hashcodAuthLimit('auth-oauth', 20, 600);
    setcookie(HASHCOD_AUTH_PKCE_COOKIE, '', ['expires' => time() - 3600, 'path' => '/api/platform-auth', 'secure' => mldsaHttps(), 'httponly' => true, 'samesite' => 'Lax']);
    hashcodAuthLanding('/');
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
    hashcodAuthStart($uid, $email, $r['data']['user']);
    hashcodAuthRecordLogin($uid, 'g');
    sessionAlertNote($uid);
    hashcodAuthLanding('/');
}

if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);

if ($action === 'guest') {
    policyConsentGuard();
    hashcodAuthLimit('auth-guest', 20, 600);
    if (cfTurnstileIsEnabled()) {
        $token = is_string($body['turnstileToken'] ?? null) ? $body['turnstileToken'] : '';
        if ($token === '' || empty(cfTurnstileVerify($token)['ok'])) hcsJson(['ok' => false, 'error' => 'Completa la verificación de Cloudflare antes de entrar como invitado.', 'turnstileFailed' => true], 403);
    }
    $guest = guestAccountEnter();
    $status = $guest['status'] ?? 200;
    unset($guest['status']);
    hcsJson($guest, $status);
}

if ($action === 'logout') {
    if ((hashcodAuthSession()['guestUntil'] ?? 0) > 0) mldsaCookie('hashcod_platform_period_v1', '', time() - 3600);
    hashcodAuthEnd();
    hcsJson(['ok' => true]);
}

if ($action === 'recover') {
    policyConsentGuard();
    hashcodAuthLimit('auth-recover', 6, 600);
    if (!hashcodRecoveryReady()) hcsJson(['ok' => false, 'error' => 'La recuperación no está disponible ahora.'], 503);
    if (!hashcodAuthPasswordOk($body['password'] ?? null)) hcsJson(['ok' => false, 'error' => 'La contraseña nueva debe tener entre 8 y 72 caracteres.'], 400);
    $invalid = 'La firma de recuperación no es válida o ya se usó. Si la perdiste, escribe al soporte.';
    $parsed = hashcodRecoveryParse($body['code'] ?? null);
    if ($parsed === null) hcsJson(['ok' => false, 'error' => $invalid], 400);
    hashcodAuthLimit('auth-recover-account', 5, 3600, 'acct-' . substr(hash('sha256', $parsed['uid']), 0, 24));
    $user = hashcodRecoveryCheck($parsed);
    if ($user === null) hcsJson(['ok' => false, 'error' => $invalid], 400);   // same answer for "no such account", "wrong code" and "already used"
    $fresh = hashcodRecoveryRedeem($parsed, $user, $body['password']);
    if ($fresh === null) hcsJson(['ok' => false, 'error' => 'No se pudo actualizar la contraseña. Intenta de nuevo.'], 503);
    // The new signature replaces the used one only when the person confirms they kept it (confirm-recovery); until then the old one still works.
    hashcodAuthPendingSet('rotate', $parsed['uid'], '', ['ca' => 0, 'ep' => 0], $fresh['record']);
    hcsJson(['ok' => true, 'recoveryCode' => $fresh['code'], 'pending' => true, 'message' => 'Contraseña actualizada. Guarda tu nueva firma de recuperación: cuando confirmes que la guardaste, la anterior deja de funcionar.']);
}

if ($action === 'confirm-recovery') {
    policyConsentGuard();
    hashcodAuthLimit('auth-confirm', 20, 600);
    $pending = hashcodAuthPendingGet();
    if ($pending === null) hcsJson(['ok' => false, 'error' => 'La confirmación caducó. Inicia sesión de nuevo para ver tu firma.'], 400);
    if (!hashcodRecoveryCommit($pending['uid'], $pending['record'])) hcsJson(['ok' => false, 'error' => 'No se pudo guardar tu firma de recuperación. Intenta de nuevo.'], 503);
    hashcodAuthPendingClear();
    if ($pending['mode'] === 'rotate') hcsJson(['ok' => true, 'signedIn' => false]);
    hashcodAuthStartRaw($pending['uid'], (string)$pending['email'], (int)$pending['ca'], (int)$pending['ep']);
    hashcodAuthRecordLogin($pending['uid'], 'e');
    sessionAlertNote($pending['uid']);
    hcsJson(['ok' => true, 'signedIn' => true, 'email' => $pending['email']]);
}

if ($action === 'pq-invite') {
    adminRequire();
    // Polled by the admin panel every few seconds to show the live, auto-rotating invitation — this
    // mostly rereads the current one rather than minting a new one, so the limit is generous.
    hashcodAuthLimit('auth-pq-invite', 600, 600);
    $current = pqAccountsCurrentInvitation();
    if ($current === null) {
        $detail = pqAccountsStorageDiagnose();
        $message = 'No se pudo generar la invitación. Intenta de nuevo.' . ($detail !== '' ? ' — ' . $detail : '');
        hcsJson(['ok' => false, 'error' => $message], 503);
    }
    hcsJson(['ok' => true, 'invitation' => $current['invitation'], 'issuedAt' => $current['issuedAt'], 'expiresAt' => $current['expiresAt']]);
}

if ($action === 'pq-signup') {
    // Rental-code gated sign-up: requires a valid hourly plan (5h, 15h, 24h) and its active 5-minute rotating code
    // before minting the account's hybrid key pair (ML-DSA-87 / Dilithium-5 + Ed448) — or, with billing === 'raas'
    // exactly, no code: the account starts on free access and Premium+ RaaS (pay per use) is activated from the
    // checkout by the administrator, as open sign-up always worked. Guarded by Cloudflare Turnstile when configured,
    // a code-attempt rate limit, and burst/daily account-creation limits on both paths.
    policyConsentGuard();
    hashcodAuthLimit('auth-pq-signup-code', 12, 600);
    if (cfTurnstileIsEnabled()) {
        $cfToken = (string)($body['turnstileToken'] ?? $body['cf_turnstile_response'] ?? '');
        if ($cfToken === '') hcsJson(['ok' => false, 'error' => 'Completa la verificación de Cloudflare antes de continuar.'], 403);
        $cfResult = cfTurnstileVerify($cfToken);
        if (empty($cfResult['ok'])) hcsJson(['ok' => false, 'error' => 'No se pudo confirmar la verificación de Cloudflare. Vuelve a marcar la casilla e intenta de nuevo.', 'turnstileFailed' => true], 403);
    }
    $raasSignup = ($body['billing'] ?? null) === 'raas';
    $rentalPlan = null;
    if (!$raasSignup) {
        $rentalPlan = is_string($body['rentalPlan'] ?? null) ? $body['rentalPlan'] : '';
        if (!rentalPlanValid($rentalPlan)) {
            hcsJson(['ok' => false, 'error' => 'Selecciona un plan de alquiler válido (5h, 15h o 24h) o continúa con RaaS.'], 400);
        }
        $rentalCode = is_string($body['rentalCode'] ?? null) ? $body['rentalCode'] : '';
        if (!rentalCodeVerify($rentalPlan, $rentalCode)) {
            hcsJson(['ok' => false, 'error' => 'Código inválido o expirado para este plan. Solicita el código vigente.'], 403);
        }
    }
    hashcodAuthLimit('auth-pq-signup', 4, 600);
    hashcodAuthLimit('auth-pq-signup-day', 12, 86400);
    $created = pqAccountsCreate($rentalPlan);
    if (!$created['ok']) hcsJson(['ok' => false, 'error' => $created['error']], 503);
    // The DNI (not a real e-mail) is what the rest of the app shows as "the account": it goes in the
    // same cookie slot hashcodAuthStart has always used for the e-mail.
    hashcodAuthStart($created['uid'], $created['dni'], $created['user'] ?? []);
    hashcodAuthRecordLogin($created['uid'], 'e');
    sessionAlertNote($created['uid']);
    // Only the secret half is handed over (the file the person keeps as xu.dni); the public half stays with the account on the server.
    hcsJson(['ok' => true, 'signedIn' => true, 'dni' => $created['dni'], 'privateFile' => $created['private_file'], 'rental' => $created['rental']]);
}

if ($action === 'pq-login') {
    hashcodAuthLimit('auth-pq-login', 15, 600);
    if (!is_array($body['privateKey'] ?? null)) hcsJson(['ok' => false, 'error' => 'Sube tu xu.dni.'], 400);
    $result = pqAccountsLogin($body['privateKey']);
    if (!$result['ok']) hcsJson(['ok' => false, 'error' => $result['error']], 400);
    hashcodAuthStart($result['uid'], $result['dni'], $result['user'] ?? []);
    hashcodAuthRecordLogin($result['uid'], 'e');
    sessionAlertNote($result['uid']);
    hcsJson(['ok' => true, 'signedIn' => true, 'dni' => $result['dni']]);
}

if ($action !== 'signup' && $action !== 'login') hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
if ($action === 'signup') hcsJson(['ok' => false, 'error' => 'Las cuentas se crean desde «Crear cuenta»: recibirás tu xu.dni para iniciar sesión.'], 410);
policyConsentGuard();
hashcodAuthLimit('auth-' . $action, $action === 'signup' ? 8 : 15, 600);
$email = hashcodAuthEmail($body['email'] ?? null);
if ($email === null) hcsJson(['ok' => false, 'error' => 'Escribe un correo válido.'], 400);
if (!hashcodAuthPasswordOk($body['password'] ?? null)) hcsJson(['ok' => false, 'error' => 'La contraseña debe tener entre 8 y 72 caracteres.'], 400);

if (cfTurnstileIsEnabled()) {
    $cfToken = (string)($body['turnstileToken'] ?? $body['cf_turnstile_response'] ?? '');
    if ($cfToken === '') hcsJson(['ok' => false, 'error' => 'Completa la verificación de Cloudflare antes de continuar.'], 403);
    $cfResult = cfTurnstileVerify($cfToken);
    if (empty($cfResult['ok'])) {
        $codes = $cfResult['error_codes'] ?? [];
        $message = in_array('timeout-or-duplicate', $codes, true)
            ? 'La verificación de Cloudflare expiró o ya se usó. Vuelve a marcar la casilla.'
            : 'No se pudo confirmar la verificación de Cloudflare. Vuelve a marcar la casilla e intenta de nuevo.';
        hcsJson(['ok' => false, 'error' => $message, 'turnstileFailed' => true], 403);
    }
}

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
// A password account without a recovery signature is given one now (shown once): at sign-up, or at the first login when the project asked for e-mail
// confirmation, or when an older account signs in again. The session starts only when the person confirms they kept it (confirm-recovery), so closing the
// tab before saving it never leaves an account whose only code was lost.
if (hashcodRecoveryReady() && hashcodAuthNeedsRecovery($user)) {
    $prepared = hashcodRecoveryPrepare($uid);
    if ($prepared === null) hcsJson(['ok' => false, 'error' => 'No se pudo generar tu firma de recuperación. Intenta de nuevo.'], 503);
    hashcodAuthPendingSet('session', $uid, $email, hashcodAuthFields($user), $prepared['record']);
    hcsJson(['ok' => true, 'signedIn' => false, 'pending' => true, 'recoveryCode' => $prepared['code']]);
}
hashcodAuthStart($uid, $email, $user);
hashcodAuthRecordLogin($uid, 'e');
sessionAlertNote($uid);
hcsJson(['ok' => true, 'signedIn' => true, 'email' => $email]);


