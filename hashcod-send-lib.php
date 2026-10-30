<?php
declare(strict_types=1);
/**
 * Hashcod Send (Toolbook circle 18, slot 5-2): move files from one device to another through the
 * platform. The sender uploads a *package* (up to HSEND_MAX_FILES files) and gets a short code such as
 * `K7Q-4MP`; on any other device signed in to the platform, typing that code shows the package's files
 * (with previews) and downloads them. Packages expire after HSEND_TTL.
 *
 * Model:
 *  - code        6 characters from an unambiguous alphabet (no 0/O/1/I/L), shown as XXX-XXX. It is the
 *                package identifier the receiver types. ~10^9 combinations + per-IP lookup limits.
 *  - ownerToken  32 random bytes returned only to the sender; required to upload, finish and delete.
 *                Only its SHA-256 is stored.
 *  - meta        JSON record (files, sizes, status, expiry). Shared state (Redis) when configured, with
 *                its own TTL; otherwise a local file whose stored expiry is enforced on read.
 *  - blobs       Supabase Storage (private bucket, service key) when configured; otherwise local disk
 *                under data_storage/hashcod-send/. Nothing is ever served from a public URL.
 */
require_once __DIR__ . '/shared-state.php';
require_once __DIR__ . '/supabase.php';

const HSEND_TTL = 86400;                      // a package lives 24 hours
const HSEND_MAX_FILES = 20;
const HSEND_MAX_FILE_BYTES = 50 * 1048576;    // 50 MiB per file (matches the shared-cloud bucket limit)
const HSEND_MAX_TOTAL_BYTES = 200 * 1048576;  // 200 MiB per package
const HSEND_MAX_NAME = 180;
const HSEND_MAX_NOTE = 280;
const HSEND_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const HSEND_CODE_LEN = 6;

/** Types the receiver may open inline (preview). Everything else is download-only. SVG/HTML never inline. */
const HSEND_INLINE_TYPES = [
    'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif',
    'application/pdf',
    'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/mp4', 'audio/x-wav',
    'video/mp4', 'video/webm', 'video/ogg',
    'text/plain',
];

function hsendNormalizeCode(string $raw): string {
    $code = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $raw) ?? '');
    if (strlen($code) !== HSEND_CODE_LEN) return '';
    for ($i = 0; $i < HSEND_CODE_LEN; $i++) {
        if (strpos(HSEND_ALPHABET, $code[$i]) === false) return '';
    }
    return $code;
}

function hsendFormatCode(string $code): string {
    return substr($code, 0, 3) . '-' . substr($code, 3);
}

function hsendNewCode(): string {
    $max = strlen(HSEND_ALPHABET) - 1;
    $code = '';
    for ($i = 0; $i < HSEND_CODE_LEN; $i++) $code .= HSEND_ALPHABET[random_int(0, $max)];
    return $code;
}

function hsendLocalDir(): string {
    $dir = __DIR__ . '/data_storage/hashcod-send';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}
function hsendMetaFile(string $code): string { return hsendLocalDir() . '/' . hash('sha256', 'meta:' . $code) . '.json'; }
function hsendBlobFile(string $code, int $index): string {
    return hsendLocalDir() . '/' . hash('sha256', 'blob:' . $code) . '-' . $index . '.bin';
}
function hsendObjectPath(string $code, int $index): string {
    // The object path never contains the code itself: a leaked bucket listing reveals nothing usable.
    return 'hashcod-send/' . hash('sha256', 'blob:' . $code) . '/' . $index;
}
function hsendCloudBlobs(): bool { return !empty(supabaseConfig()['configured']) && supabaseConfig()['secret_key'] !== ''; }

// ---- meta ------------------------------------------------------------------------------------------

function hsendMetaWrite(string $code, array $meta): bool {
    $ttl = max(1, (int)$meta['expiresAt'] - time());
    $json = (string)json_encode($meta, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $shared = sharedStateSetEx('hashcod-send', $code, $json, $ttl);
    if ($shared !== null) return $shared;
    return @file_put_contents(hsendMetaFile($code), $json, LOCK_EX) !== false;
}

function hsendMetaRead(string $code): ?array {
    if ($code === '') return null;
    $raw = sharedStateGet('hashcod-send', $code);
    if ($raw === null) {
        $file = hsendMetaFile($code);
        $raw = is_readable($file) ? (string)@file_get_contents($file) : null;
    }
    $meta = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($meta)) return null;
    if ((int)($meta['expiresAt'] ?? 0) <= time()) {
        hsendDelete($code, $meta);
        return null;
    }
    return $meta;
}

