<?php
declare(strict_types=1);
/**
 * Hashcod servers (phase 1): the local servers users connect to the platform, managed from the admin dashboard.
 *
 * A user links one of their machines with the local agent (local-agent/agent.js --connect HCN-XXXX-XXXX). The code is
 * issued to the signed-in account, lives 10 minutes and works once; the agent asks the person at that machine before
 * claiming it. The machine then gets its own token (id.secret — only a SHA-256 of the secret is stored) and reports
 * every 30 s. Phase 2 will give each server its https address (s<number>.hashcodcodespace.dev through Cloudflare Tunnel).
 *
 * The administrator sees every server and can suspend, resume or delete it. Nobody — the administrator included —
 * runs anything on the user's machine through this: it only registers the server and its presence.
 *
 * Storage: shared KV (PostgreSQL, HASHCOD_STATE_DATABASE_URL) when configured, else JSON files under
 * data_storage/nodes/ (single instance).
 */
require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/hashcod-nodes-cloudflare-lib.php';

const HNODES_NS = 'hnodes';
const HNODES_PAIR_TTL = 600;
const HNODES_ONLINE_SECONDS = 90;
const HNODES_HEARTBEAT_SECONDS = 30;
const HNODES_MAX_PER_ACCOUNT = 5;
const HNODES_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/* ---------- storage (shared KV, or files with a lock) ---------- */

function hnodesDir(): string {
    $dir = __DIR__ . '/data_storage/nodes';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}
function hnodesFile(string $key): string { return hnodesDir() . '/' . str_replace(':', '__', $key) . '.json'; }

function hnodesGet(string $key): ?array {
    if (sharedKvEnabled()) { $v = sharedKvGet(HNODES_NS, $key); return $v === null ? null : (json_decode($v, true) ?: null); }
    $f = hnodesFile($key);
    if (!is_file($f)) return null;
    $d = json_decode((string)@file_get_contents($f), true);
    if (!is_array($d)) return null;
    if (($d['__exp'] ?? 0) && $d['__exp'] <= time()) { @unlink($f); return null; }
    unset($d['__exp']);
    return $d;
}

function hnodesPut(string $key, array $value, int $ttl = 0): void {
    if (sharedKvEnabled()) { sharedKvPut(HNODES_NS, $key, (string)json_encode($value, JSON_UNESCAPED_UNICODE), $ttl); return; }
    if ($ttl > 0) $value['__exp'] = time() + $ttl;
    if (@file_put_contents(hnodesFile($key), (string)json_encode($value, JSON_UNESCAPED_UNICODE), LOCK_EX) === false) throw new RuntimeException('hnodes_storage');
}

function hnodesDel(string $key): void {
    if (sharedKvEnabled()) { sharedKvDelete(HNODES_NS, $key); return; }
    @unlink(hnodesFile($key));
}

/** @return string[] keys starting with $prefix */
function hnodesKeys(string $prefix): array {
    if (sharedKvEnabled()) return sharedKvList(HNODES_NS, $prefix, 5000);
    $out = [];
    foreach (glob(hnodesDir() . '/' . str_replace(':', '__', $prefix) . '*.json') ?: [] as $f) $out[] = str_replace('__', ':', basename($f, '.json'));
    sort($out);
    return $out;
}

/** Atomic read-modify-write. $fn(?array): ?array — null deletes. Returns what $fn returned. */
function hnodesUpdate(string $key, callable $fn): ?array {
    if (sharedKvEnabled()) {
        $result = null;
        sharedKvUpdate(HNODES_NS, $key, function (?string $cur) use ($fn, &$result) {
            $result = $fn($cur === null || $cur === '' ? null : (json_decode($cur, true) ?: null));
            return $result === null ? ['delete'] : ['write', (string)json_encode($result, JSON_UNESCAPED_UNICODE)];
        }, true);
        return $result;
    }
    $lock = fopen(hnodesDir() . '/.lock', 'c');
    flock($lock, LOCK_EX);
    try {
        $result = $fn(hnodesGet($key));
        $result === null ? hnodesDel($key) : hnodesPut($key, $result);
        return $result;
    } finally { flock($lock, LOCK_UN); fclose($lock); }
}

