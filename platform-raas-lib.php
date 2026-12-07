<?php
declare(strict_types=1);
require_once __DIR__ . '/platform-visits-lib.php';
require_once __DIR__ . '/shared-state.php';

// RaaS pricing (pay-per-use, alongside the fixed Mensual/Anual plans): a price per real tool action, per tool
// (raasCatalog below). Billable actions are Toolbook slot opens only (ToolbookPanel.jsx's TOOLS map) — recorded by
// the client only when the click actually opened the tool (the visitor already had Hashcod Pro or the
// free trial active), never on a click that only showed the "Pro required" prompt. Counted per visitor,
// per calendar month, under the same signed visitor cookie platform-visits-lib.php already issues.
//
// Storage: when Redis is configured (REDIS_URL — the Railway Redis plugin, same as every other
// cross-instance counter in shared-state.php), each (visitor, month, button) is its own atomically
// incremented Redis key, so a redeploy or container restart never erases a running total. Without
// Redis it falls back to one JSON file per visitor (same data shape, file-locked for atomicity): that
// survives a page reload and ordinary traffic, just not a redeploy — the one gap Redis closes.
const RAAS_MONTHS_KEPT = 3;        // current month plus two prior, enough to review before closing the bill
const RAAS_TTL = 95 * 86400;       // a little over 3 months, so a key never outlives RAAS_MONTHS_KEPT

/**
 * Tarifas de partida en USD: navegador (0.10–0.30), servidor (0.40–0.60), IA (0.39–0.60) y nubes (0.79–0.99).
 * OpenFilm Studio (1.49) y Hashcod Craft (1.99) se cobran por uso. Jupyter MFA (0.50) se cobra por una ventana de 3 horas.
 * Cada certificado PSOT emitido cuesta 67.00. Files, Buzón y Manual forman parte de la plataforma.
 * Claves: las del Gitbook (ToolbookPanel.jsx, «1-1»…) y las de la barra de herramientas (data-raas en entry.jsx, «m-…»).
 * Estos son los precios de partida: el administrador puede cambiarlos (Negocio › Precios RaaS, raasSetPrice); raasCatalog() da los vigentes.
 * @return array<string, array{0:string,1:float}> clave => [nombre, precio]
 */
function raasDefaultCatalog(): array {
    return [
        // Toolbook
        '1-1' => ['Cuaderno de IA', 0.49], '1-2' => ['Diagramas', 0.20], '1-3' => ['Backend', 0.60], '1-4' => ['drawDB', 0.20],
        '2-1' => ['Empaquetador', 0.15], '2-2' => ['Espacio de agentes', 0.49], '2-3' => ['Hashcod Bash', 0.20], '2-4' => ['Constructor visual', 0.45],
        '3-1' => ['Escáner OCR', 0.20], '3-2' => ['Hashcod Craft', 1.99], '3-3' => ['Anatomy', 0.60], '3-4' => ['OpenCode', 0.30],
        '4-1' => ['OpenDesign', 0.55], '4-2' => ['TwinDesk', 0.49], '4-3' => ['Instalador APK', 0.10], '4-4' => ['Sistema de Diseño', 0.20],
        '5-1' => ['OpenFilm Studio', 1.49], '5-2' => ['Enviar archivos', 0.40], '5-3' => ['Mis servidores', 0.50],
        // Barra de herramientas de la pantalla principal
        'm-pdf' => ['Analizar PDF', 0.25], 'm-hin' => ['Fábrica de miniredes', 0.59], 'm-analysis' => ['Biblioteca de análisis', 0.15],
        'm-apk' => ['ApkStart', 0.10], 'm-jupyter' => ['Jupyter MFA', 0.50], 'm-forms' => ['Formularios PSOT', 0.15],
        'm-seal' => ['Constancias de activos', 0.60], 'm-cloudroom' => ['Cloudroom', 0.99], 'm-ubuntu' => ['Ubuntu Server', 0.45],
        'm-mail' => ['Correo (Mailflare)', 0.40], 'm-sherlock' => ['Sherlock', 0.45], 'm-cloud-services' => ['Hashcod Cloud Services', 0.79],
        'm-pdfcraft' => ['PdfCraft', 0.30],   // página 1 del paginador: al abrirse de verdad (PdfcraftTool.jsx, onOpened)
        'm-skills' => ['MCSI skill-creation', 0.60],   // una vez por pestaña, en el primer cambio real (lib/platform-raas.js)
        // Cobros que solo hace el servidor (raasServerOnly): el navegador no puede anotarlos
        'psot-cert' => ['Certificado PSOT', 67.00],
    ];
}
// Centavos de la tarifa anterior. Los contadores sin precio y los contadores Redis con esa tarifa siguen siendo legibles.
const RAAS_LEGACY_PRICE_CENTS = [
    '1-1' => 79, '1-2' => 39, '1-3' => 89, '1-4' => 29,
    '2-1' => 25, '2-3' => 29, '2-4' => 59, '3-1' => 29,
    '3-2' => 300, '3-3' => 79, '3-4' => 29, '4-1' => 59,
    '4-3' => 15, '4-4' => 29, '5-1' => 99, '5-2' => 19,
    '5-3' => 69, 'm-pdf' => 35, 'm-hin' => 89, 'm-analysis' => 25,
    'm-apk' => 15, 'm-jupyter' => 2000, 'm-forms' => 20, 'm-seal' => 99,
    'm-cloudroom' => 149, 'm-ubuntu' => 59, 'm-mail' => 15, 'm-sherlock' => 59,
    'm-cloud-services' => 119, 'm-pdfcraft' => 80, 'm-skills' => 100,
];

