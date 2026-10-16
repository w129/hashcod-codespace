<?php
declare(strict_types=1);
// Hashcod accounts (Supabase Auth): the session cookie, what "must sign in" closes, input limits, PKCE and the stable error messages.
putenv('L8_ACCESS_GATE_COOKIE_SECRET=' . bin2hex(random_bytes(32)));
putenv('HASHCOD_AUTH_SUPABASE_URL=http://127.0.0.1:9');          // nothing listens here: the "service down" path
putenv('HASHCOD_AUTH_SUPABASE_KEY=pk_test_fixture');
$_SERVER['HTTP_HOST'] = '127.0.0.1:8000';
$keys = json_decode((string)shell_exec('python3 ' . escapeshellarg(dirname(__DIR__, 2) . '/scripts/mldsa87_access.py') . ' keygen-json'), true);
if (!is_array($keys) || empty($keys['ok'])) { echo "SKIP: pqcrypto is not installed\n"; exit(0); }   // the recovery signature needs the same ML-DSA-87 module the PQC actions use
putenv('HASHCOD_ACTION_MLDSA87_PUBLIC_KEY_B64=' . $keys['public_key_b64']);
putenv('HASHCOD_ACTION_MLDSA87_SECRET_KEY_B64=' . $keys['secret_key_b64']);
require dirname(__DIR__, 2) . '/platform-period-lib.php';
require dirname(__DIR__, 2) . '/pqc-actions-lib.php';
function authCheck(bool $condition, string $message): void { if (!$condition) throw new RuntimeException($message); }
function authCookie(array $override = []): void {
    $_COOKIE[HASHCOD_AUTH_COOKIE] = mldsaSeal(array_merge(['kind' => 'auth-v1', 'host' => mldsaHost(), 'uid' => '11111111-2222-4333-8444-555555555555', 'email' => 'a@b.co', 'exp' => time() + 600], $override));
}
function periodCookieActive(): void {
    $_COOKIE['hashcod_platform_period_v1'] = mldsaSeal(['kind' => 'platform-period-v1', 'host' => mldsaHost(), 'token' => 'private-test-token', 'state' => 'active', 'days' => 10, 'expiresAt' => time() + 864000]);
}

// Accounts use their own variables and never switch the platform's other Supabase stores on.
authCheck(hashcodAuthConfig() === ['url' => 'http://127.0.0.1:9', 'key' => 'pk_test_fixture'], 'Own variables');
authCheck(supabaseConfig()['configured'] === false, 'Setting the account variables does not configure the rest of Supabase');
putenv('HASHCOD_AUTH_SUPABASE_KEY'); putenv('SUPABASE_URL=http://127.0.0.1:8'); putenv('SUPABASE_ANON_KEY=anon_fixture');
authCheck(hashcodAuthConfig() === ['url' => 'http://127.0.0.1:9', 'key' => 'anon_fixture'], 'Falls back to the publishable/anon key');
putenv('SUPABASE_URL'); putenv('SUPABASE_ANON_KEY'); putenv('HASHCOD_AUTH_SUPABASE_KEY=pk_test_fixture');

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

