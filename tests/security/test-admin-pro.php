<?php
// Pro granted to accounts by the administrator: parsing of the grant, plan lengths and what the accounts list exposes.
require dirname(__DIR__, 2) . '/admin-pro-lib.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
$now = 1760000000;
$u = fn($pro) => ['id' => '00000000-0000-4000-8000-000000000001', 'email' => 'a@example.com', 'created_at' => '2026-01-01T00:00:00Z', 'app_metadata' => ['hashcod_pro' => $pro]];
check(accountProFromUser($u(['until' => $now + 100, 'plan' => 'monthly']), $now) === ['until' => $now + 100, 'plan' => 'monthly'], 'active grant is read');
check(accountProFromUser($u(['until' => $now - 1, 'plan' => 'monthly']), $now) === null, 'expired grant is nothing');
check(accountProFromUser($u(['until' => 'x']), $now) === null && accountProFromUser($u('x'), $now) === null && accountProFromUser(['app_metadata' => []], $now) === null, 'malformed or absent grant is nothing');
check(accountProFromUser($u(['until' => $now + 5]), $now)['plan'] === 'custom', 'missing plan name reads as custom');
check(accountProDays('monthly', null) === 30 && accountProDays('yearly', null) === 365, 'plan lengths');
check(accountProDays('custom', 45) === 45 && accountProDays('custom', 0) === null && accountProDays('custom', 3651) === null && accountProDays('custom', '45') === null && accountProDays('custom', null) === null, 'custom days bounded to 1..3650 and must be an integer');
check(accountProDays('forever', 5) === null && accountProDays(null, 5) === null && accountProDays(['monthly'], 5) === null, 'unknown plans refused');
$rows = adminAccountsFromUsers([$u(['until' => $now + 86400, 'plan' => 'yearly'])], $now);
check($rows[0]['pro'] === ['until' => $now + 86400, 'plan' => 'yearly'], 'accounts list carries the active Pro');
check(!str_contains(json_encode($rows), '"by"'), 'who granted it (hashed admin) is not exposed in the list');
check(adminProGrant('nope', 'a@example.com', 'monthly', null)['status'] === 400 || adminProGrant('nope', 'a@example.com', 'monthly', null)['status'] === 400, 'grant with an invalid id is refused');
check(adminProGrant('00000000-0000-4000-8000-000000000001', 'a@example.com', 'forever', null)['status'] === 400, 'grant with an invalid plan is refused before any call');
check(adminProRevoke('nope', 'a@example.com')['status'] === 400, 'revoke with an invalid id is refused');
echo "OK admin pro: $count checks\n";