/* ---------- helpers ---------- */

function hnodesDraw(int $n): string {
    $s = '';
    for ($i = 0; $i < $n; $i++) $s .= HNODES_ALPHABET[random_int(0, strlen(HNODES_ALPHABET) - 1)];
    return $s;
}
function hnodesCodeKey(string $code): string { return 'pair:' . hash('sha256', 'hnodes-pair|' . $code); }
function hnodesNormalizeCode(string $raw): string {
    $c = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $raw) ?? '');
    if (str_starts_with($c, 'HCN')) $c = substr($c, 3);
    return strlen($c) === 8 && strspn($c, HNODES_ALPHABET) === 8 ? 'HCN-' . substr($c, 0, 4) . '-' . substr($c, 4) : '';
}
function hnodesCleanName(string $name): string {
    $name = trim(preg_replace('/[\x00-\x1F\x7F<>]+/u', '', $name) ?? '');
    return mb_substr($name !== '' ? $name : 'Mi equipo', 0, 60);
}
function hnodesValidId(string $id): bool { return (bool)preg_match('/^n[a-z0-9]{10}$/', $id); }

/** Public view of a server (never the secret). */
function hnodesView(array $node, bool $admin = false): array {
    $seen = hnodesGet('seen:' . $node['id']) ?? [];
    $at = (int)($seen['at'] ?? 0);
    $view = [
        'id' => $node['id'], 'number' => (int)$node['number'], 'name' => $node['name'], 'status' => $node['status'],
        'online' => $node['status'] === 'active' && $at > time() - HNODES_ONLINE_SECONDS,
        'lastSeen' => $at ?: null, 'createdAt' => (int)$node['created_at'],
        'os' => (string)(($seen['os'] ?? '') ?: ($node['os'] ?? '')), 'agent' => (string)(($seen['agent'] ?? '') ?: ($node['agent'] ?? '')),
        'port' => (int)($node['port'] ?? 0), 'visibility' => $node['visibility'] ?? 'private',
        'address' => hncfReady() ? 'https://' . hncfHostname($node) : null,
        'publishing' => hncfReady(),
        'tunnel' => (string)($seen['tunnel'] ?? ''), 'appUp' => isset($seen['appUp']) ? (bool)$seen['appUp'] : null,
        'tunnelReady' => !empty($node['tunnel_id']) && empty($node['tunnel_error']),
        'suspendedReason' => $node['status'] === 'suspended' ? (string)($node['suspended_reason'] ?? '') : '',
    ];
    if ($admin) $view += ['ownerEmail' => (string)$node['owner_email'], 'ownerUid' => (string)$node['owner_uid']];
    return $view;
}

/** @return array[] every server record, newest first */
function hnodesAll(): array {
    $out = [];
    foreach (hnodesKeys('node:') as $key) { $n = hnodesGet($key); if ($n) $out[] = $n; }
    usort($out, static fn($a, $b) => $b['number'] <=> $a['number']);
    return $out;
}
function hnodesForOwner(string $uid): array { return array_values(array_filter(hnodesAll(), static fn($n) => hash_equals((string)$n['owner_uid'], $uid))); }

/** Brings Cloudflare in step with the stored server and saves the tunnel fields. Network happens outside any lock. */
function hnodesSyncTunnel(string $id): ?array {
    $node = hnodesGet('node:' . $id);
    if (!$node || !hncfReady()) return $node;
    $synced = hncfSync($node);
    $fields = ['tunnel_id', 'dns_id', 'tunnel_config', 'access_key', 'tunnel_error'];
    $changed = false;
    foreach ($fields as $f) if (($synced[$f] ?? null) !== ($node[$f] ?? null)) $changed = true;
    if (!$changed) return $node;
    return hnodesUpdate('node:' . $id, static function (?array $n) use ($synced, $fields) {
        if (!$n) return null;
        foreach ($fields as $f) { if (array_key_exists($f, $synced)) $n[$f] = $synced[$f]; else unset($n[$f]); }
        return $n;
    });
}

