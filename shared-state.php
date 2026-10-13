<?php
/**
 * Shared state across instances (Redis / Valkey) with a safe local fallback.
 *
 * Anything that must be GLOBAL when more than one instance serves the platform goes through here:
 *   - once-only claims (anti-replay of ML-DSA challenges)         sharedStateClaim()
 *   - the cache layer, which also carries the rate-limit counters  cache.php -> sharedState*()
 *   - IP bans                                                       security.php -> sharedStateSetEx()/Get()
 *
 * Enable with REDIS_URL (Railway Redis plugin sets it) or L8_REDIS_URL, e.g. redis://default:pass@host:6379/0
 * ("rediss://" = TLS). Without it nothing changes: every caller keeps using its local files/APCu.
 * Optional: L8_REDIS_PREFIX (default "hashcod:", lets staging and production share one Redis),
 *           L8_SHARED_STATE_STRICT=1 (security claims are DENIED when Redis is configured but unreachable,
 *           instead of falling back to the instance-local file; safer with 2+ replicas, but a Redis outage then blocks logins).
 *
 * No PHP extension needed: a minimal RESP client below. A failing Redis opens a 10 s circuit so requests don't each wait for a timeout.
 */

function sharedStateUrl(): string {
    foreach (['L8_REDIS_URL', 'REDIS_URL'] as $name) {
        $v = getenv($name);
        if (is_string($v) && $v !== '') return $v;
    }
    return '';
}

function sharedStateConfigured(): bool { return sharedStateUrl() !== ''; }
function sharedStateStrict(): bool { return getenv('L8_SHARED_STATE_STRICT') === '1'; }
function sharedStatePrefix(): string {
    $p = (string)getenv('L8_REDIS_PREFIX');
    return preg_match('/^[A-Za-z0-9:_-]{1,40}$/', $p) ? $p : 'hashcod:';
}

final class HashcodRedis {
    /** @var resource */
    private $sock;

    /** Parses redis://[user:pass@]host[:port][/db] (rediss:// = TLS). Returns null for anything else. */
    public static function parseUrl(string $url): ?array {
        $p = parse_url($url);
        if (!is_array($p) || !in_array($p['scheme'] ?? '', ['redis', 'rediss'], true) || empty($p['host'])) return null;
        $db = isset($p['path']) ? (int)ltrim($p['path'], '/') : 0;
        return ['tls' => $p['scheme'] === 'rediss', 'host' => $p['host'], 'port' => (int)($p['port'] ?? 6379),
            'user' => isset($p['user']) ? urldecode($p['user']) : '', 'pass' => isset($p['pass']) ? urldecode($p['pass']) : '', 'db' => max(0, $db)];
    }

    public function __construct(array $cfg, float $timeout = 0.5) {
        $target = ($cfg['tls'] ? 'tls://' : 'tcp://') . $cfg['host'] . ':' . $cfg['port'];
        $sock = @stream_socket_client($target, $errno, $errstr, $timeout);
        if (!is_resource($sock)) throw new RuntimeException('redis_connect');
        stream_set_timeout($sock, 1, 0);
        $this->sock = $sock;
        if ($cfg['pass'] !== '') $this->command($cfg['user'] !== '' ? ['AUTH', $cfg['user'], $cfg['pass']] : ['AUTH', $cfg['pass']]);
        if ($cfg['db'] > 0) $this->command(['SELECT', (string)$cfg['db']]);
    }

    public function command(array $args): mixed {
        $out = '*' . count($args) . "\r\n";
        foreach ($args as $a) { $a = (string)$a; $out .= '$' . strlen($a) . "\r\n" . $a . "\r\n"; }
        if (@fwrite($this->sock, $out) === false) throw new RuntimeException('redis_write');
        return $this->read();
    }

    private function line(): string {
        $l = fgets($this->sock);
        if ($l === false) throw new RuntimeException('redis_read');
        return rtrim($l, "\r\n");
    }

