<?php
/**
 * Visual site builder (builder-build/): drag-and-drop page editor served at /apps/builder/. Sites are stored in the platform database through
 * /api/hashcod-builder and count against the shared storage quota (see docs/SHARED_CLOUD_STORAGE.md).
 *
 *   GET /apps/builder/...             the built app (apps/builder/, produced by builder-build/build.mjs)
 *   GET /apps/builder/source.tar.gz   Corresponding Source of the served build: builder-build/ and the shared document model
 * Same rules as drawDB (drawdb-app.php): any active platform period (free or Pro), own strict CSP (https images and frames are allowed because sites embed pictures, videos and maps; the only inline script allowed is the fixed site runtime, by hash), static files.
 */
require_once __DIR__ . '/drawdb-app.php';

const BUILDER_APP_PREFIX = '/apps/builder/';
const BUILDER_IMG_SRC = "'self' data: blob: https:";
const BUILDER_FRAME_SRC = 'https:';   // "Probar" and "Vista previa" show embeds (video, map, any https page) inside sandboxed frames

/** CSP source for the platform's fixed site runtime (hash written by build.mjs next to index.html): lets the sandboxed test frames run exactly that script and nothing else. */
function builderRuntimeScriptSource(string $root): string {
    $hash = @file_get_contents($root . '/runtime.sha256');
    return is_string($hash) && preg_match('/^[A-Za-z0-9+\/]{43}=$/', trim($hash)) ? " 'sha256-" . trim($hash) . "'" : '';
}

function builderAppSendSource(): bool {
    $root = __DIR__;
    $paths = ['builder-build', 'supabase/functions/hashcod-shared-cloud/builder-model.ts'];
    $tarOk = function_exists('popen') && str_contains((string)@shell_exec('tar --version 2>&1'), 'tar');
    $headers = function () {
        header('Content-Type: application/gzip'); header('Content-Disposition: attachment; filename="hashcod-builder-source.tar.gz"');
        header('Cache-Control: private, no-store'); header('X-Content-Type-Options: nosniff');
        while (ob_get_level()) ob_end_clean();
    };
    if ($tarOk && ($proc = @popen('tar -czf - --exclude=node_modules --exclude=dist -C ' . escapeshellarg($root) . ' ' . implode(' ', array_map('escapeshellarg', $paths)) . ' 2>/dev/null', 'r'))) {
        $headers();
        while (!feof($proc)) { echo fread($proc, 65536); flush(); }
        pclose($proc);
        return true;
    }
    if (!class_exists('PharData')) return false;
    $base = tempnam(sys_get_temp_dir(), 'bldsrc');
    try {
        @unlink($base);
        $tar = new PharData($base . '.tar');
        $tar->buildFromDirectory($root, '~^' . preg_quote($root . '/builder-build', '~') . '(?!.*[\\\\/](node_modules|dist)[\\\\/]).*$~');
        $tar->addFile($root . '/' . $paths[1], $paths[1]);
        $tar->compress(Phar::GZ);
        $headers();
        header('Content-Length: ' . filesize($base . '.tar.gz'));
        readfile($base . '.tar.gz');
        return true;
    } catch (Throwable $e) { error_log('builder source: ' . $e->getMessage()); return false; }
    finally { @unlink($base . '.tar'); @unlink($base . '.tar.gz'); }
}

/** Returns true when the request was answered. */
function builderAppServe(string $uri): bool {
    if ($uri !== rtrim(BUILDER_APP_PREFIX, '/') && strpos($uri, BUILDER_APP_PREFIX) !== 0) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    require_once __DIR__ . '/platform-period-lib.php';
    platformPeriodGuard(false);
    if ($uri === rtrim(BUILDER_APP_PREFIX, '/')) { header('Location: ' . BUILDER_APP_PREFIX, true, 302); return true; }
    $rel = substr($uri, strlen(BUILDER_APP_PREFIX));
    if ($rel === 'source.tar.gz') {
        if (!builderAppSendSource()) { http_response_code(501); header('Content-Type: text/plain; charset=utf-8'); echo "El código fuente está en builder-build/ del repositorio de la plataforma.\n"; }
        return true;
    }
    $root = realpath(__DIR__ . '/apps/builder');
    if ($root === false || !is_file($root . '/index.html')) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "El constructor visual no está compilado en este servidor (builder-build/build.mjs).\n";
        return true;
    }
    $file = $rel === '' ? realpath($root . '/index.html') : realpath($root . '/' . $rel);
    if ($file !== false && is_file($file) && strpos($file, $root . DIRECTORY_SEPARATOR) === 0) { drawdbSendFile($file, BUILDER_APP_PREFIX . ($rel === '' ? 'index.html' : $rel), BUILDER_IMG_SRC, builderRuntimeScriptSource($root), BUILDER_FRAME_SRC); return true; }
    http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n";
    return true;
}

const BUILDER_REVIEW_PREFIX = '/builder-review/';

/**
 * Public review page (builder-build/src/ReviewApp.jsx, built to apps/builder-review/): people with a review link read the draft and comment.
 * No platform period is needed (the link's secret, kept in the URL fragment, is the credential; the edge function checks it), so this is the only builder
 * route outside the period guard. It is static, noindex, own strict CSP, no frames and no scripts besides its own bundle. Returns true when answered.
 */
function builderReviewServe(string $uri): bool {
    if ($uri !== rtrim(BUILDER_REVIEW_PREFIX, '/') && strpos($uri, BUILDER_REVIEW_PREFIX) !== 0) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    if ($uri === rtrim(BUILDER_REVIEW_PREFIX, '/')) { header('Location: ' . BUILDER_REVIEW_PREFIX, true, 302); return true; }
    header('X-Robots-Tag: noindex, nofollow');
    $rel = substr($uri, strlen(BUILDER_REVIEW_PREFIX));
    $root = realpath(__DIR__ . '/apps/builder-review');
    if ($root === false || !is_file($root . '/index.html')) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "La página de revisión no está compilada en este servidor (builder-build/build.mjs).\n";
        return true;
    }
    $file = $rel === '' ? realpath($root . '/index.html') : realpath($root . '/' . $rel);
    if ($file !== false && is_file($file) && strpos($file, $root . DIRECTORY_SEPARATOR) === 0 && basename($file) !== 'runtime.sha256') { drawdbSendFile($file, BUILDER_REVIEW_PREFIX . ($rel === '' ? 'index.html' : $rel), BUILDER_IMG_SRC); return true; }
    http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n";
    return true;
}
