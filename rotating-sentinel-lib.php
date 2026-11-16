<?php
declare(strict_types=1);

/**
 * Server-only ML-DSA-87 signatures for the rotating "Crea con..." headline.
 * A browser reports an untrusted observation; the server validates the index,
 * signs at most once per two-second slot, and never returns signatures or keys.
 */
require_once __DIR__ . '/hin-card-sign.php';

function rotatingSentinelTexts(): array {
    return ['código', 'desarrollo', 'programación', 'IA', 'aprendizaje profundo',
        'estructuras de datos', 'algoritmos', 'esquemas', 'vectores', 'grafos', 'árboles', 'mapas hash'];
}

function rotatingSentinelDir(): string {
    $dir = PHP_SAPI === 'cli' && defined('HASHCOD_SENTINEL_TEST_DIR')
        ? (string)HASHCOD_SENTINEL_TEST_DIR
        : __DIR__ . '/data_storage/security/rotating_sentinel';
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new RuntimeException('sentinel_store_unavailable');
    }
    @chmod($dir, 0700);
    return $dir;
}

function rotatingSentinelKeypair(): array {
    static $memo = null;
    if ($memo !== null) return $memo;

    $raw = trim((string)secretGet('L8_ROTATING_SENTINEL_MLDSA87_KEYPAIR_JSON', ''));
    if ($raw !== '') {
        $stored = json_decode($raw, true);
        $pub = is_array($stored) ? base64_decode((string)($stored['public_key_b64'] ?? ''), true) : false;
        $sec = is_array($stored) ? base64_decode((string)($stored['secret_key_b64'] ?? ''), true) : false;
        if ($pub === false || strlen($pub) !== 2592 || $sec === false || strlen($sec) !== 4896) {
            throw new RuntimeException('sentinel_invalid_keypair');
        }
        return $memo = [
            'public_key_b64' => $stored['public_key_b64'],
            'secret_key_b64' => $stored['secret_key_b64'],
        ];
    }

    // The caller holds the ledger lock, so only one worker per instance generates.
    // secrets.php uses shared encrypted KV in multi-replica deployments where configured.
    $generated = hinCardRunPy(['keygen-json'], '');
    if (!is_array($generated) || empty($generated['ok'])
        || (int)($generated['public_key_bytes'] ?? 0) !== 2592
        || (int)($generated['secret_key_bytes'] ?? 0) !== 4896) {
        throw new RuntimeException('sentinel_keygen_unavailable');
    }
    $json = json_encode([
        'public_key_b64' => $generated['public_key_b64'],
        'secret_key_b64' => $generated['secret_key_b64'],
    ], JSON_UNESCAPED_SLASHES);
    if (!is_string($json) || !secretPutVault('L8_ROTATING_SENTINEL_MLDSA87_KEYPAIR_JSON', $json)) {
        throw new RuntimeException('sentinel_key_store_failed');
    }
    // Another replica may have won the atomic shared secret insert.
    $effective = trim((string)secretGet('L8_ROTATING_SENTINEL_MLDSA87_KEYPAIR_JSON', ''));
    $picked = json_decode($effective !== '' ? $effective : $json, true);
    if (!is_array($picked) || empty($picked['secret_key_b64']) || empty($picked['public_key_b64'])) {
        throw new RuntimeException('sentinel_key_store_failed');
    }
    return $memo = $picked;
}

/**
 * One accepted record per server-wide 2-second slot. A report does not prove
 * the visitor actually saw the word; signatures attest only to the backend log.
 * Returns false for duplicate/out-of-order slots.
 */
