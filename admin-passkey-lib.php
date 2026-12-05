<?php
declare(strict_types=1);

/**
 * Administrator entry, second independent proof: a hardware-bound passkey (WebAuthn / FIDO2, ECDSA over NIST P-256) that is
 * REQUIRED together with the ML-DSA-87 signature (admin-key-lib.php) once at least one passkey is enrolled ("armed").
 *
 *   two unrelated hardness assumptions  ·  module lattices (ML-DSA-87, FIPS 204)  AND  elliptic-curve discrete log (P-256)
 *   two unrelated places                ·  a key file the owner signs with offline  AND  a secure element that never exports its key
 *
 * Entry when armed:   key-challenge → key (ML-DSA signature)  ⇒ a 3-minute signed "half" cookie, no access yet
 *                     passkey-challenge → passkey (WebAuthn assertion, user verification required) ⇒ the admin session/ticket (dual)
 * Per-action proof:   destructive actions (delete an account, grant/revoke Pro, remove a passkey) need a fresh passkey assertion over a
 *                     challenge that commits to that exact action and target; it yields a 60-second, single-use action token.
 * Tamper evidence:    every admin event is appended to a hash chain  h_i = SHA-256(h_{i-1} ‖ i ‖ t ‖ event ‖ data)  with an HMAC per
 *                     link, so removing or editing a record breaks every later link (adminAuditVerify()).
 *
 * Everything is stateless across replicas: challenges and half-sessions are HMAC tokens, single use is enforced in the shared database.
 * Storage: the constancias database (shared by every replica). Break-glass: HASHCOD_ADMIN_DUAL=off in the server's variables
 * (whoever can set that already controls the server) returns to key-only entry; it is logged in the chain when used.
 * WebAuthn is implemented here directly (CBOR, COSE, authenticator data, ES256 through OpenSSL): no third-party code.
 */

require_once __DIR__ . '/constancia-lib.php';

const ADMIN_PASSKEY_CHALLENGE_TTL = 120;
const ADMIN_PASSKEY_HALF_TTL = 180;
const ADMIN_ACTION_TTL = 60;
const ADMIN_PASSKEY_MAX = 5;
/** Actions that need their own passkey proof when dual entry is armed. */
// Toda acción protegida con adminRequireAction() tiene que estar aquí (tests/test_admin_actions.php lo comprueba): si no, la llave no puede firmarla.
const ADMIN_ACTIONS = ['account-delete', 'pro-grant', 'pro-revoke', 'addon-grant', 'addon-revoke', 'passkey-remove', 'market-save', 'market-import', 'market-tick',
    'minired-assign', 'dokploy-app-delete', 'raas-payment', 'raas-price', 'intake-delete', 'intake-key'];
/**
 * Actions the owner confirms once per admin session instead of once per change (owner, 2026-12-03: «una sola vez y después no salga»).
 * The first passkey proof also sets a grant cookie: HttpOnly, SameSite=Strict, bound to this admin ticket (or session) and address,
 * so it ends with the session, never reaches script and never works from another device. Every change is still audited.
 */
const ADMIN_GRANT_ACTIONS = ['raas-price'];

// ---------------------------------------------------------------- storage

function adminPasskeyDb(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;
    $pdo = constanciaDb();
    $pdo->exec('CREATE TABLE IF NOT EXISTS admin_passkeys (id TEXT PRIMARY KEY, public_key_pem TEXT NOT NULL, sign_count BIGINT NOT NULL DEFAULT 0, label TEXT NOT NULL, created_at BIGINT NOT NULL, last_used_at BIGINT NOT NULL DEFAULT 0)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS admin_nonces (nonce TEXT PRIMARY KEY, expires_at BIGINT NOT NULL)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS admin_audit (seq BIGINT PRIMARY KEY, at BIGINT NOT NULL, event TEXT NOT NULL, data TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, mac TEXT NOT NULL)');
    return $pdo;
}

function adminDualDisabled(): bool {
    return in_array(strtolower(trim((string)(function_exists('secretGet') ? secretGet('HASHCOD_ADMIN_DUAL', '') : getenv('HASHCOD_ADMIN_DUAL')))), ['off', '0', 'false', 'no'], true);
}

