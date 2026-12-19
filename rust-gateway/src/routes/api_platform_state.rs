//! `/api/platform/state`, `/api/session/state` (api.php): the platform's persisted session (last command, inspected
//! repository and file), kept in Supabase per account key (`supabaseCurrentAccountKey()`).
//!
//! Rust answers where PHP never reaches Supabase or the account store: Supabase not configured (then GET answers
//! "Sin sesión previa" for the account key, and POST is refused by the account-session check after its rate limit,
//! 30 a minute), no session token to validate (or one PHP refuses unseen: shorter than 16 bytes), and the account key
//! from `account_key`, `X-Account-Key`, `X-L8-Account` or the anonymous `anon_` + HMAC of the address with the auth
//! pepper. Any other method falls through api.php to its unknown-route 404. Runs after `core::api_php::preamble`,
//! through `ob_gzhandler`.
//!
//! PHP answers: Supabase configured, a session token to validate, a form-encoded POST (`$_POST['account_key']`), the
//! pepper or the circuit breaker in a store only PHP reads, array syntax in the query, and a rate-limit refusal whose
//! gate record is PHP's.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::router_steps::server_var;
use crate::core::{gates, phpjson, platform_access, security, supabase_cfg, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    matches!(path, "/api/platform/state" | "/api/session/state").then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn hmac_sha256_hex(key: &[u8], data: &[u8]) -> String {
    use hmac::Mac;
    let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(key).expect("any key length");
    mac.update(data);
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

fn sha256_hex(data: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

/// `^[a-zA-Z0-9_-]{3,64}$` on a trimmed value (trim already removed a final newline).
fn valid_key(v: &[u8]) -> bool {
    (3..=64).contains(&v.len()) && v.iter().all(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
}

/// `supabaseCurrentAccountKey()` once the session token is known to need no lookup; Supabase is not configured.
fn account_key(ctx: &Ctx, get: &std::collections::HashMap<String, Vec<u8>>) -> Step<String> {
    let candidates = [get.get("account_key").cloned(), server_var(ctx, "HTTP_X_ACCOUNT_KEY").map(String::into_bytes), server_var(ctx, "HTTP_X_L8_ACCOUNT").map(String::into_bytes)];
    for c in candidates.into_iter().flatten() {
        let c = crate::core::php_text::trim(&c);
        if !c.is_empty() && valid_key(c) {
            return Step::Go(String::from_utf8_lossy(c).into_owned());
        }
    }
    // authPepper(): the configured pepper, else (Supabase not configured) the permanent master pepper.
    let pepper = match ctx.env.secret("L8_AUTH_PEPPER") {
        Ok(p) if !p.is_empty() => p,
        Ok(_) => sha256_hex(b"l8_auth_master_pepper_pqc_HASHCOD_PQC_MASTER_PEPPER_V1_2026_STABLE_SUPABASE_PERSISTENCE"),
        Err(_) => return Step::Php,
    };
    let ip = ctx.remote_addr.to_string();
    Step::Go(format!("anon_{}", &hmac_sha256_hex(pepper.as_bytes(), ip.as_bytes())[..16]))
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    if step!(supabase_cfg::configured(&ctx.env)) {
        return Step::Php;
    }
    if api_php::session_lookup_needed(&api_php::session_token(ctx, &get)) {
        return Step::Php;
    }
    let method = ctx.method.as_str().to_string();
    let content_type = ctx.header("content-type").unwrap_or_default().to_ascii_lowercase();
    if method == "POST" && (content_type.starts_with("application/x-www-form-urlencoded") || content_type.starts_with("multipart/form-data")) {
        return Step::Php;
    }
    let acct = step!(account_key(ctx, &get));
    if method == "GET" && (security::shared_state_configured() || gates::l8_cache_file_get(ctx, "sb_circuit_breaker").is_some()) {
        return Step::Php;
    }
    if method == "POST" && matches!(security::rate_deny_json(&platform_access::probe_copy(ctx), 30), Step::Php) {
        return Step::Php;
    }
    step!(api_php::preamble(state, ctx).await);
    let reply = match method.as_str() {
        "GET" => {
            let payload = json!({"ok": false, "account_key": acct, "state": Value::Null, "error": "Sin sesión previa", "source": Value::Null});
            api_php::json_reply(ctx, 200, api_php::encode_pretty(&payload, phpjson::UNICODE))
        }
        "POST" => {
            ctx.out.header("Content-Type", "application/json; charset=utf-8");
            let limit = step!(security::rate_allow_sliding(ctx, "platform_state_write", 30, 60, None));
            let r = if !limit.allowed { step!(security::rate_deny_json(ctx, 30)) } else { security::unauthorized_json(ctx, "Se requiere sesión de cuenta") };
            ctx.out = Reply::new();
            r
        }
        _ => api_php::not_found(ctx),
    };
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
