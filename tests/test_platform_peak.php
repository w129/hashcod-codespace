<?php
declare(strict_types=1);
// Horas pico (platform-peak-lib.php, 2026-12-03), against the real library and the real daily journal (file storage, no database):
//  - ERDT 12:00 (slow) and TBU 00:00 / 16:00 / 18:00 / 20:00 (tools paused): 30 minutes each, in Dominican Republic time;
//  - the card's 48 half-hour bars: red on the event, yellow the hour before (including 23:00–23:59 before TBU at midnight);
//  - the state now (pause beats slow, an hour's warning before), the server guard's 403 «peak_pause»;
//  - HUM and Database from the person's real journal entries: red where they use / save most, yellow where less.
putenv('REDIS_URL'); putenv('L8_SHARED_STATE_URL'); putenv('HASHCOD_PEAK_TZ'); putenv('HASHCOD_PEAK_CLOCK'); putenv('HASHCOD_PEAK_OFF');
require dirname(__DIR__) . '/platform-peak-lib.php';
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }
$rd = new DateTimeZone('America/Santo_Domingo');
$at = fn(string $local) => (new DateTimeImmutable($local, $rd))->getTimestamp();

check(peakZone()->getName() === 'America/Santo_Domingo', 'platform hours are Dominican Republic hours');
check(peakDayStart($at('2026-12-03 15:10')) === $at('2026-12-03 00:00'), 'day starts at midnight RD');
check(peakClock($at('2026-12-03 16:30')) === '16:30', 'clock in RD');

// state through the day
check(peakState($at('2026-12-03 10:00'))['mode'] === 'ok', '10:00: everything available');
$w = peakState($at('2026-12-03 11:15'));
check($w['mode'] === 'warn' && $w['key'] === 'erdt' && $w['start'] === $at('2026-12-03 12:00'), '11:15: ERDT warning (an hour before)');
$s = peakState($at('2026-12-03 12:10'));
check($s['mode'] === 'slow' && $s['key'] === 'erdt' && $s['end'] === $at('2026-12-03 12:30'), '12:10: ERDT slows the platform until 12:30');
check(peakState($at('2026-12-03 12:30'))['mode'] === 'ok', '12:30: ERDT over');
check(peakState($at('2026-12-03 15:00'))['mode'] === 'warn' && peakState($at('2026-12-03 15:00'))['key'] === 'tbu', '15:00: TBU warning');
foreach (['00:00', '16:00', '18:00', '20:00'] as $hhmm) {
    $p = peakState($at("2026-12-03 $hhmm") + 600);
    check($p['mode'] === 'pause' && $p['key'] === 'tbu' && $p['end'] === $at("2026-12-03 $hhmm") + 1800, "TBU at $hhmm: tools paused 30 minutes");
}
check(peakState($at('2026-12-03 16:30'))['mode'] === 'ok', '16:30: pause over, 18:00 is still 90 minutes away');
check(peakState($at('2026-12-03 17:00'))['mode'] === 'warn', '17:00: the hour before 18:00 is a warning');
check(peakState($at('2026-12-03 23:30'))['mode'] === 'warn' && peakState($at('2026-12-03 23:30'))['start'] === $at('2026-12-04 00:00'), '23:30: warning for midnight');

// the bars
$erdt = peakEventSlots('erdt', $at('2026-12-03 00:00'));
check(count($erdt) === 48 && $erdt[24] === 'down' && $erdt[25] === 'up' && $erdt[22] === 'degraded' && $erdt[23] === 'degraded' && $erdt[21] === 'up', 'ERDT: 12:00 red, 11:00–11:59 yellow');
check(count(array_keys($erdt, 'down', true)) === 1 && count(array_keys($erdt, 'degraded', true)) === 2, 'ERDT: one red bar, two yellow');
$tbu = peakEventSlots('tbu', $at('2026-12-03 00:00'));
check(array_keys($tbu, 'down', true) === [0, 32, 36, 40], 'TBU: red at 00:00, 16:00, 18:00, 20:00');
check(array_keys($tbu, 'degraded', true) === [30, 31, 34, 35, 38, 39, 46, 47], 'TBU: yellow the hour before each (23:00 before midnight)');

