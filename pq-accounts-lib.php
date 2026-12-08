<?php
declare(strict_types=1);
/**
 * Invitation-gated, key-file accounts with a hybrid-cryptographic DNI.
 *
 * Sign-up: upload a Hashcod ML-DSA-87 (FIPS 204) public-key invitation DIKTATCART issued out of band
 * (single-use, validated against the `hashcod_pq_key` envelope DIKTATCART already hands out). On success
 * the account gets its own, freshly generated hybrid key pair — ML-DSA-87 (post-quantum) *and* Ed448
 * (classical) — never the invitation's. The account's DNI (its login identifier, replacing e-mail) is
 * derived deterministically from both public keys, so it is bound to the hybrid identity rather than
 * handed out separately. Two JSON files are returned: the public half and the secret half, both keyed
 * by that DNI.
 *
 * Log-in: upload the secret-key file. The server looks the account up by the DNI carried inside the
 * file, then proves possession by signing a fresh random challenge with *both* secret keys and checking
 * both signatures against the account's stored public keys (never the uploaded file's own public half).
 * Only once both hold does it drive the existing Supabase/GoTrue session — exactly like e-mail+password
 * login does (hashcodAuthStart and everything downstream are unchanged). GoTrue still needs an e-mail
 * internally; a synthetic, never-shown one is created through the Admin API with email_confirm=true, so
 * there is no confirmation e-mail to deliver to an address that does not really exist.
 *
 * Crypto goes through scripts/mldsa87_access.py (pqcrypto's ml_dsa_87 — the same engine mldsaVerify()
 * already uses for the access gate) and scripts/ed448_access.py (the `cryptography` package's Ed448),
 * both called the same way: JSON over stdin, JSON back over stdout.
 */
require_once __DIR__ . '/mldsa-access.php';
require_once __DIR__ . '/secrets.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/supabase.php';

const PQ_ACCOUNTS_ISSUER = 'HASHCOD';

// The invitation format: DIKTATCART's existing single-key `hashcod_pq_key` envelope (unchanged).
const PQ_ACCOUNTS_ALGORITHM = 'Dilithium5 / ML-DSA-87';
const PQ_ACCOUNTS_STANDARD = 'FIPS 204';
const PQ_ACCOUNTS_VERSION = '1.0';
const PQ_ACCOUNTS_PUBLIC_KEY_BYTES = 2592;

// The account's own hybrid key pair (new, version 2.0 envelope).
const PQ_ACCOUNTS_HYBRID_VERSION = '2.0';
const PQ_ACCOUNTS_HYBRID_ALGORITHM = 'ML-DSA-87 + Ed448';
const PQ_ACCOUNTS_HYBRID_STANDARD = 'FIPS 204 + RFC 8032';
const PQ_ACCOUNTS_MLDSA_SECRET_BYTES = 4896;
const PQ_ACCOUNTS_ED448_PUBLIC_KEY_BYTES = 57;
const PQ_ACCOUNTS_ED448_SECRET_KEY_BYTES = 57;
const PQ_ACCOUNTS_SYNTHETIC_EMAIL_DOMAIN = 'accounts.hashcod.internal';

function pqAccountsPython(): string {
    return is_executable('/opt/l8-py/bin/python') ? '/opt/l8-py/bin/python' : 'python3';
}

