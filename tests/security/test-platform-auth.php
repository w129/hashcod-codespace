<?php
declare(strict_types=1);
// Hashcod accounts (Supabase Auth): the session cookie, what "must sign in" closes, input limits, PKCE and the stable error messages.
putenv('L8_ACCESS_GATE_COOKIE_SECRET=' . bin2hex(random_bytes(32)));
putenv('SUPABASE_URL=http://127.0.0.1:9');          // nothing listens here: the "service down" path
putenv('SUPABASE_PUBLISHABLE_KEY=pk_test_fixture');
$_SERVER['HTTP_HOST'] = '127.0.0.1:8000';
require dirname(__DIR__, 2) . '/platform-period-lib.php';
function authCheck(bool $condition, string $message): void { if (!$condition) throw new RuntimeException($message); }
function authCookie(array $override = []): void {
    $_COOKIE[HASHCOD_AUTH_COOKIE] = mldsaSeal(array_merge(['kind' => 'auth-v1', 'host' => mldsaHost(), 'uid' => '11111111-2222-4333-8444-555555555555', 'email' => 'a@b.co', 'exp' => time() + 600], $override));
}
function periodCookieActive(): void {
    $_COOKIE['hashcod_platform_period_v1'] = mldsaSeal(['kind' => 'platform-period-v1', 'host' => mldsaHost(), 'token' => 'private-test-token', 'state' => 'active', 'days' => 10, 'expiresAt' => time() + 864000]);
}

// Flag off (the default, and the desktop edition): nothing changes.
putenv('HASHCOD_REQUIRE_LOGIN');
periodCookieActive();
authCheck(!hashcodAuthRequired() && hashcodAuthOk() && platformPeriodActive(), 'Without the flag the platform period alone opens the platform');

// Flag on: an active period is not enough.
putenv('HASHCOD_REQUIRE_LOGIN=1');
authCheck(hashcodAuthRequired(), 'Flag on');
authCheck(!hashcodAuthOk() && !platformPeriodActive(), 'No account: closed even with an active period');
authCookie();
authCheck(hashcodAuthSession()['email'] === 'a@b.co' && platformPeriodActive(), 'A signed-in account with an active period is inside');
unset($_COOKIE['hashcod_platform_period_v1']);
authCheck(!platformPeriodActive() && hashcodAuthOk(), 'An account does not replace the platform period (free entry / Pro still apply)');
periodCookieActive();
foreach ([['exp' => time() - 1], ['host' => 'otro.example'], ['uid' => 'not-a-uuid'], ['kind' => 'platform-period-v1'], ['exp' => 'tomorrow']] as $bad) {
    authCookie($bad); authCheck(hashcodAuthSession() === null && !platformPeriodActive(), 'Rejected cookie: ' . json_encode($bad));
}
$_COOKIE[HASHCOD_AUTH_COOKIE] = substr(mldsaSeal(['kind' => 'auth-v1', 'host' => mldsaHost(), 'uid' => '11111111-2222-4333-8444-555555555555', 'email' => 'a@b.co', 'exp' => time() + 600]), 0, -2) . 'xx';
authCheck(hashcodAuthSession() === null, 'A forged signature is rejected');
unset($_COOKIE[HASHCOD_AUTH_COOKIE]);

// Input limits (GoTrue's bcrypt ignores anything past 72 bytes).
authCheck(hashcodAuthEmail(' Ana@Example.COM ') === 'ana@example.com', 'E-mail is trimmed and lowercased');
foreach (['', 'sin-arroba', 'a@b', 'a b@c.co', str_repeat('a', 250) . '@b.co', ['x'], null] as $bad) authCheck(hashcodAuthEmail($bad) === null, 'Bad e-mail ' . json_encode($bad));
authCheck(hashcodAuthPasswordOk(str_repeat('a', 8)) && hashcodAuthPasswordOk(str_repeat('a', 72)), 'Password 8..72');
authCheck(!hashcodAuthPasswordOk(str_repeat('a', 7)) && !hashcodAuthPasswordOk(str_repeat('a', 73)) && !hashcodAuthPasswordOk(str_repeat('ñ', 37)) && !hashcodAuthPasswordOk(['a']) && !hashcodAuthPasswordOk(null), 'Password limits are in bytes');

