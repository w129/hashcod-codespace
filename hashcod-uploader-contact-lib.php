<?php
declare(strict_types=1);
/**
 * Contact details of the person who uploads a file to Files — asked in the upload dialog, seen ONLY by the
 * administrator (admin dashboard > Archivos subidos / Revisar solicitudes). Never returned to any account.
 *
 * Flow: the dialog shows the platform-generated file code; before uploading, the browser posts
 * {action:"contact", code, name, email, phone} to /api/hashcod-file-code. The code must be one this platform
 * issued (hashcod-file-code-lib.php). The details are stored *pending* under the HMAC of the code; when an upload
 * route binds that code to a file id (hfcConsume), they move to that file id (hucAttach). The code itself is
 * never stored.
 *
 * At rest: AES-256-GCM with a key derived from the platform secret. Storage, most durable first: PostgreSQL
 * shared KV (HASHCOD_STATE_DATABASE_URL), Redis shared state (10-year TTL), local files under
 * data_storage/security/uploader-contacts/.
 */
require_once __DIR__ . '/hashcod-file-code-lib.php';
require_once __DIR__ . '/shared-kv.php';

const HUC_PENDING_TTL = 172800;   // same window as an issued-but-unused file code
const HUC_TTL = 315360000;

/** ['name','email','phone'] cleaned, or an error string. */
function hucValidate(array $in): array|string {
    $name = trim(preg_replace('/\s+/u', ' ', (string)($in['name'] ?? '')) ?? '');
    $email = strtolower(trim((string)($in['email'] ?? '')));
    $phone = trim(preg_replace('/\s+/', ' ', (string)($in['phone'] ?? '')) ?? '');
    if (mb_strlen($name) < 2 || mb_strlen($name) > 80 || preg_match('/[\x00-\x1F<>]/u', $name)) return 'Escribe tu nombre (2 a 80 caracteres).';
    if (strlen($email) > 254 || !filter_var($email, FILTER_VALIDATE_EMAIL)) return 'Escribe un correo válido.';
    $digits = preg_replace('/\D/', '', $phone) ?? '';
    if (!preg_match('/^\+?[0-9 ().-]{7,32}$/', $phone) || strlen($digits) < 7 || strlen($digits) > 15) return 'Escribe un teléfono válido, con código de país si es posible.';
    return ['name' => $name, 'email' => $email, 'phone' => $phone];
}

function hucKey(): string { return hash_hmac('sha256', 'hashcod-uploader-contact-v1', hfcSecret(), true); }

function hucEncrypt(array $contact): string {
    $iv = random_bytes(12); $tag = '';
    $cipher = openssl_encrypt((string)json_encode($contact, JSON_UNESCAPED_UNICODE), 'aes-256-gcm', hucKey(), OPENSSL_RAW_DATA, $iv, $tag);
    if ($cipher === false) throw new RuntimeException('huc_encrypt');
    return 'v1.' . base64_encode($iv . $tag . $cipher);
}

function hucDecrypt(?string $blob): ?array {
    if (!is_string($blob) || !str_starts_with($blob, 'v1.')) return null;
    $raw = base64_decode(substr($blob, 3), true);
    if ($raw === false || strlen($raw) < 29) return null;
    $plain = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', hucKey(), OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16));
    $data = $plain === false ? null : json_decode($plain, true);
    return is_array($data) ? $data : null;
}

function hucLocalFile(string $kind, string $key): string {
    $dir = __DIR__ . '/data_storage/security/uploader-contacts/' . $kind;
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir . '/' . hash('sha256', $key);
}

function hucPut(string $kind, string $key, string $value, int $ttl): bool {
    if (sharedKvEnabled()) { sharedKvPut('huc-' . $kind, $key, $value, $ttl); return true; }
    if (sharedStateConfigured() && sharedStateSetEx('huc-' . $kind, $key, $value, $ttl) === true) return true;
    return @file_put_contents(hucLocalFile($kind, $key), $value, LOCK_EX) !== false;
}

function hucGet(string $kind, string $key): ?string {
    if (sharedKvEnabled()) return sharedKvGet('huc-' . $kind, $key);
    if (sharedStateConfigured()) { $v = sharedStateGet('huc-' . $kind, $key); if ($v !== null) return $v; }
    $file = hucLocalFile($kind, $key);
    if (!is_file($file)) return null;
    if ($kind === 'pending' && filemtime($file) < time() - HUC_PENDING_TTL) { @unlink($file); return null; }
    $v = @file_get_contents($file);
    return is_string($v) && $v !== '' ? $v : null;
}

function hucDel(string $kind, string $key): void {
    if (sharedKvEnabled()) { sharedKvDelete('huc-' . $kind, $key); return; }
    if (sharedStateConfigured()) sharedStateDel('huc-' . $kind, $key);
    @unlink(hucLocalFile($kind, $key));
}

/**
 * Records the uploader's details for an issued code. 'ok' | 'not_issued' | 'locked' (the file already has
 * its details; they cannot be replaced) | 'invalid:<message>' | 'storage'.
 */
function hucSave(string $code, array $input): string {
    $contact = hucValidate($input);
    if (is_string($contact)) return 'invalid:' . $contact;
    $code = hfcNormalize($code);
    if ($code === '') return 'not_issued';
    $key = hfcKey($code);
    if (hfcRead('issued', $key) === null) return 'not_issued';
    $contact['at'] = time();
    try {
        $blob = hucEncrypt($contact);
        $bound = hfcRead('used', $key);
        if ($bound !== null && $bound !== '') {           // a retry after the upload already bound the code
            if (hucGet('file', $bound) !== null) return 'locked';
            return hucPut('file', $bound, $blob, HUC_TTL) ? 'ok' : 'storage';
        }
        return hucPut('pending', $key, $blob, HUC_PENDING_TTL) ? 'ok' : 'storage';
    } catch (Throwable $e) {
        error_log('[uploader-contact] save failed: ' . $e->getMessage());
        return 'storage';
    }
}

/** Called when hfcConsume() binds a code to a file: the pending details now belong to that file. */
function hucAttach(string $codeKey, string $fileId): void {
    try {
        $blob = hucGet('pending', $codeKey);
        if ($blob === null || hucGet('file', $fileId) !== null) return;
        if (hucPut('file', $fileId, $blob, HUC_TTL)) hucDel('pending', $codeKey);
    } catch (Throwable $e) {
        error_log('[uploader-contact] attach failed: ' . $e->getMessage());
    }
}

/** Administrator only (callers sit behind adminRequire()): the uploader's details of one file, or null. */
function hucForFile(string $fileId): ?array {
    try { $c = hucDecrypt(hucGet('file', $fileId)); }
    catch (Throwable $e) { return null; }
    if (!$c) return null;
    return ['name' => (string)($c['name'] ?? ''), 'email' => (string)($c['email'] ?? ''), 'phone' => (string)($c['phone'] ?? ''), 'at' => (int)($c['at'] ?? 0)];
}
