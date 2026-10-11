<?php
/**
 * Espacio de agentes (Toolbook slot 2-2) — server side. The agent loop and its tools run in the user's browser (projects live in the
 * user's IndexedDB); this file only relays one model turn at a time with the USER'S OWN API key. Inspired by PI-Desktop
 * (https://github.com/vastsa/PI-Desktop, LGPL-3.0): persistent projects, sessions, model freedom, plan and sub-agents. No code is copied.
 *
 *   GET    /api/pi-agent/status   key configured? (never returns the key)
 *   POST   /api/pi-agent/key      {provider, model, apiKey, consent:true}   same sealed-cookie key as the Cuaderno / Diagramas
 *   DELETE /api/pi-agent/key
 *   POST   /api/pi-agent/chat     {system, messages[], tools[], maxTokens}  -> {text, toolCalls[], stop, usage}
 *
 * Open to every active platform period (free or Pro): the user pays their own provider. There is no shell, file or network tool on the
 * server: tool calls are only returned to the browser, which executes them inside the user's own virtual project.
 */
require_once __DIR__ . '/notebook-ai.php';

const PI_MAX_BODY = 1048576;
const PI_MAX_MESSAGES = 120;
const PI_MAX_TOOLS = 16;
const PI_MAX_TEXT = 60000;
const PI_MAX_OUTPUT = 8192;

function piJson(array $payload, int $code = 200): void {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
}

function piName($v): bool { return is_string($v) && preg_match('/^[A-Za-z][A-Za-z0-9_-]{0,39}$/', $v) === 1; }
function piStr($v, int $max = PI_MAX_TEXT): string { return is_string($v) ? mb_substr($v, 0, $max) : ''; }

/** Validates and bounds the client conversation. Canonical shape: user{content} | assistant{text, toolCalls[{id,name,input}]} | tool{results[{id,name,content,isError}]}. */
function piCleanMessages($raw): ?array {
    if (!is_array($raw) || !$raw || count($raw) > PI_MAX_MESSAGES) return null;
    $out = [];
    foreach ($raw as $m) {
        if (!is_array($m)) return null;
        $role = $m['role'] ?? '';
        if ($role === 'user') { $out[] = ['role' => 'user', 'content' => piStr($m['content'] ?? '')]; }
        elseif ($role === 'assistant') {
            $calls = [];
            foreach (is_array($m['toolCalls'] ?? null) ? $m['toolCalls'] : [] as $c) {
                if (!is_array($c) || !piName($c['name'] ?? null) || !is_string($c['id'] ?? null) || !preg_match('/^[A-Za-z0-9_.:-]{1,80}$/', $c['id'])) return null;
                $calls[] = ['id' => $c['id'], 'name' => $c['name'], 'input' => is_array($c['input'] ?? null) ? $c['input'] : new stdClass()];
            }
            $out[] = ['role' => 'assistant', 'text' => piStr($m['text'] ?? ''), 'toolCalls' => $calls];
        } elseif ($role === 'tool') {
            $results = [];
            foreach (is_array($m['results'] ?? null) ? $m['results'] : [] as $r) {
                if (!is_array($r) || !is_string($r['id'] ?? null) || !preg_match('/^[A-Za-z0-9_.:-]{1,80}$/', $r['id'])) return null;
                $results[] = ['id' => $r['id'], 'name' => piName($r['name'] ?? null) ? $r['name'] : 'tool', 'content' => piStr($r['content'] ?? '', 30000), 'isError' => !empty($r['isError'])];
            }
            if (!$results) return null;
            $out[] = ['role' => 'tool', 'results' => $results];
        } else return null;
    }
    return $out[0]['role'] === 'user' ? $out : null;
}

function piCleanTools($raw): ?array {
    if ($raw === null) return [];
    if (!is_array($raw) || count($raw) > PI_MAX_TOOLS) return null;
    $out = [];
    foreach ($raw as $t) {
        if (!is_array($t) || !piName($t['name'] ?? null) || !is_array($t['parameters'] ?? null)) return null;
        $out[] = ['name' => $t['name'], 'description' => piStr($t['description'] ?? '', 600), 'parameters' => $t['parameters']];
    }
    return $out;
}

