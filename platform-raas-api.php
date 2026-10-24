<?php
declare(strict_types=1);
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-raas-lib.php';

// GET: current month's RaaS summary for this visitor (EntryCheckout's RaaS tab, the activity graph's
// breakdown). POST {button}: records one billable Toolbook click, for a button in raasButtons() only.
$method = (string)($_SERVER['REQUEST_METHOD'] ?? '');
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');

$rate = securityRateAllowSliding('platform_raas_' . strtolower($method), $method === 'POST' ? 60 : 30, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);

$visitorId = platformVisitorId();

if ($method === 'GET') {
    hcsJson(['ok' => true] + raasRead($visitorId));
}

$body = hcsBody();
$button = is_string($body['button'] ?? null) ? $body['button'] : '';
if (!isset(raasButtons()[$button])) hcsJson(['ok' => false, 'error' => 'Botón no facturable.'], 400);

hcsJson(['ok' => true] + raasRecordClick($visitorId, $button));
