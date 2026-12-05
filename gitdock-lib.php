<?php
declare(strict_types=1);
/**
 * GitDock en Hashcod (docs/GITDOCK.md): la plataforma habla el mismo protocolo HTTPS + WSS que el servidor de referencia de gitdock
 * (platform_server.py del paquete «gitdock-https-platform»), así gitdock.exe / su ingestor se sincronizan con Hashcod sin montar
 * otro servidor. Dirección base para gitdock: https://<dominio>/gitdock  (sync-config --url https://<dominio>/gitdock).
 *
 * Diferencias con el servidor de referencia, a propósito:
 * - Multicuenta: cada cuenta de Hashcod tiene su propia bóveda; el token Bearer dice de quién es. Sin token no hay bóveda, así que
 *   todo (menos /api/health) pide token. Los tokens los crea la persona en el MCSI skill-creation (botón GitDock de la barra de
 *   Markdown), se muestran UNA vez y aquí solo se guarda su huella SHA-256.
 * - WSS (/gitdock/api/ws) lo atiende el relevo en Go (ai-relay/gitdock_ws.go): PHP no mantiene conexiones abiertas.
 * - Límites: 300 recursos, 256 KiB por recurso, 6 MiB por bóveda, 5 tokens por cuenta.
 * Almacén: PostgreSQL compartido (shared-kv.php) si está; si no, un archivo JSON por bóveda con bloqueo.
 */
require_once __DIR__ . '/shared-kv.php';

const GD_NS_VAULT = 'gitdock-vault';
const GD_NS_TOKEN = 'gitdock-token';
const GD_MAX_RESOURCES = 300;
const GD_MAX_BODY = 256 * 1024;
const GD_MAX_VAULT = 6 * 1024 * 1024;
const GD_MAX_TOKENS = 5;
const GD_MAX_EVENTS = 500;
const GD_MAX_AUDIT = 300;
const GD_CATEGORIES = ['build-your-own-x', 'agent-skill', 'long-memory', 'happier-ops', 'engineering'];
const GD_SLUG = '/^[a-z0-9][a-z0-9-]{1,79}$/D';

final class GdError extends RuntimeException {
    public function __construct(public string $codeName, string $message, public int $status = 400) { parent::__construct($message); }
}

function gdNow(): string { return gmdate('Y-m-d\TH:i:s\Z'); }

/** Lo mismo que compute_integrity() del servidor de referencia. */
function gdIntegrity(string $body): array {
    $lf = str_replace("\r\n", "\n", $body);
    $words = preg_split('/\s+/u', trim($lf), -1, PREG_SPLIT_NO_EMPTY);
    return ['sha256' => hash('sha256', $lf), 'crc32' => sprintf('%08x', crc32($lf)),
        'lines' => substr_count($lf, "\n") + ($lf !== '' ? 1 : 0), 'words' => is_array($words) ? count($words) : 0];
}

// ---- almacén (PostgreSQL compartido o archivos con bloqueo)
function gdFile(string $ns, string $key): string {
    $dir = __DIR__ . '/data_storage/gitdock/' . $ns;
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir . '/' . hash('sha256', $key) . '.json';
}
function gdGet(string $ns, string $key): ?string {
    if (sharedKvEnabled()) return sharedKvGet($ns, $key);
    $f = gdFile($ns, $key);
    return is_file($f) ? (string)file_get_contents($f) : null;
}
/** $fn(?string actual) devuelve string (escribir), null (borrar) o false (dejar). Atómico. */
function gdMutate(string $ns, string $key, callable $fn): void {
    if (sharedKvEnabled()) {
        sharedKvUpdate($ns, $key, function (?string $cur) use ($fn) {
            $next = $fn($cur === '' ? null : $cur);
            return $next === false ? ['keep'] : ($next === null ? ['delete'] : ['write', $next]);
        }, true);
        return;
    }
    $file = gdFile($ns, $key);
    $h = fopen($file, 'c+');
    if ($h === false) throw new RuntimeException('gitdock_storage');
    try {
        flock($h, LOCK_EX);
        $cur = (string)stream_get_contents($h);
        $next = $fn($cur === '' ? null : $cur);
        if ($next === false) return;
        ftruncate($h, 0); rewind($h);
        if ($next !== null) { fwrite($h, $next); fflush($h); }
    } finally {
        flock($h, LOCK_UN); fclose($h);
        clearstatcache(true, $file);
        if (is_file($file) && filesize($file) === 0) @unlink($file);
    }
}

