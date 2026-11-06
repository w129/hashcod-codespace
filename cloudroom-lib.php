<?php
declare(strict_types=1);
/**
 * Cloudroom (github.com/davidondrej/cloudroom, Apache-2.0) inside the platform: the account connects ITS OWN Cloudroom core
 * (the Rust service that runs Claude Code, Codex, Pi, OpenCode… agents — self-hosted on Ubuntu, HTTP API with a bearer token,
 * core/docs/api.md) and drives several agents in one shared room from the Toolbook tool CloudroomTool.jsx.
 *
 * The platform is only a careful relay:
 *  - the core's token is stored encrypted (AES-256-GCM, secrets.php) per account and never sent back to the browser;
 *  - only https:// cores whose host resolves to public addresses (no loopback, private, link-local or metadata ranges; the
 *    resolved address is pinned for the request, no redirects) — the platform cannot be used to reach internal networks;
 *  - only the operations the tool needs, with fixed paths built here, validated IDs, size and time limits.
 * Storage: the constancias database (shared by every replica), table cloudroom_links.
 */
require_once __DIR__ . '/constancia-lib.php';
require_once __DIR__ . '/secrets.php';

const CLOUDROOM_HARNESSES = ['codex', 'claude-code', 'pi', 'cursor', 'opencode', 'hermes', 'devin', 'droid', 'openclaw'];
const CLOUDROOM_MAX_RESPONSE = 2097152;   // 2 MiB per relayed response
/** Added to every agent's system prompt: the room is shared, and what they create is saved to the user's Files. */
const CLOUDROOM_ROOM_PROMPT = "Trabajas en una sala compartida de Hashcod Codespace junto a otros agentes, en la misma carpeta. Coordínate leyendo lo que ya existe antes de cambiarlo. Cada archivo que crees o reescribas con tu herramienta de escritura de archivos se guarda automáticamente en Files, el almacén del usuario en Hashcod: escribe siempre el contenido completo del archivo, con rutas relativas y nombres claros. Responde en el idioma del usuario.";

function cloudroomSchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS cloudroom_links (uid TEXT PRIMARY KEY, url TEXT NOT NULL, token_enc TEXT NOT NULL, updated_at BIGINT NOT NULL)');
    // added later: the core published through one of the account's «Mis servidores» (https://s<n>.<domain>)
    try { $pdo->exec('ALTER TABLE cloudroom_links ADD COLUMN node_id TEXT'); } catch (Throwable $e) { /* already there */ }
    $done[spl_object_id($pdo)] = true;
}

/** Tests only: a local HTTPS fake core on 127.0.0.1. */
function cloudroomTestLoopback(): bool { return getenv('APP_ENV') === 'test' && getenv('HASHCOD_CLOUDROOM_ALLOW_TEST_LOOPBACK') === '1'; }

/** True for an address the relay must never reach (loopback, private, link-local, CGNAT, metadata, multicast, reserved). */
function cloudroomBlockedIp(string $ip): bool {
    if (!filter_var($ip, FILTER_VALIDATE_IP)) return true;
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return true;
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
        $long = ip2long($ip);
        foreach ([['100.64.0.0', 10], ['192.0.0.0', 24], ['198.18.0.0', 15], ['224.0.0.0', 4]] as [$net, $bits])
            if (($long & (-1 << (32 - $bits))) === (ip2long($net) & (-1 << (32 - $bits)))) return true;
    } elseif (preg_match('/^(fe80|fc|fd|ff)/i', $ip) || stripos($ip, '::ffff:') === 0) return true;
    return false;
}

/**
 * Validates a core address: https only, a hostname or public IP, optional port, no path tricks. Returns
 * ['url' => normalized origin, 'host', 'port', 'ip' => public address to pin] or a Spanish error string.
 */
