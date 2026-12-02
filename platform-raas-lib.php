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
 * Precio por uso de cada herramienta (US$ por cada vez que se abre de verdad), según lo que cuesta servirla:
 *   0.15–0.29  trabajan solo en tu navegador (no gastan servidor)
 *   0.35–0.59  usan el servidor (procesar, guardar, publicar, buscar)
 *   0.69–0.99  IA, entrenamiento o firma con sello de tiempo
 *   1.19–1.49  varias IA a la vez, máquinas o nubes emuladas
 *   1.00       Editor de skills (decisión del dueño, 2026-12-02)
 *   0.80       PdfCraft · 3.00 Hashcod Craft (decisión del dueño, 2026-12-02; las dos entradas de Craft, Toolbook y paginador, usan «3-2»)
 * Files, Buzón y Manual son la base de la plataforma: no se cobran ni se anotan.
 * Claves: las del Toolbook (ToolbookPanel.jsx, «1-1»…) y las de la barra de herramientas (data-raas en entry.jsx, «m-…»).
 * @return array<string, array{0:string,1:float}> clave => [nombre, precio]
 */
function raasCatalog(): array {
    return [
        // Toolbook
        '1-1' => ['Cuaderno de IA', 0.79], '1-2' => ['Diagramas', 0.39], '1-3' => ['Backend', 0.89], '1-4' => ['drawDB', 0.29],
        '2-1' => ['Empaquetador', 0.25], '2-2' => ['Espacio de agentes', 0.49], '2-3' => ['Hashcod Bash', 0.29], '2-4' => ['Constructor visual', 0.59],
        '3-1' => ['Escáner OCR', 0.29], '3-2' => ['Hashcod Craft', 3.00], '3-3' => ['Anatomy', 0.79], '3-4' => ['OpenCode', 0.29],
        '4-1' => ['OpenDesign', 0.59], '4-2' => ['TwinDesk', 0.49], '4-3' => ['Instalador APK', 0.15], '4-4' => ['Sistema de Diseño', 0.29],
        '5-1' => ['OpenFilm Studio', 0.99], '5-2' => ['Enviar archivos', 0.19], '5-3' => ['Mis servidores', 0.69],
        // Barra de herramientas de la pantalla principal
        'm-pdf' => ['Analizar PDF', 0.35], 'm-hin' => ['Fábrica de miniredes', 0.89], 'm-analysis' => ['Biblioteca de análisis', 0.25],
        'm-apk' => ['ApkStart', 0.15], 'm-jupyter' => ['Jupyter MFA', 0.39], 'm-forms' => ['Formularios PSOT', 0.20],
        'm-seal' => ['Constancias de activos', 0.99], 'm-cloudroom' => ['Cloudroom', 1.49], 'm-ubuntu' => ['Ubuntu Server', 0.59],
        'm-mail' => ['Correo (Mailflare)', 0.15], 'm-sherlock' => ['Sherlock', 0.59], 'm-cloud-services' => ['Hashcod Cloud Services', 1.19],
        'm-pdfcraft' => ['PdfCraft', 0.80],   // página 1 del paginador: al abrirse de verdad (PdfcraftTool.jsx, onOpened)
        'm-skills' => ['Editor de skills', 1.00],   // una vez por pestaña, en el primer cambio real (lib/platform-raas.js)
    ];
}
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
    $labels = raasButtons();
    $items = [];
    $totalClicks = 0;
    foreach ($byButton as $key => $count) {
        if (!isset($labels[$key])) continue;
        $count = (int)$count;
        if ($count <= 0) continue;
        $totalClicks += $count;
        $items[] = ['key' => $key, 'label' => $labels[$key], 'count' => $count, 'price' => raasPrice($key), 'usd' => round($count * raasPrice($key), 2)];
    }
    usort($items, fn($a, $b) => $b['usd'] <=> $a['usd'] ?: $b['count'] <=> $a['count']);
    return [
        'month' => raasCurrentMonth(),
        'pricing' => 'per-tool',            // cada herramienta tiene su precio (raasCatalog); ya no hay una tarifa única
        'prices' => array_map(fn($item) => ['label' => $item[0], 'price' => $item[1]], raasCatalog()),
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
        if (isset($labels[$button])) $data[$month][$button] = (int)($data[$month][$button] ?? 0) + 1;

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

function raasFileRead(string $visitorId): array {
    $raw = @file_get_contents(raasFile($visitorId));
    $data = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
    $month = raasCurrentMonth();
    $byButton = is_array($data) && is_array($data[$month] ?? null) ? $data[$month] : [];
    return raasSummarize($byButton);
}

// ---- Redis-backed storage (durable across redeploys) ----

function raasRedisKey(string $visitorId, string $month, string $button): string {
    return $visitorId . ':' . $month . ':' . $button;
}

/** @return array|null null = Redis unavailable right now, caller falls back to the file. */
function raasRedisRecordClick(string $visitorId, string $button): ?array {
    $labels = raasButtons();
    if (!isset($labels[$button])) return raasRedisRead($visitorId);
    $month = raasCurrentMonth();
    $count = sharedStateIncr('raas', raasRedisKey($visitorId, $month, $button), 1, RAAS_TTL);
    if ($count === null) return null;
    return raasRedisRead($visitorId);
}

/** @return array|null null = Redis unavailable right now, caller falls back to the file. */
function raasRedisRead(string $visitorId): ?array {
    $month = raasCurrentMonth();
    $byButton = [];
    foreach (array_keys(raasButtons()) as $button) {
        $v = sharedStateGet('raas', raasRedisKey($visitorId, $month, $button));
        if ($v === null && !sharedStateConfigured()) return null;   // not just an empty count: Redis isn't set up at all
        if (is_string($v) && is_numeric($v)) $byButton[$button] = (int)$v;
    }
    return raasSummarize($byButton);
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

/** Current month's summary without recording anything (for just displaying the running total). */
function raasRead(string $visitorId): array {
    if (sharedStateConfigured()) {
        $result = raasRedisRead($visitorId);
        if ($result !== null) return $result;
    }
    return raasFileRead($visitorId);
}

