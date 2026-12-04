<?php
declare(strict_types=1);
/**
 * Deuda RaaS de cada cuenta (docs/RAAS_DEBT.md, Política RaaS en /privacy#politica-raas).
 *
 * - Cobros: los registros «raas» de la bitácora de la cuenta (platform-journal-lib.php), solo los que tienen su HMAC correcto y
 *   ocurrieron desde RAAS_DEBT_FROM (la entrada en vigor de la política: nada anterior se cobra con estas reglas).
 * - Pagos: los registra el administrador (Negocio › Gasto RaaS). Un «ajuste» descuenta igual que un pago (p. ej. un perdón de deuda).
 * - Cada mes (UTC) cierra el último día. Lo de meses cerrados menos lo pagado es el saldo. Un saldo menor de RAAS_DEBT_MIN pasa al
 *   mes siguiente sin ser deuda todavía.
 * - Con deuda (saldo ≥ RAAS_DEBT_MIN): no se descarga nada (raasDebtNoDownload) hasta pagar.
 * - Vence el día RAAS_DEBT_DUE_DAY del mes siguiente al mes que la creó, a las 11:59 p. m. de República Dominicana (UTC−4).
 *   Si llega esa hora sin pago, la cuenta queda bloqueada (raasDebtBlocks en router.php): sus archivos y su trabajo quedan
 *   retenidos, sin poder verlos ni descargarlos. Hashcod no los usa ni se queda con ellos. Al pagar, todo vuelve igual.
 * - Retención: RAAS_DEBT_RETENTION_DAYS desde el bloqueo. Después, el administrador puede eliminar la cuenta (no hay borrado
 *   automático: eliminar es una acción del administrador, con su confirmación).
 */
require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/platform-journal-lib.php';
if (is_file(__DIR__ . '/cache.php')) require_once __DIR__ . '/cache.php';

const RAAS_DEBT_NS = 'raas-debt';
const RAAS_DEBT_FROM = 1796342400;          // 2026-12-04 00:00 UTC: entrada en vigor de la Política RaaS 2026.12.03
const RAAS_DEBT_MIN = 1.00;                 // US$: menos que esto pasa al mes siguiente
const RAAS_DEBT_DUE_DAY = 15;
const RAAS_DEBT_TZ_OFFSET = -4 * 3600;      // República Dominicana: UTC−4 todo el año
const RAAS_DEBT_RETENTION_DAYS = 90;
const RAAS_DEBT_CACHE_TTL = 300;
const RAAS_DEBT_MAX_PAYMENT = 100000.0;
const RAAS_DEBT_WHATSAPP = '18294721257';   // el mismo número del checkout (EntryCheckout.jsx)

/** Ahora. HASHCOD_RAAS_DEBT_CLOCK (un instante Unix) solo para las pruebas, que necesitan un mes ya cerrado (como HASHCOD_PEAK_CLOCK). */
function raasDebtNow(): int {
    $clock = getenv('HASHCOD_RAAS_DEBT_CLOCK');
    return is_string($clock) && ctype_digit($clock) ? (int)$clock : time();
}

function raasDebtValidUid(string $uid): bool { return preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $uid) === 1; }

/** Referencia de la cuenta para pagar (no revela el correo): «HC-» y 8 caracteres. */
function raasDebtRef(string $uid): string { return 'HC-' . strtoupper(substr(hash('sha256', 'raas-ref:' . strtolower($uid)), 0, 8)); }

/** Pura: de los registros de la bitácora, los cobros que cuentan: [[t, usd], ...]. */
function raasDebtChargesFrom(array $entries): array {
    $out = [];
    foreach ($entries as $e) {
        if (!is_array($e) || ($e['kind'] ?? '') !== 'raas' || !is_int($e['t'] ?? null) || $e['t'] < RAAS_DEBT_FROM) continue;
        if (!is_string($e['hash'] ?? null) || !hash_equals(pjSign($e, (string)($e['prev'] ?? '')), $e['hash'])) continue;   // alterado: no se cobra
        $usd = round((float)($e['usd'] ?? 0), 2);
        if ($usd > 0) $out[] = [$e['t'], $usd];
    }
    return $out;
}

