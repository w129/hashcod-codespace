<?php
/** Platform-generated file codes: format, never repeated, issued-only, one file per code, retries. Local registry. */
$root = dirname(__DIR__);
require_once $root . '/hashcod-file-code-lib.php';
$failed = 0;
function check($ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

$code = hfcIssue();
check((bool)preg_match('/^HC-[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/', $code), 'issued code has the HC-XXXXX-XXXXX-XXXXX form without ambiguous characters');
check(hfcNormalize(strtolower(str_replace('-', ' ', $code))) === $code, 'lowercase / spaces normalize to the canonical code');
check(hfcNormalize('mi-codigo') === '' && hfcNormalize('HC-00000-00000-00000') === '', 'non-platform codes do not normalize');

$seen = [];
for ($i = 0; $i < 3000; $i++) $seen[hfcIssue()] = true;
check(count($seen) === 3000 && !isset($seen['']), '3000 issued codes are all different');

$key = hfcKey($code);
check(hfcCreate('issued', $key, (string)time(), HFC_TTL) === false, 'the registry refuses to create an already-issued code (the redraw trigger)');
check(hfcRead('issued', $key) !== null && hfcRead('issued', hfcKey(hfcDraw())) === null, 'only issued codes are in the registry');

check(hfcConsume('HC-ABCDE-FGHJK-MNPQR', 'fv_a') === 'not_issued', 'a well-formed code the platform never issued is refused');
check(hfcConsume('mi código', 'fv_a') === 'not_issued', 'a user-invented code is refused');
check(hfcConsume($code, 'fv_file_1') === 'ok', 'an issued code binds to its file');
check(hfcConsume($code, 'fv_file_1') === 'ok', 'retrying the same file keeps working');
check(hfcConsume(strtolower($code), 'fv_file_1') === 'ok', 'the retry may send the code in another case');
check(hfcConsume($code, 'fv_file_2') === 'taken', 'the same code can never protect a second file');

$stale = hfcDraw();
hfcCreate('issued', hfcKey($stale), (string)(time() - HFC_ISSUE_TTL - 10), HFC_TTL);
check(hfcConsume($stale, 'fv_file_3') === 'not_issued', 'an issued code left unused past 48 h cannot be bound any more');
check(hfcRead('issued', hfcKey($stale)) !== null, '...and it stays in the registry, so it is never issued again');

check(str_contains(hfcRefusal('taken'), 'otro archivo') && str_contains(hfcRefusal('not_issued'), 'genera la plataforma'), 'refusals explain themselves');

echo $failed === 0 ? "OK hashcod file codes\n" : "FAILED: $failed\n";
exit($failed === 0 ? 0 : 1);
