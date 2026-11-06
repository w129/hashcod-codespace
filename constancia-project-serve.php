<?php
declare(strict_types=1);
/**
 * Serves tokenized projects (mode A, docs/PROYECTOS-TOKENIZADOS-ALOJADOS.md, step 3) from their isolated origin
 * https://<slug>.p.<domain>. Called first thing by the PHP routers: when the Host is not a project host it returns at
 * once and the platform carries on; when it is, it answers and exits, so no platform code (sessions, cookies, gates)
 * ever runs on a project origin.
 *
 * What a visitor gets is exactly what the constancia registers: files are read from the content-addressed store by the
 * SHA-512 recorded at upload. Only published projects whose constancia is vigente are served (revoked → 410). Every
 * response: CSP sandbox WITHOUT allow-same-origin (the page runs in an opaque origin: no cookies, no storage of the
 * project domain, no reach into the platform), nosniff, no-referrer, never Set-Cookie, request cookies ignored,
 * /api/* → 404, and a Hashcod-Constancia header plus a Link to the public verification page.
 */

/** The slug for a Host when it is <slug>.<projects domain>; '' for the bare projects domain; null for any other host. */
function constanciaProjectHostSlug(string $host): ?string {
    $host = strtolower((string)preg_replace('/:\d+$/', '', trim($host)));
    $domain = constanciaProjectsDomain();
    if ($host === $domain) return '';
    if (!str_ends_with($host, '.' . $domain)) return null;
    $label = substr($host, 0, -strlen($domain) - 1);
    return preg_match('/^[a-z0-9-]{1,63}$/', $label) ? $label : null;
}

function constanciaProjectContentType(string $path): string {
    static $types = ['html' => 'text/html; charset=utf-8', 'htm' => 'text/html; charset=utf-8', 'css' => 'text/css; charset=utf-8',
        'js' => 'text/javascript; charset=utf-8', 'mjs' => 'text/javascript; charset=utf-8', 'json' => 'application/json; charset=utf-8',
        'map' => 'application/json; charset=utf-8', 'webmanifest' => 'application/manifest+json; charset=utf-8', 'txt' => 'text/plain; charset=utf-8',
        'md' => 'text/markdown; charset=utf-8', 'csv' => 'text/csv; charset=utf-8', 'xml' => 'application/xml; charset=utf-8', 'svg' => 'image/svg+xml',
        'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'gif' => 'image/gif', 'webp' => 'image/webp', 'avif' => 'image/avif',
        'ico' => 'image/x-icon', 'bmp' => 'image/bmp', 'woff' => 'font/woff', 'woff2' => 'font/woff2', 'ttf' => 'font/ttf', 'otf' => 'font/otf',
        'mp3' => 'audio/mpeg', 'wav' => 'audio/wav', 'ogg' => 'audio/ogg', 'oga' => 'audio/ogg', 'm4a' => 'audio/mp4', 'flac' => 'audio/flac',
        'mp4' => 'video/mp4', 'webm' => 'video/webm', 'ogv' => 'video/ogg', 'mov' => 'video/quicktime', 'pdf' => 'application/pdf',
        'wasm' => 'application/wasm', 'glb' => 'model/gltf-binary', 'gltf' => 'model/gltf+json', 'zip' => 'application/zip'];
    return $types[strtolower(pathinfo($path, PATHINFO_EXTENSION))] ?? 'application/octet-stream';
}

/** Headers every project-origin response carries. */
function constanciaProjectBaseHeaders(): array {
    return [
        // Opaque origin: scripts, forms and popups work, but the page has no cookies or storage of its own and cannot
        // act as part of the platform. Only the platform itself may frame it.
        'Content-Security-Policy' => 'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads; frame-ancestors \'self\' https://' . constanciaDomain(),
        'X-Content-Type-Options' => 'nosniff',
        'Referrer-Policy' => 'no-referrer',
        'Strict-Transport-Security' => 'max-age=31536000',
        'Cross-Origin-Resource-Policy' => 'cross-origin',
        // The sandboxed page's origin is opaque ("null"): its own module scripts, fonts and fetches are CORS requests.
        'Access-Control-Allow-Origin' => '*',
        'Permissions-Policy' => 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=()',
    ];
}