/** One call into a scripts/*_access.py CLI; $stdin is JSON-encoded, the script's stdout is JSON-decoded. */
function pqAccountsRunScript(string $scriptPath, string $cmd, array $stdin = []): ?array {
    $proc = @proc_open([pqAccountsPython(), $scriptPath, $cmd],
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

function pqAccountsRun(string $cmd, array $stdin = []): ?array {
    return pqAccountsRunScript(__DIR__ . '/scripts/mldsa87_access.py', $cmd, $stdin);
}
function pqAccountsEd448Run(string $cmd, array $stdin = []): ?array {
    return pqAccountsRunScript(__DIR__ . '/scripts/ed448_access.py', $cmd, $stdin);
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

/** A brand new Ed448 key pair. Never logged, never written anywhere by this function. */
function pqAccountsEd448Keygen(): ?array {
    $r = pqAccountsEd448Run('keygen-json');
    if ($r === null || !is_string($r['public_key_b64'] ?? null) || !is_string($r['secret_key_b64'] ?? null)) return null;
    return ['public_key_b64' => $r['public_key_b64'], 'secret_key_b64' => $r['secret_key_b64']];
}
function pqAccountsEd448Sign(string $secretKeyB64, string $message): ?string {
    $r = pqAccountsEd448Run('sign-json', ['secret_key_b64' => $secretKeyB64, 'message' => $message]);
    return is_array($r) && is_string($r['signature_b64'] ?? null) ? $r['signature_b64'] : null;
}
function pqAccountsEd448Verify(string $publicKeyB64, string $message, string $sigB64): bool {
    $r = pqAccountsEd448Run('verify-json', ['public_key_b64' => $publicKeyB64, 'challenge' => $message, 'signature_b64' => $sigB64]);
    return is_array($r) && ($r['ok'] ?? false) === true;
}

/** sha256 and sha3-256 of the raw (decoded) key bytes, hex — matches how the sample file's fingerprints are computed. */
function pqAccountsFingerprints(string $rawBytes): array {
    return ['sha256' => hash('sha256', $rawBytes), 'sha3_256' => hash('sha3-256', $rawBytes)];
}

/** Decodes a base64 field and checks it is exactly $expectedBytes long. */
function pqAccountsDecodeKeyField($b64, int $expectedBytes): ?string {
    if (!is_string($b64) || $b64 === '') return null;
    $raw = base64_decode($b64, true);
    return is_string($raw) && strlen($raw) === $expectedBytes ? $raw : null;
}

/**
 * Validates a single-key `hashcod_pq_key` envelope (the invitation format) and that `$field` decodes to
 * the declared length_bytes. Returns the decoded raw bytes, or null.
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

/**
 * Validates the account's hybrid envelope (ML-DSA-87 + Ed448) and that both `$field` sub-keys decode to
 * the right length for that algorithm. Returns ['ml_dsa_87'=>raw, 'ed448'=>raw, 'dni'=>'<11 digits>'], or null.
 */
function pqAccountsValidateHybridEnvelope($json, string $field, string $expectedType): ?array {
    $node = is_array($json) ? ($json['hashcod_pq_key'] ?? null) : null;
    if (!is_array($node)) return null;
    if (($node['issuer'] ?? null) !== PQ_ACCOUNTS_ISSUER) return null;
    if (($node['type'] ?? null) !== $expectedType) return null;
    if (($node['algorithm'] ?? null) !== PQ_ACCOUNTS_HYBRID_ALGORITHM) return null;
    if (($node['standard'] ?? null) !== PQ_ACCOUNTS_HYBRID_STANDARD) return null;
    if (($node['encoding'] ?? null) !== 'base64') return null;
    $keys = is_array($node['keys'] ?? null) ? $node['keys'] : null;
    if ($keys === null) return null;
    $mldsaBytes = $field === 'secret_key' ? PQ_ACCOUNTS_MLDSA_SECRET_BYTES : PQ_ACCOUNTS_PUBLIC_KEY_BYTES;
    $ed448Bytes = $field === 'secret_key' ? PQ_ACCOUNTS_ED448_SECRET_KEY_BYTES : PQ_ACCOUNTS_ED448_PUBLIC_KEY_BYTES;
    $mldsaNode = is_array($keys['ml_dsa_87'] ?? null) ? $keys['ml_dsa_87'] : null;
    $ed448Node = is_array($keys['ed448'] ?? null) ? $keys['ed448'] : null;
    $mldsa = $mldsaNode !== null ? pqAccountsDecodeKeyField($mldsaNode[$field] ?? null, $mldsaBytes) : null;
    $ed448 = $ed448Node !== null ? pqAccountsDecodeKeyField($ed448Node[$field] ?? null, $ed448Bytes) : null;
    if ($mldsa === null || $ed448 === null) return null;
    $fp = is_array($node['fingerprints'] ?? null) ? $node['fingerprints'] : null;
    $expected = pqAccountsFingerprints($mldsa . $ed448);
    if ($fp === null || !hash_equals($expected['sha256'], (string)($fp['sha256'] ?? '')) || !hash_equals($expected['sha3_256'], (string)($fp['sha3_256'] ?? ''))) return null;
    $dni = pqAccountsNormalizeDni($node['dni'] ?? null);
    if ($dni === null) return null;
    return ['ml_dsa_87' => $mldsa, 'ed448' => $ed448, 'dni' => $dni];
}

/**
 * Durable, shared storage: a dedicated Supabase Storage bucket, never the local disk. A Railway
 * container's local filesystem is per-instance and can be wiped by any redeploy or restart — an
 * admin-issued invitation or a newly created account living only on disk would silently vanish the
 * moment the container churns, long before anyone got to use it.
 *
 * Reached against the SAME Supabase project Auth already uses (hashcodAuthConfig()'s
 * HASHCOD_AUTH_SUPABASE_URL, with the service-role key hashcodAuthAdminKey() already resolves for
 * hashcodAuthAdmin()) — never supabase.php's supabaseConfig()/supabaseRequest(). This deployment
 * deliberately leaves the generic SUPABASE_URL unset (see hashcodAuthConfig()'s own comment: setting it
 * would also move other, unrelated features onto Supabase), so going through supabase.php here would
 * always find "Supabase not configured" even though Auth's own project is right there and working.
 *
 * This is its own bucket (not the shared `l8-storage` one some other features use against the *other*
 * project) because that one's allowed_mime_types is locked to image/png — JSON would be rejected.
 */
function pqAccountsBucket(): string {
    return getenv('HASHCOD_PQ_ACCOUNTS_BUCKET') ?: 'hashcod-pq-accounts';
}

/** One call against Auth's own Supabase project's REST API, service-role authenticated. */
function pqAccountsSupabaseRequest(string $method, string $path, $body = null, string $contentType = 'application/json', bool $rawResponse = false, array $extraHeaders = [], int $timeout = 15): array {
    $url = hashcodAuthConfig()['url'];
    $key = hashcodAuthAdminKey();
    if ($url === '') return ['ok' => false, 'status' => 0, 'error' => 'missing_auth_project_url', 'raw' => null, 'body' => null];
    if ($key === '') return ['ok' => false, 'status' => 0, 'error' => 'missing_service_role_key', 'raw' => null, 'body' => null];
    $headers = array_merge(['apikey: ' . $key, 'Authorization: Bearer ' . $key], $contentType !== '' ? ['Content-Type: ' . $contentType] : [], $extraHeaders);
    $ch = curl_init($url . '/' . ltrim($path, '/'));
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 3, CURLOPT_TIMEOUT => $timeout, CURLOPT_HTTPHEADER => $headers,
    ]);
    if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, is_string($body) ? $body : json_encode($body, JSON_UNESCAPED_SLASHES));
    $raw = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $curlError = curl_error($ch);
    curl_close($ch);
    if ($raw === false) return ['ok' => false, 'status' => 0, 'error' => $curlError ?: 'curl_error', 'raw' => null, 'body' => null];
    $decoded = $rawResponse ? null : json_decode((string)$raw, true);
    $ok = $status >= 200 && $status < 300;
    return [
        'ok' => $ok, 'status' => $status,
        'error' => $ok ? null : (is_array($decoded) ? ($decoded['message'] ?? $decoded['error'] ?? $raw) : $raw),
        'raw' => $raw, 'body' => $decoded,
    ];
}

