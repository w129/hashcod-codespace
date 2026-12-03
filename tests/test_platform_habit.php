<?php
declare(strict_types=1);
// «Tu hora en Hashcod» (platform-habit-lib.php) con la librería real y su almacén de archivos: validar el plan, la ventana de asistencia
// (reloj del servidor, 10 minutos antes hasta el final, también cruzando medianoche y con cambio de hora), la racha, la fuerza de Loop
// Habit Tracker, la semana, la próxima sesión, los hitos y quitar el plan.
//   php tests/test_platform_habit.php
putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
require dirname(__DIR__) . '/platform-habit-lib.php';
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }
function throws(callable $fn, string $needle): bool { try { $fn(); } catch (HabitInvalid $e) { return str_contains($e->getMessage(), $needle); } return false; }
function at(string $local, string $tz = 'America/Santo_Domingo'): int { return (new DateTimeImmutable($local, new DateTimeZone($tz)))->getTimestamp(); }

check(!sharedKvEnabled(), 'la prueba usa el almacén de archivos');
$owner = 'v:' . bin2hex(random_bytes(16));
$other = 'v:' . bin2hex(random_bytes(16));
register_shutdown_function(fn() => array_map(fn($o) => @unlink(habitFile($o)), [$owner, $other]));

$plan = ['start' => 16 * 60, 'duration' => 60, 'days' => [1, 3, 5], 'timeZone' => 'America/Santo_Domingo', 'workStart' => 9, 'workEnd' => 18,
    'intent' => "  terminar\x07 el diseño  ", 'people' => [['name' => 'Lucía', 'timeZone' => 'Europe/Madrid']]];

// validar
check(throws(fn() => habitValidPlan(['start' => 16 * 60 + 5] + $plan), 'cuartos de hora'), 'la hora va en cuartos de hora');
check(throws(fn() => habitValidPlan(['duration' => 15] + $plan), 'entre 30 minutos'), 'menos de 30 minutos: rechazado');
check(throws(fn() => habitValidPlan(['duration' => 495] + $plan), '8 horas'), 'más de 8 horas: rechazado');
check(throws(fn() => habitValidPlan(['days' => []] + $plan), 'al menos un día'), 'sin días: rechazado');
check(throws(fn() => habitValidPlan(['days' => [7]] + $plan), 'no existe'), 'un día 7 no existe');
check(throws(fn() => habitValidPlan(['timeZone' => 'Mars/Base'] + $plan), 'zona horaria'), 'zona inventada: rechazada');
check(throws(fn() => habitValidPlan(['workStart' => 18, 'workEnd' => 9] + $plan), 'antes de terminar'), 'jornada al revés: rechazada');
check(throws(fn() => habitValidPlan(['intent' => str_repeat('a', 81)] + $plan), 'hasta 80'), 'intención de más de 80: rechazada');
check(throws(fn() => habitValidPlan(['people' => array_fill(0, 5, ['name' => 'X', 'timeZone' => 'UTC'])] + $plan), 'hasta 4'), 'más de 4 personas: rechazado');
check(throws(fn() => habitValidPlan(['people' => [['name' => ' ', 'timeZone' => 'UTC']]] + $plan), 'el nombre'), 'persona sin nombre: rechazada');
check(throws(fn() => habitSavePlan('../x', $plan), 'Sin cuenta'), 'dueño inválido: rechazado');
$clean = habitValidPlan($plan);
check($clean['intent'] === 'terminar el diseño' && $clean['people'][0] === ['name' => 'Lucía', 'timeZone' => 'Europe/Madrid'], 'texto limpio (sin controles ni espacios)');

check(habitView($owner, at('2026-11-30 10:00'))['plan'] === null && habitCheckin($owner, at('2026-11-30 16:10')) === [false, null], 'sin plan: nada que apuntar');

// lunes 30 nov 10:00: guarda L/X/V 16:00–17:00
habitSavePlan($owner, $plan, at('2026-11-30 10:00'));
$v = habitView($owner, at('2026-11-30 10:00'));
check($v['plan']['days'] === [1, 3, 5] && $v['stats']['streak'] === 0 && $v['stats']['next']['start'] === at('2026-11-30 16:00') && !$v['stats']['next']['live'], 'próxima sesión: hoy 16:00');
check($v['stats']['landmark'] === 'lunes', 'un lunes sin racha: nuevo comienzo');
check(array_column($v['stats']['week'], 'status') === ['pending', 'off', 'next', 'off', 'next', 'off', 'off'], 'la semana: hoy pendiente, X y V por venir');
check(habitView($other, at('2026-11-30 10:00'))['plan'] === null, 'el plan de uno no es el de otro');

