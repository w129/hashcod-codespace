<?php
declare(strict_types=1);

/**
 * Cryptographic signing/verification for HIN network cards. A card is a real hinPackage() (hin-lib.php)
 * signed with the platform's own ML-DSA-87 (Dilithium, NIST FIPS 204, security category 5) keypair, kept
 * server-side and never exposed to the browser. The signed record is stored by id so that scanning the
 * card's QR (hin-card-api.php's /api/hin/activate-card) can re-verify it and mark it usable.
 */
require_once __DIR__ . '/hin-lib.php';
require_once __DIR__ . '/secrets.php';

function hinCardPython(): string {
    return is_executable('/opt/l8-py/bin/python') ? '/opt/l8-py/bin/python' : 'python3';
}

/** Runs scripts/mldsa87_access.py with $args, feeding $stdin, and decodes its one-line JSON reply. */
function hinCardRunPy(array $args, string $stdin): ?array {
    $cmd = array_merge([hinCardPython(), __DIR__ . '/scripts/mldsa87_access.py'], $args);
    $proc = @proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, __DIR__);
    if (!is_resource($proc)) return null;
    fwrite($pipes[0], $stdin);
    fclose($pipes[0]);
    $out = (string)stream_get_contents($pipes[1]);
    stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    @proc_close($proc);
    $d = json_decode(trim($out), true);
    return is_array($d) ? $d : null;
}

function hinCardDir(): string {
    $d = __DIR__ . '/data_storage/hin_cards';
    if (!is_dir($d)) @mkdir($d, 0700, true);
    return $d;
}

function hinCardKeypairFromStored(): ?array {
    $raw = trim((string)secretGet('L8_HIN_CARD_MLDSA87_KEYPAIR_JSON', ''));
    if ($raw === '') return null;
    $kp = json_decode($raw, true);
    $pub = is_array($kp) ? trim((string)($kp['public_key_b64'] ?? '')) : '';
    $sec = is_array($kp) ? trim((string)($kp['secret_key_b64'] ?? '')) : '';
    return $pub !== '' && $sec !== '' ? ['public_key_b64' => $pub, 'secret_key_b64' => $sec] : null;
}

/** Lazily generates (once) and persists the platform's own ML-DSA-87 keypair dedicated to HIN cards.
 *  Deliberately separate from the access-gate keypair (mldsa-access.php): different purpose, different
 *  material, and this one's secret key stays entirely server-side (the server itself signs cards). */
function hinCardKeypair(): array {
    // secrets.php caches the vault for the lifetime of the process and does not invalidate that cache
    // after a write, so a second call right after generating a fresh keypair could otherwise look stale
    // and trigger ANOTHER keygen in the same process. Once this process has decided which keypair to use
    // (existing or freshly generated), keep using exactly that one for the rest of its life.
    static $memo = null;
    if (is_array($memo)) return $memo;

    // Both halves are stored under ONE secret name, written with a SINGLE secretPutVault() call. Two
    // separate calls would each independently call secrets.php's secretsVaultLoad(), which caches the
    // vault without invalidating that cache after a save -- a second write would start from the
    // pre-first-write snapshot and clobber it, silently losing the public half.
    $kp = hinCardKeypairFromStored();
    if ($kp !== null) return $memo = $kp;

    $lock = @fopen(hinCardDir() . '/.keypair.lock', 'c');
    if ($lock) flock($lock, LOCK_EX);
    try {
        // Re-check inside the lock: another request may have generated it first.
        $kp = hinCardKeypairFromStored();
        if ($kp !== null) return $memo = $kp;

        $generated = hinCardRunPy(['keygen-json'], '');
        if (!is_array($generated) || empty($generated['ok']) || !is_string($generated['public_key_b64'] ?? null) || !is_string($generated['secret_key_b64'] ?? null)) {
            throw new RuntimeException('hin_card_keygen_failed');
        }
        $kp = ['public_key_b64' => $generated['public_key_b64'], 'secret_key_b64' => $generated['secret_key_b64']];
        secretPutVault('L8_HIN_CARD_MLDSA87_KEYPAIR_JSON', (string)json_encode($kp));
        return $memo = $kp;
    } finally {
        if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
    }
}

function hinCardPublicKeyB64(): string { return hinCardKeypair()['public_key_b64']; }