/** Enrolled passkeys: [['id', 'public_key_pem', 'sign_count', 'label', 'created_at', 'last_used_at'], …]. Throws when the database is unreachable. */
function adminPasskeyAll(): array {
    return adminPasskeyDb()->query('SELECT id, public_key_pem, sign_count, label, created_at, last_used_at FROM admin_passkeys ORDER BY created_at')->fetchAll(PDO::FETCH_ASSOC);
}

/**
 * True when a passkey is required in addition to the key. The last answer the database gave is remembered on this instance, so a
 * database outage neither opens the door (an armed admin stays armed) nor locks an admin that never enrolled a passkey.
 */
function adminDualArmed(): bool {
    static $known = null;
    if ($known !== null) return $known;
    if (adminDualDisabled()) return $known = false;
    $file = __DIR__ . '/data_storage/security/admin-dual.json';
    try {
        $armed = count(adminPasskeyAll()) > 0;
        $old = json_decode((string)@file_get_contents($file), true);
        if (!is_array($old) || ($old['armed'] ?? null) !== $armed) {
            if (!is_dir(dirname($file))) @mkdir(dirname($file), 0700, true);
            @file_put_contents($file, json_encode(['armed' => $armed, 'at' => time()]), LOCK_EX);
        }
        return $known = $armed;
    } catch (Throwable $e) {
        error_log('[admin-passkey] database unreachable: using the last known state');
        $old = json_decode((string)@file_get_contents($file), true);
        return $known = is_array($old) && ($old['armed'] ?? false) === true;
    }
}

/** Single use, shared by every replica: true only for the first caller of this nonce. */
function adminNonceClaim(string $nonce, int $ttl): bool {
    try {
        $pdo = adminPasskeyDb();
        $pdo->prepare('DELETE FROM admin_nonces WHERE expires_at < ?')->execute([time()]);
        $pdo->prepare('INSERT INTO admin_nonces (nonce, expires_at) VALUES (?, ?)')->execute([hash('sha256', $nonce), time() + $ttl + 60]);
        return true;
    } catch (Throwable $e) {
        return false;   // already used (primary key) or no database: refuse
    }
}

// ---------------------------------------------------------------- signed, stateless tokens

function adminPasskeyKey(string $purpose): string {
    $base = adminTicketSigningKey();
    return $base === '' ? '' : hash_hmac('sha256', 'hashcod|admin-passkey|' . $purpose . '|v1', $base, true);
}

function adminPasskeySeal(string $purpose, array $payload): string {
    $key = adminPasskeyKey($purpose);
    $json = json_encode($payload, JSON_UNESCAPED_SLASHES);
    if ($key === '' || !is_string($json)) return '';
    $encoded = adminBase64UrlEncode($json);
    return $encoded . '.' . hash_hmac('sha256', $encoded, $key);
}

function adminPasskeyOpen(string $purpose, string $token): ?array {
    $key = adminPasskeyKey($purpose);
    if ($key === '' || strlen($token) > 2048 || substr_count($token, '.') !== 1) return null;
    [$encoded, $sig] = explode('.', $token, 2);
    if (!hash_equals(hash_hmac('sha256', $encoded, $key), $sig)) return null;
    $data = json_decode(adminBase64UrlDecode($encoded), true);
    return is_array($data) && (int)($data['exp'] ?? 0) >= time() ? $data : null;
}

/** After a valid ML-DSA signature, when armed: proof of the first factor, bound to the client address, good for 3 minutes. */
function adminHalfCookieName(): string { return hashcodDesktopEnabled() ? 'hashcod_desktop_admin_half' : '__Host-hashcod_admin_half'; }

