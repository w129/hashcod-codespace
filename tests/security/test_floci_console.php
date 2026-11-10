<?php
declare(strict_types=1);
require_once dirname(__DIR__, 2) . '/floci-console-lib.php';

$checks = 0;
function expect(bool $condition, string $label): void {
    global $checks; $checks++;
    if (!$condition) throw new RuntimeException('FAIL: ' . $label);
}
$a = '11111111-1111-4111-8111-111111111111';
$b = '22222222-2222-4222-8222-222222222222';
$registry = (string)json_encode([$a => ['url' => 'http://floci-a.internal:4500', 'token' => 'operator-a-token-0123456789abcdef0123456789'], $b => ['url' => 'http://floci-b.internal:4500', 'token' => 'operator-b-token-0123456789abcdef0123456789']]);
$wa = flociConsoleWorkspace($a, $registry); $wb = flociConsoleWorkspace($b, $registry);
expect($wa !== null && $wb !== null && $wa['url'] !== $wb['url'], 'owner selects only its configured instance');
expect($wa['workspaceId'] !== $wb['workspaceId'] && (bool)preg_match('/^[a-f0-9]{32}$/D', $wa['workspaceId']), 'opaque independent workspace markers');
expect(flociConsoleWorkspace('33333333-3333-4333-8333-333333333333', $registry) === null, 'no shared/default workspace');
expect(flociConsoleOwner(null) === null && flociConsoleOwner(['uid' => $a, 'guestUntil' => 9]) === null, 'anonymous and guest sessions denied');
expect(flociConsoleOwner(['uid' => 'bad']) === null && flociConsoleOwner(['uid' => $a]) === $a, 'UUID owner required');
foreach (['not-json', '[]', '{"default":{"url":"http://x"}}', (string)json_encode([$a => ['url' => 'http://same:4500', 'token' => str_repeat('a', 32)], $b => ['url' => 'http://same:4500/', 'token' => str_repeat('b', 32)]]), str_repeat('x', FLOCI_CONSOLE_MAX_REGISTRY + 1)] as $invalid) {
    expect(flociConsoleRegistry($invalid) === null || $invalid === '[]', 'invalid or shared registry fails closed');
}
expect(flociConsoleRegistry('') === [] && flociConsoleRegistry('{}') === [], 'empty registry remains unavailable');
foreach (['ftp://host', 'file:///etc/passwd', 'http://u:p@host', 'https://host/path', 'https://host?x=1', 'https://host#x', 'http://host\\evil', "http://host\r\nX: injected", 'http://169.254.169.254', 'http://metadata.google.internal'] as $url) {
    expect(flociConsoleOrigin($url) === null, 'invalid upstream origin refused');
}
expect(flociConsoleOrigin('http://127.0.0.1:4500/') === 'http://127.0.0.1:4500', 'operator-managed desktop loopback supported');
expect(flociConsoleOrigin('https://console.internal') === 'https://console.internal:443', 'normalize default port for uniqueness');
expect(flociConsoleRegistry((string)json_encode([$a => ['url' => 'http://a', 'token' => "bad\r\nvalue"]])) === null, 'token header injection refused');
expect(flociConsoleRegistry((string)json_encode([$a => ['url' => 'http://a', 'extra' => true]])) === null, 'unknown registry fields refused');

