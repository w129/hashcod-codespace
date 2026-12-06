<?php
/**
 * Hashcod · Jupyter at https://<platform>/jupyter/: JupyterLab in the browser (JupyterLite, BSD-3-Clause) with the Python kernel
 * Pyodide (WebAssembly). Code runs in the user's own browser: the platform only delivers static files and never executes a
 * notebook, so nobody's code runs on the server that holds the platform's secrets. Hosted notebooks are stored per account.
 *
 * Built into jupyter/ (the folder matching the address, see the Caddyfile) when the image is built (Dockerfile: `jupyter lite build` with jupyter-lite/), after the web mode of
 * the JupyterLab Launcher package the owner supplied (MIT). Same access rule as the other browser apps: any active platform
 * period (free or Pro). Own CSP: WebAssembly and workers allowed. The main site path-pins jsDelivr; this page
 * keeps the host because the kernel and `%pip` fetch packages that are not a fixed path. Pyodide and scientific packages from cdn.jsdelivr.net;
 * `%pip install` from PyPI. Framed only by the platform itself.
 */
const JUPYTER_PREFIX = '/jupyter/';

/** The build lives at <docroot>/jupyter/: Caddy serves its .js/.wasm/.css straight from there (Caddyfile @static), this file the rest. */
function jupyterAppRoot(): string { return (string)(getenv('HASHCOD_JUPYTER_DIR') ?: __DIR__ . '/jupyter'); }

function jupyterAppHeaders(string $type, bool $html, string $inlineHashes = ''): void {
    header('Content-Type: ' . $type);
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    header('Cross-Origin-Resource-Policy: same-origin');
    // pages and configuration (jupyter-lite.json lists the extensions, all.json the starter files) are always revalidated, so a
    // deploy shows at once; other files can be kept an hour
    header('Cache-Control: ' . ($html ? 'no-cache' : 'public, max-age=3600'));
    // JupyterLab's bundles use eval in a few places and Pyodide compiles WebAssembly: both are needed for the kernel to start.
    // Go Dev Studio's module manager reads the Go module proxy and checksum database (proxy.golang.org, sum.golang.org).
    header("Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'" . $inlineHashes . " https://cdn.jsdelivr.net; worker-src 'self' blob:; "
        . "connect-src 'self' https://cdn.jsdelivr.net https://pypi.org https://files.pythonhosted.org https://proxy.golang.org https://sum.golang.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
        . "font-src 'self' data:; frame-src 'self' blob:; frame-ancestors 'self'; form-action 'self'; base-uri 'self'; object-src 'none'");
}