/** Provider request for one turn: [url, headers[], payload]. Pure (tests/test_pi_agent.php). */
function piBuildRequest(array $config, string $system, array $messages, array $tools, int $maxTokens): array {
    $provider = nbaiProviders()[$config['provider']];
    if ($provider['style'] === 'anthropic') {
        $msgs = [];
        foreach ($messages as $m) {
            if ($m['role'] === 'user') $msgs[] = ['role' => 'user', 'content' => $m['content']];
            elseif ($m['role'] === 'assistant') {
                $blocks = [];
                if ($m['text'] !== '') $blocks[] = ['type' => 'text', 'text' => $m['text']];
                foreach ($m['toolCalls'] as $c) $blocks[] = ['type' => 'tool_use', 'id' => $c['id'], 'name' => $c['name'], 'input' => $c['input']];
                $msgs[] = ['role' => 'assistant', 'content' => $blocks ?: [['type' => 'text', 'text' => '…']]];
            } else {
                $msgs[] = ['role' => 'user', 'content' => array_map(fn($r) => ['type' => 'tool_result', 'tool_use_id' => $r['id'], 'content' => $r['content'], 'is_error' => $r['isError']], $m['results'])];
            }
        }
        $payload = ['model' => $config['model'], 'max_tokens' => $maxTokens, 'system' => $system, 'messages' => $msgs];
        if ($tools) $payload['tools'] = array_map(fn($t) => ['name' => $t['name'], 'description' => $t['description'], 'input_schema' => $t['parameters']], $tools);
        return [$provider['url'], ['Content-Type: application/json', 'x-api-key: ' . $config['apiKey'], 'anthropic-version: 2023-06-01'], $payload];
    }
    $msgs = [['role' => 'system', 'content' => $system]];
    foreach ($messages as $m) {
        if ($m['role'] === 'user') $msgs[] = ['role' => 'user', 'content' => $m['content']];
        elseif ($m['role'] === 'assistant') {
            $msg = ['role' => 'assistant', 'content' => $m['text'] !== '' ? $m['text'] : null];
            if ($m['toolCalls']) $msg['tool_calls'] = array_map(fn($c) => ['id' => $c['id'], 'type' => 'function', 'function' => ['name' => $c['name'], 'arguments' => json_encode($c['input'], JSON_UNESCAPED_UNICODE)]], $m['toolCalls']);
            $msgs[] = $msg;
        } else {
            foreach ($m['results'] as $r) $msgs[] = ['role' => 'tool', 'tool_call_id' => $r['id'], 'content' => ($r['isError'] ? 'ERROR: ' : '') . $r['content']];
        }
    }
    $payload = ['model' => $config['model'], ($provider['style'] === 'openai' ? 'max_completion_tokens' : 'max_tokens') => $maxTokens, 'messages' => $msgs];
    if ($tools) $payload['tools'] = array_map(fn($t) => ['type' => 'function', 'function' => ['name' => $t['name'], 'description' => $t['description'], 'parameters' => $t['parameters']]], $tools);
    return [$provider['url'], ['Content-Type: application/json', 'Authorization: Bearer ' . $config['apiKey']], $payload];
}

/** Normalizes a provider response: [{text, toolCalls[], stop, usage}, null] or [null, error-code]. Pure. */
function piParseResponse(string $style, $data): array {
    if (!is_array($data)) return [null, 'provider_bad_response'];
    $text = ''; $calls = []; $stop = 'end';
    if ($style === 'anthropic') {
        foreach (is_array($data['content'] ?? null) ? $data['content'] : [] as $b) {
            if (($b['type'] ?? '') === 'text') $text .= (string)($b['text'] ?? '');
            elseif (($b['type'] ?? '') === 'tool_use' && piName($b['name'] ?? null)) $calls[] = ['id' => (string)($b['id'] ?? ''), 'name' => $b['name'], 'input' => is_array($b['input'] ?? null) ? $b['input'] : new stdClass()];
        }
        if (($data['stop_reason'] ?? '') === 'max_tokens') $stop = 'length';
        $usage = ['input' => (int)($data['usage']['input_tokens'] ?? 0), 'output' => (int)($data['usage']['output_tokens'] ?? 0)];
    } else {
        $msg = $data['choices'][0]['message'] ?? null;
        if (!is_array($msg)) return [null, 'provider_bad_response'];
        $text = is_string($msg['content'] ?? null) ? $msg['content'] : '';
        foreach (is_array($msg['tool_calls'] ?? null) ? $msg['tool_calls'] : [] as $c) {
            $name = $c['function']['name'] ?? null;
            if (!piName($name)) continue;
            $args = json_decode((string)($c['function']['arguments'] ?? '{}'), true);
            $calls[] = ['id' => (string)($c['id'] ?? ''), 'name' => $name, 'input' => is_array($args) ? $args : new stdClass()];
        }
        if (($data['choices'][0]['finish_reason'] ?? '') === 'length') $stop = 'length';
        $usage = ['input' => (int)($data['usage']['prompt_tokens'] ?? 0), 'output' => (int)($data['usage']['completion_tokens'] ?? 0)];
    }
    foreach ($calls as $i => $c) if ($c['id'] === '') $calls[$i]['id'] = 'call_' . bin2hex(random_bytes(6));
    if ($text === '' && !$calls) return [null, 'provider_bad_response'];
    return [['text' => $text, 'toolCalls' => $calls, 'stop' => $calls ? 'tool' : $stop, 'usage' => $usage], null];
}

