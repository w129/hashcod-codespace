<?php
declare(strict_types=1);
require_once __DIR__ . '/mldsa-access.php';

// One signed, HttpOnly, anonymous visitor id per browser (same signing as every other platform cookie:
// mldsaSeal/mldsaOpen, host-bound). Not an account: it exists before "Entrar" and survives it, so the
// activity graph below the calendar has something to count from the very first page load.
const PLATFORM_VISITS_COOKIE = 'hashcod_visitor_v1';
const PLATFORM_VISITS_TTL = 400 * 86400;        // a little over a year: enough to always cover the 52-week graph
const PLATFORM_VISITS_WEEKS = 53;               // one week of slack over the 52 the graph renders

function platformVisitorId(): string {
    $raw = (string)($_COOKIE[PLATFORM_VISITS_COOKIE] ?? '');
    $data = $raw !== '' ? mldsaOpen($raw) : null;
    if (is_array($data) && ($data['kind'] ?? '') === 'visitor-v1'
        && hash_equals((string)($data['host'] ?? ''), mldsaHost())
        && is_string($data['id'] ?? null) && preg_match('/^[a-f0-9]{32}$/D', $data['id'])) {
        return $data['id'];
    }
    $id = bin2hex(random_bytes(16));
    mldsaCookie(PLATFORM_VISITS_COOKIE, mldsaSeal(['kind' => 'visitor-v1', 'host' => mldsaHost(), 'id' => $id]), time() + PLATFORM_VISITS_TTL);
    return $id;
}

function platformVisitsDir(): string {
    $dir = __DIR__ . '/data_storage/platform-visits';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    @chmod($dir, 0700);
    return $dir;
}

function platformVisitsFile(string $visitorId): string {
    return platformVisitsDir() . '/' . $visitorId . '.json';
}

/**
 * La zona horaria de quien usa la plataforma: el navegador la manda en «X-Hashcod-Time-Zone» (Intl, p. ej. «America/Lima»).
 * Solo se acepta un nombre IANA real; si falta o no es válido, UTC. Así «hoy» es el día de la persona y no el del servidor.
 */
function hashcodClientTimeZone(): DateTimeZone {
    static $zone = null;
    if ($zone !== null) return $zone;
    $name = trim((string)($_SERVER['HTTP_X_HASHCOD_TIME_ZONE'] ?? ''));
    $valid = $name !== '' && strlen($name) <= 64 && preg_match('#^[A-Za-z0-9_+\-/]+$#D', $name) === 1
        && in_array($name, DateTimeZone::listIdentifiers(), true);
    return $zone = new DateTimeZone($valid ? $name : 'UTC');
}
/** La fecha (AAAA-MM-DD) de un instante en la zona horaria de la persona. */
function hashcodClientDay(int $t): string { return (new DateTimeImmutable('@' . $t))->setTimezone(hashcodClientTimeZone())->format('Y-m-d'); }

/** Records one visit "today" (in the person's time zone) for this visitor and returns every day on file, oldest first. */
function platformVisitRecord(string $visitorId): array {
    $fh = @fopen(platformVisitsFile($visitorId), 'c+');
    if ($fh === false) return [];
    try {
        flock($fh, LOCK_EX);
        $raw = stream_get_contents($fh);
        $data = $raw !== false && $raw !== '' ? json_decode($raw, true) : null;
        if (!is_array($data)) $data = [];

        $today = hashcodClientDay(time());
        $data[$today] = (int)($data[$today] ?? 0) + 1;

        // Bounded file: never keep more than the graph can ever show.
        $cutoff = hashcodClientDay(time() - PLATFORM_VISITS_WEEKS * 7 * 86400);
        foreach (array_keys($data) as $day) {
            if (!is_string($day) || $day < $cutoff) unset($data[$day]);
        }

        ftruncate($fh, 0);
        rewind($fh);
        fwrite($fh, json_encode($data, JSON_UNESCAPED_SLASHES));
        fflush($fh);
        ksort($data);
        return $data;
    } finally {
        flock($fh, LOCK_UN);
        fclose($fh);
    }
}
