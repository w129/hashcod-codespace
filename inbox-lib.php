<?php
declare(strict_types=1);
/**
 * Buzón de cuentas (docs/INBOX.md): el administrador envía desde OpencriptG (cualquier herramienta del laboratorio, en /admin/opencriptg/)
 * un resultado a UNA cuenta y solo esa cuenta lo ve en el buzón de la plataforma.
 *
 * ARCHIVOS: en Supabase Storage (bucket privado, «hashcod-inbox» o INBOX_SUPABASE_BUCKET), cifrados trozo a trozo, si hay credenciales:
 * SUPABASE_URL + clave de servicio o, si no, el proyecto de las cuentas (HASHCOD_AUTH_SUPABASE_URL + su clave de servicio). Sin ellas,
 * en el almacén PostgreSQL compartido. Cada envío recuerda dónde está su archivo ('store'), así que conviven envíos de los dos sitios.
 * Por cuenta (id de Supabase Auth: el de hashcodAuthSession() y el que lista /api/admin/accounts) hay un índice (la lista, sin contenido)
 * y el archivo de cada envío, partido en trozos de 4 MB (así no hay tamaño máximo: nada se carga entero en memoria ni viaja de una vez).
 * No hay tope de envíos ni de tamaño: un envío solo desaparece cuando la cuenta lo borra. Todo va cifrado (secretsEncrypt, AES-256-GCM con la clave de datos de la plataforma) en el almacén
 * PostgreSQL compartido si está activo (producción) o, si no, en data_storage/inbox/ (edición local). Cada lectura y escritura lleva el uid.
 */
require_once __DIR__ . '/shared-kv.php';
if (!function_exists('secretsEncrypt')) require_once __DIR__ . '/secrets.php';

const INBOX_NS = 'inbox';
const INBOX_LEGACY_NS = 'label_inbox';      // buzón de etiquetas anterior (solo SVG en el índice): se migra al leerlo
const INBOX_UP_NS = 'inbox_up';             // subidas en curso (comenzar → trozos → terminar)
const INBOX_CHUNK = 4194304;                // 4 MB por trozo (también lo que lee y sube OpencriptG de cada vez)
const INBOX_PENDING_TTL = 86400;            // una subida que no se termina caduca (con sus trozos) en un día
const INBOX_PEND_NS = 'inbox_pend';         // subidas a Supabase en curso: si se abandonan, sus trozos se borran pasado un día

/** Extensión → [tipo MIME, vista previa]. El tipo lo decide el servidor por la extensión, nunca lo que diga el cliente. */
const INBOX_TYPES = [
    'svg' => ['image/svg+xml', 'image'], 'png' => ['image/png', 'image'], 'jpg' => ['image/jpeg', 'image'], 'jpeg' => ['image/jpeg', 'image'],
    'gif' => ['image/gif', 'image'], 'webp' => ['image/webp', 'image'],
    'txt' => ['text/plain', 'text'], 'md' => ['text/markdown', 'text'], 'csv' => ['text/csv', 'text'], 'json' => ['application/json', 'text'],
    'coffee' => ['text/plain', 'text'], 'yaml' => ['text/yaml', 'text'], 'yml' => ['text/yaml', 'text'], 'xml' => ['application/xml', 'text'],
    'log' => ['text/plain', 'text'], 'pem' => ['text/plain', 'text'], 'ocgs' => ['application/octet-stream', 'none'],
    'pdf' => ['application/pdf', 'none'], 'zip' => ['application/zip', 'none'], 'xlsx' => ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'none'],
    'docx' => ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'none'], 'ods' => ['application/vnd.oasis.opendocument.spreadsheet', 'none'],
    'html' => ['text/plain', 'text'], 'htm' => ['text/plain', 'text'],   // HTML se muestra como texto, nunca se interpreta
    'mp3' => ['audio/mpeg', 'none'], 'wav' => ['audio/wav', 'none'], 'ogg' => ['audio/ogg', 'none'], 'webm' => ['audio/webm', 'none'], 'mp4' => ['video/mp4', 'none'],
];

function inboxValidUid($uid): bool {
    return is_string($uid) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $uid) === 1;
}

