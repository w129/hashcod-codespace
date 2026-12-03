<?php
declare(strict_types=1);
/**
 * «Tu hora en Hashcod» (docs/HABIT_PLANNER.md): el planificador de husos horarios de la pantalla principal
 * (center-empty-state-build/habit/HabitPlanner.jsx), convertido en un plan de hábito con asistencia real.
 *
 * La persona elige una hora y unos días (una intención de implementación: «si es lunes a las 16:00, abro Hashcod y …»,
 * Gollwitzer y Sheeran 2006, d = 0,65 en 94 pruebas). Mientras está en la plataforma dentro de esa ventana, la página lo
 * avisa y el SERVIDOR, con su propio reloj, apunta el día como cumplido: nada se apunta a mano ni desde el reloj del navegador.
 *
 * - Racha: días planeados seguidos que cumplió (un día no planeado no la rompe).
 * - Fuerza del hábito: suavizado exponencial de Loop Habit Tracker (github.com/iSoron/uhabits, Score.compute, GPLv3; aquí solo
 *   la fórmula, reescrita): m = 0,5^(√f / 13), fuerza = fuerza·m + cumplido·(1 − m), con f = 1 por cada día planeado.
 *   Perdona un día suelto y castiga los huecos repetidos (lo mismo que midieron Lally et al. 2010).
 * - Meta: 66 sesiones, el promedio de días hasta la automaticidad en Lally, van Jaarsveld, Potts y Wardle (2010).
 * - Hitos (variable reward honesto): solo los que de verdad alcanzó (primera sesión, rachas 3/7/14/30/66, 10/30/66/100 sesiones).
 * - Nuevo comienzo (Dai, Milkman y Riis 2014): un lunes o un día 1 sin racha, la tarjeta lo dice.
 * Nada inventado: ni contadores de otras personas, ni escasez falsa, ni cuentas atrás que no existen.
 *
 * Dueño: el mismo que la bitácora (pjOwner: la cuenta con sesión o este navegador). Almacén: PostgreSQL compartido (shared-kv.php)
 * o, sin él, un archivo JSON por dueño con bloqueo.
 */
require_once __DIR__ . '/platform-journal-lib.php';

const HABIT_NS = 'habit';
const HABIT_STEP = 15;            // minutos: el paso del dial
const HABIT_MIN = 30;
const HABIT_MAX = 480;
const HABIT_GRACE = 10;           // minutos antes de empezar que ya cuentan
const HABIT_MAX_PEOPLE = 4;
const HABIT_GOAL = 66;            // Lally et al. 2010
const HABIT_KEEP = 400;           // días cumplidos guardados
const HABIT_STREAKS = [3, 7, 14, 30, 66];
const HABIT_TOTALS = [1, 10, 30, 66, 100];

final class HabitInvalid extends InvalidArgumentException {}

function habitOwner(): string { return pjOwner(); }
function habitNow(): int {
    $clock = getenv('HASHCOD_HABIT_CLOCK');   // solo pruebas: un instante Unix fijo
    return is_string($clock) && ctype_digit($clock) ? (int)$clock : time();
}
function habitDir(): string {
    $dir = __DIR__ . '/data_storage/platform-habit';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}
function habitFile(string $owner): string { return habitDir() . '/' . hash('sha256', $owner) . '.json'; }

function habitDecode(?string $raw): array {
    $d = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
    $d = is_array($d) ? $d : [];
    $days = array_values(array_filter((array)($d['days'] ?? []), fn($x) => is_string($x) && preg_match('/^\d{4}-\d{2}-\d{2}$/D', $x) === 1));
    return ['plan' => is_array($d['plan'] ?? null) ? $d['plan'] : null, 'from' => is_int($d['from'] ?? null) ? $d['from'] : null, 'days' => $days];
}

