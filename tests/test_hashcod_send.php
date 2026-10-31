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
check(!hsendCreate([['name' => 'big', 'size' => HSEND_MAX_FILE_BYTES + 1]], '', '')['ok'], 'file over 2 GB rejected');
check(!hsendCreate(array_fill(0, 3, ['name' => 'x', 'size' => HSEND_MAX_FILE_BYTES]), '', '')['ok'], 'package over 5 GB rejected');
check(hsendCleanPath('../fotos//2026/./x') === 'fotos/2026/x', 'folder paths keep only real segments');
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
check(!hsendStoreChunk($c, $meta, 0, 0, $tmp, 4)['ok'], 'chunk length mismatch rejected');
check(!hsendStoreChunk($c, $meta, 3, 0, $tmp, 5)['ok'], 'undeclared slot rejected');
check(!hsendFinish($c, $meta)['ok'], 'cannot finish before every file is uploaded');
$stored = hsendStoreChunk($c, $meta, 0, 0, $tmp, 5);
check($stored['ok'] && hsendReadFile($c, $stored['meta'], 0) === 'hello', 'single-chunk file stored and read back');
$done = hsendFinish($c, $stored['meta']);
check($done['ok'] && hsendMetaRead($c)['status'] === 'ready', 'package closed');
check(!hsendStoreChunk($c, $done['meta'], 0, 0, $tmp, 5)['ok'], 'closed package refuses chunks');
check(hsendPublicView($c, $done['meta'])['files'][0]['viewer'] === 'code', 'a .txt opens in the code viewer');

// Multi-chunk (tus-style) upload: 2 full parts + a remainder, resume rules, ranged reads.
$K = hsendChunkSize(); // 8 MiB, or what this php.ini allows
$big = random_bytes(2 * $K + 12345);
$m = hsendCreate([['name' => 'datos.json', 'size' => strlen($big), 'type' => 'application/json', 'path' => 'proyecto/config'], ['name' => 'vacío.txt', 'size' => 0]], '', '');
$mc = $m['code']; $mm = hsendMetaRead($mc);
check($m['chunkSize'] === $K && hsendChunkOf($mm) === $K && $K >= 262144 && $K <= HSEND_CHUNK, 'chunk size stored per package, within bounds');
check($mm['files'][1]['uploaded'] === true, 'empty files need no chunk');
$chunk = function (int $offset) use ($big, $K): string { $f = tempnam(sys_get_temp_dir(), 'hc'); file_put_contents($f, substr($big, $offset, $K)); return $f; };
$c1 = $chunk($K);
$ahead = hsendStoreChunk($mc, $mm, 0, $K, $c1, $K);
check(!$ahead['ok'] && $ahead['code'] === 'offset_mismatch' && $ahead['received'] === 0, 'a chunk ahead of the offset is refused with the resume point');
check(!hsendStoreChunk($mc, $mm, 0, 100, $c1, $K)['ok'], 'unaligned offset refused');
$c0 = $chunk(0);
$r = hsendStoreChunk($mc, $mm, 0, 0, $c0, $K); $mm = $r['meta'];
$again = hsendStoreChunk($mc, $mm, 0, 0, $c0, $K);
check($again['ok'] && $again['received'] === $K, 're-sending a received chunk is idempotent');
$mm = hsendStoreChunk($mc, $again['meta'], 0, $K, $c1, $K)['meta'];
$c2 = $chunk(2 * $K);
check(!hsendStoreChunk($mc, $mm, 0, 2 * $K, $c2, $K)['ok'], 'last chunk must be exactly the remainder');
$last = hsendStoreChunk($mc, $mm, 0, 2 * $K, $c2, 12345);
check($last['ok'] && $last['meta']['files'][0]['uploaded'] === true, 'file complete after its last chunk');
$mm = $last['meta'];
check(hsendReadFile($mc, $mm, 0) === $big, 'multi-part file reads back byte for byte');
$slice = ''; $ok = true;
hsendStream($mc, $mm, 0, $K - 10, $K + 9, function (string $b) use (&$slice) { $slice .= $b; }, $ok);
check($ok && $slice === substr($big, $K - 10, 20), 'a range spanning two parts streams correctly');
$view = hsendPublicView($mc, $mm);
check($view['files'][0]['path'] === 'proyecto/config', 'folder path exposed');
check(hsendViewer(['name' => 'a.json', 'type' => 'application/json', 'size' => 2048]) === 'code', 'small JSON opens in the code viewer');
check(hsendViewer(['name' => 'doc.pdf', 'type' => 'application/pdf', 'size' => 10]) === 'pdf', 'PDFs get the PDF viewer');
check(hsendViewer(['name' => 'Dockerfile', 'type' => 'text/plain', 'size' => 10]) === 'code', 'well-known source file names get the code viewer');
check(hsendViewer(['name' => 'app.exe', 'type' => 'application/octet-stream', 'size' => 10]) === null, 'binaries get no viewer');
hsendDelete($mc, $mm);
check(!is_file(hsendPartFile($mc, 0, 0)) && !is_file(hsendPartFile($mc, 0, 2)), 'delete removes every part');
foreach ([$c0, $c1, $c2] as $f) @unlink($f);

// Package note: editable after upload, revision-checked, cleaned.
$n = hsendCreate([['name' => 'n.txt', 'size' => 0]], 'Hola', '');
$nc = $n['code']; $nm = hsendMetaRead($nc);
check(hsendPublicView($nc, $nm)['noteRevision'] === 1, 'a message given at creation is note revision 1');
$set = hsendSetNote($nc, $nm, "# Título\r\n\r\nLínea con **negrita**\x07\n\n\n\n\nfin", 1);
check($set['ok'] && $set['meta']['note'] === "# Título\n\nLínea con **negrita**\n\n\nfin", 'note keeps Markdown and line breaks, drops control chars and extra blank lines');
check($set['meta']['noteRevision'] === 2 && $set['meta']['noteUpdatedAt'] > 0, 'revision and timestamp advance');
$stale = hsendSetNote($nc, $set['meta'], 'otra', 1);
check(!$stale['ok'] && $stale['code'] === 'stale_note' && $stale['noteRevision'] === 2, 'a stale revision is refused with the current note');
check(!hsendSetNote($nc, $set['meta'], str_repeat('x', HSEND_MAX_NOTE + 500), 2)['ok'], 'an oversized note is refused');
$fin = hsendFinish($nc, $set['meta']);
check($fin['ok'] && hsendSetNote($nc, $fin['meta'], '', 2)['ok'], 'the note can be edited (even cleared) after the package is ready');
check(hsendPublicView($nc, hsendMetaRead($nc))['note'] === '' && hsendPublicView($nc, hsendMetaRead($nc))['noteRevision'] === 3, 'cleared note is still a new revision');
hsendDelete($nc);

// Expiry and delete
$expired = hsendMetaRead($c); $expired['expiresAt'] = time() - 1;
file_put_contents(hsendMetaFile($c), json_encode($expired));
check(hsendMetaRead($c) === null && !is_file(hsendPartFile($c, 0, 0)), 'expired package and its parts removed on read');
$second = hsendCreate([['name' => 'b.bin', 'size' => 5]], '', '');
hsendDelete($second['code']);
check(hsendMetaRead($second['code']) === null, 'delete removes the package');
@unlink($tmp);

echo $failed === 0 ? "OK hashcod-send lib\n" : "FAILED: $failed\n";
exit($failed === 0 ? 0 : 1);
