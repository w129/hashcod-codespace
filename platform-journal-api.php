<?php
declare(strict_types=1);
/**
 * /api/platform-journal — la bitácora diaria (platform-journal-lib.php, docs/JOURNAL.md). Solo lectura: GET devuelve los días
 * con lo que se hizo, el total RaaS del mes y si la cadena está íntegra. No hay forma de editar ni de borrar registros: se añaden
 * solos al entrar (platform-visits-api.php), al abrir una herramienta del Toolbook (platform-raas-api.php) y al subir a Files.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-journal-lib.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') hcsJson(['ok' => false, 'error' => 'La bitácora solo se lee: no se puede modificar ni borrar.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
$rate = securityRateAllowSliding('platform_journal', 40, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);
try {
    hcsJson(['ok' => true] + pjSummary(pjOwner()));
} catch (RuntimeException $e) {
    error_log('[journal] ' . $e->getMessage());
    hcsJson(['ok' => false, 'error' => 'La bitácora no está disponible ahora. Intenta de nuevo.'], 503);
}
