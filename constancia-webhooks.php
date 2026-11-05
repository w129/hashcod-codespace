<?php
declare(strict_types=1);
/**
 * Signed webhooks for integrators: when a constancia is issued or revoked, every active webhook receives
 *   POST <url>   Content-Type: application/json
 *   X-Hashcod-Event: constancia.issued | constancia.revoked | ping
 *   X-Hashcod-Delivery: <uuid>      X-Hashcod-Timestamp: <unix seconds>
 *   X-Hashcod-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>
 * The body carries no holder data: number, status, fingerprint, time stamp and the public verification URL.
 *
 * SSRF: only https URLs on port 443 whose host resolves exclusively to public addresses; the connection is pinned to
 * the address that was checked (CURLOPT_RESOLVE), redirects are never followed, the answer is not read beyond 4 KB.
 * Secrets are random, shown once to the administrator and stored encrypted (secretsEncrypt, AES-256-GCM).
 * Deliveries are queued in the constancia database and retried with growing waits (1 min … 6 h, 6 attempts).
 */
require_once __DIR__ . '/constancia-lib.php';

const CONSTANCIA_WEBHOOK_EVENTS = ['constancia.issued', 'constancia.revoked'];
const CONSTANCIA_WEBHOOK_BACKOFF = [60, 300, 1800, 7200, 21600];   // waits after attempts 1..5; the 6th failure is final
const CONSTANCIA_WEBHOOK_MAX = 20;