function habitText(mixed $v, int $max, string $what, bool $required): string {
    if ($v === null) $v = '';
    if (!is_string($v)) throw new HabitInvalid("$what no es un texto.");
    $v = trim((string)preg_replace('/[\x00-\x1F\x7F\s]+/u', ' ', $v));
    if (preg_match('//u', $v) !== 1) throw new HabitInvalid("$what no es un texto válido.");
    if ($required && $v === '') throw new HabitInvalid("Escribe $what.");
    if (mb_strlen($v) > $max) throw new HabitInvalid(ucfirst($what) . " admite hasta $max caracteres.");
    return $v;
}
function habitZone(mixed $tz): string {
    if (!is_string($tz) || !in_array($tz, DateTimeZone::listIdentifiers(), true)) throw new HabitInvalid('Esa zona horaria no existe.');
    return $tz;
}
function habitInt(mixed $v): ?int { return is_int($v) ? $v : (is_float($v) && floor($v) === $v ? (int)$v : null); }

/** Valida y normaliza el plan que manda la tarjeta. */
function habitValidPlan(mixed $in): array {
    if (!is_array($in)) throw new HabitInvalid('Falta el plan.');
    $start = habitInt($in['start'] ?? null);
    $duration = habitInt($in['duration'] ?? null);
    if ($start === null || $start < 0 || $start >= 1440 || $start % HABIT_STEP) throw new HabitInvalid('La hora debe ir en cuartos de hora.');
    if ($duration === null || $duration < HABIT_MIN || $duration > HABIT_MAX || $duration % HABIT_STEP) throw new HabitInvalid('La sesión dura entre 30 minutos y 8 horas, en cuartos de hora.');
    $days = [];
    foreach ((array)($in['days'] ?? []) as $d) {
        $d = habitInt($d);
        if ($d === null || $d < 0 || $d > 6) throw new HabitInvalid('Ese día no existe.');
        $days[$d] = $d;
    }
    if (!$days) throw new HabitInvalid('Elige al menos un día.');
    ksort($days);
    $ws = habitInt($in['workStart'] ?? 9); $we = habitInt($in['workEnd'] ?? 18);
    if ($ws === null || $we === null || $ws < 0 || $we > 24 || $ws >= $we) throw new HabitInvalid('Tu jornada debe empezar antes de terminar.');
    $people = [];
    foreach ((array)($in['people'] ?? []) as $p) {
        if (count($people) >= HABIT_MAX_PEOPLE) throw new HabitInvalid('Puedes añadir hasta ' . HABIT_MAX_PEOPLE . ' personas.');
        if (!is_array($p)) throw new HabitInvalid('Esa persona no es válida.');
        $people[] = ['name' => habitText($p['name'] ?? null, 40, 'el nombre', true), 'timeZone' => habitZone($p['timeZone'] ?? null)];
    }
    return ['start' => $start, 'duration' => $duration, 'days' => array_values($days), 'timeZone' => habitZone($in['timeZone'] ?? null),
        'workStart' => $ws, 'workEnd' => $we, 'intent' => habitText($in['intent'] ?? '', 80, 'lo que vas a hacer', false), 'people' => $people];
}

/** Lee el estado guardado. Si el almacén falla, lanza RuntimeException (la API responde 503). */
function habitRead(string $owner): array {
    if (!pjValidOwner($owner)) return habitDecode(null);
    if (sharedKvEnabled()) return habitDecode(sharedKvGet(HABIT_NS, $owner));
    $f = habitFile($owner);
    return habitDecode(is_file($f) ? (string)file_get_contents($f) : null);
}

