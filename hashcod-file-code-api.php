<?php
declare(strict_types=1);
/**
 * /api/hashcod-file-code — POST {action:"issue"} → {code}: a new platform-generated file code, never issued
 * before (see hashcod-file-code-lib.php). Same access as Files uploads (platformPeriodGuard(true)).
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/hashcod-file-code-lib.php';

if (strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET')) !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
platformPeriodGuard(true);
$body = hcsBody();
if (($body['action'] ?? '') !== 'issue') hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
$rate = securityRateAllowSliding('hashcod_file_code_issue', 120, 600);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados códigos seguidos. Espera unos minutos.'], 429);
$code = hfcIssue();
if ($code === '') hcsJson(['ok' => false, 'error' => 'No se pudo generar el código. Intenta de nuevo.'], 503);
hcsJson(['ok' => true, 'code' => $code]);
