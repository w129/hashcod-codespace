<?php
/**
 * Endurecimiento de superficie de ataque — l8 codespace.
 * Rate limit, IP limiting, CORS, headers, path deny, input sanity, auth gates.
 */

if (!function_exists('envValue')) {
    require_once __DIR__ . '/supabase.php';
}
if (!function_exists('secretGet')) {
    require_once __DIR__ . '/secrets.php';
}
require_once __DIR__ . '/cache.php';
if (!function_exists('cfTurnstileConfig')) {
    require_once __DIR__ . '/cloudflare-turnstile.php';
}
if (!function_exists('threatIntelCheckIp')) {
    require_once __DIR__ . '/threat-intel.php';
}
if (!function_exists('gateEnter')) {
    require_once __DIR__ . '/abuse-gate.php';
}
if (!function_exists('circuitBreakerGetStatus')) {
    require_once __DIR__ . '/circuit-breaker.php';
}
if (!function_exists('resilientProxyFetch')) {
    require_once __DIR__ . '/resilient-proxy.php';
}
if (!function_exists('vulnerabilityAuditManifest')) {
    require_once __DIR__ . '/vulnerability-auditor.php';
}

/** Headers de seguridad + ocultar fingerprint de PHP. */
function securityCspNonce(): string {
    static $nonce = null;
    if ($nonce === null) {
        $nonce = rtrim(strtr(base64_encode(random_bytes(18)), '+/', '-_'), '=');
    }
    return $nonce;
}

function securityDeskcommFrameSource(): string {
    $raw = function_exists('secretGet')
        ? (string) secretGet('DESKCOMM_CRM_URL', '')
        : (function_exists('envValue') ? (string) envValue('DESKCOMM_CRM_URL', '') : '');
    $raw = trim($raw);
    if ($raw === '') return '';

    $parts = @parse_url($raw);
    $scheme = strtolower((string)($parts['scheme'] ?? ''));
    $host = strtolower((string)($parts['host'] ?? ''));
    $port = isset($parts['port']) ? (int)$parts['port'] : null;
    if (!in_array($scheme, ['http', 'https'], true) || $host === '') return '';
    if (!preg_match('/^[a-z0-9.-]+$/i', $host)) return '';

    $origin = $scheme . '://' . $host;
    if ($port !== null && $port > 0 && $port <= 65535) {
        $origin .= ':' . $port;
    }
    return $origin;
}

/** Exact HTTPS origins only: configured providers never become scheme wildcards. */
function securityCspOrigin(string $url): string {
    $parts = @parse_url(trim($url));
    $host = strtolower((string)($parts['host'] ?? ''));
    if (($parts['scheme'] ?? '') !== 'https' || !preg_match('/^[a-z0-9.-]+$/', $host)
        || isset($parts['user']) || isset($parts['pass']) || isset($parts['fragment'])) return '';
    if (filter_var($host, FILTER_VALIDATE_IP) || $host === 'localhost' || str_ends_with($host, '.internal')) return '';
    $port = isset($parts['port']) ? (int)$parts['port'] : 443;
    if ($port < 1 || $port > 65535) return '';
    return 'https://' . $host . ($port === 443 ? '' : ':' . $port);
}

/** The Supabase Edge Function behind Files (hashcod-shared-cloud.php): its project issues the signed upload URLs. */
const HASHCOD_SHARED_CLOUD_EDGE_DEFAULT = 'https://azzzmfwoqcbvsfjvmqyz.supabase.co/functions/v1/hashcod-shared-cloud';
function securitySharedCloudEdgeUrl(): string {
    $value = getenv('HASHCOD_SHARED_CLOUD_URL');
    return rtrim(is_string($value) && trim($value) !== '' ? trim($value) : HASHCOD_SHARED_CLOUD_EDGE_DEFAULT, '/');
}

function securityCspProviderOrigins(): array {
    // SUPABASE_URL (platform storage) and the Files edge function's project, which signs the direct
    // uploads the browser PUTs to. Without the latter, a deploy that never set SUPABASE_URL (Railway)
    // blocked every Files upload in the browser and silently fell back to "saved on this device".
    $origins = [];
    foreach ([(string)secretGet('SUPABASE_URL', ''), securitySharedCloudEdgeUrl()] as $url) {
        $origin = securityCspOrigin($url);
        if ($origin === '') continue;
        $origins[] = $origin;
        // Signed direct uploads use Supabase's project-specific storage origin.
        if (preg_match('#^https://([a-z0-9-]+)\.supabase\.co$#', $origin, $match)) {
            $origins[] = 'https://' . $match[1] . '.storage.supabase.co';
        }
    }
    return array_values(array_unique($origins));
}

/** jsDelivr paths the SPA actually loads. A source that ends in / matches that directory and below, not the whole CDN. */
function securityCspJsdelivrScriptSources(): string {
    return implode(' ', [
        'https://cdn.jsdelivr.net/pyodide/v0.28.3/full/',
        'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/',
        'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/',
        'https://cdn.jsdelivr.net/npm/tesseract.js-core@v5.1.1/',
    ]);
}

function securityCspJsdelivrConnectSources(): string {
    return securityCspJsdelivrScriptSources()
        . ' https://cdn.jsdelivr.net/npm/@tesseract.js-data/'
        . ' https://cdn.jsdelivr.net/npm/world-atlas@2/';
}

function securityCspConnectSources(): string {
    $sources = ["'self'", 'https://challenges.cloudflare.com', securityCspJsdelivrConnectSources(), 'https://api.github.com', 'https://celestrak.org', 'https://earthquake.usgs.gov', 'https://api.wheretheiss.at', 'https://nominatim.openstreetmap.org', 'https://api.spacexdata.com', 'https://tiles.openfreemap.org'];   // OpenFreeMap: the Ubicación map (style, vector tiles, glyphs, sprites)
    $providers = securityCspProviderOrigins();
    $sources[] = 'wss://hashcod-skill-chat-production.up.railway.app';
    $sources = array_merge($sources, $providers);
    if ($providers !== []) $sources[] = 'wss://' . substr($providers[0], 8);
    return implode(' ', array_unique($sources));
}