/** Los cobros de una cuenta, o null si la base de datos no respondió. */
function raasDebtCharges(string $uid): ?array {
    $owner = 'u:' . strtolower($uid);
    if (sharedKvEnabled()) {
        try {
            $rows = sharedKvRun(function (PDO $pdo) use ($owner) {
                $st = $pdo->prepare("SELECT v FROM hc_kv WHERE ns = ? AND k LIKE ? ESCAPE '\\' AND v LIKE '%\"kind\":\"raas\"%' ORDER BY k");
                $st->execute([PJ_NS, str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], 'e:' . $owner . ':') . '%']);
                return $st->fetchAll(PDO::FETCH_COLUMN);
            });
        } catch (Throwable $e) { return null; }
        return raasDebtChargesFrom(array_map(fn($v) => json_decode((string)$v, true), $rows));
    }
    return raasDebtChargesFrom(pjEntries($owner)['entries'] ?? []);
}

function raasDebtFile(string $uid): string {
    $dir = __DIR__ . '/data_storage/raas-debt';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir . '/' . hash('sha256', 'u:' . strtolower($uid)) . '.json';
}

/** Pagos y ajustes de la cuenta (con los anulados marcados). */
function raasDebtPayments(string $uid): array {
    $raw = sharedKvEnabled() ? sharedKvGet(RAAS_DEBT_NS, 'pay:u:' . strtolower($uid))
        : (is_file(raasDebtFile($uid)) ? (string)file_get_contents(raasDebtFile($uid)) : null);
    $d = $raw !== null && $raw !== '' ? json_decode($raw, true) : null;
    return is_array($d['list'] ?? null) ? array_values(array_filter($d['list'], 'is_array')) : [];
}

