<?php
declare(strict_types=1);
/**
 * Horas pico (docs/PEAK_HOURS.md): la tarjeta «Horas pico» de la pantalla principal (first-screen-branched-menu-build/PeakHoursCard.jsx)
 * y el freno real de las herramientas a esas horas.
 *
 * - ERDT (Ecosystem of rapid-deployment tools), 12:00: la plataforma va lenta 30 minutos (cada herramienta tarda en abrir y cada
 *   llamada a una herramienta espera en el servidor).
 * - TBU (Tool-based usage), 00:00, 16:00, 18:00 y 20:00: las herramientas no se pueden usar durante 30 minutos (el cliente no las abre
 *   y el servidor responde 403 «peak_pause» en sus rutas, platformPeriodGuard(true)).
 * - En la tarjeta, la hora de cada evento sale en ROJO y la hora anterior en AMARILLO.
 * - HUM (Hours when you use it most) y Database salen de la bitácora real de la persona (platform-journal-lib.php), últimos 30 días:
 *   HUM con todo lo que hizo (entradas, herramientas abiertas, archivos subidos), Database con lo que guardó (archivos subidos a Files).
 *   Rojo: sus horas de más uso o de más guardado; amarillo: horas con menos. Son informativas: no frenan nada.
 * Las horas son de la plataforma: República Dominicana (America/Santo_Domingo, UTC−4 todo el año), configurable con HASHCOD_PEAK_TZ;
 * el servidor no se fía de la zona que manda el navegador, para que nadie se salte una pausa cambiando su reloj.
 */
require_once __DIR__ . '/platform-journal-lib.php';

const PEAK_SLOT = 1800;          // media hora: lo que dura cada evento y cada barra de la tarjeta
const PEAK_WARN = 3600;          // la hora anterior, en amarillo
const PEAK_SLOW_US = 900000;     // ERDT: espera de cada llamada a una herramienta en el servidor
const PEAK_HISTORY_DAYS = 30;
/** key => [sigla, nombre, efecto, horas «HH:MM» de la plataforma]. */
const PEAK_EVENTS = [
    'erdt' => ['ERDT', 'Ecosystem of rapid-deployment tools', 'slow', ['12:00']],
    'tbu' => ['TBU', 'Tool-based usage', 'pause', ['00:00', '16:00', '18:00', '20:00']],
];

function peakZone(): DateTimeZone {
    $name = (string)(getenv('HASHCOD_PEAK_TZ') ?: 'America/Santo_Domingo');
    return in_array($name, DateTimeZone::listIdentifiers(), true) ? new DateTimeZone($name) : new DateTimeZone('America/Santo_Domingo');
}
/** Ahora. HASHCOD_PEAK_CLOCK (un instante Unix) solo para las pruebas, que necesitan estar dentro o fuera de una pausa. */
function peakNow(): int {
    $clock = getenv('HASHCOD_PEAK_CLOCK');
    return is_string($clock) && ctype_digit($clock) ? (int)$clock : time();
}
/** Medianoche (en la zona de la plataforma) del día de $t. */
function peakDayStart(int $t): int {
    return (new DateTimeImmutable('@' . $t))->setTimezone(peakZone())->setTime(0, 0)->getTimestamp();
}
/** «HH:MM» de $t en la zona de la plataforma. */
function peakClock(int $t): string { return (new DateTimeImmutable('@' . $t))->setTimezone(peakZone())->format('H:i'); }

/** Cada ocurrencia de los eventos de ayer, hoy y mañana: [key, effect, start, end], en orden. */
function peakOccurrences(int $now): array {
    $out = [];
    $today = (new DateTimeImmutable('@' . $now))->setTimezone(peakZone())->setTime(0, 0);
    foreach ([-1, 0, 1] as $offset) {
        $day = $today->modify(($offset >= 0 ? '+' : '') . $offset . ' day');
        foreach (PEAK_EVENTS as $key => [, , $effect, $times]) {
            foreach ($times as $hhmm) {
                [$h, $m] = array_map('intval', explode(':', $hhmm));
                $start = $day->setTime($h, $m)->getTimestamp();
                $out[] = ['key' => $key, 'effect' => $effect, 'start' => $start, 'end' => $start + PEAK_SLOT];
            }
        }
    }
    usort($out, fn($a, $b) => $a['start'] <=> $b['start']);
    return $out;
}

/**
 * Qué pasa ahora: «pause» (TBU en curso), «slow» (ERDT en curso), «warn» (un evento empieza dentro de una hora) u «ok».
 * Una pausa manda sobre la lentitud si coinciden.
 */
function peakState(?int $now = null): array {
    $now ??= peakNow();
    $active = array_values(array_filter(peakOccurrences($now), fn($o) => $o['start'] <= $now && $now < $o['end']));
    usort($active, fn($a, $b) => ($a['effect'] === 'pause' ? 0 : 1) <=> ($b['effect'] === 'pause' ? 0 : 1));
    if ($active) {
        $o = $active[0];
        return ['mode' => $o['effect'], 'key' => $o['key'], 'start' => $o['start'], 'end' => $o['end']];
    }
    foreach (peakOccurrences($now) as $o) {
        if ($o['start'] > $now && $o['start'] - $now <= PEAK_WARN) return ['mode' => 'warn', 'key' => $o['key'], 'effect' => $o['effect'], 'start' => $o['start'], 'end' => $o['end']];
    }
    return ['mode' => 'ok'];
}

