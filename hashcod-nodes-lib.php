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
const HNODES_MAX_PER_ACCOUNT = 5;   // legacy name; the plans below decide (hnodesPlanConfig)
const HNODES_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const HNODES_MAX_BEAT_BYTES = 50000000000;          // a single heartbeat cannot report more than 50 GB
const HNODES_REPORT_REASONS = ['phishing' => 'Suplantación o robo de datos', 'malware' => 'Virus o software malicioso', 'scam' => 'Estafa o fraude',
    'illegal' => 'Contenido ilegal', 'copyright' => 'Derechos de autor', 'spam' => 'Spam', 'other' => 'Otro motivo'];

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

/* ---------- traffic quota (monthly, per server; enforced at Cloudflare's edge) ---------- */

function hnodesMonth(): string { return gmdate('Ym'); }
function hnodesEnvInt(string $name, int $default, int $min = 0, int $max = 100000): int {
    $raw = function_exists('hncfEnv') ? hncfEnv($name) : trim((string)(getenv($name) ?: ''));
    return $raw !== '' && ctype_digit($raw) ? max($min, min((int)$raw, $max)) : $default;
}

/* ---------- plans: Gratis / Pro (Pro = paid subscription or Pro granted to the account by the administrator) ---------- */

/** ['servers'=>int, 'gb'=>int, 'public'=>bool, 'pro'=>bool] — every figure can be changed from Railway. */
function hnodesPlanConfig(bool $pro): array {
    return $pro
        ? ['pro' => true, 'servers' => hnodesEnvInt('HASHCOD_NODES_PRO_SERVERS', 5, 1, 1000), 'gb' => hnodesEnvInt('HASHCOD_NODES_PRO_GB', 20, 1), 'public' => true]
        : ['pro' => false, 'servers' => hnodesEnvInt('HASHCOD_NODES_FREE_SERVERS', 1, 0, 1000),
           'gb' => hnodesEnvInt('HASHCOD_NODES_FREE_GB', hnodesEnvInt('HASHCOD_NODES_MONTHLY_GB', 1, 1), 1), 'public' => hnodesEnvInt('HASHCOD_NODES_FREE_PUBLIC', 0, 0, 1) === 1];
}
/** Until when the owner is Pro: the latest the platform saw on any of their devices, or Pro granted to the account. */
function hnodesProUntil(string $uid, int $stored): int {
    static $accounts = [];   // one lookup per account per request (the admin list asks for every server)
    if (!array_key_exists($uid, $accounts)) {
        $accounts[$uid] = 0;
        if (is_file(__DIR__ . '/account-pro-lib.php')) {
            require_once __DIR__ . '/account-pro-lib.php';
            try { $accounts[$uid] = function_exists('accountProEnds') ? (int)(accountProEnds($uid) ?? 0) : 0; } catch (Throwable $e) { $accounts[$uid] = 0; }
        }
    }
    return max($stored, $accounts[$uid]);
}
/** The plan that applies to this server now, and where it stands in it (oldest servers keep their place). */
function hnodesPlanFor(array $node): array {
    $plan = hnodesPlanConfig(hnodesProUntil((string)$node['owner_uid'], (int)($node['owner_pro_until'] ?? 0)) > time());
    $mine = hnodesForOwner((string)$node['owner_uid']);
    usort($mine, static fn($a, $b) => (int)$a['number'] <=> (int)$b['number']);
    $rank = array_search($node['id'], array_column($mine, 'id'), true);
    $plan['overPlan'] = $rank !== false && $rank >= $plan['servers'];
    $plan['effectiveVisibility'] = ($node['visibility'] ?? 'private') === 'public' && $plan['public'] ? 'public' : 'private';
    return $plan;
}
/** The session's Pro (paid subscription on this device, or the account's), recorded on the owner's servers (only ever raised). */
function hnodesRecordOwnerPro(string $uid, int $sessionProUntil): int {
    $mine = hnodesForOwner($uid);
    // The latest Pro seen for this account: this session, the account grant, or what another device already recorded.
    $until = hnodesProUntil($uid, max([$sessionProUntil, ...array_map(static fn($n) => (int)($n['owner_pro_until'] ?? 0), $mine)]));
    foreach ($mine as $n) {
        if ((int)($n['owner_pro_until'] ?? 0) >= $until) continue;
        hnodesUpdate('node:' . $n['id'], static function (?array $x) use ($until) { if (!$x) return null; $x['owner_pro_until'] = max((int)($x['owner_pro_until'] ?? 0), $until); return $x; });
    }
    return $until;
}

