<?php
declare(strict_types=1);
/**
 * Self-scheduled maintenance, so no external cron is needed: at most once an hour, on a normal constancia API
 * request, the server (after sending the response) confirms pending OpenTimestamps proofs, anchors constancias that
 * have no proof yet (older ones included) and delivers due webhook retries. The hourly slot is claimed atomically in
 * the constancia database, so concurrent requests never run it twice. The cron scripts keep working as well.
 */
require_once __DIR__ . '/constancia-lib.php';

const CONSTANCIA_MAINTENANCE_EVERY = 3600;

function constanciaMaintenanceClaim(PDO $pdo, ?int $now = null): bool {
    $now ??= time();
    $pdo->exec('CREATE TABLE IF NOT EXISTS maintenance_runs (name TEXT PRIMARY KEY, at BIGINT NOT NULL)');
    $st = $pdo->prepare("SELECT at FROM maintenance_runs WHERE name = 'hourly'");
    $st->execute();
    $last = $st->fetchColumn();
    if ($last === false) {
        try { $pdo->prepare("INSERT INTO maintenance_runs (name, at) VALUES ('hourly', ?)")->execute([$now]); return true; }
        catch (Throwable) { return false; }   // another request inserted it first
    }
    if ($now - (int)$last < CONSTANCIA_MAINTENANCE_EVERY) return false;
    $claim = $pdo->prepare("UPDATE maintenance_runs SET at = ? WHERE name = 'hourly' AND at = ?");
    $claim->execute([$now, $last]);
    return $claim->rowCount() === 1;
}

/** The work itself (bounded so one run stays short). Returns a summary. */
function constanciaMaintenanceRun(PDO $pdo): array {
    $out = ['otsConfirmed' => 0, 'otsStamped' => 0, 'webhooks' => null];
    require_once __DIR__ . '/constancia-ots.php';
    foreach (constanciaOtsPendingDue($pdo, 1800, 50) as $n) {
        try { if (constanciaOtsUpgrade($pdo, $n) !== null) $out['otsConfirmed']++; } catch (Throwable $e) { error_log("maintenance ots upgrade $n: " . $e->getMessage()); }
        $pdo->prepare("UPDATE ots_proofs SET updated_at = ? WHERE number = ? AND status = 'pending'")->execute([time(), $n]);
    }
    if (constanciaOtsCalendars()) {
        $missing = $pdo->query('SELECT c.number FROM constancias c LEFT JOIN ots_proofs o ON o.number = c.number WHERE o.number IS NULL ORDER BY c.number LIMIT 20')->fetchAll(PDO::FETCH_COLUMN);
        foreach ($missing as $n) { try { if (constanciaOtsStamp($pdo, $n) > 0) $out['otsStamped']++; } catch (Throwable $e) { error_log("maintenance ots stamp $n: " . $e->getMessage()); } }
    }
    require_once __DIR__ . '/constancia-webhooks.php';
    try { $out['webhooks'] = constanciaWebhookDeliverDue($pdo, 20); } catch (Throwable $e) { error_log('maintenance webhooks: ' . $e->getMessage()); }
    return $out;
}

/** Called at the start of constancia API requests: claims the hourly slot and runs after the response. */
function constanciaMaintenanceTick(): void {
    if (PHP_SAPI === 'cli' || getenv('HASHCOD_MAINTENANCE') === 'off') return;
    try {
        if (!constanciaMaintenanceClaim(constanciaDb())) return;
        if (!function_exists('hashcodAfter')) require_once __DIR__ . '/backend-runtime.php';
        hashcodAfter(function () {
            try { constanciaMaintenanceRun(constanciaDb()); } catch (Throwable $e) { error_log('constancia maintenance: ' . $e->getMessage()); }
        });
    } catch (Throwable $e) { error_log('constancia maintenance claim: ' . $e->getMessage()); }
}
