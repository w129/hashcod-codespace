<?php
// Administrator entry by ML-DSA-87 challenge-response: challenge binding and expiry, signature check with a test key pair, single use, lockout.
require dirname(__DIR__, 2) . '/admin-device.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
function keypair(): array { $r = json_decode((string)shell_exec('python3 ' . escapeshellarg(dirname(__DIR__, 2) . '/scripts/mldsa87_access.py') . ' keygen-json'), true); check(($r['ok'] ?? false) === true, 'test key pair generated'); return $r; }
function sign(string $secretB64, string $message): string {
    $p = proc_open(['python3', dirname(__DIR__, 2) . '/scripts/mldsa87_access.py', 'sign-json'], [0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']], $pp);
    fwrite($pp[0], json_encode(['secret_key_b64' => $secretB64, 'message' => $message])); fclose($pp[0]);
    $out = stream_get_contents($pp[1]); proc_close($p);
    return json_decode($out, true)['signature_b64'];
}
putenv('L8_AUTH_PEPPER=' . str_repeat('p', 40));
$ip = '38.196.115.73';
$owner = keypair(); $other = keypair();

putenv('HASHCOD_ADMIN_PUBKEY_B64');
check(!adminKeyAvailable(), 'no public key configured -> entry unavailable');
putenv('HASHCOD_ADMIN_PUBKEY_B64=' . base64_encode('short'));
check(!adminKeyAvailable(), 'wrong-size public key ignored (fail closed)');
putenv('HASHCOD_ADMIN_PUBKEY_B64=' . $owner['public_key_b64']);
check(adminKeyAvailable(), 'valid public key -> available');
putenv('HASHCOD_ADMIN_PUBKEY_B64=' . chunk_split($owner['public_key_b64'], 64, "\n"));
check(adminKeyAvailable(), 'public key pasted with line breaks still works');
putenv('HASHCOD_ADMIN_PUBKEY_B64=' . $owner['public_key_b64']);

$c = adminKeyIssueChallenge($ip);
check(preg_match('/^HASHCOD-ADMIN-V1\|38\.196\.115\.73\|[0-9a-f]{32}\|\d+$/', $c['message']) === 1, 'challenge text has the documented shape');
$other1 = adminKeyIssueChallenge($ip); check($other1['message'] !== $c['message'], 'every challenge is different');

// the right signature from the right network opens
$sig = sign($owner['secret_key_b64'], $c['message']);
check(adminKeyCheck($c['token'], $sig, $ip) === '', 'the owner signature of the challenge is accepted');
check(adminKeyCheck($c['token'], $sig, $ip) === 'replay', 'the same challenge cannot be used twice (a copied signature is useless)');

// every way to be wrong
$c = adminKeyIssueChallenge($ip);
check(adminKeyCheck($c['token'], sign($other['secret_key_b64'], $c['message']), $ip) === 'signature', 'a signature by another key is refused');
$c = adminKeyIssueChallenge($ip);
check(adminKeyCheck($c['token'], sign($owner['secret_key_b64'], $c['message'] . 'x'), $ip) === 'signature', 'a signature of different text is refused');
$c = adminKeyIssueChallenge($ip);
check(adminKeyCheck($c['token'], sign($owner['secret_key_b64'], $c['message']), '38.196.115.74') === 'challenge', 'the challenge is bound to the IP that asked for it');
check(adminKeyCheck($c['token'] . 'x', 'AAAA', $ip) === 'challenge' && adminKeyCheck('', '', $ip) === 'challenge' && adminKeyCheck('a.b', '', $ip) === 'challenge', 'forged or empty tokens refused');
$expired = adminKeyToken(['k' => 'admkey', 'ip' => $ip, 'n' => str_repeat('a', 32), 'exp' => time() - 1]);
check(adminKeyCheck($expired, 'AAAA', $ip) === 'challenge', 'an expired challenge is refused');
$wrongKind = adminKeyToken(['k' => 'other', 'ip' => $ip, 'n' => str_repeat('b', 32), 'exp' => time() + 60]);
check(adminKeyCheck($wrongKind, 'AAAA', $ip) === 'challenge', 'a token of another kind is refused');
$c = adminKeyIssueChallenge($ip);
check(adminKeyCheck($c['token'], 'AAAA', $ip) === 'signature' && adminKeyCheck($c['token'], str_repeat('A', 6172), $ip) !== '', 'garbage signatures refused');
putenv('HASHCOD_ADMIN_PUBKEY_B64'); $c = adminKeyIssueChallenge($ip);
check(adminKeyCheck($c['token'], sign($owner['secret_key_b64'], $c['message']), $ip) === 'unconfigured', 'no public key configured -> nothing opens');

// lockout: 5 misses in 15 minutes
@mkdir(__DIR__ . '/../../data_storage/security', 0700, true);
$lip = '198.51.100.' . random_int(1, 250); adminKeyRecord($lip, true);
for ($i = 0; $i < 4; $i++) adminKeyRecord($lip, false);
check(!adminKeyLocked($lip), 'four misses do not lock');
adminKeyRecord($lip, false); check(adminKeyLocked($lip), 'five misses lock the entry');
adminKeyRecord($lip, true); check(!adminKeyLocked($lip), 'a success clears the counter');

// routes: entrance proofs (reachable before a platform period) with their own rate buckets
$router = (string)file_get_contents(dirname(__DIR__, 2) . '/router.php');
check(str_contains($router, "'/api/admin-device/key-challenge', '/api/admin-device/key'"), 'key routes exempt from the platform-period gate');
$sec = (string)file_get_contents(dirname(__DIR__, 2) . '/security.php');
check(str_contains($sec, "\$adminRoute === 'key-challenge'"), 'key routes have their own rate-limit bucket');
foreach (glob(__DIR__ . '/../../data_storage/security/admin-key-nonces/*.used') ?: [] as $f) @unlink($f);
echo "PASS: $count checks\n";