function rotatingSentinelPulse(int $index, ?int $at = null): bool {
    $words = rotatingSentinelTexts();
    if ($index < 0 || $index >= count($words)) throw new InvalidArgumentException('invalid_index');
    $at = $at ?? time();
    if ($at < 0) throw new InvalidArgumentException('invalid_time');
    $slot = intdiv($at, 2);

    $dir = rotatingSentinelDir();
    $handle = @fopen($dir . '/.ledger.lock', 'c');
    if (!$handle || !flock($handle, LOCK_EX)) {
        if ($handle) fclose($handle);
        throw new RuntimeException('sentinel_lock_unavailable');
    }
    try {
        $path = $dir . '/events.json';
        $state = is_file($path) ? json_decode((string)@file_get_contents($path), true) : null;
        if (is_file($path) && !is_array($state)) throw new RuntimeException('sentinel_invalid_store');
        $state = is_array($state) ? $state : ['last_slot' => -1, 'last_hash' => str_repeat('0', 64), 'events' => []];
        if ((int)($state['last_slot'] ?? -1) >= $slot) return false;

        $prev = (string)($state['last_hash'] ?? str_repeat('0', 64));
        if (!preg_match('/^[a-f0-9]{64}$/D', $prev)) throw new RuntimeException('sentinel_invalid_chain');
        $message = [
            'purpose' => 'hashcod.rotating-sentinel.v1',
            'slot' => $slot,
            'index' => $index,
            'phrase_sha256' => hash('sha256', $words[$index]),
            'previous_hash' => $prev,
            'source' => 'untrusted-browser-observation',
        ];
        $canonical = json_encode($message, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (!is_string($canonical)) throw new RuntimeException('sentinel_encoding_failed');

        $keys = rotatingSentinelKeypair();
        $signed = hinCardRunPy(['sign-json'], (string)json_encode([
            'secret_key_b64' => $keys['secret_key_b64'],
            'message' => $canonical,
        ], JSON_UNESCAPED_SLASHES));
        $sig = is_array($signed) ? base64_decode((string)($signed['signature_b64'] ?? ''), true) : false;
        if (!is_array($signed) || empty($signed['ok']) || $sig === false || strlen($sig) !== 4627) {
            throw new RuntimeException('sentinel_sign_failed');
        }

        $record = [
            'message' => $message,
            'signature' => ['algorithm' => 'ML-DSA-87',
                'public_key_b64' => $keys['public_key_b64'],
                'signature_b64' => $signed['signature_b64'],
                'bytes' => strlen($sig)],
        ];
        $record['record_sha256'] = hash('sha256', $canonical . "\n" . $signed['signature_b64']);
        $events = is_array($state['events'] ?? null) ? $state['events'] : [];
        $events[] = $record;
        // Keep storage bounded: 128 full signatures, no unbounded request log.
        $next = ['last_slot' => $slot, 'last_hash' => $record['record_sha256'],
            'events' => array_slice($events, -128)];
        $encoded = json_encode($next, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (!is_string($encoded) || @file_put_contents($path, $encoded, LOCK_EX) === false) {
            throw new RuntimeException('sentinel_store_failed');
        }
        @chmod($path, 0600);
        return true;
    } finally {
        flock($handle, LOCK_UN);
        fclose($handle);
    }
}

function rotatingSentinelVerifyRecord(array $record): bool {
    $message = $record['message'] ?? null;
    $signature = $record['signature'] ?? null;
    if (!is_array($message) || !is_array($signature)
        || ($message['purpose'] ?? '') !== 'hashcod.rotating-sentinel.v1'
        || ($message['source'] ?? '') !== 'untrusted-browser-observation'
        || ($signature['algorithm'] ?? '') !== 'ML-DSA-87') return false;
    $canonical = json_encode($message, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (!is_string($canonical)) return false;
    if (!hash_equals((string)($record['record_sha256'] ?? ''),
        hash('sha256', $canonical . "\n" . (string)($signature['signature_b64'] ?? '')))) return false;
    $keys = rotatingSentinelKeypair();
    if (!hash_equals($keys['public_key_b64'], (string)($signature['public_key_b64'] ?? ''))) return false;
    $verified = hinCardRunPy(['verify-json'], (string)json_encode([
        'public_key_b64' => $keys['public_key_b64'],
        'signature_b64' => $signature['signature_b64'] ?? '',
        'challenge' => $canonical,
    ], JSON_UNESCAPED_SLASHES));
    return is_array($verified) && !empty($verified['ok']);
}