foreach (['/cloud-services/', '/cloud-services/settings', '/cloud-services/console/aws', '/cloud-services/cloud-explorer/azure/storage', '/cloud-services/assets/index-a1.js', '/cloud-services/hashcod-brand.svg', '/cloud-services/api/clouds/aws/services/storage/resources'] as $path) {
    expect(flociConsolePath($path) === substr($path, strlen(FLOCI_CONSOLE_PREFIX)), 'known console route accepted');
}
foreach (['/api/private', '/cloud-services', '/cloud-services/../secret', '/cloud-services/%2e%2e/secret', '/cloud-services/api/%252e%252e/private', '/cloud-services/api/%2fprivate', '/cloud-services/api/a\\b', '/cloud-services/api/a%00b', '/cloud-services//api/health', '/cloud-services/_floci/reset', '/cloud-services/api/a?x=1', '/cloud-services/assets/.hidden/../file'] as $path) {
    expect(flociConsolePath($path) === null, 'traversal and non-console routes refused');
}
expect(flociConsoleQuery('account=999999999999&prefix=folder%2F&workspace=old&limit=10') === 'prefix=folder%2F&limit=10', 'account override and marker stripped before upstream');
expect(flociConsoleQuery('%61ccount=999&prefix=x') === 'prefix=x', 'encoded account override stripped');
expect(flociConsoleQuery('account[x]=bad') === null && flociConsoleQuery('a=1;account=bad') === null, 'query parser ambiguity refused');
expect(flociConsoleQuery(str_repeat('x', 8193)) === null, 'query length bounded');
foreach (['/cloud-services/api/clouds/azure/services/compute/resources/my-rg%2Fmy-vm', '/cloud-services/api/clouds/azure/services/compute/resources/my-rg%2Fmy-vm/start', '/cloud-services/api/clouds/gcp/services/nosql/resources/project/collections/users/items/profile%2Fsettings', '/cloud-services/hashcod-mark.svg'] as $path) {
    expect(flociConsolePath($path) === substr($path, strlen(FLOCI_CONSOLE_PREFIX)), 'encoded resource IDs and actual platform favicon stay functional');
}
foreach (['/cloud-services/api/clouds/azure/services/compute/resources/rg%2F..%2Fsecret', '/cloud-services/api/clouds/azure/services/compute/resources/rg%252Fvm', '/cloud-services/api/clouds/azure/services/compute/resources/id/st%2Fart', '/cloud-services/assets/folder%2Findex.js'] as $path) {
    expect(flociConsolePath($path) === null, 'encoded separator restricted to data parameters');
}
expect(flociConsoleQuery('key=folder%2Fnested%2Fcode.tsx&workspace=x') === 'key=folder%2Fnested%2Fcode.tsx', 'nested S3 object query key preserved');
expect(flociConsoleMarker($wa, ['HTTP_X_HASHCOD_FLOCI_WORKSPACE' => $wa['workspaceId']], []), 'fresh header marker accepted');
expect(flociConsoleMarker($wa, [], ['workspace' => $wa['workspaceId']]), 'direct download marker accepted');
expect(!flociConsoleMarker($wb, ['HTTP_X_HASHCOD_FLOCI_WORKSPACE' => $wa['workspaceId']], []), 'stale iframe marker rejected after account switch');
expect(!flociConsoleMarker($wa, [], ['workspace' => [$wa['workspaceId']]]), 'array marker refused');

$sent = null;
$transport = static function (array $request) use (&$sent): array {
    $sent = $request;
    return ['status' => 200, 'body' => '{"resources":[]}', 'type' => 'application/json', 'set-cookie' => 'untrusted=value', 'location' => 'https://attacker.invalid'];
};
$response = flociConsoleRequest($wa, 'POST', '/api/clouds/aws/services/storage/resources', 'limit=10', '{"name":"example"}', [
    'HTTP_COOKIE' => 'private-session', 'HTTP_AUTHORIZATION' => 'Bearer browser-secret', 'HTTP_X_FLOCI_ACCOUNT_ID' => '999999999999',
    'HTTP_HOST' => 'attacker.invalid', 'HTTP_ORIGIN' => 'https://attacker.invalid', 'CONTENT_TYPE' => 'application/json'], $transport);
