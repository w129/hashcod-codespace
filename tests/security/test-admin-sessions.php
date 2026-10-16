<?php
// Sign-in history aggregation: counts, windows, newest-first order, accounts that predate the history, and no id/hash leaking.
require dirname(__DIR__, 2) . '/admin-sessions-lib.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
$now = strtotime('2026-10-16 15:00:00 America/Santo_Domingo');
$iso = fn(int $ago) => gmdate('Y-m-d\TH:i:s\Z', $now - $ago);
$users = [
    ['id' => 'secret-id-1', 'email' => 'ana@example.com', 'last_sign_in_at' => $iso(3600), 'app_metadata' => ['provider' => 'email', 'hashcod_logins' => ['n' => 12, 't' => [[$now - 40 * 86400, 'e'], [$now - 3600, 'e'], [$now - 2 * 86400, 'g']]]]],
    ['id' => 'secret-id-2', 'email' => 'beto@example.com', 'last_sign_in_at' => $iso(20 * 86400), 'app_metadata' => ['provider' => 'github']],                                       // predates the history
    ['id' => 'secret-id-3', 'email' => 'cami@example.com', 'last_sign_in_at' => null, 'app_metadata' => ['hashcod_logins' => ['n' => 1, 't' => [[$now - 600, 'g'], ['bad'], [0, 'e'], [$now - 5, 'x']]]]],
    ['id' => 'secret-id-4', 'email' => 'gone@example.com', 'deleted_at' => $iso(1), 'app_metadata' => ['hashcod_logins' => ['n' => 99, 't' => [[$now - 1, 'e']]]]],
    ['id' => 'secret-id-5', 'app_metadata' => []], 'junk', null,
];
$r = adminSessionsFromUsers($users, $now);
check($r['ok'] === true && count($r['accounts']) === 3, 'deleted and malformed accounts skipped');
check(array_column($r['accounts'], 'email') === ['cami@example.com', 'ana@example.com', 'beto@example.com'], 'accounts ordered by their latest entry');
$ana = $r['accounts'][1];
check($ana['count'] === 12 && $ana['recorded'] === true, 'the exact counter is shown, not the length of the kept list');
check(array_column($ana['recent'], 'at') === [$now - 3600, $now - 2 * 86400, $now - 40 * 86400], 'dates newest first');
check($ana['recent'][1]['method'] === 'github' && $ana['recent'][0]['method'] === 'email', 'methods');
$cami = $r['accounts'][0];
check($cami['count'] === 1 && count($cami['recent']) === 1 && $cami['recent'][0]['at'] === $now - 600, 'invalid entries are dropped');
$beto = $r['accounts'][2];
check($beto['count'] === 0 && $beto['recorded'] === false && $beto['lastSignIn'] === $now - 20 * 86400 && $beto['recent'] === [], 'an account that predates the history shows only its last sign-in');
check($r['summary']['today'] === 2 && $r['summary']['d7'] === 3 && $r['summary']['d30'] === 3, 'windows: today, 7 days, 30 days');
check($r['summary']['recorded'] === 13 && $r['summary']['accountsTracked'] === 2 && $r['summary']['accountsEntered7'] === 2, 'totals');
check($r['trackingSince'] === $now - 40 * 86400, 'history start');
check(array_column($r['feed'], 'email') === ['cami@example.com', 'ana@example.com', 'ana@example.com', 'ana@example.com'], 'the feed merges every account, newest first');
$text = json_encode($r);
check(!str_contains($text, 'secret-id') && !str_contains($text, '"id"'), 'no account id in the output');
check(adminSessionsFromUsers([], $now)['summary']['recorded'] === 0 && adminSessionsFromUsers([], $now)['trackingSince'] === null, 'empty platform');
echo "PASS: $count checks\n";
