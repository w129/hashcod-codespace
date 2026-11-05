<?php
declare(strict_types=1);
/**
 * Admin summary for Negocio > Constancias > Resumen, plus a light daily counter of public verifications.
 * The counter stores only (day, kind, count): no IP, no constancia number, no user agent.
 */
require_once __DIR__ . '/constancia-lib.php';

const CONSTANCIA_HIT_KINDS = ['verify_page' => 'Página /verify', 'batch_page' => 'Página Verificar lote', 'batch_api' => 'API por lotes (constancias)', 'manifest_page' => 'Página Comprobar credencial de contenido'];

function constanciaHitsSchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS public_hits (day TEXT NOT NULL, kind TEXT NOT NULL, count BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (day, kind))');
    $done[spl_object_id($pdo)] = true;
}

/** Counts public verifications; never throws (a counter must not break a verification). */
function constanciaCountHit(string $kind, int $n = 1): void {
    if (!isset(CONSTANCIA_HIT_KINDS[$kind]) || $n < 1) return;
    // A sealing transaction can hold the SQLite write lock while it waits for the TSA: a public page must never wait
    // for a counter, so this write gives up after 250 ms (the hit is simply not counted).
    try {
        $pdo = constanciaDb();
        if (!constanciaIsPg($pdo)) $pdo->exec('PRAGMA busy_timeout=250');
        constanciaHitsSchema($pdo);
        $pdo->prepare('INSERT INTO public_hits (day, kind, count) VALUES (?, ?, ?) ON CONFLICT (day, kind) DO UPDATE SET count = public_hits.count + excluded.count')
            ->execute([gmdate('Y-m-d'), $kind, $n]);
    } catch (Throwable $e) { error_log('constancia hits: ' . $e->getMessage()); }
}

/** Everything the Resumen tab draws. Months and days are UTC; empty buckets are included so charts keep their scale. */
function constanciaMetricsSummary(PDO $pdo, ?int $now = null): array {
    $now ??= time();
    constanciaHitsSchema($pdo);
    // Issued per month (last 12 months, oldest first)
    $months = [];
    $cursor = (new DateTimeImmutable('@' . $now))->modify('first day of this month')->setTime(0, 0);
    for ($i = 11; $i >= 0; $i--) $months[$cursor->modify("-$i months")->format('Y-m')] = 0;
    $from = (new DateTimeImmutable(array_key_first($months) . '-01 00:00:00', new DateTimeZone('UTC')))->getTimestamp();
    $st = $pdo->prepare('SELECT created_at FROM constancias WHERE created_at >= ?');
    $st->execute([$from]);
    foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $at) { $key = gmdate('Y-m', (int)$at); if (isset($months[$key])) $months[$key]++; }

    $total = (int)$pdo->query('SELECT COUNT(*) FROM constancias')->fetchColumn();
    $revoked = (int)$pdo->query("SELECT COUNT(*) FROM constancias WHERE status = 'revocada'")->fetchColumn();
    $aiUsed = (int)$pdo->query("SELECT COUNT(*) FROM constancias WHERE ai_use <> 'none'")->fetchColumn();
    $aiProvenance = (int)$pdo->query("SELECT COUNT(*) FROM constancias WHERE credential_json LIKE '%\"aiProvenance%'")->fetchColumn();

    // Public verifications per day (last 30 days)
    $days = [];
    for ($i = 29; $i >= 0; $i--) $days[gmdate('Y-m-d', $now - $i * 86400)] = array_fill_keys(array_keys(CONSTANCIA_HIT_KINDS), 0);
    $st = $pdo->prepare('SELECT day, kind, count FROM public_hits WHERE day >= ?');
    $st->execute([array_key_first($days)]);
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) if (isset($days[$r['day']][$r['kind']])) $days[$r['day']][$r['kind']] = (int)$r['count'];

    // Webhook deliveries (last 30 days) — the table exists once the first webhook is registered
    $deliveries = ['delivered' => 0, 'failed' => 0, 'pending' => 0];
    try {
        $st = $pdo->prepare("SELECT state, COUNT(*) AS n FROM webhook_deliveries WHERE created_at >= ? AND event <> 'ping' GROUP BY state");
        $st->execute([$now - 30 * 86400]);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) if (isset($deliveries[$r['state']])) $deliveries[$r['state']] = (int)$r['n'];
    } catch (Throwable) { /* no webhooks yet */ }

    return ['ok' => true, 'generatedAt' => gmdate('Y-m-d\TH:i:s\Z', $now),
        'constancias' => ['total' => $total, 'vigentes' => $total - $revoked, 'revoked' => $revoked, 'aiUsed' => $aiUsed, 'aiProvenance' => $aiProvenance,
            'perMonth' => array_map(fn($k, $v) => ['month' => $k, 'count' => $v], array_keys($months), $months)],
        'verifications' => ['kinds' => CONSTANCIA_HIT_KINDS,
            'perDay' => array_map(fn($k, $v) => ['day' => $k] + $v + ['total' => array_sum($v)], array_keys($days), $days)],
        'webhooks' => $deliveries];
}
