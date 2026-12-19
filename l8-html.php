<?php
/**
 * HTML serving helpers for l8 codespace (native PHP pages, not a Vite/React SPA).
 */

if (!function_exists('envValue')) {
    @require_once __DIR__ . '/supabase.php';
}

/**
 * Public URL base path ending with "/".
 * Root PHP/Render → "/". GitHub Pages project site → "/l8-codespace/".
 * Override with L8_PUBLIC_BASE (e.g. "/app").
 */
function l8_public_base_path() {
    static $cachedBase = null;
    if ($cachedBase !== null) {
        return $cachedBase;
    }

    $override = '';
    if (function_exists('envValue')) {
        $override = (string) envValue('L8_PUBLIC_BASE', '');
    } else {
        $override = (string) (getenv('L8_PUBLIC_BASE') ?: '');
    }
    $override = trim($override);
    if ($override !== '') {
        if ($override === '/') {
            $cachedBase = '/';
            return '/';
        }
        $cachedBase = '/' . trim($override, '/') . '/';
        return $cachedBase;
    }

    $host = strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''));
    if ($host !== '' && strpos($host, 'github.io') !== false) {
        $cachedBase = '/l8-codespace/';
        return $cachedBase;
    }

    $cachedBase = '/';
    return '/';
}

/** Inicializa compresión de salida ligera (gzip/deflate) de forma segura. */
function l8_init_compression(): bool {
    if (headers_sent() || ob_get_level() > 0) {
        return false;
    }
    if (extension_loaded('zlib') && !ini_get('zlib.output_compression')) {
        return @ob_start('ob_gzhandler');
    }
    return @ob_start();
}

/** Emit Content-Type + cache headers for an HTML document response with micro-caching & ETag support. */
function l8_html_headers($ok = true, $cacheTtl = 0, $etag = null) {
    if (!headers_sent()) {
        http_response_code($ok ? 200 : 404);
        header('Content-Type: text/html; charset=utf-8');
        if ($cacheTtl > 0) {
            header('Cache-Control: public, max-age=' . (int)$cacheTtl . ', stale-while-revalidate=300');
        } else {
            header('Cache-Control: no-store, no-cache, must-revalidate');
        }
        header('X-L8-Serve: php-html');

        if ($etag !== null && $etag !== '') {
            $etag = '"' . trim($etag, '"') . '"';
            header('ETag: ' . $etag);
            header('Vary: Accept-Encoding');

            $ifNoneMatch = isset($_SERVER['HTTP_IF_NONE_MATCH']) ? trim($_SERVER['HTTP_IF_NONE_MATCH']) : '';
            if ($ifNoneMatch !== '' && ($ifNoneMatch === $etag || trim($ifNoneMatch, '"') === trim($etag, '"') || $ifNoneMatch === '*')) {
                http_response_code(304);
                while (ob_get_level()) {
                    ob_end_clean();
                }
                exit;
            }
        }
    }
}

/**
 * Apply the per-request CSP nonce to every script tag emitted by native PHP
 * pages, including dynamically injected compatibility scripts.
 */
function l8_apply_csp_nonce(string $html): string {
    if (!function_exists('securityCspNonce')) return $html;

    $nonce = htmlspecialchars((string) securityCspNonce(), ENT_QUOTES, 'UTF-8');
    if ($nonce === '' || $html === '') return $html;

    $length = strlen($html);
    $cursor = 0;
    $output = '';

    // Scan real HTML script elements instead of regex-replacing the whole
    // document. A global regex also matches text such as
    // const snippet = "<script data-demo='x'>";
    // inside JavaScript and can inject nonce="..." into that JS string,
    // causing production-only syntax errors when CSP is enabled.
    $findTagEnd = static function (string $source, int $start, int $sourceLength): ?int {
        $quote = null;
        for ($i = $start; $i < $sourceLength; $i++) {
            $ch = $source[$i];
            if ($quote !== null) {
                if ($ch === $quote) $quote = null;
                continue;
            }
            if ($ch === '"' || $ch === "'") {
                $quote = $ch;
                continue;
            }
            if ($ch === '>') return $i;
        }
        return null;
    };

    while ($cursor < $length) {
        if (!preg_match('/<(script|style)(?=[\s>\/])/i', $html, $nextTag, PREG_OFFSET_CAPTURE, $cursor)) {
            $output .= substr($html, $cursor);
            break;
        }
        $start = $nextTag[0][1];
        $tagName = strtolower($nextTag[1][0]);
        $prefixLength = strlen($tagName) + 1;

        $boundaryPos = $start + $prefixLength;
        $boundary = $boundaryPos < $length ? $html[$boundaryPos] : '';
        if ($boundary !== '' && !ctype_space($boundary) && $boundary !== '>' && $boundary !== '/') {
            $output .= substr($html, $cursor, $boundaryPos - $cursor);
            $cursor = $boundaryPos;
            continue;
        }

        $output .= substr($html, $cursor, $start - $cursor);
        $tagEnd = $findTagEnd($html, $start, $length);
        if ($tagEnd === null) {
            $output .= substr($html, $start);
            break;
        }

        $openingTag = substr($html, $start, $tagEnd - $start + 1);
        if (!preg_match('/\\bnonce\\s*=/i', $openingTag)) {
            $openingTag = substr($openingTag, 0, $prefixLength)
                . ' nonce="' . $nonce . '"'
                . substr($openingTag, $prefixLength);
        }
        $output .= $openingTag;

        // HTML treats everything up to the matching closing script tag as raw
        // text. Skip that entire region so "<script ...>" strings inside JS are
        // never interpreted as HTML tags by this nonce injector.
        $contentStart = $tagEnd + 1;
        $closeStart = stripos($html, '</' . $tagName, $contentStart);
        if ($closeStart === false) {
            $output .= substr($html, $contentStart);
            break;
        }

        $closeEnd = $findTagEnd($html, $closeStart, $length);
        if ($closeEnd === null) {
            $output .= substr($html, $contentStart);
            break;
        }

        $output .= substr($html, $contentStart, $closeEnd - $contentStart + 1);
        $cursor = $closeEnd + 1;
    }

    return $output;
}