/** Returns true when the request was answered. */
function jupyterAppServe(string $uri): bool {
    if ($uri !== '/jupyter' && strpos($uri, JUPYTER_PREFIX) !== 0) return false;
    $accountStorage = $uri === JUPYTER_PREFIX . 'api/account-storage';
    $pluginCatalog = $uri === JUPYTER_PREFIX . 'api/plugin-catalog';
    if (!$accountStorage && !$pluginCatalog && !in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    if (getenv('HASHCOD_JUPYTER_OPEN') !== '1') {   // tests only: skip the platform period
        require_once __DIR__ . '/platform-period-lib.php';
        platformPeriodGuard(false);
        require_once __DIR__ . '/account-addons-lib.php';
        accountAddonGuard('jupyter');   // every signed-in account (accountAddonsWithPro); invited guests and visitors stay out
    }
    // Peak hours (platform-peak-lib.php): Jupyter MFA is a tool, so its entry page does not open in a TBU pause and is slow in ERDT;
    // a notebook that is already open keeps its files (they live in the browser).
    if (preg_match('#^' . preg_quote(JUPYTER_PREFIX, '#') . '[a-z]+/(?:index\.html)?$#D', $uri) === 1) { require_once __DIR__ . '/platform-peak-lib.php'; peakGuard(); }
    if ($pluginCatalog) {
        require_once __DIR__ . '/jupyter-plugin-catalog.php';
        jupyterPluginCatalogServe();
        return true;
    }
    if ($accountStorage) {
        require_once __DIR__ . '/jupyter-account-storage.php';
        jupyterStorageServe();
        return true;
    }
    if ($uri === '/jupyter') { header('Location: ' . JUPYTER_PREFIX, true, 302); return true; }
    $root = realpath(jupyterAppRoot());
    if ($root === false || !is_file($root . '/index.html')) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "Jupyter no está compilado en este servidor (jupyter lite build, ver docs/JUPYTER.md).\n";
        return true;
    }
    $rel = rawurldecode(substr($uri, strlen(JUPYTER_PREFIX)));
    $previewFrame = $rel === 'web-preview-frame';
    if ($previewFrame) $rel = 'extensions/@hashcod/jupyter-formats/static/web-preview/frame.html';
    if ($rel === '') { header('Location: ' . JUPYTER_PREFIX . 'lab/index.html', true, 302); return true; }
    $file = realpath($root . '/' . $rel);
    if ($file !== false && is_dir($file)) $file = realpath($file . '/index.html');
    if ($file === false || !is_file($file) || strpos($file, $root . DIRECTORY_SEPARATOR) !== 0) {
        http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n"; return true;
    }
    static $mimes = ['html' => 'text/html; charset=utf-8', 'js' => 'application/javascript; charset=utf-8', 'mjs' => 'application/javascript; charset=utf-8', 'css' => 'text/css; charset=utf-8',
        'json' => 'application/json; charset=utf-8', 'ipynb' => 'application/json; charset=utf-8', 'webmanifest' => 'application/manifest+json', 'map' => 'application/json; charset=utf-8',
        'svg' => 'image/svg+xml', 'png' => 'image/png', 'ico' => 'image/x-icon', 'woff' => 'font/woff', 'woff2' => 'font/woff2', 'ttf' => 'font/ttf', 'eot' => 'application/vnd.ms-fontobject',
        'wasm' => 'application/wasm', 'txt' => 'text/plain; charset=utf-8', 'yaml' => 'text/plain; charset=utf-8', 'yml' => 'text/plain; charset=utf-8', 'whl' => 'application/zip', 'py' => 'text/plain; charset=utf-8'];
    $ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
    // JupyterLite's pages carry small inline scripts (its configuration loader): exactly those are allowed, by their SHA-256, not any inline script
    $hashes = '';
    if ($ext === 'html' && preg_match_all('~<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>~is', (string)file_get_contents($file), $m)) {
        foreach (array_unique($m[1]) as $code) if (trim($code) !== '') $hashes .= " 'sha256-" . base64_encode(hash('sha256', $code, true)) . "'";
    }
    jupyterAppHeaders($mimes[$ext] ?? 'application/octet-stream', in_array($ext, ['html', 'json', 'ipynb', 'webmanifest'], true), $hashes);
    // RaaS (2026-12-02): an entry to Jupyter MFA is US$20, charged when one of its app pages (lab/, notebooks/, tree/…) is loaded —
    // never on the HEAD the platform's window sends to check access, nor on the preview frame or the files each page pulls in.
    if ($ext === 'html' && !$previewFrame && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && basename($file) === 'index.html' && dirname($file, 2) === $root) {
        require_once __DIR__ . '/platform-raas-lib.php';
        try { raasChargeEntry('m-jupyter'); }
        catch (RaasBudgetExceeded $e) {
            // la cuenta puso un límite de gasto y esta entrada lo pasaría: no se abre ni se cobra
            http_response_code(402);
            header('Content-Type: text/html; charset=utf-8');
            header('Cache-Control: no-store');
            header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'");
            while (ob_get_level()) ob_end_clean();
            echo '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Límite de gasto</title>'
                . '<body style="margin:0;display:grid;place-items:center;min-height:100vh;font:15px/1.5 system-ui,sans-serif;background:#fafafa;color:#18181b">'
                . '<main style="max-width:360px;padding:24px;text-align:center"><h1 style="font-size:18px;margin:0 0 8px">Llegaste a tu límite de gasto</h1>'
                . '<p style="margin:0;color:#52525b">Esta entrada a Jupyter MFA pasaría el límite del mes que guardaste (US$' . htmlspecialchars(number_format((float)$e->limit, 2)) . '). Súbelo en «Tu límite», en la pantalla principal, para entrar.</p></main></body></html>';
            return true;
        }
    }
    if ($previewFrame) {
        // Source files are rendered only in this opaque-origin document.
        header("Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'");
        header('Referrer-Policy: no-referrer');
        header('Cache-Control: no-store');
    }
    if (basename($file) === 'service-worker.js') header('Service-Worker-Allowed: ' . JUPYTER_PREFIX);
    header('Content-Length: ' . (int)filesize($file));
    while (ob_get_level()) ob_end_clean();
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($file);
    return true;
}
