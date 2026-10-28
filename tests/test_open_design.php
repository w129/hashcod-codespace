<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/open-design-lib.php';
$checks = 0;
function verify(bool $ok, string $name): void { global $checks; $checks++; if (!$ok) throw new RuntimeException($name); }
$platform = 'https://hashcodcodespace.dev';
foreach (['http://design.example.com', 'https://user:secret@design.example.com', 'https://design.example.com/path', 'https://design.example.com/?token=secret', 'https://design.example.com/#secret', 'https://127.0.0.1', 'https://[::1]', 'https://localhost', 'https://design.local', 'https://design.internal', 'https://foo.localhost', 'https://design.example.com:7446', 'https://hashcodcodespace.dev', "https://design.example.com\r\nContent-Security-Policy:x", 'https://design.example.com\\@attacker.com'] as $url) verify(openDesignOrigin($url, $platform) === null, 'reject origin');
verify(openDesignOrigin('https://DESIGN.example.com:443/', $platform) === 'https://design.example.com', 'canonical public origin');
verify(openDesignOrigin('https://localhost.example.com', 'http://localhost.example.com') === null, 'reject own host across scheme');
$data = ['url' => 'https://design.example.com', 'owner' => 'account:a', 'exp' => time() + 600];
verify(openDesignConfig($data, 'account:a', $platform), 'owner config');
verify(!openDesignConfig($data, 'account:b', $platform), 'owner isolation');
verify(!openDesignConfig(['url' => 'https://bad.example.com/?x', 'owner' => 'account:a'], 'account:a', $platform), 'validate decrypted origin');
$secret = random_bytes(32); $binding = $platform . '|account:a';
$token = magpieSeal($data, $secret, 'open-design-config', $binding);
verify(!str_contains($token, $data['url']), 'encrypted origin');
verify(magpieOpen($token, $secret, 'open-design-config', $binding, time(), OPEN_DESIGN_CONFIG_TTL) === $data, 'roundtrip');
foreach ([['config', $binding], ['open-design-config', $platform . '|account:b'], ['open-design-config', 'https://other.com|account:a']] as [$purpose, $aad]) verify(magpieOpen($token, $secret, $purpose, $aad, time(), OPEN_DESIGN_CONFIG_TTL) === null, 'purpose account and host isolated');
verify(magpieOpen($token, $secret, 'open-design-config', $binding, $data['exp'], OPEN_DESIGN_CONFIG_TTL) === null, 'expired');
$html = openDesignFrameHtml($data['url']);
verify(str_contains($html, 'src="https://design.example.com/"'), 'original origin unchanged');
verify(!str_contains($html, '<script') && !str_contains($html, 'allow-top-navigation'), 'no wrapper scripts or top navigation');
verify(str_contains($html, 'allow-downloads') && str_contains($html, 'allow-same-origin'), 'original exports and storage');
$router = file_get_contents(dirname(__DIR__) . '/router.php');
verify(strpos($router, "openDesignAppServe()") < strpos($router, "securityBootstrap('web')"), 'scoped headers before platform bootstrap');
$caddy = file_get_contents(dirname(__DIR__) . '/Caddyfile');
verify(strpos($caddy, '/api/open-design') < strpos($caddy, 'handle @static'), 'wrapper routed through PHP before static');
echo "OpenDesign boundary checks passed ($checks).\n";
