//! The connection gate of every request (vpn-gate-lib.php): detected proxies and Tor are refused, VPNs pass.
//!
//! - `blocks`: `vpnGateBlocks($path)`, reading the verdict PHP cached for the client address (the same
//!   `data_storage/security/vpn-gate/<sha256(ip)[0..40]>.json` file PHP writes). A cache miss needs an outside lookup
//!   (IPQualityScore, proxycheck.io): `Step::Php`. So does a blocking verdict when the administrator could be the
//!   visitor (an address in the admin network, or the desktop bridge), since only PHP opens the admin session.
//! - `respond`: `vpnGateRespond($verdict, $path)`, JSON for `/api/` and the HTML page for browsers.
//! - `enabled`, `exempt_path`, `ip_exempt`, `label`, `should_block`: the same rules, for routes that need them.
//!
//! PHP reads the per-process cache (APCu) before the file; every verdict PHP stores goes to both with the same expiry,
//! so the file says what APCu says. With the shared Redis state configured, PHP reads Redis first: `Step::Php`.

#![allow(dead_code)] // shared library: the routes ported next call the rest

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};

use super::gates::{php_bool, php_intval, php_trim, sha256_hex};
use super::{security, Ctx, Reply, Step};
use crate::step;

/// `VPN_GATE_TTL_BLOCKED`.
pub const TTL_BLOCKED: i64 = 3600;
/// `VPN_GATE_TTL_CLEAN`.
pub const TTL_CLEAN: i64 = 21600;

/// A verdict: `['blocked' => bool, 'kind' => 'vpn'|'proxy'|'tor'|null, 'source' => ...]`. `kind` keeps the cached
/// JSON value as PHP would (`$cached['kind'] ?? null`).
#[derive(Debug, Clone, PartialEq)]
pub struct Verdict {
    pub blocked: bool,
    pub kind: Value,
    pub source: &'static str,
}

/// `vpnGateEnv($name)`: the process environment (trimmed), else `secretGet`. `Php` when the secret store may hold it
/// and only PHP can read it (PHP would also treat an unreadable vault as unset; Rust cannot tell those apart).
pub fn env(ctx: &Ctx, name: &str) -> Step<String> {
    if let Ok(raw) = std::env::var(name) {
        // getenv($name) ?: '' — "" and "0" are falsy
        if !raw.is_empty() && raw != "0" {
            let v = php_trim(&raw);
            if !v.is_empty() {
                return Step::Go(v.to_string());
            }
        }
    }
    match ctx.env.secret(name) {
        Ok(v) => Step::Go(php_trim(&v).to_string()),
        Err(_) => Step::Php,
    }
}

/// `vpnGateEnabled()`.
pub fn enabled(ctx: &Ctx) -> Step<bool> {
    let v = step!(env(ctx, "HASHCOD_VPN_GATE")).to_ascii_lowercase();
    Step::Go(!["off", "0", "false", "no"].contains(&v.as_str()))
}

/// `vpnGateExemptPath($path)`.
pub fn exempt_path(path: &str) -> bool {
    const EXT: &[&str] = &[
        "css", "js", "mjs", "map", "png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "ico", "woff", "woff2", "ttf", "otf", "wasm", "json", "txt",
        "xml", "webmanifest",
    ];
    // ~\.(?:css|js|...)$~i : `$` also matches before a final "\n" (a path never carries one).
    if let Some((_, ext)) = path.rsplit_once('.') {
        let ext = ext.to_ascii_lowercase();
        if EXT.contains(&ext.as_str()) {
            return true;
        }
    }
    const PREFIXES: [&str; 12] =
        ["/components/", "/assets/", "/.well-known/", "/verify/", "/badge/", "/sdk/", "/vocab/", "/api/constancia/public/", "/api/admin", "/admin", "/apps/", "/servidor/"];
    if PREFIXES.iter().any(|p| path.starts_with(p)) {
        return true;
    }
    [
        "/api/vpn-gate", "/api/nodes/agent", "/api/nodes/report", "/denunciar", "/api/constancia/ledger-head", "/constancias", "/transparencia", "/integraciones",
        "/verificar-lote", "/verificar-manifiesto", "/api/hashcod-review/verify", "/api/hashcod-review/revoked", "/api/neural/webhook", "/robots.txt", "/favicon.ico",
        "/sitemap.xml",
    ]
    .contains(&path)
}

