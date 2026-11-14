<?php
require_once __DIR__ . '/mldsa-access.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/account-addons-lib.php';

function crystalsinReply(array $data, int $status = 200): void {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
platformPeriodGuard(true);
accountAddonGuard('jupyter');
if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') {
    crystalsinReply(['error' => 'Origen no autorizado.'], 403);
}

$method = $_SERVER['REQUEST_METHOD'] ?? '';
if (!in_array($method, ['GET', 'POST'], true)) {
    header('Allow: GET, POST');
    crystalsinReply(['error' => 'Método no permitido.'], 405);
}
$session = hashcodAuthSession();
if (!$session) crystalsinReply(['error' => 'Inicia sesión en Jupyter MFA.'], 401);
$key = mldsaNormalizePublicKeyB64((string)secretGet('HASHCOD_CRYSTALSIN_MLDSA87_PUBLIC_KEY_B64', ''));
if ($key === '') crystalsinReply(['error' => 'Crystalsin está bloqueado hasta que se configure su clave pública.'], 503);

$rate = securityRateAllowSliding('crystalsin_' . strtolower($method), $method === 'POST' ? 8 : 40, 60);
if (empty($rate['allowed'])) crystalsinReply(['error' => 'Espera antes de volver a intentarlo.'], 429);
$binding = hash('sha256', implode('|', [
    $session['uid'], hash('sha256', (string)($_COOKIE[HASHCOD_AUTH_COOKIE] ?? '')), mldsaHost(), mldsaScheme(), $key
]));
$now = time();
$authorize = 'l8_crystalsin_access_v1';
$pending = 'l8_crystalsin_challenge_v1';
$grant = mldsaOpen((string)($_COOKIE[$authorize] ?? ''));
if (($grant['kind'] ?? '') === 'crystalsin-access-v1'
    && ($grant['exp'] ?? 0) > $now && hash_equals($binding, (string)($grant['binding'] ?? ''))) {
    crystalsinReply(['authorized' => true, 'expires_at' => $grant['exp']]);
}

if ($method === 'GET') {
    if (($_GET['challenge'] ?? '') !== '1') crystalsinReply(['authorized' => false]);
    $id = bin2hex(random_bytes(16));
    $challenge = 'CRYSTALSIN-MLDSA87-V1.' . $id . '.' . mldsaB64u(random_bytes(32));
    $expires = min($session['exp'], $now + 300);
    mldsaCookie($pending, mldsaSeal([
        'kind' => 'crystalsin-challenge-v1', 'binding' => $binding,
        'id' => $id, 'challenge' => $challenge, 'exp' => $expires
    ]), $expires);
    crystalsinReply(['authorized' => false, 'challenge' => $challenge, 'expires_at' => $expires]);
}

if (!preg_match('#^application/json(?:;|$)#i', (string)($_SERVER['CONTENT_TYPE'] ?? ''))) {
    crystalsinReply(['error' => 'La firma debe enviarse como JSON.'], 415);
}
$raw = (string)file_get_contents('php://input', false, null, 8193);
if (strlen($raw) > 8192) crystalsinReply(['error' => 'Solicitud demasiado grande.'], 413);
$body = json_decode($raw, true);
$sig = $body['signature'] ?? null;
$state = mldsaOpen((string)($_COOKIE[$pending] ?? ''));
if (($state['kind'] ?? '') !== 'crystalsin-challenge-v1'
    || ($state['exp'] ?? 0) <= $now || !hash_equals($binding, (string)($state['binding'] ?? ''))
    || !is_string($body['challenge'] ?? null) || !hash_equals($state['challenge'], $body['challenge'])) {
    crystalsinReply(['error' => 'El reto caducó o cambió. Genera otro.'], 409);
}
if (!is_string($sig) || !mldsaVerifyWithPublicKey($state['challenge'], $sig, $key)) {
    crystalsinReply(['error' => 'Firma ML-DSA-87 inválida para este reto.'], 401);
}
if (!mldsaConsumeJti($state['id'], $state['exp'])) {
    crystalsinReply(['error' => 'Este reto ya se usó. Genera otro.'], 409);
}
$expires = min($session['exp'], $now + 900);
mldsaCookie($authorize, mldsaSeal([
    'kind' => 'crystalsin-access-v1', 'binding' => $binding, 'exp' => $expires
]), $expires);
mldsaCookie($pending, '', $now - 3600);
crystalsinReply(['authorized' => true, 'expires_at' => $expires]);
