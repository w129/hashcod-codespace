<?php
/** Códigos del certificado PSOT (OpencriptG › PSOT): validación, firma dentro de la credencial y página 3 del PDF. Uso: php tests/test_constancia_codes.php */
require __DIR__ . '/fixtures/https-test.php'; hcodTestTls();
$tmp = sys_get_temp_dir() . '/constancia_codes_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
require __DIR__ . '/fixtures/constancia-test-db.php';
putenv('HASHCOD_SEAL_DOMAIN=hashcodcodespace.dev');
putenv('HASHCOD_TSA2_URL=off');
putenv('HASHCOD_SEAL_KEY_ID=key-2026-01');
putenv('HASHCOD_SEAL_ED25519_SEED_B64=' . base64_encode(random_bytes(32)));
require_once __DIR__ . '/../constancia-lib.php';

$failed = 0;
function rowOf(PDO $pdo, string $n): array { $st = $pdo->prepare('SELECT * FROM constancias WHERE number=?'); $st->execute([$n]); return constanciaRowOut($pdo, $st->fetch()); }
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// --- validación
$good = [['kind' => 'qr', 'label' => 'Código del laboratorio', 'value' => "OCG-AES256\nb7f1c2"], ['kind' => 'barcode', 'label' => 'Lote', 'value' => 'OCG-2026-000123'],
    ['kind' => 'text', 'value' => "sha256: 9f86d081884c7d65\nkey: 4b227777d4dd1fc6"]];
[$codes, $e] = constanciaValidateCodes($good);
check(!$e && count($codes) === 3 && $codes[2] === ['kind' => 'text', 'value' => "sha256: 9f86d081884c7d65\nkey: 4b227777d4dd1fc6"] && $codes[0]['label'] === 'Código del laboratorio', 'tres códigos válidos (QR, Code 128, texto) se aceptan tal cual, en orden');
check(constanciaValidateCodes(null) === [null, []] && constanciaValidateCodes([]) === [null, []], 'sin códigos: nada');
check(constanciaValidateCodes(array_fill(0, 7, ['kind' => 'text', 'value' => 'x']))[1] === ['codes' => 'too_many'], 'máximo seis códigos');
check(constanciaValidateCodes([['kind' => 'barcode', 'value' => 'ñandú']])[1] === ['codes' => '0:barcode'], 'Code 128: solo ASCII imprimible');
check(constanciaValidateCodes([['kind' => 'barcode', 'value' => str_repeat('A', 49)]])[1] === ['codes' => '0:barcode'], 'Code 128: máximo 48 caracteres');
check(constanciaValidateCodes([['kind' => 'qr', 'value' => str_repeat('q', 601)]])[1] === ['codes' => '0:qr'], 'QR: máximo 600 caracteres');
check(constanciaValidateCodes([['kind' => 'text', 'value' => "a\x07b"]])[1] === ['codes' => '0:text'], 'texto: sin caracteres de control');
check(constanciaValidateCodes([['kind' => 'svg', 'value' => 'x']])[1] === ['codes' => '0:kind'], 'tipo desconocido');
check(constanciaValidateCodes([['kind' => 'qr', 'value' => '   ']])[1] === ['codes' => '0:qr'], 'valor vacío');
check(constanciaValidateCodes(['a' => ['kind' => 'qr', 'value' => 'x']])[1] === ['codes' => 'invalid'], 'tiene que ser una lista');

// --- TSA local y emisión con códigos
$tsaDir = $tmp . '/tsa'; mkdir($tsaDir);
$sh = fn($cmd) => constanciaRun(['bash', '-c', $cmd])[0] === 0;
$ok = $sh("cd $tsaDir && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null"
    . " && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null"
    . " && printf 'extendedKeyUsage=critical,timeStamping\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial");
file_put_contents("$tsaDir/tsa.cnf", "[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = $tsaDir\nserial = \$dir/tsaserial\ncrypto_device = builtin\nsigner_cert = \$dir/tsa.crt\ncerts = \$dir/cacert.pem\nsigner_key = \$dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n");
[$tsaUrl, $srv] = hcodHttpsServe(__DIR__ . '/fixtures/local-tsa.php', $tsaDir, ['TSA_DIR' => $tsaDir]);
usleep(700000);
check($ok, 'CA y TSA de prueba');
putenv("HASHCOD_TSA_URL=$tsaUrl/");
$base = ['holderType' => 'persona_fisica', 'holderName' => 'Ana Pérez', 'assetName' => 'Contrato OCG', 'assetType' => 'output', 'version' => '1',
    'aiUse' => 'none', 'visibility' => 'public', 'declaration' => true, 'digest' => hash('sha512', 'activo')];
