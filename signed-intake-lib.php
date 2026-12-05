<?php
declare(strict_types=1);
/**
 * Entrega firmada (docs/SIGNED_INTAKE.md): desde la ventana de inicio de sesión, cualquiera (aún sin cuenta) envía archivos y sus
 * datos al administrador. Solo /api/admin/intake/* (adminRequire()) los ve, y solo el navegador del administrador los descifra.
 *
 * Sobre v2 (este servidor NO puede leer nada):
 *  1. El NAVEGADOR de quien envía cifra para la llave pública del administrador: ML-KEM-1024 (FIPS 203) encapsula un secreto,
 *     HKDF-SHA256 (info «hashcod-intake-v2|aes-256-gcm|<eid>») saca la clave AES-256-GCM, y con ella cifra los datos personales
 *     (tipo, nombre, teléfono, cédula, razón social, RNC, mensaje, nombres y huellas de los archivos) y cada archivo.
 *  2. Este servidor solo recibe lo cifrado. Comprueba tamaños y forma, y Dilithium-5 / ML-DSA-87 (FIPS 204) firma el manifiesto:
 *     id, hora, huellas SHA-512 del encapsulado, del bloque de datos y de cada archivo cifrado, y la huella de la llave usada.
 *  3. El administrador crea su llave en su navegador (IntakeView.jsx) y la guarda en un archivo; aquí solo queda la PÚBLICA.
 * Una firma no cifra: el cifrado es ML-KEM-1024 + AES-256-GCM y la firma es ML-DSA-87; las dos con nivel de seguridad 5.
 *
 * La clave de firma (ML-DSA-87) sí vive aquí, cifrada con la clave de datos de la plataforma: firmar es el trabajo del servidor.
 * Envíos v1 (cifrados por el servidor, la primera versión): al registrar la llave del administrador se vuelven a cifrar para ella
 * y la llave ML-KEM privada del servidor se borra (intakeMigrateV1()).
 * Almacén: PostgreSQL compartido (hc_kv, ns «intake») si está activo; si no, data_storage/intake/.
 */
require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/pq-accounts-lib.php';
if (!function_exists('secretsEncrypt')) require_once __DIR__ . '/secrets.php';

const INTAKE_NS = 'intake';
const INTAKE_VERSION = 2;
const INTAKE_DOMAIN = "hashcod-intake-v1\n";      // va delante del manifiesto firmado (v1 y v2): la firma no sirve para otra cosa
const INTAKE_MAX_FILES = 8;
const INTAKE_MAX_FILE = 10485760;                  // 10 MB por archivo (sin cifrar)
const INTAKE_MAX_TOTAL = 26214400;                 // 25 MB por envío (sin cifrar)
const INTAKE_TAG = 16;                             // AES-GCM añade 16 bytes a cada cosa cifrada
const INTAKE_MAX_PERSONAL = 24576;                 // el bloque de datos cifrado: unos pocos KB
const INTAKE_KEM_CT = 1568;                        // ML-KEM-1024: encapsulado
const INTAKE_KEM_PK = 1568;                        // ML-KEM-1024: llave pública
const INTAKE_MAX_ITEMS = 2000;                     // tope del buzón: ruta pública, que nadie lo llene
const INTAKE_CHUNK = 4194304;                      // los archivos cifrados se guardan en trozos de 4 MB
// las caras Notionists (first-screen-branched-menu-build/lib/notionists-faces.js)
const INTAKE_AVATARS = ['original', 'mujer', 'rizos', 'gafas', 'barba', 'coleta', 'canas', 'gorra'];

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

function intakeValidEid($eid): bool { return is_string($eid) && preg_match('/^[A-Za-z0-9_-]{22}$/D', $eid) === 1; }

function intakeNewId(): string {
    $abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; $s = '';
    foreach (str_split(random_bytes(12)) as $b) $s .= $abc[ord($b) & 31];
    return 'D5-' . $s;
}

/** base64 estricto con la longitud exacta (o máxima) esperada; null si no lo es. */
function intakeB64($v, int $len = 0, int $max = 0): ?string {
    if (!is_string($v) || $v === '') return null;
    $raw = base64_decode($v, true);
    if ($raw === false || ($len && strlen($raw) !== $len) || ($max && strlen($raw) > $max)) return null;
    return $raw;
}

function intakeKem(string $cmd, array $in): ?array {
    return pqAccountsRunScript(__DIR__ . '/scripts/mlkem1024_access.py', $cmd, $in);
}

