<?php
declare(strict_types=1);

/**
 * Per-plan 5-minute rotating rental codes (5h, 15h, 24h) in pure PHP.
 *
 * Deterministically derives a distinct 40-bit unambiguous Base32 code ("XXXX-XXXX") per rental plan
 * and 300-second window via HMAC-SHA3-256 keyed from HASHCOD_RENTAL_CODE_SECRET (or a domain-separated
 * derivation of secretsVaultMasterKey()). Zero Python/pqcrypto or shared-disk dependency so multi-replica
 * Railway and Windows portable PHP 8.3 desktop produce identical codes.
 */
require_once __DIR__ . '/secrets.php';

const RENTAL_CODE_WINDOW_SECONDS = 300; // 5 minutes
const RENTAL_CODE_GRACE_SECONDS = 30;   // brief clock-edge grace into the new window
const RENTAL_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 unambiguous chars (no 0/O/1/I)

const RENTAL_PLANS = [
    '5h'  => ['id' => '5h',  'hours' => 5,  'label' => 'Short Sprint', 'price' => 117, 'currency' => 'US$'],
    '15h' => ['id' => '15h', 'hours' => 15, 'label' => 'Recommended',  'price' => 322, 'currency' => 'US$'],
    '24h' => ['id' => '24h', 'hours' => 24, 'label' => 'Full Day',     'price' => 467, 'currency' => 'US$'],
];

function rentalPlanValid(string $plan): bool {
    return isset(RENTAL_PLANS[$plan]);
}

function rentalCodeSigningKey(): string {
    $configured = secretGet('HASHCOD_RENTAL_CODE_SECRET', '');
    $base = (is_string($configured) && trim($configured) !== '')
        ? trim($configured)
        : secretsVaultMasterKey();
    return hash_hmac('sha256', 'hashcod|rental-code-key|v1', $base, true);
}

function rentalCodeWindowStart(?int $now = null): int {
    $t = $now ?? time();
    $q = intdiv($t, RENTAL_CODE_WINDOW_SECONDS);
    if (($t % RENTAL_CODE_WINDOW_SECONDS) < 0) {
        $q -= 1;
    }
    return $q * RENTAL_CODE_WINDOW_SECONDS;
}

function rentalCodeEncode40Bits(string $bytes5): string {
    $bits = 0;
    for ($i = 0; $i < 5; $i++) {
        $bits = ($bits << 8) | ord($bytes5[$i]);
    }
    $out = '';
    for ($i = 7; $i >= 0; $i--) {
        $idx = ($bits >> ($i * 5)) & 31;
        $out .= RENTAL_CODE_ALPHABET[$idx];
    }
    return substr($out, 0, 4) . '-' . substr($out, 4, 4);
}

function rentalCodeForPlanWindow(string $plan, int $windowStart): string {
    if (!isset(RENTAL_PLANS[$plan])) {
        throw new InvalidArgumentException('Invalid rental plan: ' . $plan);
    }
    $mac = hash_hmac('sha3-256', "hashcod-rental-code-v1|{$plan}|{$windowStart}", rentalCodeSigningKey(), true);
    return rentalCodeEncode40Bits(substr($mac, 0, 5));
}

function rentalCodesCurrent(?int $now = null): array {
    $t = $now ?? time();
    $windowStart = rentalCodeWindowStart($t);
    $expiresAt = $windowStart + RENTAL_CODE_WINDOW_SECONDS;
    $codes = [];
    foreach (RENTAL_PLANS as $planId => $meta) {
        $codes[$planId] = [
            'plan' => $meta['id'],
            'hours' => $meta['hours'],
            'label' => $meta['label'],
            'price' => $meta['price'],
            'currency' => $meta['currency'],
            'code' => rentalCodeForPlanWindow($planId, $windowStart),
        ];
    }
    return [
        'windowStart' => $windowStart,
        'expiresAt' => $expiresAt,
        'windowSeconds' => RENTAL_CODE_WINDOW_SECONDS,
        'serverNow' => $t,
        'codes' => $codes,
    ];
}

function rentalCodeVerify(string $plan, string $input, ?int $now = null, int $graceSeconds = RENTAL_CODE_GRACE_SECONDS): bool {
    if (!isset(RENTAL_PLANS[$plan])) {
        return false;
    }
    if (preg_match('/^[A-Za-z0-9 \t-]+$/D', $input) !== 1) {
        return false;
    }
    $norm = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $input) ?? '');
    if (strlen($norm) !== 8) {
        return false;
    }
    $t = $now ?? time();
    $windowStart = rentalCodeWindowStart($t);
    $current = str_replace('-', '', rentalCodeForPlanWindow($plan, $windowStart));
    if (hash_equals($current, $norm)) {
        return true;
    }
    if ($graceSeconds > 0 && ($t - $windowStart) < $graceSeconds) {
        $prev = str_replace('-', '', rentalCodeForPlanWindow($plan, $windowStart - RENTAL_CODE_WINDOW_SECONDS));
        if (hash_equals($prev, $norm)) {
            return true;
        }
    }
    return false;
}