/** Claims a fresh code atomically where shared state exists, so two senders can never share one. */
function hsendClaimCode(): ?string {
    for ($attempt = 0; $attempt < 8; $attempt++) {
        $code = hsendNewCode();
        if (sharedStateConfigured()) {
            $claimed = sharedStateClaim('hashcod-send-claim', $code, HSEND_TTL);
            if ($claimed === true) return $code;
            if ($claimed === false) continue;
        }
        if (!is_file(hsendMetaFile($code)) && sharedStateGet('hashcod-send', $code) === null) return $code;
    }
    return null;
}

// ---- package lifecycle -----------------------------------------------------------------------------

/**
 * @param array $files list of ['name'=>string,'size'=>int,'type'=>string] as declared by the sender.
 * @return array ['ok'=>true,'code'=>...,'ownerToken'=>...,'expiresAt'=>int] or ['ok'=>false,'error'=>...]
 */
function hsendCreate(array $files, string $note, string $device): array {
    if ($files === [] || count($files) > HSEND_MAX_FILES) return ['ok' => false, 'error' => 'Elige entre 1 y ' . HSEND_MAX_FILES . ' archivos.'];
    $clean = [];
    $total = 0;
    foreach (array_values($files) as $i => $file) {
        if (!is_array($file)) return ['ok' => false, 'error' => 'Lista de archivos inválida.'];
        $name = hsendCleanName((string)($file['name'] ?? ''));
        $size = (int)($file['size'] ?? -1);
        if ($name === '') return ['ok' => false, 'error' => 'Un archivo no tiene nombre válido.'];
        if ($size < 0 || $size > HSEND_MAX_FILE_BYTES) return ['ok' => false, 'error' => '«' . $name . '» supera 50 MB.'];
        $total += $size;
        $clean[] = ['index' => $i, 'name' => $name, 'size' => $size, 'type' => hsendCleanType((string)($file['type'] ?? '')), 'uploaded' => false, 'sha256' => ''];
    }
    if ($total > HSEND_MAX_TOTAL_BYTES) return ['ok' => false, 'error' => 'El paquete supera 200 MB en total.'];
    $code = hsendClaimCode();
    if ($code === null) return ['ok' => false, 'error' => 'No se pudo generar un código. Intenta de nuevo.'];
    $ownerToken = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    $now = time();
    $meta = [
        'v' => 1,
        'status' => 'uploading',
        'createdAt' => $now,
        'expiresAt' => $now + HSEND_TTL,
        'ownerHash' => hash('sha256', $ownerToken),
        'note' => mb_substr(trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $note) ?? ''), 0, HSEND_MAX_NOTE),
        'device' => mb_substr(trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $device) ?? ''), 0, 60),
        'storage' => hsendCloudBlobs() ? 'cloud' : 'local',
        'files' => $clean,
        'totalBytes' => $total,
        'downloads' => 0,
    ];
    if (!hsendMetaWrite($code, $meta)) return ['ok' => false, 'error' => 'No se pudo guardar el paquete.'];
    return ['ok' => true, 'code' => $code, 'ownerToken' => $ownerToken, 'expiresAt' => $meta['expiresAt']];
}

function hsendOwnerValid(?array $meta, string $ownerToken): bool {
    return is_array($meta) && $ownerToken !== '' && hash_equals((string)($meta['ownerHash'] ?? ''), hash('sha256', $ownerToken));
}

/** Stores one uploaded file (already in a PHP tmp path) into its declared slot. */
function hsendStoreFile(string $code, array $meta, int $index, string $tmpPath, int $size): array {
    $slot = $meta['files'][$index] ?? null;
    if (!is_array($slot)) return ['ok' => false, 'error' => 'Archivo no declarado en el paquete.'];
    if (($meta['status'] ?? '') !== 'uploading') return ['ok' => false, 'error' => 'El paquete ya está cerrado.'];
    if ($size !== (int)$slot['size']) return ['ok' => false, 'error' => 'El tamaño no coincide con el declarado.'];
    $type = hsendDetectType($tmpPath, (string)$slot['type'], (string)$slot['name']);
    $sha = (string)(hash_file('sha256', $tmpPath) ?: '');
    if (($meta['storage'] ?? 'local') === 'cloud') {
        $stored = supabaseStorageUpload(hsendObjectPath($code, $index), $tmpPath, 'application/octet-stream', true);
        if (empty($stored['ok'])) return ['ok' => false, 'error' => 'El almacenamiento rechazó el archivo.'];
    } elseif (!@copy($tmpPath, hsendBlobFile($code, $index))) {
        return ['ok' => false, 'error' => 'No se pudo guardar el archivo.'];
    }
    $meta['files'][$index]['uploaded'] = true;
    $meta['files'][$index]['type'] = $type;
    $meta['files'][$index]['sha256'] = $sha;
    if (!hsendMetaWrite($code, $meta)) return ['ok' => false, 'error' => 'No se pudo actualizar el paquete.'];
    return ['ok' => true, 'meta' => $meta];
}