/** Cambia el estado con bloqueo: $edit recibe el estado y devuelve el nuevo. */
function habitWrite(string $owner, callable $edit): array {
    if (!pjValidOwner($owner)) throw new HabitInvalid('Sin cuenta ni navegador reconocido.');
    $out = null;
    $apply = function (?string $raw) use ($edit, &$out): string {
        $out = $edit(habitDecode($raw));
        $out['days'] = array_slice(array_values(array_unique($out['days'])), -HABIT_KEEP);
        sort($out['days']);
        return (string)json_encode(['v' => 1] + $out, JSON_UNESCAPED_UNICODE);
    };
    if (sharedKvEnabled()) {
        sharedKvUpdate(HABIT_NS, $owner, fn(?string $raw) => ['write', $apply($raw)], true);
        return $out;
    }
    $h = fopen(habitFile($owner), 'c+');
    if ($h === false) throw new RuntimeException('habit_storage');
    try {
        flock($h, LOCK_EX);
        $next = $apply((string)stream_get_contents($h));
        ftruncate($h, 0); rewind($h); fwrite($h, $next); fflush($h);
    } finally { flock($h, LOCK_UN); fclose($h); }
    return $out;
}

function habitSavePlan(string $owner, mixed $plan, ?int $now = null): array {
    $plan = habitValidPlan($plan);
    $now ??= habitNow();
    return habitWrite($owner, fn(array $s) => ['plan' => $plan, 'from' => $s['from'] ?? $now, 'days' => $s['days']]);
}
/** Quitar el plan borra también la historia: empezar de cero de verdad. */
function habitClear(string $owner): array {
    return habitWrite($owner, fn(array $s) => ['plan' => null, 'from' => null, 'days' => []]);
}

/** Inicio (instante) de la sesión del día local $date (Y-m-d). */
function habitStartAt(array $plan, string $date): int {
    $d = DateTimeImmutable::createFromFormat('!Y-m-d', $date, new DateTimeZone($plan['timeZone']));
    return $d->setTime(intdiv($plan['start'], 60), $plan['start'] % 60)->getTimestamp();
}
function habitLocalDate(array $plan, int $t, int $offsetDays = 0): DateTimeImmutable {
    $d = (new DateTimeImmutable('@' . $t))->setTimezone(new DateTimeZone($plan['timeZone']))->setTime(0, 0);
    return $offsetDays ? $d->modify(($offsetDays > 0 ? '+' : '') . $offsetDays . ' day') : $d;
}
function habitPlanned(array $plan, DateTimeImmutable $d): bool { return in_array((int)$d->format('w'), $plan['days'], true); }

/** El día (Y-m-d) cuya sesión está abierta ahora (10 minutos antes del inicio hasta el final), o null. */
function habitWindowDate(array $plan, int $now): ?string {
    foreach ([-1, 0, 1] as $off) {
        $d = habitLocalDate($plan, $now, $off);
        if (!habitPlanned($plan, $d)) continue;
        $s = habitStartAt($plan, $d->format('Y-m-d'));
        if ($now >= $s - HABIT_GRACE * 60 && $now < $s + $plan['duration'] * 60) return $d->format('Y-m-d');
    }
    return null;
}