function adminHalfIssue(string $ip): void {
    $token = adminPasskeySeal('half', ['ip' => $ip, 'exp' => time() + ADMIN_PASSKEY_HALF_TTL, 'n' => bin2hex(random_bytes(12))]);
    setcookie(adminHalfCookieName(), $token, ['expires' => time() + ADMIN_PASSKEY_HALF_TTL, 'path' => '/', 'secure' => !hashcodDesktopEnabled(), 'httponly' => true, 'samesite' => 'Strict']);
}
function adminHalfClear(): void {
    setcookie(adminHalfCookieName(), '', ['expires' => time() - 3600, 'path' => '/', 'secure' => !hashcodDesktopEnabled(), 'httponly' => true, 'samesite' => 'Strict']);
}
function adminHalfValid(string $ip): ?array {
    $data = adminPasskeyOpen('half', (string)($_COOKIE[adminHalfCookieName()] ?? ''));
    return $data !== null && $ip !== '' && hash_equals($ip, (string)($data['ip'] ?? '')) ? $data : null;
}

// ---------------------------------------------------------------- CBOR (the subset WebAuthn uses) and COSE

/** Decodes one CBOR item at $offset (advanced past it). Integers, byte/text strings, arrays, maps, false/true/null. Throws on anything else. */
function adminCborDecode(string $data, int &$offset, int $depth = 0) {
    if ($depth > 8 || $offset >= strlen($data)) throw new RuntimeException('cbor');
    $first = ord($data[$offset++]);
    $major = $first >> 5; $info = $first & 31;
    if ($major === 7) {
        if ($info === 20) return false; if ($info === 21) return true; if ($info === 22) return null;
        throw new RuntimeException('cbor');
    }
    if ($info < 24) $value = $info;
    else {
        $size = [24 => 1, 25 => 2, 26 => 4, 27 => 8][$info] ?? 0;
        if ($size === 0 || $offset + $size > strlen($data)) throw new RuntimeException('cbor');
        $value = 0;
        for ($i = 0; $i < $size; $i++) $value = ($value << 8) | ord($data[$offset++]);
        if ($value < 0) throw new RuntimeException('cbor');
    }
    switch ($major) {
        case 0: return $value;
        case 1: return -1 - $value;
        case 2: case 3:
            if ($value > 65536 || $offset + $value > strlen($data)) throw new RuntimeException('cbor');
            $s = substr($data, $offset, $value); $offset += $value;
            return $major === 2 ? ['bytes' => $s] : $s;
        case 4:
            if ($value > 64) throw new RuntimeException('cbor');
            $list = [];
            for ($i = 0; $i < $value; $i++) $list[] = adminCborDecode($data, $offset, $depth + 1);
            return $list;
        case 5:
            if ($value > 64) throw new RuntimeException('cbor');
            $map = [];
            for ($i = 0; $i < $value; $i++) {
                $k = adminCborDecode($data, $offset, $depth + 1);
                if (!is_int($k) && !is_string($k)) throw new RuntimeException('cbor');
                $map[$k] = adminCborDecode($data, $offset, $depth + 1);
            }
            return $map;
    }
    throw new RuntimeException('cbor');
}

/** A COSE_Key for ES256 (kty EC2, alg -7, crv P-256) → PEM SubjectPublicKeyInfo, after checking the point is on the curve. Null otherwise. */
function adminCoseEs256ToPem(array $cose): ?string {
    if (($cose[1] ?? null) !== 2 || ($cose[3] ?? null) !== -7 || ($cose[-1] ?? null) !== 1) return null;
    $x = $cose[-2]['bytes'] ?? null; $y = $cose[-3]['bytes'] ?? null;
    if (!is_string($x) || !is_string($y) || strlen($x) !== 32 || strlen($y) !== 32) return null;
    $der = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . "\x04" . $x . $y;
    $pem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n";
    $key = openssl_pkey_get_public($pem);   // OpenSSL rejects points that are not on P-256
    if ($key === false) return null;
    $details = openssl_pkey_get_details($key);
    return is_array($details) && ($details['type'] ?? null) === OPENSSL_KEYTYPE_EC && ($details['ec']['curve_name'] ?? '') === 'prime256v1' ? $pem : null;
}

// ---------------------------------------------------------------- WebAuthn

/** Tests only (APP_ENV=test): a http://localhost:<port> origin, the one place a browser offers WebAuthn without the production certificate. */
function adminPasskeyTestOrigin(): string {
    $o = getenv('APP_ENV') === 'test' ? (string)getenv('HASHCOD_ADMIN_PASSKEY_TEST_ORIGIN') : '';
    return preg_match('#^http://localhost:\d{2,5}$#D', $o) === 1 ? $o : '';
}
function adminPasskeyRpId(): string { return adminPasskeyTestOrigin() !== '' ? 'localhost' : ADMIN_DEVICE_RP; }
function adminPasskeyOrigin(): string { return adminPasskeyTestOrigin() ?: ADMIN_DEVICE_ORIGIN; }

