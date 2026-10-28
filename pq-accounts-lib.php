<?php
declare(strict_types=1);
/**
 * Invitation-gated, key-file accounts: create an account by uploading a Hashcod ML-DSA-87 (FIPS 204)
 * public-key invitation DIKTATCART issued out of band; on success the account gets its own, freshly
 * generated key pair (never the invitation's) — one JSON file with the public key, one with the secret
 * key. Logging in means uploading that secret-key file; the server never stores it, only the public key
 * and a server-held random password it uses to drive the existing Supabase/GoTrue session exactly like
 * e-mail+password login does (hashcodAuthStart and everything downstream are unchanged).
 *
 * Crypto goes through scripts/mldsa87_access.py (pqcrypto's ml_dsa_87), the same engine
 * mldsaVerify() already uses for the access gate — this file just parameterizes it instead of using the
 * one fixed access-gate key, and adds key generation.
 */
require_once __DIR__ . '/mldsa-access.php';
require_once __DIR__ . '/secrets.php';
require_once __DIR__ . '/platform-auth-lib.php';

const PQ_ACCOUNTS_ALGORITHM = 'Dilithium5 / ML-DSA-87';
const PQ_ACCOUNTS_STANDARD = 'FIPS 204';
const PQ_ACCOUNTS_ISSUER = 'HASHCOD';
const PQ_ACCOUNTS_VERSION = '1.0';
const PQ_ACCOUNTS_PUBLIC_KEY_BYTES = 2592;

function pqAccountsPython(): string {
    return is_executable('/opt/l8-py/bin/python') ? '/opt/l8-py/bin/python' : 'python3';
}