function constanciaWebhookSchema(PDO $pdo): void {
    static $done = [];
    $key = spl_object_id($pdo);
    if (isset($done[$key])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS webhooks (id TEXT PRIMARY KEY, url TEXT NOT NULL, secret_enc TEXT NOT NULL, events TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1, created_at BIGINT NOT NULL)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS webhook_deliveries (id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL, event TEXT NOT NULL, payload TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, next_at BIGINT NOT NULL, state TEXT NOT NULL DEFAULT \'pending\', last_status INTEGER, last_error TEXT,
        created_at BIGINT NOT NULL, delivered_at BIGINT)');
    $done[$key] = true;
}

/** Test-only escape hatch for a local receiver (never in production: needs APP_ENV=test too). */
function constanciaWebhookTestHttp(): bool {
    return getenv('HASHCOD_WEBHOOK_ALLOW_TEST_HTTP') === '1' && getenv('APP_ENV') === 'test';
}

function constanciaWebhookPublicIp(string $ip): bool {
    return filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false
        && !preg_match('/^(0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|169\.254\.|198\.1[89]\.|fe80:|fc|fd|::ffff:|64:ff9b:)/i', $ip);
}

/**
 * Validates a webhook URL and resolves it. Returns ['url', 'host', 'port', 'ip'] or throws InvalidArgumentException
 * with a message for the administrator.
 */
function constanciaWebhookTarget(string $url): array {
    $url = trim($url);
    if (strlen($url) > 500 || !filter_var($url, FILTER_VALIDATE_URL)) throw new InvalidArgumentException('URL no válida.');
    $p = parse_url($url);
    $scheme = strtolower((string)($p['scheme'] ?? '')); $host = strtolower((string)($p['host'] ?? ''));
    if (isset($p['user']) || isset($p['pass'])) throw new InvalidArgumentException('La URL no puede llevar usuario ni contraseña.');
    $test = constanciaWebhookTestHttp() && $scheme === 'http' && $host === '127.0.0.1';
    if ($scheme !== 'https' && !$test) throw new InvalidArgumentException('Solo se permiten URL https://.');
    $port = (int)($p['port'] ?? ($scheme === 'https' ? 443 : 80));
    if (!$test && $port !== 443) throw new InvalidArgumentException('Solo se permite el puerto 443.');
    if ($test) return ['url' => $url, 'host' => $host, 'port' => $port, 'ip' => '127.0.0.1'];
    if (filter_var($host, FILTER_VALIDATE_IP)) throw new InvalidArgumentException('Usa un nombre de dominio, no una IP.');
    if ($host === 'localhost' || str_ends_with($host, '.localhost') || str_ends_with($host, '.internal') || str_ends_with($host, '.local') || !str_contains($host, '.')) {
        throw new InvalidArgumentException('Ese dominio no es público.');
    }
    $ips = [];
    foreach ((array)@dns_get_record($host, DNS_A | DNS_AAAA) as $r) { if (!empty($r['ip'])) $ips[] = $r['ip']; if (!empty($r['ipv6'])) $ips[] = $r['ipv6']; }
    if (!$ips) throw new InvalidArgumentException('No se pudo resolver el dominio.');
    foreach ($ips as $ip) if (!constanciaWebhookPublicIp($ip)) throw new InvalidArgumentException('El dominio apunta a una red interna: no se permite.');
    return ['url' => $url, 'host' => $host, 'port' => $port, 'ip' => $ips[0]];
}

function constanciaWebhookSign(string $secret, int $timestamp, string $body): string {
    return 'sha256=' . hash_hmac('sha256', $timestamp . '.' . $body, $secret);
}

function constanciaWebhookList(PDO $pdo): array {
    constanciaWebhookSchema($pdo);
    $hooks = $pdo->query('SELECT id, url, events, active, created_at FROM webhooks ORDER BY created_at')->fetchAll(PDO::FETCH_ASSOC);
    $recent = $pdo->query('SELECT id, webhook_id, event, attempts, state, last_status, last_error, created_at, delivered_at, next_at FROM webhook_deliveries ORDER BY created_at DESC LIMIT 100')->fetchAll(PDO::FETCH_ASSOC);
    return array_map(function ($h) use ($recent) {
        return ['id' => $h['id'], 'url' => $h['url'], 'events' => json_decode((string)$h['events'], true) ?: [], 'active' => (bool)$h['active'], 'createdAt' => (int)$h['created_at'],
            'deliveries' => array_values(array_map(fn($d) => ['id' => $d['id'], 'event' => $d['event'], 'attempts' => (int)$d['attempts'], 'state' => $d['state'],
                'lastStatus' => $d['last_status'] === null ? null : (int)$d['last_status'], 'lastError' => $d['last_error'], 'createdAt' => (int)$d['created_at'],
                'deliveredAt' => $d['delivered_at'] === null ? null : (int)$d['delivered_at'], 'nextAt' => (int)$d['next_at']],
                array_slice(array_filter($recent, fn($d) => $d['webhook_id'] === $h['id']), 0, 10)))];
    }, $hooks);
}

/** Registers a webhook; returns [record, secret] — the secret is shown once and only stored encrypted. */
function constanciaWebhookCreate(PDO $pdo, string $url, array $events): array {
    constanciaWebhookSchema($pdo);
    $target = constanciaWebhookTarget($url);
    $events = array_values(array_intersect(CONSTANCIA_WEBHOOK_EVENTS, $events));
    if (!$events) throw new InvalidArgumentException('Elige al menos un evento.');
    if ((int)$pdo->query('SELECT COUNT(*) FROM webhooks')->fetchColumn() >= CONSTANCIA_WEBHOOK_MAX) throw new InvalidArgumentException('Máximo ' . CONSTANCIA_WEBHOOK_MAX . ' webhooks.');
    $secret = 'whsec_' . bin2hex(random_bytes(24));
    $id = constanciaUuid4();
    $pdo->prepare('INSERT INTO webhooks (id, url, secret_enc, events, active, created_at) VALUES (?,?,?,?,1,?)')
        ->execute([$id, $target['url'], secretsEncrypt($secret), json_encode($events), time()]);
    return [['id' => $id, 'url' => $target['url'], 'events' => $events], $secret];
}

function constanciaWebhookDelete(PDO $pdo, string $id): bool {
    constanciaWebhookSchema($pdo);
    $st = $pdo->prepare('DELETE FROM webhooks WHERE id = ?'); $st->execute([$id]);
    $pdo->prepare("UPDATE webhook_deliveries SET state = 'cancelled' WHERE webhook_id = ? AND state = 'pending'")->execute([$id]);
    return $st->rowCount() > 0;
}

/** Queues one delivery per active webhook subscribed to $event (or to the given webhook for a ping). */
function constanciaWebhookEnqueue(PDO $pdo, string $event, array $data, ?string $onlyWebhook = null): int {
    constanciaWebhookSchema($pdo);
    $count = 0;
    foreach ($pdo->query('SELECT id, events FROM webhooks WHERE active = 1')->fetchAll(PDO::FETCH_ASSOC) as $h) {
        if ($onlyWebhook !== null ? $h['id'] !== $onlyWebhook : !in_array($event, json_decode((string)$h['events'], true) ?: [], true)) continue;
        $id = constanciaUuid4();
        $payload = json_encode(['id' => $id, 'event' => $event, 'createdAt' => gmdate('Y-m-d\TH:i:s\Z'), 'data' => $data], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $pdo->prepare("INSERT INTO webhook_deliveries (id, webhook_id, event, payload, attempts, next_at, state, created_at) VALUES (?,?,?,?,0,?,'pending',?)")
            ->execute([$id, $h['id'], $event, $payload, time(), time()]);
        $count++;
    }
    return $count;
}

/** One HTTP attempt. Returns [ok, status, error]. */
function constanciaWebhookSend(string $url, string $secret, string $event, string $deliveryId, string $body): array {
    try { $target = constanciaWebhookTarget($url); } catch (InvalidArgumentException $e) { return [false, null, $e->getMessage()]; }
    $ts = time();
    $ch = curl_init($target['url']);
    $opts = [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 10, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | (constanciaWebhookTestHttp() ? CURLPROTO_HTTP : 0),
        CURLOPT_RESOLVE => [$target['host'] . ':' . $target['port'] . ':' . (str_contains($target['ip'], ':') ? '[' . $target['ip'] . ']' : $target['ip'])],
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'User-Agent: Hashcod-Webhooks/1', 'X-Hashcod-Event: ' . $event, 'X-Hashcod-Delivery: ' . $deliveryId,
            'X-Hashcod-Timestamp: ' . $ts, 'X-Hashcod-Signature: ' . constanciaWebhookSign($secret, $ts, $body)],
        CURLOPT_BUFFERSIZE => 4096, CURLOPT_NOPROGRESS => false,
        CURLOPT_PROGRESSFUNCTION => fn($c, $dlTotal, $dl) => $dl > 4096 ? 1 : 0];
    curl_setopt_array($ch, $opts);
    curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE); $err = curl_error($ch);
    curl_close($ch);
    if ($status >= 200 && $status < 300) return [true, $status, null];
    return [false, $status ?: null, $status ? 'HTTP ' . $status : ($err !== '' ? mb_substr($err, 0, 200) : 'sin respuesta')];
}

