<?php
declare(strict_types=1);

// Administrator key entry: typing the admin key (the Dilithium-5 administrator signature) opens the admin session, always behind the
// authorized network and the per-IP lockout. The server never stores the key itself when HASHCOD_ADMIN_KEY_SHA256 is used.
//   HASHCOD_ADMIN_KEY_SHA256   hex SHA-256 of the key with all whitespace removed (preferred: the key is not stored on the server)
//   DILITHIUM5_ADMIN_SIGNATURE legacy variable that already held the administrator signature; used when the hash variable is absent

const ADMIN_KEY_MAX_BYTES = 16384;
const ADMIN_KEY_MIN_LENGTH = 24;

function adminKeyNormalize(string $key): string {
    return (string)preg_replace('/\s+/', '', $key);
}

// Hex SHA-256 of the configured key, or '' when no key is configured.
function adminKeyConfiguredHash(): string {
    $hex = strtolower(trim((string)secretGet('HASHCOD_ADMIN_KEY_SHA256', '')));
    if (preg_match('/^[0-9a-f]{64}$/', $hex) === 1) return $hex;
    $raw = adminKeyNormalize((string)secretGet('DILITHIUM5_ADMIN_SIGNATURE', ''));
    return strlen($raw) >= ADMIN_KEY_MIN_LENGTH ? hash('sha256', $raw) : '';
}

function adminKeyAvailable(): bool {
    return adminKeyConfiguredHash() !== '';
}

function adminKeyCheck(string $input): bool {
    $configured = adminKeyConfiguredHash();
    $normalized = adminKeyNormalize($input);
    if ($configured === '' || strlen($normalized) < ADMIN_KEY_MIN_LENGTH) return false;
    return hash_equals($configured, hash('sha256', $normalized));
}

// 5 wrong keys in 15 minutes lock key entry for that client IP.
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
