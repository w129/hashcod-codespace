<?php
declare(strict_types=1);

// Administrator view of the platform's accounts (Supabase Auth, read and changed with the service key that stays on the server).
// Returns the fields an administrator needs to recognise an account. Passwords are never available: GoTrue keeps only a bcrypt hash and does not expose it.
// Every change is written to an append-only audit log (admin address hashed, account id, masked e-mail).

require_once __DIR__ . '/admin-stats-lib.php';
require_once __DIR__ . '/account-pro-lib.php';
require_once __DIR__ . '/account-addons-lib.php';

const ADMIN_ACCOUNTS_LIST_MAX = 2000;

function adminAccountsMaskEmail(string $email): string {
    [$local, $domain] = array_pad(explode('@', $email, 2), 2, '');
    return ($local === '' ? '' : substr($local, 0, 1) . '***') . ($domain === '' ? '' : '@' . $domain);
}

function adminAccountsAudit(string $action, string $uid, string $email): void {
    $dir = __DIR__ . '/data_storage/security';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    $line = json_encode(['at' => gmdate('c'), 'action' => $action, 'admin' => substr(hash('sha256', 'admin-audit|' . adminClientIp($_SERVER)), 0, 16),
        'uid' => $uid, 'email' => adminAccountsMaskEmail($email)], JSON_UNESCAPED_SLASHES);
    @file_put_contents($dir . '/admin-audit.log', $line . "\n", FILE_APPEND | LOCK_EX);
    // also a link in the tamper-evident chain (admin-passkey-lib.php), shared by every replica
    if (function_exists('adminAuditAppend')) adminAuditAppend('account:' . $action, ['uid' => $uid, 'email' => adminAccountsMaskEmail($email)]);
}

function adminAccountsValidId($id): bool {
    return is_string($id) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $id) === 1;
}

/** Newest account first (stack order). Pure: takes GoTrue user objects. */
function adminAccountsFromUsers(array $users, int $now): array {
    $rows = [];
    foreach ($users as $u) {
        if (!is_array($u) || !empty($u['deleted_at']) || !adminAccountsValidId($u['id'] ?? null)) continue;
        $meta = is_array($u['app_metadata'] ?? null) ? $u['app_metadata'] : [];
        $until = adminStatsTime($u['banned_until'] ?? null);
        $rows[] = [
            'id' => $u['id'],
            'email' => is_string($u['email'] ?? null) ? $u['email'] : '',
            'provider' => is_string($meta['provider'] ?? null) && $meta['provider'] !== '' ? strtolower($meta['provider']) : 'email',
            'createdAt' => adminStatsTime($u['created_at'] ?? null) ?? 0,
            'lastSignIn' => adminStatsTime($u['last_sign_in_at'] ?? null),
            'confirmed' => !empty($u['email_confirmed_at']) || !empty($u['confirmed_at']),
            'banned' => $until !== null && $until > $now,
            'pro' => accountProFromUser($u, $now),
            'addons' => (object)accountAddonsFromUser($u, $now),   // {key: until} of the tools sold apart
        ];
    }
    usort($rows, fn($a, $b) => $b['createdAt'] <=> $a['createdAt']);
    return $rows;
}

function adminAccountsList(): array {
    $fetched = adminStatsFetchUsers();
    if ($fetched === null) return ['ok' => false, 'code' => 'unavailable', 'error' => 'No se pudieron leer las cuentas. Revisa la conexión con Supabase y la clave de servicio.'];
    $rows = adminAccountsFromUsers($fetched[0], time());
    return ['ok' => true, 'total' => count($rows), 'truncated' => $fetched[1] || count($rows) > ADMIN_ACCOUNTS_LIST_MAX, 'accounts' => array_slice($rows, 0, ADMIN_ACCOUNTS_LIST_MAX),
        'passwords' => 'No se pueden mostrar: la plataforma guarda solo un hash.'];
}

/** The account must exist and its e-mail must match what the administrator typed/confirmed (so a stale or forged id deletes nothing). */
function adminAccountsLoad(string $id, string $email): array {
    if (!adminAccountsValidId($id)) return ['status' => 400, 'error' => 'Cuenta no válida.', 'user' => null];
    $r = hashcodAuthAdmin('GET', '/users/' . rawurlencode($id), null, 6);
    if ($r['status'] === 404) return ['status' => 404, 'error' => 'La cuenta ya no existe.', 'user' => null];
    if ($r['status'] !== 200 || !is_array($r['data'])) return ['status' => 503, 'error' => 'No se pudo leer la cuenta.', 'user' => null];
    $actual = strtolower(trim((string)($r['data']['email'] ?? '')));
    if ($actual === '' || !hash_equals($actual, strtolower(trim($email)))) return ['status' => 409, 'error' => 'El correo no coincide con la cuenta: actualiza la lista.', 'user' => null];
    return ['status' => 200, 'error' => '', 'user' => $r['data']];
}

function adminAccountsDelete(string $id, string $email): array {
    require_once __DIR__ . '/platform-auth-lib.php';
    $loaded = adminAccountsLoad($id, $email);
    if ($loaded['user'] === null) return ['ok' => false, 'status' => $loaded['status'], 'error' => $loaded['error']];
    $r = hashcodAuthAdmin('DELETE', '/users/' . rawurlencode($id), null, 8);
    if ($r['status'] < 200 || $r['status'] >= 300) return ['ok' => false, 'status' => 502, 'error' => 'Supabase no eliminó la cuenta. Inténtalo de nuevo.'];
    adminAccountsAudit('account-delete', $id, (string)($loaded['user']['email'] ?? ''));
    if (function_exists('l8CacheSet')) l8CacheSet(adminStatsCacheKey(), ['ok' => false], 1);   // the statistics must not keep counting it
    return ['ok' => true, 'status' => 200];
}
