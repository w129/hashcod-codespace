<?php
declare(strict_types=1);
/**
 * /api/speedtest — medir la velocidad de internet de la persona contra el servidor de la plataforma (docs/INTERNET_SPEED.md),
 * como fast.com con los servidores de Netflix:
 *   GET  ?ping=1          respuesta mínima, para la latencia.
 *   GET  ?bytes=N         N bytes aleatorios (incompresibles, sin caché, sin compresión), N ≤ 25 MB: la bajada.
 *   POST (cuerpo ≤ 16 MB) se lee y se descarta: la subida.
 * No se guarda nada: ni los bytes ni el resultado (el historial vive en el navegador de la persona).
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/mldsa-access.php';

const SPEEDTEST_MAX_DOWN = 25 * 1024 * 1024;
const SPEEDTEST_MAX_UP = 16 * 1024 * 1024;

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Método no permitido.'], 405);
if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
// Una medición completa son ~4 pings, hasta 4 bajadas y 2 subidas: 40 peticiones por minuto dan para varias seguidas, no para abusar.
$rate = securityRateAllowSliding('speedtest', 40, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas mediciones seguidas. Espera un minuto.'], 429);

if ($method === 'POST') {
    $in = fopen('php://input', 'rb');
    $bytes = 0;
    while ($in && !feof($in) && $bytes <= SPEEDTEST_MAX_UP) {
        $chunk = fread($in, 262144);
        if ($chunk === false || $chunk === '') break;
        $bytes += strlen($chunk);
    }
    if ($in) fclose($in);
    if ($bytes > SPEEDTEST_MAX_UP) hcsJson(['ok' => false, 'error' => 'La muestra de subida es demasiado grande.'], 413);
    hcsJson(['ok' => true, 'bytes' => $bytes]);
}

if (isset($_GET['ping'])) hcsJson(['ok' => true, 't' => (int)floor(microtime(true) * 1000)]);

$bytes = (int)($_GET['bytes'] ?? 1048576);
if ($bytes < 1 || $bytes > SPEEDTEST_MAX_DOWN) hcsJson(['ok' => false, 'error' => 'Tamaño de muestra no válido (máximo 25 MB).'], 422);

@set_time_limit(120);
while (ob_get_level() > 0) ob_end_clean();
header('Content-Type: application/octet-stream');
header('Content-Length: ' . $bytes);
// «identity»: ni Caddy ni nadie la comprime (los bytes ya son aleatorios), y sin caché: cada medición viaja entera.
header('Content-Encoding: identity');
header('Cache-Control: no-store, no-transform, max-age=0');
header('X-Content-Type-Options: nosniff');
header('X-Accel-Buffering: no');
$left = $bytes;
while ($left > 0 && !connection_aborted()) {
    $n = min($left, 262144);
    echo random_bytes($n);
    flush();
    $left -= $n;
}
exit;