function inboxValidId($id): bool {
    return is_string($id) && preg_match('/^(lbx|ibx)_[0-9a-f]{20}$/D', $id) === 1;
}

function inboxClean(string $s, int $max): string {
    $s = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $s) ?? '';
    return trim(mb_substr($s, 0, $max));
}

/** Nombre de archivo seguro (sin rutas ni caracteres raros) y su tipo. */
function inboxFileType(string $name): array {
    $base = basename(str_replace('\\', '/', $name));
    $base = preg_replace('/[^\p{L}\p{N}._ -]+/u', '-', $base) ?? '';
    $base = trim(mb_substr($base, 0, 120), ' .-');
    if ($base === '') $base = 'archivo';
    $ext = strtolower(pathinfo($base, PATHINFO_EXTENSION));
    [$mime, $preview] = INBOX_TYPES[$ext] ?? ['application/octet-stream', 'none'];
    return [$base, $mime, $preview];
}

function inboxSeal(string $plain): string {
    $sealed = secretsEncrypt($plain);
    if (!is_string($sealed) || strpos($sealed, 'l8e1:') !== 0) throw new RuntimeException('inbox_seal_failed');
    return $sealed;
}

function inboxOpen(?string $raw): ?string {
    if ($raw === null || $raw === '' || strpos($raw, 'l8e') !== 0) return null;
    $p = secretsDecrypt($raw);
    return is_string($p) ? $p : null;
}

function inboxDecodeIndex(?string $raw): array {
    $data = json_decode((string)inboxOpen($raw), true);
    return is_array($data) && is_array($data['items'] ?? null) ? array_values(array_filter($data['items'], 'is_array')) : [];
}

function inboxDir(string $uid = ''): string {
    $dir = __DIR__ . '/data_storage/inbox' . ($uid !== '' ? '/' . $uid : '');
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}

// ── Supabase Storage ──
/** Credenciales de Storage: [url, clave de servicio, bucket] o null (entonces los archivos van al almacén PostgreSQL). */
function inboxSb(bool $reset = false): ?array {
    static $cfg = false;
    if ($reset) $cfg = false;
    if ($cfg !== false) return $cfg;
    if (strtolower((string)getenv('INBOX_STORAGE')) === 'db') return $cfg = null;   // forzar la base de datos (pruebas, emergencias)
    if (!function_exists('hashcodAuthConfig')) require_once __DIR__ . '/platform-auth-lib.php';
    $url = ''; $key = '';
    $c = function_exists('supabaseConfig') ? supabaseConfig() : [];
    if (!empty($c['configured']) && (string)($c['secret_key'] ?? '') !== '') { $url = (string)$c['url']; $key = (string)$c['secret_key']; }
    if ($url === '') { $url = (string)hashcodAuthConfig()['url']; $key = hashcodAuthAdminKey(); }
    if ($url === '' || $key === '') return $cfg = null;
    $bucket = preg_replace('/[^a-z0-9_-]/', '', strtolower((string)(getenv('INBOX_SUPABASE_BUCKET') ?: 'hashcod-inbox'))) ?: 'hashcod-inbox';
    return $cfg = ['url' => rtrim($url, '/'), 'key' => $key, 'bucket' => $bucket];
}

/** Llamada a la API de Storage con la clave de servicio (solo en el servidor). Devuelve [estado HTTP, cuerpo]. */
function inboxSbCall(string $method, string $path, ?string $body = null, string $type = 'application/json', int $timeout = 90): array {
    $c = inboxSb();
    if ($c === null) return [0, ''];
    $ch = curl_init($c['url'] . '/storage/v1/' . $path);
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => $timeout,
        CURLOPT_HTTPHEADER => ['apikey: ' . $c['key'], 'Authorization: Bearer ' . $c['key'], 'Content-Type: ' . $type, 'x-upsert: true']]);
    if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    $raw = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return $raw === false ? [0, ''] : [$status, (string)$raw];
}

