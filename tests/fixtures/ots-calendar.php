<?php
// Local OpenTimestamps calendar for tests.
//   POST /digest              -> append nonce, sha256, pending attestation for this calendar (like the public ones)
//   GET  /timestamp/<hex>     -> 404 until OTS_STATE/<port>.height exists; then sha256 + Bitcoin attestation at that height
$uri = 'https://' . $_SERVER['HTTP_HOST'];   // served over HTTPS (tests/e2e/lib/https-front.js)
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($_SERVER['REQUEST_METHOD'] === 'GET' && preg_match('#^/timestamp/([a-f0-9]{2,256})$#', $path)) {
    $file = rtrim((string)getenv('OTS_STATE'), '/') . '/' . $_SERVER['SERVER_PORT'] . '.height';
    if (!getenv('OTS_STATE') || !is_file($file)) { http_response_code(404); echo 'Pending confirmation in Bitcoin blockchain'; exit; }
    $h = (int)file_get_contents($file); $v = '';
    do { $c = $h & 0x7f; $h >>= 7; $v .= chr($c | ($h ? 0x80 : 0)); } while ($h);
    echo "\x08" . "\x00" . "\x05\x88\x96\x0d\x73\xd7\x19\x01" . chr(strlen($v)) . $v;
    exit;
}
$digest = file_get_contents('php://input');
if ($_SERVER['REQUEST_METHOD'] !== 'POST' || strlen((string)$digest) !== 32) { http_response_code(400); exit; }
$payload = chr(strlen($uri)) . $uri;                                    // varbytes(uri)
echo "\xf0" . chr(8) . random_bytes(8) . "\x08" . "\x00" . "\x83\xdf\xe3\x0d\x2e\xf9\x0c\x8e" . chr(strlen($payload)) . $payload;
