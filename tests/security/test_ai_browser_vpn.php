<?php
declare(strict_types=1);
require_once dirname(__DIR__, 2) . '/vpn-ai-browser.php';
function checkAiBrowser(bool $condition, string $message): void {
    if (!$condition) throw new RuntimeException($message);
}
$now = 1793894400;
$ip = '8.8.4.4'; // Synthetic fixture: this address is NOT an approved browser provider.
$rule = ['provider' => 'fixture-provider', 'expiresAt' => $now + 3600, 'ips' => [$ip]];
$encode = static fn($value): string => (string)json_encode($value);
$allowed = static fn($rules, string $client = '8.8.4.4'): bool => vpnGateAiBrowserAllowed($client, $encode($rules), $now);
checkAiBrowser($allowed([$rule]), 'Configured unexpired IP must match');
checkAiBrowser(!$allowed([$rule], '8.8.8.8'), 'Different IP must not match');
checkAiBrowser(!$allowed([$rule], '127.0.0.1'), 'Private/local addresses do not grant an AI exception');
checkAiBrowser(!vpnGateAiBrowserAllowed($ip, '', $now), 'Unset is disabled');
foreach (['null', '{}', 'true', '[', str_repeat(' ', 32769)] as $bad) {
    checkAiBrowser(!vpnGateAiBrowserAllowed($ip, $bad, $now), 'Malformed configuration must fail closed');
}
foreach ([
    ['expiresAt' => $now], ['expiresAt' => $now - 1], ['expiresAt' => $now + 30 * 86400 + 1],
    ['expiresAt' => (string)($now + 3600)], ['expiresAt' => $now + 3600.5],
    ['provider' => ''], ['provider' => 'ChatGPT/Chrome'], ['ips' => ['0.0.0.0/0']],
    ['ips' => [$ip, 'not-an-ip']], ['ips' => [$ip, '10.0.0.1']],
    ['ips' => []], ['ips' => array_fill(0, 65, $ip)], ['enabled' => true],
] as $change) {
    checkAiBrowser(!$allowed([array_replace($rule, $change)]), 'Invalid rule must not grant an exception');
}
checkAiBrowser(!$allowed(array_fill(0, 33, $rule)), 'Bound rule count');
$ipv6 = '2606:4700:4700::1111'; // Another fixture only, not a provider allowlist.
checkAiBrowser($allowed([array_replace($rule, ['ips' => [$ipv6]])], '2606:4700:4700:0:0:0:0:1111'), 'Canonical IPv6 comparison');
checkAiBrowser(!$allowed([array_replace($rule, ['ips' => [$ipv6]])], '2606:4700:4700::1001'), 'IPv6 mismatch');
checkAiBrowser(!$allowed([array_replace($rule, ['ips' => [$ipv6]])]), 'Mixed IP families cannot match');

// A spoofed browser name/header/query cannot create or widen an exception.
$_SERVER['HTTP_USER_AGENT'] = 'ChatGPT Agent';
$_SERVER['HTTP_X_HASHCOD_AI_BROWSER'] = 'trusted';
$_GET['ai_browser'] = '1';
checkAiBrowser(!vpnGateAiBrowserAllowed($ip, '', $now), 'Request hints cannot grant trust');
$GLOBALS['aiBrowserTestConfig'] = $encode([array_replace($rule, ['expiresAt' => time() + 3600])]);
function vpnGateEnv(string $name): string {
    return $name === 'HASHCOD_AI_BROWSER_EGRESS_ALLOW' ? $GLOBALS['aiBrowserTestConfig'] : '';
}
checkAiBrowser(vpnGateAiBrowserExceptionApplies($ip, ['blocked' => true, 'kind' => 'vpn']), 'VPN policy exception');
checkAiBrowser(vpnGateAiBrowserExceptionApplies($ip, ['blocked' => true, 'kind' => 'proxy']), 'Proxy policy exception');
checkAiBrowser(!vpnGateAiBrowserExceptionApplies($ip, ['blocked' => true, 'kind' => 'tor']), 'Tor remains blocked');
checkAiBrowser(!vpnGateAiBrowserExceptionApplies($ip, ['blocked' => true, 'kind' => 'unknown']), 'Unknown classifications remain blocked');
checkAiBrowser(!vpnGateAiBrowserExceptionApplies($ip, ['blocked' => false, 'kind' => null]), 'Clean verdict needs no exception');
$GLOBALS['aiBrowserTestConfig'] = $encode([array_replace($rule, ['expiresAt' => time() - 1])]);
checkAiBrowser(!vpnGateAiBrowserExceptionApplies($ip, ['blocked' => true, 'kind' => 'vpn']), 'Expiry is checked on every request, even with a cached verdict');
echo "PASS: bounded provider egress policy, expiry, IP validation, spoof resistance and Tor retention.\n";
