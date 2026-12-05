<?php
declare(strict_types=1);
/**
 * Entrega firmada (docs/SIGNED_INTAKE.md): desde la ventana de inicio de sesión, cualquiera (aún sin cuenta) envía archivos y sus
 * datos al administrador. Nada de esto lo ve otra cuenta; solo /api/admin/intake/* (adminRequire()).
 *
 * Al llegar, en este orden y antes de guardar nada:
 *  1. ML-KEM-1024 (FIPS 203, Kyber-1024) encapsula un secreto para la clave pública del buzón; HKDF-SHA256 saca de él la clave
 *     AES-256-GCM de este envío. Con ella se cifran los datos personales (nombre, teléfono, cédula; y razón social y RNC si es
 *     empresa; el mensaje; los nombres de los archivos) y cada archivo.
 *  2. Dilithium-5 / ML-DSA-87 (FIPS 204) firma el manifiesto: id, hora de llegada, huellas SHA-512 de cada archivo (original y
 *     cifrado), del bloque de datos cifrado y del encapsulado, y las huellas SHA3-256 de las dos claves públicas. Cambiar un byte
 *     de cualquier cosa guardada rompe la firma o el cifrado autenticado, y el administrador lo ve al abrir el envío.
 * Una firma no cifra: el cifrado es ML-KEM-1024 + AES-256-GCM y la firma es ML-DSA-87; las dos con nivel de seguridad 5.
 *
 * Claves del buzón: se generan una vez (pqcrypto: scripts/mldsa87_access.py y scripts/mlkem1024_access.py) y las privadas se
 * guardan cifradas con la clave de datos de la plataforma (secretsEncrypt). Las públicas se publican en GET /api/intake.
 * Almacén: PostgreSQL compartido (hc_kv, ns «intake») si está activo; si no, data_storage/intake/.
 */
require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/pq-accounts-lib.php';
require_once __DIR__ . '/cedula-verify-lib.php';
if (!function_exists('secretsEncrypt')) require_once __DIR__ . '/secrets.php';

const INTAKE_NS = 'intake';
const INTAKE_VERSION = 1;
const INTAKE_DOMAIN = "hashcod-intake-v1\n";      // va delante del manifiesto firmado: la firma no sirve para otra cosa
const INTAKE_MAX_FILES = 8;
const INTAKE_MAX_FILE = 10485760;                  // 10 MB por archivo
const INTAKE_MAX_TOTAL = 26214400;                 // 25 MB por envío
const INTAKE_MAX_ITEMS = 2000;                     // tope del buzón: ruta pública, que nadie lo llene
const INTAKE_CHUNK = 4194304;                      // los archivos cifrados se guardan en trozos de 4 MB
const INTAKE_AVATARS = ['original', 'mujer'];      // las caras Notionists de «Tu límite» (lib/notionists-faces.js)

// ── utilidades ──

