<?php
declare(strict_types=1);
/**
 * API keys for integrators of the batch verification API. The administrator creates a key (name + requests per
 * minute); it is shown once ("hck_" + 48 hex) and only its SHA-256 is stored. Requests with
 * "Authorization: Bearer hck_…" get the key's own quota instead of the anonymous per-IP one, and each key counts its
 * daily requests and verified items (never which constancias or hashes were asked). Keys can be revoked.
 */
require_once __DIR__ . '/constancia-lib.php';

const CONSTANCIA_APIKEY_MAX = 50;
const CONSTANCIA_APIKEY_MIN_RATE = 10;
const CONSTANCIA_APIKEY_MAX_RATE = 600;

function constanciaApiKeySchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, name TEXT NOT NULL, prefix TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE,
        per_minute INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at BIGINT NOT NULL, revoked_at BIGINT, last_used_at BIGINT)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS api_key_usage (key_id TEXT NOT NULL, day TEXT NOT NULL, requests BIGINT NOT NULL DEFAULT 0, items BIGINT NOT NULL DEFAULT 0,
        PRIMARY KEY (key_id, day))');
    $done[spl_object_id($pdo)] = true;
}

/** Creates a key. Returns [record, plaintext key] — the key is never stored or shown again. */
function constanciaApiKeyCreate(PDO $pdo, string $name, int $perMinute): array {
    constanciaApiKeySchema($pdo);
    $name = trim(preg_replace('/[\x00-\x1f\x7f]/u', ' ', $name) ?? '');
    if (mb_strlen($name) < 2 || mb_strlen($name) > 80) throw new InvalidArgumentException('Pon un nombre de 2 a 80 caracteres (p. ej. el del integrador).');
    if ($perMinute < CONSTANCIA_APIKEY_MIN_RATE || $perMinute > CONSTANCIA_APIKEY_MAX_RATE) throw new InvalidArgumentException('La cuota debe estar entre ' . CONSTANCIA_APIKEY_MIN_RATE . ' y ' . CONSTANCIA_APIKEY_MAX_RATE . ' consultas por minuto.');
    if ((int)$pdo->query('SELECT COUNT(*) FROM api_keys WHERE active = 1')->fetchColumn() >= CONSTANCIA_APIKEY_MAX) throw new InvalidArgumentException('Máximo ' . CONSTANCIA_APIKEY_MAX . ' claves activas.');
    $key = 'hck_' . bin2hex(random_bytes(24));
    $id = constanciaUuid4();
    $pdo->prepare('INSERT INTO api_keys (id, name, prefix, key_hash, per_minute, active, created_at) VALUES (?,?,?,?,?,1,?)')
        ->execute([$id, $name, substr($key, 0, 12), hash('sha256', $key), $perMinute, time()]);
    return [['id' => $id, 'name' => $name, 'prefix' => substr($key, 0, 12), 'perMinute' => $perMinute], $key];
}

function constanciaApiKeyRevoke(PDO $pdo, string $id): bool {
    constanciaApiKeySchema($pdo);
    $st = $pdo->prepare('UPDATE api_keys SET active = 0, revoked_at = ? WHERE id = ? AND active = 1');
    $st->execute([time(), $id]);
    return $st->rowCount() === 1;
}

function constanciaApiKeyList(PDO $pdo): array {
    constanciaApiKeySchema($pdo);
    $since = gmdate('Y-m-d', time() - 29 * 86400); $today = gmdate('Y-m-d');
    $usage = [];
    $st = $pdo->prepare('SELECT key_id, day, requests, items FROM api_key_usage WHERE day >= ?');
    $st->execute([$since]);
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $u) {
        $k = $u['key_id'];
        $usage[$k]['requests30'] = ($usage[$k]['requests30'] ?? 0) + (int)$u['requests'];
        $usage[$k]['items30'] = ($usage[$k]['items30'] ?? 0) + (int)$u['items'];
        if ($u['day'] === $today) $usage[$k]['requestsToday'] = (int)$u['requests'];
    }
    return array_map(fn($r) => ['id' => $r['id'], 'name' => $r['name'], 'prefix' => $r['prefix'], 'perMinute' => (int)$r['per_minute'], 'active' => (bool)$r['active'],
        'createdAt' => (int)$r['created_at'], 'revokedAt' => $r['revoked_at'] === null ? null : (int)$r['revoked_at'], 'lastUsedAt' => $r['last_used_at'] === null ? null : (int)$r['last_used_at'],
        'requestsToday' => $usage[$r['id']]['requestsToday'] ?? 0, 'requests30' => $usage[$r['id']]['requests30'] ?? 0, 'items30' => $usage[$r['id']]['items30'] ?? 0],
        $pdo->query('SELECT * FROM api_keys ORDER BY active DESC, created_at DESC')->fetchAll(PDO::FETCH_ASSOC));
}

/** The bearer key of this request: null when none is sent, false when one is sent but is not a valid active key. */
function constanciaApiKeyFromRequest(PDO $pdo): array|false|null {
    $header = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if ($header === '' && function_exists('getallheaders')) foreach (getallheaders() as $k => $v) if (strcasecmp($k, 'Authorization') === 0) $header = (string)$v;
    if ($header === '') return null;
    if (!preg_match('/^Bearer\s+(hck_[a-f0-9]{48})$/D', trim($header), $m)) return false;
    constanciaApiKeySchema($pdo);
    $st = $pdo->prepare('SELECT * FROM api_keys WHERE key_hash = ? AND active = 1');
    $st->execute([hash('sha256', $m[1])]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: false;
}

/** Counts one request and its items for the key (never fails the request; short lock wait like the public counter). */
function constanciaApiKeyRecord(PDO $pdo, string $keyId, int $items): void {
    try {
        if (!constanciaIsPg($pdo)) $pdo->exec('PRAGMA busy_timeout=250');
        $pdo->prepare('INSERT INTO api_key_usage (key_id, day, requests, items) VALUES (?, ?, 1, ?) ON CONFLICT (key_id, day) DO UPDATE SET requests = api_key_usage.requests + 1, items = api_key_usage.items + excluded.items')
            ->execute([$keyId, gmdate('Y-m-d'), $items]);
        $pdo->prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?')->execute([time(), $keyId]);
    } catch (Throwable $e) { error_log('api key usage: ' . $e->getMessage()); }
}
