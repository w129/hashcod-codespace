<?php
/**
 * C# jobs (hashcod-jobs/, docs/HASHCOD_JOBS.md) against PHP: the OpenTimestamps code in C# must give exactly what constancia-ots.php
 * gives, on hundreds of random proofs, calendar answers and malformed inputs; the .cod reader and the PostgreSQL URL rules too.
 *   HASHCOD_JOBS_BIN=/path/to/hashcod-jobs php tests/test_hashcod_jobs_parity.php
 */
$bin = getenv('HASHCOD_JOBS_BIN') ?: __DIR__ . '/../hashcod-jobs/out/hashcod-jobs';
if (!is_executable($bin)) { fwrite(STDERR, "hashcod-jobs binary not found (HASHCOD_JOBS_BIN)\n"); exit(2); }
$tmp = sys_get_temp_dir() . '/hcjobs_parity_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
putenv('CONSTANCIA_TEST_PG');   // the parity runs on SQLite: only the pure logic is compared here
require_once __DIR__ . '/../constancia-ots.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
mt_srand(20261219);
function rnd(int $n): string { $s = ''; for ($i = 0; $i < $n; $i++) $s .= chr(mt_rand(0, 255)); return $s; }

const TRUSTED = ['https://alice.btc.calendar.opentimestamps.org', 'https://bob.btc.calendar.opentimestamps.org/', 'https://cal.example.org'];
const UNTRUSTED = ['http://169.254.169.254', 'https://evil.example', "https://alice.btc.calendar.opentimestamps.org\x00x"];

function attBytes(string $tag, string $payload): string { return "\x00" . $tag . constanciaOtsVarbytes($payload); }
function pendingAtt(string $uri): string { return attBytes(CONSTANCIA_OTS_PENDING, constanciaOtsVarbytes($uri)); }
function bitcoinAtt(int $h): string { return attBytes(CONSTANCIA_OTS_BITCOIN, constanciaOtsVaruint($h)); }

/** A random node in wire format (items in random order, so the serializer's reordering is exercised too). */
function genNode(int $depth, float $pBitcoin = 0.2, float $pPending = 0.4): string {
    $items = [];
    $n = $depth >= 4 ? 1 : mt_rand(1, 3);
    for ($i = 0; $i < $n; $i++) {
        $r = mt_rand(0, 99) / 100;
        if ($depth >= 4 || $r < 0.45) {
            $k = mt_rand(0, 99) / 100;
            if ($k < $pBitcoin) $items[] = bitcoinAtt(mt_rand(0, 3) ? mt_rand(500000, 990000) : mt_rand(0, PHP_INT_MAX >> 8));
            elseif ($k < $pBitcoin + $pPending) $items[] = pendingAtt(mt_rand(0, 4) ? TRUSTED[mt_rand(0, 2)] : UNTRUSTED[mt_rand(0, 2)]);
            else $items[] = attBytes(rnd(8), rnd(mt_rand(0, 30)));
        } else {
            $ops = ["\xf0", "\xf1", "\x08", "\x08", "\x02", "\x03", "\xf2", "\xf3", "\x67"];
            $op = $ops[mt_rand(0, count($ops) - 1)];
            $arg = in_array($op, ["\xf0", "\xf1"], true) ? constanciaOtsVarbytes(rnd(mt_rand(0, 40))) : '';
            $items[] = $op . $arg . genNode($depth + 1, $pBitcoin, $pPending);
        }
    }
    $out = ''; $last = count($items) - 1;
    foreach ($items as $i => $s) $out .= ($i < $last ? "\xff" : '') . $s;
    return $out;
}

function phpError(callable $fn): array { try { return [$fn(), null]; } catch (RuntimeException $e) { return [null, $e->getMessage()]; } }

$cases = []; $expect = [];