function intakeCanonical($v): string {
    $sort = static function ($x) use (&$sort) {
        if (!is_array($x)) return $x;
        if (!array_is_list($x)) ksort($x, SORT_STRING);
        return array_map($sort, $x);
    };
    return (string)json_encode($sort($v), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
}

function intakeFp(string $raw): string { return hash('sha3-256', $raw); }

function intakeValidId($id): bool { return is_string($id) && preg_match('/^D5-[A-Z2-7]{12}$/D', $id) === 1; }

function intakeNewId(): string {
    $abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; $s = '';
    foreach (str_split(random_bytes(12)) as $b) $s .= $abc[ord($b) & 31];
    return 'D5-' . $s;
}

function intakeKem(string $cmd, array $in): ?array {
    return pqAccountsRunScript(__DIR__ . '/scripts/mlkem1024_access.py', $cmd, $in);
}

function intakeAeadKey(string $sharedSecret, string $id): string {
    return hash_hkdf('sha256', $sharedSecret, 32, 'hashcod-intake-v1|aes-256-gcm|' . $id);
}

/** [nonce, cifrado‖etiqueta] con AES-256-GCM; el AAD ata cada parte a su envío y a su lugar. */
function intakeSeal(string $key, string $plain, string $aad): array {
    $nonce = random_bytes(12); $tag = '';
    $ct = openssl_encrypt($plain, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $nonce, $tag, $aad, 16);
    if ($ct === false) throw new RuntimeException('intake_encrypt');
    return [$nonce, $ct . $tag];
}

function intakeOpenAead(string $key, string $nonce, string $ctTag, string $aad): ?string {
    if (strlen($ctTag) < 16 || strlen($nonce) !== 12) return null;
    $pt = openssl_decrypt(substr($ctTag, 0, -16), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $nonce, substr($ctTag, -16), $aad);
    return $pt === false ? null : $pt;
}

// ── almacén ──

function intakeDir(string $sub = ''): string {
    $base = (string)(getenv('HASHCOD_INTAKE_DIR') ?: __DIR__ . '/data_storage/intake');   // las pruebas usan una carpeta temporal
    $dir = $base . ($sub !== '' ? '/' . $sub : '');
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}

function intakeLocalPath(string $key): string {
    $parts = explode('/', $key);
    foreach ($parts as $p) if ($p === '' || $p === '.' || $p === '..' || !preg_match('/^[A-Za-z0-9_.-]+$/D', $p)) throw new InvalidArgumentException('intake_key');
    $file = array_pop($parts);
    return intakeDir(implode('/', $parts)) . '/' . $file;
}

function intakePut(string $key, string $value): void {
    if (sharedKvEnabled()) { sharedKvPut(INTAKE_NS, $key, $value); return; }
    $f = intakeLocalPath($key);
    if (@file_put_contents($f, $value, LOCK_EX) === false) throw new RuntimeException('intake_unavailable');
    @chmod($f, 0600);
}

function intakeGet(string $key): ?string {
    if (sharedKvEnabled()) return sharedKvGet(INTAKE_NS, $key);
    $f = intakeLocalPath($key);
    return is_file($f) ? (string)@file_get_contents($f) : null;
}

function intakeDelete(string $key): void {
    if (sharedKvEnabled()) { sharedKvDelete(INTAKE_NS, $key); return; }
    @unlink(intakeLocalPath($key));
}

/** Crea la clave solo si no existe (dos peticiones a la vez no generan dos juegos de claves). true = la creó esta llamada. */
function intakeInsertOnce(string $key, string $value): bool {
    if (sharedKvEnabled()) return sharedKvInsertOnce(INTAKE_NS, $key, $value);
    $f = intakeLocalPath($key);
    $h = @fopen($f, 'x');
    if ($h === false) return false;
    fwrite($h, $value); fclose($h); @chmod($f, 0600);
    return true;
}

/** Los ids guardados, del más nuevo al más viejo. */
function intakeIds(): array {
    if (sharedKvEnabled()) {
        $ids = array_map(fn($k) => substr((string)$k, 5), sharedKvList(INTAKE_NS, 'item/', INTAKE_MAX_ITEMS + 10));
    } else {
        $ids = array_map(fn($f) => basename($f), glob(intakeDir('item') . '/D5-*') ?: []);
    }
    return array_values(array_filter($ids, 'intakeValidId'));
}

// ── claves del buzón ──

/** Las claves del buzón (se generan la primera vez). Las privadas solo viven descifradas en memoria. */
function intakeKeys(): array {
    static $keys = null;
    if (is_array($keys)) return $keys;
    $raw = intakeGet('keys');
    if ($raw === null) {
        $dsa = pqAccountsRun('keygen-json');
        $kem = intakeKem('keygen-json', []);
        if (!$dsa || !$kem) throw new RuntimeException('intake_crypto_unavailable');
        $set = ['v' => 1, 'createdAt' => gmdate('c'), 'dsa_pk' => $dsa['public_key_b64'], 'dsa_sk' => $dsa['secret_key_b64'],
            'kem_pk' => $kem['public_key_b64'], 'kem_sk' => $kem['secret_key_b64']];
        intakeInsertOnce('keys', secretsEncrypt((string)json_encode($set)));
        $raw = intakeGet('keys');   // la que quedó guardada, sea esta u otra que ganó la carrera
    }
    $set = json_decode(secretsDecrypt((string)$raw), true);
    if (!is_array($set) || empty($set['dsa_pk']) || empty($set['kem_sk'])) throw new RuntimeException('intake_keys_unreadable');
    $set['dsa_fp'] = intakeFp((string)base64_decode($set['dsa_pk']));
    $set['kem_fp'] = intakeFp((string)base64_decode($set['kem_pk']));
    return $keys = $set;
}

/** Lo público del buzón: algoritmos, claves públicas y sus huellas (para verificar un recibo fuera de este servidor). */
function intakePublic(): array {
    $k = intakeKeys();
    return ['signature' => ['algorithm' => 'ML-DSA-87', 'name' => 'Dilithium-5', 'publicKey' => $k['dsa_pk'], 'fingerprint' => $k['dsa_fp']],
        'encryption' => ['algorithm' => 'ML-KEM-1024 + HKDF-SHA256 + AES-256-GCM', 'publicKey' => $k['kem_pk'], 'fingerprint' => $k['kem_fp']],
        'limits' => ['files' => INTAKE_MAX_FILES, 'fileBytes' => INTAKE_MAX_FILE, 'totalBytes' => INTAKE_MAX_TOTAL], 'domain' => INTAKE_DOMAIN];
}

// ── validación ──

function intakeText($v, int $max): string {
    $s = trim(preg_replace('/\s+/u', ' ', is_string($v) ? $v : '') ?? '');
    return mb_substr($s, 0, $max + 1);
}

/** Los campos limpios, o [campo => mensaje] con lo que falta. */
function intakeValidate(array $in): array {
    $e = []; $out = [];
    $type = $in['holderType'] ?? 'persona';
    if (!in_array($type, ['persona', 'empresa'], true)) $e['holderType'] = 'Elige persona o empresa.';
    $out['holderType'] = $type === 'empresa' ? 'empresa' : 'persona';
    $out['avatar'] = in_array($in['avatar'] ?? '', INTAKE_AVATARS, true) ? $in['avatar'] : 'original';

    $name = intakeText($in['name'] ?? '', 80);
    if (mb_strlen($name) < 2 || mb_strlen($name) > 80 || preg_match('/[\x00-\x1F<>]/u', $name)) $e['name'] = 'Escribe tu nombre completo (2 a 80 caracteres).';
    $phone = intakeText($in['phone'] ?? '', 32);
    $digits = preg_replace('/\D/', '', $phone) ?? '';
    if (!preg_match('/^\+?[0-9 ().-]{7,32}$/', $phone) || strlen($digits) < 7 || strlen($digits) > 15) $e['phone'] = 'Escribe un teléfono válido, con código de país si es posible.';
    $ced = cedulaDigits(is_string($in['cedula'] ?? null) ? $in['cedula'] : '');
    if ($ced === null || !cedulaChecksumOk($ced)) $e['cedula'] = 'Escribe una cédula válida (11 dígitos).';
    $out += ['name' => $name, 'phone' => $phone, 'cedula' => $ced ? cedulaFormat($ced) : ''];

    if ($out['holderType'] === 'empresa') {
        $company = intakeText($in['company'] ?? '', 120);
        if (mb_strlen($company) < 2 || mb_strlen($company) > 120 || preg_match('/[\x00-\x1F<>]/u', $company)) $e['company'] = 'Escribe la razón social (2 a 120 caracteres).';
        $rnc = preg_replace('/\D/', '', is_string($in['rnc'] ?? null) ? $in['rnc'] : '') ?? '';
        if (strlen($rnc) !== 9 && strlen($rnc) !== 11) $e['rnc'] = 'El RNC tiene 9 dígitos (u 11 si es una cédula).';
        $out += ['company' => $company, 'rnc' => $rnc];
    }
    $msg = trim(str_replace("\r\n", "\n", is_string($in['message'] ?? null) ? $in['message'] : ''));
    if (mb_strlen($msg) > 1000 || preg_match('/[\x00-\x08\x0B-\x1F]/u', $msg)) $e['message'] = 'El mensaje admite hasta 1000 caracteres.';
    $out['message'] = $msg;
    return $e ? ['errors' => $e] : ['fields' => $out];
}

/** Nombre de archivo seguro para mostrar y descargar (sin rutas ni caracteres de control). */
function intakeFileName(string $name): string {
    $name = basename(str_replace('\\', '/', $name));
    $name = trim(preg_replace('/[\x00-\x1F\x7F"<>|:*?]/u', '', $name) ?? '');
    return mb_substr($name !== '' ? $name : 'archivo', 0, 120);
}

/** Comprueba la lista de archivos ([['name','path']]): cantidad, tamaño de cada uno y del total. Devuelve un mensaje o ''. */
function intakeCheckFiles(array $files): string {
    if (!$files) return 'Añade al menos un archivo.';
    if (count($files) > INTAKE_MAX_FILES) return 'Máximo ' . INTAKE_MAX_FILES . ' archivos por envío.';
    $total = 0;
    foreach ($files as $f) {
        $size = is_file($f['path'] ?? '') ? (int)filesize($f['path']) : -1;
        if ($size <= 0) return '«' . intakeFileName((string)($f['name'] ?? '')) . '» está vacío o no llegó completo.';
        if ($size > INTAKE_MAX_FILE) return '«' . intakeFileName((string)$f['name']) . '» pasa de 10 MB.';
        $total += $size;
    }
    return $total > INTAKE_MAX_TOTAL ? 'El envío pasa de 25 MB en total.' : '';
}

// ── recibir ──

/**
 * Cifra, firma y guarda un envío. $files = [['name' => original, 'type' => tipo declarado, 'path' => archivo temporal]].
 * Devuelve el recibo (lo que el remitente puede guardar y verificar con la clave pública).
 */
function intakeSubmit(array $fields, array $files, int $now): array {
    if (count(intakeIds()) >= INTAKE_MAX_ITEMS) return ['ok' => false, 'status' => 503, 'error' => 'El buzón del administrador está lleno. Escribe por WhatsApp.'];
    $k = intakeKeys();
    $id = intakeNewId();
    $kem = intakeKem('encaps-json', ['public_key_b64' => $k['kem_pk']]);
    if (!$kem) throw new RuntimeException('intake_crypto_unavailable');
    $kemCt = (string)base64_decode($kem['ciphertext_b64'], true);
    $key = intakeAeadKey((string)base64_decode($kem['shared_secret_b64'], true), $id);

    $plainFiles = []; $manifestFiles = []; $stored = [];
    foreach (array_values($files) as $n => $f) {
        $bytes = (string)file_get_contents($f['path']);
        [$nonce, $ct] = intakeSeal($key, $bytes, $id . '|file|' . $n);
        $name = intakeFileName((string)$f['name']);
        $plainFiles[] = ['name' => $name, 'type' => mb_substr(preg_replace('/[^\w.+\/-]/', '', (string)($f['type'] ?? '')) ?? '', 0, 100)];
        $manifestFiles[] = ['n' => $n, 'size' => strlen($bytes), 'sha512' => hash('sha512', $bytes), 'nonce' => base64_encode($nonce),
            'ctSha512' => hash('sha512', $ct), 'ctSize' => strlen($ct), 'chunks' => (int)ceil(strlen($ct) / INTAKE_CHUNK)];
        $stored[] = $ct;
        unset($bytes);
    }
    $personal = $fields; unset($personal['avatar'], $personal['holderType']);
    $personal['files'] = $plainFiles;
    [$pNonce, $pCt] = intakeSeal($key, (string)json_encode($personal, JSON_UNESCAPED_UNICODE), $id . '|personal');

    $manifest = [
        'kind' => 'hashcod-intake', 'v' => INTAKE_VERSION, 'id' => $id, 'receivedAt' => gmdate('Y-m-d\TH:i:s\Z', $now),
        'holderType' => $fields['holderType'], 'avatar' => $fields['avatar'],
        'encryption' => ['kem' => 'ML-KEM-1024', 'kdf' => 'HKDF-SHA256', 'aead' => 'AES-256-GCM', 'kemPublicKeySha3' => $k['kem_fp'], 'kemCiphertextSha512' => hash('sha512', $kemCt)],
        'personal' => ['nonce' => base64_encode($pNonce), 'ctSha512' => hash('sha512', $pCt), 'ctSize' => strlen($pCt)],
        'files' => $manifestFiles,
        'signature' => ['algorithm' => 'ML-DSA-87', 'name' => 'Dilithium-5', 'publicKeySha3' => $k['dsa_fp']],
    ];
    $message = INTAKE_DOMAIN . intakeCanonical($manifest);
    $sig = pqAccountsRun('sign-json', ['secret_key_b64' => $k['dsa_sk'], 'message' => $message]);
    if (!$sig) throw new RuntimeException('intake_crypto_unavailable');

    // primero los archivos, al final el registro: un envío a medias nunca aparece en la lista
    foreach ($stored as $n => $ct) {
        foreach (str_split($ct, INTAKE_CHUNK) as $c => $piece) intakePut("blob/$id/$n-$c", base64_encode($piece));
    }
    $record = ['manifest' => $manifest, 'signedMessage' => $message, 'signature' => $sig['signature_b64'],
        'kemCiphertext' => base64_encode($kemCt), 'personal' => base64_encode($pCt), 'seenAt' => null];
    intakePut("item/$id", (string)json_encode($record, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    return ['ok' => true, 'receipt' => intakeReceipt($record)];
}

/** El recibo del remitente: el manifiesto firmado, la firma y la clave pública. No lleva datos personales. */
function intakeReceipt(array $record): array {
    $k = intakeKeys();
    return ['id' => $record['manifest']['id'], 'receivedAt' => $record['manifest']['receivedAt'], 'algorithm' => 'ML-DSA-87 (Dilithium-5)',
        'signedMessage' => $record['signedMessage'], 'signature' => $record['signature'], 'publicKey' => $k['dsa_pk'],
        'publicKeySha3' => $k['dsa_fp'], 'signatureSha3' => intakeFp((string)base64_decode($record['signature'])),
        'files' => array_map(fn($f) => ['size' => $f['size'], 'sha512' => $f['sha512']], $record['manifest']['files'])];
}

// ── administrador ──

function intakeRecord(string $id): ?array {
    if (!intakeValidId($id)) return null;
    $r = json_decode((string)intakeGet("item/$id"), true);
    return is_array($r) && isset($r['manifest']['id']) && $r['manifest']['id'] === $id ? $r : null;
}

function intakeCiphertext(string $id, array $f): ?string {
    $ct = '';
    for ($c = 0; $c < (int)$f['chunks']; $c++) {
        $piece = intakeGet("blob/$id/{$f['n']}-$c");
        if ($piece === null) return null;
        $ct .= (string)base64_decode($piece, true);
    }
    return $ct;
}

/**
 * Comprueba un envío guardado: la firma ML-DSA-87 sobre el mensaje, que el mensaje sea el manifiesto, y que lo guardado (bloque
 * de datos, encapsulado, cada archivo cifrado) tenga las huellas firmadas. Devuelve ['ok' => bool, 'checks' => [...]].
 */
function intakeVerify(array $r, bool $files = true): array {
    $k = intakeKeys(); $m = $r['manifest'];
    $checks = [
        'signature' => pqAccountsVerify($k['dsa_pk'], (string)$r['signedMessage'], (string)$r['signature']),
        'manifest' => hash_equals(INTAKE_DOMAIN . intakeCanonical($m), (string)$r['signedMessage']),
        'publicKey' => hash_equals($k['dsa_fp'], (string)($m['signature']['publicKeySha3'] ?? '')),
        'personal' => hash_equals((string)$m['personal']['ctSha512'], hash('sha512', (string)base64_decode((string)$r['personal'], true))),
        'kem' => hash_equals((string)$m['encryption']['kemCiphertextSha512'], hash('sha512', (string)base64_decode((string)$r['kemCiphertext'], true))),
    ];
    if ($files) foreach ($m['files'] as $f) {
        $ct = intakeCiphertext($m['id'], $f);
        $checks['file' . $f['n']] = $ct !== null && hash_equals((string)$f['ctSha512'], hash('sha512', $ct));
    }
    return ['ok' => !in_array(false, $checks, true), 'checks' => $checks];
}

function intakeKeyFor(array $r): ?string {
    $kem = intakeKem('decaps-json', ['secret_key_b64' => intakeKeys()['kem_sk'], 'ciphertext_b64' => $r['kemCiphertext']]);
    return $kem ? intakeAeadKey((string)base64_decode($kem['shared_secret_b64'], true), $r['manifest']['id']) : null;
}

/** La lista del panel: lo que no es personal (los datos están cifrados; se ven al abrir cada envío). */
function intakeList(): array {
    $out = [];
    foreach (intakeIds() as $id) {
        $r = intakeRecord($id);
        if (!$r) continue;
        $m = $r['manifest'];
        $out[] = ['id' => $id, 'receivedAt' => $m['receivedAt'], 'holderType' => $m['holderType'], 'avatar' => $m['avatar'],
            'files' => count($m['files']), 'bytes' => array_sum(array_column($m['files'], 'size')), 'seen' => !empty($r['seenAt']),
            'signatureSha3' => substr(intakeFp((string)base64_decode($r['signature'])), 0, 16)];
    }
    usort($out, fn($a, $b) => strcmp($b['receivedAt'], $a['receivedAt']) ?: strcmp($b['id'], $a['id']));
    return $out;
}

/** Abre un envío para el administrador: verifica todo, descifra los datos y lo marca como visto. */
function intakeOpen(string $id): ?array {
    $r = intakeRecord($id);
    if (!$r) return null;
    $verify = intakeVerify($r);
    $key = intakeKeyFor($r);
    $plain = $key === null ? null : intakeOpenAead($key, (string)base64_decode($r['manifest']['personal']['nonce']), (string)base64_decode($r['personal']), $id . '|personal');
    $personal = $plain === null ? null : json_decode($plain, true);
    $verify['checks']['decrypt'] = is_array($personal);
    $verify['ok'] = $verify['ok'] && is_array($personal);
    if (empty($r['seenAt'])) { $r['seenAt'] = gmdate('c'); intakePut("item/$id", (string)json_encode($r, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)); }
    $files = [];
    foreach ($r['manifest']['files'] as $f) $files[] = ['n' => $f['n'], 'size' => $f['size'], 'sha512' => $f['sha512']] + ($personal['files'][$f['n']] ?? ['name' => 'archivo-' . $f['n'], 'type' => '']);
    unset($personal['files']);
    return ['id' => $id, 'manifest' => $r['manifest'], 'personal' => $personal, 'files' => $files, 'verify' => $verify,
        'receipt' => intakeReceipt($r)];
}

/** Un archivo descifrado: [nombre, bytes] o null si falta, se alteró (la etiqueta GCM no cuadra) o su huella no es la firmada. */
function intakeFile(string $id, int $n): ?array {
    $r = intakeRecord($id);
    if (!$r || !isset($r['manifest']['files'][$n])) return null;
    $f = $r['manifest']['files'][$n];
    if (!intakeVerify($r, false)['ok']) return null;
    $ct = intakeCiphertext($id, $f);
    $key = intakeKeyFor($r);
    if ($ct === null || $key === null || !hash_equals((string)$f['ctSha512'], hash('sha512', $ct))) return null;
    $bytes = intakeOpenAead($key, (string)base64_decode($f['nonce']), $ct, $id . '|file|' . $n);
    if ($bytes === null || !hash_equals((string)$f['sha512'], hash('sha512', $bytes))) return null;
    $pk = intakeOpenAead($key, (string)base64_decode($r['manifest']['personal']['nonce']), (string)base64_decode($r['personal']), $id . '|personal');
    $name = (json_decode((string)$pk, true)['files'][$n]['name'] ?? null) ?: 'archivo-' . $n;
    return [$name, $bytes];
}

function intakeRemove(string $id): bool {
    $r = intakeRecord($id);
    if (!$r) return false;
    intakeDelete("item/$id");
    foreach ($r['manifest']['files'] as $f) for ($c = 0; $c < (int)$f['chunks']; $c++) intakeDelete("blob/$id/{$f['n']}-$c");
    return true;
}
