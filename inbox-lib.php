<?php
declare(strict_types=1);
/**
 * Buzón de cuentas (docs/INBOX.md): el administrador envía desde OpencriptG (cualquier herramienta del laboratorio, en /admin/opencriptg/)
 * un resultado a UNA cuenta y solo esa cuenta lo ve en el buzón de la plataforma.
 *
 * Por cuenta (id de Supabase Auth: el de hashcodAuthSession() y el que lista /api/admin/accounts) hay un índice (la lista, sin contenido)
 * y un valor por envío con su archivo. Todo va cifrado (secretsEncrypt, AES-256-GCM con la clave de datos de la plataforma) en el almacén
 * PostgreSQL compartido si está activo (producción) o, si no, en data_storage/inbox/ (edición local). Cada lectura y escritura lleva el uid.
 */
require_once __DIR__ . '/shared-kv.php';
if (!function_exists('secretsEncrypt')) require_once __DIR__ . '/secrets.php';

const INBOX_NS = 'inbox';
const INBOX_LEGACY_NS = 'label_inbox';      // buzón de etiquetas anterior (solo SVG en el índice): se migra al leerlo
const INBOX_MAX_ITEMS = 100;
const INBOX_MAX_FILE = 6291456;             // 6 MB por archivo
const INBOX_MAX_TOTAL = 104857600;          // 100 MB por cuenta: al pasarse salen los envíos más antiguos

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

// ── contenido de cada envío (un valor aparte, para que la lista sea ligera) ──
function inboxPutContent(string $uid, string $id, string $bytes): void {
    $sealed = inboxSeal($bytes);
    if (sharedKvEnabled()) { sharedKvPut(INBOX_NS, $uid . '/' . $id, $sealed); return; }
    $f = inboxDir($uid) . '/' . $id . '.bin';
    if (@file_put_contents($f, $sealed, LOCK_EX) === false) throw new RuntimeException('inbox_unavailable');
    @chmod($f, 0600);
}

function inboxGetContent(string $uid, string $id): ?string {
    if (!inboxValidUid($uid) || !inboxValidId($id)) return null;
    if (sharedKvEnabled()) return inboxOpen(sharedKvGet(INBOX_NS, $uid . '/' . $id));
    $f = inboxDir($uid) . '/' . $id . '.bin';
    return is_file($f) ? inboxOpen((string)@file_get_contents($f)) : null;
}

function inboxDeleteContent(string $uid, string $id): void {
    if (sharedKvEnabled()) { sharedKvDelete(INBOX_NS, $uid . '/' . $id); return; }
    @unlink(inboxDir($uid) . '/' . $id . '.bin');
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
            'ref' => $ref, 'name' => $name, 'mime' => $mime, 'preview' => $preview, 'size' => strlen($svg), 'sentAt' => (int)($old['sentAt'] ?? 0), 'readAt' => (int)($old['readAt'] ?? 0)];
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
 * Los envíos que salen de la lista pierden también su contenido.
 */
function inboxMutate(string $uid, callable $fn): array {
    if (!inboxValidUid($uid)) throw new InvalidArgumentException('inbox_uid');
    $result = []; $removed = []; $hadLegacy = false;
    $apply = function (array $items) use ($fn, $uid, &$result, &$removed, &$hadLegacy): ?array {
        [$legacy, $contents] = inboxLegacyItems($uid);
        $migrated = false;
        if ($legacy !== []) {
            $known = array_column($items, 'id');
            foreach ($legacy as $it) if (!in_array($it['id'], $known, true)) { inboxPutContent($uid, $it['id'], $contents[$it['id']]); $items[] = $it; }
            usort($items, fn($a, $b) => ($b['sentAt'] ?? 0) <=> ($a['sentAt'] ?? 0));
            $migrated = $hadLegacy = true;
        }
        $next = $fn($items);
        if ($next === null && !$migrated) { $result = $items; return null; }
        $next = array_values($next ?? $items);
        // topes: número de envíos y tamaño total (salen los más antiguos)
        $total = 0; $keep = [];
        foreach ($next as $it) {
            $total += (int)($it['size'] ?? 0);
            if (count($keep) < INBOX_MAX_ITEMS && $total <= INBOX_MAX_TOTAL) $keep[] = $it;
        }
        $keepIds = array_column($keep, 'id');
        foreach ($items as $it) if (!in_array($it['id'] ?? '', $keepIds, true)) $removed[] = (string)$it['id'];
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
    foreach ($removed as $id) if (inboxValidId($id)) inboxDeleteContent($uid, $id);
    if ($hadLegacy) inboxDropLegacy($uid);
    return $result;
}

/**
 * Valida un envío de OpencriptG: {kind, tool, title, note, ref, file: {name, data (base64)}}. Devuelve [ítem, bytes, error].
 */
function inboxItemFromInput(array $in): array {
    $file = is_array($in['file'] ?? null) ? $in['file'] : [];
    $bytes = base64_decode((string)($file['data'] ?? ''), true);
    if ($bytes === false || $bytes === '') return [null, '', 'El envío no trae ningún archivo.'];
    if (strlen($bytes) > INBOX_MAX_FILE) return [null, '', 'El archivo pasa de 6 MB: no se puede enviar al buzón.'];
    [$name, $mime, $preview] = inboxFileType((string)($file['name'] ?? ''));
    if ($mime === 'image/svg+xml' && !preg_match('/^\s*(<\?xml[^>]*>\s*)?(<!--.*?-->\s*)*<svg[\s>]/is', $bytes)) return [null, '', 'El archivo .svg no es un SVG.'];
    $kind = ($in['kind'] ?? '') === 'label' ? 'label' : 'file';
    $title = inboxClean((string)($in['title'] ?? ''), 120);
    return [[
        'id' => 'ibx_' . bin2hex(random_bytes(10)),
        'kind' => $kind,
        'tool' => inboxClean((string)($in['tool'] ?? ''), 60) ?: 'OpencriptG',
        'title' => $title !== '' ? $title : $name,
        'note' => inboxClean((string)($in['note'] ?? ''), 300),
        'ref' => inboxClean((string)($in['ref'] ?? ''), 64),
        'name' => $name, 'mime' => $mime, 'preview' => $preview, 'size' => strlen($bytes),
        'sentAt' => time(), 'readAt' => 0,
    ], $bytes, ''];
}

/** Entrega un envío en el buzón de $uid (el más nuevo primero). El contenido se escribe antes que la lista. */
function inboxDeliver(string $uid, array $item, string $bytes): array {
    if (!inboxValidUid($uid)) throw new InvalidArgumentException('inbox_uid');
    inboxPutContent($uid, $item['id'], $bytes);
    return inboxMutate($uid, function (array $items) use ($item) { array_unshift($items, $item); return $items; });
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
