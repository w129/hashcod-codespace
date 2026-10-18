<?php
declare(strict_types=1);

/**
 * A rotating entry gate for the HIN Factory: every 5-minute window, the platform's own ML-DSA-87 key
 * (hinCardKeypair(), hin-card-sign.php) signs that window, and a short human-typeable code is derived from
 * the real signature (ML-DSA-87 signatures are ~6.2KB base64 -- far too long to type into a modal, so the
 * code is a verifiable fingerprint of it, not the signature itself). The administrator reads the current
 * code on the "Seguridad" admin view (GET /api/admin/factory-gate); anyone opening the Factory must type
 * the same code into its entry gate (POST /api/hin/gate-check) before the tool opens.
 *
 * pqcrypto's ML-DSA-87 signing is randomized/hedged (verified directly: two signatures over the identical
 * message differ), so a window's code is computed ONCE and cached to disk -- every later read within that
 * window (the admin display, every visitor's gate check) must see the exact same code, or the two sides
 * could never agree.
 */
require_once __DIR__ . '/hin-card-sign.php'; // hinCardKeypair() / hinCardRunPy(): reuse the platform's ML-DSA-87 keypair.

const HIN_GATE_WINDOW_SECONDS = 300;   // 5 minutes
const HIN_GATE_GRACE_WINDOWS = 1;      // also accept the immediately-previous window's code (clock-edge UX)

function hinGateDir(): string {
    $d = __DIR__ . '/data_storage/hin_gate';
    if (!is_dir($d)) @mkdir($d, 0700, true);
    return $d;
}

function hinGateWindowStart(?int $now = null): int {
    $now = $now ?? time();
    return intdiv($now, HIN_GATE_WINDOW_SECONDS) * HIN_GATE_WINDOW_SECONDS;
}

function hinGatePath(int $windowStart): string {
    return hinGateDir() . '/' . $windowStart . '.json';
}

/** Turns a real ML-DSA-87 signature into a short, human-typeable code ("A3F9-21CB"): a sha256 fingerprint
 *  of the signature, not the signature itself. Useless to produce without the real signature behind it. */
function hinGateCodeFromSignature(string $signatureB64): string {
    $hex = strtoupper(substr(hash('sha256', $signatureB64), 0, 8));
    return substr($hex, 0, 4) . '-' . substr($hex, 4, 4);
}

/** Deletes cached window files older than the grace period, so data_storage/hin_gate never grows unbounded. */
function hinGateCleanup(int $currentWindowStart): void {
    $keepFrom = $currentWindowStart - HIN_GATE_GRACE_WINDOWS * HIN_GATE_WINDOW_SECONDS;
    foreach ((glob(hinGateDir() . '/*.json') ?: []) as $file) {
        $ws = (int)basename($file, '.json');
        if ($ws > 0 && $ws < $keepFrom) @unlink($file);
    }
}

/** The signed record for one window: generates+caches it on first read, reuses the cached one after. */
function hinGateForWindow(int $windowStart): array {
    $path = hinGatePath($windowStart);
    if (is_readable($path)) {
        $cached = json_decode((string)file_get_contents($path), true);
        if (is_array($cached) && ($cached['windowStart'] ?? null) === $windowStart) return $cached;
    }

    $lock = @fopen(hinGateDir() . '/.gate.lock', 'c');
    if ($lock) flock($lock, LOCK_EX);
    try {
        // Re-check inside the lock: another request may have generated this window's code first.
        if (is_readable($path)) {
            $cached = json_decode((string)file_get_contents($path), true);
            if (is_array($cached) && ($cached['windowStart'] ?? null) === $windowStart) return $cached;
        }
        $kp = hinCardKeypair();
        $message = 'hin-factory-gate-v1|' . $windowStart;
        $signed = hinCardRunPy(['sign-json'], (string)json_encode([
            'secret_key_b64' => $kp['secret_key_b64'],
            'message' => $message,
        ], JSON_UNESCAPED_SLASHES));
        if (!is_array($signed) || empty($signed['ok']) || !is_string($signed['signature_b64'] ?? null)) {
            throw new RuntimeException('hin_gate_sign_failed');
        }
        $record = [
            'windowStart' => $windowStart,
            'expiresAt' => $windowStart + HIN_GATE_WINDOW_SECONDS,
            'algorithm' => 'ML-DSA-87',
            'code' => hinGateCodeFromSignature($signed['signature_b64']),
            'message' => $message,
            'generated_at' => gmdate('c'),
        ];
        if (@file_put_contents($path, (string)json_encode($record), LOCK_EX) === false) {
            throw new RuntimeException('hin_gate_store_failed');
        }
        hinGateCleanup($windowStart);
        return $record;
    } finally {
        if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
    }
}

/** The current window's record, for the admin "Seguridad" view: code + when it next rotates. */
function hinGateCurrent(): array {
    return hinGateForWindow(hinGateWindowStart());
}

/** Checks a human-entered code against the current window and the grace window(s) before it, using
 *  constant-time comparison. Never derives anything from the input itself -- it is just compared. */
function hinGateVerifyCode(string $input): bool {
    $norm = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $input) ?? '');
    if (strlen($norm) !== 8) return false;
    $now = hinGateWindowStart();
    for ($i = 0; $i <= HIN_GATE_GRACE_WINDOWS; $i++) {
        $record = hinGateForWindow($now - $i * HIN_GATE_WINDOW_SECONDS);
        $want = str_replace('-', '', (string)($record['code'] ?? ''));
        if ($want !== '' && hash_equals($want, $norm)) return true;
    }
    return false;
}
