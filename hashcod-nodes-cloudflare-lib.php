<?php
declare(strict_types=1);
/**
 * Hashcod servers, phase 2: each server gets https://s<number>.<HASHCOD_NODES_DOMAIN> through Cloudflare Tunnel (free).
 *
 * The platform owns the tunnels (Cloudflare API, remotely-managed config): one named tunnel per server, a proxied CNAME
 * s<number> → <tunnel>.cfargotunnel.com, and an ingress that sends that hostname to the agent's gateway on the user's
 * machine (127.0.0.1:47616). The gateway — not the user's app — faces the internet: it enforces private/public and
 * strips cookies aimed at the platform's domain. Paused/suspended servers get an ingress that answers 503 at
 * Cloudflare's edge, so a suspension takes effect even if the user's agent keeps running.
 *
 * Config (Railway): CLOUDFLARE_API_TOKEN (Account › Cloudflare Tunnel › Edit, Zone › DNS › Edit on the zone),
 * CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_ZONE_ID, optional HASHCOD_NODES_DOMAIN (default hashcodcodespace.dev).
 * Without them the platform keeps working; servers just show "publicación https pendiente".
 */
require_once __DIR__ . '/hashcod-nodes-lib.php';
if (!function_exists('secretGet')) require_once __DIR__ . '/secrets.php';

const HNCF_GATEWAY = 'http://127.0.0.1:47616';

function hncfEnv(string $name): string {
    $v = function_exists('secretGet') ? (string)secretGet($name, '') : '';
    return trim($v !== '' ? $v : (string)(getenv($name) ?: ''));
}
function hncfDomain(): string {
    $d = strtolower(hncfEnv('HASHCOD_NODES_DOMAIN'));
    return preg_match('/^[a-z0-9-]+(\.[a-z0-9-]+)+$/', $d) ? $d : 'hashcodcodespace.dev';
}
function hncfReady(): bool { return hncfEnv('CLOUDFLARE_API_TOKEN') !== '' && preg_match('/^[a-f0-9]{32}$/', hncfEnv('CLOUDFLARE_ACCOUNT_ID')) && preg_match('/^[a-f0-9]{32}$/', hncfEnv('CLOUDFLARE_ZONE_ID')); }
function hncfHostname(array $node): string { return 's' . (int)$node['number'] . '.' . hncfDomain(); }
function hncfApiBase(): string {
    // Tests only may point the client at a local fake of the Cloudflare API.
    $test = getenv('APP_ENV') === 'test' ? (string)(getenv('HASHCOD_CLOUDFLARE_API_BASE') ?: '') : '';
    return $test !== '' && preg_match('#^http://127\.0\.0\.1:\d+$#', $test) ? $test : 'https://api.cloudflare.com/client/v4';
}

/** ['status'=>int, 'data'=>array|null]; never throws. */
function hncfCall(string $method, string $path, ?array $body = null): array {
    if (!function_exists('curl_init')) return ['status' => 0, 'data' => null];
    $ch = curl_init(hncfApiBase() . $path);
    $headers = ['Authorization: Bearer ' . hncfEnv('CLOUDFLARE_API_TOKEN'), 'Accept: application/json'];
    if ($body !== null) $headers[] = 'Content-Type: application/json';
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 6, CURLOPT_TIMEOUT => 15, CURLOPT_HTTPHEADER => $headers]);
    if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body, JSON_UNESCAPED_SLASHES));
    $raw = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $data = is_string($raw) ? json_decode($raw, true) : null;
    if ($status >= 400 || !is_array($data) || empty($data['success'])) error_log('[hnodes-cf] ' . $method . ' ' . preg_replace('#/[a-f0-9-]{32,36}#', '/…', $path) . ' → ' . $status);
    return ['status' => $status, 'data' => is_array($data) ? $data : null];
}
function hncfOk(array $r): bool { return $r['status'] >= 200 && $r['status'] < 300 && !empty($r['data']['success']); }

/** The ingress the tunnel should have for this server's state. */
function hncfIngress(array $node): array {
    $host = hncfHostname($node);
    $live = $node['status'] === 'active' && empty($node['_over_quota']);   // over the monthly traffic limit or outside the plan: 503 at the edge
    return ['config' => ['ingress' => [
        $live ? ['hostname' => $host, 'service' => HNCF_GATEWAY, 'originRequest' => ['httpHostHeader' => $host]] : ['hostname' => $host, 'service' => 'http_status:503'],
        ['service' => 'http_status:404'],
    ]]];
}