expect($sent['url'] === 'http://floci-a.internal:4500/api/clouds/aws/services/storage/resources?limit=10', 'request reaches only owner instance');
$wire = implode("\n", $sent['headers']);
expect(str_contains($wire, 'Authorization: Bearer operator-a-token-0123456789abcdef0123456789') && !str_contains($wire, 'operator-b-token-0123456789abcdef0123456789'), 'only selected server token forwarded');
foreach (['private-session', 'browser-secret', '999999999999', 'attacker.invalid', 'Cookie:', 'x-floci-account-id'] as $secret) expect(!str_contains($wire, $secret), 'caller identity/headers never forwarded');
expect($response['body'] === '{"resources":[]}' && !isset($response['set-cookie']) && !isset($response['location']), 'safe response headers allow-list');
flociConsoleRequest($wa, 'GET', '/api/clouds/azure/services/compute/resources/group%2Fmachine', '', '', [], $transport);
expect(str_ends_with($sent['url'], '/resources/group%2Fmachine'), 'encoded ID is passed verbatim to Hono rather than normalized into route segments');
expect(flociConsoleRequest($wa, 'GET', '/api/health', 'account=bad', '', [], $transport)['status'] === 400, 'unfiltered query never reaches transport');
expect(flociConsoleRequest($wa, 'POST', '/api/health', '', str_repeat('x', FLOCI_CONSOLE_MAX_REQUEST + 1), [], $transport)['status'] === 400, 'request bytes bounded');
expect(flociConsoleRequest($wa, 'TRACE', '/api/health', '', '', [], $transport)['status'] === 400, 'unsafe method refused');
$emptyCalls = 0;
$empty = flociConsoleRequest($wa, 'POST', '/api/clouds/aws/services/storage/resources/bucket/empty', '', '', [], static function () use (&$emptyCalls) { $emptyCalls++; return ['status' => 200, 'body' => '{}']; });
expect($empty === ['status' => 501, 'code' => 'operation_not_supported'] && $emptyCalls === 0, 'long-running destructive empty is refused before upstream');
$redirect = flociConsoleRequest($wa, 'GET', '/api/health', '', '', [], static fn() => ['status' => 302, 'body' => '', 'location' => 'http://169.254.169.254']);
expect($redirect === ['status' => 502, 'code' => 'redirect_refused'], 'redirect never followed or returned');
$failure = flociConsoleRequest($wa, 'GET', '/api/health', '', '', [], static fn() => ['status' => 503, 'body' => 'secret-token internal-server:4500 stack trace']);
expect($failure === ['status' => 503, 'code' => 'runtime_unavailable'], 'upstream errors replaced without raw diagnostics');
expect(flociConsoleRequest($wa, 'GET', '/api/health', '', '', [], static fn() => ['status' => 200, 'body' => str_repeat('x', FLOCI_CONSOLE_MAX_RESPONSE + 1)])['status'] === 502, 'upstream response bytes bounded');
expect(flociConsoleStatus(null) === ['ok' => true, 'configured' => false, 'ready' => false, 'code' => 'not_provisioned'], 'unconfigured status is honest');
$ready = flociConsoleStatus($wa, static function ($request) {
    expect($request['timeout'] === 8, 'health deadline fits UI timeout');
    return ['status' => 200, 'body' => '{"status":"ok"}', 'type' => 'application/json'];
});
expect($ready['ready'] === true && !isset($ready['url']) && !isset($ready['token']), 'ready only after health and no configuration secrets');
expect(flociConsoleStatus($wa, static fn() => ['status' => 200, 'body' => '{"status":"offline"}'])['ready'] === false, 'configured is not synonymous with ready');
expect(flociConsoleStatus($wa, static fn() => ['status' => 0, 'body' => ''])['ready'] === false, 'network failure never reports ready');
$html = flociConsoleHtml('<!doctype html><html><head><title>Hashcod</title></head><body></body></html>', $wa['workspaceId']);
expect(str_contains($html, '<meta name="hashcod-floci-workspace" content="' . $wa['workspaceId'] . '">'), 'document binds workspace marker without script');
expect(flociConsoleRegistry((string)json_encode([$a => ['url' => 'http://console', 'token' => 'short']])) === null, 'upstream authentication token required');
expect(flociConsoleDownloadDisposition('attachment; filename="report.txt"') === 'attachment; filename="report.txt"; filename*=UTF-8\'\'report.txt', 'original safe download filename retained');
expect(str_contains(flociConsoleDownloadDisposition("attachment; filename*=UTF-8''f%C3%B3rmula.txt"), "filename*=UTF-8''f%C3%B3rmula.txt"), 'UTF8 download filename retained');
expect(!str_contains(flociConsoleDownloadDisposition("attachment; filename=\"bad\r\nInjected:value\""), "\r"), 'download header injection refused');