/** clientDataJSON checks shared by registration and assertion. Returns the decoded object or null. */
function adminPasskeyClientData(string $raw, string $type, string $challenge): ?array {
    if ($raw === '' || strlen($raw) > 4096) return null;
    $data = json_decode($raw, true);
    if (!is_array($data) || ($data['type'] ?? '') !== $type) return null;
    if (!is_string($data['challenge'] ?? null) || !hash_equals(adminBase64UrlEncode($challenge), $data['challenge'])) return null;
    if (!is_string($data['origin'] ?? null) || !hash_equals(adminPasskeyOrigin(), $data['origin'])) return null;
    if (($data['crossOrigin'] ?? false) === true) return null;
    return $data;
}

/** Authenticator data: rpIdHash ‖ flags ‖ signCount [‖ attested credential data]. User presence AND user verification are required. */
function adminPasskeyAuthData(string $authData, bool $expectCredential): ?array {
    if (strlen($authData) < 37 || strlen($authData) > 4096) return null;
    if (!hash_equals(hash('sha256', adminPasskeyRpId(), true), substr($authData, 0, 32))) return null;
    $flags = ord($authData[32]);
    if (($flags & 0x01) === 0 || ($flags & 0x04) === 0) return null;   // UP and UV
    $out = ['flags' => $flags, 'signCount' => unpack('N', substr($authData, 33, 4))[1]];
    if (!$expectCredential) return $out;
    if (($flags & 0x40) === 0 || strlen($authData) < 55) return null;   // AT: attested credential data present
    $idLength = unpack('n', substr($authData, 53, 2))[1];
    if ($idLength < 16 || $idLength > 1023 || strlen($authData) < 55 + $idLength) return null;
    $out['credentialId'] = substr($authData, 55, $idLength);
    $offset = 55 + $idLength;
    try { $cose = adminCborDecode($authData, $offset); } catch (Throwable $e) { return null; }
    if (!is_array($cose)) return null;
    $out['publicKeyPem'] = adminCoseEs256ToPem($cose);
    return $out['publicKeyPem'] === null ? null : $out;
}

/** A fresh challenge wrapped in a signed token (stateless). $bind carries what the challenge is for. */
function adminPasskeyChallenge(string $purpose, string $ip, array $bind = []): array {
    $nonce = random_bytes(32);
    $exp = time() + ADMIN_PASSKEY_CHALLENGE_TTL;
    // The challenge the authenticator signs commits to the purpose and to everything bound to it (e.g. the action and its target).
    $challenge = hash('sha256', 'HASHCOD-ADMIN-PASSKEY-V1|' . $purpose . '|' . json_encode($bind, JSON_UNESCAPED_SLASHES) . '|' . $ip . '|' . bin2hex($nonce) . '|' . $exp, true);
    return ['challenge' => adminBase64UrlEncode($challenge), 'token' => adminPasskeySeal('chal-' . $purpose, ['ip' => $ip, 'n' => bin2hex($nonce), 'exp' => $exp, 'b' => $bind]),
        'rpId' => adminPasskeyRpId(), 'expiresIn' => ADMIN_PASSKEY_CHALLENGE_TTL];
}

/** Opens a challenge token for this purpose and address, burns it (single use) and returns ['challenge' => raw bytes, 'bind' => […]] or null. */
function adminPasskeyTakeChallenge(string $purpose, string $token, string $ip): ?array {
    $data = adminPasskeyOpen('chal-' . $purpose, $token);
    if ($data === null || $ip === '' || !hash_equals($ip, (string)($data['ip'] ?? '')) || !is_string($data['n'] ?? null)) return null;
    $bind = is_array($data['b'] ?? null) ? $data['b'] : [];
    if (!adminNonceClaim('chal|' . $purpose . '|' . $data['n'], ADMIN_PASSKEY_CHALLENGE_TTL)) return null;
    $challenge = hash('sha256', 'HASHCOD-ADMIN-PASSKEY-V1|' . $purpose . '|' . json_encode($bind, JSON_UNESCAPED_SLASHES) . '|' . $ip . '|' . $data['n'] . '|' . (int)$data['exp'], true);
    return ['challenge' => $challenge, 'bind' => $bind];
}

