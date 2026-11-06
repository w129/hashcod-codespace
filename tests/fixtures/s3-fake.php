<?php
/**
 * Minimal S3-compatible store for the tests (served over HTTPS by tests/e2e/lib/https-php-serve.js): PUT and GET of
 * /<bucket>/<key>, objects kept under $S3_DIR. Refuses requests without a SigV4 Authorization for the test key and PUTs
 * whose x-amz-content-sha256 does not match the body (the signature itself is checked by the AWS vector in the test).
 */
$dir = (string)getenv('S3_DIR');
$path = (string)parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
$auth = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? '');
if (!preg_match('#^AWS4-HMAC-SHA256 Credential=testkey/\d{8}/auto/s3/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$#', $auth)) { http_response_code(403); exit; }
if (!preg_match('#^/test-bucket/projects/([0-9a-f]{128})$#', $path, $m)) { http_response_code(404); exit; }
$file = $dir . '/' . $m[1];
if ($_SERVER['REQUEST_METHOD'] === 'PUT') {
    $body = (string)file_get_contents('php://input');
    if (!hash_equals(hash('sha256', $body), (string)($_SERVER['HTTP_X_AMZ_CONTENT_SHA256'] ?? ''))) { http_response_code(400); exit; }
    file_put_contents($file, $body);
    http_response_code(200);
    exit;
}
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    if (!is_file($file)) { http_response_code(404); exit; }
    header('Content-Type: application/octet-stream');
    readfile($file);
    exit;
}
http_response_code(405);