// HUM / Database levels
$counts = array_fill(0, 24, 0); $counts[9] = 10; $counts[15] = 7; $counts[20] = 2;
check(peakLevels($counts, 2) === array_replace(array_fill(0, 24, 'none'), [9 => 'down', 15 => 'down', 20 => 'degraded']), 'red ≥ 60 % of the busiest hour, yellow below, nothing without use');
$few = array_fill(0, 24, 0); $few[10] = 1;
check(peakLevels($few, 3)[10] === 'degraded', 'a single save is not «demasiado»: yellow');
check(count(peakHoursToSlots(peakLevels($counts, 2))) === 48, '24 hours to 48 bars');
$entries = [['t' => $at('2026-12-02 09:10'), 'kind' => 'raas'], ['t' => $at('2026-12-02 09:50'), 'kind' => 'upload'], ['t' => $at('2026-10-01 09:10'), 'kind' => 'raas'], ['t' => $at('2026-12-01 21:05'), 'kind' => 'visit']];
$c = peakHourCounts($entries, ['visit', 'raas', 'upload'], $at('2026-12-03 10:00'));
check($c[9] === 2 && $c[21] === 1 && array_sum($c) === 3, 'HUM counts the last 30 days by RD hour (older entries left out)');
check(peakHourCounts($entries, ['upload'], $at('2026-12-03 10:00'))[9] === 1, 'Database counts only saves');

// against the real journal: two uploads and three tool opens now, for a fresh account
$owner = 'u:' . sprintf('%08x-0000-4000-8000-%012x', random_int(0, 0xffffffff), random_int(0, 0xffffffffffff));
try {
    foreach (['raas', 'raas', 'raas', 'upload', 'upload', 'upload'] as $kind) pjAppend($owner, $kind, 'prueba ' . $kind, 0.0);
    $report = peakReport($owner);
    $byKey = array_column($report['services'], null, 'key');
    $hour = (int)(new DateTimeImmutable('@' . time()))->setTimezone($rd)->format('G');
    check(array_column($report['services'], 'name') === ['ERDT', 'TBU', 'HUM', 'Database'], 'four rows: ERDT, TBU, HUM, Database');
    check($byKey['hum']['counts'][$hour] === 6 && $byKey['hum']['slots'][$hour * 2] === 'down' && $byKey['hum']['top'] === sprintf('%02d:00', $hour), 'HUM: this hour red from the real journal');
    check($byKey['database']['counts'][$hour] === 3 && $byKey['database']['slots'][$hour * 2 + 1] === 'down', 'Database: three saves this hour, red');
    check($byKey['tbu']['next']['clock'] !== null && count($byKey['erdt']['slots']) === 48, 'scheduled rows carry their next time');
    check($report['timeZone'] === 'America/Santo_Domingo' && $report['utcOffset'] === '-04:00', 'RD time, UTC−4');
    check(peakReport('v:' . str_repeat('0', 32))['services'][2]['total'] === 0, 'an empty journal: HUM has nothing');
} finally {
    @unlink(pjFile($owner));
}

// the server guard, in a real process: 403 «peak_pause» with Retry-After during TBU, nothing outside it
$run = function (string $clock, string $off = '') {
    $code = 'require "platform-peak-lib.php"; peakGuard(); echo "PASSED";';
    $env = 'HASHCOD_PEAK_CLOCK=' . $clock . ($off !== '' ? ' HASHCOD_PEAK_OFF=' . $off : '');
    return shell_exec('cd ' . escapeshellarg(dirname(__DIR__)) . ' && env REDIS_URL= L8_SHARED_STATE_URL= ' . $env . ' php -d display_errors=0 -r ' . escapeshellarg($code) . ' 2>&1');
};
$paused = (string)$run((string)($at('2026-12-03 16:05')));
check(str_contains($paused, '"code":"peak_pause"') && str_contains($paused, '16:30') && !str_contains($paused, 'PASSED'), 'TBU: tool routes answer peak_pause until 16:30');
check(trim((string)$run((string)$at('2026-12-03 14:00'))) === 'PASSED', 'outside a pause the tool route goes on');
check(trim((string)$run((string)$at('2026-12-03 16:05'), '1')) === 'PASSED', 'HASHCOD_PEAK_OFF=1 switches the guard off');
$t0 = microtime(true); $slow = trim((string)$run((string)$at('2026-12-03 12:05')));
check($slow === 'PASSED' && microtime(true) - $t0 >= 0.85, 'ERDT: the call goes on, slower');
echo "platform peak hours: $count checks OK\n";