try { constanciaSeal($base + ['codes' => [['kind' => 'barcode', 'value' => 'ñ']]]); check(false, 'un código inválido no gasta número'); }
catch (InvalidArgumentException $x) { check(json_decode($x->getMessage(), true) === ['codes' => '0:barcode'], 'un código inválido se rechaza antes de firmar'); }
$r = constanciaSeal($base + ['codes' => $good]);
check(str_ends_with($r['number'], '-000001'), 'el código inválido no gastó número: la primera emitida es la 000001');
$pdo = constanciaDb();
$row = rowOf($pdo, $r['number']);
$cred = json_decode($row['credential_json'], true);
check(($cred['credentialSubject']['codes'] ?? null) === $codes, 'los códigos van dentro de la credencial firmada (credentialSubject.codes)');
$files = constanciaReadCod((string)$row['cod']);
$ca = $tsaDir . '/cacert.pem';
check(constanciaVerifyPackage($files, constanciaDidDocument(), $ca)['ok'], 'el paquete .cod con códigos verifica');
$t = $files; $cr = json_decode($t['credential.json'], true); $cr['credentialSubject']['codes'][1]['value'] = 'OCG-2026-999999'; $t['credential.json'] = constanciaJcs($cr);
check(!array_column(constanciaVerifyPackage($t, constanciaDidDocument(), $ca)['checks'], 'ok', 'id')['signature'], 'cambiar un código rompe la firma');

$pdf = constanciaRenderPdf($row);
file_put_contents($tmp . '/c.pdf', $pdf);
if ($out = getenv('CONSTANCIA_CODES_OUT')) copy($tmp . '/c.pdf', $out);   // para mirar la página 3
[, $info] = constanciaRun(['pdfinfo', $tmp . '/c.pdf']);
check(str_contains($info, 'Pages:           3'), 'con códigos el PDF tiene tres páginas');
[, $txt] = constanciaRun(['pdftotext', '-f', '3', '-l', '3', '-layout', $tmp . '/c.pdf', '-']);
check(str_contains($txt, 'Códigos del certificado') && str_contains($txt, 'Código del laboratorio') && str_contains($txt, 'OCG-2026-000123') && str_contains($txt, 'key: 4b227777d4dd1fc6') && str_contains($txt, 'Página 3 de 3'),
    'la página 3 muestra los códigos con su etiqueta y su valor');
[, $fonts] = constanciaRun(['pdffonts', $tmp . '/c.pdf']);
check(!preg_match('/\n(?!name|---)\S+\s+\S+\s+\S+\s+no\s/', $fonts), 'todas las fuentes siguen incrustadas (PDF/A)');
// el QR y el Code 128 se leen: zbarimg si está instalado
if (trim((string)shell_exec('command -v zbarimg'))) {
    constanciaRun(['pdftoppm', '-f', '3', '-l', '3', '-r', '200', '-png', $tmp . '/c.pdf', $tmp . '/p3']);
    $png = glob($tmp . '/p3*.png')[0] ?? '';
    [, $scan] = constanciaRun(['zbarimg', '-q', $png]);
    check(str_contains($scan, 'CODE-128:OCG-2026-000123') && str_contains($scan, "QR-Code:OCG-AES256"), 'zbarimg lee el Code 128 y el QR de la página 3');
} else echo "  [SKIP] lectura de los códigos (instala zbar-tools)\n";
// peor caso: seis códigos, Code 128 de 48 caracteres, QR de 600 y texto de 13 líneas: todo se lee y nada se sale de la página
$long48 = substr('OCG-' . str_repeat('7F3A9C', 8), 0, 44) . '-END';   // 48 caracteres
$uuid = '829e6094-79b4-4044-8db9-782a0bee9deb';
$qr600 = 'https://hashcodcodespace.dev/verify/x?d=' . str_repeat('a1b2c3d4e5', 56);
$six = [['kind' => 'barcode', 'label' => 'Lote largo', 'value' => $long48], ['kind' => 'qr', 'label' => 'QR grande', 'value' => $qr600],
    ['kind' => 'text', 'label' => 'Trece líneas', 'value' => implode("\n", array_map(fn($n) => "línea $n: " . str_repeat('x', 20), range(1, 13)))],
    ['kind' => 'barcode', 'label' => 'UUID', 'value' => $uuid], ['kind' => 'qr', 'value' => 'OCG corto'], ['kind' => 'text', 'value' => 'fin']];
