<?php
// Tools sold apart (PSOT certificate, Jupyter MFA, Hashcod Craft): read from the account's app_metadata, expired or malformed ones ignored,
// default lengths per tool, invalid input refused before the account service, and nothing shown without a signed-in account.
putenv('HASHCOD_ADDONS_OPEN');
require dirname(__DIR__, 2) . '/admin-addons-lib.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
$now = 1_800_000_000;
$user = ['app_metadata' => ['hashcod_addons' => ['jupyter' => ['until' => $now + 10], 'craft' => ['until' => $now - 1], 'psot' => ['until' => '9999999999'], 'other' => ['until' => $now + 99]]]];
check(accountAddonsFromUser($user, $now) === ['jupyter' => $now + 10], 'only active, well-formed, known add-ons');
check(accountAddonsFromUser(['app_metadata' => []], $now) === [] && accountAddonsFromUser([], $now) === [] && accountAddonsFromUser(['app_metadata' => ['hashcod_addons' => 'x']], $now) === [], 'none when absent or malformed');
check(adminAddonDays('jupyter', null) === 365 && adminAddonDays('craft', null) === 365 && adminAddonDays('psot', null) === 30, 'Jupyter MFA and Hashcod Craft are yearly, PSOT monthly');
check(adminAddonDays('craft', 7) === 7 && adminAddonDays('craft', 0) === null && adminAddonDays('craft', 3651) === null && adminAddonDays('craft', '7') === null, 'custom length 1..3650 days, integers only');
check(adminAddonDays('pro', null) === null && adminAddonDays('', 30) === null, 'unknown tools refused');
check(adminAddonGrant('nope', 'a@b.c', 'jupyter', null)['status'] === 400 && adminAddonGrant('00000000-0000-4000-8000-000000000001', 'a@b.c', 'nope', null)['status'] === 400, 'bad id or tool never reaches the service');
check(adminAddonRevoke('00000000-0000-4000-8000-000000000001', 'a@b.c', 'nope')['status'] === 400, 'revoke checks the tool too');
check(accountAddonsActive() === [] && !accountAddonActive('jupyter') && !accountAddonActive('craft'), 'no signed-in account: nothing is shown');
check(accountAddonsWithPro([], true) === ['jupyter', 'craft'] && accountAddonsWithPro(['jupyter'], true) === ['jupyter', 'craft'], 'Hashcod Pro includes Hashcod Craft without an assignment');
check(accountAddonsWithPro([], false) === ['jupyter'], 'Jupyter MFA is open to every account (RaaS, US$20 per entry), Pro or not');
check(accountAddonsWithPro(['craft', 'psot'], true) === ['psot', 'jupyter', 'craft'] && accountAddonsWithPro(['craft'], false) === ['jupyter', 'craft'], 'no duplicates, order kept; without Pro, Craft only when assigned');
putenv('HASHCOD_ADDONS_OPEN=1');
check(accountAddonsActive() === ['psot', 'jupyter', 'craft'], 'desktop edition (HASHCOD_ADDONS_OPEN=1): every tool');
echo "PASS: $count checks\n";
