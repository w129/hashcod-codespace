<?php
declare(strict_types=1);
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-visits-lib.php';

// Records that the browser entered the platform just now, and returns the visitor's full daily history
// so the activity graph below the calendar always reflects what actually happened, never a placeholder.
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');

$rate = securityRateAllowSliding('platform_visits_record', 30, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);

$visitorId = platformVisitorId();
$days = platformVisitRecord($visitorId);
// Bitácora diaria: la entrada del día, una sola vez (platform-journal-lib.php). Si falla, la actividad sigue funcionando.
try {
    require_once __DIR__ . '/platform-journal-lib.php';
    $journalDay = gmdate('Y-m-d');
    pjAppend(pjOwner(), 'visit', 'Entró a Hashcod Codespace', 0.0, 'visit|' . $journalDay);
} catch (Throwable $e) { error_log('[journal] visita: ' . get_class($e)); }

$entries = [];
foreach ($days as $date => $count) {
    if (!is_string($date) || !preg_match('/^\d{4}-\d{2}-\d{2}$/D', $date)) continue;
    $entries[] = ['date' => $date, 'count' => (int)$count];
}
hcsJson(['ok' => true, 'entries' => $entries]);
