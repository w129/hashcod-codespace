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

// El límite de gasto del mes (el teclado bajo Horas pico): de la cuenta con sesión, o de este navegador.
$owner = raasBudgetOwner();

if ($method === 'GET') {
    $summary = raasReadMany($buckets);
    hcsJson(['ok' => true] + $summary + ['budget' => raasBudgetView($owner, $summary)]);
}

$body = hcsBody();
// POST {budget: número|null, avatar?: 'original'|'mujer'}: guarda el límite (null lo quita) y/o la cara del teclado.
if (array_key_exists('budget', $body) || array_key_exists('avatar', $body)) {
    $limit = !array_key_exists('budget', $body) ? false : $body['budget'];
    if ($limit !== false && $limit !== null && !is_int($limit) && !is_float($limit)) hcsJson(['ok' => false, 'error' => 'Escribe una cantidad.'], 400);
    $avatar = $body['avatar'] ?? null;
    if ($avatar !== null && !is_string($avatar)) hcsJson(['ok' => false, 'error' => 'Esa cara no existe.'], 400);
    try { raasBudgetSet($owner, $limit === false || $limit === null ? $limit : (float)$limit, $avatar); }
    catch (InvalidArgumentException $e) { hcsJson(['ok' => false, 'error' => $e->getMessage()], 400); }
    catch (Throwable $e) { error_log('[raas-budget] ' . get_class($e)); hcsJson(['ok' => false, 'error' => 'No se pudo guardar. Inténtalo de nuevo.'], 503); }
    $summary = raasReadMany($buckets);
    hcsJson(['ok' => true] + $summary + ['budget' => raasBudgetView($owner, $summary)]);
}

$button = is_string($body['button'] ?? null) ? $body['button'] : '';
if (!isset(raasButtons()[$button]) || in_array($button, raasServerOnly(), true)) hcsJson(['ok' => false, 'error' => 'Botón no facturable.'], 400);

// TBU peak pause: no tool opens, so nothing is charged (the main screen does not let it open either; platform-peak-lib.php).
require_once __DIR__ . '/platform-peak-lib.php';
if (getenv('HASHCOD_PEAK_OFF') !== '1' && peakState()['mode'] === 'pause') hcsJson(['ok' => false, 'code' => 'peak_pause', 'error' => 'Hora pico (TBU): las herramientas están en pausa.'], 403);
// Límite de gasto: lo que pasaría del tope que la cuenta guardó no se cobra (el navegador tampoco lo abre, lib/budget-gate.js).
if (!raasBudgetAllows($buckets, $owner, $button)) {
    $summary = raasReadMany($buckets);
    $view = raasBudgetView($owner, $summary);
    hcsJson(['ok' => false, 'code' => 'raas_budget', 'error' => 'Llegaste a tu límite de gasto del mes (US$' . number_format((float)$view['limit'], 2) . '). Súbelo en «Tu límite» para seguir.', 'budget' => $view] + $summary, 402);
}
raasRecordClick($visitorId, $button);
$summary = raasReadMany($buckets);
// Bitácora diaria: cada cobro RaaS queda anotado con su importe, encadenado y sin poder borrarse (platform-journal-lib.php).
try {
    require_once __DIR__ . '/platform-journal-lib.php';
    pjAppend(pjOwner(), 'raas', ($button === 'm-skills' ? 'Usó ' : 'Abrió ') . raasButtons()[$button], raasPrice($button));
} catch (Throwable $e) { error_log('[journal] raas: ' . get_class($e)); }
hcsJson(['ok' => true] + $summary + ['budget' => raasBudgetView($owner, $summary)]);