/**
 * Require a PHP/HTML page file with HTML headers.
 * $file is a basename under the project root (e.g. "index.php", "gateway.php").
 */
function l8_entry_intro_cookie_name(): string {
    return 'hashcod_codespace_entry';
}

function l8_entry_intro_seen(): bool {
    return (string)($_COOKIE[l8_entry_intro_cookie_name()] ?? '') === '1';
}

function l8_entry_intro_cookie_options(int $expires = 0): array {
    $path = l8_public_base_path();
    $secure = (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off')
        || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
    return [
        'expires' => $expires,
        'path' => $path,
        'secure' => $secure,
        'httponly' => true,
        'samesite' => 'Lax',
    ];
}

function l8_entry_intro_commit(): void {
    setcookie(l8_entry_intro_cookie_name(), '1', l8_entry_intro_cookie_options(0));
}

function l8_entry_intro_consume(): bool {
    if (!l8_entry_intro_seen()) {
        return false;
    }
    $name = l8_entry_intro_cookie_name();
    setcookie($name, '', l8_entry_intro_cookie_options(time() - 3600));
    unset($_COOKIE[$name]);
    return true;
}

function l8_require_html_page($file, $ok = true, $cacheTtl = 0) {
    $file = basename((string) $file);
    $path = __DIR__ . '/' . $file;

    // Single-screen mode: the root route permanently renders only the
    // Hashcod Codespace presentation/access screen. The former platform page
    // (index.php) was removed; the name stays as the route key for the root.
    if ($file === 'index.php') {
        require_once __DIR__ . '/mldsa-access.php';
        l8_init_compression();
        l8_html_headers(true, 0);
        echo l8_apply_csp_nonce(mldsaGateHtml(l8_public_base_path(), true));
        exit;
    }
    if (!is_file($path)) {
        l8_html_not_found_page();
    }

    l8_init_compression();
    l8_html_headers($ok, $cacheTtl);

    // Buffer every native HTML page so CSP nonces can be injected consistently.
    ob_start();
    require $path;
    $html = (string) ob_get_clean();

    $pqcBase = htmlspecialchars(l8_public_base_path(), ENT_QUOTES, 'UTF-8');
    $pqcRuntimePath = __DIR__ . '/components/pqc-action-runtime.js';
    $pqcRuntimeJs = is_file($pqcRuntimePath) ? (string) @file_get_contents($pqcRuntimePath) : '';
    if ($pqcRuntimeJs !== '') $pqcRuntimeJs = str_ireplace('</script', '<\\/script', $pqcRuntimeJs);
    $pqcRuntimeTag = $pqcRuntimeJs !== ''
        ? '<script id="hashcod-pqc-action-preboot">' . $pqcRuntimeJs . '</script>'
        : '<script src="' . $pqcBase . 'components/pqc-action-runtime.js?v=20260928-pqcactions1" data-hashcod-pqc-action-runtime="true"></script>';
    $pqcHeadPos = strripos($html, '</head>');
    if ($pqcHeadPos !== false) {
        $html = substr($html, 0, $pqcHeadPos) . $pqcRuntimeTag . substr($html, $pqcHeadPos);
    } else {
        $html = $pqcRuntimeTag . $html;
    }

    if (strpos($html, 'data-hashcod-ui-sounds=') === false) {
        $soundBase = htmlspecialchars(l8_public_base_path(), ENT_QUOTES, 'UTF-8');
        $soundTag = '<script defer src="' . $soundBase . 'components/ui-interaction-sounds.js?v=20261006-ui-sounds1" data-hashcod-ui-sounds="true"></script>';
        $soundBodyPos = strripos($html, '</body>');
        $html = $soundBodyPos === false ? $html . $soundTag : substr($html, 0, $soundBodyPos) . $soundTag . substr($html, $soundBodyPos);
    }
    echo l8_apply_csp_nonce($html);
    exit;
}

/**
 * Friendly HTML document for unknown routes (never empty view-source, never Vite shell).
 * Used only when we intentionally return 404; preferred soft-landing is the main platform HTML.
 */
function l8_html_not_found_page() {
    l8_html_headers(false);
    $base = htmlspecialchars(l8_public_base_path(), ENT_QUOTES, 'UTF-8');
    echo '<!DOCTYPE html>' . "\n";
    echo '<html lang="es"><head><meta charset="UTF-8">' .
        '<meta name="viewport" content="width=device-width, initial-scale=1">' .
        '<title>l8 codespace</title>' .
        '<base href="' . $base . '">' .
        '<link rel="icon" href="favicon.svg?v=3" type="image/svg+xml">' .
        '<style nonce="' . htmlspecialchars(securityCspNonce(), ENT_QUOTES, 'UTF-8') . '">body{font-family:IBM Plex Sans,Segoe UI,sans-serif;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fff;color:#111}' .
        '.box{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}p{color:#666;margin:0 0 1.25rem;line-height:1.45}' .
        'a{color:#0b3d2e;font-weight:600;text-decoration:none}a:hover{text-decoration:underline}</style>' .
        '</head><body><div class="box">' .
        '<h1>l8 codespace</h1>' .
        '<p>Esta ruta no existe en la plataforma. Vuelve al inicio HTML nativo (PHP), no a un shell vacío de Vite/React.</p>' .
        '<p><a href="' . $base . '">Abrir plataforma</a></p>' .
        '</div></body></html>';
    exit;
}
