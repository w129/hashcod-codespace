<?php
declare(strict_types=1);
// Puerta de Notas (docs/NOTES.md): Caddy pregunta aquí (forward_auth) antes de pasarle /api/notes/* al motor en Go. Sí (200)
// solo con el acceso a la plataforma abierto y una cuenta de Hashcod con sesión; entonces devuelve en cabeceras el id opaco
// de la cuenta y su clave, que Caddy copia a la petición hacia el motor (https con TLS mutuo, solo en esta máquina).
require_once __DIR__ . '/mldsa-access.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/notes-lib.php';

header('Cache-Control: no-store, private');
header('Vary: Cookie');
$deny = static function (int $status, string $error): void {
    header('Content-Type: application/json; charset=utf-8');
    http_response_code($status);
    echo json_encode(['ok' => false, 'error' => $error], JSON_UNESCAPED_UNICODE);
    exit;
};
if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) $deny(403, 'Petición de otro sitio.');
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') $deny(403, 'Petición de otro sitio.');
if (!mldsaAccessAuthorized()) $deny(403, 'Tu acceso a la plataforma venció: vuelve a entrar.');
$session = hashcodAuthSession();
$uid = is_array($session) ? (string)($session['uid'] ?? '') : '';
if ($uid === '') $deny(401, 'Inicia sesión en tu cuenta de Hashcod para usar Notas.');
securityBootstrap('api');
// El editor guarda mientras escribes (con pausa): 600 por minuto alcanzan de sobra para una persona con varias pestañas.
$rate = securityRateAllowSliding('notes', 600, 60);
if (empty($rate['allowed'])) $deny(429, 'Demasiados cambios seguidos. Espera un momento.');
header('X-Notes-Acct: ' . notesAccountId($uid));
header('X-Notes-Key: ' . base64_encode(notesAccountKey($uid)));
http_response_code(200);