// ---- Precios que pone el administrador ----
// Un solo documento (shared-kv en producción, un archivo sin base de datos): {prices: {clave: centavos}, seen: {clave: [centavos…]},
// log: [{key, from, to, at, by}]}. «seen» guarda cada precio que tuvo una herramienta, para poder leer los contadores de cada precio
// (raasCounterKey): un uso se cuenta con el precio que tenía al ocurrir y un cambio nunca se aplica hacia atrás.
const RAAS_PRICES_NS = 'raas-prices';
const RAAS_PRICE_MAX = 100.0;      // tope por uso (o por entrada o certificado) que el administrador puede poner
const RAAS_PRICE_LOG = 200;        // cambios que se guardan en el historial

function raasPricesFile(): string { return raasDir() . '/prices.json'; }
function raasPricesDecode(?string $raw): array {
    $d = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
    return ['prices' => is_array($d['prices'] ?? null) ? $d['prices'] : [], 'seen' => is_array($d['seen'] ?? null) ? $d['seen'] : [], 'log' => is_array($d['log'] ?? null) ? array_values($d['log']) : []];
}
/** El documento de precios, leído una vez por petición ($reset lo vuelve a leer). Si no se puede leer, rigen los precios de partida. */
function raasPriceDoc(bool $reset = false): array {
    static $doc = null;
    if ($reset) $doc = null;
    if ($doc !== null) return $doc;
    try {
        require_once __DIR__ . '/shared-kv.php';
        $raw = sharedKvEnabled() ? sharedKvGet(RAAS_PRICES_NS, 'catalog') : (is_file(raasPricesFile()) ? (string)file_get_contents(raasPricesFile()) : null);
        return $doc = raasPricesDecode($raw);
    } catch (Throwable $e) {
        error_log('[raas-prices] read: ' . get_class($e));
        return raasPricesDecode(null);   // sin guardar en caché: la próxima petición vuelve a intentarlo
    }
}
function raasCents(float $usd): int { return (int)round($usd * 100); }

/** Los precios vigentes: los de partida con los cambios del administrador. */
function raasCatalog(): array {
    $catalog = raasDefaultCatalog();
    foreach (raasPriceDoc()['prices'] as $key => $cents) if (isset($catalog[$key]) && is_int($cents) && $cents >= 0) $catalog[$key][1] = (float)($cents / 100);
    return $catalog;
}

/** Cada precio (en centavos) que tuvo $button: el de partida, los que puso el administrador y el vigente. */
function raasPriceVariants(string $button): array {
    $default = raasDefaultCatalog()[$button][1] ?? null;
    if ($default === null) return [];
    $seen = array_filter((array)(raasPriceDoc()['seen'][$button] ?? []), 'is_int');
    $baseline = raasCents($default);
    return array_values(array_unique(array_merge([$baseline, RAAS_LEGACY_PRICE_CENTS[$button] ?? $baseline], $seen, [raasCents(raasPrice($button))])));
}

