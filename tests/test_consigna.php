<?php
/**
 * OpencriptG › Consigna (hashcod-consigna-lib.php + FileCodeBox de verdad). Arranca FileCodeBox desde una copia de third_party/filecodebox
 * en una carpeta temporal, lo configura, guarda un archivo por trozos y un texto, comprueba que un duplicado no se guarda dos veces, que el
 * enlace firmado descarga y uno falso no, y que tras BORRAR toda su carpeta (lo que pasa en cada despliegue sin Volume) la copia del
 * almacén compartido lo restaura y el mismo enlace sigue descargando.
 *
 *   CONSIGNA_TEST_PYTHON=/ruta/al/python-con-requirements HASHCOD_STATE_DATABASE_URL=postgres://… php tests/test_consigna.php
 * Sin CONSIGNA_TEST_PYTHON solo se prueban la firma y los nombres.
 */
declare(strict_types=1);
require __DIR__ . '/fixtures/https-test.php'; hcodTestTls();   // HTTPS en todo, también en las pruebas
$_SERVER['HTTP_HOST'] = '127.0.0.1:8000';
putenv('L8_DATA_ENCRYPTION_KEY=' . (getenv('L8_DATA_ENCRYPTION_KEY') ?: str_repeat('c', 64)));
$tmp = sys_get_temp_dir() . '/consigna_test_' . getmypid();
mkdir($tmp, 0700, true);
$port = random_int(21000, 29000);
putenv("HASHCOD_CONSIGNA_URL=https://127.0.0.1:$port");
putenv("HASHCOD_CONSIGNA_TLS_DIR=$tmp/tls");
putenv("HASHCOD_CONSIGNA_DATA=$tmp/fcb/data");
require_once __DIR__ . '/../hashcod-consigna-lib.php';

$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// --- firma del enlace y nombres
$s = consignaSign('553KJ');
check(preg_match('/^[a-z2-7]{16}$/', $s) === 1 && $s === consignaSign('553KJ') && $s !== consignaSign('553KK'), 'firma de 80 bits, estable y distinta por código');
check(consignaPublicPath('553KJ') === '/c/553KJ.' . $s && str_starts_with(consignaPublicUrl('553KJ'), 'https://127.0.0.1:8000/c/553KJ.'), 'enlace público https://…/c/<código>.<firma> (siempre https)');
putenv('HASHCOD_PUBLIC_ORIGIN=http://evil.example');
check(str_starts_with(consignaPublicUrl('553KJ'), 'https://'), 'un origen http:// configurado no se usa: el enlace sigue siendo https');
putenv('HASHCOD_PUBLIC_ORIGIN');
putenv('HASHCOD_CONSIGNA_URL=http://127.0.0.1:1');
$refused = false; try { consignaBase(); } catch (RuntimeException) { $refused = true; }
check($refused, 'una dirección http:// de FileCodeBox se rechaza (nada por HTTP)');
putenv("HASHCOD_CONSIGNA_URL=https://127.0.0.1:$port");
check(consignaCleanName('../../etc/passwd') === 'passwd' && consignaCleanName("a\nb:c.txt") === 'a_b_c.txt', 'nombres limpios');

// la carpeta de FileCodeBox (código y data/: base y archivos guardados) nunca se sirve directamente: solo /c/<código>.<firma>
require_once __DIR__ . '/../security.php';
check(securityIsDeniedPath('/third_party/filecodebox/data/share/data/2026/11/26/x/firma.png') && securityIsDeniedPath('/third_party/filecodebox/data/filecodebox.db')
    && !securityIsDeniedPath('/c/ABCDE.aaaaaaaaaaaaaaaa'), 'el router niega /third_party/filecodebox/ (también los guardados con extensión de imagen)');
$caddy = (string)file_get_contents(__DIR__ . '/../Caddyfile');
check(str_contains($caddy, 'not path /third_party/filecodebox/*') && preg_match('/hide [^\n]*third_party\/filecodebox/', $caddy) === 1, 'Caddy tampoco la sirve como estática');

$py = getenv('CONSIGNA_TEST_PYTHON');
if (!$py || !is_executable($py)) { echo "  [SKIP] FileCodeBox real (define CONSIGNA_TEST_PYTHON)\n"; exit($failed ? 1 : 0); }

