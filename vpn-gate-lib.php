<?php
declare(strict_types=1);
/**
 * VPN gate — VPN, proxy and Tor are blocked except explicitly approved AI browser egress (Tor excluded).
 *
 * A web page cannot switch off a visitor's VPN (that lives in their operating system), so the platform does the
 * next thing: the server recognises the connection and shows "Desactiva tu VPN para entrar" instead of the
 * platform; API calls answer 403 `vpn_blocked`. The visitor switches the VPN off, reloads, and is in. The page
 * re-checks every minute and on network changes (components/vpn-gate.js), so a VPN switched on mid-session closes
 * the platform again.
 *
 * Detection (first one that answers): IPQualityScore (IPQS_API_KEY, the same key threat-intel.php uses) → proxycheck.io
 * (works without a key, ~1000 lookups/day; PROXYCHECK_API_KEY raises that). Verdicts are cached per IP (1 h when
 * blocked, 6 h when clean). If no provider answers, the visitor is let in (fail open) — the platform never locks
 * everybody out because a provider is down; the miss is logged.
 *
 * Never gated: the administrator (admin credential), private/loopback addresses (health checks), the admin
 * dashboard and its login, public verification surfaces (constancias, certificates, did.json), static assets, the
 * gate's own status endpoint, and IPs listed in HASHCOD_VPN_GATE_ALLOW. HASHCOD_VPN_GATE=off disables the gate.
 */
require_once __DIR__ . '/security.php';
if (!function_exists('secretGet')) require_once __DIR__ . '/secrets.php';
if (!function_exists('l8CacheGet') && is_file(__DIR__ . '/cache.php')) require_once __DIR__ . '/cache.php';

require_once __DIR__ . '/vpn-ai-browser.php';

const VPN_GATE_TTL_BLOCKED = 3600;
const VPN_GATE_TTL_CLEAN = 21600;

function vpnGateEnv(string $name): string {
    // Environment first (Railway variables); the vault only when the variable is not set. A vault that cannot open
    // must not take every page down with the gate: the setting then reads as unset.
    $v = trim((string)(getenv($name) ?: ''));
    if ($v !== '' || !function_exists('secretGet')) return $v;
    try { return trim((string)secretGet($name, '')); } catch (Throwable $e) { error_log('[vpn-gate] cannot read ' . $name . ' from the vault: ' . $e->getMessage()); return ''; }
}

function vpnGateEnabled(): bool {
    return !in_array(strtolower(vpnGateEnv('HASHCOD_VPN_GATE')), ['off', '0', 'false', 'no'], true);
}

/** Paths that never see the gate (they must work for anyone, or they are the administrator's). */
function vpnGateExemptPath(string $path): bool {
    if (preg_match('~\.(?:css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|wasm|json|txt|xml|webmanifest)$~i', $path)) return true;
    foreach (['/components/', '/assets/', '/.well-known/', '/verify/', '/badge/', '/sdk/', '/vocab/', '/api/constancia/public/', '/api/admin', '/admin', '/apps/', '/servidor/'] as $prefix) {
        if (str_starts_with($path, $prefix)) return true;
    }
    return in_array($path, ['/api/vpn-gate', '/api/nodes/agent', '/api/nodes/report', '/denunciar', '/api/constancia/ledger-head', '/constancias', '/transparencia', '/integraciones', '/verificar-lote', '/verificar-manifiesto', '/api/hashcod-review/verify', '/api/hashcod-review/revoked',
        '/api/neural/webhook', '/robots.txt', '/favicon.ico', '/sitemap.xml'], true);
}

