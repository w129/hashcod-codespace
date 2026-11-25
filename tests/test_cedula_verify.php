<?php
declare(strict_types=1);
// Verificación de cédula dominicana del Pro (cedula-verify-lib.php). Sin red: la consulta a la DGII se desactiva o se
// simula con un servidor local. Uso: php tests/test_cedula_verify.php
require __DIR__ . '/../cedula-verify-lib.php';

$fail = 0;
$check = function (bool $ok, string $label) use (&$fail): void { echo ($ok ? 'PASS ' : 'FAIL ') . $label . "\n"; if (!$ok) $fail++; };

$check(cedulaDigits('402-0936929-3') === '40209369293', 'acepta el formato con guiones');
$check(cedulaDigits('123') === null && cedulaDigits(['x']) === null, 'rechaza longitudes y tipos inválidos');
$check(cedulaChecksumOk('40209369293') && cedulaChecksumOk('00112345673'), 'dígito verificador correcto');
$check(!cedulaChecksumOk('00112345678') && !cedulaChecksumOk('00000000000'), 'dígito verificador incorrecto');
$check(cedulaMaskName('JUAN CARLOS PÉREZ GÓMEZ') === 'Juan C. P. G.', 'el nombre se enmascara');

putenv('HASHCOD_CEDULA_DGII_ENDPOINT=off');
$r = cedulaVerify('001-1234567-3');
$check($r['valid'] === true && $r['dgii']['status'] === 'unavailable', 'sin DGII, el dígito verificador decide');
$r = cedulaVerify('001-1234567-8');
$check($r['valid'] === false && $r['reason'] === 'checksum', 'sin DGII, un dígito incorrecto no es válido');

// Servidor DGII simulado: una cédula antigua inscrita (no cumple el dígito) y el resto «no inscrito».
$dir = sys_get_temp_dir() . '/cedula-fake-' . bin2hex(random_bytes(4));
mkdir($dir);
file_put_contents($dir . '/index.php', '<?php header("Content-Type: application/json"); $r = $_GET["rnc"] ?? "";
if ($r === "00112345678") { echo json_encode(["error"=>false,"codigo_http"=>200,"cedula_rnc"=>"001-1234567-8","nombre_razon_social"=>"ANA MARIA PEREZ","estado"=>"ACTIVO","rnc_consultado"=>$r]); }
else { http_response_code(404); echo json_encode(["error"=>true,"codigo_http"=>404,"mensaje"=>"no inscrito","rnc_consultado"=>$r]); }');
$port = 18000 + random_int(0, 999);
$proc = proc_open(['php', '-S', "127.0.0.1:$port", '-t', $dir], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
usleep(400000);
putenv("HASHCOD_CEDULA_DGII_ENDPOINT=http://127.0.0.1:$port/index.php");
$r = cedulaVerify('00112345678');
$check($r['valid'] === true && $r['dgii']['status'] === 'found' && $r['dgii']['name'] === 'Ana M. P.' && $r['dgii']['state'] === 'ACTIVO', 'inscrita en la DGII: válida aunque no cumpla el dígito, nombre enmascarado');
$r = cedulaVerify('00112345673');
$check($r['valid'] === true && $r['dgii']['status'] === 'not_found', 'válida y no inscrita');
$r = cedulaVerify('00112345679');
$check($r['valid'] === false && $r['dgii']['status'] === 'not_found', 'dígito incorrecto y no inscrita: no válida');
proc_terminate($proc);
array_map('unlink', glob($dir . '/*'));
rmdir($dir);

if ($fail) { fwrite(STDERR, "$fail comprobaciones fallaron\n"); exit(1); }
echo "Verificación de cédula dominicana correcta.\n";