/** El bucket privado existe (se crea la primera vez). */
function inboxSbEnsureBucket(): void {
    static $done = '';
    $c = inboxSb();
    if ($done === $c['url'] . '|' . $c['bucket']) return;
    [$st] = inboxSbCall('GET', 'bucket/' . rawurlencode($c['bucket']), null, 'application/json', 10);
    if ($st !== 200) {
        [$st, $body] = inboxSbCall('POST', 'bucket', (string)json_encode(['id' => $c['bucket'], 'name' => $c['bucket'], 'public' => false]), 'application/json', 10);
        if (!in_array($st, [200, 201, 409], true) && !str_contains(strtolower($body), 'already exists')) throw new RuntimeException('inbox_storage_unavailable: bucket ' . $st);
    }
    $done = $c['url'] . '|' . $c['bucket'];
}

function inboxSbObject(string $uid, string $id, int $n): string { return rawurlencode(inboxSb()['bucket']) . '/' . $uid . '/' . $id . '/' . $n . '.bin'; }

function inboxSbDelete(array $paths): void {
    $c = inboxSb();
    foreach (array_chunk($paths, 500) as $batch) inboxSbCall('DELETE', 'object/' . rawurlencode($c['bucket']), (string)json_encode(['prefixes' => $batch]), 'application/json', 30);
}

/** Registro de subidas a Supabase en curso (para borrar los trozos de las abandonadas). */
function inboxPendSet(string $id, ?array $v): void {
    if (sharedKvEnabled()) { $v === null ? sharedKvDelete(INBOX_PEND_NS, $id) : sharedKvPut(INBOX_PEND_NS, $id, (string)json_encode($v)); return; }
    $f = inboxDir('_pend') . "/$id.json";
    $v === null ? @unlink($f) : @file_put_contents($f, (string)json_encode($v), LOCK_EX);
}

/** Borra los trozos de las subidas a Supabase abandonadas hace más de un día (se llama de vez en cuando al comenzar un envío). */
function inboxSweepPending(): void {
    if (inboxSb() === null) return;
    $ids = sharedKvEnabled() ? sharedKvList(INBOX_PEND_NS, '', 200) : array_map(fn($f) => basename($f, '.json'), glob(inboxDir('_pend') . '/*.json') ?: []);
    foreach ($ids as $id) {
        if (!inboxValidId($id)) continue;
        $raw = sharedKvEnabled() ? sharedKvGet(INBOX_PEND_NS, $id) : (string)@file_get_contents(inboxDir('_pend') . "/$id.json");
        $v = json_decode((string)$raw, true);
        if (!is_array($v) || (int)($v['at'] ?? 0) > time() - INBOX_PENDING_TTL || !inboxValidUid($v['uid'] ?? null)) continue;
        [$st, $body] = inboxSbCall('POST', 'object/list/' . rawurlencode(inboxSb()['bucket']), (string)json_encode(['prefix' => $v['uid'] . '/' . $id . '/', 'limit' => 1000]), 'application/json', 20);
        $list = $st === 200 ? json_decode($body, true) : null;
        if (is_array($list)) inboxSbDelete(array_map(fn($o) => $v['uid'] . '/' . $id . '/' . $o['name'], array_filter($list, fn($o) => is_array($o) && isset($o['name']))));
        inboxPendSet($id, null);
    }
}

// ── contenido de cada envío, en trozos: "<uid>/<id>/<n>" (los envíos del primer buzón general tienen un solo valor "<uid>/<id>") ──
function inboxChunkKey(string $uid, string $id, int $n): string { return $uid . '/' . $id . '/' . $n; }

function inboxPutChunk(string $uid, string $id, int $n, string $bytes, bool $pending, string $store = 'kv'): void {
    $sealed = inboxSeal($bytes);
    if ($store === 'supabase') {
        [$st, $body] = inboxSbCall('POST', 'object/' . inboxSbObject($uid, $id, $n), $sealed, 'application/octet-stream');
        if ($st !== 200 && $st !== 201) throw new RuntimeException('inbox_storage_unavailable: put ' . $st . ' ' . substr($body, 0, 120));
        return;
    }
    if (sharedKvEnabled()) { sharedKvPut(INBOX_NS, inboxChunkKey($uid, $id, $n), $sealed, $pending ? INBOX_PENDING_TTL : 0); return; }
    $dir = inboxDir($uid) . '/' . $id;
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    if ($pending && $n === 0) @touch($dir . '/.pending');
    if (@file_put_contents($dir . '/' . $n . '.bin', $sealed, LOCK_EX) === false) throw new RuntimeException('inbox_unavailable');
    @chmod($dir . '/' . $n . '.bin', 0600);
}

