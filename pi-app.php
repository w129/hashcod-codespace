<?php
/**
 * Espacio de agentes app (pi-workspace-build/, PI-Desktop look, LGPL-3.0 stylesheets) served at /apps/pi/.
 *
 *   GET /apps/pi/...             the built app (apps/pi/, produced by pi-workspace-build/build.mjs)
 *   GET /apps/pi/source.tar.gz   Corresponding Source of the served build (LGPL-3.0): pi-workspace-build/ (with the vendored PI-Desktop
 *                                files and licence) plus the platform engine modules it imports
 * Same rules as drawDB (drawdb-app.php): any active platform period (free or Pro), own strict CSP, static files.
 */
require_once __DIR__ . '/drawdb-app.php';

const PI_APP_PREFIX = '/apps/pi/';
const PI_APP_SOURCE = ['pi-workspace-build', 'center-empty-state-build/pi-engine.js', 'center-empty-state-build/pi-store.js'];

function piAppSendSource(): bool {
    $root = __DIR__;
    $paths = array_filter(PI_APP_SOURCE, fn($p) => file_exists($root . '/' . $p));
    if (!$paths) return false;
    $headers = function () {
        header('Content-Type: application/gzip'); header('Content-Disposition: attachment; filename="espacio-de-agentes-source.tar.gz"');
        header('Cache-Control: private, no-store'); header('X-Content-Type-Options: nosniff');
        while (ob_get_level()) ob_end_clean();
    };
    $tarOk = function_exists('proc_open') && str_contains((string)@shell_exec('tar --version 2>&1'), 'tar');
    if ($tarOk && ($proc = @popen('tar -czf - --exclude=node_modules --exclude=dist -C ' . escapeshellarg($root) . ' ' . implode(' ', array_map('escapeshellarg', $paths)) . ' 2>/dev/null', 'r'))) {
        $headers();
        while (!feof($proc)) { echo fread($proc, 65536); flush(); }
        pclose($proc);
        return true;
    }
    if (!class_exists('PharData')) return false;
    $base = tempnam(sys_get_temp_dir(), 'pisrc');
    try {
        @unlink($base);
        $tar = new PharData($base . '.tar');
        foreach ($paths as $p) {
            if (is_dir($root . '/' . $p)) $tar->buildFromDirectory($root, '~^' . preg_quote($root . '/' . $p, '~') . '(?!.*[\\\\/](node_modules|dist)[\\\\/]).*$~');
            else $tar->addFile($root . '/' . $p, $p);
        }
        $tar->compress(Phar::GZ);
        $headers();
        header('Content-Length: ' . filesize($base . '.tar.gz'));
        readfile($base . '.tar.gz');
        return true;
    } catch (Throwable $e) { error_log('pi source: ' . $e->getMessage()); return false; }
    finally { @unlink($base . '.tar'); @unlink($base . '.tar.gz'); }
}

/** Returns true when the request was answered. */
function piAppServe(string $uri): bool {
    if ($uri !== rtrim(PI_APP_PREFIX, '/') && strpos($uri, PI_APP_PREFIX) !== 0) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    require_once __DIR__ . '/platform-period-lib.php';
    platformPeriodGuard(false);
    if ($uri === rtrim(PI_APP_PREFIX, '/')) { header('Location: ' . PI_APP_PREFIX, true, 302); return true; }
    $rel = substr($uri, strlen(PI_APP_PREFIX));
    if ($rel === 'source.tar.gz') {
        if (!piAppSendSource()) { http_response_code(501); header('Content-Type: text/plain; charset=utf-8'); echo "El código fuente está en pi-workspace-build/ del repositorio de la plataforma.\n"; }
        return true;
    }
    $root = realpath(__DIR__ . '/apps/pi');
    if ($root === false || !is_file($root . '/index.html')) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "El espacio de agentes no está compilado en este servidor (pi-workspace-build/build.mjs).\n";
        return true;
    }
    $file = $rel === '' ? realpath($root . '/index.html') : realpath($root . '/' . $rel);
    if ($file !== false && is_file($file) && strpos($file, $root . DIRECTORY_SEPARATOR) === 0) { drawdbSendFile($file, PI_APP_PREFIX . ($rel === '' ? 'index.html' : $rel)); return true; }
    http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n";
    return true;
}