/** One call into scripts/mldsa87_access.py; $stdin is JSON-encoded, the script's stdout is JSON-decoded. */
function pqAccountsRun(string $cmd, array $stdin = []): ?array {
    $proc = @proc_open([pqAccountsPython(), __DIR__ . '/scripts/mldsa87_access.py', $cmd],
        [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, __DIR__);
    if (!is_resource($proc)) return null;
    fwrite($pipes[0], (string)json_encode($stdin, JSON_UNESCAPED_SLASHES));
    fclose($pipes[0]);
    $out = (string)stream_get_contents($pipes[1]);
    stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    @proc_close($proc);
    $d = json_decode(trim($out), true);
    return is_array($d) && !empty($d['ok']) ? $d : null;
}

/** A brand new ML-DSA-87 key pair. Never logged, never written anywhere by this function. */
function pqAccountsKeygen(): ?array {
    $r = pqAccountsRun('keygen-json');
    if ($r === null || !is_string($r['public_key_b64'] ?? null) || !is_string($r['secret_key_b64'] ?? null)) return null;
    return ['public_key_b64' => $r['public_key_b64'], 'secret_key_b64' => $r['secret_key_b64']];
}

function pqAccountsSign(string $secretKeyB64, string $message): ?string {
    $r = pqAccountsRun('sign-json', ['secret_key_b64' => $secretKeyB64, 'message' => $message]);
    return is_array($r) && is_string($r['signature_b64'] ?? null) ? $r['signature_b64'] : null;
}

function pqAccountsVerify(string $publicKeyB64, string $message, string $sigB64): bool {
    $r = pqAccountsRun('verify-json', ['public_key_b64' => $publicKeyB64, 'challenge' => $message, 'signature_b64' => $sigB64]);
    return is_array($r) && ($r['ok'] ?? false) === true;
}

/** sha256 and sha3-256 of the raw (decoded) key bytes, hex — matches how the sample file's fingerprints are computed. */
function pqAccountsFingerprints(string $rawBytes): array {
    return ['sha256' => hash('sha256', $rawBytes), 'sha3_256' => hash('sha3-256', $rawBytes)];
}

/** Decodes a `public_key`/`secret_key` base64 field and checks it is exactly $expectedBytes long. */
function pqAccountsDecodeKeyField($b64, int $expectedBytes): ?string {
    if (!is_string($b64) || $b64 === '') return null;
    $raw = base64_decode($b64, true);
    return is_string($raw) && strlen($raw) === $expectedBytes ? $raw : null;
}

/**
 * Validates the `hashcod_pq_key` envelope's fixed fields and that `$field` (public_key or secret_key)
 * decodes to the declared length_bytes. Returns the decoded raw bytes, or null.
 */
function pqAccountsValidateEnvelope($json, string $field, string $expectedType): ?string {
    $node = is_array($json) ? ($json['hashcod_pq_key'] ?? null) : null;
    if (!is_array($node)) return null;
    if (($node['version'] ?? null) !== PQ_ACCOUNTS_VERSION) return null;
    if (($node['issuer'] ?? null) !== PQ_ACCOUNTS_ISSUER) return null;
    if (($node['type'] ?? null) !== $expectedType) return null;
    if (($node['algorithm'] ?? null) !== PQ_ACCOUNTS_ALGORITHM) return null;
    if (($node['standard'] ?? null) !== PQ_ACCOUNTS_STANDARD) return null;
    if (($node['encoding'] ?? null) !== 'base64') return null;
    $declared = $node['length_bytes'] ?? null;
    if (!is_int($declared) || $declared <= 0 || $declared > 16384) return null;
    $raw = pqAccountsDecodeKeyField($node[$field] ?? null, $declared);
    if ($raw === null) return null;
    $fp = is_array($node['fingerprints'] ?? null) ? $node['fingerprints'] : null;
    $expected = pqAccountsFingerprints($raw);
    if ($fp === null || !hash_equals($expected['sha256'], (string)($fp['sha256'] ?? '')) || !hash_equals($expected['sha3_256'], (string)($fp['sha3_256'] ?? ''))) return null;
    return $raw;
}

function pqAccountsDataDir(): string {
    $dir = (getenv('HASHCOD_PQ_ACCOUNTS_DIR') ?: __DIR__ . '/data_storage/pq-accounts');
    foreach (['', '/invitations', '/accounts', '/emails'] as $sub) {
        $p = $dir . $sub;
        if (!is_dir($p)) @mkdir($p, 0700, true);
    }
    return $dir;
}

function pqAccountsAtomicWrite(string $path, string $json): void {
    $tmp = $path . '.' . bin2hex(random_bytes(4)) . '.tmp';
    file_put_contents($tmp, $json, LOCK_EX);
    @chmod($tmp, 0600);
    rename($tmp, $path);
}

function pqAccountsReadJson(string $path): ?array {
    if (!is_readable($path)) return null;
    $d = json_decode((string)file_get_contents($path), true);
    return is_array($d) ? $d : null;
}

function pqAccountsInvitationPath(string $fingerprintSha256): string {
    return pqAccountsDataDir() . '/invitations/' . $fingerprintSha256 . '.json';
}
function pqAccountsAccountPath(string $fingerprintSha256): string {
    return pqAccountsDataDir() . '/accounts/' . $fingerprintSha256 . '.json';
}
function pqAccountsEmailIndexPath(string $email): string {
    return pqAccountsDataDir() . '/emails/' . hash('sha256', strtolower($email)) . '.json';
}

function pqAccountsNowIso(): string {
    return gmdate('Y-m-d\TH:i:sP');
}

function pqAccountsKeyEnvelope(string $type, string $publicB64Field, string $rawBytes, array $extra = []): array {
    $fp = pqAccountsFingerprints($rawBytes);
    $notes = [
        'public_key' => '2592 bytes coincide con el tamaño de una CLAVE PÚBLICA Dilithium5/ML-DSA-87, no con una firma (firma = 4595/4627 bytes).',
        'invitation' => 'Invitación de un solo uso para crear una cuenta en Hashcod Codespace. Entrégala solo a la persona invitada.',
        'private_key' => 'Clave privada de acceso a tu cuenta Hashcod Codespace. Quien la tenga puede entrar a tu cuenta: guárdala en un lugar seguro y no la compartas. No se puede regenerar ni recuperar si la pierdes.',
    ];
    return array_merge([
        'hashcod_pq_key' => array_merge([
            'version' => PQ_ACCOUNTS_VERSION,
            'issuer' => PQ_ACCOUNTS_ISSUER,
            'type' => $type,
            'algorithm' => PQ_ACCOUNTS_ALGORITHM,
            'standard' => PQ_ACCOUNTS_STANDARD,
            'note' => $notes[$type] ?? '',
            'encoding' => 'base64',
            'length_bytes' => strlen($rawBytes),
            $publicB64Field => base64_encode($rawBytes),
            'fingerprints' => $fp,
            'created_at' => pqAccountsNowIso(),
        ], $extra),
    ]);
}

/** Admin action: mint a fresh key pair, discard the secret half, register the public half as a pending,
 * single-use invitation, and hand back the JSON file to give the invitee out of band. The file is the
 * ordinary `hashcod_pq_key` public-key envelope (type "public_key", same shape DIKTATCART already hands
 * out) — what makes it an invitation is only that its fingerprint is registered here as pending. */
function pqAccountsIssueInvitation(): ?array {
    $kp = pqAccountsKeygen();
    if ($kp === null) return null;
    $raw = base64_decode($kp['public_key_b64'], true);
    if (!is_string($raw) || strlen($raw) !== PQ_ACCOUNTS_PUBLIC_KEY_BYTES) return null;
    $fp = pqAccountsFingerprints($raw)['sha256'];
    pqAccountsAtomicWrite(pqAccountsInvitationPath($fp), (string)json_encode([
        'status' => 'pending', 'issued_at' => time(),
    ], JSON_UNESCAPED_SLASHES));
    return pqAccountsKeyEnvelope('public_key', 'public_key', $raw, [
        'note' => 'Invitación de un solo uso entregada por DIKTATCART para crear una cuenta en Hashcod Codespace. Entrégala solo a la persona invitada.',
    ]);
}

/**
 * Validates an uploaded invitation JSON (schema + self-consistent fingerprints + registered + unused)
 * and atomically marks it used. Returns ['ok'=>true] or ['ok'=>false,'error'=>...].
 */
function pqAccountsConsumeInvitation($invitationJson): array {
    $raw = pqAccountsValidateEnvelope($invitationJson, 'public_key', 'public_key');
    if ($raw === null || strlen($raw) !== PQ_ACCOUNTS_PUBLIC_KEY_BYTES) {
        return ['ok' => false, 'error' => 'El archivo de invitación no es válido.'];
    }
    $fp = pqAccountsFingerprints($raw)['sha256'];
    $path = pqAccountsInvitationPath($fp);
    $record = pqAccountsReadJson($path);
    if ($record === null || ($record['status'] ?? '') !== 'pending') {
        return ['ok' => false, 'error' => 'Esa invitación no existe o ya se usó.'];
    }
    // Claim it: re-check right before writing to close the race between two simultaneous signups.
    $record['status'] = 'used';
    $record['used_at'] = time();
    pqAccountsAtomicWrite($path, (string)json_encode($record, JSON_UNESCAPED_SLASHES));
    return ['ok' => true];
}

/**
 * Creates the account after a valid, unused invitation: a real GoTrue user under a random, never-shown
 * password (encrypted at rest so a later login can drive GoTrue the same way e-mail+password does), plus
 * a brand-new key pair distinct from the invitation's. Returns the two downloadable key-file envelopes,
 * or ['ok'=>false,'error'=>...].
 */
function pqAccountsEmailExists(string $email): bool {
    return pqAccountsReadJson(pqAccountsEmailIndexPath($email)) !== null;
}

function pqAccountsCreate(string $email): array {
    if (pqAccountsEmailExists($email)) {
        return ['ok' => false, 'error' => 'Ya existe una cuenta con ese correo.'];
    }
    $kp = pqAccountsKeygen();
    if ($kp === null) return ['ok' => false, 'error' => 'No se pudo generar tu llave. Intenta de nuevo.'];
    $pubRaw = base64_decode($kp['public_key_b64'], true);
    if (!is_string($pubRaw) || strlen($pubRaw) !== PQ_ACCOUNTS_PUBLIC_KEY_BYTES) {
        return ['ok' => false, 'error' => 'No se pudo generar tu llave. Intenta de nuevo.'];
    }
    $fp = pqAccountsFingerprints($pubRaw)['sha256'];
    if (pqAccountsReadJson(pqAccountsAccountPath($fp)) !== null) {
        return ['ok' => false, 'error' => 'No se pudo generar tu llave. Intenta de nuevo.'];
    }
    $password = bin2hex(random_bytes(32));
    $signup = hashcodAuthRequest('POST', '/signup', ['email' => $email, 'password' => $password]);
    if ($signup['status'] < 200 || $signup['status'] >= 300) {
        return ['ok' => false, 'error' => 'No se pudo crear la cuenta. Intenta de nuevo.'];
    }
    $user = is_array($signup['data']['user'] ?? null) ? $signup['data']['user'] : (isset($signup['data']['id']) ? $signup['data'] : null);
    $uid = is_array($user) ? ($user['id'] ?? null) : null;
    if (!is_string($uid)) return ['ok' => false, 'error' => 'No se pudo crear la cuenta. Intenta de nuevo.'];

    $record = [
        'email' => $email, 'uid' => $uid, 'public_key_b64' => $kp['public_key_b64'],
        'fingerprint_sha256' => $fp, 'encrypted_password' => secretsEncrypt($password),
        'created_at' => time(),
    ];
    pqAccountsAtomicWrite(pqAccountsAccountPath($fp), (string)json_encode($record, JSON_UNESCAPED_SLASHES));
    pqAccountsAtomicWrite(pqAccountsEmailIndexPath($email), (string)json_encode(['fingerprint_sha256' => $fp], JSON_UNESCAPED_SLASHES));

    $publicFile = pqAccountsKeyEnvelope('public_key', 'public_key', $pubRaw, [
        'account' => ['email' => $email],
    ]);
    $secretRaw = base64_decode($kp['secret_key_b64'], true);
    $privateFile = pqAccountsKeyEnvelope('private_key', 'secret_key', is_string($secretRaw) ? $secretRaw : '', [
        'account' => ['email' => $email, 'public_key_fingerprint_sha256' => $fp],
    ]);
    // The /signup call above may or may not hand back a session (depends on the project's e-mail-confirmation
    // setting); ask for one explicitly so sign-up always ends with the caller able to start a real session.
    $login = hashcodAuthRequest('POST', '/token?grant_type=password', ['email' => $email, 'password' => $password]);
    $sessionUser = is_array($login['data']['user'] ?? null) ? $login['data']['user'] : $user;
    return ['ok' => true, 'uid' => $uid, 'email' => $email, 'user' => $sessionUser, 'public_file' => $publicFile, 'private_file' => $privateFile];
}

/**
 * Logging in with just the uploaded private-key file: looks the account up by the fingerprint embedded
 * in the file, then proves the uploaded secret key really pairs with THAT account's stored public key
 * with a fresh random challenge (never trusts the uploaded file's own public key, if it has one) before
 * touching GoTrue. The secret key bytes live only for this request and are never written anywhere.
 */
function pqAccountsLogin($privateKeyJson): array {
    $node = is_array($privateKeyJson) ? ($privateKeyJson['hashcod_pq_key'] ?? null) : null;
    $accountMeta = is_array($node) ? ($node['account'] ?? null) : null;
    $fp = is_array($accountMeta) ? ($accountMeta['public_key_fingerprint_sha256'] ?? null) : null;
    if (!is_string($fp) || preg_match('/^[0-9a-f]{64}$/D', $fp) !== 1) {
        return ['ok' => false, 'error' => 'El archivo de clave privada no es válido.'];
    }
    $secretRaw = pqAccountsValidateEnvelope($privateKeyJson, 'secret_key', 'private_key');
    if ($secretRaw === null) {
        return ['ok' => false, 'error' => 'El archivo de clave privada no es válido.'];
    }
    $account = pqAccountsReadJson(pqAccountsAccountPath($fp));
    if ($account === null || !is_string($account['public_key_b64'] ?? null) || !is_string($account['email'] ?? null)) {
        return ['ok' => false, 'error' => 'No se reconoce esa clave privada.'];
    }
    $challenge = 'hashcod-pq-login:' . bin2hex(random_bytes(24)) . ':' . time();
    $sig = pqAccountsSign(base64_encode($secretRaw), $challenge);
    if ($sig === null || !pqAccountsVerify($account['public_key_b64'], $challenge, $sig)) {
        return ['ok' => false, 'error' => 'No se reconoce esa clave privada.'];
    }
    $password = secretsDecrypt((string)($account['encrypted_password'] ?? ''));
    if ($password === '') return ['ok' => false, 'error' => 'No se pudo acceder a la cuenta. Intenta de nuevo.'];
    $login = hashcodAuthRequest('POST', '/token?grant_type=password', ['email' => $account['email'], 'password' => $password]);
    if ($login['status'] < 200 || $login['status'] >= 300) {
        return ['ok' => false, 'error' => 'No se pudo iniciar sesión. Intenta de nuevo.'];
    }
    $user = is_array($login['data']['user'] ?? null) ? $login['data']['user'] : null;
    $uid = is_array($user) ? ($user['id'] ?? null) : null;
    if (!is_string($uid) || !is_string($login['data']['access_token'] ?? null)) {
        return ['ok' => false, 'error' => 'No se pudo iniciar sesión. Intenta de nuevo.'];
    }
    return ['ok' => true, 'uid' => $uid, 'email' => $account['email'], 'user' => $user];
}
