<?php
/**
 * OpencriptG › Avisos (hashcod-notify-lib.php + Apprise de verdad). Destinos solo cifrados, guardados cifrados y nunca devueltos; envío real
 * por Apprise a un webhook HTTPS local (jsons://) con el QR adjunto; avisos por evento y sin repetir; errores sin secretos.
 *
 *   NOTIFY_TEST_PYTHON=/ruta/al/python-con-apprise HASHCOD_STATE_DATABASE_URL=postgres://… php tests/test_notify.php
 */
declare(strict_types=1);
require __DIR__ . '/fixtures/https-test.php'; $tls = hcodTestTls();   // todo por HTTPS, también aquí
putenv('L8_DATA_ENCRYPTION_KEY=' . (getenv('L8_DATA_ENCRYPTION_KEY') ?: str_repeat('d', 64)));
if ($py = getenv('NOTIFY_TEST_PYTHON')) putenv("HASHCOD_APPRISE_PYTHON=$py");
putenv("REQUESTS_CA_BUNDLE=$tls/cert.pem");   // Apprise (requests) confía en el certificado del webhook de prueba
require_once __DIR__ . '/../hashcod-notify-lib.php';

$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// --- solo destinos cifrados
check(notifyUrlProblem('tgram://123456:ABCdef/987') === '' && notifyUrlProblem('mailtos://u:p@smtp.example.com?to=a@b.c') === '' && notifyUrlProblem('jsons://hook.example/x') === '', 'Telegram, correo con TLS y webhook HTTPS se aceptan');
check(str_contains(notifyUrlProblem('json://hook.example/x'), 'jsons://'), 'json:// (HTTP plano) se rechaza y se sugiere jsons://');
check(notifyUrlProblem('ntfy://ntfy.sh/t') !== '' && notifyUrlProblem('mailto://u:p@smtp.example.com') !== '', 'ntfy:// y mailto:// sin cifrar se rechazan');
check(str_contains(notifyUrlProblem('jsons://hook.example/x?verify=no'), 'verify=no'), 'desactivar la verificación del certificado se rechaza');
check(notifyUrlProblem('https://example.com') !== '' && notifyUrlProblem('') !== '', 'una URL web cualquiera o vacía no es un destino');

// --- sin SSRF: un destino no puede apuntar a la red interna (FileCodeBox, metadatos de la nube, red privada de Railway)
putenv('HASHCOD_NOTIFY_ALLOW_PRIVATE');
$internal = ['jsons://127.0.0.1:8097/admin', 'jsons://localhost/x', 'jsons://169.254.169.254/latest/meta-data', 'jsons://10.0.0.5/x', 'xmls://[::1]/x',
    'mailtos://u:p@192.168.1.10?to=a@b.c', 'ntfys://100.64.0.1/t', 'jsons://db.railway.internal/x', 'gotifys://user@[fd12::1]:443/tok'];
$leaks = array_values(array_filter($internal, fn($u) => notifyUrlProblem($u) === ''));
check($leaks === [], 'destinos a la red interna se rechazan' . ($leaks ? ' (pasaron: ' . implode(', ', $leaks) . ')' : ''));
check(notifyUrlProblem('jsons://hook.example.com/x') === '' && notifyUrlProblem('tgram://123456:ABCdef/987') === '', 'los destinos públicos siguen valiendo');
if (($py = getenv('NOTIFY_TEST_PYTHON')) && is_executable($py)) {
    $r = notifyRun(['jsons://127.0.0.1:9/x'], 't', 'b');
    check($r[0]['ok'] === false && str_contains($r[0]['error'], 'red interna'), 'Apprise también lo rechaza al enviar (aunque el nombre cambie de IP después de guardarlo)');
}
putenv('HASHCOD_NOTIFY_ALLOW_PRIVATE=1');   // el resto usa un webhook HTTPS en 127.0.0.1

if (!sharedKvEnabled()) { echo "  [SKIP] destinos y envío (HASHCOD_STATE_DATABASE_URL)\n"; exit($failed ? 1 : 0); }
foreach (['destinations', 'log'] as $k) sharedKvDelete(NOTIFY_NS, $k);
foreach (sharedKvList(NOTIFY_NS, 'once:', 1000) as $k) sharedKvDelete(NOTIFY_NS, $k);

