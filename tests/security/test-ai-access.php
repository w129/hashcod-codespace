<?php
// AI access requests: validation, one pending per e-mail, secret only as a hash, status only with id+secret, bounded text, newest-first admin list.
$tmp = sys_get_temp_dir() . '/ai-req-' . bin2hex(random_bytes(4)) . '.json';
putenv('HASHCOD_AI_REQUESTS_FILE=' . $tmp);
require dirname(__DIR__, 2) . '/ai-access-lib.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
$ok = ['agent' => "Bot\n<b>X</b>", 'email' => ' IA@Example.com ', 'task' => str_repeat('a', 900), 'plan' => 'monthly', 'reference' => 'ref-1'];
[$f, $err] = aiAccessValidate($ok);
check($f !== null && $f['email'] === 'ia@example.com', 'e-mail normalised');
check(strlen($f['task']) === 500 && !str_contains($f['agent'], "\n"), 'text is bounded and control characters removed');
check(str_contains($f['agent'], '<b>'), 'text is kept as plain text (escaping is the display\'s job)');
foreach ([['email' => 'x'], ['agent' => ''], ['task' => ' '], ['plan' => 'forever'], ['plan' => ['monthly']], ['email' => null]] as $bad) check(aiAccessValidate(array_replace($ok, $bad))[0] === null, 'invalid field refused: ' . json_encode($bad));
check(aiAccessValidate('x')[0] === null && aiAccessValidate(null)[0] === null, 'non-object body refused');
$now = 1760000000;
$first = aiAccessSubmit($f, $now);
check($first['ok'] && preg_match('/^[0-9a-f]{16}$/', $first['id']) && preg_match('/^[0-9a-f]{48}$/', $first['secret']), 'a request gets id and secret');
check(!str_contains(file_get_contents($tmp), $first['secret']), 'the secret is never stored, only its hash');
$dup = aiAccessSubmit($f, $now + 1);
check($dup['ok'] === false && $dup['status'] === 409, 'one pending request per e-mail');
check(aiAccessStatus($first['id'], $first['secret'])['status'] === 'pending', 'status with the right secret');
check(aiAccessStatus($first['id'], str_repeat('0', 48)) === null && aiAccessStatus('nope', $first['secret']) === null && aiAccessStatus($first['id'], 'short') === null, 'wrong secret or malformed ids learn nothing');
$f2 = $f; $f2['email'] = 'second@example.com';
$second = aiAccessSubmit($f2, $now + 60);
$list = aiAccessList();
check($list['pending'] === 2 && $list['requests'][0]['email'] === 'second@example.com', 'admin list is newest first with a pending count');
check(!str_contains(json_encode($list), 'secretHash') && !str_contains(json_encode($list), $first['secret']), 'the admin list carries no secret material');
check(aiAccessMark($first['id'], 'rejected', 'no pago', $now + 100) === true, 'a pending request can be rejected');
check(aiAccessMark($first['id'], 'approved', '', $now + 101) === false, 'a decided request cannot be decided again');
$st = aiAccessStatus($first['id'], $first['secret']);
check($st['status'] === 'rejected' && $st['note'] === 'no pago', 'the agent sees the rejection and its note');
check(aiAccessStatus($second['id'], $second['secret'])['note'] === '', 'a pending request shows no note');
$again = aiAccessSubmit($f, $now + 200);
check($again['ok'] === true, 'after a decision the same e-mail can ask again');
$guide = aiAccessGuide('https://x.test');
check(count($guide['steps']) === 4 && str_contains(json_encode($guide, JSON_UNESCAPED_SLASHES), '/api/ai-access/request'), 'the guide lists the steps and endpoints');
unlink($tmp);
echo "OK ai access: $count checks\n";