function cloudroomCheckUrl(string $url, ?callable $resolve = null) {
    $url = rtrim(trim($url), '/');
    if (!preg_match('#^https://([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{1,5}))?$#i', $url, $m)) return 'Escribe la dirección https del core, por ejemplo https://cloudroom.tu-dominio.com (sin rutas).';
    $host = strtolower(trim($m[1], '[]'));
    $port = isset($m[2]) && $m[2] !== '' ? (int)$m[2] : 443;
    if ($port < 1 || $port > 65535) return 'Puerto no válido.';
    if (cloudroomTestLoopback() && $host === '127.0.0.1') return ['url' => $url, 'host' => $host, 'port' => $port, 'ip' => '127.0.0.1'];
    $resolve ??= static function (string $h): array {
        if (filter_var($h, FILTER_VALIDATE_IP)) return [$h];
        $ips = [];
        foreach ((array)@dns_get_record($h, DNS_A | DNS_AAAA) as $r) { if (!empty($r['ip'])) $ips[] = $r['ip']; if (!empty($r['ipv6'])) $ips[] = $r['ipv6']; }
        return $ips;
    };
    $ips = $resolve($host);
    if (!$ips) return 'No se encontró esa dirección. Revisa el nombre del servidor.';
    foreach ($ips as $ip) if (cloudroomBlockedIp($ip)) return 'Esa dirección apunta a una red privada o reservada: la plataforma solo conecta con cores públicos por https.';
    return ['url' => $url, 'host' => $host, 'port' => $port, 'ip' => $ips[0]];
}

/**
 * The account's link. With a server of «Mis servidores» (node_id) the address is that server's https address and every call
 * carries a short gateway session signed with the server's access key, so the core works on a PRIVATE server too (the
 * gateway strips that cookie before the request reaches the core). The server must still belong to the account.
 */
