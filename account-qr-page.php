<?php
declare(strict_types=1);
/**
 * /validar — la página que abre el QR de cuenta (account-qr-lib.php, docs/ACCOUNT_QR.md). Fondo blanco, sin frameworks ni CDN,
 * CSP estricta: solo el script y la hoja de estilos propios y los iconos Icons8 guardados en el repositorio. El token llega en el
 * fragmento (#), que el navegador no envía; el script lo cambia por un ticket y lo borra de la barra de direcciones.
 */
function accountQrPageServe(): void {
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('X-Frame-Options: DENY');
    header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
    header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    $v = '20261127-qr1';
    echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="light">'
        . '<title>Validar usuario · Hashcod Codespace</title>'
        . '<link rel="stylesheet" href="/components/account-qr-verify.css?v=' . $v . '">'
        . '</head><body class="aqv">'
        . '<main id="aqvApp" class="aqv-card" aria-live="polite">'
        . '<p class="aqv-brand"><span class="aqv-icon aqv-icon--qr" aria-hidden="true"></span>Hashcod Codespace · Validación de usuario</p>'
        . '<div id="aqvBody"><p class="aqv-muted">Comprobando el QR…</p></div>'
        . '<noscript><p class="aqv-muted">Activa JavaScript para validar el QR.</p></noscript>'
        . '</main>'
        . '<p class="aqv-foot">Iconos de <a href="https://icons8.com" rel="noopener noreferrer" target="_blank">Icons8</a> · El QR cambia cada 2 minutos y viaja cifrado.</p>'
        . '<script src="/components/account-qr-verify.js?v=' . $v . '" defer></script>'
        . '</body></html>';
    exit;
}
