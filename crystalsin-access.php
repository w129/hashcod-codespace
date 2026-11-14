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
$keyHash = trim((string)secretGet('HASHCOD_CRYSTALSIN_ACCESS_KEY_SHA256', ''));
if (!preg_match('/^[0-9a-f]{64}$/D', $keyHash)) crystalsinReply(['error' => 'Crystalsin está bloqueado hasta configurar su clave.'], 503);

$rate = securityRateAllowSliding('crystalsin_' . strtolower($method), $method === 'POST' ? 8 : 40, 60);
if (empty($rate['allowed'])) crystalsinReply(['error' => 'Espera antes de volver a intentarlo.'], 429);
$binding = hash('sha256', implode('|', [
    $session['uid'], hash('sha256', (string)($_COOKIE[HASHCOD_AUTH_COOKIE] ?? '')), mldsaHost(), mldsaScheme(), $keyHash
]));
$now = time();
$authorize = 'l8_crystalsin_access_v2';
$grant = mldsaOpen((string)($_COOKIE[$authorize] ?? ''));
if (($grant['kind'] ?? '') === 'crystalsin-access-v2'
    && ($grant['exp'] ?? 0) > $now && hash_equals($binding, (string)($grant['binding'] ?? ''))) {
    crystalsinReply(['authorized' => true, 'expires_at' => $grant['exp']]);
}

if ($method === 'GET') crystalsinReply(['authorized' => false]);
if (!preg_match('#^application/json(?:;|$)#i', (string)($_SERVER['CONTENT_TYPE'] ?? ''))) {
    crystalsinReply(['error' => 'La clave debe enviarse como JSON.'], 415);
}
$raw = (string)file_get_contents('php://input', false, null, 0, 32769);
if (strlen($raw) > 32768) crystalsinReply(['error' => 'Solicitud demasiado grande.'], 413);
$body = json_decode($raw, true);
$key = $body['key'] ?? null;
if (!is_string($key) || !hash_equals($keyHash, hash('sha256', preg_replace('/[ \t\r\n\f\v]+/', '', $key)))) {
    crystalsinReply(['error' => 'Clave de Crystalsin incorrecta.'], 401);
}
$expires = min($session['exp'], $now + 900);
mldsaCookie($authorize, mldsaSeal([
    'kind' => 'crystalsin-access-v2', 'binding' => $binding, 'exp' => $expires
]), $expires);
crystalsinReply(['authorized' => true, 'expires_at' => $expires]);
