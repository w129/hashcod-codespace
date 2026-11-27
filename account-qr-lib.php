<?php
declare(strict_types=1);
/**
 * QR de cuenta (docs/ACCOUNT_QR.md): la tarjeta bajo el panel del puntero muestra un QR que abre /validar y, debajo, un código
 * de 8 caracteres. Los dos cambian cada 2 minutos.
 *
 * - El QR lleva un token cifrado y autenticado (AES-256-GCM, clave HKDF-SHA256 del secreto del servidor, datos asociados con el
 *   host y el propósito): quien lo lee no ve de qué cuenta es; solo el servidor lo abre.
 * - El código es HMAC-SHA256(uid | ventana) en Base32 Crockford: la persona lo compara con el de la página de validación.
 * - Al escanear, /validar cambia el token (vale en su ventana y la anterior: hasta 4 minutos) por un ticket cifrado de 10 minutos,
 *   el tiempo de iniciar sesión con el xu.dni. Con la sesión de la MISMA cuenta, el servidor dice si es una cuenta registrada
 *   con Hashcod Pro (no de prueba).
 * Nada de esto se guarda: ni tokens, ni tickets, ni códigos.
 */
require_once __DIR__ . '/mldsa-access.php';

const ACCOUNT_QR_STEP = 120;          // el QR y el código cambian cada 2 minutos
const ACCOUNT_QR_TICKET_TTL = 600;    // tiempo para iniciar sesión después de escanear
const ACCOUNT_QR_CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function accountQrKey(string $purpose): string {
    return hash_hkdf('sha256', mldsaAccessSecret(), 32, 'hashcod-account-qr-v1:' . $purpose);
}
function accountQrWindow(?int $now = null): int { return intdiv($now ?? time(), ACCOUNT_QR_STEP); }
function accountQrB64(string $raw): string { return rtrim(strtr(base64_encode($raw), '+/', '-_'), '='); }
function accountQrB64d(string $text): ?string {
    if ($text === '' || strlen($text) > 600 || preg_match('/^[A-Za-z0-9_-]+$/D', $text) !== 1) return null;
    $raw = base64_decode(strtr($text, '-_', '+/') . str_repeat('=', (4 - strlen($text) % 4) % 4), true);
    return $raw === false ? null : $raw;
}

/** uid (texto) ↔ 16 bytes: el token va empaquetado en binario para que el QR tenga pocos módulos y se lea bien en pequeño. */
function accountQrUidBin(string $uid): ?string {
    $hex = str_replace('-', '', strtolower($uid));
    return preg_match('/^[0-9a-f]{32}$/D', $hex) === 1 ? hex2bin($hex) : null;
}
function accountQrUidText(string $bin): string {
    $h = bin2hex($bin);
    return substr($h, 0, 8) . '-' . substr($h, 8, 4) . '-' . substr($h, 12, 4) . '-' . substr($h, 16, 4) . '-' . substr($h, 20);
}

/** Cifra y autentica (AES-256-GCM): nonce(12) ‖ cifrado(uid 16 B ‖ ventana 4 B [‖ caducidad 4 B]) ‖ etiqueta(16), en Base64url. */
function accountQrSeal(array $data, string $purpose): string {
    $uid = accountQrUidBin((string)($data['uid'] ?? ''));
    if ($uid === null) throw new RuntimeException('Cuenta no válida para el QR.');
    $plain = $uid . pack('N', (int)$data['w']) . (isset($data['exp']) ? pack('N', (int)$data['exp']) : '');
    $nonce = random_bytes(12); $tag = '';
    $cipher = openssl_encrypt($plain, 'aes-256-gcm', accountQrKey($purpose), OPENSSL_RAW_DATA, $nonce, $tag, $purpose . '|' . mldsaHost(), 16);
    if ($cipher === false) throw new RuntimeException('No se pudo cifrar el QR.');
    return accountQrB64($nonce . $cipher . $tag);
}
function accountQrOpen(string $token, string $purpose): ?array {
    $raw = accountQrB64d($token);
    if ($raw === null || !in_array(strlen($raw), [12 + 20 + 16, 12 + 24 + 16], true)) return null;
    $plain = openssl_decrypt(substr($raw, 12, -16), 'aes-256-gcm', accountQrKey($purpose), OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, -16), $purpose . '|' . mldsaHost());
    if ($plain === false) return null;
    $data = ['uid' => accountQrUidText(substr($plain, 0, 16)), 'w' => unpack('N', substr($plain, 16, 4))[1]];
    if (strlen($plain) === 24) $data['exp'] = unpack('N', substr($plain, 20, 4))[1];
    return $data;
}

