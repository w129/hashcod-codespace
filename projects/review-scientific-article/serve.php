<?php
declare(strict_types=1);

$reqPath = parse_url((string)($_SERVER['REQUEST_URI'] ?? '/review-scientific-article'), PHP_URL_PATH) ?: '/review-scientific-article';

if ($reqPath === '/review-scientific-article/api/topt') {
    require_once __DIR__ . '/topt-gate.php';
    rsaToptHandleApi();
    return;
}

l8_html_headers();
$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$target = ($reqPath === '/review-scientific-article/access' || $reqPath === '/review-scientific-article/access/')
    ? __DIR__ . '/access.html'
    : __DIR__ . '/index.html';

if ($method === 'GET') {
    readfile($target);
} elseif ($method !== 'HEAD') {
    header('Allow: GET, HEAD, OPTIONS');
    http_response_code(405);
}
