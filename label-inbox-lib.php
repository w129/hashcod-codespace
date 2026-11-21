<?php
declare(strict_types=1);
/**
 * Buzón de etiquetas: el administrador asigna desde OpencriptG (Etiquetas, en /admin/opencriptg/) una etiqueta generada a UNA cuenta
 * y solo esa cuenta la ve en el buzón de la barra superior de la plataforma (docs/LABEL_INBOX.md).
 *
 * Un buzón por cuenta (id de Supabase Auth, el mismo que da hashcodAuthSession() y que lista /api/admin/accounts), guardado cifrado
 * (secretsEncrypt, AES-256-GCM con la clave de datos de la plataforma) en el almacén PostgreSQL compartido si está activo (lo que
 * usa producción) o, si no, en data_storage/label_inbox/ (edición local). Nunca se mezcla: cada lectura y escritura lleva el uid.
 */
require_once __DIR__ . '/shared-kv.php';
if (!function_exists('secretsEncrypt')) require_once __DIR__ . '/secrets.php';

const LABEL_INBOX_NS = 'label_inbox';
const LABEL_INBOX_MAX_ITEMS = 100;
const LABEL_INBOX_MAX_SVG = 1572864;   // 1,5 MB por etiqueta

function labelInboxValidUid($uid): bool {
    return is_string($uid) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $uid) === 1;
}

function labelInboxValidId($id): bool {
    return is_string($id) && preg_match('/^lbx_[0-9a-f]{20}$/D', $id) === 1;
}

function labelInboxDecode(?string $raw): array {
    if ($raw === null || $raw === '') return [];
    $plain = strpos($raw, 'l8e') === 0 ? secretsDecrypt($raw) : '';
    $data = json_decode((string)$plain, true);
    return is_array($data) && is_array($data['items'] ?? null) ? array_values(array_filter($data['items'], 'is_array')) : [];
}

function labelInboxEncode(array $items): string {
    $sealed = secretsEncrypt((string)json_encode(['v' => 1, 'items' => array_values($items)], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    if (!is_string($sealed) || strpos($sealed, 'l8e1:') !== 0) throw new RuntimeException('label_inbox_seal_failed');
    return $sealed;
}

function labelInboxFile(string $uid): string {
    $dir = __DIR__ . '/data_storage/label_inbox';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir . '/' . $uid . '.json';
}

/** Lee el buzón de $uid. */
function labelInboxLoad(string $uid): array {
    if (!labelInboxValidUid($uid)) return [];
    if (sharedKvEnabled()) return labelInboxDecode(sharedKvGet(LABEL_INBOX_NS, $uid));
    $f = labelInboxFile($uid);
    return is_file($f) ? labelInboxDecode((string)@file_get_contents($f)) : [];
}

/** Cambia el buzón de $uid de forma atómica: $fn(array $items): ?array (null = no escribir). Devuelve los ítems finales. */
function labelInboxMutate(string $uid, callable $fn): array {
    if (!labelInboxValidUid($uid)) throw new InvalidArgumentException('label_inbox_uid');
    $result = [];
    if (sharedKvEnabled()) {
        sharedKvUpdate(LABEL_INBOX_NS, $uid, function (?string $cur) use ($fn, &$result) {
            $items = labelInboxDecode($cur);
            $next = $fn($items);
            if ($next === null) { $result = $items; return ['keep']; }
            $result = array_values($next);
            return $result === [] ? ['delete'] : ['write', labelInboxEncode($result)];
        }, true);
        return $result;
    }
    $f = labelInboxFile($uid);
    $h = @fopen($f, 'c+');
    if ($h === false) throw new RuntimeException('label_inbox_unavailable');
    try {
        flock($h, LOCK_EX);
        $items = labelInboxDecode((string)stream_get_contents($h));
        $next = $fn($items);
        if ($next === null) return $items;
        $result = array_values($next);
        ftruncate($h, 0); rewind($h);
        fwrite($h, $result === [] ? '' : labelInboxEncode($result));
        fflush($h);
        @chmod($f, 0600);
        return $result;
    } finally { flock($h, LOCK_UN); fclose($h); }
}

function labelInboxClean(string $s, int $max): string {
    $s = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $s) ?? '';
    return trim(mb_substr($s, 0, $max));
}

/** Valida lo que manda OpencriptG. Devuelve [item, error]. */
function labelInboxItemFromInput(array $label): array {
    $svg = (string)($label['svg'] ?? '');
    if ($svg === '' || strlen($svg) > LABEL_INBOX_MAX_SVG) return [null, 'La etiqueta no tiene imagen o es demasiado grande.'];
    if (!preg_match('/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i', $svg)) return [null, 'La imagen de la etiqueta no es un SVG.'];
    $ref = labelInboxClean((string)($label['ref'] ?? ''), 64);
    if ($ref === '') return [null, 'Falta la referencia de la etiqueta.'];
    return [[
        'id' => 'lbx_' . bin2hex(random_bytes(10)),
        'ref' => $ref,
        'title' => labelInboxClean((string)($label['title'] ?? ''), 120),
        'note' => labelInboxClean((string)($label['note'] ?? ''), 200),
        'big4' => labelInboxClean((string)($label['big4'] ?? ''), 8),
        'svg' => $svg,
        'sentAt' => time(),
        'readAt' => 0,
    ], ''];
}

/** Entrega una etiqueta en el buzón de $uid (la más nueva primero; se guardan las últimas LABEL_INBOX_MAX_ITEMS). */
function labelInboxDeliver(string $uid, array $item): array {
    return labelInboxMutate($uid, function (array $items) use ($item) {
        array_unshift($items, $item);
        return array_slice($items, 0, LABEL_INBOX_MAX_ITEMS);
    });
}

/** Lo que ve la cuenta en la lista (sin el SVG, que se pide aparte). */
function labelInboxView(array $item): array {
    return ['id' => (string)($item['id'] ?? ''), 'ref' => (string)($item['ref'] ?? ''), 'title' => (string)($item['title'] ?? ''), 'note' => (string)($item['note'] ?? ''),
        'big4' => (string)($item['big4'] ?? ''), 'sentAt' => (int)($item['sentAt'] ?? 0), 'read' => (int)($item['readAt'] ?? 0) > 0];
}

function labelInboxFind(array $items, string $id): ?array {
    foreach ($items as $it) if (($it['id'] ?? '') === $id) return $it;
    return null;
}