/** Cambia el precio de una herramienta (null o el de partida: vuelve al de partida). Rige desde ahora; lo ya usado no cambia. */
function raasSetPrice(string $key, ?float $usd, string $by): array {
    $defaults = raasDefaultCatalog();
    if (!isset($defaults[$key])) throw new InvalidArgumentException('Esa herramienta no existe.');
    if ($usd !== null && !(is_finite($usd) && $usd >= 0 && $usd <= RAAS_PRICE_MAX)) throw new InvalidArgumentException('El precio debe estar entre US$0.00 y US$' . number_format(RAAS_PRICE_MAX, 2) . '.');
    $to = $usd === null ? raasCents($defaults[$key][1]) : raasCents($usd);
    $change = null;
    $edit = function (array $doc) use ($key, $to, $by, $defaults, &$change): array {
        $from = (int)($doc['prices'][$key] ?? raasCents($defaults[$key][1]));
        if ($to === raasCents($defaults[$key][1])) unset($doc['prices'][$key]); else $doc['prices'][$key] = $to;
        $seen = array_filter((array)($doc['seen'][$key] ?? []), 'is_int');
        $doc['seen'][$key] = array_values(array_unique(array_merge($seen, [$from, $to])));
        if ($from !== $to) {
            $change = ['key' => $key, 'from' => (float)($from / 100), 'to' => (float)($to / 100), 'at' => time(), 'by' => $by];
            $doc['log'] = array_slice(array_merge([$change], $doc['log']), 0, RAAS_PRICE_LOG);
        }
        return $doc;
    };
    require_once __DIR__ . '/shared-kv.php';
    if (sharedKvEnabled()) {
        sharedKvUpdate(RAAS_PRICES_NS, 'catalog', fn(?string $raw) => ['write', (string)json_encode($edit(raasPricesDecode($raw)), JSON_UNESCAPED_SLASHES)], true);
    } else {
        $h = fopen(raasPricesFile(), 'c+');
        if ($h === false) throw new RuntimeException('raas_prices_storage');
        try {
            flock($h, LOCK_EX);
            $doc = $edit(raasPricesDecode((string)stream_get_contents($h)));
            ftruncate($h, 0); rewind($h); fwrite($h, (string)json_encode($doc, JSON_UNESCAPED_SLASHES)); fflush($h);
        } finally { flock($h, LOCK_UN); fclose($h); }
    }
    raasPriceDoc(true);
    return ['key' => $key, 'price' => (float)($to / 100), 'change' => $change];
}

/** Lo que ve el administrador: cada herramienta con su precio vigente y el de partida, más los últimos cambios. */
function raasPriceAdminView(): array {
    $defaults = raasDefaultCatalog();
    $doc = raasPriceDoc();
    $changedAt = [];
    foreach ($doc['log'] as $c) if (is_array($c) && isset($c['key']) && !isset($changedAt[$c['key']])) $changedAt[$c['key']] = (int)($c['at'] ?? 0);
    $tools = [];
    foreach (raasCatalog() as $key => [$label, $price]) {
        $group = in_array($key, raasServerOnly(), true) ? 'server' : (str_starts_with($key, 'm-') ? 'toolbar' : 'gitbook');
        $unit = $key === 'psot-cert' ? 'certificado' : ($key === 'm-jupyter' ? 'entrada' : 'uso');
        $tool = ['key' => $key, 'label' => $label, 'group' => $group, 'unit' => $unit, 'price' => $price, 'default' => $defaults[$key][1],
            'changed' => raasCents($price) !== raasCents($defaults[$key][1]), 'changedAt' => $changedAt[$key] ?? null];
        if ($unit === 'entrada') $tool['durationSeconds'] = RAAS_ENTRY_WINDOW;
        $tools[] = $tool;
    }
    $labels = raasButtons();
    $log = array_map(fn($c) => ['key' => (string)$c['key'], 'label' => $labels[$c['key']] ?? (string)$c['key'], 'from' => (float)$c['from'], 'to' => (float)$c['to'], 'at' => (int)$c['at']],
        array_values(array_filter($doc['log'], fn($c) => is_array($c) && isset($c['key'], $c['from'], $c['to'], $c['at']))));
    return ['tools' => $tools, 'log' => array_slice($log, 0, 50), 'max' => RAAS_PRICE_MAX];
}

