//! `/api/cloudflare`, `/api/cloudflare/status`, `/api/cloudflare/config` and `POST /api/cloudflare/turnstile/verify`
//! (cloudflare-turnstile.php, `cfTurnstileHandleApi`, reached from api.php; `/api/cloudflare/turnstile/config` is
//! `turnstile_config.rs`). The config answers whether Turnstile is on and its site key; the status adds the Durable
//! Objects store (`doStorageDir()` makes `data_storage/durable_objects/` when missing, so it reads as enabled); the
//! verify answers the desktop and unconfigured bypasses, an empty token, and Cloudflare's documented test tokens, and
//! on success sets the signed `cf_clearance` cookie (HMAC with `authPepper()`). Pretty JSON with unescaped slashes,
//! through `ob_gzhandler`, after `core::api_php::preamble`.
//!
//! PHP answers: a token Cloudflare itself must check (network), a token PHP would cast with a warning (array, float), a
//! form or multipart body, Supabase configured (the pepper may come from Storage), and every other path or method
//! under the prefix (api.php goes on to its later handlers).

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{env, gates, phpjson, router_steps, security, supabase_cfg, supabase_local, Ctx, Reply, Step};
use crate::{step, State};

const VERIFY: &str = "/api/cloudflare/turnstile/verify";

fn ours(path: &str) -> bool {
    matches!(path, "/api/cloudflare" | "/api/cloudflare/status" | "/api/cloudflare/config" | VERIFY)
}

pub fn route_for(path: &str) -> Option<Route> {
    ours(path).then_some(Route { handler: handle, max_body: 1 << 20 })
}