function securityApplyHeaders() {
    static $done = false;
    if ($done) return;
    $done = true;

    @ini_set('expose_php', '0');
    @ini_set('display_errors', '0');
    @ini_set('display_startup_errors', '0');
    @ini_set('log_errors', '1');
    header_remove('X-Powered-By');

    if (!headers_sent()) {
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: DENY');
        header('Referrer-Policy: strict-origin-when-cross-origin');
        header('Permissions-Policy: camera=(self), microphone=(), geolocation=(self), payment=(), usb=()');      // camera (OCR scanner) and geolocation (Ubicación en tiempo real) only for this origin; other origins and the microphone stay blocked
        header('Cross-Origin-Opener-Policy: same-origin');
        header('Cross-Origin-Resource-Policy: same-origin');
        header('X-DNS-Prefetch-Control: off');
        header('X-Permitted-Cross-Domain-Policies: none');
        $https = securityIsHttps();
        if ($https) {
            header('Strict-Transport-Security: max-age=31536000; includeSubDomains; preload');
        }
        header(
            "Content-Security-Policy: default-src 'self'; " .
            "base-uri 'self'; " .
            "frame-ancestors 'none'; " .
            "object-src 'none'; " .
            "form-action 'self'; " .
            "img-src 'self' data: blob: https://avatars.githubusercontent.com https://images.unsplash.com https://img.icons8.com https://tiles.openfreemap.org https://i.ytimg.com https://i.vimeocdn.com " . implode(' ', securityCspProviderOrigins()) . "; " .
            "font-src 'self' data: https://fonts.gstatic.com; " .
            "style-src 'self' 'nonce-" . securityCspNonce() . "' https://fonts.googleapis.com; " .
            // Layout attributes across the shell. Removing this is the migration in SECURITY.md. script-src-attr 'none' still blocks event handlers.
            "style-src-attr 'unsafe-inline'; " .
            "script-src 'self' 'nonce-" . securityCspNonce() . "' 'wasm-unsafe-eval' https://challenges.cloudflare.com " . securityCspJsdelivrScriptSources() . "; " .
            "script-src-attr 'none'; " .
            "connect-src " . securityCspConnectSources() . "; " .
            "frame-src 'self' https://challenges.cloudflare.com https://apps.p.hashcodcodespace.dev https://www.youtube-nocookie.com https://player.vimeo.com" . (securityDeskcommFrameSource() !== '' ? ' ' . securityDeskcommFrameSource() : '') . "; " .
            "worker-src 'self' blob:; " .
            "media-src 'self' blob:;"
        );
        header('Server: l8');
    }
}

function securityIsHttps() {
    // Railway terminates TLS before Caddy's HTTP listener. Caddy stamps this
    // private header from the edge protocol, replacing any client-supplied value.
    $railwayHttps = trim((string)getenv('RAILWAY_ENVIRONMENT_ID')) !== ''
        && in_array((string)($_SERVER['REMOTE_ADDR'] ?? ''), ['127.0.0.1', '::1'], true)
        && strtolower(trim((string)($_SERVER['HTTP_X_L8_RAILWAY_PROTO'] ?? ''))) === 'https';
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower((string)$_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https')
        || $railwayHttps
        || (isset($_SERVER['SERVER_PORT']) && (int)$_SERVER['SERVER_PORT'] === 443);
}

/**
 * CORS bien configurado:
 * - Por defecto same-origin (sin ACAO *).
 * - Allowlist exacta vía L8_CORS_ORIGINS.
 * - Preflight refleja solo orígenes permitidos + headers necesarios.
 */
function securityApplyCors() {
    $originsRaw = function_exists('secretGet')
        ? secretGet('L8_CORS_ORIGINS', '')
        : (function_exists('envValue') ? envValue('L8_CORS_ORIGINS', '') : '');
    $allow = [];
    if ($originsRaw !== '') {
        foreach (explode(',', $originsRaw) as $o) {
            $o = trim($o);
            if ($o !== '' && preg_match('#^https?://[a-z0-9.-]+(:\d+)?$#i', $o)) {
                $allow[] = rtrim($o, '/');
            }
        }
    }
    $reqOrigin = isset($_SERVER['HTTP_ORIGIN']) ? rtrim((string)$_SERVER['HTTP_ORIGIN'], '/') : '';
    $matched = ($allow !== [] && $reqOrigin !== '' && in_array($reqOrigin, $allow, true));

    if ($matched) {
        header('Access-Control-Allow-Origin: ' . $reqOrigin);
        header('Vary: Origin');
        header('Access-Control-Allow-Credentials: true');
        header('Access-Control-Expose-Headers: Retry-After, X-L8-Request-Id');
    }
    // Sin allowlist / sin match: no emitir ACAO (navegador = same-origin).
    header('Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Authorization, Content-Type, X-L8-Tokens-Guest, X-Requested-With, X-L8-CSRF, X-L8-Admin');
    header('Access-Control-Max-Age: 600');
}

/**
 * Comprueba si una dirección IP pertenece a un bloque CIDR (IPv4 o IPv6).
 */
function securityIpInCidr(string $ip, string $cidr): bool {
    $ip = trim($ip);
    $cidr = trim($cidr);
    if (strpos($cidr, '/') === false) {
        return $ip === $cidr;
    }
    list($subnet, $bits) = explode('/', $cidr, 2);
    $bits = (int)$bits;

    // IPv4
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) && filter_var($subnet, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
        if ($bits < 0 || $bits > 32) return false;
        $ipLong = ip2long($ip);
        $subnetLong = ip2long($subnet);
        if ($ipLong === false || $subnetLong === false) return false;
        $mask = $bits === 0 ? 0 : (~((1 << (32 - $bits)) - 1));
        return ($ipLong & $mask) === ($subnetLong & $mask);
    }

    // IPv6
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) && filter_var($subnet, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6)) {
        if ($bits < 0 || $bits > 128) return false;
        $ipBin = inet_pton($ip);
        $subnetBin = inet_pton($subnet);
        if ($ipBin === false || $subnetBin === false) return false;
        $bytes = (int)($bits / 8);
        $remainderBits = $bits % 8;
        if ($bytes > 0) {
            if (substr($ipBin, 0, $bytes) !== substr($subnetBin, 0, $bytes)) {
                return false;
            }
        }
        if ($remainderBits > 0) {
            $mask = 0xFF << (8 - $remainderBits);
            $ipByte = ord($ipBin[$bytes]);
            $subnetByte = ord($subnetBin[$bytes]);
            if (($ipByte & $mask) !== ($subnetByte & $mask)) {
                return false;
            }
        }
        return true;
    }

    return false;
}

function securityIsTrustedProxy(string $ip): bool {
    static $trustedCidrs = [
        '127.0.0.0/8',
        '10.0.0.0/8',
        '172.16.0.0/12',
        '192.168.0.0/16',
        '169.254.0.0/16',
        '::1/128',
        'fc00::/7',
        'fe80::/10',
        '173.245.48.0/20',
        '103.21.244.0/22',
        '103.22.200.0/22',
        '103.31.4.0/22',
        '141.101.64.0/18',
        '108.162.192.0/18',
        '190.93.240.0/20',
        '188.114.96.0/20',
        '197.234.240.0/22',
        '198.41.128.0/17',
        '162.158.0.0/15',
        '104.16.0.0/13',
        '104.24.0.0/14',
        '172.64.0.0/13',
        '131.0.72.0/22',
        '2400:cb00::/32',
        '2606:4700::/32',
        '2803:f800::/32',
        '2405:b500::/32',
        '2405:8100::/32',
        '2a06:98c0::/29',
        '2c0f:f248::/32'
    ];

    foreach ($trustedCidrs as $cidr) {
        if (securityIpInCidr($ip, $cidr)) {
            return true;
        }
    }
    return false;
}

/**
 * IP del cliente con validación estricta de proxy confiable (anti-spoofing).
 */
