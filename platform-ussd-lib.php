<?php
declare(strict_types=1);
/**
 * Acceso USSD (docs/USSD.md): la cuenta vincula su teléfono y un PIN de 4 dígitos en la tarjeta «Acceso USSD» de la pantalla
 * principal (first-screen-branched-menu-build/UssdAccess.jsx). Después, al marcar el código corto de la operadora, el agregador
 * (Africa's Talking, Infobip, Sinch, Claro, Altice, Viva…) llama a POST /ussd y la plataforma responde el límite y el gasto RaaS real
 * del mes, con el estándar «CON …» (sigue la sesión) / «END …» (la cierra).
 *
 * Datos (no hay ORM ni migraciones en este repositorio: todo vive en la tabla compartida hc_kv de PostgreSQL, shared-kv.php, o, sin
 * ella, en archivos con bloqueo). Espacio «ussd»:
 *   u:<uid>        → {phone, pin, enabled, fails, at, usedAt}   (ussd_phone, ussd_pin_hash, ussd_enabled, ussd_failed_attempts, ussd_updated_at)
 *   phone:<E.164>  → <uid>                                     (índice único: un número, una cuenta; sharedKvInsertOnce)
 * El PIN nunca se guarda: HMAC-SHA256 con una clave del servidor (HKDF del secreto de la plataforma) y encima Argon2id (bcrypt si PHP no
 * trae Argon2). Con 5 PIN incorrectos el acceso se bloquea hasta que la persona ponga un PIN nuevo en la plataforma.
 *
 * Gasto y límite: los mismos datos que la tarjeta «Tu límite». El límite es raasBudgetGet() de la cuenta; el gasto del mes (UTC, el
 * cierre del cobro) es la suma de los cobros «raas» firmados de la bitácora de la cuenta (platform-journal-lib.php), los mismos que ve el
 * administrador y con los que se cobra.
 */
require_once __DIR__ . '/platform-raas-lib.php';
require_once __DIR__ . '/platform-journal-lib.php';
require_once __DIR__ . '/shared-kv.php';

const USSD_NS = 'ussd';
const USSD_MAX_FAILS = 5;

final class UssdInvalid extends InvalidArgumentException {}

function ussdValidUid(string $uid): bool { return preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $uid) === 1; }

/** La cuenta con sesión (nunca un invitado), o null. */
function ussdSessionUid(): ?string {
    if (!function_exists('hashcodAuthSession')) require_once __DIR__ . '/platform-auth-lib.php';
    $s = hashcodAuthSession();
    if ($s === null || ($s['guestUntil'] ?? 0) > 0) return null;
    $uid = strtolower((string)($s['uid'] ?? ''));
    return ussdValidUid($uid) ? $uid : null;
}

/** E.164: «+» y de 8 a 15 dígitos, el primero no es 0. Acepta espacios, guiones y paréntesis al escribirlo. */
function ussdPhone(mixed $raw, bool $plusOptional = false): ?string {
    if (!is_string($raw)) return null;
    $p = (string)preg_replace('/[\s().-]+/', '', $raw);
    if ($plusOptional && preg_match('/^\d+$/D', $p) === 1) $p = '+' . $p;   // algunos agregadores mandan el número sin «+»
    if (str_starts_with($p, '00')) $p = '+' . substr($p, 2);
    return preg_match('/^\+[1-9]\d{7,14}$/D', $p) === 1 ? $p : null;
}
/** +18095551234 → +1809***1234 */
function ussdMask(string $phone): string { return substr($phone, 0, 5) . '***' . substr($phone, -4); }

function ussdPinKey(): string { return hash_hkdf('sha256', mldsaAccessSecret(), 32, 'hashcod-ussd-pin-v1'); }
function ussdPinHash(string $pin): string {
    $pre = hash_hmac('sha256', $pin, ussdPinKey());
    return password_hash($pre, defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_BCRYPT);
}
function ussdPinOk(string $pin, string $hash): bool {
    return preg_match('/^\d{4}$/D', $pin) === 1 && $hash !== '' && password_verify(hash_hmac('sha256', $pin, ussdPinKey()), $hash);
}

// ---- almacén ----
function ussdDir(): string {
    $dir = __DIR__ . '/data_storage/platform-ussd';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}