/** Claves que solo cobra el servidor: POST /api/platform-raas las rechaza (Jupyter se cobra al cargar, el PSOT al emitirse). */
function raasServerOnly(): array { return ['m-jupyter', 'psot-cert']; }
/** Una entrada a Jupyter MFA dura tres horas a partir del cobro inicial. */
const RAAS_ENTRY_WINDOW = 3 * 3600;
/** clave => nombre (compatibilidad con quien solo necesita los nombres). */
function raasButtons(): array { return array_map(fn($item) => $item[0], raasCatalog()); }
function raasPrice(string $key): float { return (float)(raasCatalog()[$key][1] ?? 0.0); }

function raasCurrentMonth(): string { return gmdate('Y-m'); }

function raasMonthsToCheck(): array {
    $months = [];
    for ($i = 0; $i < RAAS_MONTHS_KEPT; $i++) $months[] = gmdate('Y-m', strtotime("-{$i} months"));
    return $months;
}

function raasSummarize(array $byButton): array {
    // Claves «botón@centavos»: usos al precio indicado. «botón» sola: usos anteriores a los precios editables.
    $labels = raasButtons();
    $defaults = raasDefaultCatalog();
    $lines = [];
    $totalClicks = 0;
    foreach ($byButton as $raw => $count) {
        if (preg_match('/^([a-z0-9-]+)(?:@(\d{1,6}))?$/D', (string)$raw, $m) !== 1 || !isset($labels[$m[1]])) continue;
        $count = (int)$count;
        if ($count <= 0) continue;
        $cents = isset($m[2]) ? (int)$m[2] : (RAAS_LEGACY_PRICE_CENTS[$m[1]] ?? raasCents($defaults[$m[1]][1]));
        $totalClicks += $count;
        $lines[$m[1] . '@' . $cents] = ['key' => $m[1], 'cents' => $cents, 'count' => ($lines[$m[1] . '@' . $cents]['count'] ?? 0) + $count];
    }
    // una línea por herramienta y precio: si el precio cambió en el mes, cada uso se ve con el que tenía
    $items = array_values(array_map(fn($l) => ['key' => $l['key'], 'label' => $labels[$l['key']], 'count' => $l['count'], 'price' => (float)($l['cents'] / 100), 'usd' => round($l['count'] * $l['cents'] / 100, 2)], $lines));
    usort($items, fn($a, $b) => $b['usd'] <=> $a['usd'] ?: $b['count'] <=> $a['count']);
    $prices = array_map(fn($item) => ['label' => $item[0], 'price' => $item[1]], raasCatalog());
    $prices['m-jupyter']['durationSeconds'] = RAAS_ENTRY_WINDOW;
    return [
        'month' => raasCurrentMonth(),
        'pricing' => 'per-tool',            // cada herramienta tiene su precio (raasCatalog); ya no hay una tarifa única
        'prices' => $prices,
        'items' => $items,
        'totalClicks' => $totalClicks,
        'totalUsd' => round(array_sum(array_column($items, 'usd')), 2),
    ];
}

// ---- Local-file fallback (Redis not configured) ----

function raasDir(): string {
    $dir = __DIR__ . '/data_storage/platform-raas';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    @chmod($dir, 0700);
    return $dir;
}
function raasFile(string $visitorId): string { return raasDir() . '/' . $visitorId . '.json'; }

function raasFileRecordClick(string $visitorId, string $button): array {
    $labels = raasButtons();
    $fh = @fopen(raasFile($visitorId), 'c+');
    if ($fh === false) return raasSummarize([]);
    try {
        flock($fh, LOCK_EX);
        $raw = stream_get_contents($fh);
        $data = $raw !== false && $raw !== '' ? json_decode($raw, true) : null;
        if (!is_array($data)) $data = [];

        $month = raasCurrentMonth();
        if (!isset($data[$month]) || !is_array($data[$month])) $data[$month] = [];
        if (isset($labels[$button])) { $k = raasCounterKey($button); $data[$month][$k] = (int)($data[$month][$k] ?? 0) + 1; }

        $months = array_keys($data);
        rsort($months);
        foreach (array_slice($months, RAAS_MONTHS_KEPT) as $old) unset($data[$old]);

        ftruncate($fh, 0);
        rewind($fh);
        fwrite($fh, json_encode($data, JSON_UNESCAPED_SLASHES));
        fflush($fh);
        return raasSummarize($data[$month]);
    } finally {
        flock($fh, LOCK_UN);
        fclose($fh);
    }
}