/// `vpnGateIpExempt($ip)`: loopback, private and reserved addresses, and `HASHCOD_VPN_GATE_ALLOW`.
pub fn ip_exempt(ctx: &Ctx, ip: &str) -> Step<bool> {
    if !security::filter_ip(ip, true) {
        return Step::Go(true);
    }
    let allow = step!(env(ctx, "HASHCOD_VPN_GATE_ALLOW"));
    // preg_split('/[\s,;]+/', ..., PREG_SPLIT_NO_EMPTY): \s is space, \t, \n, \v, \f, \r
    let listed = allow.split(|c: char| matches!(c, ' ' | '\t' | '\n' | '\x0B' | '\x0C' | '\r' | ',' | ';')).any(|p| !p.is_empty() && p == ip);
    Step::Go(listed)
}

/// The cache file of an address.
pub fn verdict_file(ctx: &Ctx, ip: &str) -> std::path::PathBuf {
    ctx.env.app_dir.join("data_storage/security/vpn-gate").join(format!("{}.json", &sha256_hex(ip.as_bytes())[..40]))
}

/// The cached part of `vpnGateVerdict($ip)`: `Go(Some)` from a live cache entry, `Php` when PHP would read the shared
/// Redis state or ask a provider (no live entry).
pub fn cached_verdict(ctx: &Ctx, ip: &str, now: i64) -> Step<Verdict> {
    if security::shared_state_configured() {
        return Step::Php;
    }
    let until = |d: &Value| php_intval(d.get("until").unwrap_or(&Value::Null));
    let data = match super::gates::l8_cache_file_get(ctx, &format!("vpn_gate_v1_{}", sha256_hex(ip.as_bytes()))) {
        Some(cached) if cached.is_object() || cached.is_array() => cached,
        _ => {
            let Ok(raw) = std::fs::read(verdict_file(ctx, ip)) else { return Step::Php };
            match serde_json::from_slice::<Value>(&raw) {
                Ok(d) if (d.is_object() || d.is_array()) && until(&d) > now => d,
                _ => return Step::Php,
            }
        }
    };
    if until(&data) <= now {
        return Step::Php;
    }
    Step::Go(Verdict { blocked: php_bool(data.get("blocked").unwrap_or(&Value::Null)), kind: data.get("kind").cloned().unwrap_or(Value::Null), source: "cache" })
}

/// `vpnGateShouldBlock($verdict)`.
pub fn should_block(v: &Verdict) -> bool {
    v.blocked && matches!(v.kind.as_str(), Some("proxy") | Some("tor"))
}

/// `adminCredentialAuthorized()` where its answer is certainly false without opening the admin session: no desktop
/// bridge, and a client address outside the admin network. `None`: only PHP can tell.
fn admin_certainly_not(ctx: &Ctx) -> Option<()> {
    let desktop = std::env::var("HASHCOD_DESKTOP").map(|v| ["1", "true", "yes", "on"].contains(&php_trim(&v).to_ascii_lowercase().as_str())).unwrap_or(false);
    if desktop {
        return None;
    }
    // adminClientIp($_SERVER)
    let ip = if ctx.remote_addr.to_string() != "127.0.0.1" {
        String::new()
    } else if std::env::var("RAILWAY_ENVIRONMENT_ID").is_ok_and(|v| !php_trim(&v).is_empty()) {
        let v = php_trim(&ctx.header("x-l8-railway-real-ip").unwrap_or_default()).to_string();
        if security::filter_ip(&v, false) { v } else { String::new() }
    } else if std::env::var("RENDER").as_deref() == Ok("true") {
        let v = php_trim(&ctx.header("x-l8-render-cf-ip").unwrap_or_default()).to_string();
        if security::filter_ip(&v, false) { v } else { String::new() }
    } else {
        String::new()
    };
    // adminIpAllowed($ip): IPv4 in ADMIN_DEVICE_NETWORK (38.196.115.0/24)
    let in_network = !ip.contains(':') && security::filter_ip(&ip, false) && ip.parse::<std::net::Ipv4Addr>().is_ok_and(|a| a.octets()[..3] == [38, 196, 115]);
    if in_network { None } else { Some(()) }
}

