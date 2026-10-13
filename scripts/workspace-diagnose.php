<?php
/**
 * Why can (or can't) this server run hosted-workspace sandboxes?   gosu l8user php scripts/workspace-diagnose.php
 * Prints each prerequisite and the exact error bubblewrap reports. Safe to run: it only runs `true` inside a sandbox.
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../hosted-workspace.php';
$line = function (string $k, $v) { echo str_pad($k, 38), is_bool($v) ? ($v ? 'sí' : 'NO') : $v, "\n"; };
$line('usuario (uid)', function_exists('posix_geteuid') ? (string)posix_geteuid() : '?');
$line('sistema operativo', PHP_OS_FAMILY);
foreach (hwBinaries() as $b) $line($b . ' ejecutable', is_executable($b));
$base = hwBaseDir();
$line('carpeta base', $base);
$line('carpeta base escribible', is_dir($base) && is_writable($base));
foreach (['/proc/sys/kernel/unprivileged_userns_clone', '/proc/sys/user/max_user_namespaces', '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'] as $f) $line(basename($f), is_readable($f) ? trim((string)file_get_contents($f)) : '(no existe / no legible)');
$probeDir = $base . '/.probe'; if (!is_dir($probeDir)) @mkdir($probeDir, 0700, true);
if (is_dir($probeDir) && is_writable($probeDir)) {
    $r = hwRunProcess(hwSandboxArgv($probeDir, 'true', hwLimits(['timeout' => 5])), 5, 4096);
    $line('prueba de sandbox: código de salida', (string)$r['exit']);
    $line('prueba de sandbox: mensaje de bwrap', trim($r['err']) === '' ? '(ninguno)' : trim($r['err']));
} else { echo "No se puede probar: la carpeta base no es escribible para este usuario.\n"; }
echo 'Resultado: ', json_encode(hwAvailable()), "\n";