function raasFileCounts(string $visitorId): array {
    $raw = @file_get_contents(raasFile($visitorId));
    $data = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
    $month = raasCurrentMonth();
    return is_array($data) && is_array($data[$month] ?? null) ? $data[$month] : [];
}

// ---- Redis-backed storage (durable across redeploys) ----

function raasRedisKey(string $visitorId, string $month, string $button): string {
    return $visitorId . ':' . $month . ':' . $button;
}
/** Contador de un uso: la herramienta con el precio vigente en centavos («3-2@300»). */
function raasCounterKey(string $button): string { return $button . '@' . raasCents(raasPrice($button)); }

/** @return array|null null = Redis unavailable right now, caller falls back to the file. */
function raasRedisRecordClick(string $visitorId, string $button): ?array {
    $labels = raasButtons();
    if (!isset($labels[$button])) return raasRedisRead($visitorId);
    $month = raasCurrentMonth();
    $count = sharedStateIncr('raas', raasRedisKey($visitorId, $month, raasCounterKey($button)), 1, RAAS_TTL);
    if ($count === null) return null;
    return raasRedisRead($visitorId);
}

/** @return array|null null = Redis unavailable right now, caller falls back to the file. */
function raasRedisRead(string $visitorId): ?array {
    $counts = raasRedisCounts($visitorId);
    return $counts === null ? null : raasSummarize($counts);
}

/** @return array|null null = Redis unavailable right now, caller falls back to the file. */
function raasRedisCounts(string $visitorId): ?array {
    $month = raasCurrentMonth();
    $byButton = [];
    if (!sharedStateConfigured()) return null;   // Redis isn't set up at all
    foreach (array_keys(raasButtons()) as $button) {
        // los usos de antes de los precios editables («botón») y los de cada precio que tuvo («botón@centavos»)
        foreach (array_merge([$button], array_map(fn($c) => $button . '@' . $c, raasPriceVariants($button))) as $key) {
            $v = sharedStateGet('raas', raasRedisKey($visitorId, $month, $key));
            if (is_string($v) && is_numeric($v)) $byButton[$key] = (int)$v;
        }
    }
    return $byButton;
}

// ---- Public API ----

/** Records one billable click on $button for this visitor this month, and returns the month's summary. */
function raasRecordClick(string $visitorId, string $button): array {
    if (sharedStateConfigured()) {
        $result = raasRedisRecordClick($visitorId, $button);
        if ($result !== null) return $result;
    }
    return raasFileRecordClick($visitorId, $button);
}

/** This month's counts {button: n} of one bucket (a browser or an account). */
function raasCounts(string $id): array {
    if (sharedStateConfigured()) {
        $counts = raasRedisCounts($id);
        if ($counts !== null) return $counts;
    }
    return raasFileCounts($id);
}

/** Current month's summary without recording anything (for just displaying the running total). */
function raasRead(string $visitorId): array { return raasReadMany([$visitorId]); }

/** One summary over several buckets (this browser + the signed-in account): counts are added per button. */
function raasReadMany(array $ids): array {
    $sum = [];
    foreach (array_unique($ids) as $id) foreach (raasCounts($id) as $button => $n) $sum[$button] = ($sum[$button] ?? 0) + (int)$n;
    return raasSummarize($sum);
}

// ---- Account buckets: charges the server makes to an account, not to a browser ----

/** The bucket of an account, by its id (or its e-mail when the account service did not give the id). Same shape as a visitor id. */
function raasAccountBucket(string $uidOrEmail): string { return substr(hash('sha256', 'raas-account:' . strtolower(trim($uidOrEmail))), 0, 32); }

/** Buckets of the signed-in account (never an invited guest): by id and by e-mail. Empty when nobody is signed in. */
function raasSessionBuckets(): array {
    if (!function_exists('hashcodAuthSession')) require_once __DIR__ . '/platform-auth-lib.php';
    $session = hashcodAuthSession();
    if ($session === null || ($session['guestUntil'] ?? 0) > 0) return [];
    return array_values(array_unique(array_filter([
        ($session['uid'] ?? '') !== '' ? raasAccountBucket((string)$session['uid']) : null,
        ($session['email'] ?? '') !== '' ? raasAccountBucket((string)$session['email']) : null,
    ])));
}

