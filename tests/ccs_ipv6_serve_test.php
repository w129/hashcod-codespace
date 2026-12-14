<?php
declare(strict_types=1);
// Sirve una página IPv6 publicada y comprueba que OpencriptG queda debajo del MCSI.

$tmp = sys_get_temp_dir() . '/ccs-ipv6-serve-' . getmypid();
@mkdir($tmp . '/pages/fd99_88d5', 0700, true);
$addr = 'fd99:88d5:5cab:8b58:cbab:83b:206f:d898';
$html = '<!doctype html><html><body><div id="hashcodSkillsEditorMount"></div>'
    . '<section class="ocg-section" aria-label="OpencriptG"></section></body></html>';
file_put_contents($tmp . '/pages/fd99_88d5/page.html', $html);
file_put_contents($tmp . '/pages/fd99_88d5/favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
file_put_contents($tmp . '/pages/index.json', json_encode([[
    'ipv6' => $addr,
    'dir' => 'fd99_88d5',
    'hash' => 'abc1234',
    'repo' => 'demo',
    'subject' => 'feat',
    'path' => '/ipv6/' . $addr,
]], JSON_UNESCAPED_SLASHES));

$php = PHP_BINARY;

function ccsChild(string $path, bool $auth, string $accept): array {
    global $tmp, $php;
    $code = tempnam(sys_get_temp_dir(), 'ccs');
    $script = '<?php declare(strict_types=1);'
        . 'putenv(' . var_export('CCS_IPV6_ROOT=' . $tmp, true) . ');'
        . '$_SERVER["REQUEST_METHOD"]="GET"; $_SERVER["HTTP_ACCEPT"]=' . var_export($accept, true) . ';'
        . 'function adminCredentialAuthorized(): bool { return ' . ($auth ? 'true' : 'false') . '; }'
        . 'function adminJson(int $status, array $body): never { http_response_code($status); echo json_encode($body); exit; }'
        . 'require ' . var_export(dirname(__DIR__) . '/ccs-ipv6-lib.php', true) . ';'
        . 'ccsIpv6Serve(' . var_export($path, true) . ');';
    file_put_contents($code, $script);
    $proc = proc_open([$php, $code], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    $out = stream_get_contents($pipes[1]);
    $err = stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    $status = proc_close($proc);
    unlink($code);
    return [$status, (string)$out, (string)$err];
}

[$status, $out, $err] = ccsChild('/ipv6/' . $addr, true, 'text/html');
if ($status !== 0 || !str_contains($out, 'hashcodSkillsEditorMount') || strpos($out, 'hashcodSkillsEditorMount') > strpos($out, 'aria-label="OpencriptG"')) {
    fwrite(STDERR, "pagina: status=$status err=$err out=" . substr($out, 0, 400) . "\n");
    exit(1);
}
[$status, $out, $err] = ccsChild('/ipv6/' . $addr . '/favicon.svg', true, 'image/svg+xml');
if ($status !== 0 || !str_contains($out, '<svg')) {
    fwrite(STDERR, "favicon: $err\n");
    exit(1);
}
[$status, $out, $err] = ccsChild('/ipv6/' . $addr, false, 'application/json');
if (!str_contains($out, 'restringido')) {
    fwrite(STDERR, "auth: $out $err\n");
    exit(1);
}
[$status, $out, $err] = ccsChild('/ipv6', true, 'text/html');
if (!str_contains($out, $addr) || !str_contains($out, 'Servidores IPv6')) {
    fwrite(STDERR, "indice: $out\n");
    exit(1);
}
echo "serve ok\n";
