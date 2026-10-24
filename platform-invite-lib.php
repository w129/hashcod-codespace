<?php
declare(strict_types=1);
require_once __DIR__ . '/mldsa-access.php';
require_once __DIR__ . '/shared-state.php';

// Invite a friend/sibling into a 5-day guest window — their own access, not a shared login: the guest
// gets Toolbook/tools like the free trial does, under their own browser identity, never the owner's
// subscription or quota. Only an account with real, paid Hashcod Pro can create one (platform-period-lib.php
// checks platformProActive(), never trial or an existing guest window, before calling inviteCreate()).
const INVITE_GUEST_DAYS = 5;
const INVITE_TTL = 14 * 86400;      // an unredeemed invite link expires after 14 days
const GUEST_COOKIE = 'hashcod_guest_v1';

function inviteDir(): string {
    $dir = __DIR__ . '/data_storage/platform-invites';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    @chmod($dir, 0700);
    return $dir;
}
function inviteFile(string $code): string { return inviteDir() . '/' . $code . '.json'; }

/** @return string|null the invite code, or null if it could not be stored. */
function inviteCreate(string $ownerToken): ?string {
    $code = bin2hex(random_bytes(16));
    $record = json_encode(['owner' => $ownerToken, 'createdAt' => time(), 'used' => false], JSON_UNESCAPED_SLASHES);
    if (sharedStateConfigured()) {
        $ok = sharedStateSetEx('invite', $code, $record, INVITE_TTL);
        if ($ok === true) return $code;
        if ($ok === false) return null;
        // null: Redis unavailable right now — fall back to the file below.
    }
    $fh = @fopen(inviteFile($code), 'x');
    if ($fh === false) return null;
    fwrite($fh, $record);
    fclose($fh);
    return $code;
}

/** One-time redemption: marks the code used and returns true, or false if it's missing/already used/malformed. */
function inviteRedeem(string $code): bool {
    if (!preg_match('/^[a-f0-9]{32}$/D', $code)) return false;

    if (sharedStateConfigured()) {
        $raw = sharedStateGet('invite', $code);
        if (is_string($raw)) {
            $data = json_decode($raw, true);
            if (!is_array($data) || !empty($data['used'])) return false;
            $data['used'] = true;
            return sharedStateSetEx('invite', $code, json_encode($data, JSON_UNESCAPED_SLASHES), INVITE_TTL) === true;
        }
    }

    $file = inviteFile($code);
    if (!is_file($file)) return false;
    $fh = @fopen($file, 'c+');
    if ($fh === false) return false;
    try {
        flock($fh, LOCK_EX);
        $raw = stream_get_contents($fh);
        $data = $raw !== false && $raw !== '' ? json_decode($raw, true) : null;
        if (!is_array($data) || !empty($data['used'])) return false;
        $data['used'] = true;
        ftruncate($fh, 0);
        rewind($fh);
        fwrite($fh, json_encode($data, JSON_UNESCAPED_SLASHES));
        fflush($fh);
        return true;
    } finally {
        flock($fh, LOCK_UN);
        fclose($fh);
    }
}

/** Grants the current browser a 5-day guest window (own access, never the owner's subscription/quota). */
function guestGrant(): array {
    $expiresAt = time() + INVITE_GUEST_DAYS * 86400;
    mldsaCookie(GUEST_COOKIE, mldsaSeal(['kind' => 'guest-v1', 'host' => mldsaHost(), 'expiresAt' => $expiresAt]), $expiresAt);
    return ['active' => true, 'expiresAt' => $expiresAt];
}

function guestData(): ?array {
    $raw = (string)($_COOKIE[GUEST_COOKIE] ?? '');
    if ($raw === '') return null;
    $data = mldsaOpen($raw);
    if (!is_array($data) || ($data['kind'] ?? '') !== 'guest-v1' || !hash_equals((string)($data['host'] ?? ''), mldsaHost())) return null;
    return $data;
}

function guestActive(): bool {
    $data = guestData();
    return is_array($data) && is_int($data['expiresAt'] ?? null) && $data['expiresAt'] > time();
}
