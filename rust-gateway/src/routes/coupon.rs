//! `/api/hashcod-coupon` (`coupon-system.php`): the signed 20 % coupon. GET issues one (or returns the one already in
//! the visitor's PHP session while it is valid); POST validates a code. The coupon is kept in PHP's own session
//! (`PHPSESSID`, files handler), read and written here in PHP's format (`core::php_session`).
//!
//! router.php reaches it after the period guard (Pro required) and `pqaRequirePermitForMutation`, without
//! `securityBootstrap`. Handed to PHP before anything is counted or written: the shared Redis state configured (PHP
//! keeps sessions there), a session file this platform would not have written, a signing key that only PHP can read
//! or would generate, and JSON bodies serde_json cannot read as PHP does.

use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;

use super::{Fut, Route};
use crate::core::php_session::{self, PKey, PVal, Probe};
use crate::core::router_steps::{gmdate_c, php_index, php_intval_str, php_trim, pqa_require_permit_for_mutation, reply_with, secret_get, server_var};
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

const PATH: &str = "/api/hashcod-coupon";
const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: 4096 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn hmac(key: &[u8], msg: &[u8]) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("any key length");
    mac.update(msg);
    mac.finalize().into_bytes().to_vec()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `hashcodCouponSigningKey()`: `Go(None)` where PHP returns ''. The flag says PHP reached `secretsVaultDir()`, which
/// creates `data_storage/security` (0700) when missing; the caller does that where PHP would.
fn signing_key(ctx: &Ctx) -> Step<(Option<Vec<u8>>, bool)> {
    for name in ["L8_COUPON_SIGNING_KEY", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "SUPABASE_SECRET_KEY", "L8_ACCESS_GATE_COOKIE_SECRET"] {
        let raw = step!(secret_get(ctx, name, ""));
        let raw = php_trim(&raw);
        if !raw.is_empty() {
            return Step::Go((Some(hmac(raw.as_bytes(), b"hashcod|coupon-validation|v1")), false));
        }
    }
    let Ok(master) = ctx.env.vault_master_key() else { return Step::Php };
    let Ok(stored) = std::fs::read(ctx.env.app_dir.join("data_storage/security/.vault_master")) else { return Step::Go((None, true)) };
    let trimmed = crate::core::env::php_trim_bytes(&stored);
    let bytes = if trimmed.len() == 64 && trimmed.iter().all(u8::is_ascii_hexdigit) {
        (0..32).map(|i| u8::from_str_radix(std::str::from_utf8(&trimmed[i * 2..i * 2 + 2]).unwrap_or("00"), 16).unwrap_or(0)).collect()
    } else {
        stored.clone()
    };
    if bytes != master {
        return Step::Go((None, true));
    }
    Step::Go((Some(hmac(&master, b"hashcod|coupon-validation|v1")), true))
}

fn signature(token: &str, nonce: &str, key: &[u8]) -> String {
    hex(&hmac(key, format!("HC20|{token}|{nonce}").as_bytes()))[..12].to_ascii_uppercase()
}

