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

function cloudroomLinkGet(PDO $pdo, string $uid): ?array {
    cloudroomSchema($pdo);
    $st = $pdo->prepare('SELECT url, token_enc, updated_at FROM cloudroom_links WHERE uid = ?');
    $st->execute([$uid]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    if (!$row) return null;
    $token = secretsDecrypt((string)$row['token_enc']);
    return $token === '' ? null : ['url' => (string)$row['url'], 'token' => $token, 'updatedAt' => (int)$row['updated_at']];
}

function cloudroomLinkSave(PDO $pdo, string $uid, string $url, string $token): void {
    cloudroomSchema($pdo);
    $enc = secretsEncrypt($token);
    if ($enc === '' || !str_starts_with($enc, 'l8e1:')) throw new RuntimeException('cloudroom_encrypt');   // never store a token in clear
    $pdo->prepare('DELETE FROM cloudroom_links WHERE uid = ?')->execute([$uid]);
    $pdo->prepare('INSERT INTO cloudroom_links (uid, url, token_enc, updated_at) VALUES (?, ?, ?, ?)')->execute([$uid, $url, $enc, time()]);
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