/**
 * Registration (navigator.credentials.create): stores the new credential's public key. Attestation format is not relied on
 * ("none" is what platform passkeys send); what matters is the key the owner just proved to hold both factors for.
 * Returns '' or a reason code.
 */
function adminPasskeyRegister(string $token, string $clientDataJson, string $attestationObject, string $label, string $ip): string {
    $taken = adminPasskeyTakeChallenge('register', $token, $ip);
    if ($taken === null) return 'challenge';
    if (adminPasskeyClientData($clientDataJson, 'webauthn.create', $taken['challenge']) === null) return 'client';
    if (strlen($attestationObject) > 16384) return 'attestation';
    $offset = 0;
    try { $att = adminCborDecode($attestationObject, $offset); } catch (Throwable $e) { return 'attestation'; }
    $authData = is_array($att) ? ($att['authData']['bytes'] ?? null) : null;
    if (!is_string($authData)) return 'attestation';
    $parsed = adminPasskeyAuthData($authData, true);
    if ($parsed === null) return 'authenticator';
    $all = adminPasskeyAll();
    if (count($all) >= ADMIN_PASSKEY_MAX) return 'limit';
    $id = adminBase64UrlEncode($parsed['credentialId']);
    foreach ($all as $row) if (hash_equals($row['id'], $id)) return 'exists';
    $label = trim(preg_replace('/[^\p{L}\p{N} ._-]+/u', '', $label) ?? '');
    if ($label === '') $label = 'Llave ' . (count($all) + 1);
    adminPasskeyDb()->prepare('INSERT INTO admin_passkeys (id, public_key_pem, sign_count, label, created_at) VALUES (?, ?, ?, ?, ?)')
        ->execute([$id, $parsed['publicKeyPem'], $parsed['signCount'], mb_substr($label, 0, 40), time()]);
    adminAuditAppend('passkey-register', ['id' => substr($id, 0, 12), 'label' => mb_substr($label, 0, 40)]);
    return '';
}

/**
 * Assertion (navigator.credentials.get) for $purpose: the signature is ECDSA-P256-SHA256 over  authenticatorData ‖ SHA-256(clientDataJSON).
 * Returns ['ok' => true, 'bind' => […], 'id' => …] or ['ok' => false, 'reason' => code].
 */
function adminPasskeyAssert(string $purpose, string $token, string $credentialId, string $clientDataJson, string $authData, string $signature, string $ip): array {
    $taken = adminPasskeyTakeChallenge($purpose, $token, $ip);
    if ($taken === null) return ['ok' => false, 'reason' => 'challenge'];
    if (adminPasskeyClientData($clientDataJson, 'webauthn.get', $taken['challenge']) === null) return ['ok' => false, 'reason' => 'client'];
    $parsed = adminPasskeyAuthData($authData, false);
    if ($parsed === null) return ['ok' => false, 'reason' => 'authenticator'];
    $row = null;
    foreach (adminPasskeyAll() as $candidate) if (hash_equals($candidate['id'], $credentialId)) $row = $candidate;
    if ($row === null) return ['ok' => false, 'reason' => 'unknown'];
    if ($signature === '' || strlen($signature) > 256) return ['ok' => false, 'reason' => 'signature'];
    $valid = openssl_verify($authData . hash('sha256', $clientDataJson, true), $signature, $row['public_key_pem'], OPENSSL_ALGO_SHA256);
    if ($valid !== 1) return ['ok' => false, 'reason' => 'signature'];
    // A counter that goes backwards means the credential was cloned. Passkeys that never count report 0 forever.
    $stored = (int)$row['sign_count'];
    if (($stored > 0 || $parsed['signCount'] > 0) && $parsed['signCount'] <= $stored) return ['ok' => false, 'reason' => 'counter'];
    adminPasskeyDb()->prepare('UPDATE admin_passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?')->execute([$parsed['signCount'], time(), $row['id']]);
    return ['ok' => true, 'bind' => $taken['bind'], 'id' => $row['id']];
}