fn base36(mut n: i64) -> String {
    if n == 0 {
        return "0".into();
    }
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut out = Vec::new();
    while n > 0 {
        out.push(digits[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).expect("ascii")
}

fn random_token(len: usize) -> String {
    let mut buf = vec![0u8; len];
    getrandom::getrandom(&mut buf).expect("system randomness");
    buf.iter().map(|b| ALPHABET[(b & 31) as usize] as char).collect()
}

/// `hashcodCouponGenerate($key)`: the coupon array (with `expires_ts`).
fn generate(key: &[u8], now: i64) -> (String, i64, Value) {
    let expires = now + 30 * 86400;
    let token = base36(expires).to_ascii_uppercase();
    let nonce = random_token(8);
    let code = format!("HC20-{token}-{nonce}-{}", signature(&token, &nonce, key));
    let coupon = json!({
        "valid": true,
        "code": code,
        "campaign": "HASHCOD20",
        "discount_percent": 20,
        "expires_at": gmdate_c(expires).unwrap_or_default(),
    });
    (code, expires, coupon)
}

/// `hashcodCouponValidate($rawCode, $key)`.
fn validate(raw: &str, key: &[u8], now: i64) -> Value {
    let code = php_trim(raw).to_ascii_uppercase();
    let parts: Vec<&str> = code.split('-').collect();
    let ok = parts.len() == 4
        && parts[0] == "HC20"
        && (6..=8).contains(&parts[1].len())
        && parts[1].bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase())
        && parts[2].len() == 8
        && parts[2].bytes().all(|b| b.is_ascii_uppercase() || (b'2'..=b'9').contains(&b))
        && parts[3].len() == 12
        && parts[3].bytes().all(|b| b.is_ascii_digit() || (b'A'..=b'F').contains(&b));
    if !ok {
        return json!({"valid": false, "reason": "invalid_format"});
    }
    let (token, nonce, provided) = (parts[1], parts[2], parts[3]);
    let expires = i64::from_str_radix(&token.to_ascii_lowercase(), 36).unwrap_or(0);
    if expires <= 0 {
        return json!({"valid": false, "reason": "invalid_expiry"});
    }
    if signature(token, nonce, key) != provided {
        return json!({"valid": false, "reason": "invalid_signature"});
    }
    let expires_at = gmdate_c(expires).unwrap_or_default();
    if expires <= now {
        return json!({"valid": false, "reason": "expired", "expires_at": expires_at});
    }
    json!({"valid": true, "reason": "valid", "code": code, "campaign": "HASHCOD20", "discount_percent": 20, "expires_at": expires_at})
}

/// `(string)` and `empty()` of a session value.
fn pval_string(v: &PVal) -> String {
    match v {
        PVal::Null | PVal::Bool(false) => String::new(),
        PVal::Bool(true) => "1".into(),
        PVal::Int(i) => i.to_string(),
        PVal::Str(s) => String::from_utf8_lossy(s).into_owned(),
        PVal::Arr(_) => "Array".into(),
    }
}

fn pval_empty(v: Option<&PVal>) -> bool {
    match v {
        None | Some(PVal::Null) | Some(PVal::Bool(false)) | Some(PVal::Int(0)) => true,
        Some(PVal::Str(s)) => s.is_empty() || s == b"0",
        Some(PVal::Arr(a)) => a.is_empty(),
        _ => false,
    }
}

fn out(base: &Reply, status: u16, payload: Value) -> Reply {
    reply_with(base, status, crate::seal::php_json_unicode(&payload))
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    // ---- What would end in PHP, decided before anything is counted or written.
    if security::shared_state_configured() {
        return Step::Php;
    }
    let probe = php_session::probe(ctx.cookie("PHPSESSID"));
    if matches!(probe, Probe::Unsupported) {
        return Step::Php;
    }
    let (key, vault_dir) = step!(signing_key(ctx));
    let method = ctx.method.as_str().to_ascii_uppercase();
    let body = if method == "POST" && ctx.body.len() <= 2048 { step!(hcs::php_json_decode(&ctx.body)) } else { None };

    step!(crate::core::router_steps::period_guard(state, ctx, true, true).await);
    step!(pqa_require_permit_for_mutation(ctx, PATH));

    let mut base = ctx.out.clone();
    base.header("Content-Type", "application/json; charset=utf-8");
    base.header("Cache-Control", "no-store, max-age=0");
    base.header("Pragma", "no-cache");

    let site = server_var(ctx, "HTTP_SEC_FETCH_SITE").unwrap_or_default().to_ascii_lowercase();
    if (!site.is_empty() && site != "same-origin" && site != "same-site") || (server_var(ctx, "HTTP_ORIGIN").is_some() && !auth::origin_allowed(ctx)) {
        return Step::Go(out(&base, 403, json!({"ok": false, "error": "Solicitud no permitida.", "code": "origin_denied"})));
    }
    let rate = step!(security::rate_allow_sliding(ctx, "hashcod_coupon_v1", 60, 60, None));
    if !rate.allowed {
        return Step::Go(out(&base, 429, json!({"ok": false, "error": "Espera un momento y reintenta.", "code": "rate_limited"})));
    }
    if vault_dir {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        let dir = ctx.env.app_dir.join("data_storage/security");
        if !dir.is_dir() {
            let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir);
        }
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    let Some(key) = key else {
        return Step::Go(out(&base, 503, json!({"ok": false, "error": "No se pudo preparar el cupón.", "code": "coupon_signing_key_unavailable"})));
    };

    // session_start(): the cookie of a new id, then the `nocache` limiter headers.
    let Some(session) = php_session::start(&probe) else { return Step::Php };
    if session.is_new {
        base.add_header("Set-Cookie", session.cookie(auth::is_https(ctx)));
    }
    base.header("Expires", "Thu, 19 Nov 1981 08:52:00 GMT");
    base.header("Cache-Control", "no-store, no-cache, must-revalidate");
    base.header("Pragma", "no-cache");

    let now = auth::now();
    let mut data = session.data.clone();
    let action = ctx.get("action").map(|a| php_trim(&a).to_string()).unwrap_or_default();
    let reply = if method == "GET" && (action.is_empty() || action == "issue") {
        let mut reused = None;
        if let Some(existing @ PVal::Arr(_)) = &data {
            if !pval_empty(existing.get("code")) {
                let check = validate(&pval_string(existing.get("code").expect("not empty")), &key, now);
                if check["valid"] == json!(true) {
                    reused = Some(out(&base, 200, json!({"ok": true, "coupon": check, "reused": true})));
                }
            }
        }
        match reused {
            Some(r) => r,
            None => {
                let (code, expires, coupon) = generate(&key, now);
                data = Some(PVal::Arr(vec![
                    (PKey::Str(b"code".to_vec()), PVal::Str(code.into_bytes())),
                    (PKey::Str(b"issued_at".to_vec()), PVal::Int(now)),
                    (PKey::Str(b"expires_ts".to_vec()), PVal::Int(expires)),
                ]));
                out(&base, 200, json!({"ok": true, "coupon": coupon, "reused": false}))
            }
        }
    } else if method == "POST" {
        post(ctx, &base, body.as_ref(), &key, now)
    } else {
        let mut r = base.clone();
        r.header("Allow", "GET, POST");
        out(&r, 405, json!({"ok": false, "error": "Método no permitido.", "code": "method_not_allowed"}))
    };
    session.close(data.as_ref());
    Step::Go(reply)
}

fn post(ctx: &Ctx, base: &Reply, body: Option<&Value>, key: &[u8], now: i64) -> Reply {
    let declared = ctx.header("content-length").map(|v| php_intval_str(&v)).unwrap_or(0);
    if declared > 2048 || ctx.body.len() > 2048 {
        return out(base, 413, json!({"ok": false, "code": "body_too_large"}));
    }
    let Some(body) = body else {
        return out(base, 400, json!({"ok": false, "error": "Datos incorrectos.", "code": "invalid_json"}));
    };
    let action = match php_index(body, "action") {
        None | Some(Value::Null) => "validate".to_string(),
        Some(Value::String(s)) => php_trim(s).to_string(),
        Some(_) => String::new(),
    };
    if action != "validate" {
        return out(base, 400, json!({"ok": false, "error": "Acción no permitida.", "code": "unsupported_action"}));
    }
    let code = match php_index(body, "code") {
        Some(Value::String(s)) if s.len() <= 100 => s.clone(),
        _ => return out(base, 400, json!({"ok": false, "code": "invalid_code"})),
    };
    let result = validate(&code, key, now);
    let status = if result["valid"] == json!(true) { 200 } else { 422 };
    out(base, status, json!({"ok": true, "coupon": result}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coupon_codes_round_trip() {
        let key = hmac(b"k", b"hashcod|coupon-validation|v1");
        let now = 1_797_644_177;
        let (code, expires, coupon) = generate(&key, now);
        assert_eq!(base36(1_800_236_177), "trtb4h"); // php -r 'echo base_convert("1800236177", 10, 36);'
        assert_eq!(coupon["expires_at"], json!(gmdate_c(expires).unwrap()));
        let v = validate(&format!(" {} ", code.to_lowercase()), &key, now);
        assert_eq!(v["valid"], json!(true));
        assert_eq!(v["code"], json!(code));
        assert_eq!(validate(&code, &key, expires)["reason"], json!("expired"));
        assert_eq!(validate("HC20-000000-AAAAAAAA-000000000000", &key, now)["reason"], json!("invalid_expiry"));
        assert_eq!(validate("HC20-TQB8QH-AAAAAAAA-000000000000", &key, now)["reason"], json!("invalid_signature"));
        assert_eq!(validate("HC20-TQB8QH-AAAAAAA1-000000000000", &key, now)["reason"], json!("invalid_format"));
    }
}