// PKCE and the GitHub URL.
$pkce = hashcodAuthPkce();
authCheck(strlen($pkce['verifier']) >= 43 && preg_match('/^[A-Za-z0-9_-]+$/D', $pkce['verifier']) === 1, 'Verifier shape');
authCheck($pkce['challenge'] === rtrim(strtr(base64_encode(hash('sha256', $pkce['verifier'], true)), '+/', '-_'), '='), 'Challenge is S256 of the verifier');
authCheck(hashcodAuthPkce()['verifier'] !== $pkce['verifier'], 'Verifier is random');
authCheck(hashcodAuthCallbackUrl() === 'http://127.0.0.1:8000/api/platform-auth?action=callback', 'Callback URL: ' . hashcodAuthCallbackUrl());
$_SERVER['HTTP_HOST'] = 'evil.example/..;x';
authCheck(str_starts_with(hashcodAuthCallbackUrl(), 'http://localhost/'), 'A malformed Host never reaches the redirect URL');
$_SERVER['HTTP_HOST'] = '127.0.0.1:8000';
$gh = hashcodAuthOAuthUrl('github', $pkce['challenge']);
parse_str((string)parse_url($gh, PHP_URL_QUERY), $q);
foreach (['google', 'discord', 'twitter', '', 'GitHub'] as $other) authCheck(hashcodAuthOAuthUrl($other, $pkce['challenge']) === null, 'Only the listed provider gets a URL: ' . $other);
authCheck(str_starts_with($gh, 'http://127.0.0.1:9/auth/v1/authorize?') && $q['provider'] === 'github' && $q['code_challenge'] === $pkce['challenge'] && $q['code_challenge_method'] === 's256' && $q['redirect_to'] === hashcodAuthCallbackUrl(), 'GitHub URL');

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

