<?php
declare(strict_types=1);
/**
 * Hashcod Send (Toolbook circle 18, slot 5-2): move files from one device to another through the
 * platform. The sender uploads a *package* (up to HSEND_MAX_FILES files, folders included) and gets a
 * short code such as `K7Q-4MP`; on any other device signed in to the platform, typing that code shows
 * the package's files (with image/video/audio previews, a code viewer and a PDF viewer) and downloads
 * them. Packages expire after HSEND_TTL.
 *
 * Model:
 *  - code        6 characters from an unambiguous alphabet (no 0/O/1/I/L), shown as XXX-XXX. It is the
 *                package identifier the receiver types. ~10^9 combinations + per-IP lookup limits.
 *  - ownerToken  32 random bytes returned only to the sender; required to upload, finish and delete.
 *                Only its SHA-256 is stored.
 *  - meta        JSON record (files, sizes, progress, status, expiry). Shared state (Redis) when
 *                configured, with its own TTL; otherwise a local file whose stored expiry is enforced.
 *  - parts       Large files travel as fixed-size chunks (8 MiB, or less if php.ini caps uploads), following the tus resumable-upload
 *                protocol's offset model (https://tus.io/protocols/resumable-upload): each chunk names
 *                its byte offset, the server only accepts the next expected offset (or a re-send of one
 *                it already has), and the client resumes from `received` after a dropped connection.
 *                Every chunk is stored as its own object — Supabase Storage (private bucket) when
 *                configured, else local disk — so no single object ever exceeds the bucket's per-object
 *                limit, and downloads stream part by part (with HTTP Range support for video seeking).
 */
require_once __DIR__ . '/shared-state.php';
require_once __DIR__ . '/supabase.php';

const HSEND_TTL = 86400;                           // a package lives 24 hours
const HSEND_MAX_FILES = 200;
const HSEND_MAX_FILE_BYTES = 2 * 1073741824;       // 2 GiB per file
const HSEND_MAX_TOTAL_BYTES = 5 * 1073741824;      // 5 GiB per package
const HSEND_CHUNK = 8 * 1048576;                   // preferred chunk / stored part size (8 MiB), see hsendChunkSize()
const HSEND_MAX_NAME = 180;
const HSEND_MAX_PATH = 240;
const HSEND_MAX_NOTE = 4000;                       // package note (Markdown), editable by the sender after upload
const HSEND_CODE_VIEW_MAX = 5 * 1048576;           // the code viewer opens files up to 5 MiB
const HSEND_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const HSEND_CODE_LEN = 6;

/** Types the receiver may open inline (preview). Everything else is download-only. SVG/HTML never inline. */
const HSEND_INLINE_TYPES = [
    'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif',
    'application/pdf',
    'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/mp4', 'audio/x-wav', 'audio/flac', 'audio/x-flac',
    'video/mp4', 'video/webm', 'video/ogg', 'video/quicktime',
    'text/plain',
];

/** Source/data files the receiver opens in the code viewer (served as text/plain, never executed). */
const HSEND_CODE_EXTENSIONS = [
    'json', 'jsonc', 'json5', 'geojson', 'ndjson', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts', 'vue', 'svelte',
    'py', 'pyi', 'rb', 'go', 'rs', 'java', 'kt', 'kts', 'swift', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'cs', 'fs',
    'php', 'pl', 'lua', 'r', 'dart', 'scala', 'groovy', 'gradle', 'ex', 'exs', 'erl', 'hs', 'clj', 'zig', 'nim', 'sol',
    'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd', 'sql', 'graphql', 'gql', 'proto',
    'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'properties', 'xml', 'html', 'htm', 'svg',
    'css', 'scss', 'sass', 'less', 'md', 'mdx', 'markdown', 'txt', 'csv', 'tsv', 'log', 'diff', 'patch', 'tex',
];
const HSEND_CODE_NAMES = ['dockerfile', 'makefile', 'gemfile', 'procfile', 'rakefile', 'jenkinsfile', '.gitignore', '.env', '.editorconfig', 'license', 'readme'];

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
// Storage names never contain the code itself: a leaked listing reveals nothing usable.
function hsendBlobFile(string $code, int $index): string {
    return hsendLocalDir() . '/' . hash('sha256', 'blob:' . $code) . '-' . $index . '.bin';
}
function hsendPartFile(string $code, int $index, int $part): string {
    return hsendLocalDir() . '/' . hash('sha256', 'blob:' . $code) . '-' . $index . '-' . $part . '.part';
}
function hsendObjectPath(string $code, int $index): string {
    return 'hashcod-send/' . hash('sha256', 'blob:' . $code) . '/' . $index;
}
function hsendPartObject(string $code, int $index, int $part): string {
    return hsendObjectPath($code, $index) . '/' . $part;
}
function hsendCloudBlobs(): bool { return !empty(supabaseConfig()['configured']) && supabaseConfig()['secret_key'] !== ''; }
/**
 * Chunk size for new packages: HSEND_CHUNK, lowered to fit this server's upload_max_filesize and
 * post_max_size (with room for the form fields) so a default php.ini (2M/8M, e.g. a local Laragon)
 * still works. Floor 256 KiB. Each package stores the size it was created with in meta.chunkSize.
 */
