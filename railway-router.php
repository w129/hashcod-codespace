<?php
/**
 * Railway public entry router.
 *
 * The full security router remains authoritative for APIs, admin routes,
 * downloads, unknown paths and all protected resources. The only exception here
 * is the public landing document, which must stay reachable even if a stale IP
 * reputation or ban record exists after migrating from Render to Railway.
 */

// Tokenized projects are served from their own isolated origin (<slug>.p.<domain>): answer them before ANY platform code
// runs, so no session, cookie or gate ever touches that origin (constancia-project-serve.php).
if (strtolower((string)preg_replace('/:\\d+$/', '', $_SERVER['HTTP_HOST'] ?? '')) === 'docs.p.hashcodcodespace.dev') {
    require_once __DIR__ . '/pdf-launch-public.php';
    pdfLaunchPublicServe();
    exit;
}
require_once __DIR__ . '/constancia-project-serve.php';
constanciaProjectHostServe();

$rawUri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$rawUri = is_string($rawUri) ? $rawUri : '/';
$uri = preg_replace('#^/(?:l8|l8-codespace)(?=/|$)#i', '', $rawUri);
if ($uri === '' || $uri === false) {
    $uri = '/';
}

$isRailway = trim((string)getenv('RAILWAY_ENVIRONMENT_ID')) !== '';
$isPublicLanding = in_array($uri, ['/', '/index.php', '/index.html'], true);

if ($isRailway && $isPublicLanding) {
    // Keep landing reachable through reputation changes without skipping CSP
    // or any other response header. The general router still gates all APIs.
    require_once __DIR__ . '/security.php';
    securityApplyHeaders();
    require_once __DIR__ . '/l8-html.php';
    l8_require_html_page('index.php', true);
}

require __DIR__ . '/router.php';