check(strlen($long48) === 48 && mb_strlen($qr600) === 600 && !constanciaValidateCodes($six)[1], 'peor caso válido (48 · 600 · 13 líneas · 6 códigos)');
$rw = constanciaSeal($base + ['codes' => $six]);
file_put_contents($tmp . '/w.pdf', constanciaRenderPdf(rowOf($pdo, $rw['number'])));
if ($out = getenv('CONSTANCIA_CODES_OUT')) copy($tmp . '/w.pdf', preg_replace('/\.pdf$/', '-6.pdf', $out));
[, $infoW] = constanciaRun(['pdfinfo', $tmp . '/w.pdf']);
preg_match('/Pages:\s+(\d+)/', $infoW, $pm); $pagesW = (int)($pm[1] ?? 0);
[, $txtW] = constanciaRun(['pdftotext', '-f', '3', '-layout', $tmp . '/w.pdf', '-']);
check($pagesW >= 3 && $pagesW <= 4 && str_contains($txtW, "Página $pagesW de $pagesW") && substr_count($txtW, '/6') === 6, "seis códigos densos: lo que no cabe a tamaño legible sigue en la página siguiente ($pagesW páginas)");
if (trim((string)shell_exec('command -v zbarimg'))) {
    $scanW = '';
    for ($pg = 3; $pg <= $pagesW; $pg++) {
        constanciaRun(['pdftoppm', '-f', (string)$pg, '-l', (string)$pg, '-r', '200', '-png', '-singlefile', $tmp . '/w.pdf', $tmp . "/w$pg"]);
        $scanW .= constanciaRun(['zbarimg', '-q', $tmp . "/w$pg.png"])[1];
    }
    check(str_contains($scanW, "CODE-128:$long48") && str_contains($scanW, "CODE-128:$uuid"), 'los dos Code 128 se leen (48 caracteres y UUID)');
    check(str_contains($scanW, "QR-Code:$qr600") && str_contains($scanW, 'QR-Code:OCG corto'), 'los dos QR se leen (600 caracteres y corto)');
}
// --- laboratorio OpencriptG: huella DVC-FP/1 del activo y procedencia de cada código, firmadas
$dig = $base['digest'];
$dvc = ['protocol' => 'DVC-FP/1', 'id' => 'DVC1-ABCD-EFGH-IJKL-MNOP-QRST-UVWX', 'merkle' => str_repeat('ab', 32), 'srcHash' => hash('sha256', hex2bin($dig)), 'engine' => '1.0.0'];
$labIn = ['app' => 'OpencriptG', 'version' => '10.1.0', 'tool' => 'PSOT', 'dvc' => $dvc];
[$lab, $le] = constanciaValidateLaboratory($labIn, $dig);
check(!$le && $lab['dvc']['id'] === $dvc['id'] && $lab['dvc']['basis'] === 'canonical' && $lab['dvc']['input'] === 'asset-digest', 'bloque del laboratorio válido (OpencriptG · PSOT · DVC-FP/1)');
check(constanciaValidateLaboratory(['dvc' => ['srcHash' => str_repeat('0', 64)] + $dvc] + $labIn, $dig)[1] === ['laboratory' => 'dvc_mismatch'], 'una huella DVC de otro activo se rechaza (srcHash ≠ SHA-256 de la huella del activo)');
check(constanciaValidateLaboratory(['app' => 'Otro'] + $labIn, $dig)[1] === ['laboratory' => 'invalid'], 'solo OpencriptG puede figurar como laboratorio');
check(constanciaValidateLaboratory(['dvc' => ['id' => 'xx'] + $dvc] + $labIn, $dig)[1] === ['laboratory' => 'dvc_invalid'], 'formato DVC1-… obligatorio');
check(constanciaValidateCodes([['kind' => 'qr', 'value' => 'x', 'source' => ['origin' => 'magia']]])[1] === ['codes' => '0:source'], 'origen del código: manual, historial o catálogo');
$withSrc = [['kind' => 'barcode', 'label' => 'Clave AES', 'value' => 'OCG-AES-0001', 'source' => ['origin' => 'catalogo', 'type' => 'AES-256 Key', 'std' => 'NIST FIPS 197']],
    ['kind' => 'text', 'value' => 'nota', 'source' => ['origin' => 'manual']]];
$rl = constanciaSeal($base + ['codes' => $withSrc, 'laboratory' => $labIn]);
$credL = json_decode(rowOf($pdo, $rl['number'])['credential_json'], true)['credentialSubject'];
check(($credL['laboratory']['dvc']['id'] ?? '') === $dvc['id'] && ($credL['codes'][0]['source']['std'] ?? '') === 'NIST FIPS 197', 'laboratorio y procedencia van dentro de la credencial firmada');
file_put_contents($tmp . '/l.pdf', constanciaRenderPdf(rowOf($pdo, $rl['number'])));
if ($out = getenv('CONSTANCIA_CODES_OUT')) copy($tmp . '/l.pdf', preg_replace('/\.pdf$/', '-lab.pdf', $out));
[, $p1] = constanciaRun(['pdftotext', '-f', '1', '-l', '1', '-layout', $tmp . '/l.pdf', '-']);
[, $p3] = constanciaRun(['pdftotext', '-f', '3', '-l', '3', '-layout', $tmp . '/l.pdf', '-']);
check(str_contains($p1, 'Emitida desde el laboratorio OpencriptG 10.1.0') && str_contains($p1, $dvc['id']) && str_contains($p1, 'emitida desde el laboratorio OpencriptG'),
    'página 1: ficha del laboratorio con la huella DVC-FP/1');