function vpnGateIpExempt(string $ip): bool {
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return true;   // loopback, private, reserved
    $allow = preg_split('/[\s,;]+/', vpnGateEnv('HASHCOD_VPN_GATE_ALLOW'), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    return in_array($ip, $allow, true);
}

/** ['blocked'=>bool, 'kind'=>'vpn'|'proxy'|'tor'|null, 'source'=>provider|'cache'|'none'] */
function vpnGateVerdict(string $ip): array {
    $cacheKey = 'vpn_gate_v1_' . hash('sha256', $ip);
    $file = __DIR__ . '/data_storage/security/vpn-gate/' . substr(hash('sha256', $ip), 0, 40) . '.json';
    $cached = function_exists('l8CacheGet') ? l8CacheGet($cacheKey) : null;
    if (!is_array($cached) && is_file($file)) {
        $raw = json_decode((string)@file_get_contents($file), true);
        if (is_array($raw) && (int)($raw['until'] ?? 0) > time()) $cached = $raw;
    }
    if (is_array($cached) && (int)($cached['until'] ?? 0) > time()) return ['blocked' => (bool)$cached['blocked'], 'kind' => $cached['kind'] ?? null, 'source' => 'cache'];

    $verdict = vpnGateLookup($ip);
    if ($verdict['source'] === 'none') return $verdict;    // nobody answered: do not cache, try again next request
    $store = $verdict + ['until' => time() + ($verdict['blocked'] ? VPN_GATE_TTL_BLOCKED : VPN_GATE_TTL_CLEAN)];
    if (function_exists('l8CacheSet')) l8CacheSet($cacheKey, $store, $verdict['blocked'] ? VPN_GATE_TTL_BLOCKED : VPN_GATE_TTL_CLEAN);
    if (!is_dir(dirname($file))) @mkdir(dirname($file), 0700, true);
    @file_put_contents($file, (string)json_encode($store), LOCK_EX);
    return $verdict;
}

function vpnGateLookup(string $ip): array {
    // Tests only: a fixed answer per IP, never in production.
    if (getenv('APP_ENV') === 'test' && ($stub = getenv('HASHCOD_VPN_GATE_STUB')) !== false) {
        $map = json_decode((string)$stub, true);
        if (is_array($map) && array_key_exists($ip, $map)) return ['blocked' => $map[$ip] !== null, 'kind' => $map[$ip], 'source' => 'stub'];
        return ['blocked' => false, 'kind' => null, 'source' => 'stub'];
    }
    if (vpnGateEnv('IPQS_API_KEY') !== '') {
        if (!function_exists('threatIntelQueryIpQualityScore')) require_once __DIR__ . '/threat-intel.php';
        $r = threatIntelQueryIpQualityScore($ip);
        if (is_array($r)) {
            $kind = !empty($r['tor']) ? 'tor' : (!empty($r['vpn']) ? 'vpn' : (!empty($r['proxy']) ? 'proxy' : null));
            return ['blocked' => $kind !== null, 'kind' => $kind, 'source' => 'ipqualityscore'];
        }
    }
    $r = vpnGateProxycheck($ip);
    if ($r !== null) return $r;
    error_log('[vpn-gate] no provider answered for an address; let in');
    return ['blocked' => false, 'kind' => null, 'source' => 'none'];
}

function vpnGateProxycheck(string $ip): ?array {
    if (!function_exists('curl_init')) return null;
    $key = vpnGateEnv('PROXYCHECK_API_KEY');
    $url = 'https://proxycheck.io/v2/' . rawurlencode($ip) . '?vpn=1&risk=0' . ($key !== '' ? '&key=' . rawurlencode($key) : '');
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT_MS => 1200, CURLOPT_TIMEOUT_MS => 2000, CURLOPT_HTTPHEADER => ['Accept: application/json']]);
    $raw = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $data = is_string($raw) ? json_decode($raw, true) : null;
    if ($status !== 200 || !is_array($data) || !in_array($data['status'] ?? '', ['ok', 'warning'], true) || !is_array($data[$ip] ?? null)) return null;
    $row = $data[$ip];
    $type = strtolower((string)($row['type'] ?? ''));
    $proxy = strtolower((string)($row['proxy'] ?? 'no')) === 'yes';
    $kind = $type === 'tor' ? 'tor' : ($type === 'vpn' ? 'vpn' : ($proxy ? 'proxy' : null));
    return ['blocked' => $kind !== null, 'kind' => $kind, 'source' => 'proxycheck'];
}

