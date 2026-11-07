<?php
declare(strict_types=1);
/**
 * Mailflare (github.com/hieunc229/mailflare, AGPL-3.0) as the platform's mail: the UNMODIFIED upstream app runs as its own
 * service (mailflare-service/, https://mail.hashcodcodespace.dev) and receives every message for @hashcodcodespace.dev
 * through Cloudflare Email Routing (its relay Worker). The platform only:
 *  - reports whether that service is up (GET <url>/api/setup/status);
 *  - opens it (Mailflare forbids being framed by another origin, X-Frame-Options SAMEORIGIN, so it opens in its own tab);
 *  - creates the signed-in account's own mailbox <usuario>@<domain> through Mailflare's admin API (POST /api/v1/accounts with
 *    an admin API key, scopes accounts + domains). Mailflare allows that with a Pro/Team license only; without one the API
 *    answers 403 and the tool says so. The password goes straight to Mailflare and is never stored or logged here.
 * Config (Railway variables): MAILFLARE_URL (https; default https://mail.hashcodcodespace.dev), MAILFLARE_DOMAIN (default
 * hashcodcodespace.dev), MAILFLARE_ADMIN_KEY (secret, optional). Storage: table mailflare_accounts in the constancias database.
 */
require_once __DIR__ . '/constancia-lib.php';

const MAILFLARE_RESERVED = ['admin', 'administrator', 'root', 'postmaster', 'hostmaster', 'webmaster', 'abuse', 'security', 'noreply', 'no-reply',
    'mailer-daemon', 'support', 'soporte', 'info', 'contacto', 'ventas', 'sales', 'billing', 'facturacion', 'legal', 'privacy', 'privacidad',
    'hashcod', 'diktatcart', 'emil', 'staff', 'team', 'equipo', 'help', 'ayuda', 'dmarc', 'mail', 'www'];

function mailflareUrl(): string {
    $url = rtrim(trim((string)(getenv('MAILFLARE_URL') ?: 'https://mail.hashcodcodespace.dev')), '/');
    return preg_match('#^https://[a-z0-9.-]+(:\d{1,5})?$#i', $url) ? $url : '';
}
function mailflareDomain(): string {
    $d = strtolower(trim((string)(getenv('MAILFLARE_DOMAIN') ?: 'hashcodcodespace.dev')));
    return preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/', $d) ? $d : 'hashcodcodespace.dev';
}
function mailflareKey(): string { return trim((string)getenv('MAILFLARE_ADMIN_KEY')); }

function mailflareSchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS mailflare_accounts (uid TEXT PRIMARY KEY, address TEXT NOT NULL UNIQUE, account_id TEXT, created_at BIGINT NOT NULL)');
    $done[spl_object_id($pdo)] = true;
}
function mailflareAccountGet(PDO $pdo, string $uid): ?array {
    mailflareSchema($pdo);
    $st = $pdo->prepare('SELECT address, created_at FROM mailflare_accounts WHERE uid = ?');
    $st->execute([$uid]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}
function mailflareAccountSave(PDO $pdo, string $uid, string $address, string $accountId): void {
    mailflareSchema($pdo);
    $pdo->prepare('INSERT INTO mailflare_accounts (uid, address, account_id, created_at) VALUES (?, ?, ?, ?)')->execute([$uid, $address, $accountId, time()]);
}

/** A mailbox name: 3-30 of a-z 0-9 . _ -, starting and ending with a letter or digit, no reserved or role names. Returns it or an error. */
function mailflareCheckUsername(string $name) {
    $name = strtolower(trim($name));
    if (!preg_match('/^[a-z0-9](?:[a-z0-9._-]{1,28})[a-z0-9]$/', $name) || preg_match('/[._-]{2}/', $name))
        return 'Usa de 3 a 30 letras minúsculas, números, punto, guion o guion bajo (empieza y termina con letra o número).';
    if (in_array($name, MAILFLARE_RESERVED, true)) return 'Ese nombre está reservado. Elige otro.';
    return $name;
}

/** Calls the Mailflare service: https only, no redirects, small time limits. Returns ['status', 'data']. */
function mailflareCall(string $method, string $path, ?array $json = null, bool $auth = true): array {
    $base = mailflareUrl();
    if ($base === '') return ['status' => 0, 'data' => ['error' => 'MAILFLARE_URL no es una dirección https válida.']];
    $headers = ['Accept: application/json'];
    if ($auth) $headers[] = 'Authorization: Bearer ' . mailflareKey();
    if ($json !== null) $headers[] = 'Content-Type: application/json';
    $ch = curl_init($base . $path);
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 20, CURLOPT_MAXFILESIZE => 1048576]);
    if ($json !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, (string)json_encode($json, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    $out = curl_exec($ch);
    $errno = curl_errno($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    if ($errno || !is_string($out)) return ['status' => 0, 'data' => ['error' => 'El servicio de correo no responde.']];
    $data = json_decode($out, true);
    return ['status' => $status, 'data' => is_array($data) ? $data : []];
}

/** online: the service answers; provisioning: ready | needs_key | license_required | unavailable. */
function mailflareStatus(): array {
    $online = mailflareCall('GET', '/api/setup/status', null, false)['status'] === 200;
    if (!$online) return ['online' => false, 'provisioning' => 'unavailable'];
    if (mailflareKey() === '') return ['online' => true, 'provisioning' => 'needs_key'];
    $probe = mailflareCall('GET', '/api/v1/accounts');
    if ($probe['status'] === 403) return ['online' => true, 'provisioning' => 'license_required'];
    return ['online' => true, 'provisioning' => $probe['status'] === 200 ? 'ready' : 'needs_key'];
}

/** The id of the platform's domain inside Mailflare (GET /api/v1/domains, scope domains). */
function mailflareDomainId(): ?string {
    $r = mailflareCall('GET', '/api/v1/domains');
    foreach ((array)($r['data']['domains'] ?? []) as $d) {
        if (is_array($d) && strtolower((string)($d['hostname'] ?? $d['name'] ?? '')) === mailflareDomain() && !empty($d['id'])) return (string)$d['id'];
    }
    return null;
}
