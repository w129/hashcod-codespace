<?php
/** Uploader contact details: validation, encryption at rest, pending -> file on bind, no overwrite, admin read. Local registry. */
$root = dirname(__DIR__);
putenv('HASHCOD_STATE_DATABASE_URL=off');
require_once $root . '/hashcod-file-code-lib.php';
$failed = 0;
function check($ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
$f1 = 'fv_contact_' . bin2hex(random_bytes(6)); $f2 = 'fv_contact_' . bin2hex(random_bytes(6));
$who = ['name' => '  Ana   Pérez ', 'email' => 'Ana@Example.COM', 'phone' => '+1 809 555 1234'];

check(is_string(hucValidate(['name' => 'A', 'email' => 'a@b.co', 'phone' => '8095551234'])), 'a one-letter name is refused');
check(is_string(hucValidate(['name' => 'Ana', 'email' => 'nope', 'phone' => '8095551234'])), 'a bad email is refused');
check(is_string(hucValidate(['name' => 'Ana', 'email' => 'a@b.co', 'phone' => '12'])), 'a short phone is refused');
check(is_string(hucValidate(['name' => '<script>', 'email' => 'a@b.co', 'phone' => '8095551234'])), 'markup in the name is refused');
check(hucValidate($who) === ['name' => 'Ana Pérez', 'email' => 'ana@example.com', 'phone' => '+1 809 555 1234'], 'details are cleaned');

check(hucSave('HC-ABCDE-FGHJK-MNPQR', $who) === 'not_issued', 'a code the platform never issued cannot carry details');
$code = hfcIssue();
check(hucSave($code, ['name' => 'Ana']) === 'invalid:Escribe un correo válido.', 'invalid details explain themselves');
check(hucSave($code, $who) === 'ok', 'details saved for an issued code');
$pending = hucGet('pending', hfcKey($code));
check(is_string($pending) && !str_contains($pending, 'example.com') && !str_contains($pending, 'Ana'), 'stored encrypted (no name or email in clear)');
check(hucForFile($f1) === null, 'nothing on the file before the upload binds the code');

check(hfcConsume($code, $f1) === 'ok', 'the upload binds the code');
$c = hucForFile($f1);
check($c && $c['name'] === 'Ana Pérez' && $c['email'] === 'ana@example.com' && $c['phone'] === '+1 809 555 1234', 'the details now belong to the file');
check(hucGet('pending', hfcKey($code)) === null, 'the pending copy is gone');
check(hucSave($code, ['name' => 'Otro Nombre', 'email' => 'x@y.co', 'phone' => '8095550000']) === 'locked', 'they cannot be replaced afterwards');
check(hucForFile($f1)['email'] === 'ana@example.com', '...and stay the same');

$late = hfcIssue();
check(hfcConsume($late, $f2) === 'ok' && hucSave($late, $who) === 'ok' && hucForFile($f2)['name'] === 'Ana Pérez', 'details sent after the upload (a retry) still reach the file');
check(hucDecrypt('v1.' . base64_encode(random_bytes(40))) === null && hucDecrypt(null) === null, 'tampered blobs do not decrypt');

echo $failed === 0 ? "OK uploader contact\n" : "FAILED: $failed\n";
exit($failed === 0 ? 0 : 1);
