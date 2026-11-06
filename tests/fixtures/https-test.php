<?php
/**
 * HTTPS for the PHP test suites (no HTTP anywhere, as on the platform):
 *  - hcodTestTls(): on the first call, creates a throwaway certificate for 127.0.0.1 and re-runs the current test with
 *    PHP trusting it (curl.cainfo / openssl.cafile), then exits with that run's status. Returns the TLS directory.
 *  - hcodHttpsServe($script, $cwd, $env): serves a PHP script over HTTPS (tests/e2e/lib/https-php-serve.js: php-cgi
 *    behind a local HTTPS server) and returns [url, process handle]; hcodHttpsStop($handle) ends it.
 */
function hcodTestTls(): string {
    $dir = getenv('HASHCOD_TEST_TLS_DIR');
    if (is_string($dir) && $dir !== '' && is_file("$dir/cert.pem")) return $dir;
    $dir = sys_get_temp_dir() . '/hcod-tls-php-' . getmypid();
    @mkdir($dir, 0700, true);
    exec('openssl req -x509 -newkey rsa:2048 -nodes -keyout ' . escapeshellarg("$dir/key.pem") . ' -out ' . escapeshellarg("$dir/cert.pem")
        . " -days 2 -subj /CN=127.0.0.1 -addext 'subjectAltName=IP:127.0.0.1,DNS:localhost' 2>/dev/null", $o, $code);
    if ($code !== 0) { fwrite(STDERR, "openssl failed\n"); exit(2); }
    $cmd = array_merge([PHP_BINARY, '-d', "curl.cainfo=$dir/cert.pem", '-d', "openssl.cafile=$dir/cert.pem"], $_SERVER['argv']);
    $env = getenv() + ['HASHCOD_TEST_TLS_DIR' => $dir];
    $env['HASHCOD_TEST_TLS_DIR'] = $dir;
    $p = proc_open($cmd, [0 => STDIN, 1 => STDOUT, 2 => STDERR], $pipes, getcwd(), $env);
    $status = proc_close($p);
    exec('rm -rf ' . escapeshellarg($dir));
    exit($status);
}

function hcodHttpsServe(string $script, string $cwd, array $env = []): array {
    $dir = hcodTestTls();
    $node = trim((string)shell_exec('command -v node')) ?: 'node';
    $p = proc_open([$node, __DIR__ . '/../e2e/lib/https-php-serve.js', $script, $cwd], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, null,
        getenv() + $env + ['HASHCOD_TEST_TLS_DIR' => $dir]);
    $url = trim((string)fgets($pipes[1]));
    if (!str_starts_with($url, 'https://')) { fwrite(STDERR, "https test server did not start\n"); exit(2); }
    return [$url, $p];
}

function hcodHttpsStop($p): void { if (is_resource($p)) { proc_terminate($p); proc_close($p); } }
