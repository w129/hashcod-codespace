<?php
// The first page's live figures (public-overview-lib.php): aggregates only, nothing about any person or work beyond what a
// constancia's public verification page already shows, and only for constancias their holder made public.
$db = sys_get_temp_dir() . '/public-overview-test-' . getmypid() . '.sqlite';
putenv("HASHCOD_SEAL_DB=$db");
require dirname(__DIR__, 2) . '/public-overview-lib.php';
require_once dirname(__DIR__, 2) . '/constancia-lib.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
$pdo = constanciaDb();
$cols = ['number', 'year', 'seq', 'credential_id', 'holder_type', 'holder_name', 'holder_tax_id_enc', 'asset_name', 'asset_type', 'version', 'ai_use', 'visibility', 'digest', 'credential_json', 'fingerprint',
    'tsa_reply', 'tsa_gen_time', 'anchors_json', 'seal_seed', 'template_version', 'ledger_hash', 'cod', 'status', 'created_at'];
$add = function (int $seq, string $visibility, string $ai, string $status = 'vigente', string $type = 'code') use ($pdo, $cols) {
    $row = ['HC-2026-' . str_pad((string)$seq, 6, '0', STR_PAD_LEFT), 2026, $seq, "cred-$seq", 'person', "Persona Secreta $seq", 'enc-tax', "Obra secreta $seq", $type, '1.0', $ai, $visibility, str_repeat('a', 128), '{}', "fp$seq",
        'tsa', '2026-11-12T00:00:00Z', '[]', 'seed', 't1', 'lh', 'cod', $status, time() - $seq * 60];
    $pdo->prepare('INSERT INTO constancias (' . implode(',', $cols) . ') VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')')->execute($row);
};
$add(1, 'public', 'generated'); $add(2, 'public', 'none', 'vigente', 'model'); $add(3, 'private', 'assisted'); $add(4, 'public', 'assisted', 'revocada');

$o = publicOverviewCollect();
check($o['constancias'] === 4 && $o['constanciasAi'] === 3, 'counts every constancia: ' . json_encode([$o['constancias'], $o['constanciasAi']]));
check(array_column($o['activity'], 'number') === ['HC-2026-000001', 'HC-2026-000002'], 'the ribbon shows only public, current constancias, newest first');
check($o['activity'][0]['kind'] === 'código' && $o['activity'][0]['ai'] === true && $o['activity'][1]['kind'] === 'modelo' && $o['activity'][1]['ai'] === false, 'kind of work in words, and whether AI took part');
$json = json_encode($o, JSON_UNESCAPED_UNICODE);
check(!str_contains($json, 'Secreta') && !str_contains($json, 'secreta') && !str_contains($json, 'enc-tax') && !str_contains($json, 'cred-') && !str_contains($json, 'fp1'), 'no holder, work name, tax id, credential or fingerprint');
check(array_keys($o['activity'][0]) === ['number', 'kind', 'ai', 'at'], 'each ribbon item carries exactly number, kind, AI and time');
check($o['accounts'] === null && $o['accountsNew30'] === null, 'accounts unreadable here (no account service): null, never a made-up number');
check($o['platforms'] === 0 && $o['servers'] === 0, 'platforms and servers counted');
check(is_int($o['generatedAt']) && abs($o['generatedAt'] - time()) < 5, 'stamped');
// cached: a second read in the window does not hit the sources again
$first = publicOverview(); $add(5, 'public', 'none'); $second = publicOverview();
check(!function_exists('l8CacheGet') || $second['constancias'] === $first['constancias'], 'served from the shared cache within its window');
@unlink($db);
echo "OK public overview: $count checks\n";
