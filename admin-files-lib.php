<?php
declare(strict_types=1);
/**
 * Administrator access to the documents users upload to Files (admin dashboard > Negocio > Revisar
 * solicitudes). Accounts still need each file's code to open it; the administrator does not — and only
 * the administrator: every route here sits behind adminRequire() in router.php (/api/admin/*).
 *
 *  - List: the same public metadata every device sees (Files edge function `files.list`: id, name, type,
 *    size, upload date — never the code or its hash).
 *  - Read: this server fetches the object straight from Supabase Storage with a service key and never
 *    asks for the code. The key must belong to the Files edge function's own project: either
 *    HASHCOD_SHARED_CLOUD_SERVICE_KEY, or an existing service key (HASHCOD_AUTH_SUPABASE_SERVICE_KEY /
 *    SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY) whose configured URL is that same project. A key of
 *    another project is never sent there.
 * Each document also carries the uploader's name, email and phone (asked in the upload dialog, stored
 * encrypted — hashcod-uploader-contact-lib.php); they are only ever returned here.
 * Every admin read is logged (error_log) with the file id and the mode.
 */
if (!defined('HCS_LIBRARY_ONLY')) define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/secrets.php';
require_once __DIR__ . '/hashcod-uploader-contact-lib.php';

const ADMIN_FILES_BUCKET = 'hashcod-shared-cloud';
const ADMIN_FILES_MAX_BYTES = 52428800;          // the edge function's per-file limit
const ADMIN_FILES_TEXT_MAX = 5 * 1048576;
const ADMIN_FILES_INLINE = [
    'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif',
    'application/pdf',
    'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/mp4',
    'video/mp4', 'video/webm', 'video/ogg',
];
const ADMIN_FILES_CODE_EXT = ['json', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'sh', 'sql', 'yaml', 'yml', 'toml', 'ini', 'env', 'xml', 'html', 'htm', 'svg', 'css', 'scss', 'md', 'txt', 'csv', 'log', 'graphql'];

function adminFilesProjectOrigin(): string {
    $parts = parse_url(securitySharedCloudEdgeUrl());
    return is_array($parts) && ($parts['scheme'] ?? '') === 'https' && !empty($parts['host']) ? 'https://' . strtolower($parts['host']) : '';
}

/** ['url'=>origin,'key'=>service key,'source'=>variable name] or ['url'=>'','key'=>'','reason'=>...]. */
function adminFilesStorageConfig(): array {
    $origin = adminFilesProjectOrigin();
    if ($origin === '') return ['url' => '', 'key' => '', 'reason' => 'No se conoce el proyecto de Files.'];
    $get = static fn(string $n): string => trim((string)secretGet($n, function_exists('envValue') ? envValue($n) : (getenv($n) ?: '')));
    $direct = $get('HASHCOD_SHARED_CLOUD_SERVICE_KEY');
    if ($direct !== '') return ['url' => $origin, 'key' => $direct, 'source' => 'HASHCOD_SHARED_CLOUD_SERVICE_KEY'];
    $pairs = [
        ['HASHCOD_AUTH_SUPABASE_URL', ['HASHCOD_AUTH_SUPABASE_SERVICE_KEY']],
        ['SUPABASE_URL', ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY']],
    ];
    foreach ($pairs as [$urlName, $keyNames]) {
        $url = $get($urlName);
        $parts = $url !== '' ? parse_url($url) : null;
        $candidate = is_array($parts) && !empty($parts['host']) ? 'https://' . strtolower($parts['host']) : '';
        if ($candidate !== $origin) continue;
        foreach ($keyNames as $keyName) {
            $key = $get($keyName);
            if ($key !== '') return ['url' => $origin, 'key' => $key, 'source' => $keyName];
        }
    }
    return ['url' => '', 'key' => '', 'reason' => 'Para ver los documentos sin código, el servidor necesita la llave de servicio del proyecto de Files (' . $origin . '): '
        . 'agrega HASHCOD_SHARED_CLOUD_SERVICE_KEY en Railway, o usa HASHCOD_AUTH_SUPABASE_URL de ese mismo proyecto.'];
}

/** The uploaded documents (newest first), as the Files edge function lists them for every device. */
function adminFilesList(): array {
    $response = hcsCallSafe('files.list');
    $data = $response === null ? null : json_decode((string)$response['raw'], true);
    if (!is_array($data) || empty($data['ok'])) return ['ok' => false, 'status' => 503, 'error' => 'No se pudo leer la lista de documentos.'];
    $storage = adminFilesStorageConfig();
    $files = [];
    foreach (is_array($data['files'] ?? null) ? $data['files'] : [] as $f) {
        if (!is_array($f) || !is_string($f['id'] ?? null)) continue;
        $files[] = [
            'id' => $f['id'], 'name' => (string)($f['name'] ?? 'archivo'), 'type' => (string)($f['type'] ?? 'application/octet-stream'),
            'size' => (int)($f['size'] ?? 0), 'uploadedAt' => (string)($f['uploadedAt'] ?? ''), 'viewer' => adminFilesViewer($f),
            'uploader' => hucForFile($f['id']),
        ];
    }
    return ['ok' => true, 'status' => 200, 'files' => $files, 'canOpen' => $storage['key'] !== '', 'storageNote' => $storage['key'] === '' ? $storage['reason'] : ''];
}

/** hcsCall() answers errors itself (and exits); the admin list needs a soft failure instead. */
function hcsCallSafe(string $action): ?array {
    if (!function_exists('curl_init')) return null;
    $ch = curl_init(hcsEdgeUrl() . '?action=' . rawurlencode($action));
    $headers = ['Accept: application/json', 'X-Client-Route: hashcod-admin-files'];
    if (hcsGatewaySecret() !== '') $headers[] = 'X-Hashcod-Gateway: ' . hcsGatewaySecret();
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_TIMEOUT => 30, CURLOPT_HTTPHEADER => $headers]);
    $raw = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return $raw === false || $status < 200 || $status >= 300 ? null : ['status' => $status, 'raw' => (string)$raw];
}

