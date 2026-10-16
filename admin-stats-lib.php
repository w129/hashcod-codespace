<?php
declare(strict_types=1);

// Real registration statistics for the administrator dashboard: only aggregates of the platform's accounts (Supabase Auth, read with the service key
// that lives in Railway and is used server-side only). No e-mail, id or any per-person field ever leaves this file.

const ADMIN_STATS_DAYS = 90;
const ADMIN_STATS_PAGE = 200;          // a page of users stays well under the 1 MB response cap of hashcodAuthAdmin()
const ADMIN_STATS_MAX_PAGES = 100;     // 20,000 accounts; more than that is reported as truncated instead of silently wrong
const ADMIN_STATS_CACHE_SECONDS = 60;

function adminStatsTimezone(): DateTimeZone {
    return new DateTimeZone('America/Santo_Domingo');
}

function adminStatsDay(?string $iso, DateTimeZone $tz): ?string {
    if (!is_string($iso) || $iso === '') return null;
    try { return (new DateTimeImmutable($iso))->setTimezone($tz)->format('Y-m-d'); } catch (Throwable $e) { return null; }
}

function adminStatsTime(?string $iso): ?int {
    if (!is_string($iso) || $iso === '') return null;
    $t = strtotime($iso);
    return $t === false ? null : $t;
}

/** Pure aggregation over GoTrue user objects. $now is injectable for tests. */
function adminUserStatsFromUsers(array $users, int $now, bool $truncated = false): array {
    $tz = adminStatsTimezone();
    $today = (new DateTimeImmutable('@' . $now))->setTimezone($tz)->setTime(0, 0);
    $dayKeys = [];
    for ($i = ADMIN_STATS_DAYS - 1; $i >= 0; $i--) $dayKeys[] = $today->modify("-$i day")->format('Y-m-d');
    $perDay = array_fill_keys($dayKeys, 0);
    $before = 0;                                   // accounts created before the first day of the window
    $first = $dayKeys[0];

    $total = 0; $confirmed = 0; $active7 = 0; $active30 = 0; $banned = 0;
    $providers = [];
    $new = ['today' => 0, 'd7' => 0, 'd30' => 0, 'prev7' => 0, 'prev30' => 0];

    foreach ($users as $u) {
        if (!is_array($u) || !empty($u['deleted_at'])) continue;
        $total++;
        $createdAt = adminStatsTime($u['created_at'] ?? null);
        $day = adminStatsDay($u['created_at'] ?? null, $tz);
        if ($day !== null) {
            if ($day < $first) $before++;
            elseif (isset($perDay[$day])) $perDay[$day]++;
        }
        if ($createdAt !== null) {
            $age = $now - $createdAt;
            if ($day === $dayKeys[ADMIN_STATS_DAYS - 1]) $new['today']++;
            if ($age >= 0 && $age < 7 * 86400) $new['d7']++;
            elseif ($age >= 7 * 86400 && $age < 14 * 86400) $new['prev7']++;
            if ($age >= 0 && $age < 30 * 86400) $new['d30']++;
            elseif ($age >= 30 * 86400 && $age < 60 * 86400) $new['prev30']++;
        }
        if (!empty($u['email_confirmed_at']) || !empty($u['confirmed_at'])) $confirmed++;
        $last = adminStatsTime($u['last_sign_in_at'] ?? null);
        if ($last !== null) {
            if ($now - $last < 7 * 86400) $active7++;
            if ($now - $last < 30 * 86400) $active30++;
        }
        $until = adminStatsTime($u['banned_until'] ?? null);
        if ($until !== null && $until > $now) $banned++;
        $meta = is_array($u['app_metadata'] ?? null) ? $u['app_metadata'] : [];
        $provider = is_string($meta['provider'] ?? null) && $meta['provider'] !== '' ? strtolower($meta['provider']) : 'email';
        $providers[$provider] = ($providers[$provider] ?? 0) + 1;
    }

    $daily = []; $running = $before;
    foreach ($perDay as $date => $n) { $running += $n; $daily[] = ['date' => $date, 'new' => $n, 'total' => $running]; }
    arsort($providers);

    return [
        'ok' => true,
        'source' => 'supabase',
        'generatedAt' => $now,
        'truncated' => $truncated,
        'total' => $total,
        'new' => $new,
        'confirmed' => $confirmed,
        'active7' => $active7,
        'active30' => $active30,
        'banned' => $banned,
        'providers' => $providers,
        'daily' => $daily,
    ];
}

/** Reads every page of accounts through the GoTrue admin API. Returns [users, truncated] or null when the service cannot be read. */
function adminStatsFetchUsers(): ?array {
    require_once __DIR__ . '/platform-auth-lib.php';
    if (hashcodAuthAdminKey() === '' || hashcodAuthConfig()['url'] === '') return null;
    $users = [];
    for ($page = 1; $page <= ADMIN_STATS_MAX_PAGES; $page++) {
        $r = hashcodAuthAdmin('GET', '/users?page=' . $page . '&per_page=' . ADMIN_STATS_PAGE, null, 8);
        if ($r['status'] !== 200 || !is_array($r['data']) || !is_array($r['data']['users'] ?? null)) return null;
        $batch = $r['data']['users'];
        foreach ($batch as $u) $users[] = $u;
        if (count($batch) < ADMIN_STATS_PAGE) return [$users, false];
    }
    return [$users, true];
}

function adminStatsCacheKey(): string {
    require_once __DIR__ . '/platform-auth-lib.php';
    return 'admin_user_stats_v1_' . substr(hash('sha256', hashcodAuthConfig()['url']), 0, 12);   // one cache entry per Supabase project
}

function adminUserStats(): array {
    $key = adminStatsCacheKey();
    $cached = function_exists('l8CacheGet') ? l8CacheGet($key) : null;
    if (is_array($cached) && ($cached['ok'] ?? false) === true) return $cached;
    $fetched = adminStatsFetchUsers();
    if ($fetched === null) return ['ok' => false, 'code' => 'unavailable', 'error' => 'No se pudieron leer las cuentas. Revisa la conexión con Supabase y la clave de servicio.'];
    $stats = adminUserStatsFromUsers($fetched[0], time(), $fetched[1]);
    if (function_exists('l8CacheSet')) l8CacheSet($key, $stats, ADMIN_STATS_CACHE_SECONDS);
    return $stats;
}
