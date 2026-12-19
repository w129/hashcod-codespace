<?php
declare(strict_types=1);
/**
 * Notas (docs/NOTES.md), parte en PHP: identidad y clave de cada cuenta para el motor en Go (notes-engine/) y la bandeja de
 * salida (outbox) donde Hashcod Send deja cada código para que aparezca en Notas › Códigos.
 *
 * - notesAccountId(uid): id opaco de 32 hex (HMAC con la clave de datos): el motor nunca ve el uid de la cuenta.
 * - notesAccountKey(uid): clave AES-256 de la cuenta, derivada de la clave de datos de la plataforma. Viaja al motor solo en
 *   cada petición de esa cuenta (cabecera que Caddy copia de /api/notes-gate, por https con TLS mutuo).
 * - notesOutboxPush(uid, kind, data): evento cifrado con esa clave, en PostgreSQL (hc_notes_outbox) o en la carpeta compartida.
 *   Sin red: el motor lo recoge cuando la cuenta abre Notas.
 */
require_once __DIR__ . '/secrets.php';
require_once __DIR__ . '/shared-kv.php';

function notesAccountId(string $uid): string {
    return substr(hash_hmac('sha256', 'hashcod-notes|acct|v1|' . $uid, secretsDataKey()), 0, 32);
}

function notesAccountKey(string $uid): string {
    return hash_hmac('sha256', 'hashcod-notes|key|v1|' . $uid, secretsDataKey(), true);
}

function notesDir(): string {
    $d = trim((string)getenv('HASHCOD_NOTES_DIR'));
    return $d !== '' ? $d : __DIR__ . '/data_storage/notes';
}

/** Cifra como el motor (crypto.go openOutbox): base64(nonce(12) || cifrado || etiqueta(16)), aad fija + cuenta. */
function notesSealOutbox(string $uid, string $plain): string {
    $acct = notesAccountId($uid);
    $nonce = random_bytes(12);
    $tag = '';
    $ct = openssl_encrypt($plain, 'aes-256-gcm', notesAccountKey($uid), OPENSSL_RAW_DATA, $nonce, $tag, 'hashcod-notes-outbox|v1|' . $acct, 16);
    if ($ct === false) throw new RuntimeException('notes_seal_failed');
    return base64_encode($nonce . $ct . $tag);
}

function notesOutboxPush(string $uid, string $kind, array $data): bool {
    if (!preg_match('/^[a-z.]{1,40}$/', $kind)) throw new InvalidArgumentException('notes_kind');
    $acct = notesAccountId($uid);
    $payload = notesSealOutbox($uid, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
    if (sharedKvEnabled()) {
        $pdo = sharedKvPdo();
        $pdo->exec("CREATE TABLE IF NOT EXISTS hc_notes_outbox (id BIGSERIAL PRIMARY KEY, acct TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
            attempts INT NOT NULL DEFAULT 0, next_at BIGINT NOT NULL DEFAULT 0, claimed_at BIGINT NOT NULL DEFAULT 0, created_at BIGINT NOT NULL)");
        $st = $pdo->prepare('INSERT INTO hc_notes_outbox (acct, kind, payload, created_at) VALUES (?, ?, ?, ?)');
        return $st->execute([$acct, $kind, $payload, (int)floor(microtime(true) * 1000)]);
    }
    // Sin base de datos: outbox/<cuenta>/<µs 16 dígitos>-<contador><azar>.json, escrito con rename (atómico), como store.go.
    $dir = notesDir() . '/outbox/' . $acct;
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) return false;
    static $seq = 0;
    $seq = ($seq + 1) % 1000000;
    $id = sprintf('%016d-%06d%s', (int)floor(microtime(true) * 1000000), $seq, bin2hex(random_bytes(3)));
    $tmp = $dir . '/.' . $id . '.tmp-' . bin2hex(random_bytes(4));
    if (@file_put_contents($tmp, $kind . "\n" . $payload, LOCK_EX) === false) return false;
    @chmod($tmp, 0600);
    return @rename($tmp, $dir . '/' . $id . '.json');
}

/** Hashcod Send cerró un paquete: guarda su código en Notas › Códigos de la cuenta con sesión. Nunca rompe el envío. */
function notesRecordSendCode(string $formattedCode, array $meta): bool {
    try {
        require_once __DIR__ . '/platform-auth-lib.php';
        $session = hashcodAuthSession();
        $uid = is_array($session) ? (string)($session['uid'] ?? '') : '';
        if ($uid === '') return false;
        $files = is_array($meta['files'] ?? null) ? $meta['files'] : [];
        $names = [];
        $bytes = 0;
        foreach ($files as $f) {
            if (!is_array($f)) continue;
            if (count($names) < 20) $names[] = mb_substr((string)($f['name'] ?? ''), 0, 200);
            $bytes += max(0, (int)($f['size'] ?? 0));
        }
        return notesOutboxPush($uid, 'code.issued', [
            'code' => $formattedCode, 'names' => $names, 'count' => count($files), 'bytes' => $bytes,
            'expires' => (int)($meta['expiresAt'] ?? 0) * 1000, 'at' => (int)floor(microtime(true) * 1000),
        ]);
    } catch (Throwable $e) {
        error_log('notes: no se guardó el código en Notas: ' . $e->getMessage());
        return false;
    }
}
