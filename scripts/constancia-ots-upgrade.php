<?php
// Asks the OpenTimestamps calendars whether pending proofs are already in a Bitcoin block and stores the complete
// proofs (cron-friendly, e.g. every hour). Usage: php scripts/constancia-ots-upgrade.php [min-age-seconds=1800]
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../constancia-ots.php';
$pdo = constanciaDb();
$done = []; $pending = 0;
foreach (constanciaOtsPendingDue($pdo, (int)($argv[1] ?? 1800)) as $n) {
    try { $h = constanciaOtsUpgrade($pdo, $n); } catch (Throwable $e) { $h = null; error_log("ots upgrade $n: " . $e->getMessage()); }
    if ($h !== null) $done[$n] = $h; else $pending++;
    $pdo->prepare('UPDATE ots_proofs SET updated_at = ? WHERE number = ? AND status = \'pending\'')->execute([time(), $n]);
}
echo json_encode(['confirmed' => $done, 'stillPending' => $pending]), "\n";
