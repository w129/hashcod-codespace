<?php
declare(strict_types=1);
/**
 * Avisos de OpencriptG (docs/OPENCRIPTG_AVISOS.md) con Apprise (github.com/caronc/apprise, BSD-2-Clause, en su propio venv; lo llama
 * scripts/apprise_send.py). Un mismo aviso puede ir a Telegram, Discord, Slack, Teams, WhatsApp, Pushover, ntfy, Matrix, correo, un
 * webhook… según los destinos que configure el administrador en OpencriptG › Avisos.
 *
 * - Solo destinos cifrados (HTTPS o correo con TLS): el esquema tiene que estar en NOTIFY_SECURE y no puede pedir verify=no. Se rechazan
 *   los que van por HTTP plano (json://, ntfy://, mailto://…).
 * - La dirección de cada destino lleva tokens o contraseñas: se guarda cifrada (AES-256-GCM, clave derivada de la clave de datos de la
 *   plataforma) en el almacén compartido y nunca se devuelve: el panel solo ve su nombre, el servicio y una huella.
 * - Los avisos no llevan secretos: enlaces, números de constancia, nombres de archivo; nunca el valor de un código, una clave o una firma.
 * - Avisos automáticos (NOTIFY_EVENTS): cada destino elige cuáles recibe. Las alertas repetidas (una copia que sigue fallando, la consigna
 *   caída) se envían una vez por periodo, no en cada intento.
 */

require_once __DIR__ . '/secrets.php';
require_once __DIR__ . '/shared-kv.php';

const NOTIFY_NS = 'notify';
const NOTIFY_MAX_DESTINATIONS = 30;
const NOTIFY_LOG_MAX = 200;
const NOTIFY_SECURE = ['tgram', 'discord', 'slack', 'msteams', 'pover', 'pbul', 'twilio', 'whatsapp',
    'jsons', 'xmls', 'forms', 'ntfys', 'gotifys', 'matrixs', 'mmosts', 'rockets', 'signals', 'mailtos'];
const NOTIFY_SERVICE = ['tgram' => 'Telegram', 'discord' => 'Discord', 'slack' => 'Slack', 'msteams' => 'Microsoft Teams', 'pover' => 'Pushover',
    'pbul' => 'Pushbullet', 'twilio' => 'SMS (Twilio)', 'whatsapp' => 'WhatsApp', 'jsons' => 'Webhook JSON', 'xmls' => 'Webhook XML', 'forms' => 'Webhook (formulario)',
    'ntfys' => 'ntfy', 'gotifys' => 'Gotify', 'matrixs' => 'Matrix', 'mmosts' => 'Mattermost', 'rockets' => 'Rocket.Chat', 'signals' => 'Signal', 'mailtos' => 'Correo (TLS)'];
const NOTIFY_EVENTS = [
    'consigna.qr' => 'QR de la Consigna (cuando lo envías)',
    'psot.issued' => 'Constancia PSOT emitida',
    'backup.failed' => 'Falló una copia de seguridad (Consigna u OpencriptG)',
    'consigna.down' => 'La Consigna (FileCodeBox) no responde',
    'restore.done' => 'Se restauraron datos al arrancar',
];

function notifyKey(): string { return hash_hmac('sha256', 'notify|destinations|v1', secretsDataKey(), true); }
function notifyEncrypt(string $plain): string {
    $iv = random_bytes(12); $tag = '';
    $ct = openssl_encrypt($plain, 'aes-256-gcm', notifyKey(), OPENSSL_RAW_DATA, $iv, $tag, 'HCNT1', 16);
    if ($ct === false) throw new RuntimeException('no se pudo cifrar');
    return base64_encode($iv . $tag . $ct);
}
function notifyDecrypt(string $b64): ?string {
    $raw = base64_decode($b64, true);
    if ($raw === false || strlen($raw) < 29) return null;
    $p = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', notifyKey(), OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16), 'HCNT1');
    return $p === false ? null : $p;
}

/** '' si la dirección sirve (destino cifrado y bien formado); si no, el motivo. */
function notifyUrlProblem(string $url): string {
    if ($url === '' || strlen($url) > 2000 || preg_match('/\s/', $url)) return 'Escribe la dirección del destino (sin espacios).';
    $scheme = strtolower(strstr($url, '://', true) ?: '');
    if (!in_array($scheme, NOTIFY_SECURE, true)) {
        $hint = in_array($scheme, ['json', 'xml', 'form', 'ntfy', 'gotify', 'matrix', 'mmost', 'rocket', 'signal', 'mailto'], true) ? " Usa «{$scheme}s://»: «{$scheme}://» va sin cifrar." : '';
        return 'Solo se admiten destinos cifrados (HTTPS o correo con TLS).' . $hint;
    }
    if (preg_match('/[?&]verify=(no|false|0|off)\b/i', $url)) return 'No se admite desactivar la verificación del certificado (verify=no).';
    if (notifyHostIsInternal($scheme, $url)) return 'Ese destino apunta a la red interna del servidor: usa una dirección pública.';
    return '';
}