/** Sin base de datos: un solo archivo con todo, bajo bloqueo (los números tienen que ser únicos entre cuentas). */
function ussdFileUpdate(callable $fn): mixed {
    $h = fopen(ussdDir() . '/ussd.json', 'c+');
    if ($h === false) throw new RuntimeException('ussd_storage');
    try {
        flock($h, LOCK_EX);
        $doc = json_decode((string)stream_get_contents($h), true);
        $doc = is_array($doc) ? $doc + ['users' => [], 'phones' => []] : ['users' => [], 'phones' => []];
        [$out, $next] = $fn($doc);
        if ($next !== null) { ftruncate($h, 0); rewind($h); fwrite($h, (string)json_encode($next)); fflush($h); }
        return $out;
    } finally { flock($h, LOCK_UN); fclose($h); }
}
function ussdDecode(mixed $raw): ?array {
    $d = is_string($raw) ? json_decode($raw, true) : $raw;
    if (!is_array($d) || !is_string($d['phone'] ?? null) || !is_string($d['pin'] ?? null)) return null;
    return ['phone' => $d['phone'], 'pin' => $d['pin'], 'enabled' => ($d['enabled'] ?? false) === true, 'fails' => (int)($d['fails'] ?? 0),
        'at' => (int)($d['at'] ?? 0), 'usedAt' => isset($d['usedAt']) ? (int)$d['usedAt'] : null];
}

/** La configuración de una cuenta, o null. */
function ussdGet(string $uid): ?array {
    if (!ussdValidUid($uid)) return null;
    if (sharedKvEnabled()) return ussdDecode(sharedKvGet(USSD_NS, 'u:' . $uid));
    return ussdFileUpdate(fn(array $doc) => [ussdDecode($doc['users'][$uid] ?? null), null]);
}

/** La cuenta vinculada a un número (con USSD activo): [uid, config], o null. */
function ussdFindByPhone(string $phone): ?array {
    if (sharedKvEnabled()) {
        $uid = sharedKvGet(USSD_NS, 'phone:' . $phone);
        if (!is_string($uid) || !ussdValidUid($uid)) return null;
        $cfg = ussdGet($uid);
    } else {
        [$uid, $cfg] = ussdFileUpdate(function (array $doc) use ($phone) {
            $uid = $doc['phones'][$phone] ?? null;
            return [[$uid, is_string($uid) ? ussdDecode($doc['users'][$uid] ?? null) : null], null];
        });
    }
    return $cfg !== null && $cfg['enabled'] && $cfg['phone'] === $phone ? [$uid, $cfg] : null;
}

