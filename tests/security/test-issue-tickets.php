<?php
declare(strict_types=1);
// Issue ticket (issue-ticket-lib.php): emisión idempotente, log de solo inserción, sello HMAC encadenado y API de solo lectura.
putenv('L8_ACCESS_GATE_COOKIE_SECRET=' . bin2hex(random_bytes(32)));
putenv('HASHCOD_STATE_DATABASE_URL=off');
$db = sys_get_temp_dir() . '/itk-test-' . bin2hex(random_bytes(6)) . '.sqlite';
putenv('HASHCOD_ISSUE_TICKETS_DB=' . $db);
$_SERVER['HTTP_HOST'] = '127.0.0.1:8000';
require dirname(__DIR__, 2) . '/issue-ticket-lib.php';
function itkCheck(bool $ok, string $message): void { if (!$ok) { fwrite(STDERR, "FAIL: $message\n"); exit(1); } }
$uid = '11111111-2222-4333-8444-555555555555'; $other = '99999999-2222-4333-8444-555555555555';
$base = ['request_id' => 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', 'owner_uid' => $uid, 'owner_email' => 'ana@example.test',
    'file_id' => 'f_123', 'file_name' => 'obra.png', 'file_mime' => 'image/png', 'file_size' => 20480, 'created_at' => 1766000000];
$t0 = itkNowMs();
$steps = [['received', 'Solicitud recibida', 'x', $t0], ['identity', 'Cuenta verificada', 'y', $t0 + 5], ['queued', 'En cola', 'z', $t0 + 9], ['issued', 'Ticket emitido', 'w', $t0 + 9]];

$a = itkIssue($base, $steps);
itkCheck(is_array($a) && itkValidNumber($a['number']), 'issue returns a TK number');
itkCheck($a['intact'] === true && $a['steps'] === 4 && count($a['log']) === 4, 'fresh ticket is intact with its four steps');
itkCheck($a['file'] === ['name' => 'obra.png', 'mime' => 'image/png', 'size' => 20480] && $a['account'] === 'ana@example.test', 'ticket keeps file data and account');
itkCheck(!isset($a['log'][0]['hash']) && !array_key_exists('owner_uid', $a), 'public view hides uid and per-step MACs');

$again = itkIssue($base + [], array_merge($steps, [['market', 'otro', '', $t0]]));
itkCheck($again['number'] === $a['number'] && $again['steps'] === 4, 'second issue for the same request returns the original, unchanged');

itkCheck(itkAppend($base['request_id'], 'status', 'Estado: En proceso', 'Actualizado por el administrador (in_progress)'), 'append a status step');
itkRecordStatus($base['request_id'], 'completed');
$b = itkGet($a['number'], $uid);
itkCheck($b['steps'] === 6 && $b['status'] === 'completed' && $b['intact'], 'status steps chain and set the status');
itkCheck(!itkAppend('no-such-request', 'status', 'x'), 'append to an unknown request is refused');
itkCheck(itkGet($a['number'], $other) === null, 'another account cannot read the ticket');
itkCheck(count(itkList($uid)) === 1 && count(itkList($other)) === 0 && count(itkList(null)) === 1, 'list is scoped by owner; admin sees all');
$c = itkIssue(array_merge($base, ['request_id' => 'second-request', 'owner_uid' => $other, 'file_name' => 'b.txt']), $steps);
itkCheck($c['number'] !== $a['number'] && count(itkList(null)) === 2 && count(itkList($uid)) === 1, 'a second ticket is separate');