check(consignaTlsEnsure() && str_contains((string)shell_exec('openssl x509 -in ' . escapeshellarg("$tmp/tls/cert.pem") . ' -noout -text'), 'IP Address:127.0.0.1'), 'certificado TLS propio para 127.0.0.1 (EC P-256)');
$start = function () use ($py, $tmp, $port) {
    @mkdir("$tmp/fcb/data", 0700, true);
    $p = proc_open([$py, '-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', (string)$port, '--ssl-keyfile', "$tmp/tls/key.pem", '--ssl-certfile', "$tmp/tls/cert.pem"], [1 => ['file', "$tmp/fcb.log", 'a'], 2 => ['file', "$tmp/fcb.log", 'a']], $pipes, "$tmp/fcb",
        getenv() + ['APP_ENV' => 'production', 'PYTHONDONTWRITEBYTECODE' => '1']);
    for ($i = 0; $i < 60 && !consignaUp(); $i++) usleep(250000);
    return $p;
};
$stop = function ($p) { if (is_resource($p)) { proc_terminate($p); proc_close($p); } usleep(300000); };
exec('cp -r ' . escapeshellarg(__DIR__ . '/../third_party/filecodebox') . ' ' . escapeshellarg("$tmp/fcb") . ' && rm -rf ' . escapeshellarg("$tmp/fcb/data"));
@unlink(sys_get_temp_dir() . '/hashcod-consigna-' . substr(hash('sha256', consignaBase()), 0, 12) . '.token');
$srv = $start();
check(consignaUp(), 'FileCodeBox arranca y responde por HTTPS con su certificado fijado');
$plain = @file_get_contents("http://127.0.0.1:$port/health");
check($plain === false, 'por HTTP no responde');
$other = sys_get_temp_dir() . "/consigna_other_$port"; @mkdir($other);
exec('openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 -subj /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1 -keyout ' . escapeshellarg("$other/key.pem") . ' -out ' . escapeshellarg("$other/cert.pem") . ' 2>/dev/null');
putenv("HASHCOD_CONSIGNA_TLS_DIR=$other");
check(!consignaUp(), 'con otro certificado (otro servidor en el mismo puerto) la plataforma no se conecta');
putenv("HASHCOD_CONSIGNA_TLS_DIR=$tmp/tls"); exec('rm -r ' . escapeshellarg($other));
check(consignaSetup(), 'primer arranque: configurado por la API (subidas cerradas, «para siempre»)');
check(consignaSetup(), 'configurar otra vez no cambia nada');
[$st] = consignaHttp('POST', '/share/text/', ['body' => ['text' => 'x', 'expire_value' => '1', 'expire_style' => 'forever']]);
check($st === 403, 'sin sesión de administrador nadie puede subir');
[$st, $body] = consignaHttp('POST', '/share/text/', ['headers' => ['Authorization: Bearer ' . consignaToken()], 'body' => ['text' => 'x', 'expire_value' => '1', 'expire_style' => 'day']]);
check($st === 400 || str_contains($body, '过期时间类型错误'), 'solo se admite «para siempre»');