// ops
foreach (["\xf0", "\xf1", "\x08", "\x02", "\x03", "\xf2", "\xf3", "\x67", "\x99"] as $tag) for ($i = 0; $i < 6; $i++) {
    $msg = rnd(mt_rand(0, 70)); $arg = in_array($tag, ["\xf0", "\xf1"], true) ? rnd(mt_rand(0, 20)) : null;
    $cases[] = ['kind' => 'apply', 'tag' => ord($tag), 'arg' => $arg === null ? null : base64_encode($arg), 'msg' => base64_encode($msg)];
    $r = constanciaOtsApply($tag, $arg, $msg);
    $expect[] = ['bytes' => $r === null ? null : base64_encode($r), 'error' => null];
}
// calendar configuration and how the used calendars are stored (json_encode)
foreach (['off', ' https://a.example , http://127.0.0.1:9,ftp://x ,https://b.example/x', 'https://alice.btc.calendar.opentimestamps.org', ','] as $raw) {
    putenv('HASHCOD_OTS_CALENDARS=' . $raw);
    $cases[] = ['kind' => 'calendars', 'raw' => $raw];
    $expect[] = ['calendars' => constanciaOtsCalendars(), 'json' => json_encode(constanciaOtsCalendars()), 'error' => null];
}
putenv('HASHCOD_OTS_CALENDARS');
// build
for ($i = 0; $i < 20; $i++) {
    $d = rnd(32); $answers = []; for ($k = mt_rand(1, 3); $k > 0; $k--) $answers[] = rnd(mt_rand(9, 200));
    $cases[] = ['kind' => 'build', 'digest' => base64_encode($d), 'answers' => array_map('base64_encode', $answers)];
    $expect[] = ['bytes' => base64_encode(constanciaOtsBuild($d, $answers)), 'error' => null];
}
// parse + serialize + heights, valid and broken trees
for ($i = 0; $i < 300; $i++) {
    $tree = genNode(0);
    $mode = mt_rand(0, 9);
    if ($mode === 0) $tree = substr($tree, 0, mt_rand(0, strlen($tree) - 1));          // truncated
    elseif ($mode === 1) $tree[mt_rand(0, strlen($tree) - 1)] = chr(mt_rand(0, 255));    // one byte flipped
    elseif ($mode === 2) $tree = "\x00" . rnd(8) . "\x80\x80\x80\x80\x80\x80\x80\x80\x01";   // varuint too long
    elseif ($mode === 3) $tree = "\xf0" . "\x81\x40" . rnd(10);                               // argument over 4096 bytes
    $msg = mt_rand(0, 4) ? rnd(32) : null;
    $cases[] = ['kind' => 'roundtrip', 'tree' => base64_encode($tree), 'msg' => $msg === null ? null : base64_encode($msg)];
    [$res, $err] = phpError(function () use ($tree, $msg) {
        $node = constanciaOtsParse(new ConstanciaOtsReader($tree), $msg);
        return ['bytes' => base64_encode(constanciaOtsSerialize($node)), 'heights' => constanciaOtsBitcoinHeights($node)];
    });
    $expect[] = ($res ?? []) + ['error' => $err];
}
// deeper than 256 levels
$deep = str_repeat("\x08", 300) . bitcoinAtt(1);
$cases[] = ['kind' => 'roundtrip', 'tree' => base64_encode($deep), 'msg' => base64_encode(rnd(32))];
[, $err] = phpError(fn() => constanciaOtsParse(new ConstanciaOtsReader($deep), 'x'));
$expect[] = ['error' => $err];

// upgrade: the real constanciaOtsUpgrade (on a SQLite ledger) with recorded calendar answers
putenv('HASHCOD_OTS_CALENDARS=https://cal.example.org');
$pdo = constanciaDb(); constanciaOtsSchema($pdo);
for ($i = 0; $i < 250; $i++) {
    $digest = rnd(32); $stamps = [];
    for ($k = mt_rand(1, 3); $k > 0; $k--) $stamps[] = "\xf0" . constanciaOtsVarbytes(rnd(8)) . "\x08" . (mt_rand(0, 3) ? pendingAtt(TRUSTED[mt_rand(0, 2)]) : genNode(1, 0.1, 0.6));
    $proof = constanciaOtsBuild($digest, $stamps);
    if (mt_rand(0, 19) === 0) $proof = substr($proof, 0, mt_rand(0, strlen($proof)));   // broken proofs too
    $number = sprintf('HC-2099-%06d', $i);
    $pdo->prepare("INSERT INTO ots_proofs (number, sha256, proof_b64, calendars, status, created_at, updated_at) VALUES (?, '00', ?, '[]', 'pending', 0, 0)")->execute([$number, base64_encode($proof)]);
    // first pass: which URLs are asked; then answer a random subset (Bitcoin attestations, still-pending trees, garbage, empty)
    $asked = [];
    try { constanciaOtsUpgrade($pdo, $number, function ($u) use (&$asked) { $asked[] = $u; return null; }); } catch (RuntimeException) {}
    $responses = [];
    foreach ($asked as $u) {
        $k = mt_rand(0, 9);
        if ($k < 5) $responses[$u] = "\x08" . bitcoinAtt(mt_rand(800000, 900000));
        elseif ($k < 7) $responses[$u] = genNode(0, 0.5, 0.3);
        elseif ($k < 8) $responses[$u] = rnd(mt_rand(1, 40));
        elseif ($k < 9) $responses[$u] = '';
    }
    // a proof that already carried a Bitcoin attestation was completed by the first pass: start the second one from the same row
    $pdo->prepare("UPDATE ots_proofs SET proof_b64 = ?, status = 'pending', bitcoin_height = NULL WHERE number = ?")->execute([base64_encode($proof), $number]);
    $fetched = [];
    [$height, $err] = phpError(function () use ($pdo, $number, &$fetched, $responses) {   // a real closure: an arrow fn would copy $fetched
        return constanciaOtsUpgrade($pdo, $number, function ($u) use (&$fetched, $responses) { $fetched[] = $u; return $responses[$u] ?? null; });
    });
    $row = constanciaOtsProof($pdo, $number);
    $cases[] = ['kind' => 'upgrade', 'proof' => base64_encode($proof), 'configured' => constanciaOtsCalendars(), 'responses' => array_map('base64_encode', $responses) ?: new stdClass()];
    $expect[] = $err !== null ? ['error' => $err] : ['proof' => $height === null ? null : base64_encode($row['proof']), 'height' => $height, 'fetched' => $fetched, 'error' => null];
}
putenv('HASHCOD_OTS_CALENDARS');

