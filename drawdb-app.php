<?php
/**
 * drawDB (https://github.com/drawdb-io/drawdb, AGPL-3.0) served inside the platform at /apps/drawdb/.
 *
 *   GET /apps/drawdb/...              the built app (apps/drawdb/, produced by third_party/drawdb/scripts/build.sh), SPA fallback to index.html
 *   GET /apps/drawdb/source.tar.gz    Corresponding Source of the served build (AGPL-3.0 §13), straight from third_party/drawdb
 *
 * Access is any active platform period (free or Pro): drawDB is AGPL-3.0 software, so it is not gated behind Pro. The app is static, runs entirely in the browser (diagrams live in the user's IndexedDB) and gets its own
 * strict CSP: only its own files, no network, so it cannot call out even though it shares the platform's origin (it needs that for IndexedDB).
 */

const DRAWDB_PREFIX = '/apps/drawdb/';

function drawdbRoot(): string { return __DIR__ . '/apps/drawdb'; }

function drawdbHeaders(string $type, bool $html, string $imgSrc = "'self' data: blob:", string $scriptExtra = '', string $frameSrc = '', string $connectExtra = ''): void {
    header('Content-Type: ' . $type);
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('X-Frame-Options: SAMEORIGIN');
    header("Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'" . $scriptExtra . "; style-src 'self' 'unsafe-inline'; img-src " . $imgSrc . "; font-src 'self' data:; connect-src 'self'" . ($connectExtra !== '' ? ' ' . $connectExtra : '') . "; worker-src 'self' blob:; manifest-src 'self'; base-uri 'self'; form-action 'none'; object-src 'none'; frame-ancestors 'self'" . ($frameSrc !== '' ? '; frame-src ' . $frameSrc : ''));
    header($html ? 'Cache-Control: no-cache' : 'Cache-Control: private, max-age=31536000, immutable');
}

function drawdbSendFile(string $path, string $uri, string $imgSrc = "'self' data: blob:", string $scriptExtra = '', string $frameSrc = '', string $connectExtra = ''): void {
    static $mimes = ['html' => 'text/html; charset=utf-8', 'js' => 'application/javascript; charset=utf-8', 'mjs' => 'application/javascript; charset=utf-8', 'css' => 'text/css; charset=utf-8',
        'json' => 'application/json; charset=utf-8', 'map' => 'application/json; charset=utf-8', 'svg' => 'image/svg+xml', 'png' => 'image/png', 'jpg' => 'image/jpeg', 'ico' => 'image/x-icon',
        'woff' => 'font/woff', 'woff2' => 'font/woff2', 'ttf' => 'font/ttf', 'txt' => 'text/plain; charset=utf-8', 'wasm' => 'application/wasm'];
    $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
    $html = $ext === 'html';
    drawdbHeaders($mimes[$ext] ?? 'application/octet-stream', $html || !str_contains($uri, '/assets/') && !str_contains($uri, '/monaco/'), $imgSrc, $scriptExtra, $frameSrc, $connectExtra);
    header('Content-Length: ' . (int)filesize($path));
    while (ob_get_level()) ob_end_clean();
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($path);
}

/** Streams a gzip tarball of the vendored source (no node_modules / build output): `tar` when present, PharData otherwise (Windows without tar). */
function drawdbSendSource(): bool {
    $dir = __DIR__ . '/third_party';
    if (!is_dir($dir . '/drawdb')) return false;
    $headers = function () {
        header('Content-Type: application/gzip');
        header('Content-Disposition: attachment; filename="drawdb-hashcod-source.tar.gz"');
        header('Cache-Control: private, no-store');
        header('X-Content-Type-Options: nosniff');
        while (ob_get_level()) ob_end_clean();
    };
    $tarOk = function_exists('proc_open') && @shell_exec('tar --version 2>&1') !== null && str_contains((string)@shell_exec('tar --version 2>&1'), 'tar');
    if ($tarOk && ($proc = @popen('tar -czf - --exclude=node_modules --exclude=dist -C ' . escapeshellarg($dir) . ' drawdb 2>/dev/null', 'r'))) {
        $headers();
        while (!feof($proc)) { echo fread($proc, 65536); flush(); }
        pclose($proc);
        return true;
    }
    if (!class_exists('PharData')) return false;
    $base = tempnam(sys_get_temp_dir(), 'ddsrc');
    try {
        @unlink($base);
        $tar = new PharData($base . '.tar');
        $tar->buildFromDirectory($dir, '~^(?!.*[\\/](node_modules|dist)[\\/]).*drawdb~');
        $tar->compress(Phar::GZ);
        $headers();
        header('Content-Length: ' . filesize($base . '.tar.gz'));
        readfile($base . '.tar.gz');
        return true;
    } catch (Throwable $e) { error_log('drawdb source: ' . $e->getMessage()); return false; }
    finally { @unlink($base . '.tar'); @unlink($base . '.tar.gz'); }
}

/** Returns true when the request was answered. */
function drawdbServe(string $uri): bool {
    if ($uri !== rtrim(DRAWDB_PREFIX, '/') && strpos($uri, DRAWDB_PREFIX) !== 0) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    require_once __DIR__ . '/platform-period-lib.php';
    platformPeriodGuard(false);                                                 // any active platform period (free or Premium+): drawDB is AGPL-3.0 software, not a paid benefit
    if ($uri === rtrim(DRAWDB_PREFIX, '/')) { header('Location: ' . DRAWDB_PREFIX . 'editor', true, 302); return true; }
    $rel = substr($uri, strlen(DRAWDB_PREFIX));
    if ($rel === 'source.tar.gz') {
        if (!drawdbSendSource()) { http_response_code(501); header('Content-Type: text/plain; charset=utf-8'); echo "El código fuente está en third_party/drawdb del repositorio de la plataforma.\n"; }
        return true;
    }
    $root = realpath(drawdbRoot());
    if ($root === false || !is_file($root . '/index.html')) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "drawDB no está compilado en este servidor (third_party/drawdb/scripts/build.sh).\n";
        return true;
    }
    $file = $rel === '' ? false : realpath($root . '/' . $rel);
    if ($file !== false && is_file($file) && strpos($file, $root . DIRECTORY_SEPARATOR) === 0) { drawdbSendFile($file, $uri); return true; }
    if ($rel !== '' && pathinfo($rel, PATHINFO_EXTENSION) !== '') { http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n"; return true; }   // a missing asset is a 404, not the app
    drawdbSendFile($root . '/index.html', DRAWDB_PREFIX . 'index.html');                                       // client-side routes (/editor, /editor/diagrams/…)
    return true;
}
