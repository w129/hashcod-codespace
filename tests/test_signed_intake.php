<?php
declare(strict_types=1);
// Entrega firmada (signed-intake-lib.php): cifrado ML-KEM-1024 + AES-256-GCM y firma ML-DSA-87 de verdad (pqcrypto), en una
// carpeta temporal. Comprueba: validación, que nada personal quede en claro en lo guardado, la firma, el descifrado, y que cambiar
// un byte de cualquier parte guardada se detecte. Uso: php tests/test_signed_intake.php
$tmp = sys_get_temp_dir() . '/hc-intake-' . bin2hex(random_bytes(4));
putenv('HASHCOD_INTAKE_DIR=' . $tmp);
putenv('HASHCOD_STATE_DATABASE_URL=off');
putenv('L8_DATA_ENCRYPTION_KEY=' . bin2hex(random_bytes(32)));
require __DIR__ . '/../signed-intake-lib.php';

$fails = 0;
function check(bool $ok, string $what): void { global $fails; if (!$ok) { $fails++; fwrite(STDERR, "FALLO: $what\n"); } }

// ── validación ──
$bad = intakeValidate(['holderType' => 'empresa', 'name' => 'A', 'phone' => '12', 'cedula' => '001-0000000-0', 'company' => '', 'rnc' => '12']);
check(array_keys($bad['errors'] ?? []) === ['name', 'phone', 'cedula', 'company', 'rnc'], 'los cinco campos inválidos se marcan: ' . json_encode(array_keys($bad['errors'] ?? [])));
check(isset(intakeValidate(['holderType' => 'otro'])['errors']['holderType']), 'tipo desconocido');
check(isset(intakeValidate(['name' => 'Ana', 'phone' => '8095551234', 'cedula' => '40212345670', 'message' => str_repeat('x', 1001)])['errors']['message']), 'mensaje largo');
// una cédula con su dígito verificador correcto (Luhn de la JCE)
$base = '4021234567'; $sum = 0;
for ($i = 0; $i < 10; $i++) { $n = (int)$base[$i] * ($i % 2 ? 2 : 1); $sum += $n > 9 ? $n - 9 : $n; }
$ced = $base . ((10 - $sum % 10) % 10);
$ok = intakeValidate(['holderType' => 'empresa', 'avatar' => 'mujer', 'name' => '  María   Pérez ', 'phone' => '+1 809 555 1234', 'cedula' => $ced,
    'company' => 'Acme Dominicana SRL', 'rnc' => '1-01-23456-7', 'message' => "Hola,\nadjunto los papeles."]);
check(isset($ok['fields']), 'empresa válida: ' . json_encode($ok));
$fields = $ok['fields'];
check($fields['name'] === 'María Pérez' && $fields['rnc'] === '101234567' && $fields['cedula'] === cedulaFormat($ced) && $fields['avatar'] === 'mujer', 'campos limpios');
check(intakeValidate(['avatar' => '<svg>'] + $fields)['fields']['avatar'] === 'original', 'una cara que no existe vuelve a la original');

// ── archivos ──
$f1 = "$tmp-a.pdf"; $f2 = "$tmp-b.txt";
file_put_contents($f1, random_bytes(5 * 1024 * 1024 + 17));   // más de un trozo de 4 MB
file_put_contents($f2, "texto secreto del archivo 2\n");
check(intakeCheckFiles([]) !== '', 'sin archivos');
check(intakeCheckFiles(array_fill(0, 9, ['name' => 'x', 'path' => $f2])) !== '', 'más de 8');
$big = "$tmp-big.bin"; file_put_contents($big, str_repeat('a', INTAKE_MAX_FILE + 1));
check(str_contains(intakeCheckFiles([['name' => 'grande.bin', 'path' => $big]]), '10 MB'), 'archivo de más de 10 MB');
check(intakeCheckFiles([['name' => 'a.pdf', 'path' => $f1], ['name' => 'b.txt', 'path' => $f2]]) === '', 'dos archivos válidos');
check(intakeFileName('../../etc/pa"ss<wd>.txt') === 'passwd.txt' && intakeFileName("..\\x\\\x01") === 'archivo', 'nombre sin rutas ni caracteres de control');

// ── recibir ──
$t0 = microtime(true);
$out = intakeSubmit($fields, [['name' => 'Contrato.pdf', 'type' => 'application/pdf', 'path' => $f1], ['name' => 'nota.txt', 'type' => 'text/plain', 'path' => $f2]], 1764950000);
$ms = (int)((microtime(true) - $t0) * 1000);
check($out['ok'] ?? false, 'envío aceptado');
$rc = $out['receipt']; $id = $rc['id'];
check(intakeValidId($id), 'id D5-…');
check($rc['files'][1]['sha512'] === hash('sha512', "texto secreto del archivo 2\n"), 'el recibo lleva la huella del archivo original');
check(strlen(base64_decode($rc['signature'])) === 4627, 'firma ML-DSA-87 de 4627 bytes');
check(strlen(base64_decode($rc['publicKey'])) === 2592, 'clave pública ML-DSA-87 de 2592 bytes');

// lo guardado no contiene nada personal en claro
$all = '';
foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($tmp, FilesystemIterator::SKIP_DOTS)) as $f) {
    $raw = (string)file_get_contents((string)$f);
    $all .= $raw . (str_contains((string)$f, '/blob/') ? (string)base64_decode($raw) : '');   // los trozos se guardan en base64
}
// valores completos: un trozo corto («Acme») aparece por azar en megas de base64 y no prueba nada
foreach (['María Pérez', $ced, cedulaFormat($ced), '+1 809 555 1234', 'Acme Dominicana SRL', '101234567', 'Contrato.pdf', 'texto secreto del archivo 2', 'adjunto los papeles'] as $needle)
    check(!str_contains($all, $needle), "«{$needle}» no queda en claro");
