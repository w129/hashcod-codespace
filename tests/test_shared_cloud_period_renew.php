<?php
declare(strict_types=1);
// Files y demás acciones de la nube con una sesión abierta cuyo periodo técnico de la nube (10 días) ya caducó: el servidor
// renueva ese mismo periodo (period.free) y repite la llamada una vez; nunca renueva el periodo de otra sesión.
// Uso: php tests/test_shared_cloud_period_renew.php   (levanta una nube simulada con php -S)
$fail = 0;
$check = function (bool $ok, string $label) use (&$fail): void { echo ($ok ? 'PASS ' : 'FAIL ') . $label . "\n"; if (!$ok) $fail++; };
$dir = sys_get_temp_dir() . '/hcs-renew-' . bin2hex(random_bytes(4));
mkdir($dir);
file_put_contents("$dir/index.php", '<?php header("Content-Type: application/json"); $a = $_GET["action"] ?? ""; $b = json_decode((string)file_get_contents("php://input"), true) ?: [];
file_put_contents(__DIR__ . "/log.txt", $a . "\n", FILE_APPEND);
if ($a === "period.free") { file_put_contents(__DIR__ . "/state.txt", "active"); echo json_encode(["ok" => true, "token" => $b["token"], "state" => "active", "days" => 10, "expiresAt" => time() + 864000, "serverNow" => time()]); exit; }
if ((@file_get_contents(__DIR__ . "/state.txt") ?: "expired") !== "active") { http_response_code(403); echo json_encode(["ok" => false, "error" => "Tu plazo ha terminado. Renueva el acceso."]); exit; }
echo json_encode(["ok" => true]);');
$port = 47000 + random_int(0, 900);
$proc = proc_open(['php', '-S', "127.0.0.1:$port", '-t', $dir], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
usleep(400000);
putenv("HASHCOD_SHARED_CLOUD_URL=http://127.0.0.1:$port/index.php");
if (!getenv('L8_DATA_ENCRYPTION_KEY')) putenv('L8_DATA_ENCRYPTION_KEY=' . str_repeat('a', 64));
$_SERVER['HTTP_HOST'] = '127.0.0.1:8000'; $_SERVER['REQUEST_METHOD'] = 'POST';
define('HCS_LIBRARY_ONLY', true);
require __DIR__ . '/../hashcod-shared-cloud.php';
require_once __DIR__ . '/../platform-period-lib.php';
try {
    $token = '11111111-2222-4333-8444-555555555555.' . str_repeat('a', 64);
    $_COOKIE[HASHCOD_AUTH_COOKIE] = mldsaSeal(['kind' => 'auth-v1', 'host' => mldsaHost(), 'uid' => '3f1e2d4c-2222-4aaa-8bbb-000000000002', 'email' => 'x@example.test', 'exp' => time() + 600, 'ca' => 0, 'ep' => 0, 'guestUntil' => 0]);
    $_COOKIE['hashcod_platform_period_v1'] = mldsaSeal(['kind' => 'platform-period-v1', 'host' => mldsaHost(), 'token' => $token, 'state' => 'active', 'days' => 10, 'expiresAt' => time() + 20 * 365 * 86400, 'proExpiresAt' => 0, 'trialEndsAt' => 0]);
    if (!platformPeriodActive()) { echo "SKIP la sesión de prueba no se reconoce en este entorno\n"; exit(0); }
    $other = hcsCall('files.prepare', ['token' => '99999999-2222-4333-8444-555555555555.' . str_repeat('b', 64)]);
    $check($other['status'] === 403 && !str_contains((string)@file_get_contents("$dir/log.txt"), 'period.free'), 'el periodo de otra sesión no se renueva');
    $mine = hcsCall('files.prepare', ['token' => $token, 'name' => 'archivo.png']);
    $check($mine['status'] === 200, 'con el periodo de la nube caducado, la subida se hace tras renovarlo');
    $check(trim((string)file_get_contents("$dir/log.txt")) === "files.prepare\nfiles.prepare\nperiod.free\nfiles.prepare", 'una sola renovación y un solo reintento');
} finally {
    proc_terminate($proc);
    array_map('unlink', glob("$dir/*")); rmdir($dir);
}
if ($fail) { fwrite(STDERR, "$fail comprobaciones fallaron\n"); exit(1); }
echo "Renovación del periodo de la nube correcta.\n";