$previewPath = '/api/clouds/aws/services/storage/resources/bucket/object';
$previewQuery = 'key=photo.png&hashcod_thumbnail=768';
$png = "\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR" . pack('NN', 768, 384) . str_repeat("\0", 9);
$previewResponse = ['status' => 200, 'thumbnail' => '1', 'type' => 'image/png', 'body' => $png];
expect(flociConsolePreviewAllowed('GET', $previewPath, $previewQuery, $previewResponse), 'only bounded worker PNG preview may be inline');
foreach ([
    ['thumbnail' => ''], ['type' => 'image/svg+xml'], ['status' => 403], ['body' => '<svg/>'],
    ['body' => substr($png, 0, 16) . pack('NN', 769, 1) . str_repeat("\0", 9)],
    ['body' => substr($png, 0, 16) . pack('NN', 0, 1) . str_repeat("\0", 9)],
    ['body' => str_repeat('x', 2 * 1024 * 1024 + 1)],
] as $override) expect(!flociConsolePreviewAllowed('GET', $previewPath, $previewQuery, array_replace($previewResponse, $override)), 'unvalidated responses keep attachment protection');
foreach (['key=x', 'hashcod_thumbnail=1', 'hashcod_thumbnail=768&hashcod_thumbnail=768'] as $query)
    expect(!flociConsolePreviewAllowed('GET', $previewPath, $query, $previewResponse), 'preview flag must be unique and fixed');
expect(!flociConsolePreviewAllowed('POST', $previewPath, $previewQuery, $previewResponse), 'preview never accepts writes');
expect(!flociConsolePreviewAllowed('GET', '/api/health', $previewQuery, $previewResponse), 'preview never applies to other routes');

// Exercise the real API file with dependency stubs: no production secrets or real provider are involved.
$temp = sys_get_temp_dir() . '/hashcod-floci-' . bin2hex(random_bytes(6)); mkdir($temp);
try {
    copy(dirname(__DIR__, 2) . '/floci-console-api.php', $temp . '/floci-console-api.php');
    copy(dirname(__DIR__, 2) . '/floci-console-lib.php', $temp . '/floci-console-lib.php');
    file_put_contents($temp . '/security.php', '<?php function securityBootstrap($v){} function securityRateAllowSliding(...$a){return ["allowed"=>true];}');
    file_put_contents($temp . '/platform-period-lib.php', '<?php function hashcodAuthSession(){return json_decode(getenv("TEST_FLOCI_SESSION"),true);} function platformPeriodGuard($v){if(getenv("TEST_FLOCI_ACCESS")==="no"){flociConsoleJson(["ok"=>false,"code"=>"subscription_required"],403);}} function mldsaOriginAllowed(){return false;}');
    file_put_contents($temp . '/entry.php', '<?php $_SERVER["REQUEST_URI"]=getenv("TEST_FLOCI_PATH") ?: "/api/floci-console"; $_SERVER["REQUEST_METHOD"]=getenv("TEST_FLOCI_METHOD") ?: "GET"; $_SERVER["HTTP_X_HASHCOD_FLOCI_WORKSPACE"]=getenv("TEST_FLOCI_MARKER"); $_GET=["action"=>"status"]; register_shutdown_function(function(){fwrite(STDERR,"STATUS:".http_response_code());}); require __DIR__."/floci-console-api.php";');
    $invoke = static function (?array $session, string $access = 'yes', string $method = 'GET', string $path = '/api/floci-console', string $map = '{}', string $marker = '') use ($temp): array {
        $env = ['TEST_FLOCI_SESSION' => json_encode($session), 'TEST_FLOCI_ACCESS' => $access, 'TEST_FLOCI_METHOD' => $method, 'TEST_FLOCI_PATH' => $path, 'HASHCOD_FLOCI_WORKSPACES' => $map, 'TEST_FLOCI_MARKER' => $marker];
        $proc = proc_open([PHP_BINARY, '-n', $temp . '/entry.php'], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $temp, $env);
        $out = stream_get_contents($pipes[1]); $err = stream_get_contents($pipes[2]); fclose($pipes[1]); fclose($pipes[2]); $exit = proc_close($proc);
        expect($exit === 0 && preg_match('/^STATUS:[0-9]{3}$/D', $err) === 1, 'API fixture exits cleanly');
        $data = json_decode($out, true); expect(is_array($data), 'API fixture returns JSON'); return $data + ['_test_status' => (int)substr($err, 7)];
    };
    expect($invoke(null)['code'] === 'signin_required', 'API denies anonymous before registry');
    expect($invoke(['uid' => $a, 'guestUntil' => time() + 300])['code'] === 'signin_required', 'API denies guest workspace');
    expect($invoke(['uid' => $a], 'no')['code'] === 'subscription_required', 'API retains tool-access guard');
    expect($invoke(['uid' => $a])['configured'] === false, 'API honest no provisioning');
    expect($invoke(['uid' => $a], 'yes', 'POST')['code'] === 'same_origin_required', 'API denies cross-origin writes');
    expect($invoke(['uid' => $a], 'yes', 'TRACE')['code'] === 'method_not_allowed', 'API denies unsupported methods');
    expect($invoke(['uid' => $a], 'yes', 'GET', '/cloud-services/api/clouds')['code'] === 'not_provisioned', 'proxy has no shared fallback');
    $swapped = $invoke(['uid' => $b], 'yes', 'GET', '/cloud-services/api/clouds', $registry, $wa['workspaceId']);
    expect($swapped['code'] === 'workspace_changed' && $swapped['_test_status'] === 409 && !str_contains(json_encode($swapped), 'operator-'), 'stale workspace denied before contacting changed account');
} finally {
    foreach (glob($temp . '/*') ?: [] as $file) unlink($file); rmdir($temp);
}