function securityClientIp() {
    $remoteAddr = $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1';
    $remoteAddr = trim((string)$remoteAddr);

    $trust = strtolower((string) (
        function_exists('secretGet') ? secretGet('L8_TRUST_PROXY', '1') : '1'
    ));
    $trustConfigured = !in_array($trust, ['0', 'false', 'no', 'off'], true);

    $candidates = [];
    $runningOnRailway = trim((string)getenv('RAILWAY_ENVIRONMENT_ID')) !== '';

    if ($trustConfigured && securityIsTrustedProxy($remoteAddr)) {
        if ($runningOnRailway && $remoteAddr === '127.0.0.1') {
            // Caddy copies Railway's edge-provided X-Real-IP into this private
            // hop header. Prefer it over X-Forwarded-For so Railway's own proxy
            // address is never mistaken for the visitor and reputation-blocked.
            if (!empty($_SERVER['HTTP_X_L8_RAILWAY_REAL_IP'])) {
                $candidates[] = $_SERVER['HTTP_X_L8_RAILWAY_REAL_IP'];
            }
        } else {
            if (!empty($_SERVER['HTTP_CF_CONNECTING_IP'])) {
                $candidates[] = $_SERVER['HTTP_CF_CONNECTING_IP'];
            }
            if (!empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
                $parts = explode(',', (string)$_SERVER['HTTP_X_FORWARDED_FOR']);
                if (!empty($parts[0])) $candidates[] = trim($parts[0]);
            }
            if (!empty($_SERVER['HTTP_X_REAL_IP'])) {
                $candidates[] = $_SERVER['HTTP_X_REAL_IP'];
            }
        }
    }
    if ($remoteAddr !== '') {
        $candidates[] = $remoteAddr;
    }

    foreach ($candidates as $ip) {
        $ip = trim((string)$ip);
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
            return $ip;
        }
        if (filter_var($ip, FILTER_VALIDATE_IP)) {
            return $ip;
        }
    }
    return '127.0.0.1';
}

function securityIsScannerUa($ua) {
    $ua = strtolower((string)$ua);
    if ($ua === '') return false;
    $needles = [
        'sqlmap', 'nikto', 'nmap', 'masscan', 'zgrab', 'dirbuster', 'gobuster',
        'wfuzz', 'ffuf', 'acunetix', 'nessus', 'openvas', 'burpsuite', 'burp ',
        'w3af', 'havij', 'appscan', 'qualys', 'whatweb', 'wpscan', 'nuclei',
        'httpx', 'jaeles', 'feroxbuster', 'dirsearch',
        'libwww-perl', 'scrapy',
        'scanner', 'vulnerability', 'security.scanner', 'pentest'
    ];
    foreach ($needles as $n) {
        if (strpos($ua, $n) !== false) return true;
    }
    return false;
}

function securityRateDir() {
    // Tests set this so one suite's traffic does not spend the next suite's rate-limit budget.
    $override = getenv('HASHCOD_SECURITY_DIR');
    $dir = is_string($override) && $override !== '' ? $override : __DIR__ . '/data_storage/security';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    @chmod($dir, 0700);
    return $dir;
}

/**
 * Partición de disco de 2 niveles para rate limit y bans (data_storage/security/shards/ab/cd/...).
 */
function securityShardPath(string $prefix, string $safeKey): string {
    $hash = hash('sha256', $prefix . '_' . $safeKey);
    $d1 = substr($hash, 0, 2);
    $d2 = substr($hash, 2, 2);
    $dir = securityRateDir() . '/shards/' . $d1 . '/' . $d2;
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    return $dir . '/' . $prefix . '_' . substr($hash, 4, 28) . '.json';
}

/**
 * Recolector de basura para purgar archivos temporales de rate limit y bans expirados.
 */
function securityRateGc($force = false) {
    static $lastGc = 0;
    $now = time();
    if (!$force && ($now - $lastGc) < 300 && mt_rand(1, 50) !== 1) {
        return;
    }
    $lastGc = $now;
    $dir = securityRateDir();
    if (!is_dir($dir)) return;

    $files = @scandir($dir);
    if (!is_array($files)) return;

    foreach ($files as $file) {
        if ($file === '.' || $file === '..' || strpos($file, '.') === 0) continue;
        $filePath = $dir . '/' . $file;
        if (!is_file($filePath)) continue;

        if (strpos($file, 'rl_') === 0 && ($now - (int)@filemtime($filePath)) > 600) {
            @unlink($filePath);
            continue;
        }

        if (strpos($file, 'ban_') === 0) {
            $raw = @file_get_contents($filePath);
            $decoded = json_decode((string)$raw, true);
            if (is_array($decoded) && isset($decoded['until']) && (int)$decoded['until'] < $now) {
                @unlink($filePath);
            }
        }
    }
}

/**
 * Redactor automático de secretos y credenciales para logs y trazas de error.
 */
function securityRedactSecrets($text) {
    if (!is_string($text) || $text === '') return $text;

    $patterns = [
        '/(ghp|gho|ghu|ghs|ghr)_[a-zA-Z0-9]{30,}/' => '$1_****************************',
        '/github_pat_[a-zA-Z0-9_]{50,}/' => 'github_pat_****************************',
        '/sb_secret_[a-zA-Z0-9]{20,}/' => 'sb_secret_********************',
        '/sb_publishable_[a-zA-Z0-9]{20,}/' => 'sb_publishable_****************',
        '/eyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}/' => 'eyJ***[REDACTED_JWT]***',
    ];

    $knownSecrets = [
        getenv('SUPABASE_SECRET_KEY'),
        getenv('GITHUB_TOKEN'),
        getenv('L8_DILITHIUM5_REGISTER_KEY'),
        getenv('L8_AUTH_PEPPER'),
        getenv('L8_VAULT_MASTER_KEY')
    ];

    foreach ($knownSecrets as $sec) {
        if (is_string($sec) && strlen(trim($sec)) >= 8) {
            $text = str_replace(trim($sec), '[REDACTED_SECRET]', $text);
        }
    }

    foreach ($patterns as $pattern => $replacement) {
        $text = preg_replace($pattern, $replacement, $text);
    }

    return $text;
}

/**
 * Rate limit atómico con algoritmo Sliding Window (Interpolación de ventanas previa y actual).
 *
 * @param string $bucket Nombre del bucket
 * @param int $limit Número máximo de peticiones permitidas en la ventana
 * @param int $windowSec Duración de la ventana en segundos
 * @param string|null $ip IP a validar (opcional)
 * @return array{allowed: bool, count: float, remaining: int, retry_after: int, challenge_required: bool}
 */