/** Los trozos de una subida terminada dejan de caducar. */
function inboxCommitChunks(string $uid, string $id, string $store = 'kv'): void {
    if ($store === 'supabase') { inboxPendSet($id, null); return; }
    if (sharedKvEnabled()) {
        $like = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $uid . '/' . $id . '/') . '%';
        sharedKvRun(fn(PDO $pdo) => $pdo->prepare("UPDATE hc_kv SET expires_at = NULL WHERE ns = ? AND k LIKE ? ESCAPE '\\'")->execute([INBOX_NS, $like]));
        return;
    }
    @unlink(inboxDir($uid) . '/' . $id . '/.pending');
}

function inboxGetChunk(string $uid, string $id, int $n, string $store = 'kv'): ?string {
    if ($store === 'supabase') {
        if (inboxSb() === null) return null;
        [$st, $body] = inboxSbCall('GET', 'object/' . inboxSbObject($uid, $id, $n), null, 'application/json');
        return $st === 200 ? inboxOpen($body) : null;
    }
    if (sharedKvEnabled()) return inboxOpen(sharedKvGet(INBOX_NS, inboxChunkKey($uid, $id, $n)));
    $f = inboxDir($uid) . '/' . $id . '/' . $n . '.bin';
    return is_file($f) ? inboxOpen((string)@file_get_contents($f)) : null;
}

function inboxGetLegacy(string $uid, string $id): ?string {
    if (sharedKvEnabled()) return inboxOpen(sharedKvGet(INBOX_NS, $uid . '/' . $id));
    $f = inboxDir($uid) . '/' . $id . '.bin';
    return is_file($f) ? inboxOpen((string)@file_get_contents($f)) : null;
}

/**
 * Entrega el archivo de un envío trozo a trozo a $out(string): nunca entero en memoria. Con $limit > 0 para tras esos bytes
 * (vista previa de texto). Devuelve false si falta algún trozo.
 */
function inboxStream(string $uid, array $it, callable $out, int $limit = 0): bool {
    $id = (string)($it['id'] ?? '');
    if (!inboxValidUid($uid) || !inboxValidId($id)) return false;
    $chunks = isset($it['chunks']) ? (int)$it['chunks'] : -1;
    $sent = 0;
    for ($n = 0; $chunks < 0 ? $n < 1 : $n < $chunks; $n++) {
        $bytes = $chunks < 0 ? inboxGetLegacy($uid, $id) : inboxGetChunk($uid, $id, $n, (string)($it['store'] ?? 'kv'));
        if ($bytes === null) return false;
        if ($limit > 0 && $sent + strlen($bytes) > $limit) { $out(substr($bytes, 0, $limit - $sent)); return true; }
        $out($bytes);
        $sent += strlen($bytes);
        unset($bytes);
    }
    return true;
}

/** El archivo entero (solo para archivos pequeños y pruebas). */
function inboxGetContent(string $uid, array $it): ?string {
    $buf = '';
    return inboxStream($uid, $it, function (string $b) use (&$buf) { $buf .= $b; }) ? $buf : null;
}

function inboxDeleteContent(string $uid, array $it): void {
    $id = (string)($it['id'] ?? '');
    if (!inboxValidId($id)) return;
    $chunks = isset($it['chunks']) ? (int)$it['chunks'] : -1;
    if (($it['store'] ?? 'kv') === 'supabase') {
        if (inboxSb() !== null && $chunks > 0) inboxSbDelete(array_map(fn($n) => $uid . '/' . $id . '/' . $n . '.bin', range(0, $chunks - 1)));
        return;
    }
    if (sharedKvEnabled()) {
        if ($chunks < 0) { sharedKvDelete(INBOX_NS, $uid . '/' . $id); return; }
        for ($n = 0; $n < $chunks; $n++) sharedKvDelete(INBOX_NS, inboxChunkKey($uid, $id, $n));
        return;
    }
    if ($chunks < 0) { @unlink(inboxDir($uid) . '/' . $id . '.bin'); return; }
    $dir = inboxDir($uid) . '/' . $id;
    for ($n = 0; $n < $chunks; $n++) @unlink($dir . '/' . $n . '.bin');
    @unlink($dir . '/.pending');
    @rmdir($dir);
}

