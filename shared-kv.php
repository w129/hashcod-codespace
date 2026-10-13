<?php
/**
 * Durable shared key-value storage for state that must be the same on every instance (PostgreSQL).
 *
 * Enabled when HASHCOD_STATE_DATABASE_URL (or, if absent, HASHCOD_SEAL_DATABASE_URL) is a postgres:// URL; HASHCOD_STATE_DATABASE_URL=off disables it. Tables live next to
 * the ones of that database (hc_kv, schema_meta); use a database of your own, not one that other services share (their table names
 * could collide). Without a URL, sharedKvEnabled() is false and every caller keeps its previous instance-local files, unchanged.
 *
 * With the store enabled but PostgreSQL unreachable, functions throw RuntimeException('shared_kv_unavailable'): callers answer 503
 * rather than silently using local state that other instances cannot see.
 */
require_once __DIR__ . '/constancia-db.php';

const SHARED_KV_SCHEMA = '1';
const SHARED_KV_DDL_LOCK = 727003;

function sharedKvUrl(): string {
    foreach (['HASHCOD_STATE_DATABASE_URL', 'HASHCOD_SEAL_DATABASE_URL'] as $name) {
        $v = getenv($name);
        if (is_string($v) && trim($v) !== '') return strtolower(trim($v)) === 'off' ? '' : trim($v);   // "off" = keep instance-local files even if the seal database is set
    }
    return '';
}

function sharedKvEnabled(): bool { return sharedKvUrl() !== ''; }

function sharedKvName(string $ns): string {
    if (!preg_match('/^[a-z0-9_-]{1,40}$/', $ns)) throw new InvalidArgumentException('shared_kv_namespace');
    return $ns;
}
function sharedKvKey(string $k): string {
    if ($k === '' || strlen($k) > 200) throw new InvalidArgumentException('shared_kv_key');
    return $k;
}

function sharedKvPdo(): PDO {
    static $pdo = null; static $url = '';
    $now = sharedKvUrl();
    if ($pdo !== null && $url === $now) return $pdo;
    if ($now === '') throw new RuntimeException('shared_kv_unavailable');
    try {
        $c = constanciaPgParse($now);
        if (!extension_loaded('pdo_pgsql')) throw new RuntimeException('seal_db_pdo_pgsql_missing');
        $pdo = new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false, PDO::ATTR_STRINGIFY_FETCHES => false]);
        $pdo->exec("SET lock_timeout = '10s'; SET statement_timeout = '30s'; SET TIME ZONE 'UTC'");
        sharedKvEnsureSchema($pdo);
        $url = $now;
        return $pdo;
    } catch (Throwable $e) {
        error_log('shared kv: ' . $e->getMessage());
        $pdo = null;
        throw new RuntimeException('shared_kv_unavailable');
    }
}

