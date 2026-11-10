<?php
/**
 * A small stand-in for Mailflare's admin API (docs/api.md of github.com/hieunc229/mailflare), served over HTTPS by the tests.
 * Bearer key = $MF_KEY. $MF_LICENSED=1 behaves like an install with a Pro/Team license; otherwise account management answers
 * 403 exactly like Mailflare without one. Accounts live in $MF_DIR/accounts.json.
 */
$path = (string)parse_url((string)$_SERVER['REQUEST_URI'], PHP_URL_PATH);
$json = function (int $s, array $d) { http_response_code($s); header('Content-Type: application/json'); echo json_encode($d); exit; };
if ($path === '/api/setup/status') $json(200, ['hasAdminAccount' => true, 'hasPrimaryDomain' => true, 'primaryDomain' => ['hostname' => 'hashcodcodespace.dev']]);
if ($path === '/inbox' || $path === '/') { header('Content-Type: text/html'); echo '<!doctype html><title>Mailflare</title><h1>Mailflare inbox</h1>'; exit; }
if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer ' . getenv('MF_KEY')) $json(401, ['error' => 'Unauthorized']);
$file = getenv('MF_DIR') . '/accounts.json';
$accounts = is_file($file) ? json_decode((string)file_get_contents($file), true) : [];
if ($path === '/api/v1/domains') $json(200, ['domains' => [['id' => 'dom_test1', 'hostname' => 'hashcodcodespace.dev', 'status' => 'active']], 'dns' => []]);
if ($path === '/api/v1/accounts') {
    if (getenv('MF_LICENSED') !== '1') $json(403, ['error' => 'A Pro or Team license is required to manage accounts']);
    if ($_SERVER['REQUEST_METHOD'] === 'GET') $json(200, ['accounts' => array_values($accounts)]);
    $b = json_decode((string)file_get_contents('php://input'), true) ?: [];
    if (!preg_match('/^[a-zA-Z0-9._%+-]+$/', (string)($b['username'] ?? '')) || ($b['domainId'] ?? '') !== 'dom_test1' || strlen((string)($b['password'] ?? '')) < 8) $json(400, ['error' => 'invalid']);
    if (isset($accounts[$b['username']])) $json(409, ['error' => 'Email already registered']);
    $accounts[$b['username']] = ['id' => 'usr_' . $b['username'], 'email' => $b['username'] . '@hashcodcodespace.dev', 'passwordLength' => strlen($b['password'])];
    file_put_contents($file, json_encode($accounts));
    $json(201, ['account' => ['id' => 'usr_' . $b['username'], 'email' => $b['username'] . '@hashcodcodespace.dev']]);
}
$json(404, ['error' => 'Not found']);
