<?php
declare(strict_types=1);
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/mldsa-access.php';   // mldsaOriginAllowed()
require_once __DIR__ . '/cedula-verify-lib.php';

// POST {cedula}: verifica una cédula dominicana para el pago de Hashcod Pro (EntryCheckout). Dígito verificador de la JCE
// y registro de contribuyentes de la DGII (cedula-verify-lib.php). Accesible antes de entrar, como el resto del pago; por
// eso se limita por IP. No guarda la cédula.
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');

$rate = securityRateAllowSliding('pro_cedula', 12, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas verificaciones. Espera un minuto.'], 429);
$day = securityRateAllowSliding('pro_cedula_day', 60, 86400);
if (empty($day['allowed'])) hcsJson(['ok' => false, 'error' => 'Has alcanzado el límite diario de verificaciones.'], 429);

$body = hcsBody();
hcsJson(['ok' => true] + cedulaVerify($body['cedula'] ?? null));
