<?php
declare(strict_types=1);
require_once __DIR__ . '/platform-period-lib.php';

function tokenizationAdminTicket(): string {
    $data = mldsaOpen((string)($_COOKIE['hashcod_tokenization_admin_v1'] ?? ''));
    if (!is_array($data) || ($data['kind'] ?? '') !== 'tokenization-admin-v1'
        || !hash_equals((string)($data['host'] ?? ''), mldsaHost())
        || (int)($data['expiresAt'] ?? 0) <= time()) return '';
    return is_string($data['ticket'] ?? null) ? $data['ticket'] : '';
}
function tokenizationWorker(string $action, array $body): array {
    $fallback = ['status' => 503, 'data' => ['ok' => false, 'error' => 'No se pudo conectar con las solicitudes. Intenta de nuevo.']];
    if (!function_exists('proc_open')) return $fallback;
    if (PHP_OS_FAMILY === 'Windows') {
        $command = [__DIR__ . '/tools/tokenization/hashcod-tokenization.exe'];
    } else {
        $python = getenv('HASHCOD_TOKENIZATION_PYTHON') ?: '/opt/l8-py/bin/python';
        if (!is_file($python)) $python = '/usr/bin/python3';
        $command = [$python, __DIR__ . '/tools/tokenization/backend.py'];
    }
    $input = json_encode(['action' => $action, 'body' => $body], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (!is_string($input) || strlen($input) > 16384) return $fallback;
    // Argument array avoids a shell. All executable paths are fixed server paths.
    $pipes = [];
    $process = @proc_open($command, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'a']], $pipes, __DIR__, null, ['bypass_shell' => true]);
    if (!is_resource($process)) return $fallback;
    fwrite($pipes[0], $input); fclose($pipes[0]);
    stream_set_blocking($pipes[1], false);
    $output = ''; $deadline = microtime(true) + 30; $valid = true;
    do {
        $chunk = fread($pipes[1], 8192);
        if ($chunk !== false) $output .= $chunk;
        if (strlen($output) > 1048576 || microtime(true) > $deadline) { $valid = false; proc_terminate($process); break; }
        $status = proc_get_status($process);
        if (!$status['running'] && feof($pipes[1])) break;
        usleep(10000);
    } while (true);
    fclose($pipes[1]); proc_close($process);
    $result = $valid ? json_decode($output, true) : null;
    if (!is_array($result) || !in_array($result['status'] ?? 0, [200, 400, 403, 405, 409, 413, 429, 503], true)
        || !is_array($result['data'] ?? null) || !is_bool($result['data']['ok'] ?? null)) return $fallback;
    return $result;
}

/**
 * The administrator's requests area talks to the Files edge function, which only answers callers with a live
 * access period. The admin dashboard has no platform period of its own (it is not an account), so the server
 * keeps one technical period for it — created and renewed with the same `period.free` call as "Entrar Gratis",
 * never sent to the browser. Stored in the shared KV (PostgreSQL) / Redis when configured, else a private file.
 */
function tokenizationServicePeriodStore(?array $value = null): ?array {
    $ns = 'tok-admin-period'; $key = 'v1';
    $file = __DIR__ . '/data_storage/security/tokenization-admin-period.json';
    if ($value !== null) {
        $json = (string)json_encode($value);
        try {
            if (function_exists('sharedKvEnabled') && sharedKvEnabled()) { sharedKvPut($ns, $key, $json); return $value; }
        } catch (Throwable $e) { /* fall through to the next store */ }
        if (sharedStateConfigured() && sharedStateSetEx($ns, $key, $json, 90 * 86400) === true) return $value;
        if (!is_dir(dirname($file))) @mkdir(dirname($file), 0700, true);
        @file_put_contents($file, $json, LOCK_EX);
        return $value;
    }
    $raw = null;
    try { if (function_exists('sharedKvEnabled') && sharedKvEnabled()) $raw = sharedKvGet($ns, $key); } catch (Throwable $e) { $raw = null; }
    if ($raw === null && sharedStateConfigured()) $raw = sharedStateGet($ns, $key);
    if ($raw === null && is_file($file)) $raw = (string)@file_get_contents($file);
    $data = is_string($raw) ? json_decode($raw, true) : null;
    return is_array($data) && is_string($data['token'] ?? null) ? $data : null;
}

/** A live period token for the admin's requests area ('' if the edge cannot give one right now). */
function tokenizationServicePeriodToken(): string {
    $saved = tokenizationServicePeriodStore();
    if ($saved && (int)($saved['expiresAt'] ?? 0) > time() + 3600) return $saved['token'];
    if (!function_exists('curl_init')) return '';
    // period.free with the saved token renews that same technical session once it expired; '' starts one.
    $ch = curl_init(hcsEdgeUrl() . '?action=period.free');
    $headers = ['Accept: application/json', 'Content-Type: application/json', 'X-Client-Route: hashcod-tokenization-admin'];
    if (hcsGatewaySecret() !== '') $headers[] = 'X-Hashcod-Gateway: ' . hcsGatewaySecret();
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode(['token' => $saved['token'] ?? '']), CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_TIMEOUT => 20, CURLOPT_HTTPHEADER => $headers]);
    $raw = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $data = is_string($raw) ? json_decode($raw, true) : null;
    if ($status !== 200 || !is_array($data) || empty($data['ok']) || !is_string($data['token'] ?? null) || ($data['state'] ?? '') !== 'active') {
        // A saved token the edge no longer accepts: forget it, so the next call starts a fresh session.
        if ($status === 403 && $saved) tokenizationServicePeriodStore(['token' => '', 'expiresAt' => 0]);
        error_log('[tokenization-admin] service period unavailable (HTTP ' . $status . ')');
        return '';
    }
    tokenizationServicePeriodStore(['token' => $data['token'], 'expiresAt' => (int)($data['expiresAt'] ?? 0)]);
    return $data['token'];
}
