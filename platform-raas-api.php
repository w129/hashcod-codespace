<?php
declare(strict_types=1);
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-raas-lib.php';

// GET: current month's RaaS summary for this visitor (EntryCheckout's RaaS tab, the activity graph's
// breakdown). POST {button}: records one billable tool open (Toolbook or the main toolbar), for a key in raasCatalog() only,
// at that tool's price, and writes it in the daily journal (platform-journal-lib.php).
$method = (string)($_SERVER['REQUEST_METHOD'] ?? '');
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');

$rate = securityRateAllowSliding('platform_raas_' . strtolower($method), $method === 'POST' ? 60 : 30, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);

$visitorId = platformVisitorId();
// This browser's uses plus what the server charged to the signed-in account (Jupyter MFA entries, PSOT certificates).
$buckets = array_merge([$visitorId], raasSessionBuckets());

if ($method === 'GET') {
    hcsJson(['ok' => true] + raasReadMany($buckets));
}

$body = hcsBody();
$button = is_string($body['button'] ?? null) ? $body['button'] : '';
if (!isset(raasButtons()[$button]) || in_array($button, raasServerOnly(), true)) hcsJson(['ok' => false, 'error' => 'Botón no facturable.'], 400);

// TBU peak pause: no tool opens, so nothing is charged (the main screen does not let it open either; platform-peak-lib.php).
require_once __DIR__ . '/platform-peak-lib.php';
if (getenv('HASHCOD_PEAK_OFF') !== '1' && peakState()['mode'] === 'pause') hcsJson(['ok' => false, 'code' => 'peak_pause', 'error' => 'Hora pico (TBU): las herramientas están en pausa.'], 403);
raasRecordClick($visitorId, $button);
$summary = raasReadMany($buckets);
// Bitácora diaria: cada cobro RaaS queda anotado con su importe, encadenado y sin poder borrarse (platform-journal-lib.php).
try {
    require_once __DIR__ . '/platform-journal-lib.php';
    pjAppend(pjOwner(), 'raas', ($button === 'm-skills' ? 'Usó ' : 'Abrió ') . raasButtons()[$button], raasPrice($button));
} catch (Throwable $e) { error_log('[journal] raas: ' . get_class($e)); }
hcsJson(['ok' => true] + $summary);
