<?php
declare(strict_types=1);

$reqPath = parse_url((string)($_SERVER['REQUEST_URI'] ?? '/review-scientific-article'), PHP_URL_PATH) ?: '/review-scientific-article';

if ($reqPath === '/review-scientific-article/api/topt') {
    require_once __DIR__ . '/topt-gate.php';
    rsaToptHandleApi();
    return;
}

if ($reqPath === '/review-scientific-article/api/research') {
    require_once __DIR__ . '/research-api.php';
    rsaResearchHandleApi();
    return;
}

if ($reqPath === '/review-scientific-article/api/ai-key') {
    require_once __DIR__ . '/research-api.php';
    rsaAiKeyHandleApi();
    return;
}

if ($reqPath === '/review-scientific-article/dashboard' || $reqPath === '/review-scientific-article/dashboard/') {
    require_once __DIR__ . '/topt-gate.php';
    if (!rsaToptAuthorized()) {
        header('Location: /review-scientific-article/access', true, 302);
        header('Cache-Control: no-store, private');
        return;
    }
    l8_html_headers();
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if ($method === 'GET') {
        readfile(__DIR__ . '/dashboard.html');
    } elseif ($method !== 'HEAD') {
        header('Allow: GET, HEAD, OPTIONS');
        http_response_code(405);
    }
    return;
}

if ($reqPath === '/review-scientific-article/access' || $reqPath === '/review-scientific-article/access/') {
    require_once __DIR__ . '/topt-gate.php';
    if (rsaToptAuthorized()) {
        header('Location: /review-scientific-article/dashboard', true, 302);
        header('Cache-Control: no-store, private');
        return;
    }
    l8_html_headers();
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if ($method === 'GET') {
        readfile(__DIR__ . '/access.html');
    } elseif ($method !== 'HEAD') {
        header('Allow: GET, HEAD, OPTIONS');
        http_response_code(405);
    }
    return;
}

l8_html_headers();
$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$target = __DIR__ . '/index.html';

if ($method === 'GET') {
    readfile($target);
} elseif ($method !== 'HEAD') {
    header('Allow: GET, HEAD, OPTIONS');
    http_response_code(405);
}
