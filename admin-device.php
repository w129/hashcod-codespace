<?php
declare(strict_types=1);

require_once __DIR__ . '/desktop-runtime.php';
require_once __DIR__ . '/secrets.php';
require_once __DIR__ . '/shared-state.php';
require_once __DIR__ . '/admin-key-lib.php';
require_once __DIR__ . '/admin-passkey-lib.php';   // second proof (passkey), per-action proof, hash-chained audit log

const ADMIN_DEVICE_RP = 'hashcodcodespace.dev';
const ADMIN_DEVICE_ORIGIN = 'https://' . ADMIN_DEVICE_RP;
const ADMIN_DEVICE_NETWORK = '38.196.115.0/24';
/** How long the administrative session lasts after the entry (signed ticket, server session and what the client is told). */
const ADMIN_SESSION_TTL = 86400;   // 24 h (owner request)

// Registered CodeKey notebook. The server never executes notebook code: it parses
// the JSON, canonicalizes the marked CodeKey cell and compares the three fingerprints.
const ADMIN_CODEKEY_FILENAME = 'OnIPFeJKssih4mbNLCYXnct6a1L_q84po-KVfKPZInHYbhNJ8OR2n3M2zFJ2zZeK9bqkcmilS1li-3DrTsaUIg.ipynb';
const ADMIN_CODEKEY_FORMAT = 'HASHCOD-CODEKEY-IPYNB-1';
const ADMIN_CODEKEY_SCHEME = 'HASHCOD-DUAL-FINGERPRINT-1';
const ADMIN_CODEKEY_FINGERPRINT = 'CODEKEY1:8ccbe307c4199695282e0de07a7a474537d99edf915e71bba5f4f88c6ecff94d';
const ADMIN_JUPYTER_FINGERPRINT = 'JUPYTER1:d185f92f42837d6a3dbea6dc3bf2a26a348e2df7aa8cdadeb9acf3b2a88c9c56';
const ADMIN_COMBINED_FINGERPRINT = 'HASHCOD1:d02c7f85eccb0e8eb63f26bda3bc82fb86a6f6e80b98c2b35ff982e07c215b5b';

function adminClientIp(array $server): string {
    if (hashcodDesktopBridgeValid()) return '127.0.0.1';
    if (($server['REMOTE_ADDR'] ?? '') !== '127.0.0.1') return '';

    // Railway path: Caddy creates this private hop header from Railway's
    // edge-provided X-Real-IP. Never trust raw browser X-Real-IP/XFF here.
    if (trim((string)getenv('RAILWAY_ENVIRONMENT_ID')) !== '') {
        $ip = trim((string)($server['HTTP_X_L8_RAILWAY_REAL_IP'] ?? ''));
        return filter_var($ip, FILTER_VALIDATE_IP) ? $ip : '';
    }

    // Legacy Render path retained only for rollback compatibility.
    if (getenv('RENDER') !== 'true') return '';
    $ip = trim((string)($server['HTTP_X_L8_RENDER_CF_IP'] ?? ''));
    return filter_var($ip, FILTER_VALIDATE_IP) ? $ip : '';
}

function adminIpAllowed(string $ip): bool {
    if (hashcodDesktopBridgeValid()) return true;
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) return false;
    return substr(inet_pton($ip), 0, 3) === substr(inet_pton(explode('/', ADMIN_DEVICE_NETWORK)[0]), 0, 3);
}

function adminSameOrigin(array $server): bool {
    if (hashcodDesktopBridgeValid()) return true;
    if (($server['HTTP_HOST'] ?? '') !== ADMIN_DEVICE_RP) return false;
    if (isset($server['HTTP_ORIGIN'])) return $server['HTTP_ORIGIN'] === ADMIN_DEVICE_ORIGIN;
    return ($server['REQUEST_METHOD'] ?? '') === 'GET' && ($server['HTTP_SEC_FETCH_SITE'] ?? '') === 'same-origin';
}

