<?php
declare(strict_types=1);
/**
 * /api/platform-peak — la tarjeta «Horas pico» de la pantalla principal (platform-peak-lib.php, docs/PEAK_HOURS.md). Solo lectura:
 * GET devuelve las filas ERDT, TBU, HUM y Database con las 48 medias horas de hoy y el estado de ahora (pausa, lenta, aviso o libre).
 * HUM y Database salen de la bitácora del mismo dueño que /api/platform-journal (la cuenta con sesión o este navegador).
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-peak-lib.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') hcsJson(['ok' => false, 'error' => 'Las horas pico solo se leen.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
$rate = securityRateAllowSliding('platform_peak', 40, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);
try {
    hcsJson(['ok' => true, 'enforced' => getenv('HASHCOD_PEAK_OFF') !== '1'] + peakReport(pjOwner()));
} catch (RuntimeException $e) {
    error_log('[peak] ' . $e->getMessage());
    hcsJson(['ok' => false, 'error' => 'Las horas pico no están disponibles ahora. Intenta de nuevo.'], 503);
}
