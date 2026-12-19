<?php
// The part of api.php that reaches pdf-extract.php, for tests/test_pdf_extract_gateway.php: the real pdfExtractHandleApi() and
// securityClientIp(), behind a stand-in for api.php's checks (X-Test-Refuse: refused as api.php refuses; X-Test-Odd-Gate: the
// gate path answers something the gateway does not recognise, so it must hand the request to PHP).
require_once __DIR__ . '/../../../security.php';
require_once __DIR__ . '/../../../pdf-extract.php';
$uri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($log = getenv('PDFX_REQUEST_LOG')) file_put_contents($log, $_SERVER['REQUEST_METHOD'] . ' ' . $uri . "\n", FILE_APPEND);
header('X-Test-Security: php-headers');
if (!empty($_SERVER['HTTP_X_TEST_REFUSE'])) {
    http_response_code(403); header('Content-Type: application/json; charset=utf-8'); echo '{"ok":false,"error":"Acceso denegado"}'; exit;
}
if (!empty($_SERVER['HTTP_X_TEST_ODD_GATE']) && $uri === '/api/pdf-extract/gate') { http_response_code(404); echo '<h1>Not Found</h1>'; exit; }
if (pdfExtractHandleApi($uri)) exit;
http_response_code(404); echo 'no route';
