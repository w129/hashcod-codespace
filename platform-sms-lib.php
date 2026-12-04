<?php
declare(strict_types=1);
/**
 * Consulta por SMS con número propio (docs/USSD.md, «SMS»): un Android con un chip prepago y la app de código abierto
 * «SMS Gateway for Android» (capcom6/android-sms-gateway, Apache-2.0, docs.sms-gate.app) recibe el SMS del usuario y lo manda,
 * firmado, a POST /sms; respondemos con otro SMS por su servidor en la nube (api.sms-gate.app, o el propio en SMS_GATEWAY_URL).
 * El teléfono del usuario no necesita internet: cualquier teléfono que mande SMS. Mismo número vinculado, mismo PIN, mismo bloqueo
 * a los 5 fallos y mismos datos reales que el USSD (ussdRespond); solo cambia la entrada y la salida.
 *   SMS del usuario: «PIN opción» (p. ej. «4826 3»); solo el PIN devuelve las opciones; cualquier otra cosa, la ayuda.
 */
require_once __DIR__ . '/platform-ussd-lib.php';

const SMS_DEFAULT_GATEWAY = 'https://api.sms-gate.app/3rdparty/v1';

/** El remitente tal como lo da Android: «+18095551234», «18095551234» o «8095551234» (RD/NANP sin código). Cortos y alfanuméricos: null. */
function smsSender(mixed $raw): ?string {
    if (!is_string($raw)) return null;
    $d = preg_replace('/[\s().-]/', '', $raw) ?? '';
    if (preg_match('/^[2-9]\d{2}[2-9]\d{6}$/D', $d) === 1) $d = '+1' . $d;   // 10 dígitos: número de RD / NANP sin el 1
    return ussdPhone($d, true);
}

/** «4826 3», «4826*3», «4826,3», «4826» → el texto acumulado del USSD («4826*3»); cualquier otra cosa: null (ayuda). */
function smsToUssd(string $msg): ?string {
    $m = trim($msg);
    if (preg_match('/^(\d{4})(?:[\s*#.,;-]+(\d))?$/D', $m, $g) !== 1) return null;
    return $g[1] . (isset($g[2]) ? '*' . $g[2] : '');
}

function smsHelp(): string {
    return "Hashcod: envia tu PIN de 4 digitos, un espacio y la opcion:\n1 Limite y disponible\n2 Gasto del mes\n3 Resumen";
}

/** La respuesta en texto de SMS (sin «CON»/«END»). */
function smsRespond(string $phone, string $msg): string {
    $text = smsToUssd($msg);
    if ($text === null) {
        $r = ussdRespond($phone, '');   // no vinculado / bloqueado se dicen igual que en el USSD
        return str_starts_with($r, 'CON ') ? smsHelp() : 'Hashcod: ' . substr($r, 4);
    }
    $r = ussdRespond($phone, $text);
    if (str_starts_with($r, 'CON ')) return "Hashcod: PIN correcto. Envia tu PIN y la opcion:\n1 Limite y disponible\n2 Gasto del mes\n3 Resumen";
    return 'Hashcod: ' . substr($r, 4);
}

/** Firma de la app: X-Signature = hex(HMAC-SHA256(cuerpo crudo . X-Timestamp, clave)), X-Timestamp en segundos (±5 min). */
function smsSignatureOk(string $body, string $timestamp, string $signature, string $key, ?int $now = null): bool {
    if ($key === '' || preg_match('/^\d{9,11}$/D', $timestamp) !== 1 || preg_match('/^[0-9a-fA-F]{64}$/D', $signature) !== 1) return false;
    if (abs(($now ?? time()) - (int)$timestamp) > 300) return false;
    return hash_equals(hash_hmac('sha256', $body . $timestamp, $key), strtolower($signature));
}

/** Cada SMS se atiende una sola vez aunque la app reintente (reintenta si no hay 2xx en 30 s). */
function smsFirstTime(string $id): bool {
    $key = 'm:' . substr(hash('sha256', $id), 0, 40);
    if (sharedKvEnabled()) return sharedKvInsertOnce('sms', $key, '1', 3 * 86400);
    $h = fopen(ussdDir() . '/sms-seen.json', 'c+');
    if ($h === false) throw new RuntimeException('sms_storage');
    try {
        flock($h, LOCK_EX);
        $seen = json_decode((string)stream_get_contents($h), true);
        $now = time();
        $seen = array_filter(is_array($seen) ? $seen : [], fn($t) => is_int($t) && $t > $now - 3 * 86400);
        if (isset($seen[$key])) return false;
        $seen[$key] = $now;
        ftruncate($h, 0); rewind($h); fwrite($h, (string)json_encode($seen)); fflush($h);
        return true;
    } finally { flock($h, LOCK_UN); fclose($h); }
}