    private function read(): mixed {
        $l = $this->line();
        $type = $l[0] ?? '';
        $rest = substr($l, 1);
        switch ($type) {
            case '+': return $rest;
            case '-': throw new RuntimeException('redis_error:' . substr($rest, 0, 60));
            case ':': return (int)$rest;
            case '$':
                $n = (int)$rest;
                if ($n < 0) return null;
                $data = '';
                while (strlen($data) < $n + 2) { $chunk = fread($this->sock, $n + 2 - strlen($data)); if ($chunk === false || $chunk === '') throw new RuntimeException('redis_read'); $data .= $chunk; }
                return substr($data, 0, $n);
            case '*':
                $n = (int)$rest;
                if ($n < 0) return null;
                $items = [];
                for ($i = 0; $i < $n; $i++) $items[] = $this->read();
                return $items;
        }
        throw new RuntimeException('redis_protocol');
    }

    public function close(): void { if (is_resource($this->sock)) @fclose($this->sock); }
}

function sharedStateCircuitFile(): string { return sys_get_temp_dir() . '/l8-redis-down-' . substr(hash('sha256', sharedStateUrl()), 0, 12); }

/** Connected client, or null (not configured, unreachable, or circuit open). */
function sharedStateRedis(): ?HashcodRedis {
    static $client = false;
    if ($client !== false) return $client;
    $client = null;
    $url = sharedStateUrl();
    if ($url === '') return null;
    $cfg = HashcodRedis::parseUrl($url);
    if ($cfg === null) return null;
    $circuit = sharedStateCircuitFile();
    if (is_file($circuit) && (time() - (int)@filemtime($circuit)) < 10) return null;
    try {
        $client = new HashcodRedis($cfg);
    } catch (Throwable $e) {
        @touch($circuit);
        error_log('shared state: redis unavailable (' . $e->getMessage() . '), using local state for 10 s');
        $client = null;
    }
    return $client;
}

/** Marker returned by sharedStateTry() when Redis is not usable (a legitimate nil reply is plain null). */
function sharedStateUnavailable(): object { static $m = null; return $m ??= new stdClass(); }

/** Runs a Redis operation; on failure opens the circuit and returns sharedStateUnavailable() so callers fall back locally. */
function sharedStateTry(callable $op): mixed {
    $r = sharedStateRedis();
    if ($r === null) return sharedStateUnavailable();
    try { return $op($r); }
    catch (Throwable $e) {
        @touch(sharedStateCircuitFile());
        error_log('shared state: redis operation failed (' . $e->getMessage() . ')');
        return sharedStateUnavailable();
    }
}

function sharedStateKey(string $ns, string $key): string {
    return sharedStatePrefix() . $ns . ':' . preg_replace('/[^A-Za-z0-9:._-]/', '_', $key);
}

/**
 * Once-only claim across all instances (SET NX EX).
 * @return bool|null true = claimed now, false = already claimed, null = shared state unavailable (caller decides the fallback)
 */
function sharedStateClaim(string $ns, string $key, int $ttlSeconds): ?bool {
    $res = sharedStateTry(fn(HashcodRedis $r) => $r->command(['SET', sharedStateKey('claim:' . $ns, $key), '1', 'NX', 'EX', (string)max(1, $ttlSeconds)]));
    if ($res === sharedStateUnavailable()) return null;
    return $res === 'OK';
}

function sharedStateGet(string $ns, string $key): ?string {
    $v = sharedStateTry(fn(HashcodRedis $r) => $r->command(['GET', sharedStateKey($ns, $key)]));
    return is_string($v) ? $v : null;
}

/** @return bool|null true = stored, null = unavailable */
function sharedStateSetEx(string $ns, string $key, string $value, int $ttlSeconds): ?bool {
    $res = sharedStateTry(fn(HashcodRedis $r) => $r->command(['SET', sharedStateKey($ns, $key), $value, 'EX', (string)max(1, $ttlSeconds)]));
    return $res === sharedStateUnavailable() ? null : $res === 'OK';
}

function sharedStateDel(string $ns, string $key): ?bool {
    $res = sharedStateTry(fn(HashcodRedis $r) => $r->command(['DEL', sharedStateKey($ns, $key)]));
    return $res === sharedStateUnavailable() ? null : true;
}