function hsendIniBytes(string $key): int {
    $v = trim((string)ini_get($key));
    if ($v === '' || $v === '0' || $v === '-1') return PHP_INT_MAX;
    $n = (int)$v;
    return match (strtolower(substr($v, -1))) { 'g' => $n * 1073741824, 'm' => $n * 1048576, 'k' => $n * 1024, default => $n };
}
function hsendChunkSize(): int {
    $fit = min(hsendIniBytes('upload_max_filesize'), hsendIniBytes('post_max_size') - 65536);
    $size = min(HSEND_CHUNK, $fit);
    return max(262144, intdiv($size, 65536) * 65536);
}
function hsendChunkOf(array $meta): int { return max(1, (int)($meta['chunkSize'] ?? HSEND_CHUNK)); }
function hsendPartCount(int $size, int $chunk = HSEND_CHUNK): int { return (int)ceil($size / $chunk); }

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
 * @param array $files list of ['name'=>string,'size'=>int,'type'=>string,'path'=>?string] as declared by
 *                     the sender (`path` = the folder inside a dropped/picked directory, if any).
 * @return array ['ok'=>true,'code'=>...,'ownerToken'=>...,'expiresAt'=>int,'chunkSize'=>int] or error.
 */
function hsendCreate(array $files, string $note, string $device): array {
    if ($files === [] || count($files) > HSEND_MAX_FILES) return ['ok' => false, 'error' => 'Elige entre 1 y ' . HSEND_MAX_FILES . ' archivos.'];
    $clean = [];
    $total = 0;
    foreach (array_values($files) as $i => $file) {
        if (!is_array($file)) return ['ok' => false, 'error' => 'Lista de archivos inválida.'];
        $name = hsendCleanName((string)($file['name'] ?? ''));
        $size = is_numeric($file['size'] ?? null) ? (int)$file['size'] : -1;
        if ($name === '') return ['ok' => false, 'error' => 'Un archivo no tiene nombre válido.'];
        if ($size < 0 || $size > HSEND_MAX_FILE_BYTES) return ['ok' => false, 'error' => '«' . $name . '» supera 2 GB.'];
        $total += $size;
        $clean[] = [
            'index' => $i, 'name' => $name, 'path' => hsendCleanPath((string)($file['path'] ?? '')), 'size' => $size,
            'type' => hsendCleanType((string)($file['type'] ?? '')),
            'received' => 0, 'uploaded' => $size === 0,
        ];
    }
    if ($total > HSEND_MAX_TOTAL_BYTES) return ['ok' => false, 'error' => 'El paquete supera 5 GB en total.'];
    $code = hsendClaimCode();
    if ($code === null) return ['ok' => false, 'error' => 'No se pudo generar un código. Intenta de nuevo.'];
    $ownerToken = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    $now = time();
    $meta = [
        'v' => 2,
        'status' => 'uploading',
        'createdAt' => $now,
        'expiresAt' => $now + HSEND_TTL,
        'ownerHash' => hash('sha256', $ownerToken),
        'note' => hsendCleanNote($note),
        'noteRevision' => trim($note) === '' ? 0 : 1,
        'noteUpdatedAt' => trim($note) === '' ? 0 : $now,
        'device' => mb_substr(trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $device) ?? ''), 0, 60),
        'storage' => hsendCloudBlobs() ? 'cloud' : 'local',
        'chunkSize' => hsendChunkSize(),
        'files' => $clean,
        'totalBytes' => $total,
        'downloads' => 0,
    ];
    if (!hsendMetaWrite($code, $meta)) return ['ok' => false, 'error' => 'No se pudo guardar el paquete.'];
    return ['ok' => true, 'code' => $code, 'ownerToken' => $ownerToken, 'expiresAt' => $meta['expiresAt'], 'chunkSize' => $meta['chunkSize']];
}