function gdVaultDecode(?string $raw): array {
    $d = $raw !== null ? json_decode($raw, true) : null;
    if (!is_array($d)) $d = [];
    $res = [];
    foreach (is_array($d['resources'] ?? null) ? $d['resources'] : [] as $id => $r) if (is_array($r)) $res[$id] = $r + gdExtDefaults();
    return ['resources' => $res, 'events' => is_array($d['events'] ?? null) ? $d['events'] : [],
        'seq' => (int)($d['seq'] ?? 0), 'tokens' => is_array($d['tokens'] ?? null) ? $d['tokens'] : [],
        'audit' => is_array($d['audit'] ?? null) ? $d['audit'] : []];
}
function gdVault(string $owner): array { return gdVaultDecode(gdGet(GD_NS_VAULT, $owner)); }

/** Cambia la bóveda: $fn(vault) devuelve [vault nueva, resultado] o lanza GdError. */
function gdVaultUpdate(string $owner, callable $fn) {
    $result = null;
    gdMutate(GD_NS_VAULT, $owner, function (?string $raw) use ($fn, &$result) {
        [$next, $result] = $fn(gdVaultDecode($raw));
        $json = (string)json_encode($next, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (strlen($json) > GD_MAX_VAULT) throw new GdError('vault_full', 'Tu bóveda de GitDock llegó a su tamaño máximo (6 MiB): borra algún recurso.', 413);
        return $json;
    });
    return $result;
}

function gdEvent(array &$vault, string $type, string $id): array {
    $vault['seq']++;
    $e = ['type' => $type, 'event_id' => 'evt-' . $vault['seq'], 'seq' => $vault['seq'], 'resource_id' => $id, 'server_time' => gdNow()];
    $vault['events'][] = $e;
    if (count($vault['events']) > GD_MAX_EVENTS) $vault['events'] = array_slice($vault['events'], -GD_MAX_EVENTS);
    return $e;
}
/** Registro de actividad de la bóveda (como data/audit.jsonl de gitdock): quién cambió qué y con qué huella. */
function gdAudit(array &$vault, string $action, string $id, string $via, string $sha = ''): void {
    $vault['audit'][] = ['at' => gdNow(), 'action' => $action, 'id' => $id, 'via' => $via, 'sha256' => $sha];
    if (count($vault['audit']) > GD_MAX_AUDIT) $vault['audit'] = array_slice($vault['audit'], -GD_MAX_AUDIT);
}
function gdLastEventId(array $vault): string { return $vault['seq'] > 0 ? 'evt-' . $vault['seq'] : 'boot-0'; }

// ---- tokens
function gdTokenHash(string $token): string { return hash('sha256', 'gitdock-token-v1|' . $token); }
function gdOwnerForToken(string $token): ?array {
    if (preg_match('/^gdk_[A-Za-z0-9_-]{43}$/D', $token) !== 1) return null;
    $raw = gdGet(GD_NS_TOKEN, gdTokenHash($token));
    $d = $raw !== null ? json_decode($raw, true) : null;
    if (!is_array($d) || !is_string($d['owner'] ?? null) || !is_string($d['id'] ?? null)) return null;
    // el token tiene que seguir en la bóveda (revocar lo quita de los dos sitios; esto cubre una revocación a medias)
    foreach (gdVault($d['owner'])['tokens'] as $t) if (($t['id'] ?? '') === $d['id'] && hash_equals((string)($t['hash'] ?? ''), gdTokenHash($token))) return $d;
    return null;
}
function gdCreateToken(string $owner, string $label, string $via = 'web'): array {
    $label = trim(preg_replace('/[\x00-\x1f\x7f]+/u', ' ', $label) ?? '');
    if ($label === '') $label = 'gitdock';
    $label = mb_substr($label, 0, 60);
    $token = 'gdk_' . rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    $id = bin2hex(random_bytes(6));
    $hash = gdTokenHash($token);
    gdVaultUpdate($owner, function (array $v) use ($id, $hash, $label, $token, $via) {
        if (count($v['tokens']) >= GD_MAX_TOKENS) throw new GdError('too_many_tokens', 'Ya tienes 5 tokens de GitDock: revoca uno que no uses.', 409);
        $v['tokens'][] = ['id' => $id, 'hash' => $hash, 'label' => $label, 'prefix' => substr($token, 0, 9), 'created' => time(), 'lastUsed' => 0];
        gdAudit($v, 'token.create', $label, $via);
        return [$v, null];
    });
    gdMutate(GD_NS_TOKEN, $hash, fn() => (string)json_encode(['owner' => $owner, 'id' => $id]));
    return ['id' => $id, 'token' => $token, 'label' => $label];
}
function gdRevokeToken(string $owner, string $id): void {
    $hash = gdVaultUpdate($owner, function (array $v) use ($id) {
        $hash = null;
        $v['tokens'] = array_values(array_filter($v['tokens'], function ($t) use ($id, &$hash) {
            if (($t['id'] ?? '') !== $id) return true;
            $hash = (string)($t['hash'] ?? ''); return false;
        }));
        if ($hash === null) throw new GdError('not_found', 'Ese token ya no existe.', 404);
        gdAudit($v, 'token.revoke', $id, 'web');
        return [$v, $hash];
    });
    if ($hash !== '') gdMutate(GD_NS_TOKEN, $hash, fn() => null);
}
function gdTouchToken(string $owner, string $id): void {
    gdMutate(GD_NS_VAULT, $owner, function (?string $raw) use ($id) {
        if ($raw === null) return false;
        $v = gdVaultDecode($raw); $changed = false;
        foreach ($v['tokens'] as &$t) if (($t['id'] ?? '') === $id && time() - (int)($t['lastUsed'] ?? 0) > 600) { $t['lastUsed'] = time(); $changed = true; }
        unset($t);
        return $changed ? (string)json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : false;
    });
}

// ---- recursos (el mismo contrato que platform_server.py)
function gdStr($v, int $max, string $default = ''): string {
    if (!is_string($v)) return $default;
    $v = trim(preg_replace('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+/u', '', $v) ?? '');
    return $v === '' ? $default : mb_substr($v, 0, $max);
}
/** Valida el cuerpo de POST/PUT (ResourceUpsertPayload). */
function gdPayload(array $in, ?string $pathId = null): array {
    $id = $pathId ?? (is_string($in['id'] ?? null) ? trim($in['id']) : '');
    if ($pathId === null && (strlen($id) < 2 || strlen($id) > 80)) throw new GdError('validation_error', 'id: entre 2 y 80 caracteres.', 422);
    if (preg_match(GD_SLUG, $id) !== 1) throw new GdError('invalid_id', 'Resource id must match ^[a-z0-9][a-z0-9-]{1,79}$', 400);
    $title = is_string($in['title'] ?? null) ? trim($in['title']) : '';
    if ($title === '' || mb_strlen($title) > 200) throw new GdError('validation_error', 'title: entre 1 y 200 caracteres.', 422);
    $body = $in['body'] ?? '';
    if (!is_string($body)) throw new GdError('validation_error', 'body: tiene que ser texto.', 422);
    $body = str_replace("\r\n", "\n", $body);
    if (strlen($body) > GD_MAX_BODY) throw new GdError('too_large', 'body: máximo 256 KiB por recurso.', 413);
    if (!mb_check_encoding($body, 'UTF-8')) throw new GdError('validation_error', 'body: UTF-8 no válido.', 422);
    $tags = [];
    foreach (is_array($in['tags'] ?? null) ? $in['tags'] : [] as $t) if (is_string($t) && ($t = gdStr($t, 40)) !== '' && count($tags) < 20) $tags[] = $t;
    $url = gdStr($in['source_url'] ?? '', 500);
    if ($url !== '' && preg_match('~^https://~i', $url) !== 1) $url = '';   // solo enlaces HTTPS
    $mode = gdStr($in['recall_mode'] ?? '', 20, 'strict');
    $privacy = gdStr($in['privacy_level'] ?? '', 20, 'public');
    return ['id' => $id, 'title' => gdStr($title, 200), 'category' => gdStr($in['category'] ?? '', 40, 'engineering'),
        'language' => gdStr($in['language'] ?? '', 40, 'markdown'), 'source_repo' => gdStr($in['source_repo'] ?? '', 120, 'user'),
        'source_url' => $url, 'tags' => array_values(array_unique($tags)),
        // gitdock solo conoce estos valores; uno desconocido no puede volver público algo que se quiso privado
        'recall_mode' => in_array($mode, ['strict', 'historical', 'associative', 'world_grounded'], true) ? $mode : 'strict',
        'privacy_level' => in_array($privacy, ['public', 'private', 'sensitive'], true) ? $privacy : 'private', 'body' => $body] + gdExtPayload($in, $id);
}

/** Campos de LongMemory y de skills (resource.schema.json de gitdock). Valores por omisión de un recurso que no los trae. */
function gdExtDefaults(): array {
    return ['grounded' => false, 'requires_grounding' => false, 'valid_from' => null, 'valid_to' => null, 'superseded_by' => null,
        'confidence' => 1.0, 'name' => '', 'description' => '', 'metadata' => []];
}
/** Solo los campos que vienen en la petición: los que faltan se conservan del recurso anterior (un cliente viejo no los borra). */
function gdExtPayload(array $in, string $id): array {
    $out = [];
    foreach (['grounded', 'requires_grounding'] as $k) if (array_key_exists($k, $in)) $out[$k] = $in[$k] === true || $in[$k] === 'true' || $in[$k] === 1;
    foreach (['valid_from', 'valid_to'] as $k) {
        if (!array_key_exists($k, $in)) continue;
        $v = is_string($in[$k]) ? trim($in[$k]) : '';
        if ($v === '') { $out[$k] = null; continue; }
        $n = gdSince($v);
        if ($n === null) throw new GdError('validation_error', "$k: fecha RFC 3339 no válida (ej. 2026-12-04T00:00:00Z).", 422);
        $out[$k] = $n;
    }
    if (isset($out['valid_from'], $out['valid_to']) && strcmp($out['valid_from'], $out['valid_to']) > 0) throw new GdError('validation_error', 'valid_to: tiene que ser después de valid_from.', 422);
    if (array_key_exists('superseded_by', $in)) {
        $v = is_string($in['superseded_by']) ? trim($in['superseded_by']) : '';
        if ($v !== '' && preg_match(GD_SLUG, $v) !== 1) throw new GdError('validation_error', 'superseded_by: id no válido.', 422);
        if ($v === $id) throw new GdError('validation_error', 'superseded_by: un recurso no se reemplaza a sí mismo.', 422);
        $out['superseded_by'] = $v === '' ? null : $v;
    }
    if (array_key_exists('confidence', $in)) {
        $c = $in['confidence'];
        if (!is_int($c) && !is_float($c) && !(is_string($c) && is_numeric($c))) throw new GdError('validation_error', 'confidence: un número entre 0 y 1.', 422);
        $c = (float)$c;
        if ($c < 0 || $c > 1) throw new GdError('validation_error', 'confidence: un número entre 0 y 1.', 422);
        $out['confidence'] = round($c, 3);
    }
    if (array_key_exists('name', $in)) $out['name'] = gdStr($in['name'], 120);
    if (array_key_exists('description', $in)) $out['description'] = gdStr($in['description'], 500);
    if (array_key_exists('metadata', $in)) {
        $m = is_array($in['metadata']) ? $in['metadata'] : [];
        $meta = [];
        foreach (['author' => 80, 'version' => 40, 'category' => 40] as $k => $max) if (($v = gdStr($m[$k] ?? '', $max)) !== '') $meta[$k] = $v;
        if (is_array($m['tags'] ?? null)) { $t = []; foreach ($m['tags'] as $x) if (is_string($x) && ($x = gdStr($x, 40)) !== '' && count($t) < 20) $t[] = $x; if ($t) $meta['tags'] = array_values(array_unique($t)); }
        $out['metadata'] = $meta;
    }
    return $out;
}
/** El frontmatter canónico de gitdock (sin el cuerpo). */
function gdFront(array $r): array {
    $fm = ['id' => $r['id'], 'title' => $r['title'], 'category' => $r['category'], 'language' => $r['language'], 'source_repo' => $r['source_repo'],
        'source_url' => $r['source_url'] !== '' ? $r['source_url'] : null, 'tags' => $r['tags'], 'recall_mode' => $r['recall_mode'], 'privacy_level' => $r['privacy_level'],
        'grounded' => (bool)$r['grounded'], 'sealed' => gdIsSealed((string)$r['body']), 'valid_from' => $r['valid_from'], 'valid_to' => $r['valid_to'],
        'requires_grounding' => (bool)$r['requires_grounding'], 'superseded_by' => $r['superseded_by'], 'confidence' => (float)$r['confidence']];
    if ($r['category'] === 'agent-skill' || $r['name'] !== '') { $fm['name'] = $r['name'] !== '' ? $r['name'] : $r['id']; $fm['description'] = $r['description'] !== '' ? $r['description'] : $r['title']; }
    if ($r['metadata']) $fm['metadata'] = $r['metadata'];
    return $fm + ['sha256' => $r['sha256'], 'created_at' => $r['created_at'] ?? $r['updated_at'], 'updated_at' => $r['updated_at']];
}
function gdSummary(array $r, string $mode = 'strict', ?int $asOf = null): array {
    $excerpt = mb_substr(trim(preg_replace('/[#*`>\-\n]+/u', ' ', gdSafeBody((string)$r['body'])) ?? ''), 0, 180);
    return gdFront($r) + ['excerpt' => $excerpt, 'bytes' => strlen((string)$r['body']), 'gate_decision' => gdGate($r, $mode, $asOf ?? time())];
}
/** Ordena como el servidor de referencia: por fecha y luego por id. */
function gdSorted(array $resources, bool $desc): array {
    $list = array_values($resources);
    usort($list, fn($a, $b) => $desc ? ([$b['updated_at'], $a['id']] <=> [$a['updated_at'], $b['id']]) : ([$a['updated_at'], $a['id']] <=> [$b['updated_at'], $b['id']]));
    return $list;
}

/** POST (crear: 409 si ya existe) o PUT (crear o reemplazar). Devuelve la respuesta del protocolo. */
function gdUpsert(string $owner, array $p, bool $create, string $via = 'gitdock', ?string $baseSha = null): array {
    return gdVaultUpdate($owner, function (array $v) use ($p, $create, $via, $baseSha) {
        $id = $p['id'];
        $old = $v['resources'][$id] ?? null;
        if ($create && $old !== null) throw new GdError('conflict', "Resource '$id' already exists", 409);
        // guardar «sobre» una versión concreta: si alguien la cambió mientras tanto, no se pisa (la bandeja sin conexión lo usa)
        if ($baseSha !== null && ($old['sha256'] ?? '') !== $baseSha) throw new GdError('stale', "«$id» cambió en la bóveda desde que lo abriste.", 409);
        $p += ($old !== null ? array_intersect_key($old, gdExtDefaults()) : []) + gdExtDefaults();
        if ($old === null && count($v['resources']) >= GD_MAX_RESOURCES) throw new GdError('vault_full', 'Tu bóveda de GitDock llegó a 300 recursos: borra alguno.', 413);
        $integ = gdIntegrity($p['body']);
        $now = gdNow();
        $v['resources'][$id] = $p + ['sha256' => $integ['sha256'], 'crc32' => $integ['crc32'], 'created_at' => $old['created_at'] ?? $now, 'updated_at' => $now];
        $e = gdEvent($v, 'resource.upserted', $id);
        gdAudit($v, $old === null ? 'create' : 'update', $id, $via, $integ['sha256']);
        $res = $create
            ? ['status' => 'created', 'id' => $id, 'path' => "resources/{$p['category']}/$id.md", 'sha256' => $integ['sha256'], 'updated_at' => $e['server_time'], 'event_id' => $e['event_id']]
            : ['status' => 'updated', 'id' => $id, 'sha256' => $integ['sha256'], 'updated_at' => $e['server_time'], 'event_id' => $e['event_id']];
        return [$v, $res];
    });
}
function gdDelete(string $owner, string $id, string $via = 'gitdock'): array {
    return gdVaultUpdate($owner, function (array $v) use ($id, $via) {
        if (!isset($v['resources'][$id])) throw new GdError('not_found', 'Resource not found', 404);
        $sha = (string)$v['resources'][$id]['sha256'];
        unset($v['resources'][$id]);
        $e = gdEvent($v, 'resource.deleted', $id);
        gdAudit($v, 'delete', $id, $via, $sha);
        return [$v, ['status' => 'deleted', 'id' => $id, 'event_id' => $e['event_id']]];
    });
}
function gdResource(array $vault, string $id, string $mode = 'strict', ?int $asOf = null): ?array {
    $r = $vault['resources'][$id] ?? null;
    if (!is_array($r)) return null;
    $fm = gdFront($r);
    // el .md tal como lo guarda gitdock: frontmatter YAML (valores en JSON, que también es YAML válido) y el cuerpo
    $yaml = '';
    foreach ($fm as $k => $val) $yaml .= "$k:" . (is_array($val) && !array_is_list($val) ? gdYaml($val, 2) : ' ' . gdYaml($val, 2)) . "\n";
    $raw = "---\n" . $yaml . "---\n" . $r['body'];
    return ['frontmatter' => $fm, 'body' => $r['body'], 'raw_markdown' => $raw, 'integrity' => gdIntegrity($r['body']),
        'gate_decision' => gdGate($r, $mode, $asOf ?? time()), 'unsealed' => false];
}
/** «since» RFC 3339 en UTC → instante normalizado para comparar, o null si no es válido. */
function gdSince(string $since): ?string {
    try { $d = new DateTimeImmutable(str_replace('Z', '+00:00', $since)); } catch (Exception) { return null; }
    if (preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/D', $since) !== 1) return null;
    return $d->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z');
}
function gdChanges(array $vault, string $since): array {
    $from = $since !== '' ? gdSince($since) : '';
    if ($from === null) throw new GdError('invalid_since', "Query parameter 'since' must be RFC3339 UTC", 400);
    $items = [];
    foreach (gdSorted($vault['resources'], false) as $r) if ($from === '' || strcmp($r['updated_at'], $from) >= 0) $items[] = gdSummary($r);
    return ['items' => $items, 'total' => count($items), 'since' => $since, 'server_time' => gdNow(),
        'last_event_id' => $items ? $items[count($items) - 1]['id'] : gdLastEventId($vault), 'ws_clients' => 0];
}
/** Eventos después de «after» (para el relevo WSS y para quien quiera sondear). */
function gdEventsAfter(array $vault, int $after): array {
    $events = array_values(array_filter($vault['events'], fn($e) => (int)($e['seq'] ?? 0) > $after));
    return ['last_event_id' => gdLastEventId($vault), 'seq' => $vault['seq'], 'events' => $events];
}

/** Un nombre de archivo o un título → id válido del protocolo (minúsculas, números y guiones). */
function gdSlug(string $name): string {
    $s = preg_replace('/\.(md|markdown)$/i', '', basename($name)) ?? '';
    $t = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $s);
    $s = strtolower(is_string($t) && $t !== '' ? $t : $s);
    $s = trim(preg_replace('/[^a-z0-9]+/', '-', $s) ?? '', '-');
    if (strlen($s) < 2) $s = 'recurso-' . ($s !== '' ? $s : substr(hash('sha256', $name), 0, 6));
    if (!preg_match('/^[a-z0-9]/', $s)) $s = 'r' . $s;
    return substr(rtrim(substr($s, 0, 80), '-'), 0, 80);
}

require_once __DIR__ . '/gitdock-engine.php';
