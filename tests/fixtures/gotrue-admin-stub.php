<?php
// Stand-in for the Supabase Auth admin API, used by tests/test_policy_consent_account.php only.
// State lives in a JSON file: {"users":{uid:{...}}, "gets":n, "puts":n}.
$file = getenv('GOTRUE_STUB_STATE');
$state = json_decode((string)@file_get_contents($file), true) ?: ['users' => [], 'gets' => 0, 'puts' => 0];
header('Content-Type: application/json');
if (!preg_match('#^/auth/v1/admin/users/([0-9a-f-]{36})$#', parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH), $m)) { http_response_code(404); echo '{}'; exit; }
$uid = $m[1];
if (!isset($state['users'][$uid])) { http_response_code(404); echo '{}'; exit; }
if ($_SERVER['REQUEST_METHOD'] === 'PUT') {
    $body = json_decode((string)file_get_contents('php://input'), true);
    if (is_array($body['app_metadata'] ?? null)) $state['users'][$uid]['app_metadata'] = $body['app_metadata'];
    $state['puts']++;
} else $state['gets']++;
file_put_contents($file, json_encode($state));
echo json_encode($state['users'][$uid]);