function hsendOwnerValid(?array $meta, string $ownerToken): bool {
    return is_array($meta) && $ownerToken !== '' && hash_equals((string)($meta['ownerHash'] ?? ''), hash('sha256', $ownerToken));
}

/**
 * Stores one chunk (already in a PHP tmp path) of file $index at byte $offset. tus-style rules: the
 * offset must be chunk-aligned and either the next expected one (`received`) or one already received (an
 * idempotent re-send after a lost response); its length must be exactly the package's chunk size, or the remainder
 * for the last chunk. Returns ['ok'=>true,'meta'=>..., 'received'=>int] or ['ok'=>false,'error'=>...].
 */
function hsendStoreChunk(string $code, array $meta, int $index, int $offset, string $tmpPath, int $length): array {
    $slot = $meta['files'][$index] ?? null;
    if (!is_array($slot)) return ['ok' => false, 'error' => 'Archivo no declarado en el paquete.'];
    if (($meta['status'] ?? '') !== 'uploading') return ['ok' => false, 'error' => 'El paquete ya está cerrado.'];
    $size = (int)$slot['size'];
    $chunk = hsendChunkOf($meta);
    $received = (int)($slot['received'] ?? 0);
    if ($offset < 0 || $offset % $chunk !== 0 || $offset >= max(1, $size)) return ['ok' => false, 'error' => 'Posición de subida inválida.', 'received' => $received];
    if ($offset > $received) return ['ok' => false, 'error' => 'Falta un trozo anterior; reanuda desde ' . $received . '.', 'received' => $received, 'code' => 'offset_mismatch'];
    $expected = min($chunk, $size - $offset);
    if ($length !== $expected) return ['ok' => false, 'error' => 'El trozo no tiene el tamaño esperado.', 'received' => $received];
    $part = intdiv($offset, $chunk);
    if ($part === 0) $meta['files'][$index]['type'] = hsendDetectType($tmpPath, (string)$slot['type'], (string)$slot['name']);
    if (($meta['storage'] ?? 'local') === 'cloud') {
        $stored = supabaseStorageUpload(hsendPartObject($code, $index, $part), $tmpPath, 'application/octet-stream', true);
        if (empty($stored['ok'])) return ['ok' => false, 'error' => 'El almacenamiento rechazó el trozo. Se reintentará.', 'received' => $received];
    } elseif (!@copy($tmpPath, hsendPartFile($code, $index, $part))) {
        return ['ok' => false, 'error' => 'No se pudo guardar el trozo.', 'received' => $received];
    }
    $received = max($received, $offset + $length);
    $meta['files'][$index]['received'] = $received;
    $meta['files'][$index]['uploaded'] = $received >= $size;
    if (!hsendMetaWrite($code, $meta)) return ['ok' => false, 'error' => 'No se pudo actualizar el paquete.', 'received' => $received];
    return ['ok' => true, 'meta' => $meta, 'received' => $received];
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
    $files = is_array($meta) ? ($meta['files'] ?? []) : [];
    if (is_array($meta) && ($meta['storage'] ?? 'local') === 'cloud') {
        $prefixes = [];
        foreach ($files as $f) {
            $prefixes[] = hsendObjectPath($code, (int)$f['index']);
            for ($p = 0, $n = hsendPartCount((int)$f['size'], hsendChunkOf($meta)); $p < $n; $p++) $prefixes[] = hsendPartObject($code, (int)$f['index'], $p);
        }
        foreach (array_chunk($prefixes, 900) as $batch) {
            supabaseRequest('storage/v1/object/' . rawurlencode(supabaseStorageBucket()), [
                'method' => 'DELETE', 'use_secret' => true, 'content_type' => 'application/json',
                'body' => ['prefixes' => $batch], 'timeout' => 60,
            ]);
        }
    }
    foreach ($files as $f) {
        @unlink(hsendBlobFile($code, (int)$f['index']));
        for ($p = 0, $n = hsendPartCount((int)$f['size'], hsendChunkOf($meta)); $p < $n; $p++) @unlink(hsendPartFile($code, (int)$f['index'], $p));
    }
    sharedStateDel('hashcod-send', $code);
    @unlink(hsendMetaFile($code));
}