/** 'pdf' | 'image' | 'video' | 'audio' | 'code' | null */
function adminFilesViewer(array $file): ?string {
    $type = strtolower((string)($file['type'] ?? ''));
    $ext = strtolower(pathinfo((string)($file['name'] ?? ''), PATHINFO_EXTENSION));
    if ($type === 'application/pdf' || $ext === 'pdf') return 'pdf';
    foreach (['image', 'video', 'audio'] as $kind) if (str_starts_with($type, $kind . '/') && in_array($type, ADMIN_FILES_INLINE, true)) return $kind;
    if ((int)($file['size'] ?? 0) <= ADMIN_FILES_TEXT_MAX && (in_array($ext, ADMIN_FILES_CODE_EXT, true) || str_starts_with($type, 'text/'))) return 'code';
    return null;
}

/** Streams one uploaded document to the administrator — no file code involved. Exits. */
function adminFilesServe(string $id, string $mode): void {
    $json = static function (array $p, int $s): void { http_response_code($s); header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store, private'); echo json_encode($p, JSON_UNESCAPED_UNICODE); exit; };
    if (!preg_match('/^fv_[A-Za-z0-9_-]{8,64}$/', $id)) $json(['ok' => false, 'error' => 'Documento no válido.'], 400);
    $storage = adminFilesStorageConfig();
    if ($storage['key'] === '') $json(['ok' => false, 'code' => 'storage_key_missing', 'error' => $storage['reason']], 503);
    $list = adminFilesList();
    $file = null;
    foreach ($list['files'] ?? [] as $f) if ($f['id'] === $id) { $file = $f; break; }
    if ($file === null) $json(['ok' => false, 'error' => 'Ese documento no existe o fue eliminado.'], 404);
    $viewer = $file['viewer'];
    $mode = $mode === 'inline' && in_array($file['type'], ADMIN_FILES_INLINE, true) ? 'inline' : ($mode === 'text' && $viewer === 'code' ? 'text' : 'attachment');

    $buffer = fopen('php://temp/maxmemory:8388608', 'w+b');
    $ch = curl_init($storage['url'] . '/storage/v1/object/' . rawurlencode(ADMIN_FILES_BUCKET) . '/files/' . rawurlencode($id));
    $bytes = 0;
    curl_setopt_array($ch, [
        CURLOPT_HTTPHEADER => ['apikey: ' . $storage['key'], 'Authorization: Bearer ' . $storage['key']],
        CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_TIMEOUT => 120,
        CURLOPT_WRITEFUNCTION => static function ($c, string $chunk) use ($buffer, &$bytes): int {
            $bytes += strlen($chunk);
            if ($bytes > ADMIN_FILES_MAX_BYTES + 1024) return 0;
            return fwrite($buffer, $chunk) === false ? 0 : strlen($chunk);
        },
    ]);
    $ok = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($ok === false || $status < 200 || $status >= 300) {
        fclose($buffer);
        $json(['ok' => false, 'error' => $status === 400 || $status === 401 || $status === 403 ? 'La llave de servicio no tiene acceso al almacenamiento de Files.' : 'No se pudo leer el documento del almacenamiento.'], 502);
    }
    error_log('[admin-files] admin read ' . $id . ' mode=' . $mode);
    rewind($buffer);
    $name = (string)$file['name'];
    $ascii = preg_replace('/[^A-Za-z0-9._ -]+/', '_', $name) ?: 'documento';
    header('Content-Type: ' . ($mode === 'inline' ? $file['type'] : ($mode === 'text' ? 'text/plain; charset=utf-8' : 'application/octet-stream')));
    header('Content-Length: ' . $bytes);
    header('Content-Disposition: ' . ($mode === 'attachment' ? 'attachment' : 'inline') . '; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode($name));
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    header('Cross-Origin-Resource-Policy: same-origin');
    header('X-Robots-Tag: noindex');
    if ($file['type'] !== 'application/pdf') header("Content-Security-Policy: sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
    while (ob_get_level() > 0) ob_end_flush();
    fpassthru($buffer);
    fclose($buffer);
    exit;
}