file_put_contents("$tmp/cases.json", json_encode(['cases' => $cases]));
$out = shell_exec(escapeshellarg($bin) . ' parity-ots ' . escapeshellarg("$tmp/cases.json") . ' 2>&1');
$got = json_decode((string)$out, true);
check(is_array($got) && count($got) === count($expect), 'C# answered every case (' . count($expect) . ')');
$byKind = [];
foreach ($expect as $i => $want) {
    $kind = $cases[$i]['kind'];
    $byKind[$kind] ??= [0, 0];
    $byKind[$kind][1]++;
    $have = $got[$i] ?? null;
    $ok = is_array($have);
    foreach ($want as $k => $v) if (!$ok || !array_key_exists($k, $have) || $have[$k] !== $v) { $ok = false; break; }
    if ($ok) $byKind[$kind][0]++;
    elseif ($byKind[$kind][1] - $byKind[$kind][0] <= 3) echo "    mismatch $kind #$i: want " . json_encode($want) . "\n      got " . json_encode($have) . "\n";
}
foreach ($byKind as $kind => [$ok, $all]) check($ok === $all, "$kind: $ok of $all identical to PHP");
$completed = count(array_filter($expect, fn($e) => isset($e['height']) && $e['height'] !== null));
check($completed > 50, "the upgrade cases include confirmed proofs ($completed)");

// the .cod reader
$cred = '{"credentialSubject":{"constancia":"HC-2026-000001"},"proof":{"type":"DataIntegrityProof"}}';
$codFiles = [
    'ok' => constanciaBuildCod(['credential.json' => $cred, 'receipt.json' => '{}']),
    'bad name' => constanciaBuildCod(['credential.json' => $cred, 'Receipt.JSON' => '{}']),
    'too many' => constanciaBuildCod(array_merge(['credential.json' => $cred], array_combine(array_map(fn($i) => "f$i.txt", range(1, 16)), array_fill(0, 16, 'x')))),
    'not a zip' => 'PK nope',
    'no credential' => constanciaBuildCod(['receipt.json' => '{}']),
];
foreach ($codFiles as $name => $bytes) {
    file_put_contents("$tmp/c.cod", $bytes);
    $php = constanciaReadCod($bytes);
    $want = $php !== null && isset($php['credential.json']) ? base64_encode($php['credential.json']) : 'null';
    check(trim((string)shell_exec(escapeshellarg($bin) . ' parity-cod ' . escapeshellarg("$tmp/c.cod"))) === $want, ".cod reader: $name");
}

// HASHCOD_SEAL_DATABASE_URL rules
$urls = ['postgres://u:p%40ss@db.internal:5433/ledger?sslmode=require', 'postgresql://user@aws-0-us-east-1.pooler.supabase.com/postgres',
    'postgres://u:p@aws-0.pooler.supabase.com:6543/postgres', 'postgres://u:p@x.supabase.co/postgres?schema=public', 'postgres://u:p@x.supabase.co/postgres?schema=Bad-Name',
    'postgres://u:p@host/db?schema=ledger_v2&sslmode=bogus', 'mysql://u:p@host/db', 'postgres://u:p@host/', 'postgres://u:p@host/d%20b?sslmode=verify-full'];
$got = json_decode((string)shell_exec(escapeshellarg($bin) . ' parity-pgurl ' . implode(' ', array_map('escapeshellarg', $urls))), true);
foreach ($urls as $i => $u) {
    try {
        $c = constanciaPgParse($u);
        preg_match_all('/(\w+)=([^;]*)/', $c['dsn'], $m);
        $d = array_combine($m[1], $m[2]);
        $want = ['host' => strtolower($d['host']), 'port' => (int)$d['port'], 'dbname' => $d['dbname'], 'user' => $c['user'], 'pass' => $c['pass'], 'sslmode' => $d['sslmode'], 'schema' => $c['schema']];
    } catch (RuntimeException $e) { $want = ['error' => $e->getMessage()]; }
    check(($got[$i] ?? null) === $want, 'database URL read the same: ' . preg_replace('#//[^@]*@#', '//…@', $u));
}

exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
