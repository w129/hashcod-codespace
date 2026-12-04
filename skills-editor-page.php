<?php
declare(strict_types=1);
// MCSI skill-creation en su propia página (/skills-editor): el mismo editor de la pantalla principal (first-screen-branched-menu-build/
// skills-editor-entry.jsx → components/skills-editor.bundle.js), a todo el ancho. Jupyter MFA lo abre en una pestaña desde la tarjeta
// «MCSI skill-creation» de «Other» (?embed=jupyter quita la cabecera). Solo la propia plataforma puede enmarcarla (frame-ancestors 'self').
// Todo ocurre en el navegador; las llamadas que haga el editor (RaaS, tokenizar…) pasan por sus propias API con sus candados.
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/platform-period-lib.php';

function skillsEditorPageServe(): void {
    $embed = ($_GET['embed'] ?? '') === 'jupyter';
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    header('X-Frame-Options: SAMEORIGIN');
    header('Cross-Origin-Resource-Policy: same-origin');
    header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
    header("Content-Security-Policy: default-src 'self'; base-uri 'self'; frame-ancestors 'self'; object-src 'none'; form-action 'none'; "
        . "script-src 'self' 'wasm-unsafe-eval'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; "
        . "img-src 'self' data: blob: https://avatars.githubusercontent.com; font-src 'self' data:; connect-src " . securityCspConnectSources() . "; "
        . "worker-src 'self' blob:; frame-src 'self' blob:");
    if (!platformPeriodActive()) {
        http_response_code(403);
        echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<meta name="robots" content="noindex,nofollow"><title>MCSI skill-creation · Hashcod Codespace</title><link rel="stylesheet" href="/components/skills-editor.bundle.css"></head>'
            . '<body class="hsk-page"><p class="hsk-page-error" role="alert">Entra a la plataforma en <a href="/">hashcodcodespace.dev</a> para usar el MCSI skill-creation.</p></body></html>';
        exit;
    }
    // Peak hours (platform-peak-lib.php): the editor is a tool, so it does not open in a TBU pause (and waits in ERDT).
    require_once __DIR__ . '/platform-peak-lib.php';
    $peak = getenv('HASHCOD_PEAK_OFF') === '1' ? ['mode' => 'ok'] : peakState();
    if ($peak['mode'] === 'slow') usleep(PEAK_SLOW_US);
    if ($peak['mode'] === 'pause') {
        http_response_code(403);
        header('Retry-After: ' . max(1, $peak['end'] - peakNow()));
        echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<meta name="robots" content="noindex,nofollow"><title>MCSI skill-creation · Hashcod Codespace</title><link rel="stylesheet" href="/components/skills-editor.bundle.css"></head>'
            . '<body class="hsk-page"><p class="hsk-page-error" role="alert">Hora pico (TBU): las herramientas vuelven a las ' . peakClock($peak['end']) . ' (hora de la plataforma). Tus archivos siguen guardados en este navegador.</p></body></html>';
        exit;
    }
    // ?v= sale de los propios archivos (fecha y tamaño de la construcción): cada despliegue cambia la dirección y el navegador
    // no se queda con el editor viejo (los archivos se guardan en caché hasta 8 días).
    $v = '';
    foreach (['skills-editor.bundle.js', 'skills-editor.bundle.css'] as $asset) {
        $file = __DIR__ . '/components/' . $asset;
        $v .= is_file($file) ? dechex((int)filemtime($file)) . dechex((int)filesize($file)) : 'x';
    }
    $v = substr(hash('sha256', $v), 0, 12);
    echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<meta name="robots" content="noindex,nofollow"><title>MCSI skill-creation · Hashcod Codespace</title>'
        . '<link rel="stylesheet" href="/components/skills-editor.bundle.css?v=' . $v . '"></head>'
        . '<body class="hsk-page' . ($embed ? ' hsk-embed' : '') . '"><div id="hashcodSkillsEditorMount"></div>'
        . '<script src="/components/skills-editor.bundle.js?v=' . $v . '" defer></script></body></html>';
    exit;
}
