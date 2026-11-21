<?php
// Serve the official FigCraft editor for any active platform period.
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/drawdb-app.php';

platformPeriodGuard(false);
if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) {
    http_response_code(405);
    header('Allow: GET, HEAD');
    return;
}
if ($uri === '/figcraft') {
    header('Location: /figcraft/', true, 302);
    return;
}

$relative = substr($uri, strlen('/figcraft/'));
$root = realpath(__DIR__ . '/figcraft');
if ($root === false || !is_file($root . '/index.html')) {
    http_response_code(503);
    header('Cache-Control: no-store');
    echo 'El editor FigCraft no está disponible.';
    return;
}
$path = realpath($root . DIRECTORY_SEPARATOR . ($relative === '' ? 'index.html' : $relative));
if ($path === false || !is_file($path) || !str_starts_with($path, $root . DIRECTORY_SEPARATOR)
    || str_starts_with(basename($path), '.')) {
    http_response_code(404);
    return;
}
drawdbSendFile($path, $uri);
