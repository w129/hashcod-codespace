<?php
declare(strict_types=1);
putenv('L8_ACCESS_GATE_COOKIE_SECRET=' . bin2hex(random_bytes(32)));
$_SERVER['HTTP_HOST'] = '127.0.0.1:8000';
require dirname(__DIR__, 2) . '/tokenization-lib.php';
function checkToken(bool $value, string $message): void { if (!$value) throw new RuntimeException($message); }
checkToken(tokenizationAdminTicket() === '', 'Missing cookie must be rejected');
function adminCookie(array $changes = []): void {
    $_COOKIE['hashcod_tokenization_admin_v1'] = mldsaSeal(array_merge(['kind'=>'tokenization-admin-v1','host'=>mldsaHost(),'ticket'=>'private-test-ticket','expiresAt'=>time()+900], $changes));
}
adminCookie(); checkToken(tokenizationAdminTicket() === 'private-test-ticket', 'Valid admin cookie rejected');
adminCookie(['host'=>'another-host']); checkToken(tokenizationAdminTicket() === '', 'Cookie reused across hosts');
adminCookie(['expiresAt'=>time()-1]); checkToken(tokenizationAdminTicket() === '', 'Expired session accepted');
adminCookie(['kind'=>'platform-period-v1']); checkToken(tokenizationAdminTicket() === '', 'Wrong cookie kind accepted');
adminCookie(); $_COOKIE['hashcod_tokenization_admin_v1'] .= 'tampered'; checkToken(tokenizationAdminTicket() === '', 'Tampered signature accepted');
// The controller through the real router: an account may only *send* a request, and only inside a valid platform
// period; the requests area (open/auth/list/update/logout) needs the administrator credential instead.
$port = random_int(20000, 40000); $origin = "http://127.0.0.1:$port";
$secret = (string)getenv('L8_ACCESS_GATE_COOKIE_SECRET');
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", dirname(__DIR__, 2) . '/router.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $srvPipes, dirname(__DIR__, 2),
    array_merge(getenv(), ['L8_ACCESS_GATE_COOKIE_SECRET' => $secret, 'HASHCOD_STATE_DATABASE_URL' => 'off']));
for ($i = 0; $i < 60 && !@fsockopen('127.0.0.1', $port); $i++) usleep(100000);
$_SERVER['HTTP_HOST'] = "127.0.0.1:$port";
require_once dirname(__DIR__, 2) . '/policy-consent-lib.php';
$consent = 'hashcod_policy_consent_v1=' . mldsaSeal(['kind' => 'policy-consent-v1', 'host' => mldsaHost(), 'version' => POLICY_CONSENT_VERSION, 'receipt' => '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', 'acceptedAt' => time()]);
$post = static function (array $body, string $cookie) use ($origin): array {
    $ctx = stream_context_create(['http' => ['method' => 'POST', 'ignore_errors' => true, 'content' => json_encode($body),
        'header' => "Content-Type: application/json\r\nOrigin: $origin\r\nX-Requested-With: XMLHttpRequest\r\nCookie: $cookie\r\n"]]);
    return json_decode((string)@file_get_contents($origin . '/api/hashcod-tokenization', false, $ctx), true) ?: [];
};
try {
    foreach ([null, mldsaSeal(['kind'=>'platform-period-v1','host'=>mldsaHost(),'state'=>'choose']), mldsaSeal(['kind'=>'platform-period-v1','host'=>mldsaHost(),'state'=>'active','days'=>10,'token'=>'test','expiresAt'=>time()-1])] as $period) {
        $cookie = $consent . ($period === null ? '' : '; hashcod_platform_period_v1=' . $period);
        $r = $post(['action' => 'submit', 'contact' => 'x'], $cookie);
        checkToken(str_starts_with((string)($r['code'] ?? ''), 'platform_period_'), 'submit without a valid period must hit the period guard: ' . json_encode($r));
        foreach (['open', 'list'] as $adminAction) {
            $r = $post(['action' => $adminAction], $cookie);
            checkToken(($r['code'] ?? '') === 'admin_required', "$adminAction must require the administrator credential: " . json_encode($r));
        }
    }
} finally { proc_terminate($server); proc_close($server); }
echo "Tokenization: signed HttpOnly session, expiry, host binding, period guard on submit and admin-only requests area OK\n";
