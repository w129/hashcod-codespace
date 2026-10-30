<?php
declare(strict_types=1);
require_once __DIR__ . '/platform-visits-lib.php';
require_once __DIR__ . '/shared-state.php';

// RaaS pricing (Toolbook pay-per-use, alongside the fixed Mensual/Anual plans): US$0.67 per real tool
// action. Billable actions are Toolbook slot opens only (ToolbookPanel.jsx's TOOLS map) — recorded by
// the client only when the click actually opened the tool (the visitor already had Hashcod Pro or the
// free trial active), never on a click that only showed the "Pro required" prompt. Counted per visitor,
// per calendar month, under the same signed visitor cookie platform-visits-lib.php already issues.
//
// Storage: when Redis is configured (REDIS_URL — the Railway Redis plugin, same as every other
// cross-instance counter in shared-state.php), each (visitor, month, button) is its own atomically
// incremented Redis key, so a redeploy or container restart never erases a running total. Without
// Redis it falls back to one JSON file per visitor (same data shape, file-locked for atomicity): that
// survives a page reload and ordinary traffic, just not a redeploy — the one gap Redis closes.
const RAAS_RATE_USD = 0.67;
const RAAS_MONTHS_KEPT = 3;        // current month plus two prior, enough to review before closing the bill
const RAAS_TTL = 95 * 86400;       // a little over 3 months, so a key never outlives RAAS_MONTHS_KEPT

// Mirrors ToolbookPanel.jsx's TOOLS map (slot id -> label). Keep the two in step.
function raasButtons(): array {
    return [
        '1-1' => 'Cuaderno de IA', '1-2' => 'Diagramas', '1-3' => 'Backend', '1-4' => 'drawDB',
        '2-1' => 'Empaquetador', '2-2' => 'Espacio de agentes', '2-3' => 'Hashcod Bash', '2-4' => 'Constructor visual',
        '3-1' => 'Escáner OCR', '3-2' => 'Hashcod Craft', '3-3' => 'Anatomy', '3-4' => 'OpenCode',
        '4-1' => 'OpenDesign', '5-2' => 'Enviar archivos',
    ];
}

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
        $items[] = ['key' => $key, 'label' => $labels[$key], 'count' => $count, 'usd' => round($count * RAAS_RATE_USD, 2)];
    }
    usort($items, fn($a, $b) => $b['count'] <=> $a['count']);
    return [
        'month' => raasCurrentMonth(),
        'rate' => RAAS_RATE_USD,
        'items' => $items,
        'totalClicks' => $totalClicks,
        'totalUsd' => round($totalClicks * RAAS_RATE_USD, 2),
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