// Recovery signature: ML-DSA-87 over (account, random nonce, time). Each account and each rotation is different; only the right message verifies.
$uidA = '11111111-2222-4333-8444-555555555555'; $uidB = '99999999-2222-4333-8444-555555555555';
$msgA = hashcodRecoveryMessage($uidA, hashcodAuthB64u(random_bytes(24)), 1760000000);
$msgA2 = hashcodRecoveryMessage($uidA, hashcodAuthB64u(random_bytes(24)), 1760000000);
$msgB = hashcodRecoveryMessage($uidB, hashcodAuthB64u(random_bytes(24)), 1760000000);
$sigA = pqaSignMessage($msgA)['signature_b64']; $sigA2 = pqaSignMessage($msgA2)['signature_b64']; $sigB = pqaSignMessage($msgB)['signature_b64'];
authCheck(strlen(base64_decode($sigA)) === 4627, 'ML-DSA-87 signatures are 4627 bytes');
authCheck(count(array_unique([$sigA, $sigA2, $sigB])) === 3, 'Different per account and per rotation');
$verify = fn($msg, $sig) => is_array(pqaRunCrypto('verify-json', ['public_key_b64' => pqaPublicKeyB64(), 'challenge' => $msg, 'signature_b64' => $sig]));
authCheck($verify($msgA, $sigA) && !$verify($msgB, $sigA) && !$verify($msgA2, $sigA), 'Only the signed message verifies (another account or an older nonce does not)');
$flipped = base64_encode(substr(base64_decode($sigA), 0, 100) . chr(ord(base64_decode($sigA)[100]) ^ 1) . substr(base64_decode($sigA), 101));
authCheck(!$verify($msgA, $flipped), 'A tampered signature does not verify');
$code = HASHCOD_RECOVERY_PREFIX . $uidA . '.' . $sigA;
$p = hashcodRecoveryParse("  " . chunk_split($code, 76, "\n") . " ");
authCheck($p !== null && $p['uid'] === $uidA && $p['sig'] === $sigA && strlen($p['raw']) === 4627, 'Parsing tolerates whitespace and line breaks');
foreach ([null, '', 'HC-REC1.', 'HC-REC1.not-a-uuid.' . $sigA, HASHCOD_RECOVERY_PREFIX . $uidA . '.' . substr($sigA, 0, 200), 'XX-REC1.' . $uidA . '.' . $sigA, str_repeat('a', 7000), ['x']] as $bad) authCheck(hashcodRecoveryParse($bad) === null, 'Rejected code ' . json_encode(is_string($bad) ? substr($bad, 0, 30) : $bad));
authCheck(!hashcodRecoveryReady(), 'Without the service key recovery is off');
putenv('HASHCOD_AUTH_SUPABASE_SERVICE_KEY=sk_test_fixture');
authCheck(hashcodAuthAdminKey() === 'sk_test_fixture', 'Service key from its own variable');
authCheck(hashcodRecoveryReady(), 'With the key and the ML-DSA-87 pair, recovery is on');
$p1 = hashcodRecoveryPrepare($uidA); $p2 = hashcodRecoveryPrepare($uidA); $pB = hashcodRecoveryPrepare($uidB);
authCheck(count(array_unique([$p1['code'], $p2['code'], $pB['code']])) === 3, 'Prepared codes differ per account and per call');
$pp = hashcodRecoveryParse($p1['code']);
authCheck($pp['uid'] === $uidA && hash('sha256', $pp['raw']) === $p1['record']['sig_sha256'] && $p1['record']['v'] === 1, 'The record kept for the code is its hash');
authCheck($verify(hashcodRecoveryMessage($uidA, $p1['record']['nonce'], $p1['record']['issued']), $pp['sig']), 'The prepared code verifies against its own record');
authCheck(hashcodAuthNeedsRecovery(['app_metadata' => ['providers' => ['email']]]) && !hashcodAuthNeedsRecovery(['app_metadata' => ['providers' => ['github']]]) && !hashcodAuthNeedsRecovery(['app_metadata' => ['providers' => ['email'], 'hashcod_recovery' => ['v' => 1]]]), 'Only password accounts without a signature need one');
// the step between "shown" and "kept": a signed cookie that expires and only accepts a well-formed record
$_COOKIE[HASHCOD_AUTH_PENDING_COOKIE] = mldsaSeal(['kind' => 'auth-pending-v1', 'host' => mldsaHost(), 'mode' => 'session', 'uid' => $uidA, 'email' => 'a@b.co', 'ca' => 5, 'ep' => 0, 'record' => $p1['record'], 'exp' => time() + 60]);
authCheck(hashcodAuthPendingGet()['uid'] === $uidA, 'A pending confirmation is read back');
foreach ([['exp' => time() - 1], ['mode' => 'other'], ['host' => 'otro.example'], ['uid' => 'x'], ['record' => ['v' => 2]], ['kind' => 'auth-v1']] as $bad) {
    $_COOKIE[HASHCOD_AUTH_PENDING_COOKIE] = mldsaSeal(array_merge(['kind' => 'auth-pending-v1', 'host' => mldsaHost(), 'mode' => 'session', 'uid' => $uidA, 'email' => 'a@b.co', 'ca' => 5, 'ep' => 0, 'record' => $p1['record'], 'exp' => time() + 60], $bad));
    authCheck(hashcodAuthPendingGet() === null, 'Rejected pending ' . json_encode(array_keys($bad)));
}
unset($_COOKIE[HASHCOD_AUTH_PENDING_COOKIE]);
authCheck(hashcodAuthLiveKey($uidA, 0) !== hashcodAuthLiveKey($uidA, 1) && hashcodAuthLiveKey($uidA, 0) !== hashcodAuthLiveKey($uidB, 0), 'The re-check answer is kept per account and per session epoch');

// Sessions the platform can end: with the service key but an unreachable service nobody is locked out; the free month counts from the account's creation.
authCookie(['ca' => time() - 5 * 86400, 'ep' => 0]);
authCheck(hashcodAuthSession() !== null, 'Fail open: an unreachable service does not end sessions');
authCheck(hashcodAuthTrialEnds() === time() - 5 * 86400 + 30 * 86400, 'The free month ends 30 days after the account was created');
authCookie(['ca' => time() - 40 * 86400]);
authCheck(hashcodAuthTrialEnds() < time(), 'An account older than the free month has no trial left');
authCookie(['ca' => 0]);
authCheck(hashcodAuthTrialEnds() === null, 'No creation date: the anonymous month applies');
putenv('HASHCOD_TRIAL_DAYS=0'); authCookie(['ca' => time() - 60]);
authCheck(hashcodAuthTrialEnds() === time() - 60, 'HASHCOD_TRIAL_DAYS=0 turns the month off');
putenv('HASHCOD_TRIAL_DAYS'); putenv('HASHCOD_REQUIRE_LOGIN'); authCookie(['ca' => time()]);
authCheck(hashcodAuthTrialEnds() === null, 'Flag off: no account-bound month');
echo "OK platform auth\n";