if (!sharedKvEnabled()) echo "  [SKIP] índice y copia en el almacén compartido (HASHCOD_STATE_DATABASE_URL)\n";
else {
    sharedKvDelete(CONSIGNA_NS, 'items');
    foreach (sharedKvList(CONSIGNA_BK_NS, '', 10000) as $k) sharedKvDelete(CONSIGNA_BK_NS, $k);
    // archivo de 9 MB por trozos de 4 MB
    $bytes = random_bytes(9 * 1024 * 1024 + 123);
    [$up, $err] = consignaUploadBegin(['name' => 'firma etiqueta.ocglabel', 'tool' => 'Etiquetas', 'source' => 'codes/labels/x.ocglabel', 'size' => strlen($bytes)]);
    foreach (str_split($bytes, CONSIGNA_CHUNK) as $i => $part) $err .= consignaUploadChunk($up, $i, $part);
    check($err === '' && consignaUploadChunk($up, 0, substr($bytes, 0, CONSIGNA_CHUNK)) === '', 'subida por trozos (un reintento del mismo trozo pasa)');
    [$item, $err, $dup] = consignaUploadFinish($up);
    check($item !== null && !$dup && preg_match('/^[A-Z0-9]{5}$/', $item['code']) && $item['sha256'] === hash('sha256', $bytes), 'guardado en FileCodeBox con su código (' . ($item['code'] ?? '—') . ')');
    [$up2] = consignaUploadBegin(['name' => 'otra copia.bin', 'tool' => 'X', 'size' => strlen($bytes)]);
    foreach (str_split($bytes, CONSIGNA_CHUNK) as $i => $part) consignaUploadChunk($up2, $i, $part);
    [$again, , $dup2] = consignaUploadFinish($up2);
    check($dup2 && $again['code'] === $item['code'] && count(consignaItems()) === 1, 'el mismo archivo no se guarda dos veces: devuelve el que ya estaba');
    [$up3] = consignaUploadBegin(['name' => 'copia.bin', 'tool' => 'X', 'source' => 'lab:codes/otra/ruta.bin#' . strlen($bytes), 'size' => strlen($bytes)]);
    foreach (str_split($bytes, CONSIGNA_CHUNK) as $i => $part) consignaUploadChunk($up3, $i, $part);
    [$alias] = consignaUploadFinish($up3);
    check(in_array('lab:codes/otra/ruta.bin#' . strlen($bytes), $alias['also'] ?? [], true) && consignaItems()[0]['also'] === $alias['also'], 'un duplicado desde otra ruta queda anotado en el que ya estaba (el guardado automático no lo repite)');
    [$t, , $tdup] = consignaSaveText("AES-256-GCM\nclave: 9f86d081884c7d65", 'clave AES.txt', 'Catálogo');
    check($t !== null && !$tdup && $t['kind'] === 'text', 'un código como texto');

    // descarga pública por el enlace firmado (servida por PHP, como en la plataforma)
    file_put_contents("$tmp/serve.php", '<?php require ' . var_export(realpath(__DIR__ . '/../hashcod-consigna-lib.php'), true) . '; if (preg_match("~^/c/([A-Z0-9]{4,12})\\.([a-z2-7]{16})$~", parse_url($_SERVER["REQUEST_URI"], PHP_URL_PATH), $m)) consignaServe($m[1], $m[2]); else http_response_code(404);');
    [$webUrl, $web] = hcodHttpsServe("$tmp/serve.php", $tmp, ['HASHCOD_CONSIGNA_URL' => "https://127.0.0.1:$port", 'HASHCOD_CONSIGNA_TLS_DIR' => "$tmp/tls", 'HASHCOD_CONSIGNA_DATA' => "$tmp/fcb/data"]);
    check(str_starts_with($webUrl, 'https://'), 'la descarga pública se prueba también por HTTPS');
    $get = function (string $path) use ($webUrl): array {
        $ch = curl_init($webUrl . $path); $h = [];
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_PROXY => '', CURLOPT_NOPROXY => '*', CURLOPT_HEADERFUNCTION => function ($c, $l) use (&$h) { $p = strpos($l, ':'); if ($p) $h[strtolower(trim(substr($l, 0, $p)))] = trim(substr($l, $p + 1)); return strlen($l); }]);
        $b = curl_exec($ch); $st = curl_getinfo($ch, CURLINFO_RESPONSE_CODE); curl_close($ch);
        return [$st, (string)$b, $h];
    };
    [$st, $body, $h] = $get(consignaPublicPath($item['code']));
    check($st === 200 && $body === $bytes && str_contains($h['content-disposition'] ?? '', 'firma_etiqueta.ocglabel'), 'el enlace del QR descarga el archivo exacto (9 MB) con su nombre (FileCodeBox cambia los espacios por «_»)');
    [$st, $body] = $get(consignaPublicPath($t['code']));
    check($st === 200 && str_contains($body, 'clave: 9f86d081884c7d65'), 'el enlace de un texto lo descarga');
    [$st] = $get('/c/' . $item['code'] . '.aaaaaaaaaaaaaaaa');
    check($st === 404, 'con otra firma: 404 (sin preguntar a FileCodeBox)');
    [$st] = $get('/c/ZZZZZ.' . consignaSign('ZZZZZ'));
    check($st === 404, 'un código que no existe: 404');

    // persistencia: se borra TODO lo de FileCodeBox y se restaura de la copia
    $r = consignaBackupPush();
    check($r['ok'] && $r['files'] === 0, 'los archivos ya se copiaron al guardar (solo cambia la base: FileCodeBox cuenta las descargas)');
    $stop($srv);
    exec('rm -rf ' . escapeshellarg("$tmp/fcb/data"));
    check(!is_dir("$tmp/fcb/data"), 'carpeta de FileCodeBox borrada (como en un despliegue)');
    $p = consignaBackupPull();
    check($p['ok'] && $p['restored'] === 1 && is_file("$tmp/fcb/data/filecodebox.db"), 'restaurada desde el almacén compartido (base + archivo)');
    $srv = $start();
    @unlink(sys_get_temp_dir() . '/hashcod-consigna-' . substr(hash('sha256', consignaBase()), 0, 12) . '.token');
    [$st, $body] = $get(consignaPublicPath($item['code']));
    check($st === 200 && $body === $bytes, 'después de restaurar, el MISMO enlace del QR sigue descargando el archivo exacto');
    [$st, $body] = $get(consignaPublicPath($t['code']));
    check($st === 200 && str_contains($body, '9f86d081884c7d65'), 'y el texto también');
    $r = consignaBackupPush();
    check($r['ok'] && $r['files'] === 0, 'tras restaurar no se vuelve a copiar lo mismo');
    [$t2, , $d2] = consignaSaveText('nuevo después de restaurar', 'n.txt', 'X');
    check($t2 !== null && !$d2, 'se puede seguir guardando (la sesión de administrador se recupera sola)');
    hcodHttpsStop($web);
    sharedKvDelete(CONSIGNA_NS, 'items');
    foreach (sharedKvList(CONSIGNA_BK_NS, '', 10000) as $k) sharedKvDelete(CONSIGNA_BK_NS, $k);
}
$stop($srv);
exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
