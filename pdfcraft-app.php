<?php
/**
 * PdfCraft (https://github.com/storytold/pdfcraft, MIT OR Apache-2.0): PDF reader and editor with signing, written in Rust and compiled to
 * WebAssembly. The same prebuilt files OpencriptG ships (opencriptg-web/web/pdfcraft/, docs/PDFCRAFT.md), served unchanged at /apps/pdfcraft/
 * for the platform (first page of the tool pager on the start screen, owner decision 2026-12-02). It runs entirely in the user's browser:
 * PDFs are opened with its own file picker and saved as downloads; nothing reaches the server.
 *
 * Production: the Dockerfile copies the files to /var/www/html/apps/pdfcraft (Caddy serves its .js/.wasm statically, the .wasm.gz as is);
 * the HTML, the OCR models (.onnx) and the licences come through here. Locally the files are read from opencriptg-web/web/pdfcraft.
 * Access: any active platform period (free or Pro), like drawDB and WordCraft's files; own strict CSP (WebAssembly, same-origin workers,
 * no third-party hosts).
 */
require_once __DIR__ . '/drawdb-app.php';

const PDFCRAFT_APP_PREFIX = '/apps/pdfcraft/';

function pdfcraftAppRoot(): ?string {
    foreach ([__DIR__ . '/apps/pdfcraft', __DIR__ . '/opencriptg-web/web/pdfcraft'] as $dir) {
        $real = realpath($dir);
        if ($real !== false && is_file($real . '/index.html')) return $real;
    }
    return null;
}

/** Returns true when the request was answered. */
function pdfcraftAppServe(string $uri): bool {
    if ($uri !== rtrim(PDFCRAFT_APP_PREFIX, '/') && strpos($uri, PDFCRAFT_APP_PREFIX) !== 0) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    require_once __DIR__ . '/platform-period-lib.php';
    platformPeriodGuard(false);
    if ($uri === rtrim(PDFCRAFT_APP_PREFIX, '/')) { header('Location: ' . PDFCRAFT_APP_PREFIX, true, 302); return true; }
    $root = pdfcraftAppRoot();
    if ($root === null) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "PdfCraft no está en este servidor (opencriptg-web/web/pdfcraft).\n";
        return true;
    }
    $rel = substr($uri, strlen(PDFCRAFT_APP_PREFIX));
    // PdfCraft reads its OCR models and creates blob:/data: URLs itself (OpencriptG gives it the same policy, cmd/desktop/main.go).
    $connect = 'blob: data:';
    if (substr($rel, -5) === '.wasm' && ($gz = realpath($root . '/' . $rel . '.gz')) !== false && is_file($gz) && strpos($gz, $root . DIRECTORY_SEPARATOR) === 0) {
        // The engine is stored gzipped (21.5 MB): sent with Content-Encoding, or inflated for the rare client without gzip.
        drawdbHeaders('application/wasm', false, "'self' data: blob:", '', '', $connect);
        header('Cache-Control: private, max-age=86400');   // file names carry no hash: a day, like OpencriptG
        $plain = stripos((string)($_SERVER['HTTP_ACCEPT_ENCODING'] ?? ''), 'gzip') === false;
        if (!$plain) header('Content-Encoding: gzip');
        header('Vary: Accept-Encoding');
        while (ob_get_level()) ob_end_clean();
        if ($plain) { $body = gzdecode((string)file_get_contents($gz)); header('Content-Length: ' . strlen((string)$body)); if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') echo $body; }
        else { header('Content-Length: ' . (int)filesize($gz)); if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($gz); }
        return true;
    }
    $file = $rel === '' ? realpath($root . '/index.html') : realpath($root . '/' . $rel);
    if ($file === false || !is_file($file) || strpos($file, $root . DIRECTORY_SEPARATOR) !== 0) {
        http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n";
        return true;
    }
    $ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
    if (in_array($ext, ['onnx', 'md', 'txt'], true) || in_array(basename($file), ['LICENSE-APACHE', 'LICENSE-MIT', 'NOTICE'], true)) {
        drawdbHeaders($ext === 'onnx' ? 'application/octet-stream' : 'text/plain; charset=utf-8', false, "'self' data: blob:", '', '', $connect);
        header('Cache-Control: private, max-age=86400');
        header('Content-Length: ' . (int)filesize($file));
        while (ob_get_level()) ob_end_clean();
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($file);
        return true;
    }
    drawdbSendFile($file, PDFCRAFT_APP_PREFIX . ($rel === '' ? 'index.html' : $rel), "'self' data: blob:", '', '', $connect);
    return true;
}
