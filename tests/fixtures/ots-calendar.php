<?php
// Local OpenTimestamps calendar for tests: POST /digest answers a valid serialized timestamp
// (append nonce, sha256, pending attestation for this calendar's URI), like the public calendars do.
$uri = 'http://' . $_SERVER['HTTP_HOST'];
$digest = file_get_contents('php://input');
if ($_SERVER['REQUEST_METHOD'] !== 'POST' || strlen((string)$digest) !== 32) { http_response_code(400); exit; }
$nonce = random_bytes(8);
$payload = chr(strlen($uri)) . $uri;                                    // varbytes(uri)
echo "\xf0" . chr(8) . $nonce . "\x08" . "\x00" . "\x83\xdf\xe3\x0d\x2e\xf9\x0c\x8e" . chr(strlen($payload)) . $payload;
