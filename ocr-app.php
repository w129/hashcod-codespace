<?php
/**
 * OCR scanner (ocr-build/): photos and scans of pages become a searchable PDF, recognised by Tesseract compiled to WebAssembly in the user's own browser.
 * Served at /apps/ocr/ (built to apps/ocr/ by ocr-build/build.mjs: the app, the Tesseract worker and core, and the language models, all static and versioned).
 * The platform only delivers static files; images, text and PDFs never reach the server. Same rules as drawDB (drawdb-app.php): any active platform period
 * (free or Pro), own strict CSP (workers from 'self'/blob:, WebAssembly allowed, no third-party hosts).
 */
require_once __DIR__ . '/drawdb-app.php';

const OCR_APP_PREFIX = '/apps/ocr/';

/** Returns true when the request was answered. */
function ocrAppServe(string $uri): bool {
    if ($uri !== rtrim(OCR_APP_PREFIX, '/') && strpos($uri, OCR_APP_PREFIX) !== 0) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    require_once __DIR__ . '/platform-period-lib.php';
    platformPeriodGuard(false);
    if ($uri === rtrim(OCR_APP_PREFIX, '/')) { header('Location: ' . OCR_APP_PREFIX, true, 302); return true; }
    $rel = substr($uri, strlen(OCR_APP_PREFIX));
    $root = realpath(__DIR__ . '/apps/ocr');
    if ($root === false || !is_file($root . '/index.html')) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "El escáner OCR no está compilado en este servidor (ocr-build/build.mjs).\n";
        return true;
    }
    $file = $rel === '' ? realpath($root . '/index.html') : realpath($root . '/' . $rel);
    if ($file !== false && is_file($file) && strpos($file, $root . DIRECTORY_SEPARATOR) === 0) { drawdbSendFile($file, OCR_APP_PREFIX . ($rel === '' ? 'index.html' : $rel)); return true; }
    http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n";
    return true;
}