function hnodesDefaultQuotaGb(): int { return hnodesPlanConfig(false)['gb']; }
function hnodesQuotaBytes(array $node): int { $gb = (int)($node['quota_gb'] ?? 0); return ($gb > 0 ? $gb : hnodesPlanFor($node)['gb']) * 1000000000; }
function hnodesUsageBytes(string $id): int { return (int)(hnodesGet('usage:' . $id . ':' . hnodesMonth())['bytes'] ?? 0); }
function hnodesOverQuota(array $node): bool { return hnodesUsageBytes($node['id']) >= hnodesQuotaBytes($node); }
function hnodesAddUsage(string $id, int $bytes): void {
    if ($bytes <= 0) return;
    $bytes = min($bytes, HNODES_MAX_BEAT_BYTES);
    hnodesUpdate('usage:' . $id . ':' . hnodesMonth(), static fn(?array $u) => ['bytes' => (int)($u['bytes'] ?? 0) + $bytes, 'updated_at' => time()]);
}
function hnodesNextMonth(): int { return gmmktime(0, 0, 0, (int)gmdate('n') + 1, 1, (int)gmdate('Y')); }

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
        'plan' => (static function (array $p): array { return ['pro' => $p['pro'], 'overPlan' => $p['overPlan'], 'effectiveVisibility' => $p['effectiveVisibility'], 'servers' => $p['servers'], 'gb' => $p['gb'], 'public' => $p['public']]; })(hnodesPlanFor($node)),
        'address' => hncfReady() ? 'https://' . hncfHostname($node) : null,
        'publishing' => hncfReady(),
        'tunnel' => (string)($seen['tunnel'] ?? ''), 'appUp' => isset($seen['appUp']) ? (bool)$seen['appUp'] : null,
        'tunnelReady' => !empty($node['tunnel_id']) && empty($node['tunnel_error']),
        'suspendedReason' => $node['status'] === 'suspended' ? (string)($node['suspended_reason'] ?? '') : '',
        'usage' => ['bytes' => hnodesUsageBytes($node['id']), 'limit' => hnodesQuotaBytes($node), 'over' => hnodesOverQuota($node), 'resetsAt' => hnodesNextMonth(), 'customGb' => (int)($node['quota_gb'] ?? 0)],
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
    $node['_over_quota'] = hnodesOverQuota($node) || hnodesPlanFor($node)['overPlan'];   // transient: decides the edge ingress, never stored
    $synced = hncfSync($node);
    unset($node['_over_quota'], $synced['_over_quota']);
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
function hnodesPlanLimitError(array $plan): array {
    $n = $plan['servers'];
    return $plan['pro']
        ? ['ok' => false, 'status' => 409, 'code' => 'plan_limit', 'error' => "Tu plan Premium+ permite $n servidores. Elimina uno para conectar otro."]
        : ['ok' => false, 'status' => 409, 'code' => 'plan_limit', 'error' => 'El plan Gratis permite ' . $n . ' servidor' . ($n === 1 ? '' : 'es') . '. Pásate a Premium+ para tener hasta ' . hnodesPlanConfig(true)['servers'] . '.'];
}