$tmp = sys_get_temp_dir() . '/notify_test_' . getmypid(); mkdir($tmp, 0700, true);
file_put_contents("$tmp/hook.php", '<?php file_put_contents(' . var_export("$tmp/received.jsonl", true) . ', json_encode(["path" => $_SERVER["REQUEST_URI"], "body" => file_get_contents("php://input")]) . "\n", FILE_APPEND); header("Content-Type: application/json"); echo "{}";');
[$hookUrl, $hook] = hcodHttpsServe("$tmp/hook.php", $tmp);
$hostPort = substr($hookUrl, strlen('https://'));
$secret = 'tok' . bin2hex(random_bytes(8));
[$d1, $err] = notifyAdd('Webhook del laboratorio', "jsons://$hostPort/hook/$secret", ['consigna.qr', 'backup.failed']);
check($d1 !== null && $err === '' && $d1['service'] === 'Webhook JSON' && !isset($d1['url']) && !str_contains(json_encode($d1), $secret), 'destino añadido; el panel no ve su dirección ni su token');
$rawKv = (string)sharedKvGet(NOTIFY_NS, 'destinations');
check(!str_contains($rawKv, $secret) && !str_contains($rawKv, $hostPort), 'en el almacén la dirección está cifrada (ni el token ni el host en claro)');
[$dup, $dupErr] = notifyAdd('Otra vez', "jsons://$hostPort/hook/$secret", []);
check($dup === null && str_contains($dupErr, 'ya está configurado'), 'el mismo destino no se añade dos veces');
[$bad] = notifyAdd('Sin cifrar', "json://$hostPort/hook", []);
check($bad === null, 'un destino http no se puede guardar');
[$dead] = notifyAdd('Caído', 'jsons://127.0.0.1:9/' . $secret . 'x', ['backup.failed']);

$py = getenv('NOTIFY_TEST_PYTHON');
if (!$py || !is_executable($py)) { echo "  [SKIP] envío real (define NOTIFY_TEST_PYTHON)\n"; }
else {
    // QR de verdad en PNG, como el que manda la Consigna
    $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
    $r = notifySend([$d1['id']], 'consigna.qr', 'OpencriptG · firma.ocglabel', "firma.ocglabel\nhttps://hashcodcodespace.dev/c/ABCDE.aaaaaaaaaaaaaaaa", [['name' => 'QR firma (ABCDE).png', 'b64' => base64_encode($png)]]);
    $lines = is_file("$tmp/received.jsonl") ? file("$tmp/received.jsonl") : [];
    $got = $lines ? json_decode(json_decode($lines[0], true)['body'], true) : [];
    check($r['sent'] === 1 && ($got['title'] ?? '') === 'OpencriptG · firma.ocglabel' && str_contains($got['message'] ?? '', '/c/ABCDE.'), 'Apprise entregó el aviso por HTTPS al webhook (título y enlace)');
    check(base64_decode((string)($got['attachments'][0]['base64'] ?? '')) === $png && str_contains((string)($got['attachments'][0]['filename'] ?? ''), 'QR firma'), 'con el QR en PNG adjunto, idéntico');
    check(str_contains(json_decode($lines[0], true)['path'] ?? '', "/hook/$secret"), 'llegó a la ruta del destino guardado (descifrado solo para enviar)');

    // evento automático: solo a los suscritos, y sin repetir dentro del periodo
    @unlink("$tmp/received.jsonl");
    $e1 = notifyEvent('backup.failed', 'Copia fallida', 'detalle', [], 'prueba', 600);
    $e2 = notifyEvent('backup.failed', 'Copia fallida', 'detalle', [], 'prueba', 600);
    $e3 = notifyEvent('psot.issued', 'Constancia', 'x');
    check($e1['sent'] === 1 && $e1['failed'] === 1, 'un evento va a cada destino suscrito (el caído falla sin impedir el otro)');
    check(($e2['skipped'] ?? '') === 'repetido' && ($e3['skipped'] ?? '') === 'sin destinos', 'la misma alerta no se repite; un evento sin suscriptores no envía nada');
    $deadNow = array_values(array_filter(notifyDestinations(), fn($d) => $d['id'] === $dead['id']))[0];
    check($deadNow['lastOk'] === false && $deadNow['lastError'] !== '' && !str_contains($deadNow['lastError'], $secret), 'el destino caído queda marcado con su error, sin el token');
    $direct = notifyRun(["json://$hostPort/hook"], 't', 'b');
    check($direct[0]['ok'] === false && str_contains($direct[0]['error'], 'no cifrado'), 'Apprise también rechaza por su cuenta un destino http');
    check(count(notifyLog()) >= 2 && notifyLog()[0]['event'] === 'backup.failed', 'registro de lo enviado');
}
    // una dirección que ya no se puede descifrar (otra clave de datos) no se salta en silencio
    sharedKvUpdate(NOTIFY_NS, 'destinations', function (?string $cur) use ($dead) { $l = json_decode((string)$cur, true); foreach ($l as $i => $d) if ($d['id'] === $dead['id']) $l[$i]['enc'] = base64_encode(random_bytes(64)); return ['write', json_encode($l)]; }, true);
    $u = notifySend([$dead['id']], 'test', 't', 'b');
    check($u['failed'] === 1 && str_contains($u['results'][0]['error'], 'descifrar'), 'un destino que no se puede descifrar queda marcado como fallido, con el motivo');
notifyDelete($d1['id']); if ($dead) notifyDelete($dead['id']);
check(notifyDestinations() === [], 'borrar destinos');
hcodHttpsStop($hook);
foreach (['destinations', 'log'] as $k) sharedKvDelete(NOTIFY_NS, $k);
foreach (sharedKvList(NOTIFY_NS, 'once:', 1000) as $k) sharedKvDelete(NOTIFY_NS, $k);
exec('rm -r ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