/* ---------- account actions ---------- */

/** A one-time pairing code for this account (10 minutes). */
function hnodesPairStart(string $uid, string $email): array {
    if (count(hnodesForOwner($uid)) >= HNODES_MAX_PER_ACCOUNT) return ['ok' => false, 'status' => 409, 'error' => 'Ya tienes ' . HNODES_MAX_PER_ACCOUNT . ' servidores conectados. Elimina uno para conectar otro.'];
    $code = 'HCN-' . hnodesDraw(4) . '-' . hnodesDraw(4);
    hnodesPut(hnodesCodeKey($code), ['uid' => $uid, 'email' => strtolower($email), 'at' => time()], HNODES_PAIR_TTL);
    return ['ok' => true, 'status' => 200, 'code' => $code, 'expiresAt' => time() + HNODES_PAIR_TTL];
}

/** Owner actions: rename, pause, resume, settings (port/visibility), delete. Suspended servers stay suspended. */
function hnodesOwnerAction(string $uid, string $id, string $action, array $in): array {
    if (!hnodesValidId($id)) return ['ok' => false, 'status' => 400, 'error' => 'Servidor no válido.'];
    $error = ''; $before = null;
    $result = hnodesUpdate('node:' . $id, function (?array $n) use ($uid, $action, $in, &$error, &$before) {
        if (!$n || !hash_equals((string)$n['owner_uid'], $uid)) { $error = 'not_found'; return $n; }
        $before = $n;
        if ($action === 'delete') return null;
        if ($n['status'] === 'suspended' && in_array($action, ['pause', 'resume'], true)) { $error = 'suspended'; return $n; }
        if ($action === 'pause') $n['status'] = 'paused';
        elseif ($action === 'resume') $n['status'] = 'active';
        elseif ($action === 'rename') $n['name'] = hnodesCleanName((string)($in['name'] ?? ''));
        elseif ($action === 'settings') {
            $port = $in['port'] ?? $n['port'];
            if (!is_int($port) || $port < 0 || $port > 65535) { $error = 'port'; return $n; }
            $vis = $in['visibility'] ?? $n['visibility'];
            if (!in_array($vis, ['private', 'public'], true)) { $error = 'visibility'; return $n; }
            $n['port'] = $port; $n['visibility'] = $vis;
        } else { $error = 'action'; return $n; }
        $n['updated_at'] = time();
        return $n;
    });
    $messages = ['not_found' => [404, 'Ese servidor no existe en tu cuenta.'], 'suspended' => [409, 'El administrador suspendió este servidor.'],
        'port' => [400, 'El puerto debe ser un número entre 1 y 65535 (0 = sin elegir).'], 'visibility' => [400, 'Visibilidad no válida.'], 'action' => [400, 'Acción no válida.']];
    if ($error !== '') return ['ok' => false, 'status' => $messages[$error][0], 'error' => $messages[$error][1]];
    if ($action === 'delete') { hnodesDel('seen:' . $id); if ($before) hncfRemove($before); error_log('[hnodes] owner deleted ' . $id); return ['ok' => true, 'status' => 200, 'deleted' => true]; }
    return ['ok' => true, 'status' => 200, 'server' => hnodesView(hnodesSyncTunnel($id) ?? $result)];
}

