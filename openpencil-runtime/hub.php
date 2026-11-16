<?php
declare(strict_types=1);

// Private HTTP adapter for the upstream Hub session contract. The public host
// forwards only the launch endpoint to this listener.
require_once __DIR__ . '/session.php';

header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($path === '/_hashcod/launch' && $method === 'POST') {
    $platform = openPencilOrigin('HASHCOD_OPENPENCIL_PLATFORM_ORIGIN');
    $ticket = $_POST['ticket'] ?? null;
    $uid = is_string($ticket) && ($_SERVER['HTTP_ORIGIN'] ?? '') === $platform
        ? openPencilVerifiedUid('launch', $ticket, 60) : null;
    header("Content-Security-Policy: default-src 'none'; frame-ancestors " . ($platform ?: "'none'"));
    if ($uid === null) {
        http_response_code(403);
        exit('La sesión de OpenPencil venció. Vuelve a abrirlo desde Jupyter MFA.');
    }

    $expires = time() + 7200;
    setcookie(OPENPENCIL_COOKIE, openPencilPass('session', $uid, $expires), [
        'expires' => $expires, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Strict',
    ]);
    header('Location: /', true, 303);
    exit;
}

if ($path === '/api/v1/session' && $method === 'GET') {
    $uid = openPencilVerifiedUid('session', (string)($_COOKIE['op_hub_session'] ?? ''), 7200);
    header('Content-Type: application/json; charset=utf-8');
    if ($uid === null) {
        http_response_code(401);
        echo '{}';
        exit;
    }
    $id = hash('sha256', 'hashcod:openpencil:' . $uid);
    echo json_encode(['user' => ['id' => $id, 'username' => 'Hashcod-' . substr($id, 0, 10)]], JSON_THROW_ON_ERROR);
    exit;
}

http_response_code(404);
