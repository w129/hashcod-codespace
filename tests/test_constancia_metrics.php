<?php
/** Resumen metrics: per-month buckets, AI provenance share, revoked, daily public verification counter (no personal data). */
$tmp = sys_get_temp_dir() . '/constancia_metrics_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-metrics.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

$pdo = constanciaDb();
$now = gmmktime(12, 0, 0, 11, 5, 2026);
$insert = $pdo->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
$rows = [ // seq, ai_use, has provenance, status, created_at
    [1, 'generated', true, 'vigente', $now - 3600], [2, 'assisted', false, 'vigente', $now - 86400 * 40], [3, 'none', false, 'revocada', $now - 86400 * 40],
    [4, 'generated', true, 'vigente', $now - 86400 * 400],   // older than 12 months: total yes, chart no
];
foreach ($rows as [$seq, $ai, $prov, $status, $at]) {
    $cred = json_encode(['credentialSubject' => ['declaration' => $prov ? ['aiUse' => $ai, 'aiProvenance' => ['generator' => 'X']] : ['aiUse' => $ai]]]);
    $insert->execute([sprintf('HC-2026-%06d', $seq), $seq, 'urn:x', 'persona_fisica', 'Ana', 'a', 'output', '1', $ai, 'public', '00', $cred, '00', 'x', '2026-11-05T00:00:00Z', '[]', '00', 't', '00', 'x', $status, $at]);
}
constanciaCountHit('verify_page'); constanciaCountHit('verify_page'); constanciaCountHit('batch_api', 7); constanciaCountHit('invented'); constanciaCountHit('batch_page', 0);
$hits = $pdo->query('SELECT * FROM public_hits ORDER BY kind')->fetchAll(PDO::FETCH_ASSOC);
check(count($hits) === 2 && array_keys($hits[0]) === ['day', 'kind', 'count'], 'the counter stores only day, kind and count (unknown kinds and zero counts ignored)');

$s = constanciaMetricsSummary($pdo, time());
$c = $s['constancias'];
check($c['total'] === 4 && $c['revoked'] === 1 && $c['vigentes'] === 3, 'totals: 4 issued, 1 revoked, 3 vigentes');
check($c['aiUsed'] === 3 && $c['aiProvenance'] === 2, 'AI use declared by 3, signed provenance in 2');
$s2 = constanciaMetricsSummary($pdo, $now);
check(count($s2['constancias']['perMonth']) === 12 && end($s2['constancias']['perMonth'])['month'] === '2026-11' && array_sum(array_column($s2['constancias']['perMonth'], 'count')) === 3, 'twelve monthly buckets ending this month; the 400-day-old one is outside the chart');
$today = end($s['verifications']['perDay']);
check(count($s['verifications']['perDay']) === 30 && $today['verify_page'] === 2 && $today['batch_api'] === 7 && $today['total'] === 9, 'thirty daily buckets with today\'s counts');
check($s['webhooks'] === ['delivered' => 0, 'failed' => 0, 'pending' => 0], 'no webhooks yet: zero deliveries, no error');

// self-service request queue at a glance
check($s['requests']['total'] === 0 && $s['requests']['pending'] === 0 && $s['requests']['oldestPendingAt'] === null && $s['requests']['avgSecondsToIssue'] === null && count($s['requests']['perWeek']) === 8, 'empty queue: zeros, nulls and eight empty weeks, no error');
$req = $pdo->prepare("INSERT INTO seal_requests (id, owner_uid, owner_email, payload_json, status, number, reason, created_at, updated_at) VALUES (?, 'u', 'a@b.c', '{}', ?, NULL, NULL, ?, ?)");
$d = 86400;
foreach ([['r1', 'pending', $now - 2 * $d, $now - 2 * $d], ['r2', 'pending', $now - 10 * $d, $now - 10 * $d], ['r3', 'issued', $now - 5 * $d, $now - 4 * $d],
    ['r4', 'issued', $now - 40 * $d, $now - 38 * $d], ['r5', 'rejected', $now - 3 * $d, $now - $d]] as $r) $req->execute($r);
$q = constanciaMetricsRequests($pdo, $now);
check($q['total'] === 5 && $q['pending'] === 2 && $q['oldestPendingAt'] === $now - 10 * $d, 'pending count and the oldest pending request');
check($q['issuedThisMonth'] === 1 && $q['rejectedThisMonth'] === 1, 'issued and rejected this calendar month (by resolution date)');
check($q['avgSecondsToIssue'] === 129600, 'average time to issue over the last 90 days (1 and 2 days → 36 h)');
$weeks = array_column($q['perWeek'], 'count', 'week');
check(array_key_first($weeks) === '2026-09-14' && array_key_last($weeks) === '2026-11-02' && $weeks['2026-11-02'] === 2 && $weeks['2026-10-26'] === 2 && $weeks['2026-09-21'] === 1 && array_sum($weeks) === 5, 'received per week, eight Mondays ending this week');

exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
