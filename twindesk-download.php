<?php
declare(strict_types=1);
/**
 * Serves the committed TwinDesk Android APK (see twindesk-android/dist/). A debug-signed build,
 * not a Play release: the signing cert's SHA-256 is what .well-known/assetlinks.json advertises
 * (see constancia.php-style public routes and router.php), so rebuilding this APK with a different
 * keystore would break the App Link verification until assetlinks.json is updated to match.
 */
$apkPath = __DIR__ . '/twindesk-android/dist/twindesk-debug.apk';

if (!is_file($apkPath)) {
    http_response_code(503);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    echo "La app de TwinDesk para Android no está disponible en este servidor.\n";
    return;
}

if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) {
    http_response_code(405);
    header('Allow: GET, HEAD');
    return;
}

header('Content-Type: application/vnd.android.package-archive');
header('Content-Disposition: attachment; filename="TwinDesk.apk"');
header('Content-Length: ' . (string)filesize($apkPath));
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-Content-Type-Options: nosniff');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') {
    readfile($apkPath);
}