/** Racha, fuerza, semana y próxima sesión, todo desde los días cumplidos y el reloj del servidor. */
function habitStats(array $state, int $now): ?array {
    $plan = $state['plan'];
    if ($plan === null) return null;
    $done = array_flip($state['days']);
    $from = $state['from'] ?? $now;
    $today = habitLocalDate($plan, $now);
    $cursor = habitLocalDate($plan, max($from, $now - HABIT_KEEP * 86400));
    $timeline = [];   // [fecha, 'done'|'missed'|'pending'] solo de días planeados
    $m = 0.5 ** (1 / 13);
    $strength = 0.0; $streak = 0; $best = 0; $run = 0; $total = 0;
    for ($guard = 0; $cursor <= $today && $guard < HABIT_KEEP + 2; $guard++, $cursor = $cursor->modify('+1 day')) {
        if (!habitPlanned($plan, $cursor)) continue;
        $date = $cursor->format('Y-m-d');
        $end = habitStartAt($plan, $date) + $plan['duration'] * 60;
        if ($end <= $from && !isset($done[$date])) continue;      // ya había pasado cuando guardó el plan
        $status = isset($done[$date]) ? 'done' : ($now < $end ? 'pending' : 'missed');
        $timeline[$date] = $status;
        if ($status === 'pending') continue;
        $hit = $status === 'done' ? 1.0 : 0.0;
        $strength = $strength * $m + $hit * (1 - $m);
        $run = $hit ? $run + 1 : 0;
        $best = max($best, $run);
        $total += (int)$hit;
    }
    $streak = $run;
    // los días cumplidos antes de «from» (por ejemplo, de un plan anterior) también cuentan para la meta
    $total = max($total, count($state['days']));

    $monday = $today->modify('-' . (((int)$today->format('w') + 6) % 7) . ' day');
    $week = [];
    for ($i = 0; $i < 7; $i++) {
        $d = $monday->modify("+$i day"); $date = $d->format('Y-m-d');
        $status = !habitPlanned($plan, $d) ? 'off' : ($timeline[$date] ?? ($d > $today ? 'next' : (isset($done[$date]) ? 'done' : 'off')));
        $week[] = ['date' => $date, 'weekday' => (int)$d->format('w'), 'status' => $status, 'today' => $date === $today->format('Y-m-d')];
    }

    $next = null;
    for ($off = -1; $off <= 8 && $next === null; $off++) {
        $d = habitLocalDate($plan, $now, $off);
        if (!habitPlanned($plan, $d)) continue;
        $s = habitStartAt($plan, $d->format('Y-m-d')); $e = $s + $plan['duration'] * 60;
        if ($e > $now) $next = ['date' => $d->format('Y-m-d'), 'start' => $s, 'end' => $e, 'live' => $now >= $s - HABIT_GRACE * 60,
            'done' => isset($done[$d->format('Y-m-d')])];
    }
    $landmark = $streak === 0 ? ($today->format('j') === '1' ? 'mes' : ($today->format('N') === '1' ? 'lunes' : null)) : null;
    return ['streak' => $streak, 'best' => $best, 'total' => $total, 'goal' => HABIT_GOAL, 'strength' => round($strength * 100, 1),
        'week' => $week, 'next' => $next, 'landmark' => $landmark, 'today' => $today->format('Y-m-d'),
        'missedLast' => ($last = array_values(array_filter($timeline, fn($s) => $s !== 'pending'))) ? end($last) === 'missed' : false];
}

/** Apunta la sesión de ahora si la ventana está abierta (reloj del servidor). Devuelve [contó, hito|null]. */
function habitCheckin(string $owner, ?int $now = null): array {
    $now ??= habitNow();
    $before = habitRead($owner);
    if ($before['plan'] === null) return [false, null];
    $date = habitWindowDate($before['plan'], $now);
    if ($date === null || in_array($date, $before['days'], true)) return [false, null];
    $prev = habitStats($before, $now);
    $after = habitWrite($owner, function (array $s) use ($date) { $s['days'][] = $date; return $s; });
    $stats = habitStats($after, $now);
    $milestone = null;
    if ($stats['total'] > $prev['total'] && in_array($stats['total'], HABIT_TOTALS, true)) $milestone = ['kind' => 'total', 'value' => $stats['total']];
    if ($stats['streak'] > $prev['streak'] && in_array($stats['streak'], HABIT_STREAKS, true)) $milestone = ['kind' => 'streak', 'value' => $stats['streak']];
    return [true, $milestone];
}

function habitView(string $owner, ?int $now = null): array {
    $now ??= habitNow();
    $state = habitRead($owner);
    return ['now' => $now, 'plan' => $state['plan'], 'stats' => habitStats($state, $now), 'grace' => HABIT_GRACE,
        'limits' => ['min' => HABIT_MIN, 'max' => HABIT_MAX, 'step' => HABIT_STEP, 'people' => HABIT_MAX_PEOPLE]];
}