function sharedKvEnsureSchema(PDO $pdo): void {
    if ($pdo->query("SELECT to_regclass('schema_meta')")->fetchColumn() !== null
        && $pdo->query("SELECT v FROM schema_meta WHERE k='kv'")->fetchColumn() === SHARED_KV_SCHEMA) return;
    $pdo->exec('SELECT pg_advisory_lock(' . SHARED_KV_DDL_LOCK . ')');
    try {
        $pdo->exec('CREATE TABLE IF NOT EXISTS schema_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
        if ($pdo->query("SELECT v FROM schema_meta WHERE k='kv'")->fetchColumn() === SHARED_KV_SCHEMA) return;
        $pdo->exec('CREATE TABLE IF NOT EXISTS hc_kv (ns TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, expires_at BIGINT, updated_at BIGINT NOT NULL, PRIMARY KEY (ns, k));
            CREATE INDEX IF NOT EXISTS hc_kv_expiry ON hc_kv (expires_at) WHERE expires_at IS NOT NULL');
        $pdo->exec("INSERT INTO schema_meta (k, v) VALUES ('kv', '" . SHARED_KV_SCHEMA . "') ON CONFLICT (k) DO UPDATE SET v = excluded.v");
    } finally { $pdo->exec('SELECT pg_advisory_unlock(' . SHARED_KV_DDL_LOCK . ')'); }
}

/** Runs $fn(PDO); any database failure becomes 'shared_kv_unavailable' (details go to the log). */
function sharedKvRun(callable $fn) {
    $pdo = sharedKvPdo();
    try { return $fn($pdo); }
    catch (PDOException $e) { error_log('shared kv: ' . $e->getMessage()); throw new RuntimeException('shared_kv_unavailable'); }
}

function sharedKvExpiry(int $ttl): ?int { return $ttl > 0 ? time() + $ttl : null; }

function sharedKvPurge(PDO $pdo): void {
    if (random_int(1, 50) === 1) $pdo->prepare('DELETE FROM hc_kv WHERE expires_at IS NOT NULL AND expires_at <= ?')->execute([time()]);
}

function sharedKvGet(string $ns, string $key): ?string {
    $ns = sharedKvName($ns); $key = sharedKvKey($key);
    return sharedKvRun(function (PDO $pdo) use ($ns, $key) {
        $st = $pdo->prepare('SELECT v FROM hc_kv WHERE ns = ? AND k = ? AND (expires_at IS NULL OR expires_at > ?)');
        $st->execute([$ns, $key, time()]);
        $v = $st->fetchColumn();
        return is_string($v) ? $v : null;
    });
}

function sharedKvPut(string $ns, string $key, string $value, int $ttlSeconds = 0): void {
    $ns = sharedKvName($ns); $key = sharedKvKey($key);
    if ($value === '') throw new InvalidArgumentException('shared_kv_empty_value');
    sharedKvRun(function (PDO $pdo) use ($ns, $key, $value, $ttlSeconds) {
        sharedKvPurge($pdo);
        $pdo->prepare('INSERT INTO hc_kv (ns, k, v, expires_at, updated_at) VALUES (?,?,?,?,?)
            ON CONFLICT (ns, k) DO UPDATE SET v = excluded.v, expires_at = excluded.expires_at, updated_at = excluded.updated_at')
            ->execute([$ns, $key, $value, sharedKvExpiry($ttlSeconds), time()]);
    });
}

/** Atomic "create if absent" (an expired entry counts as absent). @return bool true = created now, false = it already exists */
function sharedKvInsertOnce(string $ns, string $key, string $value, int $ttlSeconds = 0): bool {
    $ns = sharedKvName($ns); $key = sharedKvKey($key);
    if ($value === '') throw new InvalidArgumentException('shared_kv_empty_value');
    return sharedKvRun(function (PDO $pdo) use ($ns, $key, $value, $ttlSeconds) {
        sharedKvPurge($pdo);
        $st = $pdo->prepare('INSERT INTO hc_kv (ns, k, v, expires_at, updated_at) VALUES (?,?,?,?,?)
            ON CONFLICT (ns, k) DO UPDATE SET v = excluded.v, expires_at = excluded.expires_at, updated_at = excluded.updated_at
            WHERE hc_kv.expires_at IS NOT NULL AND hc_kv.expires_at <= ?');
        $st->execute([$ns, $key, $value, sharedKvExpiry($ttlSeconds), time(), time()]);
        return $st->rowCount() === 1;
    });
}

function sharedKvDelete(string $ns, string $key): bool {
    $ns = sharedKvName($ns); $key = sharedKvKey($key);
    return sharedKvRun(function (PDO $pdo) use ($ns, $key) {
        $st = $pdo->prepare('DELETE FROM hc_kv WHERE ns = ? AND k = ?');
        $st->execute([$ns, $key]);
        return $st->rowCount() > 0;
    });
}

/**
 * Read-modify-write under a row lock, safe across instances. $fn(?string $current): ['write', string $value] | ['delete'] | ['keep'].
 * @return bool false when the key does not exist (and $createIfMissing is false); the callback is not called then.
 */
function sharedKvUpdate(string $ns, string $key, callable $fn, bool $createIfMissing = false, int $ttlSeconds = 0): bool {
    $ns = sharedKvName($ns); $key = sharedKvKey($key);
    return sharedKvRun(function (PDO $pdo) use ($ns, $key, $fn, $createIfMissing, $ttlSeconds) {
        $pdo->exec('BEGIN');
        try {
            if ($createIfMissing) {   // make sure the row exists so FOR UPDATE has something to lock
                $pdo->prepare("INSERT INTO hc_kv (ns, k, v, expires_at, updated_at) VALUES (?,?,'',?,?) ON CONFLICT (ns, k) DO NOTHING")->execute([$ns, $key, sharedKvExpiry($ttlSeconds), time()]);
            }
            $st = $pdo->prepare('SELECT v FROM hc_kv WHERE ns = ? AND k = ? AND (expires_at IS NULL OR expires_at > ?) FOR UPDATE');
            $st->execute([$ns, $key, time()]);
            $cur = $st->fetchColumn();
            if (!is_string($cur)) { $pdo->exec('ROLLBACK'); return false; }
            $r = $fn($cur === '' && $createIfMissing ? null : $cur);
            if (($r[0] ?? '') === 'write' && (string)$r[1] === '') throw new InvalidArgumentException('shared_kv_empty_value');
            if (($r[0] ?? '') === 'write') {
                $pdo->prepare('UPDATE hc_kv SET v = ?, updated_at = ?, expires_at = COALESCE(?, expires_at) WHERE ns = ? AND k = ?')->execute([(string)$r[1], time(), sharedKvExpiry($ttlSeconds), $ns, $key]);
            } elseif (($r[0] ?? '') === 'delete' || ($createIfMissing && $cur === '' && ($r[0] ?? '') === 'keep')) {
                $pdo->prepare('DELETE FROM hc_kv WHERE ns = ? AND k = ?')->execute([$ns, $key]);
            }
            $pdo->exec('COMMIT');
            return true;
        } catch (Throwable $e) { $pdo->exec('ROLLBACK'); throw $e; }
    });
}

/** @return string[] keys of $ns starting with $prefix (live entries only), ordered, at most $limit. */
function sharedKvList(string $ns, string $prefix = '', int $limit = 1000): array {
    $ns = sharedKvName($ns);
    return sharedKvRun(function (PDO $pdo) use ($ns, $prefix, $limit) {
        $like = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $prefix) . '%';
        $st = $pdo->prepare("SELECT k FROM hc_kv WHERE ns = ? AND k LIKE ? ESCAPE '\\' AND (expires_at IS NULL OR expires_at > ?) ORDER BY k LIMIT " . max(1, min(10000, $limit)));
        $st->execute([$ns, $like, time()]);
        return $st->fetchAll(PDO::FETCH_COLUMN);
    });
}

function sharedKvCount(string $ns): int {
    $ns = sharedKvName($ns);
    return sharedKvRun(function (PDO $pdo) use ($ns) {
        $st = $pdo->prepare('SELECT COUNT(*) FROM hc_kv WHERE ns = ? AND (expires_at IS NULL OR expires_at > ?)');
        $st->execute([$ns, time()]);
        return (int)$st->fetchColumn();
    });
}
