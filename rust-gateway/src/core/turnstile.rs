//! `cfTurnstileVerify($token)` (cloudflare-turnstile.php) and the parts of `cfTurnstileConfig()` it needs: the
//! desktop bridge and bypass settings, Cloudflare's documented test tokens, and the call to Cloudflare's `siteverify`
//! (curl: form-encoded POST, 4 s connect / 6 s total timeout; on a failed call, a status other than 200 or 400, or an
//! answer that is not a JSON object, PHP posts the same form once more with its stream wrapper, which keeps the answer
//! only for a 2xx status).
//!
//! Not reproduced: the stream wrapper's second POST follows redirects; here a redirect counts as a failed call
//! (Cloudflare's endpoint does not redirect).

use hyper::Method;
use serde_json::Value;

use super::env::sanitize;
use super::{phpjson, security, supabase_cfg, Ctx, Step};
use crate::step;

const SITEVERIFY: &str = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

#[cfg(test)]
thread_local! {
    /// Tests point the call at a fake server.
    pub static URL_OVERRIDE: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

fn siteverify_url() -> String {
    #[cfg(test)]
    if let Some(u) = URL_OVERRIDE.with(|o| o.borrow().clone()) {
        return u;
    }
    SITEVERIFY.to_string()
}

/// One key as `cfTurnstileConfig()` resolves it: the secret file, then `secretGet`, then `envValue`, then `getenv`, each
/// later non-empty value winning.
fn config_key(ctx: &Ctx, name: &str) -> Step<String> {
    let mut key = String::new();
    for file in [name.to_string(), name.to_ascii_lowercase()] {
        if let Ok(raw) = std::fs::read(ctx.env.secrets_dir.join(file)) {
            let v = sanitize(&String::from_utf8_lossy(&raw));
            if !v.is_empty() {
                key = v;
            }
            break;
        }
    }
    let Ok(v) = ctx.env.secret(name) else { return Step::Php };
    for v in [sanitize(&v), sanitize(&ctx.env.value(name)), sanitize(&std::env::var(name).unwrap_or_default())] {
        if !v.is_empty() {
            key = v;
        }
    }
    Step::Go(sanitize(&key))
}

fn empty(s: &str) -> bool {
    s.is_empty() || s == "0"
}

/// What `cfTurnstileVerify` needs from the configuration, read before anything is counted.
#[derive(Debug, Clone)]
pub struct Turnstile {
    /// `cfTurnstileIsEnabled()`.
    pub enabled: bool,
    desktop: bool,
    bypass: bool,
    secret_key: String,
}

impl Turnstile {
    /// `Php` where `loadEnvFile()` would load a file, or a setting lives in a store only PHP reads.
    pub fn read(ctx: &Ctx) -> Step<Turnstile> {
        if supabase_cfg::env_files_present(&ctx.env) {
            return Step::Php;
        }
        let site = step!(config_key(ctx, "CF_TURNSTILE_SITE_KEY"));
        let secret_key = step!(config_key(ctx, "CF_TURNSTILE_SECRET_KEY"));
        let desktop = security::desktop_bridge_valid(ctx);
        let Ok(bypass_secret) = ctx.env.secret("CF_TURNSTILE_BYPASS") else { return Step::Php };
        let bypass = ctx.env.value("CF_TURNSTILE_BYPASS") == "1" || bypass_secret == "1";
        Step::Go(Turnstile { enabled: !empty(&site) && !empty(&secret_key) && !desktop, desktop, bypass, secret_key })
    }

    /// `cfTurnstileVerify($token)`: `ok` and `error_codes` (what the callers read).
    pub async fn verify(&self, ctx: &Ctx, token: &str) -> Verdict {
        let pass = Verdict { ok: true, error_codes: Vec::new() };
        if self.desktop || !self.enabled || self.bypass {
            return pass;
        }
        let token = super::env::php_trim(token);
        if token.is_empty() {
            return Verdict { ok: false, error_codes: Vec::new() };
        }
        match token {
            "1x00000000000000000000AA" | "cf_test_pass_token" => return pass,
            "2x00000000000000000000AB" => return Verdict { ok: false, error_codes: vec![Value::from("invalid-input-response")] },
            "3x00000000000000000000FF" => return Verdict { ok: false, error_codes: vec![Value::from("timeout-or-duplicate")] },
            _ => {}
        }
        let mut form = format!("secret={}&response={}", urlencode(&self.secret_key), urlencode(token));
        let ip = ctx.remote_addr.to_string();
        if security::filter_valid_ip(&ip, true) {
            form.push_str(&format!("&remoteip={}", urlencode(&ip)));
        }
        let url = siteverify_url();
        let ct = ("Content-Type", "application/x-www-form-urlencoded".to_string());
        let curl = super::gotrue::send(Method::POST, &url, &[("Accept", "*/*".to_string()), ct.clone()], Some(form.clone().into_bytes()), 4, 6, usize::MAX).await;
        if let Some((code, raw)) = curl {
            if code == 200 || code == 400 {
                if let Some(v) = answer(&raw) {
                    return v;
                }
            }
        }
        let stream = super::gotrue::send(Method::POST, &url, &[ct, ("Connection", "close".to_string())], Some(form.into_bytes()), 6, 6, usize::MAX).await;
        if let Some((code, raw)) = stream {
            if (200..300).contains(&code) {
                if let Some(v) = answer(&raw) {
                    return v;
                }
            }
        }
        Verdict { ok: false, error_codes: Vec::new() }
    }
}

/// `json_decode($raw, true)` as an array: `success` (PHP `!empty`) and `error-codes`.
fn answer(raw: &[u8]) -> Option<Verdict> {
    let data = phpjson::decode(raw).ok().flatten().filter(phpjson::is_array)?;
    let ok = !phpjson::empty(phpjson::get(&data, "success"));
    let error_codes = match phpjson::get(&data, "error-codes") {
        Some(v) if phpjson::is_array(v) => phpjson::values(v).into_iter().cloned().collect(),
        _ => Vec::new(),
    };
    Some(Verdict { ok, error_codes })
}

/// What a verification decided.
#[derive(Debug, Clone, PartialEq)]
pub struct Verdict {
    pub ok: bool,
    pub error_codes: Vec<Value>,
}

impl Verdict {
    /// `in_array($code, $codes, true)`.
    pub fn has_code(&self, code: &str) -> bool {
        self.error_codes.iter().any(|c| c.as_str() == Some(code))
    }
}

/// PHP's `urlencode()` (what `http_build_query` writes).
pub fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.') {
            out.push(b as char);
        } else if b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn form_encoding() {
        assert_eq!(urlencode("a b~*/é"), "a+b%7E%2A%2F%C3%A9");
    }

    #[test]
    fn answers() {
        assert_eq!(answer(br#"{"success":true}"#), Some(Verdict { ok: true, error_codes: vec![] }));
        let v = answer(br#"{"success":false,"error-codes":["timeout-or-duplicate"]}"#).unwrap();
        assert!(!v.ok && v.has_code("timeout-or-duplicate"));
        assert_eq!(answer(b"\"x\""), None);
        assert_eq!(answer(b"nope"), None);
    }
}
