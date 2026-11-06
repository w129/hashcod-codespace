<?php
/** Mode B (step 6): one of the account's servers linked to one of its vigente constancias; shown publicly only while it holds. */
$tmp = sys_get_temp_dir() . '/constancia_server_links_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
putenv('HASHCOD_SEAL_DATA_DIR=' . $tmp . '/data');
putenv('HASHCOD_SEAL_DOMAIN=hashcodcodespace.dev');
putenv('HASHCOD_STATE_DATABASE_URL');   // servers in local files for the test
putenv('CLOUDFLARE_API_TOKEN=test-token'); putenv('CLOUDFLARE_ACCOUNT_ID=' . str_repeat('a', 32)); putenv('CLOUDFLARE_ZONE_ID=' . str_repeat('b', 32));
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-server-links.php';
require_once __DIR__ . '/../hashcod-nodes-lib.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
function throws(callable $fn, string $needle): bool { try { $fn(); return false; } catch (InvalidArgumentException $e) { return str_contains($e->getMessage(), $needle); } }

$pdo = constanciaDb();
$insert = $pdo->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,merkle_root,manifest_json,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
foreach ([['HC-2026-000001', 'vigente'], ['HC-2026-000002', 'vigente'], ['HC-2026-000003', 'revocada']] as $i => [$n, $status])
    $insert->execute([$n, $i + 1, 'urn:x', 'persona_fisica', 'Ana', 'obra', 'output', '1', 'generated', 'public', str_repeat('a', 128), null, null, '{}', '00', 'x', '2026-11-05T00:00:00Z', '[]', '00', 't', '00', 'x', $status, time()]);
$row = function (string $n) use ($pdo) { $st = $pdo->prepare('SELECT * FROM constancias WHERE number = ?'); $st->execute([$n]); return $st->fetch(PDO::FETCH_ASSOC); };

// servers: two of Ana's (one public and online, one private), one of another account
$suffix = substr(bin2hex(random_bytes(4)), 0, 6);
$ids = ['pub' => 'nt' . $suffix . 'pub', 'priv' => 'nt' . $suffix . 'prv', 'other' => 'nt' . $suffix . 'oth'];
$node = fn(string $id, string $uid, int $number, string $vis) => ['id' => $id, 'number' => $number, 'name' => "srv $number", 'owner_uid' => $uid, 'owner_email' => "$uid@example.com",
    'status' => 'active', 'visibility' => $vis, 'port' => 3000, 'created_at' => time() - 100, 'owner_pro_until' => time() + 86400];
hnodesPut('node:' . $ids['pub'], $node($ids['pub'], 'u-ana-' . $suffix, 9001, 'public'));
hnodesPut('node:' . $ids['priv'], $node($ids['priv'], 'u-ana-' . $suffix, 9002, 'private'));
hnodesPut('node:' . $ids['other'], $node($ids['other'], 'u-otra-' . $suffix, 9003, 'public'));
hnodesPut('seen:' . $ids['pub'], ['at' => time()]);
$ana = 'u-ana-' . $suffix;
try {
    check(hnodesValidId($ids['pub']), 'test server ids are valid server ids');
    check(throws(fn() => constanciaServerLink($pdo, $ana, $row('HC-2026-000001'), $ids['other']), 'no existe en tu cuenta'), 'another account\'s server cannot be linked');
    check(throws(fn() => constanciaServerLink($pdo, $ana, $row('HC-2026-000001'), 'nope'), 'no existe en tu cuenta'), 'an invalid server id is refused');
    check(throws(fn() => constanciaServerLink($pdo, $ana, $row('HC-2026-000003'), $ids['pub']), 'revocada'), 'a revoked constancia cannot get a server');
    $view = constanciaServerLink($pdo, $ana, $row('HC-2026-000001'), $ids['pub']);
    check($view['id'] === $ids['pub'] && $view['public'] === true && constanciaServerLinks($pdo, $ana) === ['HC-2026-000001' => $ids['pub']], 'linked: the account sees the link');
    check(throws(fn() => constanciaServerLink($pdo, $ana, $row('HC-2026-000002'), $ids['pub']), 'ya está vinculado a la constancia HC-2026-000001'), 'one constancia per server');
    constanciaServerLink($pdo, $ana, $row('HC-2026-000001'), $ids['priv']);
    check(constanciaServerLinks($pdo, $ana) === ['HC-2026-000001' => $ids['priv']], 'relinking a constancia replaces its server (one server per constancia)');
    check(constanciaServerPublic($pdo, 'HC-2026-000001', 'vigente') === null, 'a private server is not shown publicly');
    constanciaServerLink($pdo, $ana, $row('HC-2026-000001'), $ids['pub']);
    check(constanciaServerPublic($pdo, 'HC-2026-000001', 'vigente') === ['url' => 'https://s9001.hashcodcodespace.dev', 'online' => true, 'declared' => true], 'public: its https address, online state, declared by the owner');
    check(constanciaServerPublic($pdo, 'HC-2026-000001', 'revocada') === null, 'a revoked constancia shows no server');
    hnodesUpdate('node:' . $ids['pub'], fn($n) => ['status' => 'paused'] + $n);
    check(constanciaServerPublic($pdo, 'HC-2026-000001', 'vigente') === null, 'a paused server is not shown');
    hnodesUpdate('node:' . $ids['pub'], fn($n) => ['status' => 'active'] + $n);
    hnodesDel('seen:' . $ids['pub']);
    check(constanciaServerPublic($pdo, 'HC-2026-000001', 'vigente')['online'] === false, 'an active server that stopped reporting shows as disconnected');
    hnodesDel('node:' . $ids['pub']);
    check(constanciaServerPublic($pdo, 'HC-2026-000001', 'vigente') === null, 'a deleted server is no longer shown');
    check(!constanciaServerUnlink($pdo, 'u-otra-' . $suffix, 'HC-2026-000001') && constanciaServerUnlink($pdo, $ana, 'HC-2026-000001') && constanciaServerLinks($pdo, $ana) === [], 'only the owner unlinks');
    putenv('CLOUDFLARE_API_TOKEN');
} finally {
    foreach ($ids as $id) { hnodesDel('node:' . $id); hnodesDel('seen:' . $id); }
    exec('rm -rf ' . escapeshellarg($tmp));
}
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