function hnodesPairStart(string $uid, string $email, int $proUntil = 0): array {
    $plan = hnodesPlanConfig($proUntil > time());
    if (count(hnodesForOwner($uid)) >= $plan['servers']) return hnodesPlanLimitError($plan);
    $code = 'HCN-' . hnodesDraw(4) . '-' . hnodesDraw(4);
    hnodesPut(hnodesCodeKey($code), ['uid' => $uid, 'email' => strtolower($email), 'at' => time(), 'pro_until' => $proUntil], HNODES_PAIR_TTL);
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
            if ($vis === 'public' && $n['visibility'] !== 'public' && !hnodesPlanFor($n)['public']) { $error = 'plan_public'; return $n; }
            $n['port'] = $port; $n['visibility'] = $vis;
        } else { $error = 'action'; return $n; }
        $n['updated_at'] = time();
        return $n;
    });
    $messages = ['not_found' => [404, 'Ese servidor no existe en tu cuenta.'], 'suspended' => [409, 'El administrador suspendió este servidor.'],
        'port' => [400, 'El puerto debe ser un número entre 1 y 65535 (0 = sin elegir).'], 'visibility' => [400, 'Visibilidad no válida.'], 'action' => [400, 'Acción no válida.'],
        'plan_public' => [409, 'Publicar para cualquiera es de Premium+. Con el plan Gratis tu servidor es privado (solo tú).']];
    if ($error !== '') return ['ok' => false, 'status' => $messages[$error][0], 'error' => $messages[$error][1]] + (str_starts_with($error, 'plan_') ? ['code' => $error] : []);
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
    $plan = hnodesPlanFor($node);
    if ($plan['overPlan']) return ['ok' => false, 'status' => 409, 'code' => 'plan_limit', 'error' => 'Este servidor está fuera de tu plan: pásate a Premium+ o elimina otro servidor.'];
    $url = $plan['effectiveVisibility'] === 'public' ? 'https://' . hncfHostname($node) . '/' : hncfEntryUrl($node, $uid);
    return $url === '' ? ['ok' => false, 'status' => 503, 'error' => 'El servidor aún se está preparando. Intenta en unos segundos.'] : ['ok' => true, 'status' => 200, 'url' => $url];
}

/* ---------- agent (the user's machine) ---------- */

