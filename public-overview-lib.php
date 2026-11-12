<?php
declare(strict_types=1);

/**
 * GET /api/public/overview: the live figures of the platform's first page (Landing.jsx), for anyone, before signing in.
 *
 * Aggregates only. No e-mail, name, account id, DNI, asset name or holder ever leaves: the activity ribbon shows a constancia's
 * public number, its kind of work and how long ago it was sealed — the same facts its public verification page already shows —
 * and only for constancias whose holder chose «public». Every figure that cannot be read is null, never invented; the page then
 * leaves it out. One shared cache entry (2 minutes) for every visitor and replica: the sources are read at most once per window.
 */

const PUBLIC_OVERVIEW_CACHE = 120;

/** Each source on its own: one that fails leaves its figures null and the others intact. */
function publicOverviewCollect(): array {
    $out = ['generatedAt' => time(), 'accounts' => null, 'accountsNew30' => null, 'constancias' => null, 'constanciasAi' => null, 'constanciasBitcoin' => null,
        'servers' => null, 'serversOnline' => null, 'platforms' => null, 'activity' => []];
    try {
        require_once __DIR__ . '/constancia-lib.php';
        require_once __DIR__ . '/constancia-home-page.php';
        $pdo = constanciaDb();
        $c = constanciaHomeCounts($pdo);
        $out['constancias'] = (int)$c['total']; $out['constanciasAi'] = (int)$c['ai']; $out['constanciasBitcoin'] = (int)$c['bitcoin'];
        $rows = $pdo->query("SELECT number, asset_type, ai_use, created_at FROM constancias WHERE visibility = 'public' AND status = 'vigente' ORDER BY created_at DESC LIMIT 14")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($rows as $r) {
            if (!preg_match('/^HC-\d{4}-\d{6}$/', (string)$r['number'])) continue;
            $type = strtolower((string)$r['asset_type']);
            $out['activity'][] = ['number' => $r['number'], 'kind' => mb_strtolower(CONSTANCIA_ASSET_TYPES[$type] ?? 'obra'), 'ai' => in_array($r['ai_use'], ['assisted', 'generated'], true), 'at' => (int)$r['created_at']];
        }
    } catch (Throwable $e) { error_log('[public-overview] constancias unavailable'); }
    try {
        require_once __DIR__ . '/admin-dokploy-lib.php';
        $out['platforms'] = (int)(dokployRows('SELECT COUNT(*) AS n FROM admin_dokploy_apps')[0]['n'] ?? 0);
    } catch (Throwable $e) { /* no platforms table yet */ }
    try {
        require_once __DIR__ . '/hashcod-nodes-lib.php';
        $nodes = array_filter(hnodesAll(), static fn($n) => ($n['status'] ?? '') === 'active');
        $out['servers'] = count($nodes);
        $out['serversOnline'] = count(array_filter($nodes, static function ($n) { $seen = hnodesGet('seen:' . $n['id']) ?? []; return (int)($seen['at'] ?? 0) > time() - HNODES_ONLINE_SECONDS; }));
    } catch (Throwable $e) { error_log('[public-overview] servers unavailable'); }
    try {
        require_once __DIR__ . '/admin-stats-lib.php';
        $stats = adminUserStats();   // cached by itself; aggregates only
        if (!empty($stats['ok'])) { $out['accounts'] = (int)($stats['total'] ?? 0); $out['accountsNew30'] = isset($stats['new']['d30']) ? (int)$stats['new']['d30'] : null; }
    } catch (Throwable $e) { error_log('[public-overview] accounts unavailable'); }
    return $out;
}

function publicOverview(): array {
    $key = 'public_overview_v1_' . substr(hash('sha256', (string)(getenv('HASHCOD_SEAL_DB') ?: getenv('HASHCOD_STATE_DATABASE_URL') ?: getenv('DATABASE_URL') ?: 'default')), 0, 12);   // one entry per database
    $cached = function_exists('l8CacheGet') ? l8CacheGet($key) : null;
    if (is_array($cached) && isset($cached['generatedAt']) && $cached['generatedAt'] > time() - PUBLIC_OVERVIEW_CACHE) return $cached;
    $fresh = publicOverviewCollect();
    if (function_exists('l8CacheSet')) l8CacheSet($key, $fresh, PUBLIC_OVERVIEW_CACHE);
    return $fresh;
}

function publicOverviewApi(): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: public, max-age=60');
    header('X-Content-Type-Options: nosniff');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') { http_response_code(405); echo '{"ok":false}'; return; }
    if (function_exists('securityRateAllowSliding')) {
        $rate = securityRateAllowSliding('public_overview', 60, 60);
        if (empty($rate['allowed'])) { http_response_code(429); header('Retry-After: 30'); echo '{"ok":false}'; return; }
    }
    echo json_encode(['ok' => true] + publicOverview(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}