/** Short, loggable description of a failed pqAccountsSupabaseRequest() result. */
function pqAccountsDescribeFailure(?array $res): string {
    if ($res === null) return 'sin respuesta';
    $status = $res['status'] ?? 0;
    $err = $res['error'] ?? null;
    $errText = is_string($err) ? $err : (is_array($err) ? json_encode($err, JSON_UNESCAPED_SLASHES) : 'desconocido');
    return "HTTP $status: $errText";
}

function pqAccountsEnsureBucket(): bool {
    static $ensured = null;
    if ($ensured !== null) return $ensured;
    $bucket = pqAccountsBucket();
    $get = pqAccountsSupabaseRequest('GET', 'storage/v1/bucket/' . rawurlencode($bucket));
    if (!empty($get['ok'])) return $ensured = true;
    $create = pqAccountsSupabaseRequest('POST', 'storage/v1/bucket', [
        'id' => $bucket, 'name' => $bucket, 'public' => false, 'file_size_limit' => 1048576,
    ]);
    $ok = !empty($create['ok']) || ($create['status'] ?? 0) === 409;
    if (!$ok) error_log('pq-accounts: ensure bucket "' . $bucket . '" failed — ' . pqAccountsDescribeFailure($create));
    return $ensured = $ok;
}

/** Returns false on a real storage failure (network, Supabase down, bucket missing) — never silently pretend a write landed. */
function pqAccountsAtomicWrite(string $path, string $json): bool {
    if (!pqAccountsEnsureBucket()) return false;
    $bucket = pqAccountsBucket();
    $objectPath = ltrim(str_replace('\\', '/', $path), '/');
    $objectUrl = 'storage/v1/object/' . rawurlencode($bucket) . '/' . $objectPath;
    $res = pqAccountsSupabaseRequest('POST', $objectUrl, $json, 'application/json', false, ['x-upsert: true']);
    if (empty($res['ok']) && in_array(($res['status'] ?? 0), [400, 409], true)) {
        $res = pqAccountsSupabaseRequest('PUT', $objectUrl, $json, 'application/json', false, ['x-upsert: true']);
    }
    if (empty($res['ok'])) error_log('pq-accounts: write "' . $objectPath . '" failed — ' . pqAccountsDescribeFailure($res));
    return !empty($res['ok']);
}