function hnodesClaim(array $in): array {
    $code = hnodesNormalizeCode((string)($in['code'] ?? ''));
    if ($code === '') return ['ok' => false, 'status' => 400, 'error' => 'Código de vinculación no válido.'];
    $pair = null;
    hnodesUpdate(hnodesCodeKey($code), function (?array $p) use (&$pair) { $pair = $p; return null; });   // single use, atomically
    if (!$pair || (int)($pair['at'] ?? 0) < time() - HNODES_PAIR_TTL) return ['ok' => false, 'status' => 404, 'error' => 'El código no existe o caducó. Genera otro en «Mis servidores».'];
    $proUntil = hnodesProUntil($pair['uid'], (int)($pair['pro_until'] ?? 0));
    if (count(hnodesForOwner($pair['uid'])) >= hnodesPlanConfig($proUntil > time())['servers']) return hnodesPlanLimitError(hnodesPlanConfig($proUntil > time()));
    $number = (int)(hnodesUpdate('counter', static fn(?array $c) => ['n' => (int)($c['n'] ?? 0) + 1])['n']);
    do { $id = 'n' . strtolower(hnodesDraw(10)); } while (hnodesGet('node:' . $id));
    $secret = bin2hex(random_bytes(32));
    $port = $in['port'] ?? 0;
    $node = [
        'id' => $id, 'number' => $number, 'owner_uid' => $pair['uid'], 'owner_email' => $pair['email'],
        'name' => hnodesCleanName((string)($in['name'] ?? '')), 'os' => mb_substr((string)($in['os'] ?? ''), 0, 60), 'agent' => mb_substr((string)($in['agent'] ?? ''), 0, 20),
        'port' => is_int($port) && $port >= 0 && $port <= 65535 ? $port : 0, 'visibility' => 'private', 'status' => 'active', 'owner_pro_until' => $proUntil,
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
    // Traffic the gateway served since the last accepted heartbeat (counted before the sync, so the edge cuts in time).
    if (is_int($in['bytes'] ?? null) && $node['status'] !== 'suspended') hnodesAddUsage($node['id'], $in['bytes']);
    $node = hnodesSyncTunnel($node['id']) ?? $node;   // no API call when Cloudflare already matches
    // An answer without OS/agent keeps what the machine reported before.
    $seen = ['at' => time(), 'os' => mb_substr((string)($in['os'] ?? '') ?: (string)($node['os'] ?? ''), 0, 60), 'agent' => mb_substr((string)($in['agent'] ?? '') ?: (string)($node['agent'] ?? ''), 0, 20),
        'uptime' => is_int($in['uptime'] ?? null) ? max(0, $in['uptime']) : 0,
        'tunnel' => in_array($in['tunnel'] ?? '', ['running', 'starting', 'stopped', 'missing', 'error'], true) ? $in['tunnel'] : '',
        'appUp' => is_bool($in['appUp'] ?? null) ? $in['appUp'] : null];
    if ($node['status'] !== 'suspended') hnodesPut('seen:' . $node['id'], $seen);
    return ['ok' => true, 'status' => 200, 'state' => $node['status'], 'number' => (int)$node['number'], 'name' => $node['name'],
        'port' => (int)$node['port'], 'visibility' => hnodesPlanFor($node)['effectiveVisibility'], 'heartbeatSeconds' => HNODES_HEARTBEAT_SECONDS,
        'message' => $node['status'] === 'suspended' ? 'El administrador suspendió este servidor.' : ($node['status'] === 'paused' ? 'Pausado desde tu cuenta.' : (hnodesOverQuota($node) ? 'Llegaste al límite de tráfico de este mes.' : (hnodesPlanFor($node)['overPlan'] ? 'Este servidor está fuera de tu plan: pásate a Premium+ o elimina otro servidor.' : ''))),
        'publish' => hnodesPublishPlan($node, $in)];
}

/** What the agent needs to publish: hostname, the gateway's access key and the cloudflared token (only when asked). */
function hnodesPublishPlan(array $node, array $in): array {
    if (!hncfReady() || empty($node['tunnel_id']) || !empty($node['tunnel_error'])) return ['enabled' => false];
    $tier = hnodesPlanFor($node);
    $run = $node['status'] === 'active' && (int)$node['port'] > 0 && !hnodesOverQuota($node) && !$tier['overPlan'];
    $plan = ['enabled' => true, 'run' => $run, 'hostname' => hncfHostname($node), 'visibility' => $tier['effectiveVisibility'], 'port' => (int)$node['port'],
        'number' => (int)$node['number'], 'reportUrl' => 'https://' . hncfDomain() . '/denunciar?s=' . (int)$node['number']];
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
        'suspended' => count(array_filter($servers, static fn($s) => $s['status'] === 'suspended')),
        'overQuota' => count(array_filter($servers, static fn($s) => $s['usage']['over'])),
        'openReports' => count(array_filter(hnodesReports(), static fn($r) => $r['status'] === 'open'))],
        'defaultQuotaGb' => hnodesDefaultQuotaGb(), 'plans' => ['free' => hnodesPlanConfig(false), 'pro' => hnodesPlanConfig(true)]];
}

