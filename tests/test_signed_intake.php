<?php
declare(strict_types=1);
// Entrega firmada v2 (signed-intake-lib.php) con cifrado y firma de verdad, en una carpeta temporal. Quien envía y el administrador
// son un cliente Python independiente (pqcrypto + cryptography): cifra como el navegador (ML-KEM-1024 + HKDF-SHA256 + AES-256-GCM)
// y descifra como el panel, con una llave que el servidor nunca ve. Comprueba: el buzón cerrado sin llave, la llave del
// administrador, que un envío v1 (cifrado por el servidor) pasa a esa llave y la privada del servidor se borra, los límites del
// sobre, que nada personal quede en claro, la firma verificada aparte, y que cambiar un byte guardado se detecte.
// Uso: php tests/test_signed_intake.php
$tmp = sys_get_temp_dir() . '/hc-intake-' . bin2hex(random_bytes(4));
putenv('HASHCOD_INTAKE_DIR=' . $tmp);
putenv('HASHCOD_STATE_DATABASE_URL=off');
putenv('L8_DATA_ENCRYPTION_KEY=' . bin2hex(random_bytes(32)));
require __DIR__ . '/../signed-intake-lib.php';

$fails = 0;
function check(bool $ok, string $what): void { global $fails; if (!$ok) { $fails++; fwrite(STDERR, "FALLO: $what\n"); } }

// el cliente: «envelope» cifra como IntakeWindow.jsx; «open» descifra como IntakeView.jsx; «keygen» es la llave del administrador
$client = <<<'PY'
import base64, json, os, sys, hashlib
from pqcrypto.kem import ml_kem_1024 as kem
from pqcrypto.sign import ml_dsa_87 as dsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes
b64, unb64 = (lambda b: base64.b64encode(b).decode()), base64.b64decode
def key(ss, eid): return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=("hashcod-intake-v2|aes-256-gcm|" + eid).encode()).derive(ss)
cmd, req = sys.argv[1], json.load(sys.stdin)
if cmd == "keygen":
    pk, sk = kem.keygen(); print(json.dumps({"pk": b64(pk), "sk": b64(sk), "fp": hashlib.sha3_256(pk).hexdigest()}))
elif cmd == "envelope":
    pk = unb64(req["pk"]); ct, ss = kem.encaps(pk)
    eid = base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("=")
    k = AESGCM(key(ss, eid)); files = [unb64(f) for f in req["files"]]
    personal = dict(req["personal"]); personal["files"] = [{"name": n, "type": "", "size": len(b), "sha512": hashlib.sha512(b).hexdigest()} for n, b in zip(req["names"], files)]
    pn = os.urandom(12); pct = k.encrypt(pn, json.dumps(personal).encode(), (eid + "|personal").encode())
    out = {"v": 2, "eid": eid, "avatar": req.get("avatar", "original"), "adminKeySha3": hashlib.sha3_256(pk).hexdigest(), "kemCiphertext": b64(ct),
           "personal": {"nonce": b64(pn), "ct": b64(pct)}, "files": [], "cts": []}
    for n, b in enumerate(files):
        fn = os.urandom(12); out["files"].append({"nonce": b64(fn)}); out["cts"].append(b64(k.encrypt(fn, b, (eid + "|file|" + str(n)).encode())))
    print(json.dumps(out))
elif cmd == "open":
    m = req["manifest"]; eid = m["eid"]; k = AESGCM(key(kem.decaps(unb64(req["sk"]), unb64(req["kemCiphertext"])), eid))
    personal = json.loads(k.decrypt(unb64(m["personal"]["nonce"]), unb64(req["personal"]), (eid + "|personal").encode()))
    files = [b64(k.decrypt(unb64(f["nonce"]), unb64(ct), (eid + "|file|" + str(f["n"])).encode())) for f, ct in zip(m["files"], req["cts"])]
    print(json.dumps({"personal": personal, "files": files}))
elif cmd == "verify":
    dsa.verify(unb64(req["publicKey"]), req["signedMessage"].encode(), unb64(req["signature"]))
    print(json.dumps({"ok": True, "id": json.loads(req["signedMessage"].split("\n", 1)[1])["id"]}))