check(str_contains($p3, 'Catálogo OpencriptG · AES-256 Key · NIST FIPS 197') && str_contains($p3, 'SHA-256 ' . substr(hash('sha256', 'OCG-AES-0001'), 0, 24)), 'página 3: procedencia del código y SHA-256 de su valor');
[, $p2] = constanciaRun(['pdftotext', '-f', '2', '-l', '2', '-layout', $tmp . '/l.pdf', '-']);
check(str_contains($p2, 'OpencriptG 10.1.0') && str_contains($p2, 'DVC1-ABCD'), 'página 2: el anexo recoge el laboratorio y la huella DVC');
// peor caso del anexo: IA con procedencia completa, licencia, descripción y laboratorio: nada se sale de su sitio
$worst = ['aiUse' => 'generated', 'license' => 'CC BY-NC-SA 4.0', 'description' => str_repeat('Descripción larga del activo. ', 15),
    'aiProvenance' => ['generator' => 'Modelo de imagen v3 con ajustes finos del estudio', 'humanContribution' => str_repeat('Edición manual. ', 20), 'promptSha512' => hash('sha512', 'prompt')],
    'laboratory' => $labIn, 'codes' => $withSrc] + $base;
$rx = constanciaSeal($worst);
$errFile = $tmp . '/render.err';
$rowX = rowOf($pdo, $rx['number']);
file_put_contents($tmp . '/x.pdf', constanciaRenderPdf($rowX));
if ($out = getenv('CONSTANCIA_CODES_OUT')) copy($tmp . '/x.pdf', preg_replace('/\.pdf$/', '-worst.pdf', $out));
[, $p2x] = constanciaRun(['pdftotext', '-f', '2', '-l', '2', '-layout', $tmp . '/x.pdf', '-']);
check(str_contains($p2x, 'Declaración del solicitante') && str_contains($p2x, 'Huella del prompt') && str_contains($p2x, 'DVC1-ABCD') && str_contains($p2x, 'Licencia'), 'anexo completo en el peor caso (IA, licencia, descripción y laboratorio)');
// los cinco sellos de integridad (con segunda TSA): nada de la página 1 pasa del margen derecho (x ≤ 537 de 595 pt)
$row5 = $rowX; $row5['anchors_json'] = json_encode([['role' => 'primary', 'status' => 'ok'], ['role' => 'external', 'status' => 'ok']]);
file_put_contents($tmp . '/f.pdf', constanciaRenderPdf($row5));
if ($out = getenv('CONSTANCIA_CODES_OUT')) copy($tmp . '/f.pdf', preg_replace('/\.pdf$/', '-five.pdf', $out));
[, $bbox] = constanciaRun(['pdftotext', '-f', '1', '-l', '1', '-bbox', $tmp . '/f.pdf', '-']);
// zona de contenido (entre la cabecera y el pie, que van alineados con el marco a 44 pt): las tarjetas terminan en x = 537
preg_match_all('/yMin="([\d.]+)" xMax="([\d.]+)"[^>]*>([^<]*)</', $bbox, $wm, PREG_SET_ORDER);
$outside = array_filter($wm, fn($m) => (float)$m[1] > 110 && (float)$m[1] < 770 && (float)$m[2] > 537.5);
$wm = array_map(fn($m) => [$m[0], $m[2], $m[3]], $wm);
check(str_contains($bbox, 'Anclaje') && str_contains($bbox, 'Credencial') && !$outside, 'página 1 con los cinco sellos: nada se sale del margen' . ($outside ? ' (' . implode(', ', array_map(fn($m) => $m[3], $outside)) . ')' : ''));
$plain = constanciaSeal($base);
file_put_contents($tmp . '/p.pdf', constanciaRenderPdf(rowOf($pdo, $plain['number'])));
[, $info2] = constanciaRun(['pdfinfo', $tmp . '/p.pdf']);
check(str_contains($info2, 'Pages:           2') && !isset(json_decode(rowOf($pdo, $plain['number'])['credential_json'], true)['credentialSubject']['codes']), 'sin códigos: dos páginas y la credencial no cambia de forma');

hcodHttpsStop($srv);
constanciaRun(['rm', '-rf', $tmp]);
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
