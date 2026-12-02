<?php
declare(strict_types=1);
// Puerta del relevo de IA (ai-relay/, docs/AI_CHAT.md): el relevo pregunta aquí, con las cookies, el navegador y el host de la
// visita, si puede atender el chat de IA. Sí (204) solo con el acceso a la plataforma abierto y una cuenta de Hashcod con sesión.
// No ve la clave de la IA ni la conversación: eso va directo del relevo al proveedor.
require_once __DIR__ . '/mldsa-access.php';
require_once __DIR__ . '/platform-auth-lib.php';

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
if (hashcodAuthSession() === null) $deny(401, 'Inicia sesión en tu cuenta de Hashcod para usar la IA.');
securityBootstrap('api');
// Un mensaje con herramientas son varias vueltas (cada una, una petición): 90 por minuto alcanzan de sobra para una persona.
$rate = securityRateAllowSliding('ai-chat', 90, 60);
if (empty($rate['allowed'])) $deny(429, 'Demasiados mensajes seguidos. Espera un minuto.');
http_response_code(204);