/** The owner's way in: the public address, or a 2-minute entry link the gateway verifies for a private server. */
function hnodesOpenLink(string $uid, string $id): array {
    $node = hnodesValidId($id) ? hnodesGet('node:' . $id) : null;
    if (!$node || !hash_equals((string)$node['owner_uid'], $uid)) return ['ok' => false, 'status' => 404, 'error' => 'Ese servidor no existe en tu cuenta.'];
    if (!hncfReady()) return ['ok' => false, 'status' => 409, 'error' => 'La publicación https aún no está activa en la plataforma.'];
    if ($node['status'] !== 'active') return ['ok' => false, 'status' => 409, 'error' => $node['status'] === 'suspended' ? 'El administrador suspendió este servidor.' : 'Reanuda el servidor para abrirlo.'];
    $node = hnodesSyncTunnel($id) ?? $node;
    $url = $node['visibility'] === 'public' ? 'https://' . hncfHostname($node) . '/' : hncfEntryUrl($node, $uid);
    return $url === '' ? ['ok' => false, 'status' => 503, 'error' => 'El servidor aún se está preparando. Intenta en unos segundos.'] : ['ok' => true, 'status' => 200, 'url' => $url];
}

/* ---------- agent (the user's machine) ---------- */

function hnodesClaim(array $in): array {
    $code = hnodesNormalizeCode((string)($in['code'] ?? ''));
    if ($code === '') return ['ok' => false, 'status' => 400, 'error' => 'Código de vinculación no válido.'];
    $pair = null;
    hnodesUpdate(hnodesCodeKey($code), function (?array $p) use (&$pair) { $pair = $p; return null; });   // single use, atomically
    if (!$pair || (int)($pair['at'] ?? 0) < time() - HNODES_PAIR_TTL) return ['ok' => false, 'status' => 404, 'error' => 'El código no existe o caducó. Genera otro en «Mis servidores».'];
    if (count(hnodesForOwner($pair['uid'])) >= HNODES_MAX_PER_ACCOUNT) return ['ok' => false, 'status' => 409, 'error' => 'La cuenta ya tiene el máximo de servidores.'];
    $number = (int)(hnodesUpdate('counter', static fn(?array $c) => ['n' => (int)($c['n'] ?? 0) + 1])['n']);
    do { $id = 'n' . strtolower(hnodesDraw(10)); } while (hnodesGet('node:' . $id));
    $secret = bin2hex(random_bytes(32));
    $port = $in['port'] ?? 0;
    $node = [
        'id' => $id, 'number' => $number, 'owner_uid' => $pair['uid'], 'owner_email' => $pair['email'],
        'name' => hnodesCleanName((string)($in['name'] ?? '')), 'os' => mb_substr((string)($in['os'] ?? ''), 0, 60), 'agent' => mb_substr((string)($in['agent'] ?? ''), 0, 20),
        'port' => is_int($port) && $port >= 0 && $port <= 65535 ? $port : 0, 'visibility' => 'private', 'status' => 'active',
        'secret_hash' => hash('sha256', $secret), 'created_at' => time(), 'updated_at' => time(),
    ];
    hnodesPut('node:' . $id, $node);
    hnodesPut('seen:' . $id, ['at' => time(), 'os' => $node['os'], 'agent' => $node['agent']]);
    error_log('[hnodes] server #' . $number . ' (' . $id . ') linked to an account');
    hnodesSyncTunnel($id);
    return ['ok' => true, 'status' => 200, 'id' => $id, 'number' => $number, 'token' => $id . '.' . $secret, 'name' => $node['name'], 'heartbeatSeconds' => HNODES_HEARTBEAT_SECONDS];
}

/** The node behind a bearer token, or null. */
function hnodesAuth(string $header): ?array {
    if (!preg_match('/^Bearer (n[a-z0-9]{10})\.([a-f0-9]{64})$/', trim($header), $m)) return null;
    $node = hnodesGet('node:' . $m[1]);
    return $node && hash_equals((string)$node['secret_hash'], hash('sha256', $m[2])) ? $node : null;
}