function piComplete(array $config, string $system, array $messages, array $tools, int $maxTokens): array {
    if (isset($GLOBALS['PI_AGENT_TRANSPORT']) && is_callable($GLOBALS['PI_AGENT_TRANSPORT'])) return ($GLOBALS['PI_AGENT_TRANSPORT'])($config, $system, $messages, $tools, $maxTokens);   // test seam
    [$url, $headers, $payload] = piBuildRequest($config, $system, $messages, $tools, $maxTokens);
    $raw = '';
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE), CURLOPT_HTTPHEADER => $headers,
        CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_TIMEOUT => 110, CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_WRITEFUNCTION => static function ($c, string $chunk) use (&$raw): int { if (strlen($raw) + strlen($chunk) > 4194304) return 0; $raw .= $chunk; return strlen($chunk); }]);
    $ok = curl_exec($ch); $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE); curl_close($ch);
    if ($ok === false || $status === 0) return [null, 'provider_unreachable'];
    if ($status === 401 || $status === 403) return [null, 'key_rejected'];
    if ($status === 404) return [null, 'model_not_found'];
    if ($status === 429) return [null, 'provider_rate_limited'];
    $data = json_decode($raw, true);
    if ($status !== 200 || !is_array($data)) return [null, $status === 400 ? 'provider_bad_request' : 'provider_error'];
    return piParseResponse(nbaiProviders()[$config['provider']]['style'], $data);
}

function piHandleChat(): void {
    $config = nbaiReadCookie();
    $stored = $config;
    if ($config === null) { piJson(['ok' => false, 'error' => 'Conecta tu clave de API para usar el espacio de agentes.', 'code' => 'no_key'], 401); return; }
    $in = nbaiBody();
    $messages = is_array($in) ? piCleanMessages($in['messages'] ?? null) : null;
    $tools = is_array($in) ? piCleanTools($in['tools'] ?? null) : null;
    $system = is_array($in) ? piStr($in['system'] ?? '', 20000) : '';
    $max = is_array($in) ? max(256, min(PI_MAX_OUTPUT, (int)($in['maxTokens'] ?? 4096))) : 0;
    if ($messages === null || $tools === null || $system === '') { piJson(['ok' => false, 'error' => 'Solicitud no válida.', 'code' => 'bad_request'], 400); return; }
    // An optional per-request model keeps the key but lets the user switch models without re-entering it.
    if (is_array($in) && nbaiValidModel($in['model'] ?? null)) $config['model'] = $in['model'];
    [$turn, $error] = piComplete($config, $system, $messages, $tools, $max);
    if ($error !== null) { piJson(['ok' => false, 'error' => nbaiErrorMessage($error), 'code' => $error], $error === 'key_rejected' ? 422 : 502); return; }
    nbaiSetCookie($stored);   // sliding 30-minute window (the per-request model is not stored)
    piJson(['ok' => true] + $turn);
}

function piHandleApi($uri): bool {
    $uri = (string)$uri;
    if (strpos($uri, '/api/pi-agent/') !== 0) return false;
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method !== 'GET' && (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0)) { piJson(['ok' => false, 'error' => 'Se requiere una solicitud del mismo origen.'], 403); return true; }
    $bucket = $uri === '/api/pi-agent/key' ? ['pi_agent_key', 10, 60] : ['pi_agent_chat', 90, 60];
    $limit = securityRateAllowSliding($bucket[0], $bucket[1], $bucket[2]);
    if (empty($limit['allowed'])) { piJson(['ok' => false, 'error' => 'Espera un minuto antes de continuar.', 'code' => 'rate_limited'], 429); return true; }
    if ($uri === '/api/pi-agent/status' && $method === 'GET') {
        $config = nbaiReadCookie();
        piJson(['ok' => true, 'configured' => $config !== null] + ($config ? ['provider' => $config['provider'], 'model' => $config['model'], 'expiresAt' => $config['expiresAt']] : []));
    } elseif ($uri === '/api/pi-agent/key' && in_array($method, ['POST', 'DELETE'], true)) {
        nbaiHandleKey($method);
    } elseif ($uri === '/api/pi-agent/chat' && $method === 'POST') {
        piHandleChat();
    } else piJson(['ok' => false, 'error' => 'Ruta no encontrada'], 404);
    return true;
}