check(!str_contains($all, intakeKeys()['dsa_sk']) && !str_contains($all, intakeKeys()['kem_sk']), 'las claves privadas no quedan en claro');

// la firma verifica con pqcrypto por fuera de PHP (otro proceso, solo la clave pública y el mensaje del recibo)
$py = <<<'PY'
import base64, json, sys
from pqcrypto.sign import ml_dsa_87 as m
r = json.load(sys.stdin)
m.verify(base64.b64decode(r["publicKey"]), r["signedMessage"].encode(), base64.b64decode(r["signature"]))
man = json.loads(r["signedMessage"].split("\n", 1)[1])
print(json.dumps({"ok": True, "id": man["id"], "files": [f["sha512"] for f in man["files"]]}))
PY;
$p = proc_open([pqAccountsPython(), '-I', '-c', $py], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
fwrite($pipes[0], json_encode($rc)); fclose($pipes[0]);
$ext = json_decode((string)stream_get_contents($pipes[1]), true); $err = stream_get_contents($pipes[2]); proc_close($p);
check(($ext['ok'] ?? false) && $ext['id'] === $id && $ext['files'] === array_column($rc['files'], 'sha512'), 'verificación independiente con pqcrypto: ' . $err);

// ── administrador ──
$list = intakeList();
check(count($list) === 1 && $list[0]['id'] === $id && $list[0]['files'] === 2 && !$list[0]['seen'] && !isset($list[0]['personal']), 'la lista no lleva datos personales');
$open = intakeOpen($id);
check($open['verify']['ok'] ?? false, 'todo verifica: ' . json_encode($open['verify'] ?? null));
check(($open['personal']['name'] ?? '') === 'María Pérez' && $open['personal']['company'] === 'Acme Dominicana SRL' && $open['personal']['message'] === "Hola,\nadjunto los papeles.", 'datos descifrados');
check($open['files'][0]['name'] === 'Contrato.pdf' && $open['files'][1]['type'] === 'text/plain', 'nombres descifrados');
check(intakeList()[0]['seen'] === true, 'abrir lo marca como visto');
[$name, $bytes] = intakeFile($id, 0);
check($name === 'Contrato.pdf' && $bytes === file_get_contents($f1), 'archivo 1 idéntico al subido (más de un trozo)');
check(intakeFile($id, 1)[1] === "texto secreto del archivo 2\n", 'archivo 2 idéntico');
check(intakeFile($id, 7) === null, 'archivo que no existe');

// ── manipulación: un byte cambiado en cualquier sitio se detecta ──
$item = "$tmp/item/$id";
$orig = file_get_contents($item);
$flip = function (string $b64): string { $raw = base64_decode($b64); $raw[10] = chr(ord($raw[10]) ^ 1); return base64_encode($raw); };
$cases = [
    'mensaje firmado' => function (array $r) { $r['signedMessage'] = str_replace('"avatar":"mujer"', '"avatar":"original"', $r['signedMessage']); return $r; },
    'manifiesto' => function (array $r) { $r['manifest']['receivedAt'] = '2020-01-01T00:00:00Z'; return $r; },
    'firma' => fn(array $r) => ['signature' => $flip($r['signature'])] + $r,
    'datos cifrados' => fn(array $r) => ['personal' => $flip($r['personal'])] + $r,
    'encapsulado' => fn(array $r) => ['kemCiphertext' => $flip($r['kemCiphertext'])] + $r,
];
foreach ($cases as $what => $mut) {
    file_put_contents($item, json_encode($mut(json_decode($orig, true)), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    check(!(intakeOpen($id)['verify']['ok'] ?? true), "se detecta un cambio en: $what");
    check(intakeFile($id, 1) === null, "no se entrega el archivo con un cambio en: $what");
}
file_put_contents($item, $orig);
$blob = "$tmp/blob/$id/0-1";
$b = file_get_contents($blob);
file_put_contents($blob, $flip($b));
$v = intakeOpen($id)['verify'];
check(!$v['ok'] && $v['checks']['file0'] === false && $v['checks']['file1'] === true, 'un byte en el archivo 1 cifrado se detecta y se señala');
check(intakeFile($id, 0) === null && intakeFile($id, 1) !== null, 'el archivo alterado no se entrega; el otro sí');
file_put_contents($blob, $b);
check(intakeOpen($id)['verify']['ok'], 'restaurado vuelve a verificar');

// ── borrar ──
check(intakeRemove($id) && intakeList() === [] && glob("$tmp/blob/$id/*") === [] && !intakeRemove($id), 'borrar quita el registro y los archivos');

exec('rm -rf ' . escapeshellarg($tmp) . ' ' . escapeshellarg("$tmp-a.pdf") . ' ' . escapeshellarg("$tmp-b.txt") . ' ' . escapeshellarg("$tmp-big.bin"));
if ($fails) { fwrite(STDERR, "$fails fallo(s)\n"); exit(1); }
echo "OK signed-intake: validación, ML-KEM-1024 + AES-256-GCM, firma ML-DSA-87 verificada aparte, nada personal en claro, 6 manipulaciones detectadas (mensaje, manifiesto, firma, datos, encapsulado, archivo), envío en {$ms} ms\n";
