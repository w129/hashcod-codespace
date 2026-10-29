<?php
declare(strict_types=1);
/**
 * TwinDesk pairing + WebRTC signaling relay.
 *
 * Phase 1 (previous commit): a short-lived code links a phone to a Hashcod Codespace account.
 * Phase 2 (this one): once the Android app claims that code, phone and browser exchange a WebRTC
 * offer/answer and ICE candidates through this relay (plain HTTP polling — no media ever passes
 * through the server, only the one-time SDP/ICE handshake), then the phone streams its screen and
 * receives remote-input commands directly over the resulting peer connection and its data channel.
 * Without a TURN server (not run by this platform), this only connects when the phone and the
 * admin's browser can reach each other directly — same network, or a NAT that allows it. See
 * twindesk-android/README.md for what else the Android side still needs.
 *
 * Storage: the shared state store (Redis, cross-instance) when configured, else a local file — same
 * fallback admin-key-lib.php already uses. Short TTLs (a pairing code, then a session once claimed)
 * mean losing state on redeploy is a non-issue, unlike pq-accounts' durable invitations/accounts.
 */
require_once __DIR__ . '/shared-state.php';

const TWINDESK_PAIR_TTL = 1200;           // a code must be claimed within 20 minutes — real headroom for a
                                           // first-time Android install (Play Protect, restricted settings,
                                           // Accessibility) before the browser silently moves on to a new code
const TWINDESK_SESSION_TTL = 1800;        // a claimed session idles out after 30 minutes of no signaling
const TWINDESK_PAIR_CODE_BYTES = 16;
const TWINDESK_DEVICE_TOKEN_BYTES = 24;
const TWINDESK_SIGNAL_QUEUE_MAX = 200;    // per role; oldest dropped first
const TWINDESK_ICE_SERVERS = [
    ['urls' => ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']],
];

function twindeskPairNamespace(): string { return 'twindesk-pair'; }
function twindeskSignalNamespace(string $role): string { return 'twindesk-signal-' . $role; }

function twindeskPairFile(string $code): string {
    return __DIR__ . '/data_storage/security/twindesk-pairing/' . hash('sha256', $code) . '.json';
}
function twindeskSignalFile(string $code, string $role): string {
    return __DIR__ . '/data_storage/security/twindesk-signal/' . $role . '-' . hash('sha256', $code) . '.json';
}

function twindeskStore(string $ns, string $key, array $record, int $ttl, string $fallbackPath): bool {
    // Stamped on every write (not just the pairing record) so the local-file fallback — which has no
    // TTL of its own — can enforce the same expiry the shared store would, for any namespace.
    $record['_stored_at'] = time();
    $record['_ttl'] = $ttl;
    $json = (string)json_encode($record, JSON_UNESCAPED_SLASHES);
    $shared = sharedStateSetEx($ns, $key, $json, $ttl);
    if ($shared !== null) return $shared;
    $dir = dirname($fallbackPath);
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) return false;
    return @file_put_contents($fallbackPath, $json, LOCK_EX) !== false;
}

function twindeskRead(string $ns, string $key, string $fallbackPath): ?array {
    $shared = sharedStateGet($ns, $key);
    if ($shared !== null) {
        $d = json_decode($shared, true);
        return is_array($d) ? $d : null;
    }
    if (!is_readable($fallbackPath)) return null;
    $d = json_decode((string)@file_get_contents($fallbackPath), true);
    // The local fallback has no TTL of its own: enforce whatever TTL the record was stored with
    // (shorter before a code is claimed, longer for a live session — see twindeskStore()).
    if (!is_array($d) || !is_int($d['_stored_at'] ?? null) || !is_int($d['_ttl'] ?? null) || time() - $d['_stored_at'] > $d['_ttl']) {
        @unlink($fallbackPath);
        return null;
    }
    return $d;
}

function twindeskPairStore(string $code, array $record, int $ttl = TWINDESK_PAIR_TTL): bool {
    return twindeskStore(twindeskPairNamespace(), $code, $record, $ttl, twindeskPairFile($code));
}
function twindeskPairRead(string $code): ?array {
    return twindeskRead(twindeskPairNamespace(), $code, twindeskPairFile($code));
}

/** A fresh pairing code for this account. Returns ['code'=>..., 'pairUrl'=>..., 'expiresIn'=>int]. */
function twindeskIssuePairing(string $uid, string $origin): array {
    $code = rtrim(strtr(base64_encode(random_bytes(TWINDESK_PAIR_CODE_BYTES)), '+/', '-_'), '=');
    twindeskPairStore($code, ['uid' => $uid, 'status' => 'pending', 'created_at' => time()]);
    return ['code' => $code, 'pairUrl' => rtrim($origin, '/') . '/twindesk/pair/' . $code, 'expiresIn' => TWINDESK_PAIR_TTL];
}

