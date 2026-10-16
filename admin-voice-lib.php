<?php
declare(strict_types=1);

// Admin voice gate. The owner's voice is the entry (no file needed), always behind the authorized network. Stateless signed tokens work on every replica:
//   challenge token (body)    = a random Spanish phrase the owner must say now, 2 minutes, bound to the client IP
//   stage-1 ticket  (cookie)  = legacy CodeKey step; the CodeKey path still asks for the voice afterwards
// The audio is checked by scripts/voice_gate.py: Whisper confirms the phrase, an ECAPA-TDNN voiceprint confirms the speaker.
// The voiceprint (HASHCOD_ADMIN_VOICEPRINT or data_storage/security/admin-voiceprint.b64) is biometric data: never commit it.

const ADMIN_VOICE_STAGE_TTL = 300;
const ADMIN_VOICE_CHALLENGE_TTL = 120;
const ADMIN_VOICE_MAX_BYTES = 786432;
const ADMIN_VOICE_WORDS = ['lluvia', 'montaña', 'cobre', 'faro', 'nube', 'puente', 'cometa', 'jardín', 'trueno', 'espejo', 'campana', 'ámbar',
    'río', 'velero', 'granito', 'luciérnaga', 'tormenta', 'sendero', 'aurora', 'volcán', 'pantera', 'cristal', 'bosque', 'marea',
    'relámpago', 'planeta', 'cascada', 'brújula', 'tambor', 'horizonte', 'laguna', 'peñasco', 'colibrí', 'castillo', 'sombra', 'rubí',
    'desierto', 'cañón', 'estrella', 'fuego', 'invierno', 'manzana', 'naranja', 'violín', 'tortuga', 'ballena', 'caracol', 'arena'];

function adminVoiceRequired(): bool {
    return trim((string)getenv('HASHCOD_ADMIN_VOICE')) === '1';
}

function adminVoiceVoiceprint(): string {
    $raw = trim((string)secretGet('HASHCOD_ADMIN_VOICEPRINT', ''));
    if ($raw === '') {
        $file = __DIR__ . '/data_storage/security/admin-voiceprint.b64';
        $raw = is_file($file) ? trim((string)@file_get_contents($file)) : '';
    }
    $bin = base64_decode($raw, true);
    return is_string($bin) && strlen($bin) === 768 ? $raw : '';
}

function adminVoicePython(): string {
    $configured = trim((string)getenv('HASHCOD_VOICE_PYTHON'));
    return $configured !== '' ? $configured : (is_executable('/opt/l8-voice/bin/python') ? '/opt/l8-voice/bin/python' : 'python3');
}

function adminVoiceSign(array $payload): string {
    $key = adminTicketSigningKey();
    $json = json_encode($payload, JSON_UNESCAPED_SLASHES);
    if ($key === '' || !is_string($json)) return '';
    $encoded = adminBase64UrlEncode($json);
    return $encoded . '.' . hash_hmac('sha256', $encoded, $key);
}

function adminVoiceOpen(string $token, string $kind): ?array {
    $key = adminTicketSigningKey();
    if ($key === '' || strlen($token) > 1024 || substr_count($token, '.') !== 1) return null;
    [$encoded, $sig] = explode('.', $token, 2);
    if (!hash_equals(hash_hmac('sha256', $encoded, $key), $sig)) return null;
    $data = json_decode(adminBase64UrlDecode($encoded), true);
    if (!is_array($data) || ($data['k'] ?? '') !== $kind || (int)($data['exp'] ?? 0) < time()) return null;
    return $data;
}

function adminVoiceIssueStage(string $ip): string {
    if ($ip === '') return '';
    return adminVoiceSign(['k' => 'stage1', 'ip' => $ip, 'cred' => adminCredentialDigest(), 'n' => bin2hex(random_bytes(12)), 'exp' => time() + ADMIN_VOICE_STAGE_TTL]);
}

