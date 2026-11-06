<?php
/**
 * A small stand-in for a Cloudroom core (core/docs/api.md), served over HTTPS by tests/e2e/lib/https-php-serve.js.
 * Bearer token = $CR_TOKEN. Sessions live in $CR_DIR/state.json. A prompt makes the agent answer in text deltas and write
 * one file with its file tool (item_started with input {file_path, content}, like Claude Code), then complete the turn.
 */
$dir = (string)getenv('CR_DIR');
$state = is_file("$dir/state.json") ? json_decode((string)file_get_contents("$dir/state.json"), true) : ['sessions' => [], 'events' => []];
$save = function () use (&$state, $dir) { file_put_contents("$dir/state.json", json_encode($state)); };
$json = function (int $status, array $data) { http_response_code($status); header('Content-Type: application/json'); echo json_encode($data); exit; };
// like the «Mis servidores» gateway of a private server: a session cookie signed with the server's access key ($CR_SERVER_KEY)
if ($key = (string)getenv('CR_SERVER_KEY')) {
    preg_match('/(?:^|;\s*)__Host-hashcod_srv=([^;]+)/', (string)($_SERVER['HTTP_COOKIE'] ?? ''), $c);
    [$payload, $sig] = array_pad(explode('.', $c[1] ?? ''), 2, '');
    $d = json_decode((string)base64_decode(strtr($payload, '-_', '+/')), true);
    if (!$payload || !hash_equals(hash_hmac('sha256', 'session|' . $payload, hex2bin($key)), $sig) || !is_array($d) || ($d['exp'] ?? 0) < time() || (int)($d['n'] ?? 0) !== (int)getenv('CR_SERVER_NUMBER')) {
        http_response_code(401); header('Content-Type: text/html'); echo '<h1>Servidor privado</h1>'; exit;
    }
}
if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer ' . getenv('CR_TOKEN')) $json(401, ['error' => 'unauthorized', 'code' => 'unauthorized']);
$path = (string)parse_url((string)$_SERVER['REQUEST_URI'], PHP_URL_PATH);
parse_str((string)parse_url((string)$_SERVER['REQUEST_URI'], PHP_URL_QUERY), $query);
$method = $_SERVER['REQUEST_METHOD'];
$body = json_decode((string)file_get_contents('php://input'), true) ?: [];
$record = function (string $id, string $kind, array $data) use (&$state) {
    $seq = count($state['events'][$id] ?? []) + 1;
    $state['events'][$id][] = ['sequence' => $seq, 'session_id' => $id, 'kind' => $kind, 'data' => $data, 'timestamp_ms' => (int)(microtime(true) * 1000)];
};

if ($method === 'GET' && $path === '/v1/health') $json(200, ['status' => 'ok']);
if ($method === 'GET' && $path === '/v1/capabilities') $json(200, ['version' => 1, 'harnesses' => [
    ['id' => 'claude-code', 'model' => 'claude-sonnet', 'models' => [['id' => 'claude-sonnet'], ['id' => 'claude-opus']]],
    ['id' => 'codex', 'model' => 'gpt-5-codex', 'models' => ['gpt-5-codex']], ['id' => 'pi', 'model' => 'pi-default']], 'child_threads' => true]);
if ($method === 'GET' && $path === '/v1/sessions') {
    $list = array_values(array_map(fn($s) => $s + ['last_sequence' => count($state['events'][$s['session_id']] ?? [])], $state['sessions']));
    $json(200, ['total' => count($list), 'sessions' => array_reverse($list)]);
}
if ($method === 'POST' && $path === '/v1/sessions') {
    if (empty($body['request_id'])) $json(400, ['error' => 'request_id', 'code' => 'request_rejected']);
    $id = 'cr_' . $body['request_id'];
    $workspace = $body['workspace'] ?? '/home/agent/rooms/' . ($body['workspace_name'] ?? 'room');
    $state['sessions'][$id] = ['session_id' => $id, 'harness' => $body['harness'] ?? 'codex', 'model' => $body['model'] ?? null, 'state' => 'idle',
        'workspace' => $workspace, 'current_request' => null, 'system_prompt_seen' => isset($body['system_prompt']), 'last_activity_ms' => (int)(microtime(true) * 1000)];
    $record($id, 'workspace', ['folder' => $workspace]);
    $save();
    $json(202, ['session_id' => $id, 'receipt' => ['state' => 'accepted'], 'saving' => true]);
}
if (preg_match('#^/v1/sessions/(cr_[A-Za-z0-9_-]+)(?:/(\w+))?$#', $path, $m)) {
    $id = $m[1]; $op = $m[2] ?? '';
    if (!isset($state['sessions'][$id])) $json(404, ['error' => 'unknown session', 'code' => 'request_rejected']);
    if ($method === 'GET' && $op === 'events') {
        $after = (int)($query['after'] ?? 0);
        $json(200, ['records' => array_values(array_filter($state['events'][$id] ?? [], fn($r) => $r['sequence'] > $after))]);
    }
    if ($method === 'POST' && $op === 'prompts') {
        $s = &$state['sessions'][$id];
        $n = 1 + count(array_filter($state['events'][$id] ?? [], fn($r) => $r['kind'] === 'receipt' && $r['data']['state'] === 'completed'));
        $rid = (string)$body['request_id'];
        $record($id, 'receipt', ['request_id' => $rid, 'state' => 'accepted']);
        $record($id, 'text_delta', ['request_id' => $rid, 'delta' => 'Hola, soy ' . $s['harness'] . '. ']);
        $record($id, 'text_delta', ['request_id' => $rid, 'delta' => 'Recibí: «' . mb_substr((string)$body['text'], 0, 60) . '». ']);
        $file = $s['harness'] === 'codex' ? "entregables/plan-$n.md" : "entregables/nota-$n.md";
        $record($id, 'item_started', ['request_id' => $rid, 'item_type' => 'tool_use', 'name' => 'Write', 'input' => ['file_path' => "/home/agent/rooms/hashcod-sala/$file", 'content' => "# Creado por {$s['harness']}\n\n" . $body['text'] . "\n"]]);
        $record($id, 'text_delta', ['request_id' => $rid, 'delta' => "Guardé $file."]);
        $record($id, 'receipt', ['request_id' => $rid, 'state' => 'completed']);
        $s['last_activity_ms'] = (int)(microtime(true) * 1000);
        $save();
        $json(202, ['session_id' => $id, 'receipt' => ['state' => 'accepted', 'request_id' => $rid], 'saving' => true]);
    }
    if ($method === 'POST' && in_array($op, ['interrupt', 'close'], true)) {
        if ($op === 'close') $state['sessions'][$id]['state'] = 'closed';
        $save();
        $json(202, ['session_id' => $id, 'receipt' => ['state' => 'accepted'], 'saving' => true]);
    }
    if ($method === 'GET' && $op === '') $json(200, $state['sessions'][$id]);
}
$json(404, ['error' => 'not found', 'code' => 'request_rejected']);
