<?php
declare(strict_types=1);
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');
header('Referrer-Policy: no-referrer');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://api.github.com; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>HFM · Hashcod Codespace</title><link rel="stylesheet" href="/components/first-screen-branched-menu.bundle.css"><link rel="stylesheet" href="/components/hfm-qr-view.css"></head><body><header class="hfm-qr-view-head"><strong>Hashcod Codespace · HFM</strong><span id="hfm-name"></span></header><main id="hfm-view" class="hce-block hfm-qr-view" aria-live="polite"><article class="hce-md" id="hfm-document">Abriendo documento…</article></main><script type="module" src="/components/hfm-qr-view.js"></script></body></html>';
exit;