/** Servicios autoalojados: su dirección lleva un servidor elegido por quien la escribe (en los demás, el servidor es fijo). */
const NOTIFY_HOSTED = ['jsons', 'xmls', 'forms', 'ntfys', 'gotifys', 'matrixs', 'mmosts', 'rockets', 'signals', 'mailtos'];

/** El servidor de la dirección (sin usuario, contraseña ni puerto), o '' si no lleva uno. */
function notifyUrlHost(string $url): string {
    $rest = (string)substr($url, (int)strpos($url, '://') + 3);
    $auth = (string)preg_split('#[/?\#]#', $rest, 2)[0];
    $hostPort = ($at = strrpos($auth, '@')) !== false ? substr($auth, $at + 1) : $auth;
    if (preg_match('/^\[([0-9a-f:.]+)\](:\d+)?$/i', $hostPort, $m)) return strtolower($m[1]);
    return strtolower((string)preg_replace('/:\d*$/', '', $hostPort));
}
function notifyIpIsInternal(string $ip): bool {
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) return true;   // privada, local, reservada
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false) {
        $n = ip2long($ip);
        foreach ([['100.64.0.0', 10], ['192.0.0.0', 24], ['198.18.0.0', 15], ['224.0.0.0', 4]] as [$net, $bits])
            if (($n & (-1 << (32 - $bits))) === (ip2long($net) & (-1 << (32 - $bits)))) return true;
    }
    return false;
}
/**
 * Sin SSRF: un destino autoalojado no puede ser la red interna (FileCodeBox, metadatos de la nube, la red privada de Railway, la
 * propia máquina), ni por IP ni por un nombre que resuelva a ella. Apprise lo vuelve a comprobar al enviar (scripts/apprise_send.py).
 * HASHCOD_NOTIFY_ALLOW_PRIVATE=1 lo permite (pruebas, o un webhook interno a propósito).
 */
function notifyHostIsInternal(string $scheme, string $url): bool {
    if (!in_array($scheme, NOTIFY_HOSTED, true) || getenv('HASHCOD_NOTIFY_ALLOW_PRIVATE') === '1') return false;
    $host = rtrim(notifyUrlHost($url), '.');
    if ($host === '') return true;
    if (filter_var($host, FILTER_VALIDATE_IP) !== false) return notifyIpIsInternal($host);
    if ($host === 'localhost' || preg_match('/\.(localhost|local|internal|lan|home|intranet|corp)$/', $host) || !str_contains($host, '.')) return true;
    $ips = [];
    foreach ((@dns_get_record($host, DNS_A | DNS_AAAA) ?: []) as $r) $ips[] = (string)($r['ip'] ?? $r['ipv6'] ?? '');
    foreach (array_filter($ips) as $ip) if (notifyIpIsInternal($ip)) return true;
    return false;   // un nombre que hoy no resuelve no se bloquea aquí: si al enviar resuelve a la red interna, Apprise no lo envía
}

/* ---------- almacenamiento ---------- */

function notifyFile(string $name): string { return __DIR__ . '/data_storage/notify/' . $name . '.json'; }
function notifyLoad(string $key): array {
    $raw = sharedKvEnabled() ? sharedKvGet(NOTIFY_NS, $key) : (is_readable(notifyFile($key)) ? (string)file_get_contents(notifyFile($key)) : null);
    $v = $raw ? json_decode($raw, true) : [];
    return is_array($v) ? $v : [];
}
function notifyUpdate(string $key, callable $fn): void {
    if (sharedKvEnabled()) {
        sharedKvUpdate(NOTIFY_NS, $key, function (?string $cur) use ($fn) {
            return ['write', json_encode($fn($cur ? (json_decode($cur, true) ?: []) : []), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)];
        }, true);
        return;
    }
    $f = notifyFile($key); @mkdir(dirname($f), 0700, true);
    $h = fopen($f, 'c+'); flock($h, LOCK_EX);
    $v = $fn(json_decode((string)stream_get_contents($h), true) ?: []);
    ftruncate($h, 0); rewind($h); fwrite($h, json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)); fflush($h); flock($h, LOCK_UN); fclose($h);
}