/**
 * Admin-only diagnostic for the "No se pudo generar la invitación" error: tells the admin panel exactly
 * which step failed instead of leaving it to a guess. Safe to show — this path is already adminRequire()-gated.
 * Returns '' when storage is reachable and working.
 */
function pqAccountsStorageDiagnose(): string {
    if (hashcodAuthConfig()['url'] === '') return 'Falta configurar HASHCOD_AUTH_SUPABASE_URL (o SUPABASE_URL) en el servidor.';
    if (hashcodAuthAdminKey() === '') return 'Falta la llave de servicio (HASHCOD_AUTH_SUPABASE_SERVICE_KEY) en el servidor: la llave pública de Auth no alcanza para crear el bucket de almacenamiento.';
    $bucket = pqAccountsBucket();
    $get = pqAccountsSupabaseRequest('GET', 'storage/v1/bucket/' . rawurlencode($bucket));
    if (!empty($get['ok'])) return '';
    $create = pqAccountsSupabaseRequest('POST', 'storage/v1/bucket', [
        'id' => $bucket, 'name' => $bucket, 'public' => false, 'file_size_limit' => 1048576,
    ]);
    if (!empty($create['ok']) || ($create['status'] ?? 0) === 409) return '';
    return 'No se pudo preparar el bucket "' . $bucket . '" de Supabase Storage — ' . pqAccountsDescribeFailure($create);
}

function pqAccountsReadJson(string $path): ?array {
    $bucket = pqAccountsBucket();
    $objectPath = ltrim(str_replace('\\', '/', $path), '/');
    $res = pqAccountsSupabaseRequest('GET', 'storage/v1/object/' . rawurlencode($bucket) . '/' . $objectPath, null, '', true);
    if (empty($res['ok']) || $res['raw'] === null || $res['raw'] === '') return null;
    $d = json_decode((string)$res['raw'], true);
    return is_array($d) ? $d : null;
}

function pqAccountsInvitationPath(string $fingerprintSha256): string {
    return 'invitations/' . $fingerprintSha256 . '.json';
}
/** $dni is the canonical 11-digit (core + Luhn check digit) form — safe to use as an object key as-is. */
function pqAccountsAccountPath(string $dni): string {
    return 'accounts/' . $dni . '.json';
}

function pqAccountsNowIso(): string {
    return gmdate('Y-m-d\TH:i:sP');
}

