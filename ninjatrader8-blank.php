<?php
/**
 * Alineación en /ninjatrader8 (docs/NINJATRADER8.md).
 * La página se queda en blanco hasta que exista la primera función.
 */

function ninjatrader8BlankHtml(): string {
    return '<!doctype html>'
        . '<html lang="es" style="background:#fff;color-scheme:light">'
        . '<head>'
        . '<meta charset="utf-8">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<meta name="theme-color" content="#ffffff">'
        . '<meta name="robots" content="noindex, nofollow">'
        . '<title>NinjaTrader 8</title>'
        . '</head>'
        . '<body style="margin:0;min-height:100vh;background:#fff"></body>'
        . '</html>';
}

function ninjatrader8BlankServe(): void {
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex, nofollow');
    if (!in_array($method, ['GET', 'HEAD'], true)) {
        http_response_code(405);
        header('Allow: GET, HEAD');
        header('Content-Type: text/plain; charset=utf-8');
        echo "Method Not Allowed\n";
        return;
    }
    http_response_code(200);
    header('Content-Type: text/html; charset=utf-8');
    if ($method !== 'HEAD') {
        echo ninjatrader8BlankHtml();
    }
}