/** Lo que ve el panel de un destino: nunca su dirección. */
function notifyPublic(array $d): array {
    return ['id' => $d['id'], 'name' => $d['name'], 'service' => NOTIFY_SERVICE[$d['scheme']] ?? $d['scheme'], 'scheme' => $d['scheme'], 'fingerprint' => $d['fingerprint'],
        'events' => array_values($d['events'] ?? []), 'created' => $d['created'] ?? '', 'lastAt' => $d['lastAt'] ?? '', 'lastOk' => $d['lastOk'] ?? null, 'lastError' => $d['lastError'] ?? ''];
}
function notifyDestinations(): array { return array_values(array_filter(notifyLoad('destinations'), 'is_array')); }
function notifyCleanEvents($events): array { return array_values(array_intersect(array_keys(NOTIFY_EVENTS), is_array($events) ? array_map('strval', $events) : [])); }

/** @return array{0:?array,1:string} [destino público, error] */
function notifyAdd(string $name, string $url, $events): array {
    $url = trim($url);
    if (($problem = notifyUrlProblem($url)) !== '') return [null, $problem];
    $name = mb_substr(trim(preg_replace('/[\x00-\x1f\x7f]/u', ' ', $name) ?? ''), 0, 60);
    $scheme = strtolower((string)strstr($url, '://', true));
    if ($name === '') $name = NOTIFY_SERVICE[$scheme] ?? $scheme;
    $fp = substr(hash_hmac('sha256', $url, notifyKey()), 0, 8);
    $d = ['id' => bin2hex(random_bytes(8)), 'name' => $name, 'scheme' => $scheme, 'fingerprint' => $fp, 'enc' => notifyEncrypt($url),
        'events' => notifyCleanEvents($events), 'created' => gmdate('c')];
    $err = '';
    notifyUpdate('destinations', function (array $list) use ($d, $fp, &$err) {
        if (count($list) >= NOTIFY_MAX_DESTINATIONS) { $err = 'Hay demasiados destinos (máximo ' . NOTIFY_MAX_DESTINATIONS . ').'; return $list; }
        foreach ($list as $x) if (($x['fingerprint'] ?? '') === $fp) { $err = 'Ese destino ya está configurado («' . $x['name'] . '»).'; return $list; }
        $list[] = $d;
        return $list;
    });
    return $err !== '' ? [null, $err] : [notifyPublic($d), ''];
}
function notifySetEvents(string $id, $events): ?array {
    $out = null;
    notifyUpdate('destinations', function (array $list) use ($id, $events, &$out) {
        foreach ($list as $i => $d) if (($d['id'] ?? '') === $id) { $list[$i]['events'] = notifyCleanEvents($events); $out = notifyPublic($list[$i]); }
        return $list;
    });
    return $out;
}
function notifyDelete(string $id): bool {
    $found = false;
    notifyUpdate('destinations', function (array $list) use ($id, &$found) {
        return array_values(array_filter($list, function ($d) use ($id, &$found) { if (($d['id'] ?? '') === $id) { $found = true; return false; } return true; }));
    });
    return $found;
}
function notifyLog(): array { return array_reverse(notifyLoad('log')); }

/* ---------- envío ---------- */

function notifyPython(): string { $p = trim((string)getenv('HASHCOD_APPRISE_PYTHON')); return $p !== '' ? $p : '/opt/l8-apprise-py/bin/python'; }
function notifyAvailable(): bool { return is_executable(notifyPython()); }

