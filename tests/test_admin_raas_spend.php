<?php
declare(strict_types=1);
// Gasto RaaS por cuenta en el admin (admin-raas-spend-lib.php, 2026-12-03):
//  - from the real journal (file storage, no database): a PSOT certificate and a tool opened are both in the account's spend;
//  - every month is kept (no 3-month cut like the RaaS counters), each with its tools; accounts that never spent show US$0.00;
//  - an account deleted from Supabase keeps its spend («Cuenta eliminada»); spenders first, most spent first.
putenv('REDIS_URL'); putenv('L8_SHARED_STATE_URL'); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
require dirname(__DIR__) . '/platform-raas-lib.php';
require dirname(__DIR__) . '/admin-raas-spend-lib.php';
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }
$uuid = fn() => sprintf('%08x-0000-4000-8000-%012x', random_int(0, 0xffffffff), random_int(0, 0xffffffffffff));

check(!sharedKvEnabled(), 'test runs on the journal files');

// 1) the real journal: what the platform writes when it charges an account
$spender = $uuid(); $idle = $uuid();
$cleanup = [pjFile('u:' . $spender), raasFile(raasAccountBucket($spender))];
try {
    raasChargeAccount(['uid' => $spender, 'email' => 'gasta@example.com'], 'psot-cert', 'Certificado PSOT HC-2026-000077 emitido a tu cuenta');
    pjAppend('u:' . $spender, 'raas', 'Abrió ' . raasButtons()['m-pdfcraft'], raasPrice('m-pdfcraft'));
    pjAppend('u:' . $spender, 'visit', 'Entró a la plataforma');   // not a charge
    $entries = adminRaasSpendEntries([$spender, $idle]);
    check(array_keys($entries) === [$spender] && count($entries[$spender]) === 2, 'only the RaaS charges are read, only for accounts that spent');
    $accounts = [['id' => $spender, 'email' => 'gasta@example.com', 'pro' => ['until' => time() + 86400]], ['id' => $idle, 'email' => 'nada@example.com', 'pro' => null]];
    $r = adminRaasSpendReport($accounts, $entries, time());
    $a = $r['accounts'][0];
    check($a['email'] === 'gasta@example.com' && $a['totalUsd'] === 67.3 && $a['uses'] === 2 && $a['monthUsd'] === 67.3, 'PSOT US$67 + PdfCraft US$0.30 = US$67.30 this month');
    check($a['months'][0]['tools'] === [['tool' => 'Certificado PSOT', 'uses' => 1, 'usd' => 67.0], ['tool' => 'PdfCraft', 'uses' => 1, 'usd' => 0.3]], 'tools by spend, PSOT grouped without its number');
    check($r['accounts'][1]['email'] === 'nada@example.com' && $r['accounts'][1]['totalUsd'] === 0.0 && $r['accounts'][1]['months'] === [], 'an account that never spent: US$0.00, still listed');
    check($r['totalUsd'] === 67.3 && $r['spenders'] === 1, 'platform total');
} finally { foreach ($cleanup as $f) @unlink($f); }