$pdo = new PDO('sqlite:' . $db, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
foreach (["UPDATE hc_issue_tickets SET file_size = 1", "DELETE FROM hc_issue_tickets", "UPDATE hc_issue_ticket_events SET detail = 'x'", "DELETE FROM hc_issue_ticket_events WHERE n = 2"] as $sql) {
    $blocked = false; try { $pdo->exec($sql); } catch (PDOException $e) { $blocked = str_contains($e->getMessage(), 'append-only'); }
    itkCheck($blocked, "database refuses: $sql");
}
// Someone with direct database access removes the triggers and edits rows: the seal shows it.
foreach (['hc_issue_tickets_no_update', 'hc_issue_tickets_no_delete', 'hc_issue_ticket_events_no_update', 'hc_issue_ticket_events_no_delete'] as $t) $pdo->exec("DROP TRIGGER $t");
$pdo->exec("UPDATE hc_issue_ticket_events SET detail = 'cambiado' WHERE request_id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' AND n = 3");
$d = itkGet($a['number'], null);
itkCheck($d['intact'] === false && $d['brokenAt'] === 3, 'edited step is detected: ' . json_encode($d['problem']));
$pdo->exec("UPDATE hc_issue_tickets SET file_size = 1 WHERE request_id = 'second-request'");
itkCheck(itkGet($c['number'], null)['intact'] === false, 'edited ticket data is detected');
$pdo->exec("INSERT INTO hc_issue_tickets (number, request_id, owner_uid, owner_email, file_id, file_name, file_mime, file_size, created_at, seal) SELECT 'TK-00000-00000', 'forged', owner_uid, owner_email, file_id, file_name, file_mime, file_size, created_at, seal FROM hc_issue_tickets WHERE request_id = 'second-request'");
$pdo->exec("INSERT INTO hc_issue_ticket_events SELECT 'forged', n, at_ms, kind, label, detail, prev, hash FROM hc_issue_ticket_events WHERE request_id = 'second-request'");
itkCheck(itkGet('TK-00000-00000', null)['intact'] === false, 'a copied seal on another request is detected');
$pdo->exec("DELETE FROM hc_issue_ticket_events WHERE request_id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' AND n = 2");
itkCheck(itkGet($a['number'], null)['brokenAt'] === 3, 'a removed step is detected');
@unlink($db); @unlink($db . '-wal'); @unlink($db . '-shm');

// The API through the real router: read-only, and only for a signed-in account (or the administrator).
$port = random_int(20000, 40000); $origin = "http://127.0.0.1:$port";
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", dirname(__DIR__, 2) . '/router.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, dirname(__DIR__, 2), array_merge(getenv(), [
    'L8_ACCESS_GATE_COOKIE_SECRET' => (string)getenv('L8_ACCESS_GATE_COOKIE_SECRET'), 'HASHCOD_STATE_DATABASE_URL' => 'off', 'HASHCOD_ISSUE_TICKETS_DB' => $db]));
for ($i = 0; $i < 60 && !@fsockopen('127.0.0.1', $port); $i++) usleep(100000);
$_SERVER['HTTP_HOST'] = "127.0.0.1:$port";
require_once dirname(__DIR__, 2) . '/policy-consent-lib.php';
$consent = 'hashcod_policy_consent_v1=' . mldsaSeal(['kind' => 'policy-consent-v1', 'host' => mldsaHost(), 'version' => POLICY_CONSENT_VERSION, 'receipt' => '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', 'acceptedAt' => time()]);
$post = static function (array $body) use ($origin, $consent): array {
    $ctx = stream_context_create(['http' => ['method' => 'POST', 'ignore_errors' => true, 'content' => json_encode($body),
        'header' => "Content-Type: application/json\r\nOrigin: $origin\r\nX-Requested-With: XMLHttpRequest\r\nCookie: $consent\r\n"]]);
    return json_decode((string)@file_get_contents($origin . '/api/issue-tickets', false, $ctx), true) ?: [];
};
try {
    $r = $post(['action' => 'list']);
    itkCheck(($r['code'] ?? '') === 'signin_required', 'list without a session needs sign-in: ' . json_encode($r));
    foreach (['create', 'update', 'delete', 'append'] as $write) {
        $r = $post(['action' => $write, 'number' => 'TK-00000-00000']);
        itkCheck(($r['code'] ?? '') === 'read_only', "$write is not an action: " . json_encode($r));
    }
} finally { proc_terminate($server); proc_close($server); @unlink($db); }
echo "issue tickets: ok\n";