function hnodesAdminAction(string $id, string $action, string $reason, array $in = []): array {
    if (!hnodesValidId($id)) return ['ok' => false, 'status' => 400, 'error' => 'Servidor no válido.'];
    if ($action === 'quota' || $action === 'reset-usage') {
        $gb = $in['gb'] ?? 0;
        if ($action === 'quota' && (!is_int($gb) || $gb < 0 || $gb > 100000)) return ['ok' => false, 'status' => 400, 'error' => 'El límite debe estar entre 0 (el de siempre) y 100000 GB.'];
        $found = hnodesUpdate('node:' . $id, static function (?array $n) use ($action, $gb) { if (!$n) return null; if ($action === 'quota') $n['quota_gb'] = $gb; $n['updated_at'] = time(); return $n; });
        if (!$found) return ['ok' => false, 'status' => 404, 'error' => 'Ese servidor ya no existe.'];
        if ($action === 'reset-usage') hnodesDel('usage:' . $id . ':' . hnodesMonth());
        error_log('[hnodes] admin ' . $action . ' ' . $id);
        return ['ok' => true, 'status' => 200, 'server' => hnodesView(hnodesSyncTunnel($id) ?? $found, true)];
    }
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


/* ---------- abuse reports (public form at /denunciar; handled in the admin dashboard) ---------- */

/** The server a report names: "s12.hashcodcodespace.dev", "https://s12…/x", "#12" or "12". */
function hnodesFindByReference(string $ref): ?array {
    $ref = strtolower(trim($ref));
    if (preg_match('#^(?:https?://)?s(\d{1,7})\.' . preg_quote(hncfDomain(), '#') . '(?:[:/?\#]|$)#', $ref, $m) || preg_match('/^#?(\d{1,7})$/', $ref, $m)) {
        foreach (hnodesAll() as $n) if ((int)$n['number'] === (int)$m[1]) return $n;
    }
    return null;
}

/** A tokenized project named by a report (<slug>.p.<domain>), from the constancias store; null when none. */
function hnodesReportProject(string $ref): ?array {
    try {
        require_once __DIR__ . '/constancia-projects.php';
        return constanciaProjectFindByReference(constanciaDb(), $ref);
    } catch (Throwable $e) { error_log('[hnodes] project lookup: ' . $e->getMessage()); return null; }
}

function hnodesReport(array $in): array {
    $ref = (string)($in['server'] ?? '');
    $node = hnodesFindByReference($ref);
    // tokenized projects (https://<slug>.p.<domain>) are reported through the same page and reviewed in the same list
    $project = $node ? null : hnodesReportProject($ref);
    if (!$node && !$project) return ['ok' => false, 'status' => 404, 'error' => 'No encontramos ese servidor ni ese proyecto. Escribe su dirección, por ejemplo s12.' . hncfDomain() . ' o mi-web.p.' . hncfDomain() . '.'];
    $reason = (string)($in['reason'] ?? '');
    if (!isset(HNODES_REPORT_REASONS[$reason])) return ['ok' => false, 'status' => 400, 'error' => 'Elige el motivo de la denuncia.'];
    $details = trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', (string)($in['details'] ?? '')) ?? '');
    if (mb_strlen($details) < 10 || mb_strlen($details) > 2000) return ['ok' => false, 'status' => 400, 'error' => 'Cuéntanos qué pasa (entre 10 y 2000 caracteres).'];
    $contact = strtolower(trim((string)($in['contact'] ?? '')));
    if ($contact !== '' && (strlen($contact) > 254 || !filter_var($contact, FILTER_VALIDATE_EMAIL))) return ['ok' => false, 'status' => 400, 'error' => 'El correo de contacto no es válido (o déjalo vacío).'];
    $url = mb_substr(trim((string)($in['url'] ?? '')), 0, 500);
    $id = 'r' . strtolower(hnodesDraw(12));
    $subject = $node ? ['node_id' => $node['id'], 'number' => (int)$node['number']] : ['kind' => 'project', 'node_id' => '', 'number' => 0, 'project_number' => (string)$project['number'], 'slug' => (string)$project['slug']];
    hnodesPut('report:' . $id, $subject + ['id' => $id, 'reason' => $reason, 'details' => $details,
        'url' => $url, 'contact' => $contact, 'status' => 'open', 'created_at' => time(), 'created_us' => (int)(microtime(true) * 1000000)]);
    error_log('[hnodes] abuse report ' . $id . ' about ' . ($node ? 'server #' . (int)$node['number'] : 'project ' . $project['slug']) . ' (' . $reason . ')');
    return ['ok' => true, 'status' => 200, 'id' => $id];
}

/** @return array[] newest first */
function hnodesReports(): array {
    $out = [];
    foreach (hnodesKeys('report:') as $key) { $r = hnodesGet($key); if ($r) $out[] = $r; }
    // Newest first; microseconds keep two reports from the same second in order.
    usort($out, static fn($a, $b) => ($b['created_us'] ?? $b['created_at'] * 1000000) <=> ($a['created_us'] ?? $a['created_at'] * 1000000));
    return $out;
}

function hnodesAdminReports(): array {
    $nodes = []; foreach (hnodesAll() as $n) $nodes[$n['id']] = $n;
    $list = array_map(static function (array $r) use ($nodes) {
        $n = $nodes[$r['node_id']] ?? null;
        return ['id' => $r['id'], 'number' => $r['number'], 'reason' => $r['reason'], 'reasonLabel' => HNODES_REPORT_REASONS[$r['reason']] ?? $r['reason'],
            'details' => $r['details'], 'url' => $r['url'], 'contact' => $r['contact'], 'status' => $r['status'], 'createdAt' => $r['created_at'],
            'resolution' => $r['resolution'] ?? '', 'server' => $n ? ['id' => $n['id'], 'name' => $n['name'], 'ownerEmail' => $n['owner_email'], 'status' => $n['status'],
            'address' => hncfReady() ? 'https://' . hncfHostname($n) : null] : null,
            'project' => ($r['kind'] ?? '') === 'project' ? hnodesReportProjectView((string)$r['project_number']) : null];
    }, hnodesReports());
    return ['ok' => true, 'status' => 200, 'reports' => $list, 'reasons' => HNODES_REPORT_REASONS];
}

/** The administrator's view of a reported project (null when it no longer exists). */
function hnodesReportProjectView(string $number): ?array {
    try {
        require_once __DIR__ . '/constancia-projects.php';
        $p = constanciaProjectGet(constanciaDb(), $number);
    } catch (Throwable $e) { return null; }
    return $p ? ['number' => $p['number'], 'slug' => $p['slug'], 'status' => $p['status'], 'address' => constanciaProjectUrl((string)$p['slug']), 'takedownReason' => (string)($p['takedown_reason'] ?? '')] : null;
}

/** resolve: suspend the server / take the project down (with the reason) and close; dismiss: close without action; restore: bring a taken-down project back (as a draft). */
function hnodesAdminReportAction(string $rid, string $action, string $note): array {
    if (!preg_match('/^r[a-z0-9]{12}$/', $rid) || !in_array($action, ['suspend', 'dismiss', 'restore'], true)) return ['ok' => false, 'status' => 400, 'error' => 'Solicitud no válida.'];
    $report = hnodesGet('report:' . $rid);
    if (!$report) return ['ok' => false, 'status' => 404, 'error' => 'Esa denuncia ya no existe.'];
    if (($report['kind'] ?? '') === 'project') {
        require_once __DIR__ . '/constancia-projects.php';
        $pdo = constanciaDb();
        $number = (string)$report['project_number'];
        if ($action === 'restore') {
            if (!constanciaProjectRestore($pdo, $number)) return ['ok' => false, 'status' => 409, 'error' => 'Ese proyecto no está retirado.'];
            error_log('[hnodes] admin restored project ' . $number);
            return ['ok' => true, 'status' => 200];
        }
        if ($action === 'suspend') {
            $reason = 'Denuncia: ' . (HNODES_REPORT_REASONS[$report['reason']] ?? $report['reason']) . ($note !== '' ? ' — ' . mb_substr($note, 0, 150) : '');
            if (!constanciaProjectTakedown($pdo, $number, $reason)) return ['ok' => false, 'status' => 404, 'error' => 'Ese proyecto ya no existe.'];
            error_log('[hnodes] admin took down project ' . $number);
        }
    } elseif ($action === 'restore') return ['ok' => false, 'status' => 400, 'error' => 'Solicitud no válida.'];
    if ($action === 'suspend' && ($report['kind'] ?? '') !== 'project') {
        $reason = 'Denuncia: ' . (HNODES_REPORT_REASONS[$report['reason']] ?? $report['reason']) . ($note !== '' ? ' — ' . mb_substr($note, 0, 150) : '');
        $out = hnodesAdminAction($report['node_id'], 'suspend', $reason);
        if (!$out['ok'] && $out['status'] !== 404) return $out;
    }
    hnodesUpdate('report:' . $rid, static function (?array $r) use ($action, $note) {
        if (!$r) return null;
        if ($action === 'restore') return $r;
        $r['status'] = $action === 'suspend' ? 'actioned' : 'dismissed'; $r['resolution'] = mb_substr($note, 0, 300); $r['resolved_at'] = time();
        return $r;
    });
    return ['ok' => true, 'status' => 200];
}