function adminJson(int $status, array $body): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('Vary: Cookie');
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function adminSession(): void {
    if (session_status() === PHP_SESSION_ACTIVE) return;
    $dir = __DIR__ . '/data_storage/admin-sessions';
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        adminJson(503, ['ok'=>false, 'error'=>'Almacenamiento administrativo no disponible']);
    }
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    ini_set('session.gc_maxlifetime', (string)(ADMIN_SESSION_TTL + 300));
    // Con REDIS_URL la sesión administrativa vale en todas las instancias; si no, archivos locales como siempre.
    if (!sharedStateUseSessions(ADMIN_SESSION_TTL + 300)) session_save_path($dir);

    $desktop = hashcodDesktopEnabled();
    session_name($desktop ? 'hashcod_desktop_admin' : '__Host-hashcod_admin');
    session_set_cookie_params([
        'lifetime'=>0,
        'path'=>'/',
        'secure'=>!$desktop,
        'httponly'=>true,
        'samesite'=>'Strict'
    ]);
    if (!session_start()) adminJson(503, ['ok'=>false, 'error'=>'Sesión administrativa no disponible']);
}

function adminCredentialDigest(): string {
    return hash('sha256', ADMIN_COMBINED_FINGERPRINT);
}

function adminBase64UrlEncode(string $raw): string {
    return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
}

function adminBase64UrlDecode(string $encoded): string {
    $encoded = strtr($encoded, '-_', '+/');
    $pad = strlen($encoded) % 4;
    if ($pad !== 0) $encoded .= str_repeat('=', 4 - $pad);
    $decoded = base64_decode($encoded, true);
    return is_string($decoded) ? $decoded : '';
}

function adminTicketSigningKey(): string {
    foreach (['L8_AUTH_PEPPER', 'L8_VAULT_MASTER_KEY', 'SUPABASE_SECRET_KEY'] as $name) {
        $raw = trim((string)secretGet($name, ''));
        if ($raw !== '') {
            return hash_hmac('sha256', 'hashcod|admin-codekey-ticket|v1', $raw, true);
        }
    }
    return '';
}

function adminIssueTicket(string $ip, int $ttl = ADMIN_SESSION_TTL, string $via = 'codekey'): string {
    $key = adminTicketSigningKey();
    if ($key === '' || $ip === '') return '';

    $payload = [
        'v'=>1,
        'ip'=>$ip,
        'net'=>ADMIN_DEVICE_NETWORK,
        'cred'=>adminCredentialDigest(),
        'via'=>$via,   // codekey | key | dual (key + passkey)
        'exp'=>time() + max(60, min(ADMIN_SESSION_TTL, $ttl)),
        'nonce'=>bin2hex(random_bytes(12)),
    ];
    $json = json_encode($payload, JSON_UNESCAPED_SLASHES);
    if (!is_string($json) || $json === '') return '';

    $encoded = adminBase64UrlEncode($json);
    $sig = hash_hmac('sha256', $encoded, $key);
    return $encoded . '.' . $sig;
}

/** The verified payload of a ticket for this address, or null. */
function adminTicketPayload(string $ticket, string $ip): ?array {
    if ($ticket === '' || $ip === '' || strpos($ticket, '.') === false) return null;
    $key = adminTicketSigningKey();
    if ($key === '') return null;

    [$encoded, $sig] = explode('.', $ticket, 2);
    if ($encoded === '' || !preg_match('/^[a-f0-9]{64}$/', $sig)) return null;
    $expected = hash_hmac('sha256', $encoded, $key);
    if (!hash_equals($expected, $sig)) return null;

    $json = adminBase64UrlDecode($encoded);
    if ($json === '') return null;
    $payload = json_decode($json, true);
    if (!is_array($payload)) return null;

    return (int)($payload['v'] ?? 0) === 1
        && (int)($payload['exp'] ?? 0) > time()
        && hash_equals($ip, (string)($payload['ip'] ?? ''))
        && hash_equals(ADMIN_DEVICE_NETWORK, (string)($payload['net'] ?? ''))
        && hash_equals(adminCredentialDigest(), (string)($payload['cred'] ?? '')) ? $payload : null;
}

/** With a passkey enrolled, only a session opened with BOTH proofs (key + passkey) counts. */
function adminViaAccepted(string $via): bool {
    return !adminDualArmed() || $via === 'dual';
}