/** Local fallback only: removes packages whose stored expiry passed (shared state expires keys itself). */
function hsendSweepLocal(): void {
    foreach (glob(hsendLocalDir() . '/*.json') ?: [] as $file) {
        $meta = json_decode((string)@file_get_contents($file), true);
        if (!is_array($meta) || (int)($meta['expiresAt'] ?? 0) <= time()) @unlink($file);
    }
    // Blob/part names are keyed by a different hash than meta files, so expired ones are swept by age.
    foreach (array_merge(glob(hsendLocalDir() . '/*.bin') ?: [], glob(hsendLocalDir() . '/*.part') ?: []) as $blob) {
        if (@filemtime($blob) < time() - HSEND_TTL - 3600) @unlink($blob);
    }
}

/**
 * Sets the package note (sender only, any time before expiry — also after the upload finished).
 * Optimistic concurrency: $baseRevision must equal the stored revision, so two tabs editing the same
 * note never silently overwrite each other; a stale save gets the current note back instead.
 * Returns ['ok'=>true,'meta'=>...] or ['ok'=>false,'error'=>...,'code'=>'stale_note','note'=>...,'noteRevision'=>int].
 */
function hsendSetNote(string $code, array $meta, string $note, int $baseRevision): array {
    $current = (int)($meta['noteRevision'] ?? ((string)($meta['note'] ?? '') === '' ? 0 : 1));
    if ($baseRevision !== $current) {
        return ['ok' => false, 'code' => 'stale_note', 'error' => 'La nota cambió en otra pestaña. Revisa la versión actual antes de guardar.',
            'note' => (string)($meta['note'] ?? ''), 'noteRevision' => $current];
    }
    if (mb_strlen($note) > HSEND_MAX_NOTE + 200) return ['ok' => false, 'error' => 'La nota supera ' . HSEND_MAX_NOTE . ' caracteres.'];
    $meta['note'] = hsendCleanNote($note);
    $meta['noteRevision'] = $current + 1;
    $meta['noteUpdatedAt'] = time();
    if (!hsendMetaWrite($code, $meta)) return ['ok' => false, 'error' => 'No se pudo guardar la nota.'];
    return ['ok' => true, 'meta' => $meta];
}

// ---- reading ---------------------------------------------------------------------------------------

/** Bytes of one stored part (v2), or of the whole file for packages created before chunking (v1). */
function hsendReadPart(string $code, array $meta, int $index, int $part): ?string {
    $legacy = (int)($meta['v'] ?? 1) < 2;
    if (($meta['storage'] ?? 'local') === 'cloud') {
        $res = supabaseStorageDownload($legacy ? hsendObjectPath($code, $index) : hsendPartObject($code, $index, $part));
        return !empty($res['ok']) && is_string($res['data'] ?? null) ? $res['data'] : null;
    }
    $file = $legacy ? hsendBlobFile($code, $index) : hsendPartFile($code, $index, $part);
    return is_readable($file) ? (string)file_get_contents($file) : null;
}

/** Whole file in memory — only for small reads (tests, the code viewer's ≤5 MiB files). */
function hsendReadFile(string $code, array $meta, int $index): ?string {
    $out = '';
    $ok = true;
    hsendStream($code, $meta, $index, 0, max(0, (int)$meta['files'][$index]['size'] - 1), function (string $bytes) use (&$out) { $out .= $bytes; }, $ok);
    return $ok ? $out : null;
}

/**
 * Emits bytes [$start, $end] (inclusive) of file $index through $emit, part by part, never holding more
 * than one part in memory. Sets $ok=false if a part is missing.
 */
