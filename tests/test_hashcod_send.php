<?php
/** Hashcod Send library (Toolbook slot 5-2): codes, limits, owner token, upload slots, expiry. Local storage only. */
$root = dirname(__DIR__);
putenv('SUPABASE_URL=');
require_once $root . '/hashcod-send-lib.php';
$failed = 0;
function check($ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// Codes
$code = hsendNewCode();
check(strlen($code) === 6 && hsendNormalizeCode($code) === $code, 'new code is 6 valid characters');
check(hsendNormalizeCode('k7q-4mp') === 'K7Q4MP', 'lowercase and dash are accepted');
check(hsendNormalizeCode('K7Q4M0') === '', 'ambiguous 0 is rejected');
check(hsendNormalizeCode('K7Q4') === '', 'short code is rejected');
check(hsendFormatCode('K7Q4MP') === 'K7Q-4MP', 'formatted as XXX-XXX');

// Limits
check(!hsendCreate([], '', '')['ok'], 'empty package rejected');
check(!hsendCreate(array_fill(0, HSEND_MAX_FILES + 1, ['name' => 'a', 'size' => 1]), '', '')['ok'], 'too many files rejected');
check(!hsendCreate([['name' => 'big', 'size' => HSEND_MAX_FILE_BYTES + 1]], '', '')['ok'], 'oversized file rejected');
check(!hsendCreate(array_fill(0, 5, ['name' => 'x', 'size' => HSEND_MAX_FILE_BYTES]), '', '')['ok'], 'package over 200 MB rejected');
check(!str_contains(hsendCleanName('../..'), '/') && hsendCleanName('../..') !== '..', 'traversal names are defused');
check(!hsendCreate([['name' => ' . ', 'size' => 1]], '', '')['ok'], 'empty-after-cleaning name rejected');
check(hsendCleanName('a/b\\c.txt') === 'a_b_c.txt', 'slashes never survive in names');

// Lifecycle
$created = hsendCreate([['name' => 'hola.txt', 'size' => 5, 'type' => 'text/plain']], "nota\x00", 'Linux');
check($created['ok'] === true, 'package created');
$c = $created['code'];
$meta = hsendMetaRead($c);
check(is_array($meta) && $meta['status'] === 'uploading' && $meta['note'] === 'nota', 'meta stored, note cleaned');
check(hsendOwnerValid($meta, $created['ownerToken']) && !hsendOwnerValid($meta, 'x'), 'owner token checked');
check(!isset(hsendPublicView($c, $meta)['ownerHash']), 'public view hides the owner hash');
$tmp = tempnam(sys_get_temp_dir(), 'hs'); file_put_contents($tmp, 'hello');
check(!hsendStoreFile($c, $meta, 0, $tmp, 4)['ok'], 'size mismatch rejected');
check(!hsendStoreFile($c, $meta, 3, $tmp, 5)['ok'], 'undeclared slot rejected');
check(!hsendFinish($c, $meta)['ok'], 'cannot finish before every file is uploaded');
$stored = hsendStoreFile($c, $meta, 0, $tmp, 5);
check($stored['ok'] && hsendReadFile($c, $stored['meta'], 0) === 'hello', 'file stored and read back');
$done = hsendFinish($c, $stored['meta']);
check($done['ok'] && hsendMetaRead($c)['status'] === 'ready', 'package closed');
check(!hsendStoreFile($c, $done['meta'], 0, $tmp, 5)['ok'], 'closed package refuses uploads');

// Expiry and delete
$expired = hsendMetaRead($c); $expired['expiresAt'] = time() - 1;
file_put_contents(hsendMetaFile($c), json_encode($expired));
check(hsendMetaRead($c) === null && !is_file(hsendBlobFile($c, 0)), 'expired package and blob removed on read');
$second = hsendCreate([['name' => 'b.bin', 'size' => 5]], '', '');
hsendDelete($second['code']);
check(hsendMetaRead($second['code']) === null, 'delete removes the package');
@unlink($tmp);

echo $failed === 0 ? "OK hashcod-send lib\n" : "FAILED: $failed\n";
exit($failed === 0 ? 0 : 1);