/** Atomic increment that sets the TTL when the key is created. @return int|null null = unavailable */
function sharedStateIncr(string $ns, string $key, int $step, int $ttlSeconds): ?int {
    $script = "local v = redis.call('INCRBY', KEYS[1], ARGV[1]) if v == tonumber(ARGV[1]) then redis.call('EXPIRE', KEYS[1], ARGV[2]) end return v";
    $v = sharedStateTry(fn(HashcodRedis $r) => $r->command(['EVAL', $script, '1', sharedStateKey($ns, $key), (string)$step, (string)max(1, $ttlSeconds)]));
    return is_int($v) ? $v : null;
}

/**
 * PHP sessions in Redis, so a session started on one instance is valid on all of them.
 * Keeps PHP's file-session semantics: the session is locked while a request holds it (concurrent requests of one
 * session don't lose each other's writes), strict mode works (validateId) and the TTL slides with use.
 */
final class HashcodRedisSessions implements SessionHandlerInterface, SessionUpdateTimestampHandlerInterface {
    private ?string $lockKey = null;
    private string $lockToken = '';

    public function __construct(private int $ttl) {}

    private static function key(string $id): string { return sharedStateKey('sess', $id); }

    public function open(string $path, string $name): bool { return true; }
    public function close(): bool { $this->unlock(); return true; }

    private function lock(string $id): void {
        $this->lockKey = sharedStateKey('sesslock', $id);
        $this->lockToken = bin2hex(random_bytes(8));
        $deadline = microtime(true) + 3.0;
        do {
            $res = sharedStateTry(fn(HashcodRedis $r) => $r->command(['SET', $this->lockKey, $this->lockToken, 'NX', 'EX', '20']));
            if ($res === 'OK') return;
            if ($res === sharedStateUnavailable()) break;
            usleep(15000);
        } while (microtime(true) < $deadline);
        $this->lockKey = null;   // could not lock (timeout / Redis down): continue unlocked rather than hang the request
    }

    private function unlock(): void {
        if ($this->lockKey === null) return;
        $key = $this->lockKey; $token = $this->lockToken; $this->lockKey = null;
        sharedStateTry(fn(HashcodRedis $r) => $r->command(['EVAL', "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0", '1', $key, $token]));
    }

    public function read(string $id): string|false {
        $this->lock($id);
        $v = sharedStateTry(fn(HashcodRedis $r) => $r->command(['GET', self::key($id)]));
        return is_string($v) ? $v : '';
    }

    public function write(string $id, string $data): bool {
        $res = sharedStateTry(fn(HashcodRedis $r) => $r->command(['SET', self::key($id), $data, 'EX', (string)max(1, $this->ttl)]));
        $this->unlock();
        return $res === 'OK';
    }

    public function destroy(string $id): bool {
        sharedStateTry(fn(HashcodRedis $r) => $r->command(['DEL', self::key($id)]));
        $this->unlock();
        return true;
    }

    public function gc(int $max_lifetime): int|false { return 0; }   // Redis expires keys by itself

    public function validateId(string $id): bool {
        return sharedStateTry(fn(HashcodRedis $r) => $r->command(['EXISTS', self::key($id)])) === 1;
    }

    public function updateTimestamp(string $id, string $data): bool {
        sharedStateTry(fn(HashcodRedis $r) => $r->command(['EXPIRE', self::key($id), (string)max(1, $this->ttl)]));
        $this->unlock();
        return true;
    }
}

/**
 * Call BEFORE session_start(). Returns true when sessions now live in Redis; false = keep PHP's default (files), e.g. no
 * REDIS_URL or Redis unreachable right now. Never changes the cookie, its name or its flags.
 */
function sharedStateUseSessions(int $ttlSeconds): bool {
    if (!sharedStateConfigured() || session_status() === PHP_SESSION_ACTIVE) return false;
    if (sharedStateTry(fn(HashcodRedis $r) => $r->command(['PING'])) !== 'PONG') return false;
    return session_set_save_handler(new HashcodRedisSessions($ttlSeconds), true);
}