/** Manda la respuesta por la API de la app (POST {base}/messages, Basic). Solo HTTPS. */
function smsSend(string $to, string $text): bool {
    $base = rtrim(trim((string)getenv('SMS_GATEWAY_URL')) ?: SMS_DEFAULT_GATEWAY, '/');
    $user = (string)getenv('SMS_GATEWAY_USER'); $pass = (string)getenv('SMS_GATEWAY_PASSWORD');
    if (!str_starts_with($base, 'https://') || $user === '' || $pass === '') { error_log('[sms] pasarela sin configurar'); return false; }
    $ch = curl_init($base . '/messages');
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 12, CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_HTTPAUTH => CURLAUTH_BASIC, CURLOPT_USERPWD => $user . ':' . $pass,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Accept: application/json'],
        CURLOPT_POSTFIELDS => json_encode(['textMessage' => ['text' => $text], 'phoneNumbers' => [$to], 'withDeliveryReport' => false, 'ttl' => 3600])]);
    curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_errno($ch);
    curl_close($ch);
    if ($err !== 0 || $status < 200 || $status >= 300) { error_log('[sms] envío falló: ' . ($err ?: $status)); return false; }
    return true;
}

/** POST /sms: el webhook «sms:received» de la app. Sin sesión ni CSRF; exige la firma (SMS_WEBHOOK_SECRET = la clave de la app). */
function smsWebhookServe(): never {
    $send = function (array $body, int $status = 200): never {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        echo json_encode($body);
        exit;
    };
    try {
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') { header('Allow: POST'); $send(['ok' => false, 'error' => 'method'], 405); }
        $key = (string)getenv('SMS_WEBHOOK_SECRET');
        if ($key === '') $send(['ok' => false, 'error' => 'not_configured'], 503);
        require_once __DIR__ . '/security.php';
        $rate = securityRateAllowSliding('sms_webhook', 120, 60);
        if (empty($rate['allowed'])) $send(['ok' => false, 'error' => 'busy'], 429);
        $raw = (string)file_get_contents('php://input', false, null, 0, 16385);
        if (strlen($raw) > 16384) $send(['ok' => false, 'error' => 'too_large'], 413);
        if (!smsSignatureOk($raw, (string)($_SERVER['HTTP_X_TIMESTAMP'] ?? ''), (string)($_SERVER['HTTP_X_SIGNATURE'] ?? ''), $key)) $send(['ok' => false, 'error' => 'signature'], 401);
        $in = json_decode($raw, true);
        $p = is_array($in) && is_array($in['payload'] ?? null) ? $in['payload'] : null;
        // otros eventos (estado de envíos, etc.): recibidos, nada que hacer
        if (!is_array($in) || ($in['event'] ?? '') !== 'sms:received' || $p === null) $send(['ok' => true, 'ignored' => 'event']);
        $id = (string)($in['id'] ?? $p['messageId'] ?? '');
        $phone = smsSender($p['sender'] ?? null);
        $msg = is_string($p['message'] ?? null) ? mb_substr($p['message'], 0, 160) : '';
        // remitentes cortos o con nombre (promociones de la operadora): no se contestan, así no hay bucles
        if ($phone === null || $id === '') $send(['ok' => true, 'ignored' => 'sender']);
        if (!smsFirstTime($id)) $send(['ok' => true, 'ignored' => 'duplicate']);
        // por número: cada respuesta cuesta un SMS; 10 por hora como mucho, y en silencio después
        $perPhone = securityRateAllowSliding('sms_phone', 10, 3600, 'p' . substr(hash('sha256', $phone), 0, 24));
        if (empty($perPhone['allowed'])) $send(['ok' => true, 'ignored' => 'rate']);
        $send(['ok' => true, 'replied' => smsSend($phone, smsRespond($phone, $msg))]);
    } catch (Throwable $e) {
        error_log('[sms] ' . get_class($e));
        $send(['ok' => false, 'error' => 'unavailable'], 200);   // 200: que la app no reintente un SMS que ya contó un intento de PIN
    }
}