function hnodesHeartbeat(array $node, array $in): array {
    $node = hnodesSyncTunnel($node['id']) ?? $node;   // no API call when Cloudflare already matches
    // An answer without OS/agent keeps what the machine reported before.
    $seen = ['at' => time(), 'os' => mb_substr((string)($in['os'] ?? '') ?: (string)($node['os'] ?? ''), 0, 60), 'agent' => mb_substr((string)($in['agent'] ?? '') ?: (string)($node['agent'] ?? ''), 0, 20),
        'uptime' => is_int($in['uptime'] ?? null) ? max(0, $in['uptime']) : 0,
        'tunnel' => in_array($in['tunnel'] ?? '', ['running', 'starting', 'stopped', 'missing', 'error'], true) ? $in['tunnel'] : '',
        'appUp' => is_bool($in['appUp'] ?? null) ? $in['appUp'] : null];
    if ($node['status'] !== 'suspended') hnodesPut('seen:' . $node['id'], $seen);
    return ['ok' => true, 'status' => 200, 'state' => $node['status'], 'number' => (int)$node['number'], 'name' => $node['name'],
        'port' => (int)$node['port'], 'visibility' => $node['visibility'], 'heartbeatSeconds' => HNODES_HEARTBEAT_SECONDS,
        'message' => $node['status'] === 'suspended' ? 'El administrador suspendió este servidor.' : ($node['status'] === 'paused' ? 'Pausado desde tu cuenta.' : ''),
        'publish' => hnodesPublishPlan($node, $in)];
}

/** What the agent needs to publish: hostname, the gateway's access key and the cloudflared token (only when asked). */
function hnodesPublishPlan(array $node, array $in): array {
    if (!hncfReady() || empty($node['tunnel_id']) || !empty($node['tunnel_error'])) return ['enabled' => false];
    $run = $node['status'] === 'active' && (int)$node['port'] > 0;
    $plan = ['enabled' => true, 'run' => $run, 'hostname' => hncfHostname($node), 'visibility' => $node['visibility'], 'port' => (int)$node['port']];
    if (empty($in['hasKey']) || ($in['keyId'] ?? '') !== substr(hash('sha256', (string)$node['access_key']), 0, 12)) {
        $plan['accessKey'] = $node['access_key']; $plan['keyId'] = substr(hash('sha256', (string)$node['access_key']), 0, 12);
    }
    if ($run && empty($in['hasToken'])) $plan['tunnelToken'] = hncfConnectorToken($node);
    return $plan;
}

/* ---------- administrator ---------- */

function hnodesAdminList(): array {
    $servers = array_map(static fn($n) => hnodesView($n, true), hnodesAll());
    return ['ok' => true, 'status' => 200, 'servers' => $servers, 'totals' => [
        'all' => count($servers), 'online' => count(array_filter($servers, static fn($s) => $s['online'])),
        'suspended' => count(array_filter($servers, static fn($s) => $s['status'] === 'suspended'))]];
}

function hnodesAdminAction(string $id, string $action, string $reason): array {
    if (!hnodesValidId($id)) return ['ok' => false, 'status' => 400, 'error' => 'Servidor no válido.'];
    if (!in_array($action, ['suspend', 'resume', 'delete'], true)) return ['ok' => false, 'status' => 400, 'error' => 'Acción no válida.'];
    $found = false; $before = null;
    $result = hnodesUpdate('node:' . $id, function (?array $n) use ($action, $reason, &$found, &$before) {
        if (!$n) return null;
        $found = true; $before = $n;
        if ($action === 'delete') return null;
        $n['status'] = $action === 'suspend' ? 'suspended' : 'active';
        $n['suspended_reason'] = $action === 'suspend' ? mb_substr(trim($reason), 0, 200) : '';
        $n['updated_at'] = time();
        return $n;
    });
    if (!$found) return ['ok' => false, 'status' => 404, 'error' => 'Ese servidor ya no existe.'];
    error_log('[hnodes] admin ' . $action . ' ' . $id);
    if ($action === 'delete') { hnodesDel('seen:' . $id); if ($before) hncfRemove($before); return ['ok' => true, 'status' => 200, 'deleted' => true]; }
    return ['ok' => true, 'status' => 200, 'server' => hnodesView(hnodesSyncTunnel($id) ?? $result, true)];
}