/** Delivers what is due (bounded). Safe to call from cron, after responses and from the admin view. */
function constanciaWebhookDeliverDue(PDO $pdo, int $limit = 20): array {
    constanciaWebhookSchema($pdo);
    $st = $pdo->prepare("SELECT d.id, d.webhook_id, d.event, d.payload, d.attempts, d.next_at, w.url, w.secret_enc FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
        WHERE d.state = 'pending' AND d.next_at <= ? ORDER BY d.next_at LIMIT " . max(1, min(100, $limit)));
    $st->execute([time()]);
    $summary = ['delivered' => 0, 'retrying' => 0, 'failed' => 0];
    $claim = $pdo->prepare("UPDATE webhook_deliveries SET next_at = ? WHERE id = ? AND state = 'pending' AND next_at = ?");
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $d) {
        // Atomic claim: the after-response run, the admin view and cron may overlap; only one of them sends it.
        $claim->execute([time() + 120, $d['id'], $d['next_at']]);
        if ($claim->rowCount() !== 1) continue;
        $secret = secretsDecrypt((string)$d['secret_enc']);
        [$ok, $status, $error] = $secret === '' ? [false, null, 'secreto ilegible'] : constanciaWebhookSend($d['url'], $secret, $d['event'], $d['id'], $d['payload']);
        $attempts = (int)$d['attempts'] + 1;
        if ($ok) {
            $pdo->prepare("UPDATE webhook_deliveries SET attempts=?, state='delivered', last_status=?, last_error=NULL, delivered_at=? WHERE id=?")->execute([$attempts, $status, time(), $d['id']]);
            $summary['delivered']++;
        } elseif ($attempts > count(CONSTANCIA_WEBHOOK_BACKOFF)) {
            $pdo->prepare("UPDATE webhook_deliveries SET attempts=?, state='failed', last_status=?, last_error=? WHERE id=?")->execute([$attempts, $status, $error, $d['id']]);
            $summary['failed']++;
        } else {
            $pdo->prepare('UPDATE webhook_deliveries SET attempts=?, last_status=?, last_error=?, next_at=? WHERE id=?')
                ->execute([$attempts, $status, $error, time() + CONSTANCIA_WEBHOOK_BACKOFF[$attempts - 1], $d['id']]);
            $summary['retrying']++;
        }
    }
    return $summary;
}

/** Event hook used by sealing and revocation: queue, then deliver after the response (inline under the CLI). */
function constanciaWebhookNotify(string $event, string $number): void {
    try {
        $pdo = constanciaDb();
        $st = $pdo->prepare('SELECT number, status, fingerprint, tsa_gen_time, visibility, revoked_at FROM constancias WHERE number = ?');
        $st->execute([$number]);
        $row = $st->fetch(PDO::FETCH_ASSOC);
        if (!$row) return;
        $data = ['number' => $row['number'], 'status' => $row['status'], 'fingerprint' => $row['fingerprint'], 'genTimeUtc' => $row['tsa_gen_time'],
            'visibility' => $row['visibility'], 'revokedAt' => $row['revoked_at'], 'verifyUrl' => constanciaVerifyUrl($row['number'])];
        if (!constanciaWebhookEnqueue($pdo, $event, $data)) return;
        $run = fn() => constanciaWebhookDeliverDue(constanciaDb());
        if (PHP_SAPI === 'cli') { $run(); return; }
        if (!function_exists('hashcodAfter')) require_once __DIR__ . '/backend-runtime.php';
        hashcodAfter($run);
    } catch (Throwable $e) { error_log('constancia webhooks: ' . $e->getMessage()); }   // never blocks issuing or revoking
}
