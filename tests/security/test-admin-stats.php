<?php
// Aggregation of registration statistics: only counts, correct windows, deleted accounts ignored, no personal field in the output.
require dirname(__DIR__, 2) . '/admin-stats-lib.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }

$now = strtotime('2026-10-16 15:00:00 America/Santo_Domingo');
$iso = fn(int $secondsAgo) => gmdate('Y-m-d\TH:i:s\Z', $now - $secondsAgo);
$user = fn(array $o = []) => array_replace([
    'id' => 'secret-uuid-' . random_int(1, 1e9), 'email' => 'person' . random_int(1, 1e9) . '@example.com', 'created_at' => $iso(100 * 86400),
    'email_confirmed_at' => $iso(100 * 86400), 'last_sign_in_at' => null, 'app_metadata' => ['provider' => 'email'],
], $o);

$users = [
    $user(['created_at' => $iso(2 * 3600)]),                                                                // today
    $user(['created_at' => $iso(3 * 86400), 'last_sign_in_at' => $iso(86400)]),                              // last 7 days, active
    $user(['created_at' => $iso(10 * 86400), 'app_metadata' => ['provider' => 'github'], 'last_sign_in_at' => $iso(20 * 86400)]),   // previous 7 days
    $user(['created_at' => $iso(40 * 86400), 'email_confirmed_at' => null]),                                  // previous 30, unconfirmed
    $user(['created_at' => $iso(200 * 86400), 'banned_until' => $iso(-86400)]),                              // before the window, banned
    $user(['created_at' => $iso(5 * 86400), 'deleted_at' => $iso(86400)]),                                   // deleted: never counted
];
$s = adminUserStatsFromUsers($users, $now);
check($s['ok'] === true && $s['source'] === 'supabase', 'ok + source');
check($s['total'] === 5, 'deleted accounts are not counted');
check($s['new']['today'] === 1, 'new today');
check($s['new']['d7'] === 2 && $s['new']['prev7'] === 1, 'new in 7 days and the 7 before');
check($s['new']['d30'] === 3 && $s['new']['prev30'] === 1, 'new in 30 days and the 30 before');
check($s['confirmed'] === 4, 'confirmed e-mail');
check($s['active7'] === 1 && $s['active30'] === 2, 'active in 7 and 30 days');
check($s['banned'] === 1, 'banned in the future is counted');
check($s['providers'] === ['email' => 4, 'github' => 1], 'providers');
check(count($s['daily']) === ADMIN_STATS_DAYS, 'one point per day of the window');
check(end($s['daily'])['new'] === 1 && end($s['daily'])['total'] === 5, 'the last day carries today and the running total');
check($s['daily'][0]['total'] >= 1, 'accounts older than the window start the running total');
check(array_sum(array_column($s['daily'], 'new')) === 4, 'daily counts add up to the accounts created inside the window');
$text = json_encode($s);
check(!str_contains($text, 'secret-uuid') && !str_contains($text, '@example.com'), 'no id or e-mail in the output');
check(adminUserStatsFromUsers([], $now)['total'] === 0 && adminUserStatsFromUsers([], $now)['daily'][0]['total'] === 0, 'empty platform');
check(adminUserStatsFromUsers($users, $now, true)['truncated'] === true, 'truncation is reported');
check(adminUserStatsFromUsers([['created_at' => 'not a date'], 'x', null], $now)['total'] === 1, 'malformed rows never crash');
echo "PASS: $count checks\n";