/** The gate decision for this request: null = let it through, else the verdict that blocks it. */
function vpnGateBlocks(string $path): ?array {
    if (vpnGateExemptPath($path) || !vpnGateEnabled()) return null;   // exempt paths never read any setting
    $ip = securityClientIp();
    if (vpnGateIpExempt($ip)) return null;
    $verdict = vpnGateVerdict($ip);
    if (!$verdict['blocked'] || vpnGateAiBrowserExceptionApplies($ip, $verdict)) return null;
    // Only now (rare path) check the administrator, so ordinary visits never open an admin session.
    if (!function_exists('adminCredentialAuthorized')) require_once __DIR__ . '/admin-device.php';
    return adminCredentialAuthorized() ? null : $verdict;
}

function vpnGateLabel(?string $kind): string {
    return match ($kind) { 'tor' => 'Tor', 'proxy' => 'un proxy', default => 'una VPN' };
}

/** Answers the blocked request (HTML page or JSON) and exits. */
function vpnGateRespond(array $verdict, string $path): void {
    http_response_code(403);
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    header('Vary: *');
    $label = vpnGateLabel($verdict['kind'] ?? null);
    $message = 'Hashcod no funciona a través de ' . $label . '. Desactívala y vuelve a cargar la página.';
    $wantsHtml = !str_starts_with($path, '/api/') && str_contains(strtolower((string)($_SERVER['HTTP_ACCEPT'] ?? 'text/html')), 'text/html');
    if (!$wantsHtml) {
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['ok' => false, 'code' => 'vpn_blocked', 'kind' => $verdict['kind'] ?? 'vpn', 'error' => $message], JSON_UNESCAPED_UNICODE);
        exit;
    }
    $nonce = base64_encode(random_bytes(16));
    header('Content-Type: text/html; charset=utf-8');
    header("Content-Security-Policy: default-src 'none'; style-src 'nonce-$nonce'; script-src 'nonce-$nonce'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    header('Referrer-Policy: no-referrer');
    $e = static fn(string $v): string => htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'
        . '<title>Desactiva tu VPN · Hashcod</title><style nonce="' . $nonce . '">' . vpnGateCss() . '</style></head><body>'
        . '<main class="vg" aria-labelledby="vg-title"><div class="vg-card">'
        . '<div class="vg-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2.5 4.5 5.5v6c0 4.6 3.1 8.6 7.5 10 4.4-1.4 7.5-5.4 7.5-10v-6z"/><path d="m9 9 6 6m0-6-6 6"/></svg></div>'
        . '<span class="vg-eyebrow">Hashcod · Seguridad</span><h1 id="vg-title">Desactiva tu VPN para entrar</h1>'
        . '<p>Detectamos que te conectas a través de <b>' . $e($label) . '</b>. Por seguridad, la plataforma solo funciona con tu conexión directa.</p>'
        . '<ol class="vg-steps"><li>Desactiva ' . $e(match ($verdict['kind'] ?? null) { 'tor' => 'Tor', 'proxy' => 'el proxy', default => 'la VPN' }) . ' en tu dispositivo o en su app.</li><li>Pulsa <b>Ya la desactivé</b>.</li><li>Cuando salgas de Hashcod puedes volver a activarla.</li></ol>'
        . '<button type="button" id="vg-retry" class="vg-btn">Ya la desactivé</button><p class="vg-status" id="vg-status" role="status" aria-live="polite"></p>'
        . '<p class="vg-note">Hashcod no puede apagar tu VPN por ti: eso solo lo puedes hacer tú desde tu dispositivo.</p>'
        . '</div></main><script nonce="' . $nonce . '">' . vpnGateRetryJs() . '</script></body></html>';
    exit;
}