/** Writes one charge in the account's daily journal (platform-journal-lib.php); never stops the request. */
function raasJournal(string $owner, string $label, string $button): void {
    try {
        require_once __DIR__ . '/platform-journal-lib.php';
        pjAppend($owner, 'raas', $label, raasPrice($button));
    } catch (Throwable $e) { error_log('[journal] raas: ' . get_class($e)); }
}

/** Charges one use of $button to an account (['uid' => ?string, 'email' => string], e.g. the owner of a PSOT certificate). */
function raasChargeAccount(array $account, string $button, string $label): array {
    $uid = (string)($account['uid'] ?? '');
    $summary = raasRecordClick(raasAccountBucket($uid !== '' ? $uid : (string)$account['email']), $button);
    if ($uid !== '') raasJournal('u:' . strtolower($uid), $label, $button);
    return $summary;
}

/**
 * One entry to a tool billed per entry (Jupyter MFA): charged to the signed-in account (the browser without one), at most once per
 * RAAS_ENTRY_WINDOW from the initial charge. A reload or a second tab uses the same window without extending it.
 */
function raasChargeEntry(string $button): bool {
    $buckets = raasSessionBuckets();
    $visitor = platformVisitorId();
    $bucket = $buckets[0] ?? $visitor;
    // a new entry that would pass the account's monthly limit is not opened (RaasBudgetExceeded); one already open goes on
    $allowed = raasBudgetAllows(array_merge([$visitor], $buckets), $bucket, $button);
    $claim = null;
    if (sharedStateConfigured()) {
        $entryKey = $bucket . ':' . $button;
        if ($allowed) {
            $claim = sharedStateClaim('raas-entry', $entryKey, RAAS_ENTRY_WINDOW);
            if ($claim === false) return false;
        } elseif (sharedStateGet('claim:raas-entry', $entryKey) !== null) {
            return false; // A paid entry can continue even if the account reaches its spending limit.
        }
    }
    if ($claim === null) {
        $fh = @fopen(raasDir() . '/' . $bucket . '.' . $button . '.entry', 'c+');
        if ($fh === false) return false;
        try {
            flock($fh, LOCK_EX);
            $entry = (string)stream_get_contents($fh);
            $now = time();
            // The old file stored the last load time. Honor its original 30-minute window.
            $expiresAt = str_starts_with($entry, 'expires:') ? (int)substr($entry, 8) : (int)$entry + 1800;
            if ($now < $expiresAt) return false;
            if (!$allowed) throw new RaasBudgetExceeded(raasBudgetGet($bucket)['limit']);
            ftruncate($fh, 0); rewind($fh); fwrite($fh, 'expires:' . ($now + RAAS_ENTRY_WINDOW)); fflush($fh);
        } finally { flock($fh, LOCK_UN); fclose($fh); }
    }
    raasRecordClick($bucket, $button);
    if ($buckets) { require_once __DIR__ . '/platform-journal-lib.php'; raasJournal(pjOwner(), 'Entró a ' . raasButtons()[$button], $button); }
    return true;
}

// ---- Límite de gasto (el teclado «Tu límite» bajo Horas pico, first-screen-branched-menu-build/AmountPad.jsx) ----
// Cada cuenta (o este navegador sin cuenta) puede poner cuánto quiere gastar en RaaS al mes. Es un tope real: lo que pasaría de ahí no
// se cobra ni se abre (POST /api/platform-raas responde 402 «raas_budget», Jupyter MFA no abre una entrada nueva). Lo que emite el
// administrador a una cuenta (certificados PSOT) no se frena: no lo decide la cuenta. Sin límite guardado, nada cambia.
const RAAS_BUDGET_NS = 'raas-budget';
const RAAS_BUDGET_MAX = 9999999.99;              // 7 cifras enteras, lo que cabe en el teclado
const RAAS_AVATARS = ['original', 'mujer'];      // las dos caras Notionists del teclado (CC0, Zoish)

final class RaasBudgetExceeded extends RuntimeException {
    public function __construct(public readonly ?float $limit) { parent::__construct('raas_budget'); }
}

/** El dueño del límite: la cuenta con sesión (su primer bucket) o este navegador. */
function raasBudgetOwner(): string { return raasSessionBuckets()[0] ?? platformVisitorId(); }
function raasBudgetFile(string $owner): string { return raasDir() . '/budget-' . $owner . '.json'; }