/** 'pending' | 'connected' | 'expired' — never leaks whether the code exists for a different account. */
function twindeskPairingStatus(string $code, string $uid): string {
    $record = twindeskPairRead($code);
    if ($record === null || !hash_equals((string)$record['uid'], $uid)) return 'expired';
    return (string)($record['status'] ?? 'pending') === 'connected' ? 'connected' : 'pending';
}

/**
 * The Android app calls this once, right after the person opens the pairing link/QR and grants
 * nothing more than "open the app" — no account credentials involved, the code itself (short-lived,
 * random, single-account) is the only thing proving which account to join. Mints a device token the
 * phone must present on every signaling call from here on, so a leaked pairing code alone cannot be
 * replayed into the signaling channel after the legitimate phone has claimed it.
 * Returns ['ok'=>true,'deviceToken'=>..., 'iceServers'=>[...]] or ['ok'=>false,'error'=>...].
 */
function twindeskClaimPairing(string $code, string $deviceName): array {
    $record = twindeskPairRead($code);
    if ($record === null) return ['ok' => false, 'error' => 'not_found'];
    if (($record['status'] ?? '') === 'connected') return ['ok' => false, 'error' => 'already_claimed'];
    $deviceToken = rtrim(strtr(base64_encode(random_bytes(TWINDESK_DEVICE_TOKEN_BYTES)), '+/', '-_'), '=');
    $record['status'] = 'connected';
    $record['device_token_hash'] = hash('sha256', $deviceToken);
    $record['device_name'] = mb_substr(trim($deviceName), 0, 80);
    $record['claimed_at'] = time();
    if (!twindeskPairStore($code, $record, TWINDESK_SESSION_TTL)) return ['ok' => false, 'error' => 'storage'];
    return ['ok' => true, 'deviceToken' => $deviceToken, 'iceServers' => TWINDESK_ICE_SERVERS];
}

/** Checks a phone-presented device token against the claimed session for $code. */
function twindeskDeviceTokenValid(string $code, string $deviceToken): bool {
    $record = twindeskPairRead($code);
    $hash = is_array($record) ? ($record['device_token_hash'] ?? null) : null;
    return is_string($hash) && $deviceToken !== '' && hash_equals($hash, hash('sha256', $deviceToken));
}

/** Slides the session's TTL forward on activity so an idle-but-live pairing doesn't expire mid-use. */
function twindeskTouchSession(string $code): void {
    $record = twindeskPairRead($code);
    if ($record !== null) twindeskPairStore($code, $record, TWINDESK_SESSION_TTL);
}

/**
 * Appends one signaling message (an SDP offer/answer or an ICE candidate, opaque JSON from the
 * caller) to $role's outgoing queue for $code, capped at TWINDESK_SIGNAL_QUEUE_MAX. Returns the
 * message's sequence number, or null on a storage failure.
 */
function twindeskSignalPush(string $code, string $role, array $message): ?int {
    $file = twindeskSignalFile($code, $role);
    $queue = twindeskRead(twindeskSignalNamespace($role), $code, $file);
    $items = is_array($queue['items'] ?? null) ? $queue['items'] : [];
    $seq = (is_int($queue['next_seq'] ?? null) ? $queue['next_seq'] : 0) + 1;
    $items[] = ['seq' => $seq, 'at' => time(), 'message' => $message];
    if (count($items) > TWINDESK_SIGNAL_QUEUE_MAX) $items = array_slice($items, -TWINDESK_SIGNAL_QUEUE_MAX);
    $stored = twindeskStore(twindeskSignalNamespace($role), $code, ['items' => $items, 'next_seq' => $seq], TWINDESK_SESSION_TTL, $file);
    return $stored ? $seq : null;
}

/** Messages $role has queued with seq > $since. Returns [] if there are none or the queue doesn't exist yet. */
function twindeskSignalPoll(string $code, string $role, int $since): array {
    $file = twindeskSignalFile($code, $role);
    $queue = twindeskRead(twindeskSignalNamespace($role), $code, $file);
    $items = is_array($queue['items'] ?? null) ? $queue['items'] : [];
    return array_values(array_filter($items, fn($item) => is_array($item) && (int)($item['seq'] ?? 0) > $since));
}