/** Código visible de la ventana: 8 caracteres Base32 Crockford (40 bits), «XXXX-XXXX». */
function accountQrCode(string $uid, int $window): string {
    $mac = hash_hmac('sha256', $uid . '|' . $window, accountQrKey('code'), true);
    $bits = ''; foreach (str_split(substr($mac, 0, 5)) as $byte) $bits .= str_pad(decbin(ord($byte)), 8, '0', STR_PAD_LEFT);
    $code = ''; foreach (str_split($bits, 5) as $chunk) $code .= ACCOUNT_QR_CROCKFORD[bindec($chunk)];
    return substr($code, 0, 4) . '-' . substr($code, 4, 4);
}

/** Origen público, siempre https:// (HASHCOD_PUBLIC_ORIGIN o el host de la petición). */
function accountQrOrigin(): string {
    $origin = rtrim(trim((string)getenv('HASHCOD_PUBLIC_ORIGIN')), '/');
    if (preg_match('#^https://[a-z0-9.-]{1,120}(:\d{1,5})?$#i', $origin)) return $origin;
    $host = strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
    if (!preg_match('/^[a-z0-9.-]{1,120}(:\d{1,5})?$/', $host)) $host = 'hashcodcodespace.dev';
    return 'https://' . $host;
}

/** QR y código de la ventana actual para la cuenta con sesión. El token va en el fragmento (#): no llega a ningún registro. */
function accountQrIssue(string $uid, ?int $now = null): array {
    $now ??= time(); $window = accountQrWindow($now);
    $token = accountQrSeal(['uid' => $uid, 'w' => $window], 'scan');
    return ['token' => $token, 'url' => accountQrOrigin() . '/validar#' . $token, 'code' => accountQrCode($uid, $window),
        'window' => $window, 'expiresAt' => ($window + 1) * ACCOUNT_QR_STEP, 'step' => ACCOUNT_QR_STEP, 'serverNow' => $now];
}

/** Token escaneado → ticket de validación. null si no es válido; ['expired' => true] si ya caducó. */
function accountQrScan(string $token, ?int $now = null): ?array {
    $now ??= time();
    $data = accountQrOpen($token, 'scan');
    if ($data === null || !is_int($data['w'] ?? null)) return null;
    $current = accountQrWindow($now);
    if ($data['w'] > $current) return null;
    if ($data['w'] < $current - 1) return ['expired' => true];
    return ['ticket' => accountQrSeal(['uid' => $data['uid'], 'w' => $data['w'], 'exp' => $now + ACCOUNT_QR_TICKET_TTL], 'ticket'),
        'code' => accountQrCode($data['uid'], $data['w']), 'expiresAt' => $now + ACCOUNT_QR_TICKET_TTL];
}
function accountQrTicket(string $ticket, ?int $now = null): ?array {
    $data = accountQrOpen($ticket, 'ticket');
    if ($data === null || !is_int($data['exp'] ?? null) || !is_int($data['w'] ?? null)) return null;
    return $data['exp'] > ($now ?? time()) ? $data : ['expired' => true];
}

/** Identificador del xu.dni enmascarado: se reconoce sin mostrarse entero. */
function accountQrMask(string $id): string {
    $id = trim($id);
    if ($id === '') return '';
    if (str_contains($id, '@')) { [$user, $domain] = explode('@', $id, 2); return mb_substr($user, 0, 1) . str_repeat('•', max(2, min(6, mb_strlen($user) - 1))) . '@' . $domain; }
    $length = mb_strlen($id);
    return $length <= 6 ? str_repeat('•', $length) : mb_substr($id, 0, 3) . str_repeat('•', min(8, $length - 6)) . mb_substr($id, -3);
}
