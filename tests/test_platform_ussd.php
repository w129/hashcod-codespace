<?php
declare(strict_types=1);
// Acceso USSD (platform-ussd-lib.php) con la librería real, su almacén de archivos, la bitácora firmada y el límite de «Tu límite»:
// vincular (E.164, PIN de 4 dígitos, número único), el PIN nunca en claro, cambiar de número libera el anterior, el flujo CON/END,
// el PIN se comprueba en cada paso, bloqueo a los 5 fallos (y un PIN nuevo lo quita), gasto y límite reales, desvincular.
//   php tests/test_platform_ussd.php
putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL'); putenv('REDIS_URL'); putenv('USSD_SHORTCODE');
require dirname(__DIR__) . '/platform-ussd-lib.php';
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }
function throws(callable $fn, string $needle): bool { try { $fn(); } catch (UssdInvalid $e) { return str_contains($e->getMessage(), $needle); } return false; }

check(!sharedKvEnabled(), 'la prueba usa el almacén de archivos');
$file = ussdDir() . '/ussd.json';
$saved = is_file($file) ? file_get_contents($file) : null;
$a = strtolower(sprintf('%s-%s-4%s-8%s-%s', bin2hex(random_bytes(4)), bin2hex(random_bytes(2)), substr(bin2hex(random_bytes(2)), 1), substr(bin2hex(random_bytes(2)), 1), bin2hex(random_bytes(6))));
$b = strtolower(sprintf('%s-%s-4%s-8%s-%s', bin2hex(random_bytes(4)), bin2hex(random_bytes(2)), substr(bin2hex(random_bytes(2)), 1), substr(bin2hex(random_bytes(2)), 1), bin2hex(random_bytes(6))));
$phone = '+1809' . random_int(2000000, 9999999);
register_shutdown_function(function () use ($file, $saved, $a, $b) {
    if ($saved !== null) file_put_contents($file, $saved); else @unlink($file);
    foreach ([$a, $b] as $u) { @unlink(raasBudgetFile(raasAccountBucket($u))); @unlink(pjFile('u:' . $u)); }
});

// formato y validación
check(ussdPhone('+1 (809) 555-1234') === '+18095551234' && ussdPhone('0018095551234') === '+18095551234', 'E.164 limpio');
check(ussdPhone('18095551234') === null && ussdPhone('18095551234', true) === '+18095551234', 'sin «+» solo del agregador');
check(ussdPhone('+0809555') === null && ussdPhone('+12') === null && ussdPhone('abc') === null, 'números inválidos');
check(ussdMask('+18095551234') === '+1809***1234', 'número enmascarado');
check(throws(fn() => ussdLink($a, '809-555', '4826'), 'formato internacional'), 'teléfono sin formato: rechazado');
check(throws(fn() => ussdLink($a, $phone, '12345'), 'exactamente 4'), 'PIN de 5 dígitos: rechazado');
check(throws(fn() => ussdLink($a, $phone, 'abcd'), 'exactamente 4'), 'PIN con letras: rechazado');
check(throws(fn() => ussdLink($a, $phone, 4826), 'exactamente 4'), 'PIN como número (sin ceros a la izquierda): rechazado');
check(throws(fn() => ussdLink($a, $phone, '1234'), 'fácil'), 'PIN 1234: demasiado fácil');
check(throws(fn() => ussdLink('x', $phone, '4826'), 'Entra a tu cuenta'), 'sin cuenta: rechazado');

// vincular
check(ussdRespond($phone, '') === 'END Numero no vinculado a ninguna cuenta.', 'antes de vincular: no vinculado');
$rec = ussdLink($a, $phone, '0482');
check($rec['enabled'] && $rec['phone'] === $phone && $rec['fails'] === 0, 'vinculado');
$raw = (string)file_get_contents($file);
check(!str_contains($raw, '"0482"') && !str_contains($raw, hash_hmac('sha256', '0482', ussdPinKey())) && str_contains($raw, '$argon2id$') === defined('PASSWORD_ARGON2ID'), 'el PIN no está en claro (HMAC + Argon2id)');
check(ussdPublic(ussdGet($a)) === ['linked' => true, 'phone' => ussdMask($phone), 'locked' => false, 'updatedAt' => $rec['at'], 'usedAt' => null, 'shortcode' => null, 'sms' => null], 'lo que ve la tarjeta');
check(throws(fn() => ussdLink($b, $phone, '7391'), 'otra cuenta'), 'el número de otra cuenta: rechazado');
check(ussdGet($b) === null, 'la otra cuenta sigue sin vincular');