// 2) every month, never cut (the report is pure: entries with their real timestamps from months and years back)
$now = (new DateTimeImmutable('2026-12-03 15:00:00', new DateTimeZone('UTC')))->getTimestamp();
$at = fn(string $d) => (new DateTimeImmutable($d, new DateTimeZone('UTC')))->getTimestamp();
$old = $uuid(); $gone = $uuid();
$e = fn(string $d, string $label, float $usd) => ['t' => $at($d), 'kind' => 'raas', 'label' => $label, 'usd' => $usd];
$byUid = [
    $old => [$e('2025-01-15 10:00', 'Abrió Cuaderno de IA', 0.5), $e('2025-01-20 10:00', 'Abrió Cuaderno de IA', 0.5), $e('2026-06-01 09:00', 'Entró a Jupyter MFA', 20),
        $e('2026-12-01 08:00', 'Abrió Sherlock', 1.67), $e('2026-11-30 23:59:59', 'Usó Editor de skills', 0.15)],
    $gone => [$e('2026-03-10 12:00', 'Abrió Hashcod Craft', 3)],
];
$r = adminRaasSpendReport([['id' => $old, 'email' => 'vieja@example.com', 'pro' => null]], $byUid, $now);
$a = $r['accounts'][0];
check(array_column($a['months'], 'month') === ['2026-12', '2026-11', '2026-06', '2025-01'], 'every month with spend, newest first, back to January 2025');
check($a['totalUsd'] === 22.82 && $a['uses'] === 5 && $a['monthUsd'] === 1.67, 'all-time US$22.82; this month US$1.67');
check($a['months'][3]['tools'] === [['tool' => 'Cuaderno de IA', 'uses' => 2, 'usd' => 1.0]], 'January 2025: Cuaderno de IA twice, US$1.00');
check($a['months'][1]['tools'][0]['tool'] === 'Editor de skills' && $a['months'][2]['tools'][0]['tool'] === 'Jupyter MFA', '«Usó» and «Entró a» are cut from the tool name');
check($a['firstAt'] === $at('2025-01-15 10:00') && $a['lastAt'] === $at('2026-12-01 08:00'), 'first and last charge');
$deleted = $r['accounts'][1];
check($deleted['id'] === $gone && $deleted['deleted'] && $deleted['email'] === '' && $deleted['totalUsd'] === 3.0, 'a deleted account keeps its spend');
check($r['totalUsd'] === 25.82 && $r['monthUsd'] === 1.67 && $r['spenders'] === 2, 'platform: US$25.82 in all, US$1.67 this month');
check(array_column($r['months'], 'month') === ['2026-12', '2026-11', '2026-06', '2026-03', '2025-01'] && $r['months'][4] === ['month' => '2025-01', 'usd' => 1.0, 'uses' => 2, 'accounts' => 1], 'platform month by month');

// 3) production storage: the shared PostgreSQL (one query for every account, deleted ones included). Needs a THROWAWAY database:
//    CONSTANCIA_TEST_PG=postgres://user:pass@127.0.0.1:5432/db php tests/test_admin_raas_spend.php
$pg = getenv('CONSTANCIA_TEST_PG');
$pgNote = 'PostgreSQL part skipped (set CONSTANCIA_TEST_PG)';
if (is_string($pg) && $pg !== '' && extension_loaded('pdo_pgsql')) {
    putenv('HASHCOD_STATE_DATABASE_URL=' . $pg);
    check(sharedKvEnabled(), 'shared database on');
    $p1 = $uuid(); $p2 = $uuid(); $p3 = $uuid();
    pjAppend('u:' . $p1, 'raas', 'Abrió Sherlock', 1.67);
    pjAppend('u:' . $p1, 'visit', 'Entró a la plataforma');
    pjAppend('u:' . $p1, 'raas', 'Abrió Sherlock', 1.67);
    pjAppend('u:' . $p2, 'raas', 'Entró a Jupyter MFA', 20);
    pjAppend('v:' . bin2hex(random_bytes(16)), 'raas', 'Abrió Sherlock', 1.67);   // a browser without an account: not an account's spend
    pjAppend('u:' . $p3, 'upload', 'Subió informe.pdf');
    $entries = adminRaasSpendEntries([]);   // the account list is not needed: it reads every account's charges at once
    check(isset($entries[$p1], $entries[$p2]) && !isset($entries[$p3]) && count($entries[$p1]) === 2 && count($entries[$p2]) === 1, 'PostgreSQL: every account\'s RaaS charges in one query, nothing else');
    $r = adminRaasSpendReport([['id' => $p1, 'email' => 'pg@example.com', 'pro' => null]], $entries, time());
    $row = array_values(array_filter($r['accounts'], fn($a) => $a['id'] === $p1))[0];
    $gonePg = array_values(array_filter($r['accounts'], fn($a) => $a['id'] === $p2))[0];
    check($row['totalUsd'] === 3.34 && $row['months'][0]['tools'] === [['tool' => 'Sherlock', 'uses' => 2, 'usd' => 3.34]], 'PostgreSQL: Sherlock twice, US$3.34');
    check($gonePg['deleted'] && $gonePg['totalUsd'] === 20.0, 'PostgreSQL: an account no longer in Supabase still shows its US$20');
    putenv('HASHCOD_STATE_DATABASE_URL');
    $pgNote = 'real PostgreSQL included';
}

echo "admin RaaS spend: $count checks passed (real journal; every month kept; deleted accounts keep their spend; $pgNote)\n";
