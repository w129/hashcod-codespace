<?php
declare(strict_types=1);
// Two different PHP processes use the same encrypted on-disk ML-DSA-87 key.
// This catches stale per-request secrets caches and invalidating key replacement.
$root = dirname(__DIR__, 2);
$dir = sys_get_temp_dir() . '/hashcod-sentinel-key-race-' . bin2hex(random_bytes(6));
if (!mkdir($dir, 0700, true)) throw new RuntimeException('test_dir_failed');
$env = getenv();
$env['L8_VAULT_MASTER_KEY'] = bin2hex(random_bytes(32));
unset($env['L8_ROTATING_SENTINEL_MLDSA87_KEYPAIR_JSON'], $env['HASHCOD_STATE_DATABASE_URL'], $env['HASHCOD_SEAL_DATABASE_URL']);
$code = 'define("HASHCOD_SENTINEL_TEST_DIR", $argv[1]);'
    . 'require $argv[2];'
    . 'secretGet("HASHCOD_ROTATING_SENTINEL_ENABLED","1");'
    . 'if (!rotatingSentinelPulse((int)$argv[3], (int)$argv[4])) exit(2);';
try {
    $invoke = static function (int $index, int $timestamp) use ($env, $code, $dir, $root): void {
        $cmd = [PHP_BINARY, '-r', $code, $dir, $root . '/rotating-sentinel-lib.php', (string)$index, (string)$timestamp];
        $proc = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $root, $env);
        if (!is_resource($proc)) throw new RuntimeException('child_spawn_failed');
        fclose($pipes[0]);
        $stdout = stream_get_contents($pipes[1]); fclose($pipes[1]);
        $stderr = stream_get_contents($pipes[2]); fclose($pipes[2]);
        $status = proc_close($proc);
        if ($status !== 0) throw new RuntimeException('child_sign_failed: ' . $status . ' ' . substr($stdout.$stderr, 0, 100));
    };
    $invoke(0, 2000000200);
    $first = file_get_contents($dir . '/.keypair.enc');
    if (!is_string($first) || !str_starts_with($first, 'l8e1:')) throw new RuntimeException('local_key_not_encrypted');
    $invoke(1, 2000000202);
    if (!hash_equals($first, (string)file_get_contents($dir . '/.keypair.enc'))) {
        throw new RuntimeException('local_key_replaced_by_second_process');
    }
    // This verifier is a third PHP process; it must be able to decrypt the same key.
    $verifyCode = 'define("HASHCOD_SENTINEL_TEST_DIR", $argv[1]);'
        . 'require $argv[2];'
        . '$d=json_decode(file_get_contents($argv[1]."/events.json"),true);'
        . 'if(count($d["events"])!==2)exit(3);'
        . 'foreach($d["events"] as $e){if(!rotatingSentinelVerifyRecord($e))exit(4);}';
    $cmd = [PHP_BINARY, '-r', $verifyCode, $dir, $root . '/rotating-sentinel-lib.php'];
    $proc = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $root, $env);
    if (!is_resource($proc)) throw new RuntimeException('verifier_spawn_failed');
    fclose($pipes[0]); stream_get_contents($pipes[1]); fclose($pipes[1]);
    $stderr = stream_get_contents($pipes[2]); fclose($pipes[2]);
    if (proc_close($proc) !== 0) throw new RuntimeException('verify_local_key_failed: ' . substr($stderr, 0, 80));
    echo "PASS two processes share one immutable encrypted key and both signed events verify\n";
} finally {
    foreach (glob($dir . '/*') ?: [] as $file) @unlink($file);
    foreach (glob($dir . '/.*') ?: [] as $file) if (is_file($file)) @unlink($file);
    @rmdir($dir);
}
