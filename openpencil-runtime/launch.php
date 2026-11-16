<?php
declare(strict_types=1);

require_once __DIR__ . '/session.php';

function openPencilLaunch(): void
{
    $platform = openPencilOrigin('HASHCOD_OPENPENCIL_PLATFORM_ORIGIN');
    $editor = openPencilOrigin('HASHCOD_OPENPENCIL_EDITOR_ORIGIN');
    $requestHost = strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
    $available = openPencilConfigured() && parse_url($platform, PHP_URL_HOST) === $requestHost;
    $session = hashcodAuthSession();
    $uid = (string)($session['uid'] ?? '');
    $authorized = $uid !== '' && strlen($uid) <= 80 && empty($session['guestUntil']);

    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: strict-origin');
    header('X-Frame-Options: SAMEORIGIN');
    $nonce = base64_encode(random_bytes(24));
    $destination = $available ? $editor : "'none'";
    header("Content-Security-Policy: default-src 'none'; form-action {$destination}; "
        . "script-src 'nonce-{$nonce}'; frame-ancestors 'self'; base-uri 'none'");

    echo '<!doctype html><html lang="es"><meta charset="utf-8"><title>OpenPencil</title><body>';
    if (!$available) {
        http_response_code(503);
        echo '<p>El editor web de OpenPencil no está configurado en esta instalación.</p>'
            . '<a href="https://github.com/ZSeven-W/openpencil/releases" target="_blank" rel="noopener noreferrer">'
            . 'Descargar OpenPencil de ZSeven-W</a>';
    } elseif (!$authorized) {
        http_response_code(403);
        echo '<p>Inicia sesión con tu cuenta de Hashcod para abrir OpenPencil.</p>';
    } else {
        $ticket = openPencilPass('launch', $uid, time() + 60);
        echo '<form method="post" action="' . htmlspecialchars($editor, ENT_QUOTES, 'UTF-8') . '/_hashcod/launch">'
            . '<input type="hidden" name="ticket" value="' . $ticket . '">'
            . '<button type="submit">Abrir OpenPencil</button></form>'
            . '<script nonce="' . $nonce . '">document.forms[0].submit()</script>';
    }
    echo '</body></html>';
}