// ---------------------------------------------------------------- per-action proof

function adminActionTarget($target): string {
    return is_string($target) && preg_match('/^[A-Za-z0-9._:@-]{1,128}$/D', $target) === 1 ? $target : '';
}

/** The single-use, 60-second token a valid action assertion yields. Sent back in the X-Hashcod-Admin-Action header. */
function adminActionToken(string $action, string $target, string $ip): string {
    return adminPasskeySeal('action', ['a' => $action, 't' => $target, 'ip' => $ip, 'exp' => time() + ADMIN_ACTION_TTL, 'n' => bin2hex(random_bytes(12))]);
}

// ---------------------------------------------------------------- per-session grant (ADMIN_GRANT_ACTIONS)

function adminGrantCookieName(string $action): string {
    return (hashcodDesktopEnabled() ? 'hashcod_desktop_admin_grant_' : '__Host-hashcod_admin_grant_') . str_replace('-', '_', $action);
}

/** What the grant is tied to: this admin ticket, or the server session when there is no ticket. '' when neither exists. */
function adminGrantBinding(): string {
    $ticket = function_exists('adminTicketFromRequest') ? adminTicketFromRequest() : '';
    if ($ticket !== '') return hash('sha256', 'grant|ticket|' . $ticket);
    if (!function_exists('adminSession')) return '';
    adminSession();
    $id = (string)session_id();
    return $id === '' ? '' : hash('sha256', 'grant|session|' . $id);
}

/** Sets the grant cookie for $action after a valid passkey proof. Lives as long as an admin session can. */
function adminGrantIssue(string $action, string $ip): ?int {
    $bind = adminGrantBinding();
    if (!in_array($action, ADMIN_GRANT_ACTIONS, true) || $bind === '' || $ip === '' || headers_sent()) return null;
    $exp = time() + (defined('ADMIN_SESSION_TTL') ? (int)ADMIN_SESSION_TTL : 86400);
    $token = adminPasskeySeal('grant', ['a' => $action, 'ip' => $ip, 's' => $bind, 'exp' => $exp]);
    if ($token === '') return null;
    setcookie(adminGrantCookieName($action), $token, ['expires' => $exp, 'path' => '/', 'secure' => !hashcodDesktopEnabled(), 'httponly' => true, 'samesite' => 'Strict']);
    adminAuditAppend('action-grant', ['action' => $action, 'until' => $exp]);
    return $exp;
}

/** Unix time until which this request may do $action without a new passkey proof, or null. */
function adminGrantUntil(string $action): ?int {
    if (!in_array($action, ADMIN_GRANT_ACTIONS, true)) return null;
    $data = adminPasskeyOpen('grant', (string)($_COOKIE[adminGrantCookieName($action)] ?? ''));
    $ip = adminClientIp($_SERVER);
    $bind = $data === null ? '' : adminGrantBinding();
    return $data !== null && $bind !== '' && hash_equals($action, (string)($data['a'] ?? '')) && hash_equals($ip, (string)($data['ip'] ?? ''))
        && hash_equals($bind, (string)($data['s'] ?? '')) ? (int)$data['exp'] : null;
}

/**
 * Call inside a destructive admin route (after adminRequire()). When dual entry is armed the request must carry an action token
 * for exactly this action and target, never used before; otherwise it answers 428 so the client asks for the passkey.
 */