// PKCE and the Google URL.
$pkce = hashcodAuthPkce();
authCheck(strlen($pkce['verifier']) >= 43 && preg_match('/^[A-Za-z0-9_-]+$/D', $pkce['verifier']) === 1, 'Verifier shape');
authCheck($pkce['challenge'] === rtrim(strtr(base64_encode(hash('sha256', $pkce['verifier'], true)), '+/', '-_'), '='), 'Challenge is S256 of the verifier');
authCheck(hashcodAuthPkce()['verifier'] !== $pkce['verifier'], 'Verifier is random');
authCheck(hashcodAuthCallbackUrl() === 'http://127.0.0.1:8000/api/platform-auth?action=callback', 'Callback URL: ' . hashcodAuthCallbackUrl());
$_SERVER['HTTP_HOST'] = 'evil.example/..;x';
authCheck(str_starts_with(hashcodAuthCallbackUrl(), 'http://localhost/'), 'A malformed Host never reaches the redirect URL');
$_SERVER['HTTP_HOST'] = '127.0.0.1:8000';
$google = hashcodAuthOAuthUrl('google', $pkce['challenge']);
parse_str((string)parse_url($google, PHP_URL_QUERY), $q);
parse_str((string)parse_url(hashcodAuthOAuthUrl('discord', $pkce['challenge']), PHP_URL_QUERY), $qd);
authCheck($qd['provider'] === 'discord' && hashcodAuthOAuthUrl('github', $pkce['challenge']) === null && hashcodAuthOAuthUrl('', 'x') === null, 'Only the listed providers get a URL');
authCheck(str_starts_with($google, 'http://127.0.0.1:9/auth/v1/authorize?') && $q['provider'] === 'google' && $q['code_challenge'] === $pkce['challenge'] && $q['code_challenge_method'] === 's256' && $q['redirect_to'] === hashcodAuthCallbackUrl(), 'Google URL');

// Service down: stable message, no upstream text.
$down = hashcodAuthRequest('POST', '/token?grant_type=password', ['email' => 'a@b.co', 'password' => 'x']);
authCheck($down['status'] === 0 && $down['data'] === null, 'Unreachable service');
authCheck(hashcodAuthError($down, 'login')[0] === 503 && !hashcodAuthSettings()['reachable'], 'Down: 503 and settings say unreachable');
$map = [
    [['status' => 400, 'data' => ['error_code' => 'invalid_credentials', 'msg' => 'RAW']], 'login', 401, 'Correo o contraseña incorrectos.'],
    [['status' => 400, 'data' => ['error_code' => 'email_not_confirmed']], 'login', 403, 'Confirma tu correo'],
    [['status' => 422, 'data' => ['error_code' => 'weak_password']], 'signup', 422, 'demasiado débil'],
    [['status' => 422, 'data' => ['error_code' => 'user_already_exists', 'msg' => 'User already registered']], 'signup', 400, 'No se pudo crear la cuenta'],
    [['status' => 429, 'data' => ['error_code' => 'over_request_rate_limit']], 'login', 429, 'Demasiados intentos'],
    [['status' => 500, 'data' => null], 'signup', 503, 'no responde'],
];
foreach ($map as [$r, $action, $status, $text]) {
    [$s, $m] = hashcodAuthError($r, $action);
    authCheck($s === $status && str_contains($m, $text) && !str_contains($m, 'RAW') && !str_contains($m, 'already registered'), 'Error mapping ' . json_encode($r));
}
echo "OK platform auth\n";