/// router.php's steps are run by the handler itself (`routes::self_prelude`).
pub fn self_prelude(path: &str) -> bool {
    ours(path)
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// One key as `cfTurnstileConfig()` resolves it: the secret file, then `secretGet`, then `envValue`, then `getenv`, each
/// later non-empty value winning.
fn config_key(ctx: &Ctx, name: &str) -> Step<String> {
    let mut key = String::new();
    for file in [name.to_string(), name.to_ascii_lowercase()] {
        if let Ok(raw) = std::fs::read(ctx.env.secrets_dir.join(file)) {
            let v = env::sanitize(&String::from_utf8_lossy(&raw));
            if !v.is_empty() {
                key = v;
            }
            break;
        }
    }
    let Ok(v) = ctx.env.secret(name) else { return Step::Php };
    for v in [env::sanitize(&v), env::sanitize(&ctx.env.value(name)), env::sanitize(&std::env::var(name).unwrap_or_default())] {
        if !v.is_empty() {
            key = v;
        }
    }
    Step::Go(env::sanitize(&key))
}

/// PHP `empty()` of a string.
fn empty(s: &str) -> bool {
    s.is_empty() || s == "0"
}

struct Config {
    enabled: bool,
    site_key: String,
    desktop: bool,
}

fn config(ctx: &Ctx) -> Step<Config> {
    let site = step!(config_key(ctx, "CF_TURNSTILE_SITE_KEY"));
    let secret = step!(config_key(ctx, "CF_TURNSTILE_SECRET_KEY"));
    let desktop = security::desktop_bridge_valid(ctx);
    Step::Go(Config { enabled: !empty(&site) && !empty(&secret) && !desktop, site_key: if desktop { String::new() } else { site }, desktop })
}

/// `hashcodDesktopEnabled()`.
fn desktop_enabled() -> bool {
    let v = std::env::var("HASHCOD_DESKTOP").unwrap_or_default();
    ["1", "true", "yes", "on"].contains(&env::php_trim(&v).to_ascii_lowercase().as_str())
}

/// `cfTurnstileVerify($token)` where it needs no network: `None` hands the request to PHP.
fn verify(ctx: &Ctx, cfg: &Config, token: &Value) -> Step<Option<Value>> {
    if security::desktop_bridge_valid(ctx) {
        return Step::Go(Some(json!({
            "ok": true, "success": true, "bypassed": true, "desktop": true, "hostname": "127.0.0.1",
            "message": "Turnstile omitido dentro de la aplicación de escritorio autenticada.",
        })));
    }
    let bypass_secret = match ctx.env.secret("CF_TURNSTILE_BYPASS") { Ok(v) => v, Err(_) => return Step::Php };
    if !cfg.enabled || ctx.env.value("CF_TURNSTILE_BYPASS") == "1" || bypass_secret == "1" {
        return Step::Go(Some(json!({"ok": true, "success": true, "bypassed": true, "message": "Turnstile no configurado, omitido por configuración o en modo test"})));
    }
    let token = match token {
        Value::Array(_) | Value::Object(_) => return Step::Php,
        v => match phpjson::strval(Some(v)) { Ok(s) => s, Err(_) => return Step::Php },
    };
    let token = env::php_trim(&token);
    if token.is_empty() {
        return Step::Go(Some(json!({"ok": false, "success": false, "error": "Token de Cloudflare Turnstile no suministrado"})));
    }
    let now = router_steps::gmdate_c(crate::core::auth::now()).unwrap_or_default();
    Step::Go(match token {
        "1x00000000000000000000AA" | "cf_test_pass_token" => {
            Some(json!({"ok": true, "success": true, "hostname": "localhost", "action": "test", "challenge_ts": now, "error_codes": []}))
        }
        "2x00000000000000000000AB" => Some(json!({"ok": false, "success": false, "error_codes": ["invalid-input-response"]})),
        "3x00000000000000000000FF" => Some(json!({"ok": false, "success": false, "error_codes": ["timeout-or-duplicate"]})),
        _ => None,
    })
}

fn b64url(data: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(data)
}

/// `cfGenerateClearanceToken()`: `{ip, exp, nonce}` as JSON, base64url, `.`, HMAC-SHA256 hex with the pepper.
fn clearance_token(ip: &str, pepper: &str) -> String {
    let exp = crate::core::auth::now() + 900;
    let payload = json!({"ip": ip, "exp": exp, "nonce": supabase_local::random_hex(8)});
    let encoded = b64url(&phpjson::encode(&payload, phpjson::DEFAULT));
    let sig = supabase_local::hmac_sha256_hex(pepper.as_bytes(), encoded.as_bytes());
    format!("{encoded}.{sig}")
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method == hyper::Method::HEAD {
        return Step::Php; // PHP's built-in server answers HEAD itself (headers, no body)
    }
    step!(gates::router_prelude_gates_only(state, ctx).await);
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let path = ctx.path.clone();
    let is_post = ctx.method == hyper::Method::POST;
    if path == VERIFY && !is_post {
        return Step::Php; // falls through to api.php's later handlers
    }
    let cfg = step!(config(ctx));
    let mut verified = None;
    let mut pepper = None;
    if path == VERIFY {
        let ct = ctx.header("content-type").unwrap_or_default().to_ascii_lowercase();
        if ct.starts_with("multipart/form-data") {
            return Step::Php;
        }
        let data = match phpjson::decode(&ctx.body) { Ok(v) => v, Err(_) => return Step::Php };
        let data = data.filter(|v| !phpjson::empty(Some(v))).unwrap_or_else(|| json!([]));
        let token = ["token", "cf-turnstile-response", "cf_turnstile_response"].iter().find_map(|k| phpjson::get(&data, k)).cloned().unwrap_or(json!(""));
        let Some(res) = step!(verify(ctx, &cfg, &token)) else { return Step::Php };
        if !phpjson::empty(res.get("ok")) {
            if step!(supabase_cfg::configured(&ctx.env)) {
                return Step::Php;
            }
            pepper = Some(step!(supabase_local::auth_pepper(ctx)));
        }
        verified = Some(res);
    }

    step!(api_php::preamble(state, ctx).await);
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    let payload = match path.as_str() {
        "/api/cloudflare/config" => json!({
            "ok": true, "enabled": cfg.enabled, "site_key": cfg.site_key, "desktop_bypass": cfg.desktop, "service": "Cloudflare Turnstile",
            "status": if cfg.desktop { "desktop-local" } else { "active" },
        }),
        "/api/cloudflare/status" | "/api/cloudflare" => {
            let dir = ctx.env.app_dir.join("data_storage/durable_objects");
            api_php::ensure_dir(&dir);
            json!({
                "ok": true, "service": "Cloudflare Ecosystem",
                "turnstile": {"configured": cfg.enabled, "site_key": cfg.site_key, "mode": if cfg.desktop { "desktop-loopback" } else { "managed" }},
                "durable_objects": {"enabled": dir.is_dir(), "storage": "data_storage/durable_objects"},
                "timestamp": router_steps::gmdate_c(crate::core::auth::now()).unwrap_or_default(),
            })
        }
        _ => {
            let mut res: Map<String, Value> = match verified { Some(Value::Object(m)) => m, _ => Map::new() };
            if let Some(pepper) = pepper {
                let ip = step!(security::client_ip(ctx));
                let token = clearance_token(&ip, &pepper);
                res.insert("clearance_token".into(), json!(token));
                let secure = if desktop_enabled() { "" } else { "; Secure" };
                ctx.out.header("Set-Cookie", format!("cf_clearance={token}; Path=/; Max-Age=900; HttpOnly{secure}; SameSite=Strict"));
            }
            Value::Object(res)
        }
    };
    let body = api_php::encode_pretty(&payload, phpjson::SLASHES);
    let mut reply = std::mem::take(&mut ctx.out);
    reply.body = body;
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