function adminRequireAction(string $action, $target): void {
    if (hashcodDesktopBridgeValid() || !adminDualArmed()) return;
    $target = adminActionTarget($target);
    if ($target !== '' && adminGrantUntil($action) !== null) {   // confirmed once in this admin session
        adminAuditAppend('action-granted', ['action' => $action, 'target' => substr(hash('sha256', $target), 0, 16)]);
        return;
    }
    $ip = adminClientIp($_SERVER);
    $data = adminPasskeyOpen('action', (string)($_SERVER['HTTP_X_HASHCOD_ADMIN_ACTION'] ?? ''));
    $ok = $data !== null && $target !== '' && hash_equals($action, (string)($data['a'] ?? '')) && hash_equals($target, (string)($data['t'] ?? ''))
        && hash_equals($ip, (string)($data['ip'] ?? '')) && is_string($data['n'] ?? null) && adminNonceClaim('action|' . $data['n'], ADMIN_ACTION_TTL);
    if (!$ok) {
        adminAuditAppend('action-refused', ['action' => $action, 'target' => substr(hash('sha256', $target), 0, 16)]);
        adminJson(428, ['ok' => false, 'code' => 'action_proof_required', 'action' => $action, 'error' => 'Confirma esta acción con tu llave de hardware.']);
    }
    adminAuditAppend('action-proved', ['action' => $action, 'target' => substr(hash('sha256', $target), 0, 16)]);
}

// ---------------------------------------------------------------- hash-chained audit log

function adminAuditMacKey(): string { return adminPasskeyKey('audit'); }

function adminAuditHash(string $prev, int $seq, int $at, string $event, string $data): string {
    return hash('sha256', $prev . '|' . $seq . '|' . $at . '|' . $event . '|' . $data);
}

/** Appends one event to the chain. Best effort: logging must never break the action it records. */
function adminAuditAppend(string $event, array $data = []): void {
    try {
        $pdo = adminPasskeyDb();
        $json = (string)json_encode($data + ['admin' => substr(hash('sha256', 'admin-audit|' . adminClientIp($_SERVER)), 0, 16)], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        for ($try = 0; $try < 4; $try++) {
            $last = $pdo->query('SELECT seq, hash FROM admin_audit ORDER BY seq DESC LIMIT 1')->fetch(PDO::FETCH_ASSOC);
            $seq = $last ? (int)$last['seq'] + 1 : 1;
            $prev = $last ? (string)$last['hash'] : str_repeat('0', 64);
            $at = time();
            $hash = adminAuditHash($prev, $seq, $at, $event, $json);
            try {
                $pdo->prepare('INSERT INTO admin_audit (seq, at, event, data, prev, hash, mac) VALUES (?, ?, ?, ?, ?, ?, ?)')
                    ->execute([$seq, $at, $event, $json, $prev, $hash, hash_hmac('sha256', $hash, adminAuditMacKey())]);
                return;
            } catch (Throwable $e) { /* another replica took this sequence number: read the tail again */ }
        }
    } catch (Throwable $e) {
        error_log('[admin-audit] could not append ' . $event);
    }
}

/** Walks the whole chain. ['ok' => bool, 'count' => n, 'brokenAt' => seq|null, 'head' => last hash]. */
function adminAuditVerify(): array {
    $rows = adminPasskeyDb()->query('SELECT seq, at, event, data, prev, hash, mac FROM admin_audit ORDER BY seq')->fetchAll(PDO::FETCH_ASSOC);
    $prev = str_repeat('0', 64); $expected = 1;
    foreach ($rows as $row) {
        $hash = adminAuditHash($prev, (int)$row['seq'], (int)$row['at'], (string)$row['event'], (string)$row['data']);
        if ((int)$row['seq'] !== $expected || !hash_equals($prev, (string)$row['prev']) || !hash_equals($hash, (string)$row['hash'])
            || !hash_equals(hash_hmac('sha256', $hash, adminAuditMacKey()), (string)$row['mac'])) {
            return ['ok' => false, 'count' => count($rows), 'brokenAt' => (int)$row['seq'], 'head' => $prev];
        }
        $prev = $hash; $expected++;
    }
    return ['ok' => true, 'count' => count($rows), 'brokenAt' => null, 'head' => $prev];
}

function adminAuditTail(int $limit = 50): array {
    $st = adminPasskeyDb()->prepare('SELECT seq, at, event, data, hash FROM admin_audit ORDER BY seq DESC LIMIT ' . max(1, min(200, $limit)));
    $st->execute();
    return array_map(fn($r) => ['seq' => (int)$r['seq'], 'at' => (int)$r['at'], 'event' => $r['event'], 'data' => json_decode((string)$r['data'], true) ?: [], 'hash' => substr((string)$r['hash'], 0, 16)], $st->fetchAll(PDO::FETCH_ASSOC));
}