check(habitCheckin($owner, at('2026-11-30 15:49')) === [false, null], '11 minutos antes: todavía no cuenta');
check(habitView($owner, at('2026-11-30 15:50'))['stats']['next']['live'], 'a 10 minutos: la sesión ya está abierta');
check(habitCheckin($owner, at('2026-11-30 15:50')) === [true, ['kind' => 'total', 'value' => 1]], '10 minutos antes: cuenta, hito «primera sesión»');
check(habitCheckin($owner, at('2026-11-30 16:30')) === [false, null], 'el mismo día no cuenta dos veces');
check(habitCheckin($owner, at('2026-11-30 17:00')) === [false, null], 'a las 17:00 ya terminó');
check(habitCheckin($owner, at('2026-12-01 16:10')) === [false, null], 'martes: no es un día del plan');

// miércoles: no vino. viernes: vino.
$v = habitView($owner, at('2026-12-02 18:00'));
check($v['stats']['streak'] === 0 && $v['stats']['best'] === 1 && $v['stats']['missedLast'], 'faltar el miércoles rompe la racha');
check(habitCheckin($owner, at('2026-12-04 16:59')), 'viernes al final: cuenta');
$v = habitView($owner, at('2026-12-04 17:30'));
$m = 0.5 ** (1 / 13);
$expected = round(((1 - $m) * $m * $m + (1 - $m)) * 100, 1);
check($v['stats']['strength'] === $expected, "fuerza de Loop: hecho, falta, hecho = $expected %");
check($v['stats']['streak'] === 1 && $v['stats']['total'] === 2 && $v['stats']['goal'] === 66, 'racha 1, 2 de 66 sesiones');
check(array_column($v['stats']['week'], 'status') === ['done', 'off', 'missed', 'off', 'done', 'off', 'off'], 'la semana: L hecho, X faltó, V hecho');
check($v['stats']['next']['date'] === '2026-12-07', 'la próxima es el lunes 7');

// tres seguidas: hito de racha 3
habitCheckin($owner, at('2026-12-07 16:00'));
check(habitCheckin($owner, at('2026-12-09 16:00')) === [true, ['kind' => 'streak', 'value' => 3]], 'tercera seguida: hito «racha de 3»');

// cruzar medianoche: 23:30 a 00:30 cuenta para el día en que empieza
$late = ['start' => 23 * 60 + 30, 'days' => [2]] + $plan;   // martes
habitSavePlan($other, $late, at('2026-12-01 12:00'));
check(habitWindowDate(habitValidPlan($late), at('2026-12-02 00:15')) === '2026-12-01', 'a las 00:15 del miércoles sigue la sesión del martes');
check(habitCheckin($other, at('2026-12-02 00:15'))[0] && habitRead($other)['days'] === ['2026-12-01'], 'apuntada al martes');
check(habitWindowDate(habitValidPlan($late), at('2026-12-02 00:30')) === null, 'a las 00:30 terminó');

// cambio de hora (Madrid, 29 mar 2026): las 16:00 siguen siendo las 16:00 locales
$madrid = habitValidPlan(['timeZone' => 'Europe/Madrid', 'days' => [0, 1]] + $plan);
check(habitStartAt($madrid, '2026-03-29') === at('2026-03-29 16:00', 'Europe/Madrid') && habitStartAt($madrid, '2026-03-29') - habitStartAt($madrid, '2026-03-28') === 82800, 'de sábado a domingo del cambio de hora pasan 23 horas');

// guardar otra vez conserva la historia; quitar el plan la borra
habitSavePlan($owner, ['start' => 9 * 60] + $plan, at('2026-12-10 08:00'));
check(count(habitRead($owner)['days']) === 4, 'cambiar la hora no borra lo cumplido');
habitClear($owner);
check(habitRead($owner) === ['plan' => null, 'from' => null, 'days' => []], 'quitar el plan: empezar de cero');

echo "OK platform habit ($count checks)\n";
