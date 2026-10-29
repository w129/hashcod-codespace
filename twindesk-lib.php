<?php
declare(strict_types=1);
/**
 * TwinDesk pairing: a short-lived, single-account code that links a phone to a Hashcod Codespace
 * account so the (forthcoming) Android companion app can be driven from the platform. Scanning the
 * QR today takes the phone to a plain landing page (no deep link into an app yet — see twindesk-android/
 * for the Android project this pairs with once it is built and can claim a code itself).
 *
 * Codes live in the shared state store (Redis, cross-instance) when configured, else a local file —
 * same fallback admin-key-lib.php already uses. A 5-minute TTL means losing a pairing on redeploy is a
 * non-issue (the panel just issues a new one), unlike pq-accounts' durable invitations/accounts.
 */
require_once __DIR__ . '/shared-state.php';

const TWINDESK_PAIR_TTL = 300;
const TWINDESK_PAIR_CODE_BYTES = 16;

function twindeskPairNamespace(): string { return 'twindesk-pair'; }

function twindeskPairFile(string $code): string {
    return __DIR__ . '/data_storage/security/twindesk-pairing/' . hash('sha256', $code) . '.json';
}

function twindeskPairStore(string $code, array $record): bool {
    $json = (string)json_encode($record, JSON_UNESCAPED_SLASHES);
    $shared = sharedStateSetEx(twindeskPairNamespace(), $code, $json, TWINDESK_PAIR_TTL);
    if ($shared !== null) return $shared;
    $dir = dirname(twindeskPairFile($code));
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) return false;
    return @file_put_contents(twindeskPairFile($code), $json, LOCK_EX) !== false;
}

function twindeskPairRead(string $code): ?array {
    $shared = sharedStateGet(twindeskPairNamespace(), $code);
    if ($shared !== null) {
        $d = json_decode($shared, true);
        return is_array($d) ? $d : null;
    }
    $path = twindeskPairFile($code);
    if (!is_readable($path)) return null;
    // The local fallback has no TTL enforcement of its own: expire by the same rule the shared store uses.
    $d = json_decode((string)@file_get_contents($path), true);
    if (!is_array($d) || !is_int($d['created_at'] ?? null) || time() - $d['created_at'] > TWINDESK_PAIR_TTL) {
        @unlink($path);
        return null;
    }
    return $d;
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