/** Envíos del buzón de etiquetas anterior (SVG dentro del índice) → formato nuevo. Devuelve [ítems, contenidos por id]. */
function inboxLegacyItems(string $uid): array {
    $raw = sharedKvEnabled() ? sharedKvGet(INBOX_LEGACY_NS, $uid) : (is_file(__DIR__ . '/data_storage/label_inbox/' . $uid . '.json') ? (string)file_get_contents(__DIR__ . '/data_storage/label_inbox/' . $uid . '.json') : null);
    $items = []; $contents = [];
    foreach (inboxDecodeIndex($raw) as $old) {
        $svg = (string)($old['svg'] ?? '');
        if ($svg === '' || !inboxValidId($old['id'] ?? null)) continue;
        $ref = (string)($old['ref'] ?? '');
        [$name, $mime, $preview] = inboxFileType('etiqueta-' . ($ref !== '' ? $ref : 'sin-ref') . '.svg');
        $items[] = ['id' => $old['id'], 'kind' => 'label', 'tool' => 'Etiquetas', 'title' => (string)($old['title'] ?? ''), 'note' => (string)($old['note'] ?? ''),
            'ref' => $ref, 'name' => $name, 'mime' => $mime, 'preview' => $preview, 'size' => strlen($svg), 'chunks' => 1, 'sentAt' => (int)($old['sentAt'] ?? 0), 'readAt' => (int)($old['readAt'] ?? 0)];
        $contents[$old['id']] = $svg;
    }
    return [$items, $contents];
}

function inboxDropLegacy(string $uid): void {
    if (sharedKvEnabled()) { sharedKvDelete(INBOX_LEGACY_NS, $uid); return; }
    @unlink(__DIR__ . '/data_storage/label_inbox/' . $uid . '.json');
}

/** Lista del buzón de $uid (sin contenido). */
function inboxLoad(string $uid): array {
    if (!inboxValidUid($uid)) return [];
    $raw = sharedKvEnabled() ? sharedKvGet(INBOX_NS, $uid) : (is_file(inboxDir() . '/' . $uid . '.json') ? (string)@file_get_contents(inboxDir() . '/' . $uid . '.json') : null);
    $items = inboxDecodeIndex($raw);
    [$legacy] = inboxLegacyItems($uid);
    if ($legacy !== []) $items = inboxMutate($uid, fn(array $cur) => $cur);   // migra en una escritura atómica
    return $items;
}

/**
 * Cambia la lista de $uid de forma atómica: $fn(array $items): ?array (null = no escribir). Devuelve la lista final.
 * Los envíos que salen de la lista (solo porque la cuenta los borra) pierden también su archivo. No hay topes: nada sale solo.
 */