function adminTicketValid(string $ticket, string $ip): bool {
    $payload = adminTicketPayload($ticket, $ip);
    return $payload !== null && adminViaAccepted((string)($payload['via'] ?? 'codekey'));
}

/** How the current administrative session was opened ('' when there is none): codekey | key | dual. */
function adminCurrentVia(): string {
    $ip = adminClientIp($_SERVER);
    if (!adminIpAllowed($ip)) return '';
    $payload = adminTicketPayload(adminTicketFromRequest(), $ip);
    if ($payload !== null) return (string)($payload['via'] ?? 'codekey');
    adminSession();
    return ($_SESSION['admin_until'] ?? 0) > time() && hash_equals((string)($_SESSION['admin_ip'] ?? $ip), $ip) ? (string)($_SESSION['admin_via'] ?? 'codekey') : '';
}

function adminSetTicketCookie(string $ticket, int $ttl = ADMIN_SESSION_TTL): void {
    if (headers_sent()) return;
    $name = hashcodDesktopEnabled() ? 'hashcod_desktop_admin_ticket' : '__Host-hashcod_admin_ticket';
    if ($ticket === '') {
        setcookie($name, '', [
            'expires'=>time() - 3600,
            'path'=>'/',
            'secure'=>!hashcodDesktopEnabled(),
            'httponly'=>true,
            'samesite'=>'Strict',
        ]);
        return;
    }
    setcookie($name, $ticket, [
        'expires'=>time() + max(60, min(ADMIN_SESSION_TTL, $ttl)),
        'path'=>'/',
        'secure'=>!hashcodDesktopEnabled(),
        'httponly'=>true,
        'samesite'=>'Strict',
    ]);
}

function adminTicketFromRequest(): string {
    $name = hashcodDesktopEnabled() ? 'hashcod_desktop_admin_ticket' : '__Host-hashcod_admin_ticket';
    return trim((string)($_COOKIE[$name] ?? ''));
}

// Network + signed ticket (or the server session) — without the same-origin test, so a top-level page navigation can use it.
function adminCredentialAuthorized(): bool {
    if (hashcodDesktopBridgeValid()) return true;
    $ip = adminClientIp($_SERVER);
    if (!adminIpAllowed($ip)) return false;

    $ticket = adminTicketFromRequest();
    if ($ticket !== '' && adminTicketValid($ticket, $ip)) return true;

    adminSession();
    return ($_SESSION['admin_until'] ?? 0) > time()
        && ($_SESSION['admin_network'] ?? '') === ADMIN_DEVICE_NETWORK
        && hash_equals(adminCredentialDigest(), (string)($_SESSION['admin_credential'] ?? ''))
        && hash_equals((string)($_SESSION['admin_ip'] ?? $ip), $ip)   // the session belongs to the address that opened it, like the ticket
        && adminViaAccepted((string)($_SESSION['admin_via'] ?? 'codekey'));
}

function adminAuthorized(): bool {
    if (hashcodDesktopBridgeValid()) return true;
    if (!adminIpAllowed(adminClientIp($_SERVER)) || !adminSameOrigin($_SERVER)) return false;
    return adminCredentialAuthorized();
}

function adminRequire(): void {
    if (!adminAuthorized()) {
        adminJson(403, ['ok'=>false, 'error'=>'Acceso administrativo restringido: usa la IP autorizada y la CodeKey Jupyter registrada.']);
    }
}

function adminProtectedPath(string $path): bool {
    return str_starts_with($path, '/api/admin/') || in_array($path, [
        '/api/auth/dilithium-active-key', '/api/auth/list-accounts',
        '/api/auth/suspend-account', '/api/auth/reactivate-account', '/api/auth/delete-account', '/api/auth/delete'
    ], true);
}

function adminNormalizeCode(string $code): string {
    return trim(str_replace(["\r\n", "\r"], "\n", $code));
}

function adminSortJson($value) {
    if (!is_array($value)) return $value;
    if (array_is_list($value)) {
        return array_map('adminSortJson', $value);
    }
    ksort($value, SORT_STRING);
    foreach ($value as $key => $item) $value[$key] = adminSortJson($item);
    return $value;
}

