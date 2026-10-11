<?php
/** Agent workspace relay: conversation validation, provider request building (Anthropic / OpenAI shapes) and response normalization. */
$_SERVER['HTTP_HOST'] = 'localhost';
require_once __DIR__ . '/../mldsa-access.php';
require_once __DIR__ . '/../pi-agent.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

$conv = [
    ['role' => 'user', 'content' => 'crea notas.md'],
    ['role' => 'assistant', 'text' => 'Voy a crearlo', 'toolCalls' => [['id' => 'toolu_1', 'name' => 'write_file', 'input' => ['path' => 'notas.md', 'content' => 'hola']]]],
    ['role' => 'tool', 'results' => [['id' => 'toolu_1', 'name' => 'write_file', 'content' => 'ok', 'isError' => false]]],
];
$clean = piCleanMessages($conv);
check($clean !== null && count($clean) === 3, 'a valid conversation is accepted');
check(piCleanMessages([]) === null && piCleanMessages([['role' => 'assistant', 'text' => 'x', 'toolCalls' => []]]) === null, 'empty or not starting with the user is rejected');
check(piCleanMessages([['role' => 'user', 'content' => 'x'], ['role' => 'assistant', 'text' => '', 'toolCalls' => [['id' => 'a b', 'name' => 'x', 'input' => []]]]]) === null, 'bad tool-call ids are rejected');
check(piCleanMessages([['role' => 'user', 'content' => 'x'], ['role' => 'assistant', 'text' => '', 'toolCalls' => [['id' => 'a', 'name' => 'rm -rf', 'input' => []]]]]) === null, 'bad tool names are rejected');
check(piCleanMessages([['role' => 'system', 'content' => 'x']]) === null, 'unknown roles are rejected');
check(strlen(piCleanMessages([['role' => 'user', 'content' => str_repeat('x', 100000)]])[0]['content']) === PI_MAX_TEXT, 'text is bounded');
$tools = piCleanTools([['name' => 'read_file', 'description' => 'Lee un archivo', 'parameters' => ['type' => 'object', 'properties' => ['path' => ['type' => 'string']], 'required' => ['path']]]]);
check(count($tools) === 1 && piCleanTools([['name' => 'bad name', 'parameters' => []]]) === null && piCleanTools(array_fill(0, 20, $tools[0])) === null, 'tool definitions are validated and bounded');

[$url, $headers, $payload] = piBuildRequest(['provider' => 'anthropic', 'model' => 'claude-sonnet-5-5', 'apiKey' => 'sk-ant-xxxxxxxxxxxxxxxxxxxx'], 'sistema', $clean, $tools, 1000);
check($url === 'https://api.anthropic.com/v1/messages' && in_array('x-api-key: sk-ant-xxxxxxxxxxxxxxxxxxxx', $headers, true), 'Anthropic: endpoint and key header');
check($payload['tools'][0]['input_schema']['required'] === ['path'] && $payload['system'] === 'sistema', 'Anthropic: tools use input_schema');
check($payload['messages'][1]['content'][1]['type'] === 'tool_use' && $payload['messages'][2]['content'][0]['type'] === 'tool_result' && $payload['messages'][2]['content'][0]['tool_use_id'] === 'toolu_1' && $payload['messages'][2]['role'] === 'user', 'Anthropic: tool_use / tool_result blocks');
[$url, $headers, $payload] = piBuildRequest(['provider' => 'openai', 'model' => 'gpt-4o', 'apiKey' => 'sk-xxxxxxxxxxxxxxxxxxxxxxxx'], 'sistema', $clean, $tools, 1000);
check($url === 'https://api.openai.com/v1/chat/completions' && $payload['messages'][0]['role'] === 'system' && $payload['max_completion_tokens'] === 1000, 'OpenAI: endpoint, system message and token parameter');
check($payload['messages'][2]['tool_calls'][0]['function']['name'] === 'write_file' && json_decode($payload['messages'][2]['tool_calls'][0]['function']['arguments'], true)['path'] === 'notas.md' && $payload['messages'][3]['role'] === 'tool' && $payload['messages'][3]['tool_call_id'] === 'toolu_1', 'OpenAI: function calls and tool messages');
check($payload['tools'][0]['type'] === 'function' && $payload['tools'][0]['function']['parameters']['required'] === ['path'], 'OpenAI: function tool definitions');
[, , $or] = piBuildRequest(['provider' => 'openrouter', 'model' => 'x/y', 'apiKey' => 'sk-or-xxxxxxxxxxxxxxxxxxxx'], 's', $clean, [], 500);
check(isset($or['max_tokens']) && !isset($or['tools']), 'OpenRouter: max_tokens, no tools key when there are none');

[$t, $e] = piParseResponse('anthropic', ['content' => [['type' => 'text', 'text' => 'Listo'], ['type' => 'tool_use', 'id' => 'tu1', 'name' => 'read_file', 'input' => ['path' => 'a.md']]], 'stop_reason' => 'tool_use', 'usage' => ['input_tokens' => 10, 'output_tokens' => 5]]);
check($e === null && $t['text'] === 'Listo' && $t['toolCalls'][0]['input']['path'] === 'a.md' && $t['stop'] === 'tool' && $t['usage'] === ['input' => 10, 'output' => 5], 'Anthropic response is normalized');
[$t] = piParseResponse('openai', ['choices' => [['message' => ['content' => null, 'tool_calls' => [['id' => 'c1', 'type' => 'function', 'function' => ['name' => 'write_file', 'arguments' => '{"path":"x","content":"y"}']]]], 'finish_reason' => 'tool_calls']], 'usage' => ['prompt_tokens' => 7, 'completion_tokens' => 3]]);
check($t['toolCalls'][0]['name'] === 'write_file' && $t['toolCalls'][0]['input']['content'] === 'y' && $t['stop'] === 'tool' && $t['usage']['input'] === 7, 'OpenAI response is normalized (arguments JSON parsed)');
[$t] = piParseResponse('openai', ['choices' => [['message' => ['content' => 'fin'], 'finish_reason' => 'length']]]);
check($t['stop'] === 'length' && $t['toolCalls'] === [], 'length stops are reported');
[$t] = piParseResponse('openai', ['choices' => [['message' => ['content' => '', 'tool_calls' => [['function' => ['name' => 'ls', 'arguments' => 'not json']]]]]]]);
check($t['toolCalls'][0]['id'] !== '' && $t['toolCalls'][0]['input'] instanceof stdClass, 'missing ids are generated and broken arguments become an empty object');
check(piParseResponse('anthropic', ['content' => []])[1] === 'provider_bad_response' && piParseResponse('openai', 'x')[1] === 'provider_bad_response', 'empty or invalid provider answers are errors');
check(piParseResponse('openai', ['choices' => [['message' => ['tool_calls' => [['function' => ['name' => 'rm -rf /', 'arguments' => '{}']]]]]]])[1] === 'provider_bad_response', 'tool names are validated on the way back too');

$GLOBALS['PI_AGENT_TRANSPORT'] = fn($c, $s, $m, $t, $max) => [['text' => 'via seam', 'toolCalls' => [], 'stop' => 'end', 'usage' => ['input' => 1, 'output' => 1]], null];
check(piComplete(['provider' => 'openai', 'model' => 'x', 'apiKey' => 'k'], 's', $clean, [], 10)[0]['text'] === 'via seam', 'the test seam replaces the network');
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