function adminVoiceStageValid(string $ticket, string $ip): ?array {
    $data = adminVoiceOpen($ticket, 'stage1');
    if ($data === null || $ip === '' || !hash_equals((string)$data['ip'], $ip)) return null;
    return hash_equals(adminCredentialDigest(), (string)($data['cred'] ?? '')) ? $data : null;
}

function adminVoicePhrase(): string {
    $pool = ADMIN_VOICE_WORDS;
    $picked = [];
    while (count($picked) < 5) {
        $word = $pool[random_int(0, count($pool) - 1)];
        if (!in_array($word, $picked, true)) $picked[] = $word;
    }
    return implode(' ', $picked);
}

// Voice is the door by itself (the owner's decision): the challenge is bound to the client IP and expires in 2 minutes.
// The network restriction (38.196.115.0/24) stays in front of it in adminDeviceApi().
function adminVoiceIssueChallenge(string $ip): array {
    $phrase = adminVoicePhrase();
    $token = adminVoiceSign(['k' => 'challenge', 'ip' => $ip, 'ph' => $phrase, 'n' => bin2hex(random_bytes(8)), 'exp' => time() + ADMIN_VOICE_CHALLENGE_TTL]);
    return ['phrase' => $phrase, 'token' => $token, 'expiresIn' => ADMIN_VOICE_CHALLENGE_TTL];
}

// Failed attempts are counted per client IP in a small file: 5 misses in 15 minutes lock voice entry for that IP.
function adminVoiceLockFile(string $ip): string {
    return __DIR__ . '/data_storage/security/admin-voice-' . substr(hash('sha256', $ip), 0, 24) . '.json';
}

function adminVoiceLocked(string $ip): bool {
    $data = json_decode((string)@file_get_contents(adminVoiceLockFile($ip)), true);
    if (!is_array($data)) return false;
    $recent = array_filter((array)($data['miss'] ?? []), fn($t) => is_int($t) && $t > time() - 900);
    return count($recent) >= 5;
}

function adminVoiceRecord(string $ip, bool $ok): void {
    $file = adminVoiceLockFile($ip);
    if ($ok) { @unlink($file); return; }
    $dir = dirname($file);
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    $data = json_decode((string)@file_get_contents($file), true);
    $miss = array_values(array_filter((array)($data['miss'] ?? []), fn($t) => is_int($t) && $t > time() - 900));
    $miss[] = time();
    @file_put_contents($file, json_encode(['miss' => $miss]), LOCK_EX);
}

// Convert whatever the browser recorded (webm/ogg/mp4) to a 16 kHz mono WAV, at most 10 s, with the silence at both ends trimmed:
// the checks then work on ~4 s of speech instead of the whole 7 s recording, which is what keeps the verdict under a second.
function adminVoiceFfmpeg(string $tmpUpload, string $filter): string {
    $out = tempnam(sys_get_temp_dir(), 'hcv') . '.wav';
    $cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-t', '10', '-i', $tmpUpload, '-ac', '1', '-ar', '16000'];
    if ($filter !== '') array_push($cmd, '-af', $filter);
    array_push($cmd, '-f', 'wav', $out);
    $proc = @proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    if (!is_resource($proc)) return '';
    fclose($pipes[0]); stream_get_contents($pipes[1]); stream_get_contents($pipes[2]); fclose($pipes[1]); fclose($pipes[2]);
    $ok = proc_close($proc) === 0 && is_file($out) && filesize($out) > 32000;   // at least 1 s
    if (!$ok) { @unlink($out); return ''; }
    return $out;
}

function adminVoiceToWav(string $tmpUpload): string {
    $trim = 'silenceremove=start_periods=1:start_silence=0.15:start_threshold=-42dB,areverse,silenceremove=start_periods=1:start_silence=0.15:start_threshold=-42dB,areverse';
    $wav = adminVoiceFfmpeg($tmpUpload, $trim);
    return $wav !== '' ? $wav : adminVoiceFfmpeg($tmpUpload, '');   // a very quiet or very short clip: use it untrimmed
}