/// `adminCredentialAuthorized()` is certainly false for this request (see `admin_certainly_not`); `false`: only PHP
/// can tell.
pub fn admin_certainly_not_authorized(ctx: &Ctx) -> bool {
    admin_certainly_not(ctx).is_some()
}

/// `vpnGateBlocks($path)`: `Go(None)` lets the request through, `Go(Some(verdict))` blocks it.
pub fn blocks(ctx: &Ctx, path: &str) -> Step<Option<Verdict>> {
    blocks_at(ctx, path, super::auth::now())
}

pub fn blocks_at(ctx: &Ctx, path: &str, now: i64) -> Step<Option<Verdict>> {
    if exempt_path(path) || !step!(enabled(ctx)) {
        return Step::Go(None);
    }
    let ip = step!(security::client_ip(ctx));
    if step!(ip_exempt(ctx, &ip)) {
        return Step::Go(None);
    }
    let verdict = step!(cached_verdict(ctx, &ip, now));
    if !should_block(&verdict) {
        return Step::Go(None);
    }
    match admin_certainly_not(ctx) {
        Some(()) => Step::Go(Some(verdict)),
        None => Step::Php,
    }
}

/// `vpnGateLabel($kind)`.
pub fn label(kind: &Value) -> &'static str {
    match kind.as_str() {
        Some("tor") => "Tor",
        Some("proxy") => "un proxy",
        _ => "una VPN",
    }
}

/// `vpnGateRespond($verdict, $path)`, on top of the headers sent so far.
pub fn respond(ctx: &mut Ctx, verdict: &Verdict, path: &str) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 403;
    r.header("Cache-Control", "no-store, private");
    r.header("X-Content-Type-Options", "nosniff");
    r.header("Vary", "*");
    let label = label(&verdict.kind);
    let message = format!("Hashcod no funciona a través de {label}. Cambia de conexión y vuelve a cargar la página.");
    let accept = super::gates::server_var(ctx, "HTTP_ACCEPT").unwrap_or_else(|| "text/html".to_string()).to_lowercase();
    let wants_html = !path.starts_with("/api/") && accept.contains("text/html");
    if !wants_html {
        r.header("Content-Type", "application/json; charset=utf-8");
        let kind = if verdict.kind.is_null() { json!("vpn") } else { verdict.kind.clone() };
        // json_encode(..., JSON_UNESCAPED_UNICODE): slashes escaped (the message has none; a cached kind might)
        let body = crate::seal::php_json_unicode(&json!({"ok": false, "code": "vpn_blocked", "kind": kind, "error": message}));
        r.body = String::from_utf8_lossy(&body).replace('/', "\\/").into_bytes();
        return r;
    }
    let mut nonce = [0u8; 16];
    getrandom::getrandom(&mut nonce).expect("the OS random source is available");
    let nonce = STANDARD.encode(nonce);
    r.header("Content-Type", "text/html; charset=utf-8");
    r.header(
        "Content-Security-Policy",
        format!("default-src 'none'; style-src 'nonce-{nonce}'; script-src 'nonce-{nonce}'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"),
    );
    r.header("Referrer-Policy", "no-referrer");
    let off = match verdict.kind.as_str() {
        Some("tor") => "Tor",
        Some("proxy") => "el proxy",
        _ => "la VPN",
    };
    r.body = format!(
        "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\">\
<title>Conexión bloqueada · Hashcod</title><style nonce=\"{nonce}\">{css}</style></head><body>\
<main class=\"vg\" aria-labelledby=\"vg-title\"><div class=\"vg-card\">\
<div class=\"vg-icon\" aria-hidden=\"true\"><svg viewBox=\"0 0 24 24\"><path d=\"M12 2.5 4.5 5.5v6c0 4.6 3.1 8.6 7.5 10 4.4-1.4 7.5-5.4 7.5-10v-6z\"/><path d=\"m9 9 6 6m0-6-6 6\"/></svg></div>\
<span class=\"vg-eyebrow\">Hashcod · Seguridad</span><h1 id=\"vg-title\">Cambia de conexión para entrar</h1>\
<p>Detectamos que te conectas a través de <b>{label}</b>. Por seguridad, la plataforma solo funciona con tu conexión directa.</p>\
<ol class=\"vg-steps\"><li>Desactiva {off} en tu dispositivo o en su app.</li><li>Pulsa <b>Ya la desactivé</b>.</li><li>Cuando salgas de Hashcod puedes volver a activarla.</li></ol>\
<button type=\"button\" id=\"vg-retry\" class=\"vg-btn\">Ya la desactivé</button><p class=\"vg-status\" id=\"vg-status\" role=\"status\" aria-live=\"polite\"></p>\
<p class=\"vg-note\">Hashcod no puede apagar tu VPN por ti: eso solo lo puedes hacer tú desde tu dispositivo.</p>\
</div></main><script nonce=\"{nonce}\">{js}</script></body></html>",
        css = CSS,
        js = RETRY_JS,
    )
    .into_bytes();
    r
}