function inboxMutate(string $uid, callable $fn): array {
    if (!inboxValidUid($uid)) throw new InvalidArgumentException('inbox_uid');
    $result = []; $removed = []; $hadLegacy = false;
    $apply = function (array $items) use ($fn, $uid, &$result, &$removed, &$hadLegacy): ?array {
        [$legacy, $contents] = inboxLegacyItems($uid);
        $migrated = false;
        if ($legacy !== []) {
            $known = array_column($items, 'id');
            foreach ($legacy as $it) if (!in_array($it['id'], $known, true)) { inboxPutChunk($uid, $it['id'], 0, $contents[$it['id']], false); $items[] = $it; }
            usort($items, fn($a, $b) => ($b['sentAt'] ?? 0) <=> ($a['sentAt'] ?? 0));
            $migrated = $hadLegacy = true;
        }
        $next = $fn($items);
        if ($next === null && !$migrated) { $result = $items; return null; }
        $keep = array_values($next ?? $items);
        $keepIds = array_column($keep, 'id');
        foreach ($items as $it) if (!in_array($it['id'] ?? '', $keepIds, true)) $removed[] = $it;
        $result = $keep;
        return $keep;
    };
    if (sharedKvEnabled()) {
        sharedKvUpdate(INBOX_NS, $uid, function (?string $cur) use ($apply) {
            $next = $apply(inboxDecodeIndex($cur));
            if ($next === null) return ['keep'];
            return $next === [] ? ['delete'] : ['write', inboxSeal((string)json_encode(['v' => 2, 'items' => $next], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE))];
        }, true);
    } else {
        $f = inboxDir() . '/' . $uid . '.json';
        $h = @fopen($f, 'c+');
        if ($h === false) throw new RuntimeException('inbox_unavailable');
        try {
            flock($h, LOCK_EX);
            $next = $apply(inboxDecodeIndex((string)stream_get_contents($h)));
            if ($next !== null) {
                ftruncate($h, 0); rewind($h);
                fwrite($h, $next === [] ? '' : inboxSeal((string)json_encode(['v' => 2, 'items' => $next], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)));
                fflush($h);
                @chmod($f, 0600);
            }
        } finally { flock($h, LOCK_UN); fclose($h); }
    }
    foreach ($removed as $it) inboxDeleteContent($uid, $it);
    if ($hadLegacy) inboxDropLegacy($uid);
    return $result;
}

// ── subida en tres pasos: comenzar (el panel ya comprobó la cuenta) → trozos en orden → terminar ──
function inboxUpLoad(string $up): ?array {
    if (!preg_match('/^up_[0-9a-f]{32}$/D', $up)) return null;
    $raw = sharedKvEnabled() ? sharedKvGet(INBOX_UP_NS, $up) : (is_file(inboxDir('_up') . "/$up.json") && filemtime(inboxDir('_up') . "/$up.json") > time() - INBOX_PENDING_TTL ? (string)file_get_contents(inboxDir('_up') . "/$up.json") : null);
    $d = json_decode((string)inboxOpen($raw), true);
    return is_array($d) && inboxValidUid($d['uid'] ?? null) && is_array($d['item'] ?? null) ? $d : null;
}