/** Vincula (o actualiza el PIN de) la cuenta. El número no puede estar en otra cuenta. */
function ussdLink(string $uid, mixed $phoneRaw, mixed $pin, ?int $now = null): array {
    if (!ussdValidUid($uid)) throw new UssdInvalid('Entra a tu cuenta para vincular tu teléfono.');
    $phone = ussdPhone($phoneRaw);
    if ($phone === null) throw new UssdInvalid('Escribe el número en formato internacional, por ejemplo +18095551234.');
    if (!is_string($pin) || preg_match('/^\d{4}$/D', $pin) !== 1) throw new UssdInvalid('El PIN son exactamente 4 dígitos.');
    if (in_array($pin, ['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '9876'], true)) {
        throw new UssdInvalid('Ese PIN es muy fácil de adivinar. Elige otro.');
    }
    $now ??= time();
    $rec = ['phone' => $phone, 'pin' => ussdPinHash($pin), 'enabled' => true, 'fails' => 0, 'at' => $now, 'usedAt' => null];
    $taken = new UssdInvalid('Ese número ya está vinculado a otra cuenta.');
    if (sharedKvEnabled()) {
        if (!sharedKvInsertOnce(USSD_NS, 'phone:' . $phone, $uid) && sharedKvGet(USSD_NS, 'phone:' . $phone) !== $uid) throw $taken;
        $old = null;
        sharedKvUpdate(USSD_NS, 'u:' . $uid, function (?string $raw) use (&$old, $rec) {
            $old = ussdDecode($raw);
            if ($old !== null && $old['phone'] === $rec['phone']) $rec['usedAt'] = $old['usedAt'];
            return ['write', (string)json_encode($rec)];
        }, true);
        if ($old !== null && $old['phone'] !== $phone && sharedKvGet(USSD_NS, 'phone:' . $old['phone']) === $uid) sharedKvDelete(USSD_NS, 'phone:' . $old['phone']);
        return $rec;
    }
    return ussdFileUpdate(function (array $doc) use ($uid, $phone, $rec, $taken) {
        $owner = $doc['phones'][$phone] ?? null;
        if (is_string($owner) && $owner !== $uid) throw $taken;
        $old = ussdDecode($doc['users'][$uid] ?? null);
        if ($old !== null && $old['phone'] !== $phone) unset($doc['phones'][$old['phone']]);
        if ($old !== null && $old['phone'] === $phone) $rec['usedAt'] = $old['usedAt'];
        $doc['users'][$uid] = $rec;
        $doc['phones'][$phone] = $uid;
        return [$rec, $doc];
    });
}

/** Desvincula: borra el número, el PIN y el índice. */
function ussdUnlink(string $uid): bool {
    if (!ussdValidUid($uid)) return false;
    if (sharedKvEnabled()) {
        $cfg = ussdGet($uid);
        sharedKvDelete(USSD_NS, 'u:' . $uid);
        if ($cfg !== null && sharedKvGet(USSD_NS, 'phone:' . $cfg['phone']) === $uid) sharedKvDelete(USSD_NS, 'phone:' . $cfg['phone']);
        return $cfg !== null;
    }
    return ussdFileUpdate(function (array $doc) use ($uid) {
        $cfg = ussdDecode($doc['users'][$uid] ?? null);
        if ($cfg === null) return [false, null];
        unset($doc['users'][$uid]);
        if (($doc['phones'][$cfg['phone']] ?? null) === $uid) unset($doc['phones'][$cfg['phone']]);
        return [true, $doc];
    });
}

/** Cambia la configuración guardada con bloqueo (intentos fallidos, último uso). */
function ussdEdit(string $uid, callable $fn): void {
    if (sharedKvEnabled()) {
        sharedKvUpdate(USSD_NS, 'u:' . $uid, function (?string $raw) use ($fn) {
            $cfg = ussdDecode($raw);
            return $cfg === null ? ['keep'] : ['write', (string)json_encode($fn($cfg))];
        });
        return;
    }
    ussdFileUpdate(function (array $doc) use ($uid, $fn) {
        $cfg = ussdDecode($doc['users'][$uid] ?? null);
        if ($cfg === null) return [null, null];
        $doc['users'][$uid] = $fn($cfg);
        return [null, $doc];
    });
}

/** Lo que ve la tarjeta: nunca el número entero ni el PIN. */
function ussdPublic(?array $cfg): array {
    return ['linked' => $cfg !== null && $cfg['enabled'], 'phone' => $cfg ? ussdMask($cfg['phone']) : null,
        'locked' => $cfg !== null && $cfg['fails'] >= USSD_MAX_FAILS, 'updatedAt' => $cfg['at'] ?? null, 'usedAt' => $cfg['usedAt'] ?? null,
        'shortcode' => ussdShortcode(), 'sms' => ussdSmsNumber()];
}
/** El número del chip de la consulta por SMS (SMS_NUMBER, platform-sms-lib.php), solo si parece un teléfono. */
function ussdSmsNumber(): ?string {
    $v = trim((string)getenv('SMS_NUMBER'));
    return preg_match('/^\+?[0-9][0-9 ()-]{6,22}$/D', $v) === 1 ? $v : null;
}
/** El código que se muestra en la tarjeta (USSD_SHORTCODE, p. ej. «*1290#»). Sin él, se dice la verdad: aún no hay código. */
function ussdShortcode(): ?string {
    $c = trim((string)getenv('USSD_SHORTCODE'));
    return $c !== '' && preg_match('/^[*#0-9]{2,20}$/D', $c) === 1 ? $c : null;
}

// ---- límite y gasto del mes ----
/** [límite|null, gasto del mes]: el límite de «Tu límite» y los cobros firmados de la bitácora de la cuenta en este mes (UTC). */
function ussdMonth(string $uid): array {
    $limit = raasBudgetGet(raasAccountBucket($uid))['limit'];
    $month = raasCurrentMonth();
    $cents = 0;
    foreach (pjEntries('u:' . $uid)['entries'] ?? [] as $e) {
        if (!is_array($e) || ($e['kind'] ?? '') !== 'raas' || !is_int($e['t'] ?? null) || gmdate('Y-m', $e['t']) !== $month) continue;
        if (!is_string($e['hash'] ?? null) || !hash_equals(pjSign($e, (string)($e['prev'] ?? '')), $e['hash'])) continue;   // alterado: no cuenta
        $cents += raasCents((float)($e['usd'] ?? 0));
    }
    return [$limit, $cents / 100];
}
function ussdUsd(float $v): string { return 'US$' . number_format($v, 2, '.', ','); }

// ---- el webhook ----
/** Una respuesta de la sesión USSD para $phone con el $text acumulado («», «1234», «1234*1»). Pura salvo el almacén. */
function ussdRespond(string $phone, string $text): string {
    $found = ussdFindByPhone($phone);
    if ($found === null) return 'END Numero no vinculado a ninguna cuenta.';
    [$uid, $cfg] = $found;
    if ($cfg['fails'] >= USSD_MAX_FAILS) return 'END Acceso bloqueado por intentos fallidos. Restablece tu PIN en la plataforma.';
    $steps = $text === '' ? [] : explode('*', $text);
    if (!$steps) return "CON Hashcod\nIngresa tu PIN de 4 digitos:";
    // el texto llega entero en cada paso («PIN*opción»): el PIN se comprueba SIEMPRE, también al elegir la opción
    if (!ussdPinOk($steps[0], $cfg['pin'])) {
        ussdEdit($uid, fn(array $c) => ['fails' => $c['fails'] + 1] + $c);
        return 'END PIN incorrecto.';
    }
    $now = time();
    if ($cfg['fails'] !== 0 || ($cfg['usedAt'] ?? 0) < $now - 60) ussdEdit($uid, fn(array $c) => ['fails' => 0, 'usedAt' => $now] + $c);
    if (count($steps) === 1) return "CON Gasto RaaS del mes:\n1. Ver limite y disponible\n2. Ver gasto actual\n3. Resumen completo";
    if (count($steps) > 2) return 'END Opcion no valida.';
    [$limit, $spent] = ussdMonth($uid);
    $left = $limit === null ? null : max(0.0, round($limit - $spent, 2));
    return match ($steps[1]) {
        '1' => $limit === null ? "END Sin limite de gasto.\nGasto del mes: " . ussdUsd($spent) : 'END Limite: ' . ussdUsd($limit) . "\nDisponible: " . ussdUsd($left),
        '2' => 'END Gasto RaaS del mes: ' . ussdUsd($spent),
        '3' => $limit === null ? 'END Gasto: ' . ussdUsd($spent) . "\nSin limite de gasto." : 'END Gasto: ' . ussdUsd($spent) . ' de ' . ussdUsd($limit) . "\nQuedan: " . ussdUsd($left),
        default => 'END Opcion no valida.',
    };
}

/** Si la petición trae el secreto (USSD_WEBHOOK_SECRET): en X-USSD-Secret, Authorization: Bearer o ?token=. Sin secreto configurado, pasa. */
function ussdWebhookAuthorized(): bool {
    $secret = (string)getenv('USSD_WEBHOOK_SECRET');
    if ($secret === '') return true;
    $auth = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? '');
    foreach ([(string)($_SERVER['HTTP_X_USSD_SECRET'] ?? ''), str_starts_with($auth, 'Bearer ') ? substr($auth, 7) : '', (string)($_GET['token'] ?? '')] as $given) {
        if ($given !== '' && hash_equals($secret, $given)) return true;
    }
    return false;
}

/** POST /ussd: lo llama el agregador. Siempre texto plano; 200 salvo método, secreto o exceso de peticiones. */
function ussdWebhookServe(): never {
    $send = function (string $body, int $status = 200): never {
        http_response_code($status);
        header('Content-Type: text/plain; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        echo $body;
        exit;
    };
    try {
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') { header('Allow: POST'); $send('END Metodo no permitido.', 405); }
        if (!ussdWebhookAuthorized()) $send('END No autorizado.', 401);
        require_once __DIR__ . '/security.php';
        $rate = securityRateAllowSliding('ussd_webhook', 600, 60);
        if (empty($rate['allowed'])) $send('END Servicio ocupado. Intenta de nuevo.', 429);
        $raw = (string)file_get_contents('php://input', false, null, 0, 8193);
        if (strlen($raw) > 8192) $send('END Peticion demasiado grande.');
        $type = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));
        if (str_contains($type, 'application/json')) { $in = json_decode($raw, true); $in = is_array($in) ? $in : []; }
        else { parse_str($raw, $in); }
        $phone = ussdPhone(is_scalar($in['phoneNumber'] ?? null) ? (string)$in['phoneNumber'] : null, true);
        $text = is_scalar($in['text'] ?? null) ? trim((string)$in['text']) : '';
        if ($phone === null) $send('END Numero no valido.');
        if (strlen($text) > 64 || preg_match('/^[0-9*#]*$/D', $text) !== 1) $send('END Opcion no valida.');
        // por número: frena a quien pruebe PIN tras PIN desde fuera del agregador (además del bloqueo a los 5 fallos)
        $perPhone = securityRateAllowSliding('ussd_phone', 30, 600, 'p' . substr(hash('sha256', $phone), 0, 24));
        if (empty($perPhone['allowed'])) $send('END Demasiados intentos. Intenta mas tarde.');
        $send(ussdRespond($phone, $text));
    } catch (Throwable $e) {
        error_log('[ussd] ' . get_class($e));
        $send('END Servicio no disponible. Intenta mas tarde.');
    }
}
