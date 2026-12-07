<?php

l8_html_headers();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'GET') {
    readfile(__DIR__ . '/index.html');
} elseif ($method !== 'HEAD') {
    header('Allow: GET, HEAD, OPTIONS');
    http_response_code(405);
}