// Real bootstrap/path-classifier functions, with external reputation/cache/header collaborators stubbed.
// This proves the actual URI branch without requiring live production auth or threat-intel services.
$securitySource = getenv('HASHCOD_FLOCI_SECURITY_SOURCE') ?: dirname(__DIR__, 2) . '/security.php';
if (is_file($securitySource)) {
    $selected = ['securityBootstrap', 'securityIsDeniedPath', 'securityIsProbePath'];
    $source = (string)file_get_contents($securitySource); $functions = '';
    foreach ($selected as $name) {
        if (preg_match('/^function ' . preg_quote($name, '/') . '\\b[^\\{]*\\{.*?^\\}/ms', $source, $match)) $functions .= $match[0] . "\n";
    }
    foreach ($selected as $name) expect(str_contains($functions, 'function ' . $name . '('), 'actual security function extracted');
    $dir = sys_get_temp_dir() . '/hashcod-floci-bootstrap-' . bin2hex(random_bytes(6)); mkdir($dir);
    $stub = '<?php function securityApplyHeaders(){} function securityApplyCors(){} function securityClientIp(){return "127.0.0.1";} function securityIpIsBanned($i){return false;} function securityIsScannerUa($u){return false;} function securityRateAllowSliding(...$a){return ["allowed"=>true];} function securityGlobalShutdownHandler(){} function securityGlobalExceptionHandler($e){http_response_code(500);} function securityGlobalErrorHandler(...$a){return false;} function securityNotFoundJson(){http_response_code(404); echo "denied"; exit;} function securityNotFoundQuiet(){http_response_code(404); echo "denied"; exit;} ';
    file_put_contents($dir . '/router.php', $stub . $functions . ' securityBootstrap("api"); header("Content-Type: application/json"); echo json_encode(["bootstrapped"=>true]);');
    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr); expect(is_resource($socket), 'HTTP fixture port allocated');
    $address = stream_socket_get_name($socket, false); fclose($socket);
    $server = proc_open([PHP_BINARY, '-n', '-S', $address, $dir . '/router.php'], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $serverPipes, $dir);
    try {
        $context = stream_context_create(['http' => ['ignore_errors' => true, 'timeout' => 2]]);
        $response = false;
        for ($i = 0; $i < 20 && $response === false; $i++) { $response = @file_get_contents('http://' . $address . '/cloud-services/assets/index-test.js', false, $context); if ($response === false) usleep(50000); }
        expect($response === '{"bootstrapped":true}', 'actual bootstrap admits asset URI');
        expect(file_get_contents('http://' . $address . '/cloud-services/api/clouds/aws/status', false, $context) === '{"bootstrapped":true}', 'actual bootstrap admits nested API URI');
        expect(file_get_contents('http://' . $address . '/cloud-services/api/debug.php', false, $context) === 'denied', 'actual bootstrap still blocks denied PHP path');
    } finally {
        proc_terminate($server); foreach ($serverPipes as $pipe) fclose($pipe); proc_close($server); unlink($dir . '/router.php'); rmdir($dir);
    }
}
echo 'PASS: Floci console gateway (' . $checks . " checks). Transport/provider runtime integration requires cURL and private Floci instances.\n";

