<?php
declare(strict_types=1);

// Administrator entry by ML-DSA-87 challenge-response (post-quantum signature, FIPS 204). Nothing reusable is ever typed or stored:
//   1. POST /api/admin-device/key-challenge   -> the server issues  HASHCOD-ADMIN-V1|<ip>|<nonce>|<expires>  (bound to the client IP, 2 minutes)
//   2. the owner signs that exact text on their own computer with the ML-DSA-87 secret key (it never leaves it)
//   3. POST /api/admin-device/key {token, signature} -> the server checks the signature with the PUBLIC key, burns the nonce, opens the session
// The only server-side setting is the public key: HASHCOD_ADMIN_PUBKEY_B64 (base64 of the 2592-byte ML-DSA-87 public key). It is not a secret.

const ADMIN_KEY_MAX_BYTES = 16384;
const ADMIN_KEY_CHALLENGE_TTL = 120;
const ADMIN_KEY_PUBLIC_BYTES = 2592;
const ADMIN_KEY_SIGNATURE_BYTES = 4627;

function adminKeyPublicKey(): string {
    $b64 = preg_replace('/\s+/', '', (string)secretGet('HASHCOD_ADMIN_PUBKEY_B64', '')) ?? '';
    $raw = base64_decode($b64, true);
    return is_string($raw) && strlen($raw) === ADMIN_KEY_PUBLIC_BYTES ? $b64 : '';
}

function adminKeyAvailable(): bool {
    return adminKeyPublicKey() !== '' && adminTicketSigningKey() !== '';
}

function adminKeyMessage(string $ip, string $nonce, int $exp): string {
    return 'HASHCOD-ADMIN-V1|' . $ip . '|' . $nonce . '|' . $exp;
}

function adminKeyToken(array $payload): string {
    $key = adminTicketSigningKey();
    $json = json_encode($payload, JSON_UNESCAPED_SLASHES);
    if ($key === '' || !is_string($json)) return '';
    $encoded = adminBase64UrlEncode($json);
    return $encoded . '.' . hash_hmac('sha256', $encoded, $key);
}

function adminKeyOpenToken(string $token): ?array {
    $key = adminTicketSigningKey();
    if ($key === '' || strlen($token) > 1024 || substr_count($token, '.') !== 1) return null;
    [$encoded, $sig] = explode('.', $token, 2);
    if (!hash_equals(hash_hmac('sha256', $encoded, $key), $sig)) return null;
    $data = json_decode(adminBase64UrlDecode($encoded), true);
    if (!is_array($data) || ($data['k'] ?? '') !== 'admkey' || (int)($data['exp'] ?? 0) < time()) return null;
    return $data;
}

// A fresh challenge for this client IP: the exact text to sign plus the token that proves the server issued it.
function adminKeyIssueChallenge(string $ip): array {
    $nonce = bin2hex(random_bytes(16));
    $exp = time() + ADMIN_KEY_CHALLENGE_TTL;
    return [
        'message' => adminKeyMessage($ip, $nonce, $exp),
        'token' => adminKeyToken(['k' => 'admkey', 'ip' => $ip, 'n' => $nonce, 'exp' => $exp]),
        'expiresIn' => ADMIN_KEY_CHALLENGE_TTL,
    ];
}

// Each challenge works once. Redis (shared across replicas) when available, otherwise an exclusive-create marker on this instance.
function adminKeyClaimNonce(string $nonce): bool {
    $shared = sharedStateClaim('adminkey', $nonce, ADMIN_KEY_CHALLENGE_TTL + 60);
    if ($shared !== null) return $shared;
    $dir = __DIR__ . '/data_storage/security/admin-key-nonces';
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) return false;
    foreach (glob($dir . '/*.used') ?: [] as $old) { if (@filemtime($old) < time() - 600) @unlink($old); }
    $fp = @fopen($dir . '/' . hash('sha256', $nonce) . '.used', 'x');
    if ($fp === false) return false;
    fclose($fp);
    return true;
}

function adminKeyPython(): string {
    return is_executable('/opt/l8-py/bin/python') ? '/opt/l8-py/bin/python' : 'python3';
}

// ML-DSA-87 verification with the public key (scripts/mldsa87_access.py, the same verifier the platform's entry gate uses).
function adminKeyVerifySignature(string $publicKeyB64, string $message, string $signatureB64): bool {
    $proc = @proc_open([adminKeyPython(), __DIR__ . '/scripts/mldsa87_access.py', 'verify-json'],
        [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, __DIR__);
    if (!is_resource($proc)) return false;
    fwrite($pipes[0], (string)json_encode(['public_key_b64' => $publicKeyB64, 'challenge' => $message, 'signature_b64' => $signatureB64]));
    fclose($pipes[0]);
    $out = (string)stream_get_contents($pipes[1]);
    stream_get_contents($pipes[2]);
    fclose($pipes[1]); fclose($pipes[2]);
    $code = proc_close($proc);
    $r = json_decode(trim($out), true);
    return $code === 0 && is_array($r) && ($r['ok'] ?? false) === true;
}

// Full check of a submitted answer. Returns '' on success or a reason code (never shown to the client in detail).
function adminKeyCheck(string $token, string $signatureB64, string $ip): string {
    $data = adminKeyOpenToken($token);
    if ($data === null || !hash_equals($ip, (string)($data['ip'] ?? ''))) return 'challenge';
    $signature = preg_replace('/\s+/', '', $signatureB64) ?? '';
    $raw = base64_decode($signature, true);
    if (!is_string($raw) || strlen($raw) !== ADMIN_KEY_SIGNATURE_BYTES) return 'signature';
    $publicKey = adminKeyPublicKey();
    if ($publicKey === '') return 'unconfigured';
    if (!adminKeyClaimNonce((string)$data['n'])) return 'replay';
    $message = adminKeyMessage($ip, (string)$data['n'], (int)$data['exp']);
    return adminKeyVerifySignature($publicKey, $message, $signature) ? '' : 'signature';
}

// 5 wrong answers in 15 minutes lock key entry for that client IP.
function adminKeyLockFile(string $ip): string {
    return __DIR__ . '/data_storage/security/admin-key-' . substr(hash('sha256', $ip), 0, 24) . '.json';
}

function adminKeyLocked(string $ip): bool {
    $data = json_decode((string)@file_get_contents(adminKeyLockFile($ip)), true);
    if (!is_array($data)) return false;
    $recent = array_filter((array)($data['miss'] ?? []), fn($t) => is_int($t) && $t > time() - 900);
    return count($recent) >= 5;
}

function adminKeyRecord(string $ip, bool $ok): void {
    $file = adminKeyLockFile($ip);
    if ($ok) { @unlink($file); return; }
    $dir = dirname($file);
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    $data = json_decode((string)@file_get_contents($file), true);
    $miss = array_values(array_filter((array)($data['miss'] ?? []), fn($t) => is_int($t) && $t > time() - 900));
    $miss[] = time();
    @file_put_contents($file, json_encode(['miss' => $miss]), LOCK_EX);
}