/** The exact bytes that get signed/verified: the package with its own (not-yet-filled) signature field removed. */
function hinCardCanonical(array $package): string {
    $p = $package;
    $p['signature'] = null;
    return (string)json_encode($p, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
}

function hinCardPath(string $id): ?string {
    if (!preg_match('/^[a-f0-9]{24}$/', $id)) return null;
    return hinCardDir() . '/' . $id . '.json';
}

function hinCardStore(array $record): bool {
    $path = hinCardPath((string)($record['id'] ?? ''));
    if ($path === null) return false;
    return @file_put_contents($path, (string)json_encode($record, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX) !== false;
}

function hinCardLoad(string $id): ?array {
    $path = hinCardPath($id);
    if ($path === null || !is_readable($path)) return null;
    $d = json_decode((string)file_get_contents($path), true);
    return is_array($d) ? $d : null;
}

/**
 * Builds a real HIN network package (hin-lib.php) for freshly-initialized parameters and signs it with
 * the platform's ML-DSA-87 key. $steps/$status are recorded as training metadata on the package, not as
 * an actually-trained state (training this network is a separate concern from issuing its signed card).
 */
function hinCardSign(int $mrn, float $y, int $steps, string $status): array {
    if (!hinRangesOk($mrn, $y)) throw new InvalidArgumentException('hin_out_of_range');
    if ($steps < 0 || $steps > 10_000_000) throw new InvalidArgumentException('hin_steps_out_of_range');
    if (!in_array($status, ['activo', 'entrenando', 'sin entrenar'], true)) throw new InvalidArgumentException('hin_status_invalid');

    $package = hinPackage($mrn, $y, null, ['status' => $status, 'steps' => $steps]);
    $canonical = hinCardCanonical($package);

    $kp = hinCardKeypair();
    $signed = hinCardRunPy(['sign-json'], (string)json_encode([
        'secret_key_b64' => $kp['secret_key_b64'],
        'message' => $canonical,
    ], JSON_UNESCAPED_SLASHES));
    if (!is_array($signed) || empty($signed['ok']) || !is_string($signed['signature_b64'] ?? null)) {
        throw new RuntimeException('hin_card_sign_failed');
    }

    $package['signature'] = [
        'algorithm' => 'ML-DSA-87',
        'public_key_b64' => $kp['public_key_b64'],
        'signature_b64' => $signed['signature_b64'],
        'signed_at' => gmdate('c'),
    ];

    $record = [
        'id' => bin2hex(random_bytes(12)),
        'package' => $package,
        'canonical' => $canonical,
        'status' => 'signed',
        'created_at' => time(),
        'activated_at' => null,
    ];
    if (!hinCardStore($record)) throw new RuntimeException('hin_card_store_failed');
    return $record;
}

/** Re-verifies a stored record's ML-DSA-87 signature against the platform's OWN current public key, over
 *  the exact canonical bytes that were signed (never re-derived from the decoded package, to rule out any
 *  JSON round-trip drift). A card "valid" under any other keypair is not valid for this platform. */
function hinCardVerifySignature(array $record): bool {
    $package = $record['package'] ?? null;
    $canonical = (string)($record['canonical'] ?? '');
    if (!is_array($package) || $canonical === '') return false;
    $sig = $package['signature'] ?? null;
    if (!is_array($sig) || ($sig['algorithm'] ?? null) !== 'ML-DSA-87') return false;
    $pub = (string)($sig['public_key_b64'] ?? '');
    $sigB64 = (string)($sig['signature_b64'] ?? '');
    if ($pub === '' || $sigB64 === '' || !hash_equals(hinCardPublicKeyB64(), $pub)) return false;

    // The stored canonical string is only a fast-path cache of what hinCardCanonical($package) computes;
    // re-derive it from the live package too, so a package edited independently of it (e.g. the stored
    // JSON file touched directly) can never "verify" against a canonical string it no longer matches.
    if (!hash_equals($canonical, hinCardCanonical($package))) return false;

    $result = hinCardRunPy(['verify-json'], (string)json_encode([
        'public_key_b64' => $pub,
        'signature_b64' => $sigB64,
        'challenge' => $canonical,
    ], JSON_UNESCAPED_SLASHES));
    return is_array($result) && !empty($result['ok']);
}

/** Looks a card up by id, re-verifies it and marks it "active" on first successful scan (idempotent after). */
function hinCardActivate(string $id): array {
    $record = hinCardLoad($id);
    if ($record === null) return ['ok' => false, 'error' => 'not_found'];
    $package = $record['package'] ?? null;
    if (!is_array($package) || hinValidate($package) !== null || !hinCardVerifySignature($record)) {
        return ['ok' => false, 'error' => 'invalid_signature'];
    }
    if (($record['status'] ?? '') !== 'active') {
        $record['status'] = 'active';
        $record['activated_at'] = time();
        hinCardStore($record);
    }
    return ['ok' => true, 'record' => $record];
}