function hsendFinish(string $code, array $meta): array {
    foreach ($meta['files'] as $file) {
        if (empty($file['uploaded'])) return ['ok' => false, 'error' => 'Falta subir «' . $file['name'] . '».'];
    }
    $meta['status'] = 'ready';
    $meta['readyAt'] = time();
    if (!hsendMetaWrite($code, $meta)) return ['ok' => false, 'error' => 'No se pudo cerrar el paquete.'];
    return ['ok' => true, 'meta' => $meta];
}

function hsendDelete(string $code, ?array $meta = null): void {
    $meta = $meta ?? hsendMetaRead($code);
    $count = is_array($meta) ? count($meta['files'] ?? []) : HSEND_MAX_FILES;
    if (is_array($meta) && ($meta['storage'] ?? 'local') === 'cloud') {
        $prefixes = [];
        for ($i = 0; $i < $count; $i++) $prefixes[] = hsendObjectPath($code, $i);
        supabaseRequest('storage/v1/object/' . rawurlencode(supabaseStorageBucket()), [
            'method' => 'DELETE', 'use_secret' => true, 'content_type' => 'application/json',
            'body' => ['prefixes' => $prefixes], 'timeout' => 60,
        ]);
    }
    for ($i = 0; $i < $count; $i++) @unlink(hsendBlobFile($code, $i));
    sharedStateDel('hashcod-send', $code);
    @unlink(hsendMetaFile($code));
}

/** Local fallback only: removes packages whose stored expiry passed (shared state expires keys itself). */
function hsendSweepLocal(): void {
    foreach (glob(hsendLocalDir() . '/*.json') ?: [] as $file) {
        $meta = json_decode((string)@file_get_contents($file), true);
        if (!is_array($meta) || (int)($meta['expiresAt'] ?? 0) <= time()) @unlink($file);
    }
    // Blob names are keyed by a different hash than meta files, so expired blobs are swept by age.
    foreach (glob(hsendLocalDir() . '/*.bin') ?: [] as $blob) {
        if (@filemtime($blob) < time() - HSEND_TTL - 3600) @unlink($blob);
    }
}

/** Reads a stored file's bytes. */
function hsendReadFile(string $code, array $meta, int $index): ?string {
    if (($meta['storage'] ?? 'local') === 'cloud') {
        $res = supabaseStorageDownload(hsendObjectPath($code, $index));
        return !empty($res['ok']) && is_string($res['data'] ?? null) ? $res['data'] : null;
    }
    $file = hsendBlobFile($code, $index);
    return is_readable($file) ? (string)file_get_contents($file) : null;
}

/** What the receiver sees: never the owner hash or storage internals. */
function hsendPublicView(string $code, array $meta): array {
    return [
        'code' => hsendFormatCode($code),
        'status' => $meta['status'],
        'createdAt' => $meta['createdAt'],
        'expiresAt' => $meta['expiresAt'],
        'note' => $meta['note'],
        'device' => $meta['device'],
        'totalBytes' => $meta['totalBytes'],
        'files' => array_map(fn($f) => [
            'index' => $f['index'], 'name' => $f['name'], 'size' => $f['size'], 'type' => $f['type'],
            'uploaded' => (bool)$f['uploaded'], 'previewable' => in_array($f['type'], HSEND_INLINE_TYPES, true),
        ], $meta['files']),
    ];
}

// ---- helpers ---------------------------------------------------------------------------------------

function hsendCleanName(string $name): string {
    $name = preg_replace('/[\x00-\x1F\x7F\/\\\\]+/u', '_', $name) ?? '';
    $name = trim($name, " .\t");
    if ($name === '' || !mb_check_encoding($name, 'UTF-8')) return '';
    return mb_substr($name, 0, HSEND_MAX_NAME);
}

function hsendCleanType(string $type): string {
    $type = strtolower(trim($type));
    return preg_match('~^[a-z0-9.+-]+/[a-z0-9.+-]+$~', $type) ? substr($type, 0, 100) : 'application/octet-stream';
}

/** Sniffs the real type (finfo); the sender's declared type is only a fallback. */
function hsendDetectType(string $path, string $declared, string $name): string {
    $type = '';
    if (class_exists('finfo')) {
        $sniffed = @(new finfo(FILEINFO_MIME_TYPE))->file($path);
        if (is_string($sniffed)) $type = strtolower($sniffed);
    }
    if ($type === '' || $type === 'application/octet-stream') $type = $declared;
    // finfo calls short text "text/plain"; keep markup and scripts out of the inline list regardless.
    if (preg_match('/\.(svg|html?|xhtml|xml|js|mjs)$/i', $name)) return $type === 'text/plain' ? 'text/x-source' : hsendCleanType($type);
    return hsendCleanType($type);
}
