<?php
declare(strict_types=1);

/**
 * A rotating entry gate for the HIN Factory: every 5-minute window gets a short human-typeable code
 * ("A3F9-21CB"), deterministically derived with HMAC-SHA3-256 from the platform's own ML-DSA-87 secret key
 * (hinCardKeypair(), hin-card-sign.php) -- producing the code is impossible without that real secret, same
 * as a signature would be, but unlike a raw ML-DSA-87 signature (randomized/hedged: two signatures over the
 * identical message differ, confirmed directly) the SAME window always yields the SAME code from ANY
 * process, with no shared cache and no coordination needed between whichever process shows it (the admin's
 * "Seguridad" view, GET /api/admin/factory-gate) and whichever process checks it (anyone opening the
 * Factory, POST /api/hin/gate-check) -- those can be, and in production likely are, different requests
 * hitting different app instances with their own local disk, so a cache keyed by window on local disk
 * (an earlier version of this file) could silently diverge between them and never agree.
 */
require_once __DIR__ . '/hin-card-sign.php'; // hinCardKeypair(): reuse the platform's ML-DSA-87 keypair.

const HIN_GATE_WINDOW_SECONDS = 300;   // 5 minutes
const HIN_GATE_GRACE_WINDOWS = 1;      // also accept the immediately-previous window's code (clock-edge UX)

function hinGateWindowStart(?int $now = null): int {
    $now = $now ?? time();
    return intdiv($now, HIN_GATE_WINDOW_SECONDS) * HIN_GATE_WINDOW_SECONDS;
}

/** Deterministic: HMAC-SHA3-256 of the window, keyed by the platform's real ML-DSA-87 secret key -- the
 *  same input always produces the same 8-hex-char code, from any process, with nothing to cache or share. */
function hinGateCodeForWindow(int $windowStart): string {
    $kp = hinCardKeypair();
    $mac = hash_hmac('sha3-256', 'hin-factory-gate-v1|' . $windowStart, $kp['secret_key_b64'], true);
    $hex = strtoupper(bin2hex(substr($mac, 0, 4)));
    return substr($hex, 0, 4) . '-' . substr($hex, 4, 4);
}

/** The current window's record, for the admin "Seguridad" view: code + when it next rotates. */
function hinGateCurrent(): array {
    $windowStart = hinGateWindowStart();
    return [
        'windowStart' => $windowStart,
        'expiresAt' => $windowStart + HIN_GATE_WINDOW_SECONDS,
        'algorithm' => 'ML-DSA-87',
        'code' => hinGateCodeForWindow($windowStart),
        'generated_at' => gmdate('c'),
    ];
}

/** Checks a human-entered code against the current window and the grace window(s) before it, using
 *  constant-time comparison. */
function hinGateVerifyCode(string $input): bool {
    $norm = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $input) ?? '');
    if (strlen($norm) !== 8) return false;
    $now = hinGateWindowStart();
    for ($i = 0; $i <= HIN_GATE_GRACE_WINDOWS; $i++) {
        $code = str_replace('-', '', hinGateCodeForWindow($now - $i * HIN_GATE_WINDOW_SECONDS));
        if (hash_equals($code, $norm)) return true;
    }
    return false;
}