function adminVoiceSocket(): string {
    $configured = trim((string)getenv('HASHCOD_VOICE_SOCKET'));
    return $configured !== '' ? $configured : __DIR__ . '/data_storage/security/voice.sock';
}

// Start the warm engine in the background (idempotent) so Whisper + ECAPA are loaded while the owner reads the phrase and records.
function adminVoiceWarm(): void {
    $sock = adminVoiceSocket();
    $probe = @stream_socket_client('unix://' . $sock, $errno, $err, 0.5);
    if ($probe) { fclose($probe); return; }
    $marker = $sock . '.starting';
    if (is_file($marker) && filemtime($marker) > time() - 90) return;   // already launching
    $dir = dirname($sock);
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    @touch($marker);
    $cmd = 'HASHCOD_VOICE_SOCKET=' . escapeshellarg($sock) . ' nohup ' . escapeshellarg(adminVoicePython()) . ' ' . escapeshellarg(__DIR__ . '/scripts/voice_gate.py') . ' serve >/dev/null 2>&1 &';
    $proc = @proc_open(['/bin/sh', '-c', $cmd], [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, __DIR__);
    if (is_resource($proc)) proc_close($proc);
}

// True when the warm worker has finished loading (its socket only exists after the models are loaded and warmed up).
function adminVoiceReady(): bool {
    $probe = @stream_socket_client('unix://' . adminVoiceSocket(), $errno, $err, 0.5);
    if (!$probe) return false;
    fclose($probe);
    return true;
}

// Fast path: ask the warm worker (about 1-3 s). Returns the decoded reply or null when it is not reachable.
function adminVoiceCheckWarm(string $wav, string $phrase, string $voiceprint): ?array {
    $client = @stream_socket_client('unix://' . adminVoiceSocket(), $errno, $err, 1.0);
    if (!$client) return null;
    stream_set_timeout($client, 60);
    fwrite($client, json_encode(['wav' => $wav, 'phrase' => $phrase, 'voiceprint' => $voiceprint]) . "\n");
    $line = fgets($client, 65536);
    fclose($client);
    $r = is_string($line) ? json_decode(trim($line), true) : null;
    return is_array($r) && !empty($r['ok']) ? $r : null;
}

// Returns ['ok'=>bool, 'phraseOk'=>bool, 'speakerOk'=>bool] or null when the voice engine itself is unavailable.
function adminVoiceCheck(string $wav, string $phrase): ?array {
    $voiceprint = adminVoiceVoiceprint();
    if ($voiceprint === '') return null;
    $r = adminVoiceCheckWarm($wav, $phrase, $voiceprint);
    if ($r === null) {
        // Cold path (worker not up yet): the one-shot command loads the models itself, slower but correct.
        $cmd = [adminVoicePython(), __DIR__ . '/scripts/voice_gate.py', 'check', $wav];
        $proc = @proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, __DIR__);
        if (!is_resource($proc)) return null;
        fwrite($pipes[0], (string)json_encode(['voiceprint' => $voiceprint, 'phrase' => $phrase]));
        fclose($pipes[0]);
        $out = (string)stream_get_contents($pipes[1]);
        stream_get_contents($pipes[2]);
        fclose($pipes[1]); fclose($pipes[2]);
        $code = proc_close($proc);
        $r = json_decode(trim($out), true);
        if ($code !== 0 || !is_array($r) || empty($r['ok'])) return null;
    }
    $phraseOk = ($r['phraseOk'] ?? false) === true;
    $speakerOk = ($r['speakerOk'] ?? false) === true;
    return ['ok' => $phraseOk && $speakerOk, 'phraseOk' => $phraseOk, 'speakerOk' => $speakerOk];
}