function cloudroomLinkGet(PDO $pdo, string $uid): ?array {
    cloudroomSchema($pdo);
    $st = $pdo->prepare('SELECT url, token_enc, updated_at, node_id FROM cloudroom_links WHERE uid = ?');
    $st->execute([$uid]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    if (!$row) return null;
    $token = secretsDecrypt((string)$row['token_enc']);
    if ($token === '') return null;
    $link = ['url' => (string)$row['url'], 'token' => $token, 'updatedAt' => (int)$row['updated_at'], 'nodeId' => (string)($row['node_id'] ?? '')];
    if ($link['nodeId'] !== '') {
        $server = cloudroomServer($uid, $link['nodeId']);
        if (!$server) return ['url' => $link['url'], 'token' => $token, 'nodeId' => $link['nodeId'], 'missing' => true] + $link;
        $link['url'] = $server['url']; $link['display'] = $server['display']; $link['cookie'] = $server['cookie']; $link['server'] = $server['view'];
    }
    return $link;
}

function cloudroomLinkSave(PDO $pdo, string $uid, string $url, string $token, ?string $nodeId = null): void {
    cloudroomSchema($pdo);
    $enc = secretsEncrypt($token);
    if ($enc === '' || !str_starts_with($enc, 'l8e1:')) throw new RuntimeException('cloudroom_encrypt');   // never store a token in clear
    $pdo->prepare('DELETE FROM cloudroom_links WHERE uid = ?')->execute([$uid]);
    $pdo->prepare('INSERT INTO cloudroom_links (uid, url, token_enc, updated_at, node_id) VALUES (?, ?, ?, ?, ?)')->execute([$uid, $url, $enc, time(), $nodeId]);
}

/** The core's default port (core/docs/api.md: 127.0.0.1:9840), which the account's server publishes. */
const CLOUDROOM_CORE_PORT = 9840;

/**
 * One of the account's «Mis servidores» as a Cloudroom address: ['url' (where to call), 'display' (its https address),
 * 'cookie' (a 5-minute gateway session signed with its access key), 'view'], or null when it is not the account's, is
 * suspended, or the platform has no server addresses yet.
 */
function cloudroomServer(string $uid, string $nodeId): ?array {
    require_once __DIR__ . '/hashcod-nodes-lib.php';
    $node = hnodesValidId($nodeId) ? hnodesGet('node:' . $nodeId) : null;
    if (!$node || !hash_equals((string)$node['owner_uid'], $uid) || $node['status'] === 'suspended' || !hncfReady()) return null;
    $display = 'https://' . hncfHostname($node);
    // tests only: the server's address points at a local fake core over https
    $test = getenv('APP_ENV') === 'test' ? (string)(getenv('HASHCOD_CLOUDROOM_TEST_SERVER_URL') ?: '') : '';
    $cookie = '';
    if (!empty($node['access_key']) && preg_match('/^[a-f0-9]{64}$/', (string)$node['access_key'])) {
        $payload = rtrim(strtr(base64_encode((string)json_encode(['n' => (int)$node['number'], 'u' => substr(hash('sha256', $uid), 0, 16), 'exp' => time() + 300])), '+/', '-_'), '=');
        $cookie = '__Host-hashcod_srv=' . $payload . '.' . hash_hmac('sha256', 'session|' . $payload, hex2bin((string)$node['access_key']));
    }
    $view = hnodesView($node);
    return ['url' => $test !== '' ? $test : $display, 'display' => $display, 'cookie' => $cookie,
        'view' => ['id' => $node['id'], 'number' => (int)$node['number'], 'name' => $node['name'], 'online' => $view['online'], 'port' => (int)$node['port'], 'address' => $display]];
}

/** The account's servers, for choosing where the core runs. */
function cloudroomServers(string $uid): array {
    require_once __DIR__ . '/hashcod-nodes-lib.php';
    if (!hncfReady()) return [];
    return array_values(array_map(static function (array $n): array {
        $v = hnodesView($n);
        return ['id' => $n['id'], 'number' => (int)$n['number'], 'name' => $n['name'], 'online' => $v['online'], 'port' => (int)$n['port'], 'address' => 'https://' . hncfHostname($n), 'status' => $n['status']];
    }, array_filter(hnodesForOwner($uid), static fn($n) => $n['status'] !== 'suspended')));
}

function cloudroomLinkDelete(PDO $pdo, string $uid): void {
    cloudroomSchema($pdo);
    $pdo->prepare('DELETE FROM cloudroom_links WHERE uid = ?')->execute([$uid]);
}

/** One request to the core: fixed path, bearer token, pinned public address, https only, no redirects, size/time limits. */
function cloudroomCall(array $link, string $method, string $path, ?array $json = null): array {
    $check = cloudroomCheckUrl($link['url']);
    if (!is_array($check)) return ['status' => 0, 'data' => ['error' => $check, 'code' => 'unsafe_url']];
    $out = ''; $tooBig = false;
    $ch = curl_init($check['url'] . $path);
    $headers = ['Authorization: Bearer ' . $link['token'], 'Accept: application/json'];
    if (!empty($link['cookie'])) $headers[] = 'Cookie: ' . $link['cookie'];   // the server gateway's session (private servers)
    if ($json !== null) $headers[] = 'Content-Type: application/json';
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 6, CURLOPT_TIMEOUT => 25, CURLOPT_RESOLVE => [$check['host'] . ':' . $check['port'] . ':' . $check['ip']],
        CURLOPT_WRITEFUNCTION => function ($c, $chunk) use (&$out, &$tooBig) { $out .= $chunk; if (strlen($out) > CLOUDROOM_MAX_RESPONSE) { $tooBig = true; return 0; } return strlen($chunk); }]);
    if ($json !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, (string)json_encode($json, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    curl_exec($ch);
    $errno = curl_errno($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    if ($tooBig) return ['status' => 502, 'data' => ['error' => 'La respuesta del core es demasiado grande.', 'code' => 'too_large']];
    if ($errno) return ['status' => 0, 'data' => ['error' => 'No se pudo conectar con tu core de Cloudroom. Comprueba que esté encendido y accesible por https.', 'code' => 'unreachable']];
    $data = json_decode($out, true);
    return ['status' => $status, 'data' => is_array($data) ? $data : ['error' => 'Respuesta no válida del core.', 'code' => 'bad_response']];
}

function cloudroomRequestId(): string { return 'hc' . bin2hex(random_bytes(10)); }
function cloudroomSessionOk(string $id): bool { return (bool)preg_match('/^cr_[A-Za-z0-9_-]{1,96}$/', $id); }
