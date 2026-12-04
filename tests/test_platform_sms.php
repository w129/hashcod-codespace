<?php
declare(strict_types=1);
// Consulta por SMS (platform-sms-lib.php) con la librería USSD real y su almacén de archivos: remitentes de Android, el texto del SMS,
// las respuestas (mismo PIN, bloqueo y datos que el USSD), la firma de la app y que cada SMS se atiende una sola vez.
//   php tests/test_platform_sms.php
putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL'); putenv('REDIS_URL'); putenv('SMS_NUMBER');
require dirname(__DIR__) . '/platform-sms-lib.php';
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }

check(!sharedKvEnabled(), 'la prueba usa el almacén de archivos');
$file = ussdDir() . '/ussd.json'; $seenFile = ussdDir() . '/sms-seen.json';
$saved = is_file($file) ? file_get_contents($file) : null; $seenSaved = is_file($seenFile) ? file_get_contents($seenFile) : null;
$uid = strtolower(sprintf('%s-%s-4%s-8%s-%s', bin2hex(random_bytes(4)), bin2hex(random_bytes(2)), substr(bin2hex(random_bytes(2)), 1), substr(bin2hex(random_bytes(2)), 1), bin2hex(random_bytes(6))));
$local = '809' . random_int(2000000, 9999999); $phone = '+1' . $local;
register_shutdown_function(function () use ($file, $saved, $seenFile, $seenSaved, $uid) {
    if ($saved !== null) file_put_contents($file, $saved); else @unlink($file);
    if ($seenSaved !== null) file_put_contents($seenFile, $seenSaved); else @unlink($seenFile);
    @unlink(raasBudgetFile(raasAccountBucket($uid))); @unlink(pjFile('u:' . $uid));
});

// remitentes como los da Android
check(smsSender('+1 809 555 1234') === '+18095551234' && smsSender('18095551234') === '+18095551234' && smsSender('8095551234') === '+18095551234', 'remitente con y sin +1');
check(smsSender('(829) 555-1234') === '+18295551234', 'remitente con formato');
check(smsSender('8888') === null && smsSender('CLARO') === null && smsSender('') === null && smsSender(null) === null && smsSender(['x']) === null, 'códigos cortos y nombres: no se contestan');
// el texto del SMS
check(smsToUssd('4826 3') === '4826*3' && smsToUssd(' 4826*1 ') === '4826*1' && smsToUssd('4826,2') === '4826*2' && smsToUssd('4826') === '4826', 'PIN y opción');
check(smsToUssd('hola') === null && smsToUssd('48263') === null && smsToUssd('4826 12') === null && smsToUssd('') === null, 'lo demás: ayuda');

// respuestas
check(smsRespond($phone, '4826 3') === 'Hashcod: Numero no vinculado a ninguna cuenta.', 'no vinculado');
ussdLink($uid, $phone, '4826');
check(smsRespond($phone, 'hola') === smsHelp(), 'ayuda a un número vinculado');
check(str_starts_with(smsRespond($phone, '4826'), 'Hashcod: PIN correcto.'), 'solo el PIN: las opciones');
check(smsRespond($phone, '4826 2') === 'Hashcod: Gasto RaaS del mes: US$0.00', 'opción 2 sin cobros');
raasBudgetSet(raasAccountBucket($uid), 40.0);
pjAppend('u:' . $uid, 'raas', 'Abrió una herramienta', 12.5);
check(smsRespond($phone, '4826 3') === "Hashcod: Gasto: US$12.50 de US$40.00\nQuedan: US$27.50", 'opción 3: gasto y límite reales');
check(smsRespond($phone, '4826 1') === "Hashcod: Limite: US$40.00\nDisponible: US$27.50", 'opción 1');
check(smsRespond($phone, '4826 9') === 'Hashcod: Opcion no valida.', 'opción que no existe');
check(smsRespond($phone, '1111 3') === 'Hashcod: PIN incorrecto.' && ussdGet($uid)['fails'] === 1, 'PIN malo: cuenta como fallo del mismo contador que el USSD');
for ($i = 0; $i < 4; $i++) smsRespond($phone, '2222 1');
check(smsRespond($phone, '4826 3') === 'Hashcod: Acceso bloqueado por intentos fallidos. Restablece tu PIN en la plataforma.', 'bloqueado a los 5, también por SMS');
check(smsRespond($phone, 'hola') === 'Hashcod: Acceso bloqueado por intentos fallidos. Restablece tu PIN en la plataforma.', 'bloqueado: ni la ayuda');

// la firma de la app: hex(HMAC-SHA256(cuerpo . timestamp))
$k = bin2hex(random_bytes(16)); $body = '{"event":"sms:received"}'; $ts = (string)time();
$sig = hash_hmac('sha256', $body . $ts, $k);
check(smsSignatureOk($body, $ts, $sig, $k) && smsSignatureOk($body, $ts, strtoupper($sig), $k), 'firma buena');
check(!smsSignatureOk($body . ' ', $ts, $sig, $k), 'cuerpo cambiado');
check(!smsSignatureOk($body, $ts, $sig, $k . 'x') && !smsSignatureOk($body, $ts, $sig, ''), 'otra clave o sin clave');
check(!smsSignatureOk($body, (string)(time() - 400), hash_hmac('sha256', $body . (time() - 400), $k), $k), 'timestamp viejo (más de 5 min)');
check(!smsSignatureOk($body, $ts, 'zz', $k) && !smsSignatureOk($body, 'abc', $sig, $k), 'cabeceras malformadas');

// cada SMS una sola vez
$id = 'msg-' . bin2hex(random_bytes(6));
check(smsFirstTime($id) && !smsFirstTime($id) && smsFirstTime($id . 'b'), 'un reintento de la app no se atiende dos veces');

// el número que muestra la tarjeta
putenv('SMS_NUMBER=+1 809 555 0100');
check(ussdPublic(null)['sms'] === '+1 809 555 0100', 'SMS_NUMBER');
putenv('SMS_NUMBER=<b>');
check(ussdSmsNumber() === null, 'un número raro no se muestra');
putenv('SMS_NUMBER');

echo "OK platform sms ($count checks)\n";