/** v2: la misma derivación que hace el navegador (IntakeWindow.jsx, WebCrypto HKDF con sal vacía). */
function intakeAeadKey2(string $sharedSecret, string $eid): string {
    return hash_hkdf('sha256', $sharedSecret, 32, 'hashcod-intake-v2|aes-256-gcm|' . $eid);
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

// ── claves ──

/**
 * La clave de firma del buzón (ML-DSA-87; se genera la primera vez, la privada solo vive descifrada en memoria). Si quedan envíos
 * v1, también la llave ML-KEM con la que el servidor los cifró (kem_sk): intakeMigrateV1() la borra.
 */
function intakeKeys(bool $reload = false): array {
    static $keys = null;
    if (is_array($keys) && !$reload) return $keys;
    $raw = intakeGet('keys');
    if ($raw === null) {
        $dsa = pqAccountsRun('keygen-json');
        if (!$dsa) throw new RuntimeException('intake_crypto_unavailable');
        intakeInsertOnce('keys', secretsEncrypt((string)json_encode(['v' => 2, 'createdAt' => gmdate('c'), 'dsa_pk' => $dsa['public_key_b64'], 'dsa_sk' => $dsa['secret_key_b64']])));
        $raw = intakeGet('keys');   // la que quedó guardada, sea esta u otra que ganó la carrera
    }
    $set = json_decode(secretsDecrypt((string)$raw), true);
    if (!is_array($set) || empty($set['dsa_pk']) || empty($set['dsa_sk'])) throw new RuntimeException('intake_keys_unreadable');
    $set['dsa_fp'] = intakeFp((string)base64_decode($set['dsa_pk']));
    return $keys = $set;
}

/** La llave pública ML-KEM-1024 del administrador: ['publicKey' => b64, 'fingerprint' => sha3, 'createdAt', 'previous' => [fp...]] o null. */
function intakeAdminKey(): ?array {
    $k = json_decode((string)intakeGet('adminkey'), true);
    return is_array($k) && intakeB64($k['publicKey'] ?? null, INTAKE_KEM_PK) !== null ? $k : null;
}

/**
 * Registra (o cambia) la llave pública del administrador, creada en su navegador. Después vuelve a cifrar para ella los envíos
 * v1 y borra la llave privada ML-KEM del servidor. Devuelve ['ok', 'fingerprint', 'migrated'] o ['ok' => false, 'error'].
 */
function intakeSetAdminKey(string $publicKeyB64): array {
    $raw = intakeB64($publicKeyB64, INTAKE_KEM_PK);
    if ($raw === null) return ['ok' => false, 'error' => 'La llave pública no es ML-KEM-1024 (1568 bytes).'];
    $fp = intakeFp($raw);
    $old = intakeAdminKey();
    $previous = $old ? array_values(array_unique(array_merge($old['previous'] ?? [], $old['fingerprint'] !== $fp ? [$old['fingerprint']] : []))) : [];
    intakePut('adminkey', (string)json_encode(['publicKey' => $publicKeyB64, 'fingerprint' => $fp, 'createdAt' => gmdate('c'), 'previous' => array_slice($previous, -20)]));
    return ['ok' => true, 'fingerprint' => $fp, 'migrated' => intakeMigrateV1()];
}

/** Lo público del buzón: algoritmos, la llave del administrador y la clave de firma (para verificar un recibo fuera de aquí). */
function intakePublic(): array {
    $k = intakeKeys(); $a = intakeAdminKey();
    return ['open' => $a !== null,
        'signature' => ['algorithm' => 'ML-DSA-87', 'name' => 'Dilithium-5', 'publicKey' => $k['dsa_pk'], 'fingerprint' => $k['dsa_fp']],
        'encryption' => ['algorithm' => 'ML-KEM-1024 + HKDF-SHA256 + AES-256-GCM', 'where' => 'browser', 'info' => 'hashcod-intake-v2|aes-256-gcm|<eid>',
            'publicKey' => $a['publicKey'] ?? null, 'fingerprint' => $a['fingerprint'] ?? null],
        'limits' => ['files' => INTAKE_MAX_FILES, 'fileBytes' => INTAKE_MAX_FILE, 'totalBytes' => INTAKE_MAX_TOTAL], 'domain' => INTAKE_DOMAIN];
}

// ── recibir (sobre v2, cifrado por el navegador) ──

/**
 * Comprueba un sobre del navegador sin poder leerlo. $env = ['eid', 'avatar', 'adminKeySha3', 'kemCiphertext', 'personal' =>
 * ['nonce', 'ct'], 'files' => [['nonce']]]; $cts = el cifrado de cada archivo, en el mismo orden. Devuelve el sobre limpio o
 * ['error' => mensaje, 'status' => código].
 */
function intakeCheckEnvelope(array $env, array $cts): array {
    $a = intakeAdminKey();
    if (!$a) return ['error' => 'El buzón del administrador aún no está abierto.', 'status' => 503];
    if (($env['adminKeySha3'] ?? '') !== $a['fingerprint']) return ['error' => 'La llave del administrador cambió. Recarga la ventana y envía de nuevo.', 'status' => 409];
    if (!intakeValidEid($env['eid'] ?? null)) return ['error' => 'Sobre no válido (eid).', 'status' => 400];
    $kemCt = intakeB64($env['kemCiphertext'] ?? null, INTAKE_KEM_CT);
    $pNonce = intakeB64($env['personal']['nonce'] ?? null, 12);
    $pCt = intakeB64($env['personal']['ct'] ?? null, 0, INTAKE_MAX_PERSONAL);
    if ($kemCt === null || $pNonce === null || $pCt === null || strlen($pCt) <= INTAKE_TAG) return ['error' => 'Sobre no válido (cifrado).', 'status' => 400];
    $files = is_array($env['files'] ?? null) ? array_values($env['files']) : [];
    if (!$files || count($files) !== count($cts)) return ['error' => 'Añade al menos un archivo.', 'status' => 400];
    if (count($files) > INTAKE_MAX_FILES) return ['error' => 'Máximo ' . INTAKE_MAX_FILES . ' archivos por envío.', 'status' => 400];
    $out = []; $total = 0;
    foreach ($files as $n => $f) {
        $nonce = intakeB64(is_array($f) ? ($f['nonce'] ?? null) : null, 12);
        $size = strlen($cts[$n]);
        if ($nonce === null || $size <= INTAKE_TAG) return ['error' => 'Un archivo llegó vacío o incompleto.', 'status' => 400];
        if ($size > INTAKE_MAX_FILE + INTAKE_TAG) return ['error' => 'Un archivo pasa de 10 MB.', 'status' => 400];
        $total += $size - INTAKE_TAG;
        $out[] = ['nonce' => $nonce, 'ct' => $cts[$n]];
    }
    if ($total > INTAKE_MAX_TOTAL) return ['error' => 'El envío pasa de 25 MB en total.', 'status' => 400];
    return ['eid' => $env['eid'], 'avatar' => in_array($env['avatar'] ?? '', INTAKE_AVATARS, true) ? $env['avatar'] : 'original',
        'kemCt' => $kemCt, 'pNonce' => $pNonce, 'pCt' => $pCt, 'files' => $out, 'adminFp' => $a['fingerprint']];
}

/** Firma y guarda un sobre ya comprobado. $by: 'browser' o 'server-migration'. Devuelve el recibo. */
function intakeStore(array $e, int $now, string $by = 'browser', ?string $id = null, ?string $receivedAt = null): array {
    if ($id === null && count(intakeIds()) >= INTAKE_MAX_ITEMS) return ['ok' => false, 'status' => 503, 'error' => 'El buzón del administrador está lleno. Escribe por WhatsApp.'];
    $k = intakeKeys();
    $id ??= intakeNewId();
    $files = [];
    foreach ($e['files'] as $n => $f) {
        $files[] = ['n' => $n, 'nonce' => base64_encode($f['nonce']), 'ctSha512' => hash('sha512', $f['ct']), 'ctSize' => strlen($f['ct']),
            'chunks' => (int)ceil(strlen($f['ct']) / INTAKE_CHUNK)];
    }
    $manifest = [
        'kind' => 'hashcod-intake', 'v' => INTAKE_VERSION, 'id' => $id, 'eid' => $e['eid'], 'receivedAt' => $receivedAt ?? gmdate('Y-m-d\TH:i:s\Z', $now),
        'avatar' => $e['avatar'],
        'encryption' => ['kem' => 'ML-KEM-1024', 'kdf' => 'HKDF-SHA256', 'aead' => 'AES-256-GCM', 'by' => $by,
            'recipientKeySha3' => $e['adminFp'], 'kemCiphertextSha512' => hash('sha512', $e['kemCt'])],
        'personal' => ['nonce' => base64_encode($e['pNonce']), 'ctSha512' => hash('sha512', $e['pCt']), 'ctSize' => strlen($e['pCt'])],
        'files' => $files,
        'signature' => ['algorithm' => 'ML-DSA-87', 'name' => 'Dilithium-5', 'publicKeySha3' => $k['dsa_fp']],
    ];
    if ($by !== 'browser') $manifest['migratedAt'] = gmdate('Y-m-d\TH:i:s\Z', $now);
    $message = INTAKE_DOMAIN . intakeCanonical($manifest);
    $sig = pqAccountsRun('sign-json', ['secret_key_b64' => $k['dsa_sk'], 'message' => $message]);
    if (!$sig) throw new RuntimeException('intake_crypto_unavailable');

    // primero los archivos, al final el registro: un envío a medias nunca aparece en la lista
    foreach ($e['files'] as $n => $f) {
        foreach (str_split($f['ct'], INTAKE_CHUNK) as $c => $piece) intakePut("blob/$id/$n-$c", base64_encode($piece));
    }
    $record = ['manifest' => $manifest, 'signedMessage' => $message, 'signature' => $sig['signature_b64'],
        'kemCiphertext' => base64_encode($e['kemCt']), 'personal' => base64_encode($e['pCt']), 'seenAt' => null];
    intakePut("item/$id", (string)json_encode($record, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    return ['ok' => true, 'receipt' => intakeReceipt($record)];
}

/** El recibo del remitente: el manifiesto firmado, la firma y la clave pública. No lleva datos personales (todo va cifrado). */
function intakeReceipt(array $record): array {
    $k = intakeKeys();
    return ['id' => $record['manifest']['id'], 'receivedAt' => $record['manifest']['receivedAt'], 'algorithm' => 'ML-DSA-87 (Dilithium-5)',
        'signedMessage' => $record['signedMessage'], 'signature' => $record['signature'], 'publicKey' => $k['dsa_pk'],
        'publicKeySha3' => $k['dsa_fp'], 'signatureSha3' => intakeFp((string)base64_decode($record['signature'])),
        'files' => array_map(fn($f) => ['ctSize' => $f['ctSize'], 'ctSha512' => $f['ctSha512']], $record['manifest']['files'])];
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
 * Comprueba un envío guardado sin descifrarlo: la firma ML-DSA-87 sobre el mensaje, que el mensaje sea el manifiesto, y que lo
 * guardado (bloque de datos, encapsulado, cada archivo cifrado) tenga las huellas firmadas. Devuelve ['ok' => bool, 'checks' => [...]].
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

/** La lista del panel: lo que no es personal (todo lo demás va cifrado para la llave del administrador). */
function intakeList(): array {
    $out = [];
    foreach (intakeIds() as $id) {
        $r = intakeRecord($id);
        if (!$r) continue;
        $m = $r['manifest'];
        $out[] = ['id' => $id, 'v' => (int)$m['v'], 'receivedAt' => $m['receivedAt'], 'avatar' => $m['avatar'], 'files' => count($m['files']),
            'bytes' => array_sum(array_map(fn($f) => (int)($f['ctSize'] ?? $f['size'] ?? 0), $m['files'])), 'seen' => !empty($r['seenAt']),
            'recipientKeySha3' => $m['encryption']['recipientKeySha3'] ?? null];
    }
    usort($out, fn($a, $b) => strcmp($b['receivedAt'], $a['receivedAt']) ?: strcmp($b['id'], $a['id']));
    return $out;
}

/** Abre un envío para el administrador: verifica la firma y las huellas, lo marca como visto y entrega lo CIFRADO (lo descifra su navegador). */
function intakeOpen(string $id): ?array {
    $r = intakeRecord($id);
    if (!$r) return null;
    $verify = intakeVerify($r);
    if (empty($r['seenAt'])) { $r['seenAt'] = gmdate('c'); intakePut("item/$id", (string)json_encode($r, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)); }
    return ['id' => $id, 'manifest' => $r['manifest'], 'verify' => $verify, 'kemCiphertext' => $r['kemCiphertext'], 'personal' => $r['personal'],
        'receipt' => intakeReceipt($r)];
}

/** Un archivo CIFRADO, solo si la firma cuadra y su huella es la firmada; null si no. */
function intakeFile(string $id, int $n): ?string {
    $r = intakeRecord($id);
    if (!$r || !isset($r['manifest']['files'][$n]) || (int)$r['manifest']['v'] !== 2) return null;
    $f = $r['manifest']['files'][$n];
    if (!intakeVerify($r, false)['ok']) return null;
    $ct = intakeCiphertext($id, $f);
    return $ct !== null && hash_equals((string)$f['ctSha512'], hash('sha512', $ct)) ? $ct : null;
}

function intakeRemove(string $id): bool {
    $r = intakeRecord($id);
    if (!$r) return false;
    intakeDelete("item/$id");
    foreach ($r['manifest']['files'] as $f) for ($c = 0; $c < (int)$f['chunks']; $c++) intakeDelete("blob/$id/{$f['n']}-$c");
    return true;
}

// ── envíos v1 → llave del administrador ──

/**
 * Los envíos v1 los cifró este servidor con su propia llave ML-KEM (kem_sk). Con la llave del administrador ya registrada, cada
 * uno se descifra aquí UNA vez, se vuelve a cifrar para ella (el mismo sobre v2 que hace el navegador), se firma de nuevo
 * conservando su id y su hora, y al final se borra kem_sk. Un v1 que no verifica o no se descifra se deja como está (y kem_sk
 * también, para no perderlo). Devuelve cuántos se pasaron.
 */
function intakeMigrateV1(): int {
    $k = intakeKeys(true); $a = intakeAdminKey();
    if (!$a || empty($k['kem_sk'])) return 0;
    $moved = 0; $left = 0;
    foreach (intakeIds() as $id) {
        $r = intakeRecord($id);
        if (!$r || (int)$r['manifest']['v'] !== 1) continue;
        $m = $r['manifest'];
        $kem = intakeKem('decaps-json', ['secret_key_b64' => $k['kem_sk'], 'ciphertext_b64' => $r['kemCiphertext']]);
        $key1 = $kem ? hash_hkdf('sha256', (string)base64_decode($kem['shared_secret_b64'], true), 32, 'hashcod-intake-v1|aes-256-gcm|' . $id) : null;
        $p = $key1 && intakeVerify($r)['ok'] ? intakeOpenAead($key1, (string)base64_decode($m['personal']['nonce']), (string)base64_decode($r['personal']), $id . '|personal') : null;
        $personal = $p === null ? null : json_decode($p, true);
        $plain = [];
        foreach ($m['files'] as $f) {
            $ct = is_array($personal) ? intakeCiphertext($id, $f) : null;
            $b = $ct === null ? null : intakeOpenAead($key1, (string)base64_decode($f['nonce']), $ct, $id . '|file|' . $f['n']);
            if ($b === null || !hash_equals((string)$f['sha512'], hash('sha512', $b))) { $personal = null; break; }
            $plain[] = $b;
        }
        if (!is_array($personal)) { $left++; continue; }
        foreach ($personal['files'] as $n => $pf) $personal['files'][$n] += ['size' => $m['files'][$n]['size'], 'sha512' => $m['files'][$n]['sha512']];
        $personal = ['holderType' => $m['holderType']] + $personal;
        $env = intakeEncryptFor($a['publicKey'], $m['avatar'], $personal, $plain);
        $env['adminFp'] = $a['fingerprint'];   // mismo tamaño cifrado (+16 de la etiqueta en los dos): los trozos nuevos pisan a los viejos
        $out = intakeStore($env, time(), 'server-migration', $id, $m['receivedAt']);
        if (!$out['ok']) { $left++; continue; }
        $moved++;
    }
    if ($left === 0) {   // ya nada depende de la llave ML-KEM del servidor: se borra
        unset($k['kem_pk'], $k['kem_sk'], $k['dsa_fp'], $k['kem_fp']);
        intakePut('keys', secretsEncrypt((string)json_encode($k)));
        intakeKeys(true);
    }
    return $moved;
}

/** El sobre v2 (como el del navegador) hecho aquí, solo para la migración de v1. $personal incluye 'files' con nombre/tipo/huella. */
function intakeEncryptFor(string $publicKeyB64, string $avatar, array $personal, array $plainFiles): array {
    $kem = intakeKem('encaps-json', ['public_key_b64' => $publicKeyB64]);
    if (!$kem) throw new RuntimeException('intake_crypto_unavailable');
    $eid = rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
    $key = intakeAeadKey2((string)base64_decode($kem['shared_secret_b64'], true), $eid);
    [$pNonce, $pCt] = intakeSeal($key, (string)json_encode($personal, JSON_UNESCAPED_UNICODE), $eid . '|personal');
    $files = [];
    foreach (array_values($plainFiles) as $n => $b) { [$nonce, $ct] = intakeSeal($key, $b, $eid . '|file|' . $n); $files[] = ['nonce' => $nonce, 'ct' => $ct]; }
    return ['eid' => $eid, 'avatar' => in_array($avatar, INTAKE_AVATARS, true) ? $avatar : 'original', 'kemCt' => (string)base64_decode($kem['ciphertext_b64'], true),
        'pNonce' => $pNonce, 'pCt' => $pCt, 'files' => $files];
}