/**
 * Makes Cloudflare match the server record (create tunnel + DNS once, keep the ingress in step with the state).
 * Returns the updated node record (tunnel ids, access key, sync marker) — caller persists it. Never throws.
 */
function hncfSync(array $node): array {
    if (!hncfReady()) return $node;
    $account = hncfEnv('CLOUDFLARE_ACCOUNT_ID'); $zone = hncfEnv('CLOUDFLARE_ZONE_ID');
    if (empty($node['access_key'])) $node['access_key'] = bin2hex(random_bytes(32));
    if (empty($node['tunnel_id'])) {
        $r = hncfCall('POST', "/accounts/$account/cfd_tunnel", ['name' => 'hashcod-s' . (int)$node['number'] . '-' . $node['id'], 'config_src' => 'cloudflare']);
        if (!hncfOk($r) || !preg_match('/^[a-f0-9-]{36}$/', (string)($r['data']['result']['id'] ?? ''))) { $node['tunnel_error'] = 'create'; return $node; }
        $node['tunnel_id'] = $r['data']['result']['id'];
    }
    if (empty($node['dns_id'])) {
        $r = hncfCall('POST', "/zones/$zone/dns_records", ['type' => 'CNAME', 'name' => hncfHostname($node), 'content' => $node['tunnel_id'] . '.cfargotunnel.com', 'proxied' => true, 'comment' => 'Hashcod server #' . (int)$node['number']]);
        if (!hncfOk($r)) { $node['tunnel_error'] = 'dns'; return $node; }
        $node['dns_id'] = (string)$r['data']['result']['id'];
    }
    $want = hncfIngress($node);
    $mark = hash('sha256', json_encode($want));
    if (($node['tunnel_config'] ?? '') !== $mark) {
        $r = hncfCall('PUT', "/accounts/$account/cfd_tunnel/{$node['tunnel_id']}/configurations", $want);
        if (!hncfOk($r)) { $node['tunnel_error'] = 'config'; return $node; }
        $node['tunnel_config'] = $mark;
    }
    unset($node['tunnel_error']);
    return $node;
}

/** The connector token the agent runs cloudflared with (fetched on demand, never stored by the platform). */
function hncfConnectorToken(array $node): string {
    if (!hncfReady() || empty($node['tunnel_id'])) return '';
    $r = hncfCall('GET', '/accounts/' . hncfEnv('CLOUDFLARE_ACCOUNT_ID') . "/cfd_tunnel/{$node['tunnel_id']}/token");
    $token = hncfOk($r) ? $r['data']['result'] : '';
    return is_string($token) && strlen($token) > 20 && strlen($token) < 4096 ? $token : '';
}

/** Removes the DNS record and the tunnel of a deleted server (best effort; logged). */
function hncfRemove(array $node): void {
    if (!hncfReady()) return;
    $account = hncfEnv('CLOUDFLARE_ACCOUNT_ID');
    if (!empty($node['dns_id'])) hncfCall('DELETE', '/zones/' . hncfEnv('CLOUDFLARE_ZONE_ID') . "/dns_records/{$node['dns_id']}");
    if (!empty($node['tunnel_id'])) {
        hncfCall('DELETE', "/accounts/$account/cfd_tunnel/{$node['tunnel_id']}/connections");
        hncfCall('DELETE', "/accounts/$account/cfd_tunnel/{$node['tunnel_id']}");
    }
}

/** A short-lived link that lets the owner into their private server (verified by the gateway with the access key). */
function hncfEntryUrl(array $node, string $uid): string {
    if (empty($node['access_key'])) return '';
    $payload = rtrim(strtr(base64_encode((string)json_encode(['n' => (int)$node['number'], 'exp' => time() + 120, 'u' => substr(hash('sha256', $uid), 0, 16), 'r' => bin2hex(random_bytes(8))])), '+/', '-_'), '=');
    $sig = hash_hmac('sha256', $payload, hex2bin($node['access_key']));
    return 'https://' . hncfHostname($node) . '/__hashcod/enter?t=' . $payload . '.' . $sig;
}