/** Llama a Apprise (scripts/apprise_send.py) por la entrada estándar. @return array<int, array{ok:bool,error:string}> */
function notifyRun(array $urls, string $title, string $body, array $attach = []): array {
    if (!$urls) return [];
    if (!notifyAvailable()) return array_fill(0, count($urls), ['ok' => false, 'error' => 'Apprise no está instalado en este servidor.']);
    $env = ['PATH' => getenv('PATH') ?: '/usr/bin:/bin', 'HOME' => sys_get_temp_dir(), 'PYTHONDONTWRITEBYTECODE' => '1'];
    foreach (['HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy', 'REQUESTS_CA_BUNDLE', 'SSL_CERT_FILE', 'HASHCOD_NOTIFY_ALLOW_PRIVATE'] as $k) if (($v = getenv($k)) !== false && $v !== '') $env[$k] = $v;
    $proc = proc_open([notifyPython(), '-I', __DIR__ . '/scripts/apprise_send.py'], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, sys_get_temp_dir(), $env);
    if (!is_resource($proc)) return array_fill(0, count($urls), ['ok' => false, 'error' => 'No se pudo iniciar Apprise.']);
    fwrite($pipes[0], json_encode(['urls' => array_values($urls), 'title' => $title, 'body' => $body, 'attach' => $attach], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    fclose($pipes[0]);
    stream_set_blocking($pipes[1], false); stream_set_blocking($pipes[2], false);
    $out = ''; $deadline = time() + 90;
    while (time() < $deadline) {
        $out .= (string)stream_get_contents($pipes[1]); stream_get_contents($pipes[2]);
        $st = proc_get_status($proc);
        if (!$st['running']) { $out .= (string)stream_get_contents($pipes[1]); break; }
        usleep(50000);
    }
    $st = proc_get_status($proc);
    if ($st['running']) proc_terminate($proc);
    fclose($pipes[1]); fclose($pipes[2]); proc_close($proc);
    $res = json_decode($out, true)['results'] ?? null;
    if (!is_array($res) || count($res) !== count($urls)) return array_fill(0, count($urls), ['ok' => false, 'error' => 'Apprise no respondió a tiempo.']);
    return array_map(fn($r) => ['ok' => !empty($r['ok']), 'error' => (string)($r['error'] ?? '')], $res);
}

/** Envía a los destinos dados (ids) y anota el resultado en cada uno y en el registro. @return array{sent:int,failed:int,results:array} */
function notifySend(array $ids, string $event, string $title, string $body, array $attach = []): array {
    $dests = array_values(array_filter(notifyDestinations(), fn($d) => in_array($d['id'] ?? '', $ids, true)));
    $urls = []; $sendable = []; $byId = [];
    foreach ($dests as $d) {
        $u = notifyDecrypt((string)($d['enc'] ?? ''));
        if ($u === null) { $byId[$d['id']] = ['ok' => false, 'error' => 'No se pudo descifrar la dirección (¿cambió la clave de datos?): vuelve a añadir este destino.']; continue; }
        $urls[] = $u; $sendable[] = $d;
    }
    $res = notifyRun($urls, $title, $body, $attach);
    $now = gmdate('c'); $use = $dests;
    foreach ($sendable as $i => $d) $byId[$d['id']] = $res[$i] ?? ['ok' => false, 'error' => '—'];
    if ($byId) notifyUpdate('destinations', function (array $list) use ($byId, $now) {
        foreach ($list as $i => $d) if (isset($byId[$d['id'] ?? ''])) { $list[$i]['lastAt'] = $now; $list[$i]['lastOk'] = $byId[$d['id']]['ok']; $list[$i]['lastError'] = $byId[$d['id']]['error']; }
        return $list;
    });
    $sent = count(array_filter($byId, fn($r) => $r['ok']));
    $entry = ['at' => $now, 'event' => $event, 'title' => mb_substr($title, 0, 120), 'to' => array_map(fn($d) => $d['name'], $use), 'sent' => $sent, 'failed' => count($byId) - $sent];
    notifyUpdate('log', fn(array $log) => array_slice(array_merge($log, [$entry]), -NOTIFY_LOG_MAX));
    return ['sent' => $sent, 'failed' => count($byId) - $sent, 'results' => array_map(fn($d) => ['id' => $d['id'], 'name' => $d['name']] + $byId[$d['id']], $use)];
}

/**
 * Aviso automático: a los destinos suscritos a $event. Con $once, el mismo aviso no se repite antes de $onceSeconds (una copia que sigue
 * fallando avisa una vez, no cada minuto). Nunca lanza: un aviso que no sale no puede romper lo que lo provocó.
 */
function notifyEvent(string $event, string $title, string $body, array $attach = [], string $once = '', int $onceSeconds = 3600): array {
    try {
        $ids = array_map(fn($d) => $d['id'], array_filter(notifyDestinations(), fn($d) => in_array($event, (array)($d['events'] ?? []), true)));
        if (!$ids) return ['sent' => 0, 'failed' => 0, 'skipped' => 'sin destinos'];
        if ($once !== '') {
            if (sharedKvEnabled()) { if (!sharedKvInsertOnce(NOTIFY_NS, 'once:' . hash('sha256', $event . '|' . $once), '1', $onceSeconds)) return ['sent' => 0, 'failed' => 0, 'skipped' => 'repetido'];
            } else {
                $f = sys_get_temp_dir() . '/hashcod-notify-once-' . hash('sha256', $event . '|' . $once);
                if (is_file($f) && filemtime($f) > time() - $onceSeconds) return ['sent' => 0, 'failed' => 0, 'skipped' => 'repetido'];
                touch($f);
            }
        }
        return notifySend(array_values($ids), $event, $title, $body, $attach);
    } catch (Throwable $e) { error_log('[notify] ' . $event . ': ' . $e->getMessage()); return ['sent' => 0, 'failed' => 0, 'error' => $e->getMessage()]; }
}

/** El mismo aviso, después de responder la petición (no hace esperar a quien emite o guarda). */
function notifyEventLater(string $event, string $title, string $body, array $attach = [], string $once = '', int $onceSeconds = 3600): void {
    if (PHP_SAPI === 'cli') { notifyEvent($event, $title, $body, $attach, $once, $onceSeconds); return; }
    if (!function_exists('hashcodAfter')) require_once __DIR__ . '/backend-runtime.php';
    hashcodAfter(fn() => notifyEvent($event, $title, $body, $attach, $once, $onceSeconds));
}