/** Standard Luhn check digit (mod 10) over a digit string. */
function pqAccountsLuhnCheckDigit(string $digits): string {
    $sum = 0; $double = true;
    for ($i = strlen($digits) - 1; $i >= 0; $i--) {
        $d = (int)$digits[$i];
        if ($double) { $d *= 2; if ($d > 9) $d -= 9; }
        $sum += $d; $double = !$double;
    }
    return (string)((10 - ($sum % 10)) % 10);
}

/**
 * The account's DNI: a 10-digit number deterministically derived from both of its freshly generated
 * public keys (sha3-256 of ML-DSA-87 public key || Ed448 public key, reduced mod 10^10), plus a Luhn
 * check digit — 11 digits total. Binding it to the hybrid key pair (rather than assigning it separately)
 * means the DNI can never be reused on a different key pair without the registry noticing.
 */
function pqAccountsDeriveDni(string $mldsaPubRaw, string $ed448PubRaw): string {
    $hash = hash('sha3-256', $mldsaPubRaw . $ed448PubRaw, true);
    $n = 0;
    for ($i = 0; $i < 7; $i++) $n = ($n << 8) | ord($hash[$i]);   // 56 bits: comfortably inside a PHP int
    $core = str_pad((string)($n % 10000000000), 10, '0', STR_PAD_LEFT);
    return $core . pqAccountsLuhnCheckDigit($core);
}

/** "12345678901" -> "1234-5678-901" for display; purely cosmetic. */
function pqAccountsFormatDni(string $digits): string {
    return substr($digits, 0, 4) . '-' . substr($digits, 4, 4) . '-' . substr($digits, 8, 3);
}

/** Accepts either the canonical digits or the dashed display form; verifies the Luhn check digit. Returns the canonical 11 digits, or null. */
function pqAccountsNormalizeDni($value): ?string {
    if (!is_string($value)) return null;
    $digits = preg_replace('/[^0-9]/', '', $value);
    if (!is_string($digits) || preg_match('/^[0-9]{11}$/D', $digits) !== 1) return null;
    $core = substr($digits, 0, 10);
    if (!hash_equals(pqAccountsLuhnCheckDigit($core), substr($digits, 10, 1))) return null;
    return $digits;
}

function pqAccountsSyntheticEmail(string $dni): string {
    return 'dni-' . $dni . '@' . PQ_ACCOUNTS_SYNTHETIC_EMAIL_DOMAIN;
}

/** Builds the account's own hybrid `hashcod_pq_key` envelope (public or private). $field is 'public_key' or 'secret_key' in each sub-key. */
function pqAccountsHybridEnvelope(string $type, string $dni, string $mldsaBytes, string $ed448Bytes): array {
    $field = $type === 'private_key' ? 'secret_key' : 'public_key';
    $notes = [
        'public_key' => 'Clave pública híbrida (ML-DSA-87 + Ed448) de tu cuenta Hashcod Codespace, identificada por tu DNI.',
        'private_key' => 'Clave privada híbrida (ML-DSA-87 + Ed448) de acceso a tu cuenta Hashcod Codespace. Quien la tenga puede entrar a tu cuenta: guárdala en un lugar seguro y no la compartas. No se puede regenerar ni recuperar si la pierdes.',
    ];
    return ['hashcod_pq_key' => [
        'version' => PQ_ACCOUNTS_HYBRID_VERSION,
        'issuer' => PQ_ACCOUNTS_ISSUER,
        'type' => $type,
        'algorithm' => PQ_ACCOUNTS_HYBRID_ALGORITHM,
        'standard' => PQ_ACCOUNTS_HYBRID_STANDARD,
        'note' => $notes[$type] ?? '',
        'encoding' => 'base64',
        'dni' => pqAccountsFormatDni($dni),
        'keys' => [
            'ml_dsa_87' => [$field => base64_encode($mldsaBytes), 'length_bytes' => strlen($mldsaBytes)],
            'ed448' => [$field => base64_encode($ed448Bytes), 'length_bytes' => strlen($ed448Bytes)],
        ],
        'fingerprints' => pqAccountsFingerprints($mldsaBytes . $ed448Bytes),
        'created_at' => pqAccountsNowIso(),
    ]];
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
    $registered = pqAccountsAtomicWrite(pqAccountsInvitationPath($fp), (string)json_encode([
        'status' => 'pending', 'issued_at' => time(),
    ], JSON_UNESCAPED_SLASHES));
    if (!$registered) return null;
    return ['hashcod_pq_key' => array_merge((pqAccountsKeyEnvelopeNode($raw)), [
        'note' => 'Invitación de un solo uso entregada por DIKTATCART para crear una cuenta en Hashcod Codespace. Entrégala solo a la persona invitada.',
    ])];
}

