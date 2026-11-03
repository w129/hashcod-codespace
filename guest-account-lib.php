<?php
declare(strict_types=1);
require_once __DIR__ . '/platform-auth-lib.php';

const GUEST_ACCOUNT_PASS_COOKIE = 'hashcod_guest_account_pass_v1';

/** A signed browser pass resumes the same account; even after logout it cannot restart the trial. */
function guestAccountEnter(): array {
    $fail = static fn(int $status, string $error): array => ['ok' => false, 'status' => $status, 'error' => $error];
    if (hashcodAuthSession() !== null) return $fail(409, 'Cierra tu sesión actual antes de entrar como invitado.');
    if (hashcodAuthAdminKey() === '') return $fail(503, 'El acceso de invitado no está disponible ahora. Intenta de nuevo.');
    $raw = (string)($_COOKIE[GUEST_ACCOUNT_PASS_COOKIE] ?? '');
    if ($raw !== '') {
        $pass = mldsaOpen($raw);
        if (!is_array($pass) || ($pass['kind'] ?? '') !== 'guest-account-pass-v1'
            || !hash_equals((string)($pass['host'] ?? ''), mldsaHost())
            || !is_string($pass['uid'] ?? null) || !preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D', $pass['uid'])
            || !is_int($pass['until'] ?? null)) return $fail(403, 'No se pudo verificar tu pase de invitado.');
        if ($pass['until'] <= time()) return $fail(410, 'Tus 3 días de invitado terminaron. Inicia sesión o crea tu cuenta para continuar.');
        $response = hashcodAuthAdmin('GET', '/users/' . rawurlencode($pass['uid']), null, 5);
        $user = $response['data'] ?? null;
        if ($response['status'] !== 200 || !is_array($user) || ($user['id'] ?? '') !== $pass['uid']
            || !empty($user['banned_until']) || !empty($user['deleted_at']) || hashcodAuthGuestUntil($user) !== $pass['until'])
            return $fail(503, 'No se pudo verificar tu acceso de invitado. Intenta de nuevo.');
    } else {
        $rate = securityRateAllowSliding('auth-guest-create', 3, 86400);
        if (empty($rate['allowed'])) return $fail(429, 'Se alcanzó el límite de accesos de invitado de esta red. Intenta más tarde o inicia sesión.');
        $issuedAt = time();
        $until = $issuedAt + 3 * 86400;
        // Same synthetic-address pattern as key-file accounts; no real mailbox or exposed password.
        $response = hashcodAuthAdmin('POST', '/users', [
            'email' => 'guest-' . bin2hex(random_bytes(16)) . '@guest.hashcod.invalid',
            'password' => bin2hex(random_bytes(32)), 'email_confirm' => true,
            'app_metadata' => ['hashcod_guest' => ['issuedAt' => $issuedAt, 'until' => $until],
                'hashcod_pro' => ['until' => $until, 'plan' => 'guest', 'by' => 'guest-entry', 'at' => $issuedAt]],
        ], 8);
        $user = $response['data'] ?? null;
        if ($response['status'] < 200 || $response['status'] >= 300 || !is_array($user)
            || !is_string($user['id'] ?? null) || !preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D', $user['id'])
            || hashcodAuthGuestUntil($user) !== $until || ($user['app_metadata']['hashcod_pro']['until'] ?? null) !== $until)
            return $fail(503, 'No se pudo iniciar el acceso de invitado. Intenta de nuevo.');
        mldsaCookie(GUEST_ACCOUNT_PASS_COOKIE, mldsaSeal(['kind' => 'guest-account-pass-v1', 'host' => mldsaHost(), 'uid' => $user['id'], 'until' => $until]), time() + 365 * 86400);
    }
    $until = hashcodAuthGuestUntil($user);
    if ($until <= time()) return $fail(410, 'El acceso de invitado ha terminado.');
    hashcodAuthStart($user['id'], 'Invitado', $user);
    // A different identity must not inherit a browser payment reference or somebody else's grant.
    mldsaCookie('hashcod_platform_period_v1', '', time() - 3600);
    return ['ok' => true, 'signedIn' => true, 'guest' => ['active' => true, 'expiresAt' => $until], 'serverNow' => time()];
}
