<?php
declare(strict_types=1);

// Administrator view of sign-ins: how many times each account has entered and when. The platform records every credential sign-in in the account's own
// `app_metadata.hashcod_logins` (counter + last 30 entries, see hashcodAuthRecordLogin), so the history is durable and needs no extra table.
// Counting began when that was deployed; for older accounts Supabase only knows their last sign-in, which is shown as such.

require_once __DIR__ . '/admin-stats-lib.php';

const ADMIN_SESSIONS_RECENT = 10;       // dates listed per account
const ADMIN_SESSIONS_FEED = 100;        // newest sign-ins across all accounts

function adminSessionsEntries(array $meta): array {
    $logins = is_array($meta['hashcod_logins'] ?? null) ? $meta['hashcod_logins'] : [];
    $t = is_array($logins['t'] ?? null) ? $logins['t'] : [];
    $out = [];
    foreach ($t as $e) if (is_array($e) && is_int($e[0] ?? null) && $e[0] > 0 && in_array($e[1] ?? null, ['e', 'g'], true)) $out[] = ['at' => $e[0], 'method' => $e[1] === 'g' ? 'github' : 'email'];
    usort($out, fn($a, $b) => $b['at'] <=> $a['at']);
    return $out;
}

/** Pure aggregation over GoTrue user objects ($now injectable). */
function adminSessionsFromUsers(array $users, int $now): array {
    $tz = adminStatsTimezone();
    $today = (new DateTimeImmutable('@' . $now))->setTimezone($tz)->format('Y-m-d');
    $accounts = []; $feed = [];
    $sum = ['today' => 0, 'd7' => 0, 'd30' => 0, 'recorded' => 0, 'accountsEntered7' => 0, 'accountsTracked' => 0];
    $since = null;
    foreach ($users as $u) {
        if (!is_array($u) || !empty($u['deleted_at']) || !is_string($u['email'] ?? null)) continue;
        $meta = is_array($u['app_metadata'] ?? null) ? $u['app_metadata'] : [];
        $entries = adminSessionsEntries($meta);
        $logins = is_array($meta['hashcod_logins'] ?? null) ? $meta['hashcod_logins'] : [];
        $count = is_int($logins['n'] ?? null) && $logins['n'] > 0 ? $logins['n'] : 0;
        $last = adminStatsTime($u['last_sign_in_at'] ?? null);
        $latest = $entries[0]['at'] ?? null;
        if ($count > 0) { $sum['accountsTracked']++; $sum['recorded'] += $count; }
        $touched7 = false;
        foreach ($entries as $e) {
            if ($now - $e['at'] < 7 * 86400) { $sum['d7']++; $touched7 = true; }
            if ($now - $e['at'] < 30 * 86400) $sum['d30']++;
            if ((new DateTimeImmutable('@' . $e['at']))->setTimezone($tz)->format('Y-m-d') === $today) $sum['today']++;
            $since = $since === null ? $e['at'] : min($since, $e['at']);
            $feed[] = ['at' => $e['at'], 'email' => $u['email'], 'method' => $e['method']];
        }
        if ($touched7) $sum['accountsEntered7']++;
        $accounts[] = [
            'email' => $u['email'],
            'provider' => is_string($meta['provider'] ?? null) && $meta['provider'] !== '' ? strtolower($meta['provider']) : 'email',
            'count' => $count,
            'lastSignIn' => max($latest ?? 0, $last ?? 0) ?: null,
            'recorded' => $count > 0,                          // false: only Supabase's single "last sign-in" is known (the account predates the history)
            'recent' => array_slice($entries, 0, ADMIN_SESSIONS_RECENT),
        ];
    }
    usort($accounts, fn($a, $b) => ($b['lastSignIn'] ?? 0) <=> ($a['lastSignIn'] ?? 0));
    usort($feed, fn($a, $b) => $b['at'] <=> $a['at']);
    return ['ok' => true, 'generatedAt' => $now, 'trackingSince' => $since, 'summary' => $sum, 'accounts' => $accounts, 'feed' => array_slice($feed, 0, ADMIN_SESSIONS_FEED)];
}

function adminSessionsReport(): array {
    $fetched = adminStatsFetchUsers();
    if ($fetched === null) return ['ok' => false, 'code' => 'unavailable', 'error' => 'No se pudieron leer las cuentas. Revisa la conexión con Supabase y la clave de servicio.'];
    return adminSessionsFromUsers($fetched[0], time()) + ['truncated' => $fetched[1]];
}