function raasBudgetDecode(?string $raw): array {
    $d = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
    $cents = is_array($d) && is_int($d['cents'] ?? null) && $d['cents'] > 0 ? $d['cents'] : null;
    $avatar = is_array($d) && in_array($d['avatar'] ?? null, RAAS_AVATARS, true) ? $d['avatar'] : RAAS_AVATARS[0];
    return ['limit' => $cents === null ? null : (float)($cents / 100), 'avatar' => $avatar, 'at' => is_array($d) && is_int($d['at'] ?? null) ? $d['at'] : null];
}

/** ['limit' => ?float, 'avatar' => string, 'at' => ?int]. Si no se puede leer, no hay límite (nunca frena por un fallo de lectura). */
function raasBudgetGet(string $owner): array {
    if (preg_match('/^[a-f0-9]{32}$/D', $owner) !== 1) return raasBudgetDecode(null);
    try {
        require_once __DIR__ . '/shared-kv.php';
        $raw = sharedKvEnabled() ? sharedKvGet(RAAS_BUDGET_NS, $owner) : (is_file(raasBudgetFile($owner)) ? (string)file_get_contents(raasBudgetFile($owner)) : null);
        return raasBudgetDecode($raw);
    } catch (Throwable $e) {
        error_log('[raas-budget] read: ' . get_class($e));
        return raasBudgetDecode(null);
    }
}

/**
 * Guarda el límite (US$ por mes; null lo quita) y la cara del teclado. Solo cambia lo que se pasa: $limit = false deja el límite como está,
 * $avatar = null deja la cara. Devuelve lo guardado.
 */
function raasBudgetSet(string $owner, float|null|false $limit, ?string $avatar = null): array {
    if (preg_match('/^[a-f0-9]{32}$/D', $owner) !== 1) throw new InvalidArgumentException('Sin cuenta ni navegador reconocido.');
    if ($limit !== false && $limit !== null && !(is_finite($limit) && $limit >= 0.01 && $limit <= RAAS_BUDGET_MAX)) {
        throw new InvalidArgumentException('El límite debe estar entre US$0.01 y US$' . number_format(RAAS_BUDGET_MAX, 2) . '.');
    }
    if ($avatar !== null && !in_array($avatar, RAAS_AVATARS, true)) throw new InvalidArgumentException('Esa cara no existe.');
    $edit = function (?string $raw) use ($limit, $avatar): string {
        $cur = raasBudgetDecode($raw);
        $cents = $limit === false ? ($cur['limit'] === null ? null : raasCents($cur['limit'])) : ($limit === null ? null : raasCents($limit));
        return (string)json_encode(['cents' => $cents, 'avatar' => $avatar ?? $cur['avatar'], 'at' => $limit === false ? $cur['at'] : time()]);
    };
    require_once __DIR__ . '/shared-kv.php';
    if (sharedKvEnabled()) {
        sharedKvUpdate(RAAS_BUDGET_NS, $owner, fn(?string $raw) => ['write', $edit($raw)], true);
    } else {
        $h = fopen(raasBudgetFile($owner), 'c+');
        if ($h === false) throw new RuntimeException('raas_budget_storage');
        try {
            flock($h, LOCK_EX);
            $next = $edit((string)stream_get_contents($h));
            ftruncate($h, 0); rewind($h); fwrite($h, $next); fflush($h);
        } finally { flock($h, LOCK_UN); fclose($h); }
    }
    return raasBudgetGet($owner);
}

/** Si un uso más de $button cabe en el límite del mes de $owner, sumando lo gastado en $buckets. Gratis o sin límite: siempre. */
function raasBudgetAllows(array $buckets, string $owner, string $button): bool {
    $price = raasPrice($button);
    if ($price <= 0) return true;
    $limit = raasBudgetGet($owner)['limit'];
    if ($limit === null) return true;
    return raasCents(raasReadMany($buckets)['totalUsd'] + $price) <= raasCents($limit);
}

/** Lo que ve el teclado: el límite, la cara y cuánto queda este mes. */
function raasBudgetView(string $owner, array $summary): array {
    $b = raasBudgetGet($owner);
    $spent = (float)($summary['totalUsd'] ?? 0);
    return ['limit' => $b['limit'], 'avatar' => $b['avatar'], 'savedAt' => $b['at'], 'spent' => $spent,
        'left' => $b['limit'] === null ? null : max(0.0, round($b['limit'] - $spent, 2)), 'max' => RAAS_BUDGET_MAX];
}