function vpnGateCss(): string {
    return ':root{color-scheme:light dark;--bg:#f5f5f4;--card:#fff;--ink:#171717;--muted:#6b6b6b;--line:#e7e5e4;--accent:#171717;--accent-ink:#fff;--warn:#b42318}'
        . '@media (prefers-color-scheme:dark){:root{--bg:#0c0c0c;--card:#171717;--ink:#f5f5f5;--muted:#a3a3a3;--line:#2a2a2a;--accent:#f5f5f5;--accent-ink:#111;--warn:#f97066}}'
        . '*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--ink);font:400 15px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}'
        . '.vg{width:100%;display:grid;place-items:center}.vg-card{width:min(460px,100%);padding:28px;border:1px solid var(--line);border-radius:18px;background:var(--card);box-shadow:0 18px 60px #0000000f}'
        . '.vg-icon{width:46px;height:46px;display:grid;place-items:center;border-radius:13px;background:var(--accent);color:var(--accent-ink)}.vg-icon svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}'
        . '.vg-eyebrow{display:block;margin-top:18px;color:var(--muted);font:700 10px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.08em;text-transform:uppercase}'
        . 'h1{margin:6px 0 8px;font-size:23px;line-height:1.15;letter-spacing:-.025em}p{margin:0 0 12px}.vg-steps{margin:4px 0 18px;padding-left:20px;color:var(--muted)}.vg-steps li{margin:4px 0}'
        . '.vg-btn{width:100%;min-height:46px;border:0;border-radius:12px;background:var(--accent);color:var(--accent-ink);font:650 14px/1 system-ui,sans-serif;font-family:inherit;cursor:pointer;transition:transform .1s,opacity .15s}'
        . '.vg-btn:hover{opacity:.9}.vg-btn:active{transform:scale(.98)}.vg-btn:focus-visible{outline:2px solid var(--accent);outline-offset:3px}.vg-btn[disabled]{opacity:.6;cursor:progress}'
        . '.vg-status{min-height:20px;margin:10px 0 0;color:var(--warn);font-size:13px}.vg-note{margin:8px 0 0;padding-top:12px;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px}'
        . '@media (prefers-reduced-motion:reduce){.vg-btn{transition:none}}';
}

function vpnGateRetryJs(): string {
    return '(function(){var b=document.getElementById("vg-retry"),s=document.getElementById("vg-status");'
        . 'b.addEventListener("click",function(){b.disabled=true;b.textContent="Comprobando…";s.textContent="";'
        . 'fetch("/api/vpn-gate?fresh=1",{credentials:"same-origin",cache:"no-store"}).then(function(r){return r.json();}).then(function(d){'
        . 'if(d&&d.ok&&!d.blocked){location.reload();return;}s.textContent="Todavía detectamos "+(d&&d.label?d.label:"una VPN")+". Desactívala y vuelve a intentarlo.";})'
        . '.catch(function(){s.textContent="No se pudo comprobar. Revisa tu conexión e inténtalo de nuevo.";})'
        . '.finally(function(){b.disabled=false;b.textContent="Ya la desactivé";});});})();';
}

/** GET /api/vpn-gate[?fresh=1] → {ok, blocked, kind, label}. fresh=1 drops a cached "blocked" verdict (the user says they switched it off). */
function vpnGateStatusApi(): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    if (!vpnGateEnabled()) { echo json_encode(['ok' => true, 'blocked' => false, 'enabled' => false]); exit; }
    $ip = securityClientIp();
    if (vpnGateIpExempt($ip)) { echo json_encode(['ok' => true, 'blocked' => false]); exit; }
    if (isset($_GET['fresh'])) {
        $rate = function_exists('securityRateAllowSliding') ? securityRateAllowSliding('vpn_gate_fresh', 6, 60) : ['allowed' => true];
        if (!empty($rate['allowed'])) {
            if (function_exists('l8CacheSet')) l8CacheSet('vpn_gate_v1_' . hash('sha256', $ip), ['until' => 0], 1);
            @unlink(__DIR__ . '/data_storage/security/vpn-gate/' . substr(hash('sha256', $ip), 0, 40) . '.json');
        }
    }
    $verdict = vpnGateVerdict($ip);
    if (vpnGateAiBrowserExceptionApplies($ip, $verdict)) $verdict = ['blocked' => false, 'kind' => null];
    echo json_encode(['ok' => true, 'blocked' => $verdict['blocked'], 'kind' => $verdict['kind'], 'label' => vpnGateLabel($verdict['kind'])], JSON_UNESCAPED_UNICODE);
    exit;
}