PY;
function py(string $cmd, array $in): ?array {
    global $client;
    $p = proc_open([pqAccountsPython(), '-I', '-c', $client, $cmd], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    fwrite($pipes[0], json_encode($in)); fclose($pipes[0]);
    $out = json_decode((string)stream_get_contents($pipes[1]), true); $err = stream_get_contents($pipes[2]); proc_close($p);
    if ($err !== '') fwrite(STDERR, "python($cmd): $err\n");
    return is_array($out) ? $out : null;
}
/** Lo que hace /api/intake con un sobre del cliente: comprobar y guardar. */
function submit(array $env): array {
    $cts = array_map(fn($c) => (string)base64_decode($c), $env['cts'] ?? []); unset($env['cts']);
    $e = intakeCheckEnvelope($env, $cts);
    return isset($e['error']) ? ['ok' => false] + $e : intakeStore($e, time());
}

// ── un envío v1, como lo guardaba la primera versión (cifrado por el servidor con su llave ML-KEM) ──
$keys = intakeKeys();
$kemSrv = intakeKem('keygen-json', []);
intakePut('keys', secretsEncrypt((string)json_encode(['v' => 1, 'dsa_pk' => $keys['dsa_pk'], 'dsa_sk' => $keys['dsa_sk'], 'kem_pk' => $kemSrv['public_key_b64'], 'kem_sk' => $kemSrv['secret_key_b64']])));
$keys = intakeKeys(true);
$old = "papel viejo del envío v1\n";
$v1 = 'D5-AAAAAAAAAAAA';
$enc = intakeKem('encaps-json', ['public_key_b64' => $kemSrv['public_key_b64']]);
$k1 = hash_hkdf('sha256', (string)base64_decode($enc['shared_secret_b64']), 32, 'hashcod-intake-v1|aes-256-gcm|' . $v1);
[$fn1, $fct1] = intakeSeal($k1, $old, "$v1|file|0");
[$pn1, $pct1] = intakeSeal($k1, (string)json_encode(['name' => 'Ana Viejo Ruiz', 'phone' => '809 555 0000', 'cedula' => '402-1234567-8', 'message' => '', 'files' => [['name' => 'viejo.txt', 'type' => 'text/plain']]]), "$v1|personal");
$m1 = ['kind' => 'hashcod-intake', 'v' => 1, 'id' => $v1, 'receivedAt' => '2026-12-05T10:00:00Z', 'holderType' => 'persona', 'avatar' => 'mujer',
    'encryption' => ['kem' => 'ML-KEM-1024', 'kdf' => 'HKDF-SHA256', 'aead' => 'AES-256-GCM', 'kemPublicKeySha3' => intakeFp((string)base64_decode($kemSrv['public_key_b64'])), 'kemCiphertextSha512' => hash('sha512', (string)base64_decode($enc['ciphertext_b64']))],
    'personal' => ['nonce' => base64_encode($pn1), 'ctSha512' => hash('sha512', $pct1), 'ctSize' => strlen($pct1)],
    'files' => [['n' => 0, 'size' => strlen($old), 'sha512' => hash('sha512', $old), 'nonce' => base64_encode($fn1), 'ctSha512' => hash('sha512', $fct1), 'ctSize' => strlen($fct1), 'chunks' => 1]],
    'signature' => ['algorithm' => 'ML-DSA-87', 'name' => 'Dilithium-5', 'publicKeySha3' => $keys['dsa_fp']]];
$msg1 = INTAKE_DOMAIN . intakeCanonical($m1);
intakePut("blob/$v1/0-0", base64_encode($fct1));
intakePut("item/$v1", (string)json_encode(['manifest' => $m1, 'signedMessage' => $msg1, 'signature' => pqAccountsRun('sign-json', ['secret_key_b64' => $keys['dsa_sk'], 'message' => $msg1])['signature_b64'],
    'kemCiphertext' => $enc['ciphertext_b64'], 'personal' => base64_encode($pct1), 'seenAt' => null], JSON_UNESCAPED_SLASHES));
check(intakeVerify(intakeRecord($v1))['ok'], 'el envío v1 de prueba verifica');

// ── sin llave del administrador el buzón está cerrado ──
check(intakePublic()['open'] === false && intakePublic()['encryption']['publicKey'] === null, 'sin llave: cerrado');
check((intakeCheckEnvelope(['v' => 2], [])['status'] ?? 0) === 503, 'sin llave no se recibe nada');

// ── la llave del administrador (creada fuera del servidor) ──
$admin = py('keygen', []);
check(!intakeSetAdminKey(base64_encode(random_bytes(100)))['ok'], 'una llave que no es ML-KEM-1024 no se acepta');
$set = intakeSetAdminKey($admin['pk']);
check($set['ok'] && $set['fingerprint'] === $admin['fp'] && $set['migrated'] === 1, 'llave registrada y el v1 pasado a ella: ' . json_encode($set));
check(empty(intakeKeys(true)['kem_sk']), 'la llave ML-KEM privada del servidor ya no existe');
check(intakePublic()['open'] === true && intakePublic()['encryption']['publicKey'] === $admin['pk'], 'GET /api/intake publica la llave del administrador');
$r1 = intakeRecord($v1);
check($r1['manifest']['v'] === 2 && $r1['manifest']['receivedAt'] === '2026-12-05T10:00:00Z' && $r1['manifest']['encryption']['by'] === 'server-migration' && intakeVerify($r1)['ok'], 'el v1 conserva id y hora, y verifica como v2');
$o1 = py('open', ['sk' => $admin['sk']] + intakeOpen($v1) + ['cts' => [base64_encode((string)intakeFile($v1, 0))]]);
check(($o1['personal']['name'] ?? '') === 'Ana Viejo Ruiz' && $o1['personal']['holderType'] === 'persona' && base64_decode($o1['files'][0]) === $old, 'el v1 se abre con la llave del administrador');

// ── un envío v2 del «navegador» ──
$f1 = random_bytes(5 * 1024 * 1024 + 17); $f2 = "texto secreto del archivo 2\n";
$personal = ['holderType' => 'empresa', 'name' => 'María Pérez', 'phone' => '+1 809 555 1234', 'cedula' => '402-1234567-8', 'company' => 'Acme Dominicana SRL', 'rnc' => '101234567', 'message' => "Hola,\nadjunto los papeles."];
$env = py('envelope', ['pk' => $admin['pk'], 'personal' => $personal, 'names' => ['Contrato.pdf', 'nota.txt'], 'files' => [base64_encode($f1), base64_encode($f2)], 'avatar' => 'gafas']);
// límites del sobre
check((submit(['adminKeySha3' => str_repeat('0', 64)] + $env)['status'] ?? 0) === 409, 'un sobre para otra llave: 409');
check((submit(['kemCiphertext' => base64_encode(random_bytes(100))] + $env)['status'] ?? 0) === 400, 'encapsulado de tamaño falso: 400');
check((submit(['eid' => '../x'] + $env)['status'] ?? 0) === 400, 'eid no válido: 400');
check((submit(['files' => array_fill(0, 9, $env['files'][0]), 'cts' => array_fill(0, 9, $env['cts'][1])] + $env)['status'] ?? 0) === 400, 'más de 8 archivos');
check((submit(['files' => [$env['files'][0]], 'cts' => [base64_encode(str_repeat('a', INTAKE_MAX_FILE + 17))]] + $env)['status'] ?? 0) === 400, 'un archivo de más de 10 MB');
check(intakeList()[0]['id'] === $v1 && count(intakeList()) === 1, 'nada de lo rechazado se guardó');
$t0 = microtime(true);
$out = submit($env);
$ms = (int)((microtime(true) - $t0) * 1000);
check($out['ok'] ?? false, 'envío aceptado: ' . json_encode($out));
$rc = $out['receipt']; $id = $rc['id'];
check(intakeValidId($id) && strlen(base64_decode($rc['signature'])) === 4627 && strlen(base64_decode($rc['publicKey'])) === 2592, 'recibo con firma ML-DSA-87 de 4627 bytes');
check($rc['files'][1]['ctSha512'] === hash('sha512', (string)base64_decode($env['cts'][1])), 'el recibo lleva la huella del archivo cifrado');
check(($ext = py('verify', $rc))['ok'] ?? false, 'la firma verifica con pqcrypto en otro proceso');

// lo guardado no contiene nada personal en claro, ni ningún archivo en claro
$all = '';
foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($tmp, FilesystemIterator::SKIP_DOTS)) as $f) {
    $raw = (string)file_get_contents((string)$f);
    $all .= $raw . (str_contains((string)$f, '/blob/') ? (string)base64_decode($raw) : '');
}
foreach (['María Pérez', '402-1234567-8', '40212345678', '+1 809 555 1234', 'Acme Dominicana SRL', '101234567', 'Contrato.pdf', 'texto secreto del archivo 2', 'adjunto los papeles', 'empresa', 'Ana Viejo Ruiz', 'papel viejo', substr($f1, 1000, 64)] as $needle)
    check(!str_contains($all, $needle), '«' . (mb_check_encoding($needle, 'UTF-8') ? $needle : 'bytes del archivo 1') . '» no queda en claro');