/** Where anyone reports a project: the platform's /denunciar, prefilled with the project's address. */
function constanciaProjectReportUrl(string $slug): string { return 'https://' . constanciaDomain() . '/denunciar?p=' . rawurlencode($slug); }

/** One of the platform's own pages on a project origin (not found, revoked, unavailable, file index). */
function constanciaProjectPage(int $status, string $title, string $bodyHtml, ?string $number = null): array {
    $e = fn(string $s) => htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $home = 'https://' . constanciaDomain();
    $verify = $number ? '<a class="pb" href="' . $e(constanciaVerifyUrl($number)) . '">Verificar la constancia ' . $e($number) . '</a>' : '';
    // Tokens and spacing of components/constancia-verify.css, inlined: this origin never loads platform assets.
    $html = '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'
        . '<title>' . $e($title) . ' · Hashcod</title><style>'
        . ':root{color-scheme:light;--ink:#141413;--on-ink:#fff;--muted:#6b6b66;--line:#e3e3de;--bg:#f6f6f3;--surface:#fff;--bad:#b3261e}'
        . '@media (prefers-color-scheme:dark){:root{color-scheme:dark;--ink:#ecebe6;--on-ink:#141413;--muted:#a3a29b;--line:#34342f;--bg:#121211;--surface:#1c1c1a;--bad:#ff8a80}}'
        . '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}'
        . 'main{max-width:640px;margin:0 auto;padding:48px 16px 60px}.pc{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:22px 20px}'
        . '.pk{margin:0;color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.06em}h1{margin:6px 0 10px;font-size:24px;letter-spacing:-.02em}'
        . 'p{margin:0 0 10px}ul{margin:12px 0 0;padding:0;list-style:none;border:1px solid var(--line);border-radius:10px}li{border-bottom:1px solid var(--line)}li:last-child{border-bottom:0}'
        . 'li a{display:flex;justify-content:space-between;gap:12px;padding:10px 12px;color:var(--ink);text-decoration:none;overflow-wrap:anywhere}li a:hover{background:var(--bg)}li small{color:var(--muted);white-space:nowrap}'
        . '.pa{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}.pa a{display:inline-flex;align-items:center;min-height:40px;padding:8px 14px;border-radius:10px;font-weight:600;font-size:14px;text-decoration:none;color:var(--ink);box-shadow:inset 0 0 0 1px var(--line)}'
        . '.pa a.pb{background:var(--ink);color:var(--on-ink);box-shadow:none}a:focus-visible{outline:2px solid var(--ink);outline-offset:2px}.bad{color:var(--bad)}'
        . '</style></head><body><main><div class="pc"><p class="pk">Proyecto tokenizado · Hashcod</p><h1>' . $e($title) . '</h1>' . $bodyHtml
        . '<div class="pa">' . $verify . '<a href="' . $e($home . '/constancias') . '">Qué son las constancias</a>'
        . '<a href="' . $e($GLOBALS['constanciaProjectReportHref'] ?? ($home . '/denunciar')) . '">Denunciar</a></div></div></main></body></html>';
    return ['status' => $status, 'headers' => ['Content-Type' => 'text/html; charset=utf-8', 'Cache-Control' => 'no-store',
        // Our own pages need no script at all.
        'Content-Security-Policy' => "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"],
        'body' => $html];
}