function adminCanonicalJson(array $value): string {
    $json = json_encode(adminSortJson($value), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (!is_string($json)) throw new RuntimeException('No se pudo canonicalizar el notebook');
    return $json;
}

function adminCodeKeyFilenameAllowed(string $filename): bool {
    if (hash_equals(ADMIN_CODEKEY_FILENAME, $filename)) return true;
    $dot = strrpos(ADMIN_CODEKEY_FILENAME, '.ipynb');
    if ($dot === false) return false;
    $stem = substr(ADMIN_CODEKEY_FILENAME, 0, $dot);
    return preg_match('/^' . preg_quote($stem, '/') . '\\s*\\(\\d+\\)\\.ipynb$/', $filename) === 1;
}

function adminVerifyCodeKeyNotebook(string $filename, string $rawNotebook): bool {
    if (!adminCodeKeyFilenameAllowed($filename)) return false;
    if ($rawNotebook === '' || strlen($rawNotebook) > 131072) return false;

    try {
        $notebook = json_decode($rawNotebook, true, 64, JSON_THROW_ON_ERROR);
    } catch (Throwable $e) {
        return false;
    }
    if (!is_array($notebook) || ($notebook['nbformat'] ?? null) !== 4 || ($notebook['nbformat_minor'] ?? null) !== 5) return false;

    $meta = $notebook['metadata']['hashcod'] ?? null;
    if (!is_array($meta)
        || ($meta['format'] ?? '') !== ADMIN_CODEKEY_FORMAT
        || ($meta['fingerprint_scheme'] ?? '') !== ADMIN_CODEKEY_SCHEME
        || ($meta['access'] ?? '') !== 'ADMIN'
        || ($meta['scope'] ?? '') !== 'PRIVATE'
        || (string)($meta['version'] ?? '') !== '1'
        || !hash_equals(ADMIN_CODEKEY_FINGERPRINT, (string)($meta['codekey_fingerprint'] ?? ''))
        || !hash_equals(ADMIN_JUPYTER_FINGERPRINT, (string)($meta['jupyter_fingerprint'] ?? ''))
        || !hash_equals(ADMIN_COMBINED_FINGERPRINT, (string)($meta['combined_fingerprint'] ?? ''))) {
        return false;
    }

    $keyCells = [];
    foreach (($notebook['cells'] ?? []) as $cell) {
        if (!is_array($cell)) continue;
        if (($cell['cell_type'] ?? '') === 'code' && (($cell['metadata']['hashcod_codekey'] ?? false) === true)) {
            $keyCells[] = $cell;
        }
    }
    if (count($keyCells) !== 1) return false;

    $source = $keyCells[0]['source'] ?? null;
    if (!is_array($source) || count($source) === 0) return false;
    foreach ($source as $line) if (!is_string($line)) return false;

    $normalized = adminNormalizeCode(implode('', $source));
    $codekey = 'CODEKEY1:' . hash('sha256', $normalized);
    if (!hash_equals(ADMIN_CODEKEY_FINGERPRINT, $codekey)) return false;

    $canonicalSource = array_map(static fn(string $line): string => $line . "\n", explode("\n", $normalized));
    $canonical = [
        'nbformat'=>4,
        'nbformat_minor'=>5,
        'cells'=>[[
            'cell_type'=>'code',
            'metadata'=>['hashcod_codekey'=>true],
            'source'=>$canonicalSource
        ]]
    ];
    $jupyter = 'JUPYTER1:' . hash('sha256', adminCanonicalJson($canonical));
    if (!hash_equals(ADMIN_JUPYTER_FINGERPRINT, $jupyter)) return false;

    $combinedMaterial = ADMIN_CODEKEY_SCHEME . '|' . $codekey . '|' . $jupyter;
    $combined = 'HASHCOD1:' . hash('sha256', $combinedMaterial);
    return hash_equals(ADMIN_COMBINED_FINGERPRINT, $combined);
}

// Opens the administrative session and the signed ticket (shared by the CodeKey and by the administrator key).
function adminGrantAccess(string $via = 'codekey'): never {
    session_regenerate_id(true);
    $_SESSION['admin_until'] = time() + ADMIN_SESSION_TTL;
    $_SESSION['admin_via'] = $via;
    $_SESSION['admin_ip'] = adminClientIp($_SERVER);
    $_SESSION['admin_network'] = ADMIN_DEVICE_NETWORK;
    $_SESSION['admin_credential'] = adminCredentialDigest();

    // Also issue a signed HttpOnly authorization ticket. This is deliberately
    // stateless so authorization survives Render worker/process
    // changes between /verify, /status and the protected table request.
    $ticket = adminIssueTicket(adminClientIp($_SERVER), ADMIN_SESSION_TTL, $via);
    if ($ticket !== '') adminSetTicketCookie($ticket, ADMIN_SESSION_TTL);
    adminHalfClear();
    adminAuditAppend('entry', ['via' => $via]);

    // Flush the filesystem session before the browser immediately performs
    // the status/table follow-up request.
    if (session_status() === PHP_SESSION_ACTIVE) session_write_close();

    adminJson(200, [
        'ok'=>true,
        'authenticated'=>true,
        'expiresIn'=>ADMIN_SESSION_TTL,
        'via'=>$via,
        'dual'=>adminDualArmed(),
        'authMode'=>$ticket !== '' ? 'codekey-jupyter-ticket' : 'codekey-jupyter-session'
    ]);
}

function adminDeviceApi(string $path): void {
    if (!str_starts_with($path, '/api/admin-device/')) return;
    if (!adminSameOrigin($_SERVER)) adminJson(403, ['ok'=>false, 'error'=>'Origen no autorizado']);

    $desktop = hashcodDesktopBridgeValid();
    $allowed = adminIpAllowed(adminClientIp($_SERVER));

    if ($path === '/api/admin-device/status' && ($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') {
        adminJson(200, [
            'ok'=>true,
            'ipAllowed'=>$allowed,
            'detectedIp'=>adminClientIp($_SERVER),
            'authenticated'=>$desktop || ($allowed && adminAuthorized()),
            'desktop'=>$desktop,
            'authMode'=>$desktop ? 'desktop-loopback-bridge' : 'codekey-jupyter',
            // the key entry is only offered on the authorized network
            'keyEntry'=>$allowed && !$desktop && adminKeyAvailable(),
            // with a passkey enrolled the key alone no longer opens the admin: both proofs are required
            'dual'=>$allowed && !$desktop && adminDualArmed(),
            'passkeyPending'=>$allowed && !$desktop && adminDualArmed() && adminHalfValid(adminClientIp($_SERVER)) !== null
        ]);
    }

    if (!$allowed) {
        adminJson(403, ['ok'=>false, 'error'=>'Estas herramientas requieren la red ' . ADMIN_DEVICE_NETWORK . ' y la CodeKey Jupyter registrada.']);
    }
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') adminJson(405, ['ok'=>false, 'error'=>'Método no permitido']);

    if ($desktop && in_array($path, ['/api/admin-device/verify', '/api/admin-device/authorize'], true)) {
        adminJson(200, ['ok'=>true, 'authenticated'=>true, 'desktop'=>true, 'expiresIn'=>0]);
    }
    if ($desktop && $path === '/api/admin-device/logout') {
        adminJson(200, ['ok'=>true, 'authenticated'=>true, 'desktop'=>true]);
    }

    adminSession();

    if ($path === '/api/admin-device/challenge') {
        adminJson(410, ['ok'=>false, 'error'=>'Windows Hello fue reemplazado por la CodeKey Jupyter.']);
    }

    if ($path === '/api/admin-device/verify') {
        if (($_SESSION['last_codekey_verify'] ?? 0) > time() - 2) {
            adminJson(429, ['ok'=>false, 'error'=>'Espera un momento antes de reintentar.']);
        }
        $_SESSION['last_codekey_verify'] = time();
        unset($_SESSION['admin_until'], $_SESSION['admin_credential']);

        $raw = file_get_contents('php://input', false, null, 0, 196609);
        $input = is_string($raw) && strlen($raw) <= 196608 ? json_decode($raw, true) : null;
        $filename = is_array($input) ? (string)($input['filename'] ?? '') : '';
        $notebook = is_array($input) ? (string)($input['notebook'] ?? '') : '';

        if (adminDualArmed()) {
            adminAuditAppend('codekey-refused');
            adminJson(403, ['ok'=>false, 'code'=>'dual_required', 'error'=>'La CodeKey ya no abre la administración: entra con tu clave de administrador y tu llave de hardware.']);
        }
        if (!adminVerifyCodeKeyNotebook($filename, $notebook)) {
            adminJson(403, ['ok'=>false, 'error'=>'CodeKey rechazada: CODEKEY1, JUPYTER1 o HASHCOD1 no coincide con el archivo registrado.']);
        }

        adminGrantAccess();
    }

    if ($path === '/api/admin-device/key-challenge' || $path === '/api/admin-device/key') {
        if (!adminKeyAvailable()) adminJson(404, ['ok'=>false, 'error'=>'Ruta no encontrada']);
        $ip = adminClientIp($_SERVER);
        if ($ip === '') adminJson(403, ['ok'=>false, 'error'=>'Red no autorizada.']);
        if (adminKeyLocked($ip)) adminJson(429, ['ok'=>false, 'error'=>'Demasiados intentos. Espera 15 minutos.']);
        if ($path === '/api/admin-device/key-challenge') {
            adminJson(200, ['ok'=>true] + adminKeyIssueChallenge($ip));
        }
        if (($_SESSION['last_admin_key'] ?? 0) > time() - 1) adminJson(429, ['ok'=>false, 'error'=>'Espera un momento antes de reintentar.']);
        $_SESSION['last_admin_key'] = time();
        $raw = file_get_contents('php://input', false, null, 0, ADMIN_KEY_MAX_BYTES + 1);
        if (!is_string($raw) || strlen($raw) > ADMIN_KEY_MAX_BYTES) adminJson(413, ['ok'=>false, 'error'=>'Respuesta demasiado larga.']);
        $input = json_decode($raw, true);
        $token = is_array($input) && is_string($input['token'] ?? null) ? $input['token'] : '';
        $signature = is_array($input) && is_string($input['signature'] ?? null) ? $input['signature'] : '';
        if (adminKeyCheck($token, $signature, $ip) !== '') {
            adminKeyRecord($ip, false);
            adminAuditAppend('key-refused');
            // One generic message: never say whether the challenge, the replay check or the signature failed.
            adminJson(403, ['ok'=>false, 'error'=>'Firma no válida. Pide un reto nuevo e inténtalo otra vez.']);
        }
        adminKeyRecord($ip, true);
        unset($_SESSION['admin_until'], $_SESSION['admin_credential'], $_SESSION['admin_via']);
        if (adminDualArmed()) {
            // First proof accepted. Nothing opens yet: the passkey must answer within 3 minutes, from this same address.
            adminSetTicketCookie('', 0);
            adminHalfIssue($ip);
            adminAuditAppend('key-accepted', ['next' => 'passkey']);
            adminJson(200, ['ok'=>true, 'authenticated'=>false, 'passkeyRequired'=>true, 'expiresIn'=>ADMIN_PASSKEY_HALF_TTL]);
        }
        adminGrantAccess('key');
    }

    adminPasskeyApi($path);

    if ($path === '/api/admin-device/authorize') { adminRequire(); adminJson(200, ['ok'=>true]); }
    if ($path === '/api/admin-device/logout') {
        adminSetTicketCookie('', 0);
        foreach (ADMIN_GRANT_ACTIONS as $grant) setcookie(adminGrantCookieName($grant), '', ['expires' => time() - 3600, 'path' => '/', 'secure' => !hashcodDesktopEnabled(), 'httponly' => true, 'samesite' => 'Strict']);
        $_SESSION = [];
        session_destroy();
        adminJson(200, ['ok'=>true]);
    }
    adminJson(404, ['ok'=>false, 'error'=>'Ruta no encontrada']);
}

/** Body of a small JSON POST (≤ 24 KiB) or an empty array. */
function adminPasskeyInput(): array {
    $raw = file_get_contents('php://input', false, null, 0, 24577);
    $in = is_string($raw) && strlen($raw) <= 24576 ? json_decode($raw, true) : null;
    return is_array($in) ? $in : [];
}

function adminPasskeyField(array $in, string $name): string {
    return is_string($in[$name] ?? null) ? adminBase64UrlDecode($in[$name]) : '';
}

/**
 * Passkey routes under /api/admin-device/ (POST, authorized network, same origin; called from adminDeviceApi):
 *   passkey-challenge, passkey            second proof of the entry (needs the 3-minute half cookie the key step issued)
 *   passkey-register-options, -register   enroll a passkey (session opened with the key, or with both proofs)
 *   passkeys, passkey-remove              list / remove (removal needs its own action proof)
 *   action-challenge, action              per-action proof → single-use X-Hashcod-Admin-Action token
 *   audit                                 the hash chain: verification result and the latest entries
 */
function adminPasskeyApi(string $path): void {
    $route = substr($path, strlen('/api/admin-device/'));
    if (!in_array($route, ['passkey-challenge', 'passkey', 'passkey-register-options', 'passkey-register', 'passkeys', 'passkey-remove', 'action-challenge', 'action', 'audit'], true)) return;
    $ip = adminClientIp($_SERVER);
    if ($ip === '' || adminPasskeyKey('x') === '') adminJson(503, ['ok'=>false, 'error'=>'La entrada con llave de hardware no está disponible en este servidor.']);
    $in = adminPasskeyInput();
    $ids = static fn(): array => array_map(fn($r) => $r['id'], adminPasskeyAll());
    $assertion = static fn(string $purpose): array => adminPasskeyAssert($purpose, is_string($in['token'] ?? null) ? $in['token'] : '', is_string($in['id'] ?? null) ? $in['id'] : '',
        adminPasskeyField($in, 'clientDataJSON'), adminPasskeyField($in, 'authenticatorData'), adminPasskeyField($in, 'signature'), $ip);

    if ($route === 'passkey-challenge') {
        if (!adminDualArmed() || adminHalfValid($ip) === null) adminJson(403, ['ok'=>false, 'error'=>'Primero firma el reto con tu clave de administrador.']);
        adminJson(200, ['ok'=>true, 'allowCredentials'=>$ids()] + adminPasskeyChallenge('entry', $ip));
    }
    if ($route === 'passkey') {
        if (!adminDualArmed() || adminHalfValid($ip) === null) adminJson(403, ['ok'=>false, 'error'=>'Primero firma el reto con tu clave de administrador.']);
        if (adminKeyLocked($ip)) adminJson(429, ['ok'=>false, 'error'=>'Demasiados intentos. Espera 15 minutos.']);
        $result = $assertion('entry');
        if (!$result['ok']) {
            adminKeyRecord($ip, false);
            adminAuditAppend('passkey-refused', ['reason' => $result['reason']]);
            adminJson(403, ['ok'=>false, 'error'=>'La llave de hardware no fue aceptada. Pide un reto nuevo e inténtalo otra vez.']);
        }
        adminKeyRecord($ip, true);
        adminGrantAccess('dual');
    }

    // Everything below needs an open administrative session.
    adminRequire();
    $via = adminCurrentVia();
    if ($route === 'passkeys') {
        adminJson(200, ['ok'=>true, 'dual'=>adminDualArmed(), 'disabled'=>adminDualDisabled(), 'via'=>$via, 'max'=>ADMIN_PASSKEY_MAX,
            'passkeys'=>array_map(fn($r) => ['id'=>$r['id'], 'label'=>$r['label'], 'createdAt'=>(int)$r['created_at'], 'lastUsedAt'=>(int)$r['last_used_at']], adminPasskeyAll())]);
    }
    if ($route === 'audit') {
        adminJson(200, ['ok'=>true, 'chain'=>adminAuditVerify(), 'entries'=>adminAuditTail(50)]);
    }
    if ($route === 'passkey-register-options' || $route === 'passkey-register') {
        // Only someone who proved the administrator key in this session may enroll a passkey (the CodeKey file is not enough).
        if (!in_array($via, ['key', 'dual'], true)) adminJson(403, ['ok'=>false, 'error'=>'Entra con tu clave de administrador para registrar una llave de hardware.']);
        if ($route === 'passkey-register-options') {
            adminJson(200, ['ok'=>true, 'excludeCredentials'=>$ids(), 'user'=>['id'=>adminBase64UrlEncode(hash('sha256', 'hashcod-admin', true)), 'name'=>'admin@' . ADMIN_DEVICE_RP, 'displayName'=>'Administrador Hashcod'],
                'rp'=>['id'=>adminPasskeyRpId(), 'name'=>'Hashcod Codespace · Administración']] + adminPasskeyChallenge('register', $ip));
        }
        $reason = adminPasskeyRegister(is_string($in['token'] ?? null) ? $in['token'] : '', adminPasskeyField($in, 'clientDataJSON'), adminPasskeyField($in, 'attestationObject'), is_string($in['label'] ?? null) ? $in['label'] : '', $ip);
        if ($reason !== '') {
            $messages = ['limit'=>'Ya hay ' . ADMIN_PASSKEY_MAX . ' llaves registradas. Quita una antes de añadir otra.', 'exists'=>'Esa llave ya está registrada.',
                'authenticator'=>'Esa llave no sirve: hace falta una con verificación de usuario (huella, rostro o PIN) y firma ES256.'];
            adminJson(400, ['ok'=>false, 'error'=>$messages[$reason] ?? 'No se pudo registrar la llave. Pide un reto nuevo e inténtalo otra vez.']);
        }
        // From now on both proofs are required. This session was opened with the key only, so it ends here: enter again with both.
        if ($via !== 'dual') { adminSetTicketCookie('', 0); adminSession(); $_SESSION = []; }
        adminJson(200, ['ok'=>true, 'dual'=>true, 'reenter'=>$via !== 'dual']);
    }
    if ($route === 'passkey-remove') {
        $id = is_string($in['id'] ?? null) ? $in['id'] : '';
        adminRequireAction('passkey-remove', $id);
        $st = adminPasskeyDb()->prepare('DELETE FROM admin_passkeys WHERE id = ?');
        $st->execute([$id]);
        if ($st->rowCount() < 1) adminJson(404, ['ok'=>false, 'error'=>'Esa llave no existe.']);
        adminAuditAppend('passkey-remove', ['id' => substr($id, 0, 12)]);
        adminJson(200, ['ok'=>true]);
    }
    if ($route === 'action-challenge' || $route === 'action') {
        if (!adminDualArmed()) adminJson(200, ['ok'=>true, 'required'=>false]);
        if ($route === 'action-challenge') {
            $action = is_string($in['action'] ?? null) ? $in['action'] : '';
            $target = adminActionTarget($in['target'] ?? null);
            if (!in_array($action, ADMIN_ACTIONS, true) || $target === '') adminJson(400, ['ok'=>false, 'error'=>'Acción no válida.']);
            adminJson(200, ['ok'=>true, 'required'=>true, 'allowCredentials'=>$ids()] + adminPasskeyChallenge('action', $ip, ['a'=>$action, 't'=>$target]));
        }
        $result = $assertion('action');
        if (!$result['ok']) {
            adminAuditAppend('action-passkey-refused', ['reason' => $result['reason']]);
            adminJson(403, ['ok'=>false, 'error'=>'La llave de hardware no fue aceptada para esta acción.']);
        }
        $granted = adminGrantIssue((string)$result['bind']['a'], $ip);   // only for ADMIN_GRANT_ACTIONS: no more prompts this session
        adminJson(200, ['ok'=>true, 'required'=>true, 'action'=>$result['bind']['a'], 'actionToken'=>adminActionToken((string)$result['bind']['a'], (string)$result['bind']['t'], $ip), 'expiresIn'=>ADMIN_ACTION_TTL]
            + ($granted ? ['grantedUntil'=>$granted] : []));
    }
}