function hsendStream(string $code, array $meta, int $index, int $start, int $end, callable $emit, bool &$ok): void {
    $ok = true;
    $size = (int)$meta['files'][$index]['size'];
    if ($size === 0 || $end < $start) return;
    if ((int)($meta['v'] ?? 1) < 2) {
        $data = hsendReadPart($code, $meta, $index, 0);
        if ($data === null) { $ok = false; return; }
        $emit(substr($data, $start, $end - $start + 1));
        return;
    }
    $chunk = hsendChunkOf($meta);
    for ($part = intdiv($start, $chunk), $last = intdiv($end, $chunk); $part <= $last; $part++) {
        $data = hsendReadPart($code, $meta, $index, $part);
        if ($data === null) { $ok = false; return; }
        $partStart = $part * $chunk;
        $from = max($start, $partStart) - $partStart;
        $to = min($end, $partStart + strlen($data) - 1) - $partStart;
        $emit(substr($data, $from, $to - $from + 1));
    }
}

/** Which viewer the receiver offers: 'code' | 'pdf' | 'image' | 'video' | 'audio' | null. */
function hsendViewer(array $file): ?string {
    $type = (string)$file['type'];
    $name = strtolower((string)$file['name']);
    $ext = pathinfo($name, PATHINFO_EXTENSION);
    if ($type === 'application/pdf' || $ext === 'pdf') return 'pdf';
    if (in_array($type, HSEND_INLINE_TYPES, true)) {
        foreach (['image', 'video', 'audio'] as $kind) if (str_starts_with($type, $kind . '/')) return $kind;
    }
    if ((int)$file['size'] <= HSEND_CODE_VIEW_MAX && (in_array($ext, HSEND_CODE_EXTENSIONS, true) || in_array($name, HSEND_CODE_NAMES, true))) return 'code';
    if ($type === 'text/plain' && (int)$file['size'] <= HSEND_CODE_VIEW_MAX) return 'code';
    return null;
}

/** What the receiver sees: never the owner hash or storage internals. */
function hsendPublicView(string $code, array $meta): array {
    return [
        'code' => hsendFormatCode($code),
        'status' => $meta['status'],
        'createdAt' => $meta['createdAt'],
        'expiresAt' => $meta['expiresAt'],
        'note' => (string)($meta['note'] ?? ''),
        'noteRevision' => (int)($meta['noteRevision'] ?? ((string)($meta['note'] ?? '') === '' ? 0 : 1)),
        'noteUpdatedAt' => (int)($meta['noteUpdatedAt'] ?? ((string)($meta['note'] ?? '') === '' ? 0 : $meta['createdAt'])),
        'device' => $meta['device'],
        'totalBytes' => $meta['totalBytes'],
        'files' => array_map(fn($f) => [
            'index' => $f['index'], 'name' => $f['name'], 'path' => (string)($f['path'] ?? ''), 'size' => $f['size'], 'type' => $f['type'],
            'uploaded' => (bool)$f['uploaded'], 'received' => (int)($f['received'] ?? ($f['uploaded'] ? $f['size'] : 0)),
            'previewable' => in_array($f['type'], HSEND_INLINE_TYPES, true), 'viewer' => hsendViewer($f),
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

/** A folder path inside the package ("fotos/2026"): each segment cleaned, no "." / ".." segments. */
function hsendCleanPath(string $path): string {
    $segments = [];
    foreach (preg_split('~[/\\\\]+~', $path) ?: [] as $segment) {
        $segment = hsendCleanName($segment);
        if ($segment !== '' && $segment !== '..' && $segment !== '.') $segments[] = $segment;
    }
    return mb_substr(implode('/', $segments), 0, HSEND_MAX_PATH);
}

/** A note keeps its line breaks and tabs; other control characters go, runs of blank lines and the length are capped. */
function hsendCleanNote(string $note): string {
    if (!mb_check_encoding($note, 'UTF-8')) return '';
    $note = str_replace(["\r\n", "\r"], "\n", $note);
    $note = preg_replace('/[\x00-\x08\x0B-\x1F\x7F]+/u', '', $note) ?? '';
    $note = preg_replace("/\n{4,}/", "\n\n\n", $note) ?? '';
    return mb_substr(trim($note), 0, HSEND_MAX_NOTE);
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
