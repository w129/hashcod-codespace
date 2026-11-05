<?php
// Anchors on OpenTimestamps every constancia that has no proof yet (backfill; safe to re-run, cron-friendly).
// Usage: php scripts/constancia-ots-stamp.php      (uses HASHCOD_OTS_CALENDARS or the public default calendars)
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../constancia-ots.php';
if (trim((string)getenv('HASHCOD_OTS_CALENDARS')) === '') putenv('HASHCOD_OTS_CALENDARS=' . implode(',', CONSTANCIA_OTS_DEFAULT_CALENDARS));
$pdo = constanciaDb();
constanciaOtsSchema($pdo);
$done = 0;
foreach ($pdo->query('SELECT c.number FROM constancias c LEFT JOIN ots_proofs o ON o.number = c.number WHERE o.number IS NULL ORDER BY c.number LIMIT 200')->fetchAll(PDO::FETCH_COLUMN) as $n) {
    if (constanciaOtsStamp($pdo, $n) > 0) $done++;
}
echo json_encode(['stamped' => $done]), "\n";
