<?php
declare(strict_types=1);
/** Serves a registered app's APK by id (see app-installer-lib.php). Public: no account needed to install. */
require_once __DIR__ . '/app-installer-lib.php';

$id = (string)($_GET['app'] ?? '');
$app = appInstallerFind($id);

if ($app === null || !is_file($app['apkPath'])) {
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    echo "App no encontrada.\n";
    return;
}

if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) {
    http_response_code(405);
    header('Allow: GET, HEAD');
    return;
}

header('Content-Type: application/vnd.android.package-archive');
header('Content-Disposition: attachment; filename="' . addslashes($app['filename']) . '"');
header('Content-Length: ' . (string)filesize($app['apkPath']));
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-Content-Type-Options: nosniff');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') {
    readfile($app['apkPath']);
}