check(!str_contains($all, $admin['sk']) && !str_contains($all, substr($admin['sk'], 100, 60)), 'la llave privada del administrador no está en el servidor');

// ── administrador ──
$list = intakeList();
check(count($list) === 2 && $list[0]['id'] === $id && $list[0]['avatar'] === 'gafas' && !$list[0]['seen'] && !isset($list[0]['holderType']), 'la lista no lleva datos (ni persona/empresa)');
$open = intakeOpen($id);
check($open['verify']['ok'] && !isset($open['personal']['name']) && is_string($open['personal']), 'abrir verifica y entrega solo lo cifrado');
check(intakeList()[0]['seen'] === true, 'abrir lo marca como visto');
$cts = [base64_encode((string)intakeFile($id, 0)), base64_encode((string)intakeFile($id, 1))];
$dec = py('open', ['sk' => $admin['sk']] + $open + ['cts' => $cts]);
check(($dec['personal']['company'] ?? '') === 'Acme Dominicana SRL' && $dec['personal']['message'] === "Hola,\nadjunto los papeles." && $dec['personal']['files'][0]['name'] === 'Contrato.pdf', 'el administrador descifra los datos');
check(base64_decode($dec['files'][0]) === $f1 && base64_decode($dec['files'][1]) === $f2 && $dec['personal']['files'][1]['sha512'] === hash('sha512', $f2), 'y los archivos, idénticos (más de un trozo de 4 MB)');
check(intakeFile($id, 7) === null, 'archivo que no existe');