/** Cambia la lista de pagos con bloqueo. $fn(list) → list. */
function raasDebtUpdatePayments(string $uid, callable $fn): void {
    if (sharedKvEnabled()) {
        sharedKvUpdate(RAAS_DEBT_NS, 'pay:u:' . strtolower($uid), function (?string $raw) use ($fn) {
            $d = $raw !== null && $raw !== '' ? json_decode($raw, true) : null;
            $list = $fn(is_array($d['list'] ?? null) ? $d['list'] : []);
            return ['write', (string)json_encode(['list' => array_values($list)], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)];
        }, true);
    } else {
        $h = fopen(raasDebtFile($uid), 'c+');
        if ($h === false) throw new RuntimeException('raas_debt_storage');
        try {
            flock($h, LOCK_EX);
            $d = json_decode((string)stream_get_contents($h), true);
            $list = $fn(is_array($d['list'] ?? null) ? $d['list'] : []);
            ftruncate($h, 0); rewind($h);
            fwrite($h, (string)json_encode(['list' => array_values($list)], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            fflush($h);
        } finally { flock($h, LOCK_UN); fclose($h); }
    }
    raasDebtForget($uid);
}

/** Registra un pago (o ajuste). Devuelve el registro. */
function raasDebtAddPayment(string $uid, float $usd, string $kind, string $note, string $by, ?int $now = null): array {
    if (!raasDebtValidUid($uid)) throw new InvalidArgumentException('Cuenta no válida.');
    $usd = round($usd, 2);
    if (!($usd >= 0.01 && $usd <= RAAS_DEBT_MAX_PAYMENT)) throw new InvalidArgumentException('El monto debe estar entre US$0.01 y US$100,000.00.');
    if (!in_array($kind, ['pago', 'ajuste'], true)) throw new InvalidArgumentException('Tipo no válido.');
    $note = trim(preg_replace('/[\x00-\x1f\x7f]+/u', ' ', $note) ?? '');
    if (mb_strlen($note) > 140) throw new InvalidArgumentException('La nota puede tener hasta 140 caracteres.');
    $record = ['id' => bin2hex(random_bytes(6)), 'usd' => $usd, 'kind' => $kind, 'note' => $note, 'at' => $now ?? time(), 'by' => $by];
    raasDebtUpdatePayments($uid, function (array $list) use ($record) { $list[] = $record; return $list; });
    return $record;
}

/** Anula un pago registrado por error (queda en la lista, marcado). */
function raasDebtVoidPayment(string $uid, string $id, string $by): bool {
    $found = false;
    raasDebtUpdatePayments($uid, function (array $list) use ($id, $by, &$found) {
        foreach ($list as &$p) if (($p['id'] ?? '') === $id && empty($p['voided'])) { $p['voided'] = ['at' => time(), 'by' => $by]; $found = true; }
        return $list;
    });
    return $found;
}

/** 11:59:59 p. m. (hora de RD) del día de vencimiento, para la deuda creada en $month («AAAA-MM»). */
function raasDebtDueAt(string $month): int {
    [$y, $m] = array_map('intval', explode('-', $month));
    return gmmktime(0, 0, 0, $m + 1, RAAS_DEBT_DUE_DAY + 1, $y) - RAAS_DEBT_TZ_OFFSET - 1;
}

/**
 * Pura: el estado de la deuda.
 * state: «clear» (al día), «due» (hay deuda, aún no vence: no se descarga nada), «blocked» (venció: cuenta bloqueada y retenida).
 */
function raasDebtCompute(array $charges, array $payments, int $now): array {
    $current = gmdate('Y-m', $now);
    $months = [];
    foreach ($charges as [$t, $usd]) { $mo = gmdate('Y-m', (int)$t); $months[$mo] = round(($months[$mo] ?? 0) + (float)$usd, 2); }
    ksort($months);
    $paid = 0.0;
    foreach ($payments as $p) if (empty($p['voided'])) $paid += (float)($p['usd'] ?? 0);
    $paid = round($paid, 2);
    $closed = array_filter($months, fn($mo) => $mo < $current, ARRAY_FILTER_USE_KEY);
    $charged = round(array_sum($closed), 2);
    $balance = round($charged - $paid, 2);
    // La deuda nace en el primer mes cerrado en que lo acumulado menos lo pagado llega al mínimo.
    $debtMonth = null; $cum = 0.0;
    foreach ($closed as $mo => $usd) { $cum += $usd; if (round($cum - $paid, 2) >= RAAS_DEBT_MIN) { $debtMonth = $mo; break; } }
    $state = 'clear'; $dueAt = null; $retentionEndsAt = null;
    if ($debtMonth !== null && $balance >= RAAS_DEBT_MIN) {
        $dueAt = raasDebtDueAt($debtMonth);
        $state = $now > $dueAt ? 'blocked' : 'due';
        $retentionEndsAt = $dueAt + RAAS_DEBT_RETENTION_DAYS * 86400;
    } else { $debtMonth = null; }
    $list = [];
    foreach ($months as $mo => $usd) $list[] = ['month' => $mo, 'usd' => $usd, 'closed' => $mo < $current];
    return [
        'state' => $state,
        'balanceUsd' => max(0.0, $balance),
        'creditUsd' => max(0.0, -$balance),
        'chargedUsd' => $charged,
        'paidUsd' => $paid,
        'openMonth' => $current,
        'openUsd' => round($months[$current] ?? 0, 2),
        'debtMonth' => $debtMonth,
        'dueAt' => $dueAt,
        'blockedAt' => $state === 'blocked' ? $dueAt + 1 : null,
        'retentionEndsAt' => $retentionEndsAt,
        'retentionOver' => $state === 'blocked' && $now >= (int)$retentionEndsAt,
        'minUsd' => RAAS_DEBT_MIN,
        'months' => array_reverse($list),
    ];
}

function raasDebtCacheKey(string $uid): string { return 'raas-debt:v1:' . strtolower($uid); }
function raasDebtForget(string $uid): void { if (function_exists('l8CacheDel')) l8CacheDel(raasDebtCacheKey($uid)); }

/** El estado de la cuenta (en caché unos minutos). Null si no se pudo leer: entonces no se bloquea nada. */
function raasDebtStatus(string $uid, ?int $now = null): ?array {
    if (!raasDebtValidUid(strtolower($uid))) return null;
    $now ??= raasDebtNow();
    $key = raasDebtCacheKey($uid);
    $cached = function_exists('l8CacheGet') ? l8CacheGet($key) : null;
    if (is_array($cached) && isset($cached['state']) && (int)($cached['until'] ?? 0) > $now) return $cached;
    $charges = raasDebtCharges($uid);
    if ($charges === null) return null;
    $status = raasDebtCompute($charges, raasDebtPayments($uid), $now) + ['ref' => raasDebtRef($uid)];
    // el estado cambia solo al pagar (se borra la caché), al cerrar el mes o al vencer: la caché nunca pasa de esos momentos
    $until = min($now + RAAS_DEBT_CACHE_TTL, gmmktime(0, 0, 0, (int)gmdate('n', $now) + 1, 1, (int)gmdate('Y', $now)));
    if ($status['state'] === 'due') $until = min($until, (int)$status['dueAt'] + 1);
    $status['until'] = max($now + 1, $until);
    if (function_exists('l8CacheSet')) l8CacheSet($key, $status, max(1, $status['until'] - $now));
    return $status;
}

/** La cuenta con sesión de esta petición (no la de un invitado), o null. */
function raasDebtSessionUid(): ?string {
    if (!function_exists('hashcodAuthSession')) require_once __DIR__ . '/platform-auth-lib.php';
    $s = hashcodAuthSession();
    return $s !== null && (int)($s['guestUntil'] ?? 0) === 0 ? strtolower((string)$s['uid']) : null;
}

/** Enlace de WhatsApp para pagar, con el monto y la referencia (sin el correo). */
function raasDebtPayUrl(array $status): string {
    $text = sprintf('Hola DIKTATCART. Quiero pagar mi saldo RaaS de US$%s. Referencia de cuenta: %s.', number_format((float)$status['balanceUsd'], 2, '.', ','), (string)($status['ref'] ?? ''));
    return 'https://wa.me/' . RAAS_DEBT_WHATSAPP . '?text=' . rawurlencode($text);
}

/** Lo que ve la persona (GET /api/raas-debt). */
function raasDebtPublic(?array $status): array {
    if ($status === null) return ['ok' => true, 'account' => false, 'state' => 'clear'];
    $out = array_intersect_key($status, array_flip(['state', 'balanceUsd', 'creditUsd', 'openMonth', 'openUsd', 'debtMonth', 'dueAt', 'blockedAt', 'retentionEndsAt', 'minUsd', 'ref']));
    if ($status['state'] !== 'clear') $out['payUrl'] = raasDebtPayUrl($status);
    $out['policyUrl'] = '/privacy#politica-raas';
    return ['ok' => true, 'account' => true] + $out;
}

function raasDebtMessage(array $status, bool $download): string {
    $usd = 'US$' . number_format((float)$status['balanceUsd'], 2, '.', ',');
    if ($status['state'] === 'blocked') return "Tu cuenta está bloqueada por un saldo RaaS pendiente de $usd. Tus archivos están retenidos y vuelven al pagar.";
    return $download ? "No puedes descargar nada mientras tengas un saldo RaaS pendiente de $usd. Paga para volver a descargar."
        : "Tienes un saldo RaaS pendiente de $usd.";
}

function raasDebtDeny(array $status, string $code, bool $download): never {
    http_response_code(403);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header_remove('Content-Disposition');
    echo json_encode(['ok' => false, 'code' => $code, 'error' => raasDebtMessage($status, $download), 'debt' => raasDebtPublic($status)], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/**
 * Regla de descargas: con deuda no se descarga nada. Cada ruta que entrega un archivo de la cuenta la llama antes de enviarlo.
 * $uid: la cuenta, si la ruta no usa la sesión del navegador (el comando de Files usa su token).
 */
function raasDebtNoDownload(?string $uid = null): void {
    $uid ??= raasDebtSessionUid();
    if ($uid === null) return;
    $status = raasDebtStatus($uid);
    if ($status !== null && $status['state'] !== 'clear') raasDebtDeny($status, $status['state'] === 'blocked' ? 'account_blocked' : 'debt_download_blocked', true);
}

/** Con la cuenta bloqueada, nada que use la cuenta responde (también para el token del comando de Files). */
function raasDebtNotBlocked(?string $uid = null): void {
    $uid ??= raasDebtSessionUid();
    if ($uid === null) return;
    $status = raasDebtStatus($uid);
    if ($status !== null && $status['state'] === 'blocked') raasDebtDeny($status, 'account_blocked', false);
}

/**
 * router.php: ¿esta petición se corta porque la cuenta está bloqueada? Solo pasa lo necesario para pagar y salir: entrar y salir
 * de la sesión, la política, el saldo, la bitácora (el detalle de lo cobrado), el administrador y lo público.
 */
function raasDebtGatePath(string $path): bool {
    if (!preg_match('~^/(?:api/|hashcod-(?:workspace|file-vault|sync\.php)|toolbox-secure\.php|jupyter(?:/|$)|skills-editor$|cloud-services(?:/|$))~', $path)) return false;
    static $open = ['/api/vpn-gate', '/api/platform-auth', '/api/platform-period', '/api/policy-consent', '/api/raas-debt', '/api/platform-raas',
        '/api/platform-visits', '/api/platform-journal', '/api/platform-peak', '/api/speedtest', '/api/pro/cedula', '/api/code-access', '/api/mldsa-access',
        '/api/pqc-actions', '/api/cloudflare/turnstile/config', '/api/public/overview', '/api/constancia/ledger-head', '/api/neural/webhook', '/api/files-cli'];
    if (in_array($path, $open, true)) return false;
    foreach (['/api/admin-device/', '/api/admin/', '/api/constancia/public/', '/api/nodes'] as $prefix) if (str_starts_with($path, $prefix)) return false;
    return true;
}

function raasDebtRouterGate(string $path): void {
    if (!raasDebtGatePath($path)) return;
    $uid = raasDebtSessionUid();
    if ($uid === null) return;
    $status = raasDebtStatus($uid);
    if ($status === null || $status['state'] !== 'blocked') return;
    if (str_starts_with($path, '/api/') || str_starts_with($path, '/hashcod-') || str_starts_with($path, '/toolbox-')) raasDebtDeny($status, 'account_blocked', false);
    // páginas (Jupyter, MCSI skill-creation…): de vuelta a la plataforma, que muestra el bloqueo
    header('Location: /', true, 303);
    header('Cache-Control: no-store, private');
    exit;
}

/** GET /api/raas-debt: el saldo de la cuenta con sesión. */
function raasDebtApi(): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') { http_response_code(405); echo json_encode(['ok' => false, 'error' => 'Método no permitido']); return; }
    if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') { http_response_code(403); echo json_encode(['ok' => false, 'error' => 'Same-origin request required.']); return; }
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';   // el mismo cubo de consultas de fondo que la sesión y el período
    securityBootstrap('api');
    $rate = securityRateAllowSliding('raas_debt', 60, 60);
    if (empty($rate['allowed'])) { http_response_code(429); echo json_encode(['ok' => false, 'error' => 'Demasiadas consultas. Espera un minuto.'], JSON_UNESCAPED_UNICODE); return; }
    $uid = raasDebtSessionUid();
    if ($uid === null) { echo json_encode(raasDebtPublic(null)); return; }
    $status = raasDebtStatus($uid);
    if ($status === null) { http_response_code(503); echo json_encode(['ok' => false, 'error' => 'No se pudo leer tu saldo. Inténtalo en un momento.'], JSON_UNESCAPED_UNICODE); return; }
    echo json_encode(raasDebtPublic($status), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}
