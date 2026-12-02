<?php
// Local stand-in for the account service's admin API (Supabase Auth: GET /auth/v1/admin/users/{id}), for tests only.
// Accounts listed in AUTH_FAKE_PRO_UIDS (comma separated) carry an active Hashcod Pro grant in app_metadata, exactly as
// account-pro-lib.php reads it; any other id is 404. Nothing else is served.
$path = (string)parse_url((string)($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
header('Content-Type: application/json');
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET' || !preg_match('~^/auth/v1/admin/users/([0-9a-f-]{36})$~', $path, $m)
    || ($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer ' . getenv('AUTH_FAKE_KEY')) {
    http_response_code(($_SERVER['REQUEST_METHOD'] ?? '') === 'GET' ? 404 : 405);
    echo '{"msg":"not found"}';
    return;
}
$pro = in_array($m[1], array_filter(explode(',', (string)getenv('AUTH_FAKE_PRO_UIDS'))), true);
if (!$pro) { http_response_code(404); echo '{"msg":"User not found"}'; return; }
echo json_encode(['id' => $m[1], 'app_metadata' => ['hashcod_epoch' => 0, 'hashcod_pro' => ['plan' => 'month', 'until' => time() + 30 * 86400]]]);