// ── manipulación: un byte cambiado en cualquier sitio se detecta ──
$item = "$tmp/item/$id";
$orig = file_get_contents($item);
$flip = function (string $b64): string { $raw = base64_decode($b64); $raw[10] = chr(ord($raw[10]) ^ 1); return base64_encode($raw); };
$cases = [
    'mensaje firmado' => function (array $r) { $r['signedMessage'] = str_replace('"avatar":"gafas"', '"avatar":"original"', $r['signedMessage']); return $r; },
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

// ── cambiar la llave: lo nuevo va a la nueva; la anterior queda anotada ──
$admin2 = py('keygen', []);
$set2 = intakeSetAdminKey($admin2['pk']);
check($set2['ok'] && $set2['migrated'] === 0 && intakeAdminKey()['previous'] === [$admin['fp']], 'llave cambiada; la anterior queda en la lista');
check((submit($env)['status'] ?? 0) === 409, 'un sobre para la llave anterior ya no se acepta');

// ── borrar ──
check(intakeRemove($id) && count(intakeList()) === 1 && glob("$tmp/blob/$id/*") === [] && !intakeRemove($id), 'borrar quita el registro y los archivos');

exec('rm -rf ' . escapeshellarg($tmp));
if ($fails) { fwrite(STDERR, "$fails fallo(s)\n"); exit(1); }
echo "OK signed-intake v2: cifrado en el cliente (ML-KEM-1024 + AES-256-GCM) para la llave del administrador, el servidor sin llave privada ML-KEM, v1 migrado, firma ML-DSA-87 verificada aparte, nada en claro, 6 manipulaciones detectadas, envío en {$ms} ms\n";