function inboxUpSave(string $up, array $state): void {
    $sealed = inboxSeal((string)json_encode($state, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    if (sharedKvEnabled()) { sharedKvPut(INBOX_UP_NS, $up, $sealed, INBOX_PENDING_TTL); return; }
    if (@file_put_contents(inboxDir('_up') . "/$up.json", $sealed, LOCK_EX) === false) throw new RuntimeException('inbox_unavailable');
}

function inboxUpDrop(string $up): void {
    if (sharedKvEnabled()) { sharedKvDelete(INBOX_UP_NS, $up); return; }
    @unlink(inboxDir('_up') . "/$up.json");
}

/**
 * Comienza un envío a $uid: {kind, tool, title, note, ref, name, size}. Devuelve [id de subida, ítem, error].
 * No hay tamaño máximo; el tamaño declarado sirve para comprobar que llega todo.
 */
function inboxUploadBegin(string $uid, array $in): array {
    if (!inboxValidUid($uid)) return ['', null, 'Cuenta no válida.'];
    $size = (int)($in['size'] ?? 0);
    if ($size < 1) return ['', null, 'El envío no trae ningún archivo.'];
    [$name, $mime, $preview] = inboxFileType((string)($in['name'] ?? ''));
    $title = inboxClean((string)($in['title'] ?? ''), 120);
    $item = [
        'id' => 'ibx_' . bin2hex(random_bytes(10)),
        'kind' => ($in['kind'] ?? '') === 'label' ? 'label' : 'file',
        'tool' => inboxClean((string)($in['tool'] ?? ''), 60) ?: 'OpencriptG',
        'title' => $title !== '' ? $title : $name,
        'note' => inboxClean((string)($in['note'] ?? ''), 300),
        'ref' => inboxClean((string)($in['ref'] ?? ''), 64),
        'name' => $name, 'mime' => $mime, 'preview' => $preview, 'size' => $size, 'chunks' => 0,
        'store' => inboxSb() !== null ? 'supabase' : 'kv',
        'sentAt' => 0, 'readAt' => 0,
    ];
    if ($item['store'] === 'supabase') {
        try {
            inboxSbEnsureBucket();
            if (random_int(1, 10) === 1) inboxSweepPending();
            inboxPendSet($item['id'], ['uid' => $uid, 'at' => time()]);
        } catch (Throwable $e) {
            // Supabase Storage no responde: el envío no falla, su archivo va a la base de datos (cada envío recuerda dónde está)
            error_log('[inbox] Supabase Storage no disponible, se usa la base de datos: ' . $e->getMessage());
            $item['store'] = 'kv';
        }
    }
    $up = 'up_' . bin2hex(random_bytes(16));
    inboxUpSave($up, ['uid' => $uid, 'item' => $item, 'next' => 0, 'got' => 0]);
    return [$up, $item, ''];
}

/** Un trozo, en orden (0, 1, 2…), de 4 MB como mucho. Devuelve error ('' si bien). */
function inboxUploadChunk(string $up, int $n, string $bytes): string {
    $st = inboxUpLoad($up);
    if ($st === null) return 'Ese envío ya no existe: vuelve a enviarlo.';
    if ($n !== (int)$st['next']) return 'Trozo fuera de orden.';
    if ($bytes === '' || strlen($bytes) > INBOX_CHUNK) return 'Trozo no válido.';
    if ((int)$st['got'] + strlen($bytes) > (int)$st['item']['size']) return 'El archivo es más grande de lo anunciado.';
    if ($n === 0 && $st['item']['mime'] === 'image/svg+xml' && !preg_match('/^\s*(<\?xml[^>]*>\s*)?(<!--.*?-->\s*)*<svg[\s>]/is', substr($bytes, 0, 4096))) return 'El archivo .svg no es un SVG.';
    inboxPutChunk($st['uid'], $st['item']['id'], $n, $bytes, true, (string)($st['item']['store'] ?? 'kv'));
    $st['next'] = $n + 1;
    $st['got'] = (int)$st['got'] + strlen($bytes);
    inboxUpSave($up, $st);
    return '';
}

/** Termina el envío: comprueba que llegó todo y lo pone en el buzón (el más nuevo primero). Devuelve [uid, ítem, error]. */
function inboxUploadFinish(string $up): array {
    $st = inboxUpLoad($up);
    if ($st === null) return ['', null, 'Ese envío ya no existe: vuelve a enviarlo.'];
    $item = $st['item'];
    if ((int)$st['got'] !== (int)$item['size']) return ['', null, 'Faltan partes del archivo: vuelve a enviarlo.'];
    $item['chunks'] = (int)$st['next'];
    $item['sentAt'] = time();
    inboxCommitChunks($st['uid'], $item['id'], (string)($item['store'] ?? 'kv'));
    inboxMutate($st['uid'], function (array $items) use ($item) { array_unshift($items, $item); return $items; });
    inboxUpDrop($up);
    return [$st['uid'], $item, ''];
}

/** Lo que ve la cuenta en la lista. */
function inboxView(array $it): array {
    return ['id' => (string)($it['id'] ?? ''), 'kind' => (string)($it['kind'] ?? 'file'), 'tool' => (string)($it['tool'] ?? ''), 'title' => (string)($it['title'] ?? ''),
        'note' => (string)($it['note'] ?? ''), 'ref' => (string)($it['ref'] ?? ''), 'name' => (string)($it['name'] ?? ''), 'mime' => (string)($it['mime'] ?? ''),
        'preview' => (string)($it['preview'] ?? 'none'), 'size' => (int)($it['size'] ?? 0), 'sentAt' => (int)($it['sentAt'] ?? 0), 'read' => (int)($it['readAt'] ?? 0) > 0];
}

function inboxFind(array $items, string $id): ?array {
    foreach ($items as $it) if (($it['id'] ?? '') === $id) return $it;
    return null;
}