/// `vpnGateCss()`.
pub const CSS: &str = concat!(
    ":root{color-scheme:light dark;--bg:#f5f5f4;--card:#fff;--ink:#171717;--muted:#6b6b6b;--line:#e7e5e4;--accent:#171717;--accent-ink:#fff;--warn:#b42318}",
    "@media (prefers-color-scheme:dark){:root{--bg:#0c0c0c;--card:#171717;--ink:#f5f5f5;--muted:#a3a3a3;--line:#2a2a2a;--accent:#f5f5f5;--accent-ink:#111;--warn:#f97066}}",
    "*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--ink);font:400 15px/1.55 Inter,system-ui,-apple-system,\"Segoe UI\",sans-serif}",
    ".vg{width:100%;display:grid;place-items:center}.vg-card{width:min(460px,100%);padding:28px;border:1px solid var(--line);border-radius:18px;background:var(--card);box-shadow:0 18px 60px #0000000f}",
    ".vg-icon{width:46px;height:46px;display:grid;place-items:center;border-radius:13px;background:var(--accent);color:var(--accent-ink)}.vg-icon svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}",
    ".vg-eyebrow{display:block;margin-top:18px;color:var(--muted);font:700 10px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.08em;text-transform:uppercase}",
    "h1{margin:6px 0 8px;font-size:23px;line-height:1.15;letter-spacing:-.025em}p{margin:0 0 12px}.vg-steps{margin:4px 0 18px;padding-left:20px;color:var(--muted)}.vg-steps li{margin:4px 0}",
    ".vg-btn{width:100%;min-height:46px;border:0;border-radius:12px;background:var(--accent);color:var(--accent-ink);font:650 14px/1 system-ui,sans-serif;font-family:inherit;cursor:pointer;transition:transform .1s,opacity .15s}",
    ".vg-btn:hover{opacity:.9}.vg-btn:active{transform:scale(.98)}.vg-btn:focus-visible{outline:2px solid var(--accent);outline-offset:3px}.vg-btn[disabled]{opacity:.6;cursor:progress}",
    ".vg-status{min-height:20px;margin:10px 0 0;color:var(--warn);font-size:13px}.vg-note{margin:8px 0 0;padding-top:12px;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px}",
    "@media (prefers-reduced-motion:reduce){.vg-btn{transition:none}}",
);

/// `vpnGateRetryJs()`.
pub const RETRY_JS: &str = concat!(
    "(function(){var b=document.getElementById(\"vg-retry\"),s=document.getElementById(\"vg-status\");",
    "b.addEventListener(\"click\",function(){b.disabled=true;b.textContent=\"Comprobando…\";s.textContent=\"\";",
    "fetch(\"/api/vpn-gate?fresh=1\",{credentials:\"same-origin\",cache:\"no-store\"}).then(function(r){return r.json();}).then(function(d){",
    "if(d&&d.ok&&!d.blocked){location.reload();return;}s.textContent=\"Todavía detectamos \"+(d&&d.label?d.label:\"una conexión bloqueada\")+\". Cambia de conexión y vuelve a intentarlo.\";})",
    ".catch(function(){s.textContent=\"No se pudo comprobar. Revisa tu conexión e inténtalo de nuevo.\";})",
    ".finally(function(){b.disabled=false;b.textContent=\"Ya la desactivé\";});});})();",
);
