<?php
declare(strict_types=1);
// Página CCS ya armada en el servidor (/ccs). El diseño sale de ccs/prcom.py y el editor MCSI va dentro del HTML,
// así que no hace falta descomprimir un paquete ni arrancar otro proceso. El candado es el mismo de /skills-editor.
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/platform-period-lib.php';

function ccsPageServe(): void {
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) {
        http_response_code(405);
        header('Allow: GET, HEAD');
        header('Content-Type: text/plain; charset=utf-8');
        echo "Method Not Allowed\n";
        exit;
    }
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    header('X-Frame-Options: SAMEORIGIN');
    header('Cross-Origin-Resource-Policy: same-origin');
    header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
    header("Content-Security-Policy: default-src 'self'; base-uri 'self'; frame-ancestors 'self'; object-src 'none'; form-action 'none'; "
        . "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; "
        . "img-src 'self' data: blob: https://avatars.githubusercontent.com; font-src 'self' data:; connect-src " . securityCspConnectSources() . "; "
        . "worker-src 'self' blob:; frame-src 'self' blob:");
    if (!platformPeriodActive()) {
        http_response_code(403);
        echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<meta name="robots" content="noindex,nofollow"><title>CCS · Hashcod Codespace</title></head>'
            . '<body><p role="alert">Entra a la plataforma en <a href="/">hashcodcodespace.dev</a> para abrir esta página.</p></body></html>';
        exit;
    }
    require_once __DIR__ . '/platform-peak-lib.php';
    $peak = getenv('HASHCOD_PEAK_OFF') === '1' ? ['mode' => 'ok'] : peakState();
    if ($peak['mode'] === 'slow') usleep(PEAK_SLOW_US);
    if ($peak['mode'] === 'pause') {
        http_response_code(403);
        header('Retry-After: ' . max(1, $peak['end'] - peakNow()));
        echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<meta name="robots" content="noindex,nofollow"><title>CCS · Hashcod Codespace</title></head>'
            . '<body><p role="alert">Hora pico (TBU): esta página vuelve a las ' . peakClock($peak['end']) . ' (hora de la plataforma).</p></body></html>';
        exit;
    }
    $html = ccsPageHtml();
    if ($html === null) {
        http_response_code(503);
        echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<title>CCS · Hashcod Codespace</title></head><body><p role="alert">El servidor no pudo armar la página CCS.</p></body></html>';
        exit;
    }
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') exit;
    echo $html;
    exit;
}

function ccsPageHtml(): ?string {
    static $memo = null;
    if (is_string($memo)) return $memo;
    $js = __DIR__ . '/components/skills-editor.bundle.js';
    $css = __DIR__ . '/components/skills-editor.bundle.css';
    $stamp = (is_file($js) ? filemtime($js) . ':' . filesize($js) : '0') . '|' . (is_file($css) ? filemtime($css) . ':' . filesize($css) : '0')
        . '|' . (string)@filemtime(__DIR__ . '/ccs/prcom.py') . '|' . (string)@filemtime(__DIR__ . '/ccs/render-page.py');
    $cache = sys_get_temp_dir() . '/hashcod-ccs-' . substr(hash('sha256', $stamp), 0, 16) . '.html';
    if (is_file($cache) && filesize($cache) > 1000) {
        $cached = file_get_contents($cache);
        if (is_string($cached) && str_contains($cached, 'hashcodSkillsEditorMount')) {
            $memo = $cached;
            return $memo;
        }
    }
    $python = trim((string)shell_exec('command -v python3'));
    if ($python === '' || !is_file(__DIR__ . '/ccs/render-page.py')) return null;
    $cmd = escapeshellarg($python) . ' ' . escapeshellarg(__DIR__ . '/ccs/render-page.py');
    $spec = [1 => ['pipe', 'w'], 2 => ['pipe', 'w']];
    $proc = proc_open($cmd, $spec, $pipes, __DIR__);
    if (!is_resource($proc)) return null;
    stream_set_timeout($pipes[1], 20);
    $out = stream_get_contents($pipes[1]);
    $err = stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    $code = proc_close($proc);
    if ($code !== 0 || !is_string($out) || !str_contains($out, 'hashcodSkillsEditorMount') || !str_contains($out, 'id="mcsi-status"')) {
        error_log('[ccs] render failed: ' . substr((string)$err, 0, 400));
        return null;
    }
    // The renderer inlines the editor when it can see the repo bundles. If a cache or a missing file left the external tags,
    // put the server's own files in the page so the editor opens even when the browser blocks the extra request.
    $jsBody = is_file($js) ? (string)file_get_contents($js) : '';
    $cssBody = is_file($css) ? (string)file_get_contents($css) : '';
    if ($jsBody !== '' && !str_contains($jsBody, '</script') && str_contains($out, 'src="/components/skills-editor.bundle.js"')) {
        $out = str_replace('<script src="/components/skills-editor.bundle.js" defer></script>', '<script>' . $jsBody . '</script>', $out);
    }
    if ($cssBody !== '' && !str_contains($cssBody, '</style') && str_contains($out, 'href="/components/skills-editor.bundle.css"')) {
        $out = str_replace('<link rel="stylesheet" href="/components/skills-editor.bundle.css" />', '<style>' . $cssBody . '</style>', $out);
    }
    @file_put_contents($cache, $out, LOCK_EX);
    $memo = $out;
    return $memo;
}