// el flujo
check(ussdRespond($phone, '') === "CON Hashcod\nIngresa tu PIN de 4 digitos:", 'paso 0: pide el PIN');
check(ussdRespond($phone, '0482') === "CON Gasto RaaS del mes:\n1. Ver limite y disponible\n2. Ver gasto actual\n3. Resumen completo", 'paso 1: el menú');
check(is_int(ussdGet($a)['usedAt']), 'queda el último uso');
check(ussdRespond($phone, '0482*2') === 'END Gasto RaaS del mes: US$0.00', 'sin cobros: US$0.00');
check(ussdRespond($phone, '0482*1') === "END Sin limite de gasto.\nGasto del mes: US$0.00", 'sin límite guardado, lo dice');
// gasto y límite reales: el límite de «Tu límite» y los cobros firmados de la bitácora del mes
raasBudgetSet(raasAccountBucket($a), 510.0);
foreach ([150.0, 7.58] as $usd) pjAppend('u:' . $a, 'raas', 'Abrió una herramienta', $usd);
pjAppend('u:' . $a, 'visit', 'Entró');
check(ussdRespond($phone, '0482*1') === "END Limite: US$510.00\nDisponible: US$352.42", 'opción 1: límite y disponible');
check(ussdRespond($phone, '0482*2') === 'END Gasto RaaS del mes: US$157.58', 'opción 2: gasto del mes');
check(ussdRespond($phone, '0482*3') === "END Gasto: US$157.58 de US$510.00\nQuedan: US$352.42", 'opción 3: resumen');
check(ussdRespond($phone, '0482*9') === 'END Opcion no valida.' && ussdRespond($phone, '0482*1*1') === 'END Opcion no valida.', 'opción que no existe');
check(ussdRespond('+18090000000', '0482*1') === 'END Numero no vinculado a ninguna cuenta.', 'otro número no ve nada');

// el PIN se comprueba en cada paso: saltar directo a la opción con un PIN malo no da datos
check(ussdRespond($phone, '9999*3') === 'END PIN incorrecto.', 'opción con PIN malo: incorrecto');
check(ussdGet($a)['fails'] === 1, 'cuenta como fallo');
check(str_starts_with(ussdRespond($phone, '0482'), 'CON Gasto') && ussdGet($a)['fails'] === 0, 'un PIN bueno reinicia los fallos');
for ($i = 0; $i < 5; $i++) check(ussdRespond($phone, sprintf('%04d', 1000 + $i)) === 'END PIN incorrecto.', 'fallo ' . ($i + 1));
check(ussdRespond($phone, '') === 'END Acceso bloqueado por intentos fallidos. Restablece tu PIN en la plataforma.', 'bloqueado a los 5');
check(ussdRespond($phone, '0482*1') === 'END Acceso bloqueado por intentos fallidos. Restablece tu PIN en la plataforma.', 'bloqueado aunque el PIN sea bueno');
check(ussdPublic(ussdGet($a))['locked'], 'la tarjeta lo ve bloqueado');
ussdLink($a, $phone, '5317');
check(!ussdPublic(ussdGet($a))['locked'] && ussdRespond($phone, '0482') === 'END PIN incorrecto.' && str_starts_with(ussdRespond($phone, '5317'), 'CON'), 'PIN nuevo: desbloquea y el viejo ya no sirve');

// cambiar de número libera el anterior; desvincular lo borra todo
$phone2 = '+1829' . random_int(2000000, 9999999);
ussdLink($a, $phone2, '5317');
check(ussdRespond($phone, '') === 'END Numero no vinculado a ninguna cuenta.' && str_starts_with(ussdRespond($phone2, ''), 'CON'), 'el número nuevo funciona; el viejo no');
check(ussdLink($b, $phone, '7391')['phone'] === $phone, 'el número viejo queda libre para otra cuenta');
check(ussdUnlink($a) && ussdGet($a) === null && ussdRespond($phone2, '') === 'END Numero no vinculado a ninguna cuenta.', 'desvincular');
check(!ussdUnlink($a), 'desvincular dos veces: nada que hacer');

// el código que se muestra
putenv('USSD_SHORTCODE=*1290#');
check(ussdShortcode() === '*1290#', 'USSD_SHORTCODE');
putenv('USSD_SHORTCODE=<script>');
check(ussdShortcode() === null, 'un código raro no se muestra');
putenv('USSD_SHORTCODE');

echo "OK platform ussd ($count checks)\n";