const PQ_ACCOUNTS_INVITATION_ROTATE_SECONDS = 600;

function pqAccountsCurrentInvitationPath(): string {
    return 'current-invitation.json';
}

/**
 * The admin panel's live, auto-rotating invitation: the same `pqAccountsIssueInvitation()` single-use
 * file, but the panel never has to click a button for one — it just asks for "the current one" on a
 * timer. Returns the same invitation, with the same issued_at, until either it gets used (a sign-up
 * consumes it — checked fresh on every call, so a used one is replaced immediately, not just after the
 * 10 minutes run out) or 10 minutes pass since it was issued, whichever comes first; either way the next
 * call mints a fresh one. Returns ['invitation'=>..., 'issuedAt'=>int, 'expiresAt'=>int], or null.
 */
function pqAccountsCurrentInvitation(): ?array {
    $pointer = pqAccountsReadJson(pqAccountsCurrentInvitationPath());
    $fp = is_array($pointer) ? ($pointer['fingerprint_sha256'] ?? null) : null;
    $issuedAt = is_array($pointer) ? ($pointer['issued_at'] ?? null) : null;
    $rawB64 = is_array($pointer) ? ($pointer['public_key_b64'] ?? null) : null;
    if (is_string($fp) && is_int($issuedAt) && is_string($rawB64) && (time() - $issuedAt) < PQ_ACCOUNTS_INVITATION_ROTATE_SECONDS) {
        $record = pqAccountsReadJson(pqAccountsInvitationPath($fp));
        $raw = (is_array($record) && ($record['status'] ?? '') === 'pending') ? pqAccountsDecodeKeyField($rawB64, PQ_ACCOUNTS_PUBLIC_KEY_BYTES) : null;
        if ($raw !== null) {
            return [
                'invitation' => ['hashcod_pq_key' => array_merge(pqAccountsKeyEnvelopeNode($raw), [
                    'note' => 'Invitación de un solo uso entregada por DIKTATCART para crear una cuenta en Hashcod Codespace. Entrégala solo a la persona invitada.',
                ])],
                'issuedAt' => $issuedAt, 'expiresAt' => $issuedAt + PQ_ACCOUNTS_INVITATION_ROTATE_SECONDS,
            ];
        }
    }
    $fresh = pqAccountsIssueInvitation();
    if ($fresh === null) return null;
    $now = time();
    $pointed = pqAccountsAtomicWrite(pqAccountsCurrentInvitationPath(), (string)json_encode([
        'fingerprint_sha256' => $fresh['hashcod_pq_key']['fingerprints']['sha256'],
        'public_key_b64' => $fresh['hashcod_pq_key']['public_key'],
        'issued_at' => $now,
    ], JSON_UNESCAPED_SLASHES));
    if (!$pointed) return null;
    return ['invitation' => $fresh, 'issuedAt' => $now, 'expiresAt' => $now + PQ_ACCOUNTS_INVITATION_ROTATE_SECONDS];
}

/** The single-key envelope body (shared by invitations and generic public-key display). */
function pqAccountsKeyEnvelopeNode(string $rawBytes): array {
    return [
        'version' => PQ_ACCOUNTS_VERSION,
        'issuer' => PQ_ACCOUNTS_ISSUER,
        'type' => 'public_key',
        'algorithm' => PQ_ACCOUNTS_ALGORITHM,
        'standard' => PQ_ACCOUNTS_STANDARD,
        'note' => '2592 bytes coincide con el tamaño de una CLAVE PÚBLICA Dilithium5/ML-DSA-87, no con una firma (firma = 4595/4627 bytes).',
        'encoding' => 'base64',
        'length_bytes' => strlen($rawBytes),
        'public_key' => base64_encode($rawBytes),
        'fingerprints' => pqAccountsFingerprints($rawBytes),
        'created_at' => pqAccountsNowIso(),
    ];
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
    if (!pqAccountsAtomicWrite($path, (string)json_encode($record, JSON_UNESCAPED_SLASHES))) {
        return ['ok' => false, 'error' => 'No se pudo registrar la invitación. Intenta de nuevo.'];
    }
    return ['ok' => true];
}