function securityRateAllowSliding(string $bucket, int $limit, int $windowSec, ?string $ip = null): array {
    $ip = $ip !== null ? $ip : securityClientIp();
    $safeBucket = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$bucket);
    $safeIp = preg_replace('/[^a-zA-Z0-9:._-]/', '_', $ip);

    // 1. Si la petición incluye un token de clearance válido de Turnstile, elevar límite (5x)
    $clearanceHdr = $_SERVER['HTTP_X_CF_CLEARANCE_TOKEN'] ?? ($_COOKIE['cf_clearance'] ?? '');
    if ($clearanceHdr !== '' && function_exists('cfValidateClearanceToken')) {
        if (cfValidateClearanceToken($clearanceHdr, $ip)) {
            $limit = (int)($limit * 5);
        }
    }

    $now = time();
    $windowDuration = max(1, (int)$windowSec);
    $currentWindow = (int)(floor($now / $windowDuration) * $windowDuration);
    $previousWindow = $currentWindow - $windowDuration;
    $timeElapsed = $now - $currentWindow;
    $previousWeight = max(0.0, min(1.0, 1.0 - ($timeElapsed / $windowDuration)));

    $currKey = "rl:{$safeBucket}:{$safeIp}:{$currentWindow}";
    $prevKey = "rl:{$safeBucket}:{$safeIp}:{$previousWindow}";

    // Operación atómica en memoria (APCu / Sharded)
    $currCount = 1;
    if (function_exists('l8CacheInc')) {
        $currCount = l8CacheInc($currKey, 1, $windowDuration * 2);
        $prevCount = (int)(l8CacheGet($prevKey) ?? 0);
    } else {
        $prevCount = 0;
    }

    $calculatedRate = (float)$currCount + ((float)$prevCount * $previousWeight);

    // Fallback particionado en disco de 2 niveles (sin LOCK_EX bloqueante)
    $shardPath = securityShardPath('rl_' . $safeBucket, $safeIp);
    $state = [
        'bucket' => $safeBucket,
        'ip' => $ip,
        'curr_window' => $currentWindow,
        'curr_count' => $currCount,
        'rate' => $calculatedRate,
        'updated_at' => $now
    ];
    $tmp = $shardPath . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, json_encode($state)) !== false) {
        @rename($tmp, $shardPath);
    }

    if ($calculatedRate > (float)$limit) {
        $retryAfter = max(1, (int)ceil($windowDuration - $timeElapsed));
        $challengeRequired = ($calculatedRate <= (float)($limit * 2.5));
        return [
            'allowed' => false,
            'count' => $calculatedRate,
            'remaining' => 0,
            'retry_after' => $retryAfter,
            'challenge_required' => $challengeRequired
        ];
    }

    $remaining = max(0, $limit - (int)ceil($calculatedRate));
    return [
        'allowed' => true,
        'count' => $calculatedRate,
        'remaining' => $remaining,
        'retry_after' => 0,
        'challenge_required' => false
    ];
}

/**
 * Compatibilidad con firmas anteriores de rate limiting: delega a sliding window.
 */
function securityRateAllow($bucket, $limit, $windowSec) {
    $res = securityRateAllowSliding((string)$bucket, (int)$limit, (int)$windowSec);
    return $res['allowed'];
}