/** Las 48 medias horas de hoy de un evento: «down» (rojo) en el evento, «degraded» (amarillo) en la hora anterior, «up» el resto. */
function peakEventSlots(string $key, int $dayStart): array {
    $slots = array_fill(0, 48, 'up');
    $events = array_filter(peakOccurrences($dayStart + 43200), fn($o) => $o['key'] === $key);
    foreach ($events as $o) {
        for ($i = 0; $i < 48; $i++) {
            $s = $dayStart + $i * PEAK_SLOT;
            if ($s >= $o['start'] && $s < $o['end']) $slots[$i] = 'down';
            elseif ($slots[$i] !== 'down' && $s >= $o['start'] - PEAK_WARN && $s < $o['start']) $slots[$i] = 'degraded';
        }
    }
    return $slots;
}

/** Cuántos registros de la bitácora hay en cada hora (0–23, hora de la plataforma), de los tipos $kinds, en los últimos 30 días. */
function peakHourCounts(array $entries, array $kinds, int $now): array {
    $counts = array_fill(0, 24, 0);
    $from = $now - PEAK_HISTORY_DAYS * 86400;
    $zone = peakZone();
    foreach ($entries as $e) {
        $t = (int)($e['t'] ?? 0);
        if ($t < $from || !in_array((string)($e['kind'] ?? ''), $kinds, true)) continue;
        $counts[(int)(new DateTimeImmutable('@' . $t))->setTimezone($zone)->format('G')]++;
    }
    return $counts;
}
/**
 * Rojo/amarillo por hora: rojo en las horas de más uso (al menos el 60 % de la hora más alta y al menos $redMin registros),
 * amarillo en las demás horas con algo, nada («none») sin registros.
 */
function peakLevels(array $counts, int $redMin): array {
    $max = max($counts);
    $red = max($redMin, (int)ceil($max * 0.6));
    return array_map(fn($c) => $c === 0 ? 'none' : ($c >= $red ? 'down' : 'degraded'), $counts);
}
/** De 24 horas a 48 medias horas (las dos mitades de una hora llevan su nivel). */
function peakHoursToSlots(array $levels): array {
    $slots = [];
    foreach ($levels as $level) { $slots[] = $level; $slots[] = $level; }
    return $slots;
}

/** Lo que pinta la tarjeta: las cuatro filas con sus 48 barras de hoy, el estado de ahora y la hora de la plataforma. */
function peakReport(string $owner, ?int $now = null): array {
    $now ??= peakNow();
    $dayStart = peakDayStart($now);
    $services = [];
    foreach (PEAK_EVENTS as $key => [$short, $full, $effect, $times]) {
        $next = null;
        foreach (peakOccurrences($now) as $o) if ($o['key'] === $key && $o['end'] > $now) { $next = $o; break; }
        $services[] = ['key' => $key, 'name' => $short, 'full' => $full, 'effect' => $effect, 'times' => $times,
            'slots' => peakEventSlots($key, $dayStart),
            'active' => $next !== null && $next['start'] <= $now,
            'next' => $next ? ['start' => $next['start'], 'end' => $next['end'], 'clock' => peakClock($next['start'])] : null];
    }
    $entries = pjValidOwner($owner) ? (pjEntries($owner)['entries'] ?? []) : [];
    foreach ([['hum', 'HUM', 'Hours when you use it most', ['visit', 'raas', 'upload'], 2], ['database', 'Database', 'Lo que guardas en las herramientas', ['upload'], 3]] as [$key, $short, $full, $kinds, $redMin]) {
        $counts = peakHourCounts($entries, $kinds, $now);
        $top = array_sum($counts) > 0 ? array_search(max($counts), $counts, true) : null;
        $services[] = ['key' => $key, 'name' => $short, 'full' => $full, 'effect' => 'info', 'counts' => $counts, 'total' => array_sum($counts),
            'top' => $top === null ? null : sprintf('%02d:00', $top), 'slots' => peakHoursToSlots(peakLevels($counts, $redMin))];
    }
    $state = peakState($now);
    $zone = peakZone();
    return ['now' => $now, 'dayStart' => $dayStart, 'timeZone' => $zone->getName(),
        'utcOffset' => (new DateTimeImmutable('@' . $now))->setTimezone($zone)->format('P'),
        'slot' => intdiv($now - $dayStart, PEAK_SLOT), 'days' => PEAK_HISTORY_DAYS, 'state' => $state, 'services' => $services,
        // what the main screen's gate needs to stop or slow a tool at the right second without asking again (lib/peak-gate.js)
        'windows' => array_values(array_map(fn($o) => ['key' => $o['key'], 'effect' => $o['effect'], 'start' => $o['start'], 'end' => $o['end']],
            array_filter(peakOccurrences($now), fn($o) => $o['end'] > $now)))];
}

/**
 * El freno en el servidor, para las rutas de herramientas (platformPeriodGuard(true)): en una pausa TBU, 403 «peak_pause» con
 * Retry-After hasta que termine; en ERDT, cada llamada espera PEAK_SLOW_US. HASHCOD_PEAK_OFF=1 lo apaga (emergencias).
 */
function peakGuard(): void {
    if (getenv('HASHCOD_PEAK_OFF') === '1') return;
    $state = peakState();
    if ($state['mode'] === 'slow') { usleep(PEAK_SLOW_US); return; }
    if ($state['mode'] !== 'pause') return;
    http_response_code(403);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('Retry-After: ' . max(1, $state['end'] - peakNow()));
    echo json_encode(['ok' => false, 'code' => 'peak_pause', 'until' => $state['end'],
        'error' => 'Hora pico (TBU): las herramientas vuelven a las ' . peakClock($state['end']) . ' (hora de la plataforma).'], JSON_UNESCAPED_UNICODE);
    exit;
}