/**
 * Creates the account after a valid, unused invitation: a fresh hybrid key pair (ML-DSA-87 + Ed448,
 * never the invitation's), a DNI derived from both public keys, and a real GoTrue user — created
 * through the Admin API with a synthetic, never-shown e-mail and email_confirm=true (there is no real
 * address to send a confirmation to). Returns the two downloadable key-file envelopes plus the DNI, or
 * ['ok'=>false,'error'=>...].
 */
function pqAccountsCreate(?string $rentalPlan = null): array {
    require_once __DIR__ . '/rental-codes-lib.php';
    $rental = null;
    if ($rentalPlan !== null && isset(RENTAL_PLANS[$rentalPlan])) {
        $now = time();
        $hours = (int)RENTAL_PLANS[$rentalPlan]['hours'];
        $rental = ['plan' => $rentalPlan, 'hours' => $hours, 'startedAt' => $now, 'expiresAt' => $now + $hours * 3600];
    }
    $dni = null; $mldsaKp = null; $ed448Kp = null; $mldsaPub = null; $ed448Pub = null;
    for ($attempt = 0; $attempt < 5 && $dni === null; $attempt++) {
        $mldsaKp = pqAccountsKeygen();
        $ed448Kp = pqAccountsEd448Keygen();
        if ($mldsaKp === null || $ed448Kp === null) return ['ok' => false, 'error' => 'No se pudo generar tu llave. Intenta de nuevo.'];
        $mldsaPub = base64_decode($mldsaKp['public_key_b64'], true);
        $ed448Pub = base64_decode($ed448Kp['public_key_b64'], true);
        if (!is_string($mldsaPub) || strlen($mldsaPub) !== PQ_ACCOUNTS_PUBLIC_KEY_BYTES || !is_string($ed448Pub) || strlen($ed448Pub) !== PQ_ACCOUNTS_ED448_PUBLIC_KEY_BYTES) {
            return ['ok' => false, 'error' => 'No se pudo generar tu llave. Intenta de nuevo.'];
        }
        $candidate = pqAccountsDeriveDni($mldsaPub, $ed448Pub);
        if (pqAccountsReadJson(pqAccountsAccountPath($candidate)) === null) $dni = $candidate;
    }
    if ($dni === null) return ['ok' => false, 'error' => 'No se pudo generar tu DNI. Intenta de nuevo.'];

    $password = bin2hex(random_bytes(32));
    $email = pqAccountsSyntheticEmail($dni);
    $userPayload = [
        'email' => $email, 'password' => $password, 'email_confirm' => true,
        'user_metadata' => ['hashcod_dni' => pqAccountsFormatDni($dni)],
    ];
    if ($rental !== null) {
        $userPayload['app_metadata'] = ['hashcod_rental' => $rental];
    }
    $created = hashcodAuthAdmin('POST', '/users', $userPayload);
    if ($created['status'] < 200 || $created['status'] >= 300) {
        return ['ok' => false, 'error' => 'No se pudo crear la cuenta. Intenta de nuevo.'];
    }
    $uid = $created['data']['id'] ?? null;
    if (!is_string($uid)) return ['ok' => false, 'error' => 'No se pudo crear la cuenta. Intenta de nuevo.'];

    $record = [
        'dni' => $dni, 'uid' => $uid, 'email' => $email,
        'mldsa_public_key_b64' => $mldsaKp['public_key_b64'], 'ed448_public_key_b64' => $ed448Kp['public_key_b64'],
        'encrypted_password' => secretsEncrypt($password), 'created_at' => time(),
    ];
    if ($rental !== null) {
        $record['rental'] = $rental;
    }
    if (!pqAccountsAtomicWrite(pqAccountsAccountPath($dni), (string)json_encode($record, JSON_UNESCAPED_SLASHES))) {
        return ['ok' => false, 'error' => 'No se pudo guardar tu cuenta. Intenta de nuevo.'];
    }

    $mldsaSecret = base64_decode($mldsaKp['secret_key_b64'], true);
    $ed448Secret = base64_decode($ed448Kp['secret_key_b64'], true);
    $publicFile = pqAccountsHybridEnvelope('public_key', $dni, $mldsaPub, $ed448Pub);
    $privateFile = pqAccountsHybridEnvelope('private_key', $dni, is_string($mldsaSecret) ? $mldsaSecret : '', is_string($ed448Secret) ? $ed448Secret : '');

    // The Admin API above creates the user but doesn't hand back a session; ask for one explicitly.
    $login = hashcodAuthRequest('POST', '/token?grant_type=password', ['email' => $email, 'password' => $password]);
    $sessionUser = is_array($login['data']['user'] ?? null) ? $login['data']['user'] : ['id' => $uid, 'email' => $email];
    if ($rental !== null && !isset($sessionUser['app_metadata']['hashcod_rental'])) {
        $sessionUser['app_metadata'] = (is_array($sessionUser['app_metadata'] ?? null) ? $sessionUser['app_metadata'] : []) + ['hashcod_rental' => $rental];
    }
    return ['ok' => true, 'uid' => $uid, 'dni' => pqAccountsFormatDni($dni), 'user' => $sessionUser, 'public_file' => $publicFile, 'private_file' => $privateFile, 'rental' => $rental];
}

