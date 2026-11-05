<?php
// Local webhook receiver for tests: stores each request (headers + raw body) and answers with WEBHOOK_STATUS (default 200).
$dir = getenv('WEBHOOK_DIR');
$status = (int)(@file_get_contents($dir . '/status') ?: 200);
$entry = ['headers' => array_change_key_case(getallheaders(), CASE_LOWER), 'body' => file_get_contents('php://input')];
file_put_contents($dir . '/' . microtime(true) . '-' . random_int(0, 99999) . '.json', json_encode($entry));
http_response_code($status);
echo str_repeat('x', 100);