function securityRateChallengeJson(int $retryAfter = 15, string $bucket = 'api') {
    http_response_code(429);
    header('Content-Type: application/json; charset=utf-8');
    header('Retry-After: ' . (int)$retryAfter);
    header('X-L8-Challenge: turnstile');

    $siteKey = function_exists('cfTurnstileGetSiteKey') ? cfTurnstileGetSiteKey() : (function_exists('secretGet') ? secretGet('CF_TURNSTILE_SITE_KEY', '') : '');
    echo json_encode([
        'ok' => false,
        'error' => 'Rate limit exceeded - Cloudflare Turnstile verification required',
        'code' => 'turnstile_challenge_required',
        'challenge_required' => true,
        'site_key' => $siteKey,
        'retry_after' => (int)$retryAfter,
        'bucket' => $bucket
    ], JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
    exit;
}

/** Ban temporal por IP (tras fallos de auth / abuso). */
function securityIpBanPath($ip) {
    $safe = substr(hash('sha256', (string)$ip), 0, 24);
    return securityRateDir() . '/ban_' . $safe . '.json';
}

function securityIpIsBanned($ip = null) {
    $ip = $ip !== null ? $ip : securityClientIp();
    if (sharedStateConfigured() && sharedStateGet('ban', $ip) !== null) return true;   // el bloqueo lo puso otra instancia
    $path = securityIpBanPath($ip);
    if (!is_readable($path)) return false;
    $data = json_decode((string)@file_get_contents($path), true);
    if (!is_array($data)) return false;
    $until = (int)($data['until'] ?? 0);
    if ($until < time()) {
        @unlink($path);
        return false;
    }
    return true;
}

function securityIpBan($seconds = 900, $reason = 'abuse', $ip = null) {
    $ip = $ip !== null ? $ip : securityClientIp();
    $payload = [
        'until' => time() + max(60, (int)$seconds),
        'reason' => substr((string)$reason, 0, 80),
        'at' => date('c'),
    ];
    @file_put_contents(securityIpBanPath($ip), json_encode($payload), LOCK_EX);
    if (sharedStateConfigured()) sharedStateSetEx('ban', $ip, json_encode($payload), max(60, (int)$seconds));   // visible para todas las instancias
}

function securityIpStrike($bucket = 'auth_fail', $limit = 12, $windowSec = 600, $banSec = 1800) {
    if (function_exists('gateRecord')) gateRecord('entry_fail', securityClientIp(), (string)$bucket);
    if (!securityRateAllow('strike_' . $bucket, $limit, $windowSec)) {
        securityIpBan($banSec, $bucket);
        return false;
    }
    return true;
}

function securityRateDenyJson($retryAfter = 60) {
    if (function_exists('gateRecord')) gateRecord('rate_limited', securityClientIp());
    http_response_code(429);
    header('Content-Type: application/json; charset=utf-8');
    header('Retry-After: ' . (int)$retryAfter);
    echo json_encode([
        'ok' => false,
        'error' => 'Too many requests',
        'code' => 'rate_limited'
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

function securityIpBannedJson() {
    http_response_code(403);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode([
        'ok' => false,
        'error' => 'Forbidden',
        'code' => 'ip_banned'
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

function securityNotFoundQuiet() {
    if (function_exists('gateRecord')) gateRecord('notfound', securityClientIp(), (string)($_SERVER['REQUEST_URI'] ?? ''));
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    echo 'Not Found';
    exit;
}

function securityNotFoundJson() {
    http_response_code(404);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(['ok' => false, 'error' => 'Not found'], JSON_UNESCAPED_UNICODE);
    exit;
}

function securityUnauthorizedJson($msg = 'Authentication required') {
    http_response_code(401);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('WWW-Authenticate: Bearer realm="l8"');
    echo json_encode([
        'ok' => false,
        'error' => $msg,
        'code' => 'unauthorized'
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

function securityForbiddenJson($msg = 'Forbidden') {
    http_response_code(403);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode([
        'ok' => false,
        'error' => $msg,
        'code' => 'forbidden'
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

function securityBadRequestJson($msg = 'Invalid input', $code = 'bad_request') {
    http_response_code(400);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode([
        'ok' => false,
        'error' => $msg,
        'code' => $code
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

/** Rutas/archivos que nunca deben servirse (recon / dump). */
function securityIsDeniedPath($uri) {
    $uri = '/' . ltrim((string)$uri, '/');
    $uriLower = strtolower($uri);
    $deniedExact = [
        '/.env', '/.env.local', '/.env.example', '/.env.production',
        '/composer.json', '/composer.lock', '/package.json', '/package-lock.json',
        '/dockerfile', '/docker-entrypoint.sh', '/render.yaml', '/readme.md', '/security.md',
        '/server.js', '/router.php', '/api.php', '/security.php', '/supabase.php', '/secrets.php',
        '/l8-html.php', '/streamlit.php', '/libreoffice.php', '/auth.php', '/tokens.php', '/hashcod-keys.php', '/ai-chat.php',
        '/opencrypt-gen.php', '/.gitignore', '/.dockerignore', '/.cursor',
        '/caddyfile', '/requirements-streamlit.txt', '/dockerfile',
        '/phpinfo.php', '/info.php', '/test.php', '/debug.php'
    ];
    if (in_array($uriLower, $deniedExact, true)) return true;

    $deniedPrefixes = [
        '/.git/', '/.git', '/.svn/', '/.hg/', '/.idea/', '/.vscode/',
        '/data_storage/', '/uploads/', '/supabase/', '/vendor/',
        '/node_modules/', '/.cursor/', '/etc/secrets/', '/secrets/', '/review-backend/', '/sandbox-runner/', '/tools/review/', '/tools/markdown-edit/', '/skill-chat/', '/mcp/', '/magpie-build/', '/minired-runtime/', '/internal/minired/',
        '/third_party/filecodebox/'   // FileCodeBox (OpencriptG › Consigna): código y data/ (base y archivos guardados); lo guardado solo sale por /c/<código>.<firma>
    ];
    foreach ($deniedPrefixes as $p) {
        if ($uriLower === rtrim($p, '/') || strpos($uriLower, $p) === 0) return true;
    }

    // Jupyter's starter files (/jupyter/files/, e.g. plantilla.yaml) are public content of the build, served by jupyter-app.php only
    // from inside that folder: their extension is not a reason to hide them. Everything else keeps the extension rule.
    $jupyterStarter = strpos($uriLower, '/jupyter/files/') === 0;
    if (!$jupyterStarter && preg_match('/\.(env|sql|sqlite|sqlite3|bak|old|swp|dist|ini|yml|yaml|toml|lock|log|sh|bash|zsh|phar|phtml|enc)$/i', $uriLower)) {
        return true;
    }
    if (preg_match('/\.php$/i', $uriLower)) {
        return true;
    }
    if (strpos($uri, '..') !== false || strpos($uri, '\\') !== false) {
        return true;
    }
    return false;
}

function securityIsAllowedStatic($uri) {
    $uri = '/' . ltrim((string)$uri, '/');
    if ($uri === '/' || $uri === '') return false;
    // PGlite bundles are public runtime assets; do not allow arbitrary .data/.gz files.
    if (in_array($uri, ['/components/markdown/pglite.data', '/components/markdown/vector.tar.gz'], true)) return true;
    // Traductor del MCSI skill-creation (first-screen-branched-menu-build/build-translator.mjs): el registro y el modelo es→en.
    if (in_array($uri, ['/components/translator/registry.json', '/components/translator/esen/model.esen.intgemm.alphas.bin', '/components/translator/esen/lex.50.50.esen.s2t.bin', '/components/translator/esen/vocab.esen.spm'], true)) return true;
    if (!preg_match('/\.(svg|png|jpe?g|gif|webp|ico|css|js|mjs|wasm|woff2?|ttf|map)$/i', $uri)) {
        return false;
    }
    $lower = strtolower($uri);
    foreach (['/data_storage/', '/uploads/', '/.git/', '/supabase/', '/vendor/', '/node_modules/', '/review-backend/', '/sandbox-runner/', '/tools/review/', '/tools/markdown-edit/', '/skill-chat/', '/mcp/', '/magpie-build/', '/minired-runtime/', '/internal/minired/'] as $bad) {
        if (strpos($lower, $bad) === 0) return false;
    }
    return true;
}

function securityIsProbePath($uri) {
    $uri = strtolower('/' . ltrim((string)$uri, '/'));
    $probes = [
        '/wp-admin', '/wp-login.php', '/wordpress', '/xmlrpc.php',
        '/phpmyadmin', '/pma', '/adminer', '/admin', '/administrator',
        '/.aws', '/server-status', '/server-info', '/actuator',
        '/cgi-bin', '/shell',
        '/manager/html', '/solr', '/jenkins', '/console',
        '/.DS_Store', '/backup', '/bak', '/old', '/tmp', '/temp',
        '/config.json', '/web.config', '/crossdomain.xml'
    ];
    foreach ($probes as $p) {
        if ($uri === $p || strpos($uri, $p . '/') === 0) return true;
    }
    return false;
}

/* ===== Input sanity / server-side validation ===== */

function securitySanitizeString($value, $maxLen = 500) {
    $value = trim((string)$value);
    $value = str_replace("\0", '', $value);
    if (strlen($value) > $maxLen) {
        $value = substr($value, 0, $maxLen);
    }
    return $value;
}

function securitySanitizeFilename($name) {
    $name = basename(str_replace(["\0", '\\'], '', (string)$name));
    $name = preg_replace('/[^\w.\- ()\[\]]+/u', '_', $name);
    $name = trim((string)$name, '. ');
    if ($name === '' || $name === '.' || $name === '..') {
        $name = 'file.bin';
    }
    return substr($name, 0, 180);
}

/** Segmento owner/repo válido: nunca "." ni ".." (evita escapar de data_storage/repos). */
function securityRepoSegmentOk($segment) {
    return is_string($segment)
        && preg_match('/^[A-Za-z0-9_.-]{1,100}$/', $segment) === 1
        && trim($segment, '.') !== '';
}

/**
 * Remoto git genérico permitido: solo https, sin credenciales ni puerto, y un host
 * público (todas sus IP deben ser públicas). Bloquea SSRF hacia localhost, redes privadas
 * y metadatos de la nube. `$resolver` es inyectable para pruebas.
 * Límite conocido: git vuelve a resolver el DNS al conectar; los redirects se desactivan
 * al clonar (http.followRedirects=false) para no saltar este control.
 */
function securityGitRemoteAllowed($url, $resolver = null) {
    $url = trim((string)$url);
    if (!preg_match('#^https://#i', $url) || preg_match('/[\s\x00-\x1f\x7f\\\\]/', $url)) return false;
    $parts = parse_url($url);
    if (!is_array($parts) || empty($parts['host']) || isset($parts['user']) || isset($parts['pass']) || isset($parts['port'])) return false;
    if (isset($parts['query']) || isset($parts['fragment'])) return false;
    foreach (explode('/', (string)($parts['path'] ?? '')) as $seg) {
        if ($seg !== '' && trim($seg, '.') === '') return false; // "." / ".." en la ruta
    }
    $host = strtolower(rtrim((string)$parts['host'], '.'));
    if ($host === 'localhost' || str_ends_with($host, '.localhost') || str_ends_with($host, '.internal') || str_ends_with($host, '.local')) return false;
    if (filter_var(trim($host, '[]'), FILTER_VALIDATE_IP)) return false; // ni IP literal: solo nombres DNS públicos
    $ips = $resolver ? $resolver($host) : array_merge(
        array_column((array)@dns_get_record($host, DNS_A), 'ip'),
        array_column((array)@dns_get_record($host, DNS_AAAA), 'ipv6')
    );
    if (!is_array($ips) || !$ips) return false;
    foreach ($ips as $ip) {
        if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return false;
    }
    return true;
}

function securityValidateRepoSlug($repo) {
    $repo = trim((string)$repo);
    if ($repo === '') return ['ok' => false, 'error' => 'Repo vacío'];
    // URL git genérica (LibreOffice anongit, GitLab, etc.): solo https a hosts públicos
    if (preg_match('#^(https?|git)://[^\s]+#i', $repo)) {
        $https = preg_replace('#^http://#i', 'https://', $repo);
        if (!preg_match('#^https://#i', $https) || !securityGitRemoteAllowed($https)) {
            return ['ok' => false, 'error' => 'URL git no permitida (solo https a hosts públicos)'];
        }
        return ['ok' => true, 'slug' => $repo];
    }
    // owner/name or URL github
    if (preg_match('#^https?://(www\.)?github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$#i', $repo, $m)) {
        if (!securityRepoSegmentOk($m[2]) || !securityRepoSegmentOk($m[3])) return ['ok' => false, 'error' => 'Formato de repo inválido'];
        return ['ok' => true, 'slug' => $m[2] . '/' . $m[3]];
    }
    if (preg_match('#^git@github\.com:([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?$#i', $repo, $m)) {
        if (!securityRepoSegmentOk($m[1]) || !securityRepoSegmentOk($m[2])) return ['ok' => false, 'error' => 'Formato de repo inválido'];
        return ['ok' => true, 'slug' => $m[1] . '/' . $m[2]];
    }
    if (preg_match('#^([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)$#', $repo, $m)) {
        if (!securityRepoSegmentOk($m[1]) || !securityRepoSegmentOk($m[2])) return ['ok' => false, 'error' => 'Formato de repo inválido'];
        return ['ok' => true, 'slug' => $repo];
    }
    if (strcasecmp($repo, 'libreoffice') === 0) {
        return ['ok' => true, 'slug' => 'https://anongit.freedesktop.org/git/libreoffice/core.git'];
    }
    return ['ok' => false, 'error' => 'Formato de repo inválido'];
}

/**
 * Lee JSON del body con tope de bytes (anti DoS).
 * @return array{ok:bool,data?:array,error?:string}
 */
function securityReadJsonBody($maxBytes = 262144) {
    $maxBytes = max(1024, (int)$maxBytes);
    $len = isset($_SERVER['CONTENT_LENGTH']) ? (int)$_SERVER['CONTENT_LENGTH'] : 0;
    if ($len > $maxBytes) {
        return ['ok' => false, 'error' => 'Payload demasiado grande', 'code' => 'payload_too_large'];
    }
    $raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
    if ($raw === false) {
        return ['ok' => false, 'error' => 'No se pudo leer el body', 'code' => 'bad_body'];
    }
    if (strlen($raw) > $maxBytes) {
        return ['ok' => false, 'error' => 'Payload demasiado grande', 'code' => 'payload_too_large'];
    }
    if (trim($raw) === '') {
        return ['ok' => true, 'data' => []];
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        return ['ok' => false, 'error' => 'JSON inválido', 'code' => 'invalid_json'];
    }
    return ['ok' => true, 'data' => $data];
}

function securityUploadMimeAllowed($mime, $filename = '', $sampleBytes = '') {
    $mime = strtolower(trim((string)$mime));
    $ext = strtolower(pathinfo((string)$filename, PATHINFO_EXTENSION));
    $blockedExt = ['php', 'phtml', 'phar', 'cgi', 'exe', 'bat', 'cmd', 'sh', 'bash', 'ps1', 'dll', 'so', 'vbs', 'com', 'scr', 'msi', 'jsp', 'asp', 'aspx'];
    if (in_array($ext, $blockedExt, true)) {
        return false;
    }
    $blockedMime = [
        'application/x-php', 'application/x-httpd-php', 'text/x-php',
        'application/x-executable', 'application/x-msdownload', 'application/x-sharedlib',
        'application/x-dosexec', 'application/x-shellscript', 'text/x-shellscript'
    ];
    if (in_array($mime, $blockedMime, true)) {
        return false;
    }
    // Real magic byte inspection if sample bytes provided
    if ($sampleBytes !== '') {
        $header = substr((string)$sampleBytes, 0, 16);
        // ELF binary: \x7fELF
        if (strpos($header, "\x7fELF") === 0) return false;
        // Windows PE executable: MZ
        if (strpos($header, "MZ") === 0) return false;
        // PHP script tag: <?php or <?=
        if (stripos($header, '<?php') !== false || stripos($header, '<?=') !== false) return false;
        // Shell script shebang: #!/
        if (strpos($header, '#!') === 0) return false;
    }
    return true;
}

/* ===== Auth gates (sesión de cuenta ≠ guest) ===== */

function securityAuthMutationsRequired() {
    $v = strtolower((string) (
        function_exists('secretGet') ? secretGet('L8_REQUIRE_AUTH_MUTATIONS', '1') : '1'
    ));
    return !in_array($v, ['0', 'false', 'no', 'off'], true);
}

/**
 * Exige sesión de cuenta autenticada (Bearer / cookie HttpOnly).
 * No acepta solo guest token.
 * @return array authValidateSession result
 */
function securityRequireAccountSession() {
    if (!function_exists('authValidateSession')) {
        require_once __DIR__ . '/auth.php';
    }
    $token = '';
    if (function_exists('authSessionTokenFromRequest')) {
        $token = authSessionTokenFromRequest();
    } elseif (function_exists('authBearerTokenFromRequest')) {
        $token = authBearerTokenFromRequest();
    }
    $sess = authValidateSession($token);
    if (empty($sess['ok']) || empty($sess['authenticated'])) {
        securityUnauthorizedJson('Se requiere sesión de cuenta');
    }
    // Separación: cookie-auth exige marcador CSRF / X-Requested-With
    $usedCookie = function_exists('authSessionUsedCookie') ? authSessionUsedCookie() : false;
    $hasBearer = function_exists('authSessionUsedBearer') ? authSessionUsedBearer() : true;
    if ($usedCookie && !$hasBearer) {
        $xrw = $_SERVER['HTTP_X_REQUESTED_WITH'] ?? '';
        $csrf = $_SERVER['HTTP_X_L8_CSRF'] ?? '';
        if (strcasecmp((string)$xrw, 'XMLHttpRequest') !== 0 && trim((string)$csrf) === '') {
            securityForbiddenJson('CSRF check failed');
        }
    }
    return $sess;
}

/**
 * Exige cuenta para mutaciones sensibles.
 */
function securityRequireMutationAuthIfEnabled() {
    return securityRequireAccountSession();
}

/**
 * Interceptor global de apagado (Shutdown Handler).
 * Captura errores fatales de PHP (OOM, parse error, timeouts) y responde con JSON limpio sin caer en 502.
 */
function securityGlobalShutdownHandler() {
    $error = error_get_last();
    if ($error !== null && in_array($error['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR], true)) {
        while (ob_get_level()) {
            @ob_end_clean();
        }

        $isCbOpen = function_exists('supabaseCircuitIsOpen') ? supabaseCircuitIsOpen() : false;
        $status = $isCbOpen ? 503 : 500;
        http_response_code($status);
        if (!headers_sent()) {
            header('Content-Type: application/json; charset=utf-8');
            header('Cache-Control: no-store');
            header('X-L8-Crash-Guard: active');
        }

        $msg = 'Internal server execution error';
        if (function_exists('securityRedactSecrets')) {
            $msg = securityRedactSecrets($error['message'] ?? $msg);
        }

        echo json_encode([
            'ok' => false,
            'error' => 'Internal server execution error',
            'code' => 'fatal_error',
            'status' => $status,
            'request_id' => bin2hex(random_bytes(8))
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }
}

/**
 * Manejador global de excepciones no capturadas.
 */
function securityGlobalExceptionHandler(Throwable $e) {
    while (ob_get_level()) {
        @ob_end_clean();
    }

    http_response_code(500);
    if (!headers_sent()) {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-L8-Crash-Guard: active');
    }

    $msg = $e->getMessage();
    if (function_exists('securityRedactSecrets')) {
        $msg = securityRedactSecrets($msg);
    }
    // Keep detailed diagnostics server-side. Never expose exception text, file paths,
    // provider responses, SQL details or secret-adjacent context to remote clients.
    error_log('[hashcod] unhandled exception: ' . ($msg ?: get_class($e)));

    echo json_encode([
        'ok' => false,
        'error' => 'Internal server error',
        'code' => 'server_exception',
        'status' => 500,
        'request_id' => bin2hex(random_bytes(8))
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

/**
 * Manejador global de errores estándar de PHP.
 */
function securityGlobalErrorHandler($errno, $errstr, $errfile, $errline) {
    if (!(error_reporting() & $errno)) {
        return false;
    }
    if (in_array($errno, [E_USER_ERROR, E_RECOVERABLE_ERROR], true)) {
        throw new ErrorException($errstr, 0, $errno, $errfile, $errline);
    }
    return false;
}

/**
 * Comprueba si queda suficiente margen de memoria disponible antes de ejecutar operaciones pesadas.
 */
function securityCheckMemoryGuard(int $minFreeBytes = 16777216): bool {
    $memLimit = ini_get('memory_limit');
    if ($memLimit === '-1' || $memLimit === false) return true;

    $val = trim((string)$memLimit);
    $last = strtolower($val[strlen($val) - 1]);
    $bytes = (int)$val;
    switch ($last) {
        case 'g': $bytes *= 1024;
        case 'm': $bytes *= 1024;
        case 'k': $bytes *= 1024;
    }

    $used = memory_get_usage(true);
    return ($used + $minFreeBytes) <= $bytes;
}

/**
 * Bootstrap de seguridad para cada request HTTP.
 * $mode: 'web' | 'api'
 */
function securityBootstrap($mode = 'web') {
    // 1. Asignar límites estrictos de proceso (15s timeout, 128M memoria base)
    @set_time_limit(15);
    @ini_set('memory_limit', '128M');

    // 2. Registrar Error Boundaries universales para cero caídas no controladas
    static $handlersRegistered = false;
    if (!$handlersRegistered) {
        $handlersRegistered = true;
        @register_shutdown_function('securityGlobalShutdownHandler');
        @set_exception_handler('securityGlobalExceptionHandler');
        @set_error_handler('securityGlobalErrorHandler', E_ALL & ~E_NOTICE & ~E_DEPRECATED & ~E_USER_DEPRECATED);
    }

    securityApplyHeaders();
    securityApplyCors();

    if (!headers_sent()) {
        header('X-L8-Request-Id: ' . bin2hex(random_bytes(8)));
    }

    $clientIp = securityClientIp();
    $uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
    $uri = is_string($uri) ? $uri : '/';
    $isAdminDeviceApi = strpos($uri, '/api/admin-device/') === 0;

    // 0. Intercepción pasiva de trampas Honeypot (decepción inmediata)
    if (function_exists('threatIntelIsHoneypot') && threatIntelIsHoneypot($uri)) {
        if (function_exists('threatIntelHoneypotTrigger')) {
            threatIntelHoneypotTrigger($uri, $clientIp);
        }
        if (function_exists('threatIntelServeHoneypotDecoy')) {
            threatIntelServeHoneypotDecoy($uri, $clientIp);
        }
    }

    if (securityIpIsBanned($clientIp)) {
        if ($mode === 'api') securityIpBannedJson();
        securityNotFoundQuiet();
    }

    // Fase de entrada: historial por IP + ley de reglas -> dejar / verificar / sacar la IP.
    // Fail-open; en modo 'observe' (por defecto) solo registra.
    if (function_exists('gateEnter')) {
        try {
            $gate = gateEnter($clientIp, $uri, (string)$mode, $_SERVER['HTTP_USER_AGENT'] ?? '');
        } catch (Throwable $e) {
            $gate = null;
        }
        if (is_array($gate) && !empty($gate['enforce'])) {
            if (($gate['action'] ?? '') === 'block') {
                gateApplyBlock($clientIp, $gate);
                if ($mode === 'api') securityIpBannedJson();
                securityNotFoundQuiet();
            } elseif (($gate['action'] ?? '') === 'challenge' && !$isAdminDeviceApi) {
                $resGate = securityRateAllowSliding('gate_challenge', 10, 60, $clientIp);
                if (!$resGate['allowed']) {
                    securityRateChallengeJson($resGate['retry_after'] ?: 30, 'entry_gate');
                }
            }
        }
    }

    // 1. Verificación en tiempo real de Inteligencia de Amenazas y Reputación de IP
    if (function_exists('threatIntelCheckIp')) {
        $threat = threatIntelCheckIp($clientIp);
        $threatStatus = $threat['status'] ?? 'ALLOW';
        if ($threatStatus === 'BLOCK') {
            if ($mode === 'api') {
                http_response_code(403);
                header('Content-Type: application/json; charset=utf-8');
                header('Cache-Control: no-store');
                echo json_encode([
                    'ok' => false,
                    'error' => 'Access denied: High threat reputation score detected',
                    'code' => 'ip_reputation_blocked',
                    'threat_score' => $threat['score'] ?? 100,
                    'source' => $threat['source'] ?? 'threat_intel'
                ], JSON_UNESCAPED_UNICODE);
                exit;
            }
            securityNotFoundQuiet();
        } elseif ($threatStatus === 'CHALLENGE' && !$isAdminDeviceApi) {
            // The admin-device route owns its own interactive authorization.
            // Do not interpose Turnstile there; hard BLOCK decisions still apply above.
            $resChallenge = securityRateAllowSliding('threat_challenge', 10, 60, $clientIp);
            if (!$resChallenge['allowed']) {
                securityRateChallengeJson($resChallenge['retry_after'] ?: 30, 'threat_reputation');
            }
        }
    }

    $ua = $_SERVER['HTTP_USER_AGENT'] ?? '';
    if (securityIsScannerUa($ua)) {
        $res = securityRateAllowSliding('scanner_ua', 15, 60);
        if (!$res['allowed']) {
            securityIpBan(3600, 'scanner');
            if ($mode === 'api') securityRateDenyJson(120);
            securityNotFoundQuiet();
        }
        if ($mode === 'web' && $uri !== '/' && strpos($uri, '/api/') !== 0) {
            if (!securityIsAllowedStatic($uri) && $uri !== '/favicon.ico') {
                if (securityIsProbePath($uri) || securityIsDeniedPath($uri)) {
                    securityNotFoundQuiet();
                }
            }
        }
    }

    if (securityIsDeniedPath($uri)) {
        if ($mode === 'api') securityNotFoundJson();
        securityNotFoundQuiet();
    }

    if (securityIsProbePath($uri) && strpos($uri, '/api/') !== 0) {
        securityNotFoundQuiet();
    }

    // Windows Hello / WebAuthn uses isolated buckets so normal platform API traffic
    // cannot consume its allowance or force an unrelated Cloudflare Turnstile prompt.
    if ($isAdminDeviceApi) {
        $adminRoute = substr($uri, strlen('/api/admin-device/'));
        $adminLimit = 30;
        $adminBucket = 'other';

        if ($adminRoute === 'status') {
            $adminLimit = 180;
            $adminBucket = 'status';
        } elseif ($adminRoute === 'challenge') {
            $adminLimit = 20;
            $adminBucket = 'challenge';
        } elseif ($adminRoute === 'verify') {
            $adminLimit = 20;
            $adminBucket = 'verify';
        } elseif ($adminRoute === 'key' || $adminRoute === 'key-challenge') {
            $adminLimit = 20;
            $adminBucket = $adminRoute === 'key' ? 'key' : 'key_challenge';
        } elseif ($adminRoute === 'authorize') {
            $adminLimit = 60;
            $adminBucket = 'authorize';
        } elseif ($adminRoute === 'logout') {
            $adminLimit = 30;
            $adminBucket = 'logout';
        }

        $resAdmin = securityRateAllowSliding('admin_device_' . $adminBucket, $adminLimit, 60, $clientIp);
        if (!$resAdmin['allowed']) {
            // Deliberately no Turnstile here: CodeKey is the authoritative
            // interactive verification mechanism for these endpoints.
            securityRateDenyJson($resAdmin['retry_after']);
        }
        return;
    }

    // Turnstile config/verify must never depend on the same global API
    // challenge that they are responsible for clearing. Keep their own bounded
    // rate limit, but deliberately do not emit a nested Turnstile challenge.
    if (
        $uri === '/api/cloudflare/turnstile/config'
        || $uri === '/api/cloudflare/config'
        || $uri === '/api/cloudflare/turnstile/verify'
    ) {
        $cfBucket = $uri === '/api/cloudflare/turnstile/verify'
            ? 'turnstile_verify'
            : 'turnstile_config';
        $cfLimit = $uri === '/api/cloudflare/turnstile/verify' ? 30 : 180;
        $resCf = securityRateAllowSliding($cfBucket, $cfLimit, 60, $clientIp);
        if (!$resCf['allowed']) {
            securityRateDenyJson($resCf['retry_after']);
        }
        return;
    }

    // The bundled PSOT forms are static, read-only PDFs behind the Pro-period guard: they must not be starved (or challenged) by the
    // shared API burst budget that the rest of the page consumes while it loads.
    if (strpos($uri, '/api/forms-library/') === 0 && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
        return;
    }

    // Hashcod Craft AutoSave sends a save about every second while the user types: it has its own limits (craft-api.php) and must not use up
    // the shared API budget the rest of the platform needs.
    if ($uri === '/api/hashcod-craft') {
        return;
    }

    // Batch verification with an integrator API key: the endpoint applies the key's own per-minute quota (and a strict
    // per-IP limit to invalid keys), so the shared per-IP API budget must not cap a paying integrator.
    if ($uri === '/api/constancia/public/verify-batch' && preg_match('/^Bearer\s+hck_[a-f0-9]{48}$/D', trim((string)($_SERVER['HTTP_AUTHORIZATION'] ?? '')))) {
        return;
    }

    // OpencriptG en el panel (docs/OPENCRIPTG_ADMIN.md): Caddy consulta esta puerta (forward_auth) en CADA archivo y petición del programa
    // (unos 35 al abrirlo y decenas más al abrir Registros o VectorCraft). Con el presupuesto compartido de la API (40 cada 10 s) la
    // segunda apertura recibía 429 y la página se quedaba en negro, y además dejaba sin presupuesto al resto del panel. La puerta solo
    // comprueba una sesión de administrador ya emitida (no acepta credenciales), así que lleva su propio límite, amplio.
    if ($uri === '/api/admin/opencriptg-gate') {
        $resOcg = securityRateAllowSliding('opencriptg_gate', 1800, 60, $clientIp);
        if (!$resOcg['allowed']) securityRateDenyJson($resOcg['retry_after']);
        return;
    }

    // OpencriptG › Consigna (docs/OPENCRIPTG_CONSIGNA.md): «Guardar todo lo nuevo» sube decenas de resultados seguidos, tres peticiones cada
    // uno (inicio, trozos de 4 MB, fin); con el presupuesto compartido (40 cada 10 s) se cortaba con 429. La ruta exige el administrador
    // (adminRequire en el router), así que lleva su propio límite, amplio pero acotado, como la puerta de OpencriptG.
    if ($uri === '/api/admin/consigna') {
        $resCg = securityRateAllowSliding('consigna_admin', 900, 60, $clientIp);
        if (!$resCg['allowed']) securityRateDenyJson($resCg['retry_after']);
        return;
    }

    // Rate limit adaptativo para API con desafío Turnstile
    if ($mode === 'api' || strpos($uri, '/api/') === 0) {
        $resGlobal = securityRateAllowSliding('api_global', 120, 60);
        if (!$resGlobal['allowed']) {
            if (!empty($resGlobal['challenge_required'])) {
                securityRateChallengeJson($resGlobal['retry_after'], 'api_global');
            }
            securityRateDenyJson($resGlobal['retry_after']);
        }

        $resBurst = securityRateAllowSliding('api_ip_burst', 40, 10);
        if (!$resBurst['allowed']) {
            if (!empty($resBurst['challenge_required'])) {
                securityRateChallengeJson($resBurst['retry_after'], 'api_ip_burst');
            }
            securityRateDenyJson($resBurst['retry_after']);
        }
    }
}

/** Comprueba admin secret opcional para diagnósticos. */
function securityAdminAuthorized() {
    $secret = function_exists('secretGet')
        ? secretGet('L8_ADMIN_DIAG_SECRET', '')
        : (function_exists('envValue') ? envValue('L8_ADMIN_DIAG_SECRET', '') : '');
    if ($secret === '') return false;
    $hdr = $_SERVER['HTTP_X_L8_ADMIN'] ?? '';
    // Never accept administrative secrets in URLs. Query strings can leak into
    // browser history, reverse-proxy logs, analytics, referrers and screenshots.
    return $hdr !== '' && hash_equals($secret, (string)$hdr);
}