/** A small list of the project's files, shown at "/" when the project has no index.html. */
function constanciaProjectIndexPage(array $project, array $files): array {
    $e = fn(string $s) => htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $size = fn(int $b) => $b < 1024 ? $b . ' B' : ($b < 1048576 ? round($b / 1024, 1) . ' KB' : round($b / 1048576, 1) . ' MB');
    $items = '';
    foreach ($files as $f) $items .= '<li><a href="/' . $e(implode('/', array_map('rawurlencode', explode('/', (string)$f['path'])))) . '"><span>' . $e((string)$f['path']) . '</span><small>' . $size((int)$f['size']) . '</small></a></li>';
    $page = constanciaProjectPage(200, (string)$project['slug'], '<p>Estos son los archivos del proyecto. Cada uno es exactamente el que registra su constancia (SHA-512).</p><ul>' . $items . '</ul>', (string)$project['number']);
    $page['headers']['Cache-Control'] = 'public, max-age=60';
    return $page;
}

/**
 * Decides the response for a request on a project origin. Pure apart from the database and the blob store, so the tests
 * call it directly. Returns ['status', 'headers', 'body'] or, for a file, 'file' (the blob path) instead of 'body'.
 */
function constanciaProjectResolve(PDO $pdo, string $slug, string $method, string $rawPath, string $ifNoneMatch = '', string $range = ''): array {
    $base = constanciaProjectBaseHeaders();
    $with = function (array $r) use (&$base): array { $r['headers'] = array_merge($base, $r['headers']); return $r; };
    if ($method === 'OPTIONS') return $with(['status' => 204, 'headers' => ['Allow' => 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Methods' => 'GET, HEAD', 'Access-Control-Max-Age' => '600', 'Cache-Control' => 'no-store'], 'body' => '']);
    if ($method !== 'GET' && $method !== 'HEAD') return $with(['status' => 405, 'headers' => ['Allow' => 'GET, HEAD, OPTIONS', 'Content-Type' => 'text/plain; charset=utf-8', 'Cache-Control' => 'no-store'], 'body' => "Método no permitido\n"]);
    $notFound = fn(?string $number = null) => $with(constanciaProjectPage(404, 'No encontrado', '<p>Aquí no hay ningún archivo con esa dirección.</p>', $number));
    if ($slug === '' || constanciaProjectSlugError($slug) !== null) return $notFound();
    $GLOBALS['constanciaProjectReportHref'] = constanciaProjectReportUrl($slug);   // «Denunciar» on this origin's own pages
    $project = constanciaProjectBySlug($pdo, $slug);
    if ($project && $project['status'] === 'taken_down') {
        $base['Hashcod-Constancia'] = (string)$project['number'];
        $base['Link'] = '<' . constanciaVerifyUrl((string)$project['number']) . '>; rel="describedby"';
    }
    if ($project && $project['status'] === 'taken_down') return $with(constanciaProjectPage(451, 'Retirado por el administrador', '<p>El administrador de Hashcod retiró este proyecto tras revisar una denuncia.</p>', (string)$project['number']));
    if (!$project || $project['status'] !== 'published') return $with(constanciaProjectPage(404, 'Proyecto no publicado', '<p>No hay ningún proyecto publicado con este nombre.</p>'));
    $number = (string)$project['number'];
    $base['Hashcod-Report'] = constanciaProjectReportUrl((string)$project['slug']);
    $st = $pdo->prepare('SELECT status FROM constancias WHERE number = ?');
    $st->execute([$number]);
    $constanciaStatus = (string)$st->fetchColumn();
    $base['Hashcod-Constancia'] = $number;
    $base['Link'] = '<' . constanciaVerifyUrl($number) . '>; rel="describedby"';
    if ($constanciaStatus !== 'vigente') return $with(constanciaProjectPage(410, 'Constancia revocada', '<p class="bad">La constancia de este proyecto fue revocada, así que el proyecto ya no se publica.</p>', $number));

    // over this month's traffic limit: nothing is served until the next month
    if (constanciaProjectUsage($pdo, $number)['over']) {
        $page = constanciaProjectPage(503, 'Límite de tráfico del mes', '<p>Este proyecto alcanzó su límite de tráfico de este mes. Vuelve a estar disponible el día 1 del mes que viene.</p>', $number);
        $page['headers']['Retry-After'] = (string)constanciaProjectSecondsToNextMonth();
        return $with($page);
    }
    $path = rawurldecode($rawPath);
    if ($path === '' || $path[0] !== '/') $path = '/' . $path;
    if ($path === '/api' || str_starts_with($path, '/api/')) return $notFound($number);
    $relative = substr($path, 1);
    $files = constanciaProjectFiles($pdo, $number);
    $byPath = array_column($files, null, 'path');
    if ($relative === '' || str_ends_with($relative, '/')) {
        $relative .= 'index.html';
        if (!isset($byPath[$relative]) && $relative === 'index.html') return $with(constanciaProjectIndexPage($project, $files));
    }
    if (!constanciaProjectPathOk($relative)) return $notFound($number);
    if (!isset($byPath[$relative])) {
        if (isset($byPath[$relative . '/index.html'])) return $with(['status' => 308, 'headers' => ['Location' => '/' . implode('/', array_map('rawurlencode', explode('/', $relative))) . '/', 'Cache-Control' => 'public, max-age=300'], 'body' => '']);
        return $notFound($number);
    }
    $file = $byPath[$relative];
    $blob = constanciaProjectBlobPath((string)$file['sha512']);
    if (!constanciaProjectBlobEnsure((string)$file['sha512'], $pdo)) return $with(constanciaProjectPage(503, 'Archivo no disponible', '<p>El archivo está registrado pero ahora mismo no se puede leer. Inténtalo más tarde.</p>', $number));
    $size = (int)$file['size'];
    $etag = '"' . substr((string)$file['sha512'], 0, 64) . '"';
    $headers = ['Content-Type' => constanciaProjectContentType($relative), 'ETag' => $etag, 'Cache-Control' => 'public, max-age=300, must-revalidate',
        'Accept-Ranges' => 'bytes', 'Repr-Digest' => 'sha-512=:' . base64_encode(hex2bin((string)$file['sha512'])) . ':'];
    $matches = array_map(fn($t) => trim(preg_replace('/^W\//', '', trim($t))), explode(',', $ifNoneMatch));
    if ($ifNoneMatch !== '' && (in_array($etag, $matches, true) || in_array('*', $matches, true))) return $with(['status' => 304, 'headers' => $headers, 'body' => '']);
    if ($range !== '' && preg_match('/^bytes=(\d*)-(\d*)$/', trim($range), $m) && ($m[1] !== '' || $m[2] !== '')) {
        if ($m[1] === '') { $start = max(0, $size - (int)$m[2]); $end = $size - 1; }
        else { $start = (int)$m[1]; $end = $m[2] === '' ? $size - 1 : min((int)$m[2], $size - 1); }
        if ($start > $end || $start >= $size) return $with(['status' => 416, 'headers' => ['Content-Range' => 'bytes */' . $size, 'Cache-Control' => 'no-store'], 'body' => '']);
        return $with(['status' => 206, 'headers' => $headers + ['Content-Range' => "bytes $start-$end/$size", 'Content-Length' => (string)($end - $start + 1)], 'file' => $blob, 'offset' => $start, 'length' => $end - $start + 1, 'number' => $number]);
    }
    return $with(['status' => 200, 'headers' => $headers + ['Content-Length' => (string)$size], 'file' => $blob, 'offset' => 0, 'length' => $size, 'number' => $number]);
}

/** The visitor's IP: Railway's X-Real-IP as Caddy forwards it (only trusted from the local proxy), else the peer. */
function constanciaProjectClientIp(): string {
    $peer = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    $forwarded = trim((string)($_SERVER['HTTP_X_L8_RAILWAY_REAL_IP'] ?? ''));
    return in_array($peer, ['127.0.0.1', '::1'], true) && filter_var($forwarded, FILTER_VALIDATE_IP) ? $forwarded : $peer;
}

/**
 * Per-IP request budget on project origins (default 600 a minute, HASHCOD_PROJECT_RATE_PER_MIN), so nobody can drain
 * the platform's bandwidth by hammering a published file. $inc(key, ttl) returns the new count; APCu by default
 * (production); without APCu every request is allowed (local runs only).
 */
function constanciaProjectRateAllowed(string $ip, ?callable $inc = null, ?int $now = null): bool {
    $limit = max(1, (int)(getenv('HASHCOD_PROJECT_RATE_PER_MIN') ?: 600));
    $inc ??= static function (string $key, int $ttl): int {
        if (!function_exists('apcu_inc') || !(bool)ini_get('apc.enabled') || (PHP_SAPI === 'cli' && !(bool)ini_get('apc.enable_cli'))) return 0;
        apcu_add($key, 0, $ttl);
        return (int)apcu_inc($key);
    };
    $window = intdiv($now ?? time(), 60);
    return $inc('hcp_rate:' . hash('sha256', $ip) . ':' . $window, 120) <= $limit;
}

/** Front-controller hook: serves and exits on a project host, returns otherwise. */
function constanciaProjectHostServe(): void {
    $host = (string)($_SERVER['HTTP_HOST'] ?? '');
    // Cheap pre-check so ordinary platform requests do not load the constancia library.
    $configured = strtolower(trim((string)getenv('HASHCOD_PROJECTS_DOMAIN')));
    if ($configured !== '' ? !str_contains(strtolower($host), $configured) : !preg_match('/(^|\.)p\./i', $host)) return;
    require_once __DIR__ . '/constancia-projects.php';
    $slug = constanciaProjectHostSlug($host);
    if ($slug === null) return;
    $_COOKIE = [];   // a project origin never reads the visitor's cookies
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    $rawPath = parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
    if (!constanciaProjectRateAllowed(constanciaProjectClientIp())) {
        $r = constanciaProjectPage(429, 'Demasiadas peticiones', '<p>Has hecho demasiadas peticiones a este proyecto en poco tiempo. Espera un minuto y vuelve a intentarlo.</p>');
        $r['headers'] = array_merge(constanciaProjectBaseHeaders(), $r['headers'], ['Retry-After' => '60']);
        header_remove(); http_response_code(429);
        foreach ($r['headers'] as $name => $value) header($name . ': ' . $value);
        if ($method !== 'HEAD') echo $r['body'];
        exit;
    }
    try {
        $pdo = constanciaDb();
        $r = constanciaProjectResolve($pdo, $slug, $method, is_string($rawPath) ? $rawPath : '/', (string)($_SERVER['HTTP_IF_NONE_MATCH'] ?? ''), (string)($_SERVER['HTTP_RANGE'] ?? ''));
    } catch (Throwable $e) {
        error_log('[projects] ' . $e->getMessage());
        $r = constanciaProjectPage(503, 'Servicio no disponible', '<p>No se pudo abrir el proyecto ahora mismo. Inténtalo en unos minutos.</p>');
        $r['headers'] = array_merge(constanciaProjectBaseHeaders(), $r['headers']);
    }
    header_remove();
    http_response_code($r['status']);
    foreach ($r['headers'] as $name => $value) header($name . ': ' . $value);
    // this month's traffic: the bytes of a served file, and a visit when it is a page (counting never blocks serving)
    if (isset($r['file'], $r['number']) && $method === 'GET') {
        try { constanciaProjectUsageRecord($pdo, (string)$r['number'], (int)$r['length'], $r['status'] === 200 && str_starts_with((string)$r['headers']['Content-Type'], 'text/html')); }
        catch (Throwable $e) { error_log('[projects] usage: ' . $e->getMessage()); }
    }
    if ($method !== 'HEAD') {
        if (isset($r['file'])) {
            $fh = fopen($r['file'], 'rb');
            if ($fh) { if ($r['offset']) fseek($fh, $r['offset']); $left = $r['length']; while ($left > 0 && !feof($fh)) { $chunk = fread($fh, min(65536, $left)); if ($chunk === false) break; echo $chunk; $left -= strlen($chunk); } fclose($fh); }
        } else echo $r['body'];
    }
    exit;
}