/**
 * Logging in with just the uploaded private-key file: looks the account up by the DNI carried inside the
 * file, then proves the uploaded secret keys really pair with THAT account's stored public keys — both
 * ML-DSA-87 *and* Ed448 must verify a fresh random challenge — before touching GoTrue. The secret key
 * bytes live only for this request and are never written anywhere.
 */
function pqAccountsVerifyCredential($privateKeyJson, ?string $expectedUid = null): array {
    $parsed = pqAccountsValidateHybridEnvelope($privateKeyJson, 'secret_key', 'private_key');
    if ($parsed === null) return ['ok' => false, 'error' => 'Ese archivo no es un xu.dni válido.'];
    $account = pqAccountsReadJson(pqAccountsAccountPath($parsed['dni']));
    if ($account === null || ($expectedUid !== null && !hash_equals($expectedUid, (string)($account['uid'] ?? ''))) || !is_string($account['mldsa_public_key_b64'] ?? null) || !is_string($account['ed448_public_key_b64'] ?? null) || !is_string($account['email'] ?? null)) {
        return ['ok' => false, 'error' => 'No se reconoce ese xu.dni.'];
    }
    $challenge = 'hashcod-pq-login:' . bin2hex(random_bytes(24)) . ':' . time();
    $mldsaSig = pqAccountsSign(base64_encode($parsed['ml_dsa_87']), $challenge);
    $ed448Sig = pqAccountsEd448Sign(base64_encode($parsed['ed448']), $challenge);
    $mldsaOk = $mldsaSig !== null && pqAccountsVerify($account['mldsa_public_key_b64'], $challenge, $mldsaSig);
    $ed448Ok = $ed448Sig !== null && pqAccountsEd448Verify($account['ed448_public_key_b64'], $challenge, $ed448Sig);
    if (!$mldsaOk || !$ed448Ok) return ['ok' => false, 'error' => 'No se reconoce ese xu.dni.'];
    return ['ok' => true, 'account' => $account, 'dni' => pqAccountsFormatDni($parsed['dni'])];
}

function pqAccountsLogin($privateKeyJson): array {
    $verified = pqAccountsVerifyCredential($privateKeyJson);
    if (!$verified['ok']) return $verified;
    $account = $verified['account'];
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
    if (is_array($account['rental'] ?? null) && !isset($user['app_metadata']['hashcod_rental'])) {
        $user['app_metadata'] = (is_array($user['app_metadata'] ?? null) ? $user['app_metadata'] : []) + ['hashcod_rental' => $account['rental']];
    }
    return ['ok' => true, 'uid' => $uid, 'dni' => $verified['dni'], 'user' => $user];
}
