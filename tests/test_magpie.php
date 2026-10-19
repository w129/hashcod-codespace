<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/magpie-lib.php';
$checks = 0;
function check(bool $condition, string $name): void {
    global $checks; $checks++;
    if (!$condition) throw new RuntimeException('FAIL: ' . $name);
}
foreach (['http://example.com', 'https://user:pass@example.com', 'https://example.com/api', 'https://example.com?x=1', 'https://example.com#x', 'https://example.com:444', 'https://127.0.0.1', 'https://[::1]', 'https://2130706433', 'https://localhost', "https://example.com\n", 'https://example.com\\@evil.com', 'https://example.com./'] as $url) check(magpieOrigin($url) === null, 'invalid origin ' . $url);
check(magpieOrigin('https://EXAMPLE.com:443/') === 'https://example.com', 'canonical HTTPS origin');
foreach (['127.0.0.1', '10.0.0.1', '169.254.169.254', '100.100.100.200', '100.64.0.1', '172.16.0.1', '192.0.0.1', '192.0.2.1', '192.168.1.1', '198.18.0.1', '203.0.113.1', '224.0.0.1', '255.255.255.255', '0.0.0.0', '::', '::1', '::ffff:8.8.8.8', 'fe80::1', 'fc00::1', 'ff00::1', '2001:db8::1', '2002:0808:0808::', '2001::1', '3fff::1', 'no-ip'] as $ip) check(!magpiePublicIp($ip), 'blocked IP ' . $ip);
foreach (['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '2001:4860:4860::8888'] as $ip) check(magpiePublicIp($ip), 'public IP ' . $ip);
foreach (['', 'a', '//evil.com', '/a/../b', '/./a', '/%2e%2e/', '/%252e%252e/', '/a%2f..%2fb', '/a%255c..', "/a\0", '/a%0d%0aHeader:x', '/a?b', '/a#b'] as $path) check(magpiePath($path) === null, 'invalid path ' . $path);
foreach (['/', '/api/state', '/_magpie/plugin/a/icons.svg', '/a%20b', '/api/agent-models/codex'] as $path) check(magpiePath($path) === $path, 'valid path ' . $path);
foreach (['k=secret', '%6b=secret', 'k[]=secret', "x=\n", 'x=#a'] as $query) check(!magpieQuery($query), 'invalid query');
check(magpieQuery('view=usage&last=1'), 'normal query');
check(magpiePath('/api/agents/omp%23work') !== null, 'encoded named profile supported');
$pluginToken = str_repeat('a', 32);
$child = ['scope' => 'plugin', 'pluginToken' => $pluginToken];
foreach (['/_magpie/plugin/', '/%5fmagpie/plugin/', '/_magpie%2fplugin%2f'] as $prefix) {
    check(magpiePluginToken($prefix . $pluginToken . '/page.html') === $pluginToken, 'canonical plugin classification');
    check(magpieScopeAllows($child, $prefix . $pluginToken . '/page.html', 'GET'), 'own plugin file allowed');
}
foreach (['/', '/api/state', '/_magpie/plugin/' . str_repeat('b', 32) . '/index.html'] as $path) check(!magpieScopeAllows($child, $path, 'GET'), 'plugin cannot navigate into window, API or another plugin');
check(!magpieScopeAllows($child, '/_magpie/plugin/' . $pluginToken . '/index.html', 'POST'), 'plugin cannot mutate');
check(!magpieScopeAllows([], '/api/state', 'GET'), 'unknown capability scope denied');
foreach (['securityIsDeniedPath', 'securityIsAllowedStatic'] as $name) {
    $source = (string)file_get_contents(dirname(__DIR__) . '/security.php');
    if (!preg_match('/^function ' . $name . '\b.*?^\}/ms', $source, $match)) throw new RuntimeException('Missing security function');
    eval($match[0]);
}
foreach (['/magpie-build', '/magpie-build/bridge.js', '/magpie-build/runtime/compose.yaml'] as $path) check(securityIsDeniedPath($path), 'internal Magpie build source denied');
check(!securityIsAllowedStatic('/magpie-build/bridge.js'), 'private bridge cannot escape PHP route');
$caddy = (string)file_get_contents(dirname(__DIR__) . '/Caddyfile');
check(strpos($caddy, 'handle @magpie') < strpos($caddy, 'handle @static'), 'opaque JS/CSS always reach capability proxy');
$secret = random_bytes(32); $now = time();
$data = ['url' => 'https://example.com', 'key' => 'sample-magpie-key-for-test', 'cookieName' => 'magpie_web_3430', 'owner' => 'account:a', 'exp' => $now + 600];
$t = magpieSeal($data, $secret, 'config', 'host|account:a');
check(!str_contains($t, $data['key']), 'key encrypted');
check(magpieOpen($t, $secret, 'config', 'host|account:a', $now, 600) === $data, 'AEAD roundtrip');
check(magpieOpen($t, $secret, 'config', 'host|account:b', $now, 600) === null, 'other account rejected');
check(magpieOpen($t, $secret, 'session', 'host|account:a', $now, 600) === null, 'purpose isolated');
check(magpieOpen($t, random_bytes(32), 'config', 'host|account:a', $now, 600) === null, 'other secret rejected');
check(magpieOpen($t, $secret, 'config', 'host|account:a', $now + 600, 600) === null, 'expiry enforced');
check(magpieOpen($t, $secret, 'config', 'host|account:a', $now, 599) === null, 'maximum TTL enforced');
$raw = magpieUnb64($t); $raw[15] = chr(ord($raw[15]) ^ 1);
check(magpieOpen(magpieB64($raw), $secret, 'config', 'host|account:a', $now, 600) === null, 'tampering rejected');
check(magpieOpen('not.valid', $secret, 'config', 'host|account:a', $now, 600) === null, 'malformed rejected');
check(magpieOpen(str_repeat('a', 4097), $secret, 'config', 'host|account:a', $now, 600) === null, 'token size bound');
check(magpieConfigValid($data, 'account:a'), 'config valid');
check(!magpieConfigValid($data, 'account:b'), 'config owner mismatch');
check(!magpieConfigValid(array_replace($data, ['cookieName' => 'hashcod_auth_v1'])), 'no platform cookie forwarded');
check(!magpieConfigValid(array_replace($data, ['key' => "abc; other=key"])), 'no header injection');
$server = ['HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest', 'HTTP_SEC_FETCH_SITE' => 'same-origin', 'HTTP_ORIGIN' => 'https://hashcod.example'];
check(magpieSameOrigin($server, 'https://hashcod.example'), 'same-origin allowed');
foreach ([['HTTP_SEC_FETCH_SITE' => 'same-site'], ['HTTP_SEC_FETCH_SITE' => 'cross-site'], ['HTTP_ORIGIN' => 'null'], ['HTTP_ORIGIN' => 'https://evil.example'], ['HTTP_X_REQUESTED_WITH' => '']] as $patch) check(!magpieSameOrigin(array_replace($server, $patch), 'https://hashcod.example'), 'CSRF rejected');
check(magpieSameOrigin(['HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest', 'HTTP_SEC_FETCH_SITE' => 'same-origin'], 'http://127.0.0.1:8080'), 'desktop fetch allowed');
check(!magpieSameOrigin(['HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest'], 'https://hashcod.example'), 'unproven origin rejected');
check(magpieRedirect('/?view=settings', 'https://example.com', '/apps/magpie/ticket/') === '/apps/magpie/ticket/?view=settings', 'relative redirect mapped');
check(magpieRedirect('https://example.com/api/state', 'https://example.com', '/apps/magpie/ticket/') === '/apps/magpie/ticket/api/state', 'own absolute redirect mapped');
foreach (['https://evil.example/', '//evil.example/', '/%2e%2e/', '/?k=secret'] as $location) check(magpieRedirect($location, 'https://example.com', '/apps/magpie/ticket/') === null, 'unsafe redirect rejected');
echo "Magpie boundary checks passed ($checks).\n";
