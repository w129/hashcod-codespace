<?php
/**
 * WordCraft (https://github.com/storytold/wordcraft, MIT OR Apache-2.0, ArtCraft Team): a Word-style word processor written in Rust and compiled to
 * WebAssembly (wordcraft-build/). Served at /apps/wordcraft/ from the prebuilt, committed wordcraft-build/dist/ (no build step on the server or in the
 * desktop package, so the hosted platform and the downloadable edition ship the same files).
 * The platform only delivers static files; documents never reach the server. Same rules as drawDB (drawdb-app.php): any active platform period
 * (free or Pro), own strict CSP (WebAssembly allowed, no third-party hosts).
 */
require_once __DIR__ . '/drawdb-app.php';

const WORDCRAFT_APP_PREFIX = '/apps/wordcraft/';

/** Returns true when the request was answered. */
function wordcraftAppServe(string $uri): bool {
    if ($uri !== rtrim(WORDCRAFT_APP_PREFIX, '/') && strpos($uri, WORDCRAFT_APP_PREFIX) !== 0) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    require_once __DIR__ . '/platform-period-lib.php';
    platformPeriodGuard(false);
    require_once __DIR__ . '/account-addons-lib.php';
    accountAddonGuard('craft');   // Hashcod Craft is sold apart: only accounts an administrator assigned it to
    if ($uri === rtrim(WORDCRAFT_APP_PREFIX, '/')) { header('Location: ' . WORDCRAFT_APP_PREFIX, true, 302); return true; }
    $rel = substr($uri, strlen(WORDCRAFT_APP_PREFIX));
    $root = realpath(__DIR__ . '/wordcraft-build/dist');
    if ($root === false || !is_file($root . '/index.html')) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "WordCraft no está compilado en este servidor (wordcraft-build/).\n";
        return true;
    }
    if (substr($rel, -5) === '.wasm' && ($gz = realpath($root . '/' . $rel . '.gz')) !== false && is_file($gz) && strpos($gz, $root . DIRECTORY_SEPARATOR) === 0) {
        // The engine is ~53 MB raw: it is stored gzipped (~15 MB) and sent with Content-Encoding, or inflated for the rare client without gzip.
        drawdbHeaders('application/wasm', false);
        $plain = stripos((string)($_SERVER['HTTP_ACCEPT_ENCODING'] ?? ''), 'gzip') === false;
        if (!$plain) header('Content-Encoding: gzip');
        header('Vary: Accept-Encoding');
        while (ob_get_level()) ob_end_clean();
        if ($plain) { $body = gzdecode((string)file_get_contents($gz)); header('Content-Length: ' . strlen((string)$body)); if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') echo $body; }
        else { header('Content-Length: ' . (int)filesize($gz)); if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($gz); }
        return true;
    }
    $file = $rel === '' ? realpath($root . '/index.html') : realpath($root . '/' . $rel);
    if ($file !== false && is_file($file) && strpos($file, $root . DIRECTORY_SEPARATOR) === 0) { drawdbSendFile($file, WORDCRAFT_APP_PREFIX . ($rel === '' ? 'index.html' : $rel)); return true; }
    http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n";
    return true;
}
