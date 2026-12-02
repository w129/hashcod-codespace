<?php
declare(strict_types=1);
// RaaS charges the server makes itself (2026-12-02), against the real library with its file storage (no Redis):
//  - each PSOT certificate issued to an account is US$67, counted in that account's bucket (not the administrator's browser);
//  - each entry to Jupyter MFA is US$20, once per 30 minutes since the last load (a reload inside that time is the same entry);
//  - the browser cannot record either key itself (raasServerOnly), and a summary adds this browser and the account together.
putenv('REDIS_URL'); putenv('L8_SHARED_STATE_URL');
require dirname(__DIR__) . '/platform-raas-lib.php';
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }
function line(array $summary, string $key): ?array { foreach ($summary['items'] as $item) if ($item['key'] === $key) return $item; return null; }

check(!sharedStateConfigured(), 'test runs on the file storage');
check(raasPrice('psot-cert') === 67.0 && raasButtons()['psot-cert'] === 'Certificado PSOT', 'PSOT certificate: US$67');
check(raasPrice('m-jupyter') === 20.0 && raasButtons()['m-jupyter'] === 'Jupyter MFA', 'Jupyter MFA: US$20 per entry');
check(raasPrice('3-2') === 3.0 && raasPrice('m-pdfcraft') === 0.8, 'earlier prices unchanged');
check(raasServerOnly() === ['m-jupyter', 'psot-cert'], 'only the server records Jupyter entries and PSOT certificates');

$uid = sprintf('%08x-0000-4000-8000-%012x', random_int(0, 0xffffffff), random_int(0, 0xffffffffffff));
$files = [];
try {
    // PSOT: two certificates for the same account, one for an account known only by e-mail
    raasChargeAccount(['uid' => $uid, 'email' => 'cuenta@example.com'], 'psot-cert', 'Certificado PSOT HC-2026-000001 emitido a tu cuenta');
    $summary = raasChargeAccount(['uid' => $uid, 'email' => 'cuenta@example.com'], 'psot-cert', 'Certificado PSOT HC-2026-000002 emitido a tu cuenta');
    $files[] = raasFile(raasAccountBucket($uid));
    check(line($summary, 'psot-cert') === ['key' => 'psot-cert', 'label' => 'Certificado PSOT', 'count' => 2, 'price' => 67.0, 'usd' => 134.0], 'two certificates: 2 × US$67 = US$134');
    check($summary['totalUsd'] === 134.0, 'account total US$134');
    $byMail = raasChargeAccount(['uid' => null, 'email' => 'Solo-Correo@Example.com'], 'psot-cert', 'x');
    $files[] = raasFile(raasAccountBucket('solo-correo@example.com'));
    check(line($byMail, 'psot-cert')['count'] === 1 && raasAccountBucket('Solo-Correo@Example.com') === raasAccountBucket(' solo-correo@example.com'), 'account without id: billed under its e-mail (case-insensitive)');

} finally {
    foreach ($files as $f) if (is_file($f)) @unlink($f);
}

// Jupyter: no signed-in account here, so the entry goes to this browser (pinned with the visitor cookie platformVisitorId() reads)
$_COOKIE = [];
check(raasSessionBuckets() === [], 'no signed-in account: no account bucket');
$seal = mldsaSeal(['kind' => 'visitor-v1', 'host' => mldsaHost(), 'id' => $visitor = bin2hex(random_bytes(16))]);
$_COOKIE[PLATFORM_VISITS_COOKIE] = $seal;
check(platformVisitorId() === $visitor, 'visitor cookie read back');
$entry = raasDir() . '/' . $visitor . '.m-jupyter.entry';
$files = [raasFile($visitor), $entry];
try {
    check(raasChargeEntry('m-jupyter') === true, 'first load of Jupyter MFA: charged');
    check(raasChargeEntry('m-jupyter') === false, 'reload inside 30 minutes: same entry, not charged');
    check(line(raasRead($visitor), 'm-jupyter')['usd'] === 20.0, 'one entry = US$20');
    file_put_contents($entry, (string)(time() - RAAS_ENTRY_WINDOW - 5));
    check(raasChargeEntry('m-jupyter') === true, 'after 30 minutes without loading it: a new entry');
    raasChargeAccount(['uid' => $uid, 'email' => 'cuenta@example.com'], 'psot-cert', 'x');
    $files[] = raasFile(raasAccountBucket($uid));
    $both = raasReadMany([$visitor, raasAccountBucket($uid)]);
    check(line($both, 'm-jupyter')['count'] === 2 && line($both, 'psot-cert')['count'] === 1 && $both['totalUsd'] === 107.0, 'browser + account together: 2 × US$20 + US$67 = US$107');
} finally {
    foreach ($files as $f) if (is_file($f)) @unlink($f);
}
echo "PASS: $count checks\n";
