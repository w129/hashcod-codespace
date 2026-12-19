//! What the platform's entry APIs share, moved from PHP so they can answer in Rust (docs/RUST_GATEWAY.md):
//! - router.php: these APIs run with `REQUEST_URI` rewritten to `/api/admin-device/status` (`bootstrap_status`);
//! - policy-consent-lib.php: `policyConsentData` / `policyConsentGuard` (`consent_data`, `consent_guard`);
//! - platform-invite-lib.php: `guestData` / `guestActive` (`guest_active`);
//! - platform-period-lib.php: `platformPeriodActive`, `platformProEnds` (`period_active`, `pro_ends`);
//! - platform-auth-lib.php: `hashcodAuthAdminKey`, `hashcodAuthTrialEnds` (`admin_key`, `trial_ends`);
//! - account-addons-lib.php: `accountAddonsActive` (`addons_active`).
//!
//! Account grants (Pro, add-ons) live in the account service (GoTrue) behind PHP's per-instance cache. Rust reproduces them
//! only where PHP never asks: without a service key, PHP's answer is fixed (no grant). With a key, and a signed-in
//! account, the functions here answer `Step::Php`.

use serde_json::{json, Value};

use super::{auth, env::php_trim_bytes, hcs, security, Ctx, Reply, Step};
use crate::seal::Secret;
use crate::step;

/// The path router.php writes into `$_SERVER['REQUEST_URI']` before requiring these API files.
pub const STATUS_URI: &str = "/api/admin-device/status";
pub const CONSENT_COOKIE: &str = "hashcod_policy_consent_v1";
/// `POLICY_CONSENT_TTL`.
pub const CONSENT_TTL: i64 = 34_560_000;
pub const GUEST_COOKIE: &str = "hashcod_guest_v1";
/// `ACCOUNT_ADDONS`, in order.
pub const ADDONS: [&str; 3] = ["psot", "jupyter", "craft"];

/// `securityBootstrap('api')` as these APIs run it: router.php set `REQUEST_URI` to `/api/admin-device/status` first, so the
/// security layer sees that path (the admin-device `status` bucket, 180 per minute per IP, and no `api_global` limit).
pub fn bootstrap_status(ctx: &mut Ctx) -> Step<()> {
    let path = std::mem::replace(&mut ctx.path, STATUS_URI.to_string());
    let result = security::bootstrap(ctx, "api");
    ctx.path = path;
    result
}

/// A copy of the request (with no headers sent yet), to ask a step whether it would hand the request to PHP before this
/// request does anything that cannot be undone.
pub fn probe_copy(ctx: &Ctx) -> Ctx {
    Ctx {
        method: ctx.method.clone(),
        path: ctx.path.clone(),
        query: ctx.query.clone(),
        headers: ctx.headers.clone(),
        remote_addr: ctx.remote_addr,
        cookies: ctx.cookies.clone(),
        body: ctx.body.clone(),
        out: Reply::new(),
        env: ctx.env.clone(),
    }
}

/// `$_SERVER['HTTP_…']` as PHP's built-in server builds it (see security.rs): the header name upper-cased with `-` → `_`,
/// the first value of a repeated header, the later of two spellings that map to one variable.
pub fn server_var(ctx: &Ctx, var: &str) -> Option<String> {
    let want = var.strip_prefix("HTTP_")?;
    let mut found = None;
    for name in ctx.headers.keys() {
        let key: String = name.as_str().chars().map(|c| if c == '-' { '_' } else { c.to_ascii_uppercase() }).collect();
        if key == want {
            found = ctx.headers.get(name).map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned());
        }
    }
    found
}

/// `(int)($_SERVER['CONTENT_LENGTH'] ?? 0)`.
pub fn content_length(ctx: &Ctx) -> i64 {
    ctx.header("content-length").map(|v| hcs::int_of_str(&v)).unwrap_or(0)
}

/// `isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site'`.
pub fn cross_site(ctx: &Ctx) -> bool {
    server_var(ctx, "HTTP_SEC_FETCH_SITE").as_deref() == Some("cross-site")
}

/// `hcsJson($payload, $status)` on top of the headers sent so far, as the request's final answer.
pub fn halt<T>(ctx: &Ctx, payload: Value, status: u16) -> Step<T> {
    Step::Halt(ctx.out.clone().hcs_json(&payload, status))
}

/// `mldsaHost()`, `Php` for a Host that is not UTF-8 (PHP would compare and sign the raw bytes).
pub fn host(ctx: &Ctx) -> Step<String> {
    let raw = ctx.headers.get("host").map(|v| v.as_bytes()).unwrap_or(b"");
    match String::from_utf8(php_trim_bytes(raw).to_ascii_lowercase()) {
        Ok(h) => Step::Go(h),
        Err(_) => Step::Php,
    }
}

/// PHP's `(string)` cast of a decoded JSON value where it is compared with the host.
pub fn php_str(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => String::new(),
        Some(Value::Bool(true)) => "1".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) => i.to_string(),
            None => format!("\u{0}float:{n}"), // never equal to a host
        },
        Some(Value::Array(_)) | Some(Value::Object(_)) => "Array".into(),
    }
}

/// `is_int($v)`.
pub fn int(v: Option<&Value>) -> Option<i64> {
    v.and_then(Value::as_i64)
}

/// `$array[$key]` of a decoded PHP array (only an object can hold a string key).
pub fn get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(map) => map.get(key),
        _ => None,
    }
}

/// PHP's `empty()` of an array element.
pub fn php_empty(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::Bool(b)) => !b,
        Some(Value::Number(n)) => n.as_f64() == Some(0.0),
        Some(Value::String(s)) => s.is_empty() || s == "0",
        Some(Value::Array(a)) => a.is_empty(),
        Some(Value::Object(m)) => m.is_empty(),
    }
}

/// `preg_match('/^[a-f0-9-]{36}$/D', $v)`.
pub fn is_receipt(v: &str) -> bool {
    v.len() == 36 && v.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-')
}

/// Opens a cookie signed by the platform (`mldsaOpen`).
pub fn open(secret: &Secret, ctx: &Ctx, name: &str) -> Option<Value> {
    let raw = ctx.cookie(name).unwrap_or("");
    if raw.is_empty() {
        return None;
    }
    secret.open(raw)
}

/// `mldsaSeal($d)` for a payload that may hold values decoded from the edge (PHP floats, arrays): PHP's own
/// `json_encode($d, JSON_UNESCAPED_SLASHES)`, byte for byte.
pub fn seal_php(secret: &Secret, payload: &Value) -> Step<String> {
    let Some(unicode) = hcs::encode_php(payload) else { return Step::Php };
    Step::Go(secret.seal_json(&escape_unicode(&unicode)))
}

/// `JSON_UNESCAPED_UNICODE` output turned into the default one: every non-ASCII character (only ever inside strings) as
/// `\uXXXX` UTF-16 units, lower-case hex.
pub fn escape_unicode(json: &[u8]) -> Vec<u8> {
    let text = String::from_utf8_lossy(json);
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            let mut buf = [0u16; 2];
            for unit in c.encode_utf16(&mut buf) {
                out.push_str(&format!("\\u{unit:04x}"));
            }
        }
    }
    out.into_bytes()
}

// ---------------------------------------------------------------------------------------------------------------------
// policy-consent-lib.php

/// `POLICY_CONSENT_VERSION` (= `HASHCOD_POLICIES_VERSION` in platform-policies.php), read from the PHP file itself so a
/// new version applies to both sides at once. `Php` when the file does not say it in the expected form.
pub fn policy_version(ctx: &Ctx) -> Step<String> {
    let Ok(text) = std::fs::read_to_string(ctx.env.app_dir.join("platform-policies.php")) else { return Step::Php };
    for line in text.lines() {
        if let Some(rest) = line.trim_start().strip_prefix("const HASHCOD_POLICIES_VERSION = '") {
            if let Some(version) = rest.strip_suffix("';") {
                if !version.is_empty() && version.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-') {
                    return Step::Go(version.to_string());
                }
            }
            return Step::Php;
        }
    }
    Step::Php
}

/// What `policyConsentData()` keeps.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Consent {
    pub receipt: String,
    pub accepted_at: i64,
}

/// `policyConsentData()`.
pub fn consent_data(ctx: &Ctx, secret: &Secret, host: &str, version: &str) -> Option<Consent> {
    let data = open(secret, ctx, CONSENT_COOKIE)?;
    if !(data.is_object() || data.is_array()) || get(&data, "kind") != Some(&json!("policy-consent-v1")) || php_str(get(&data, "host")) != host {
        return None;
    }
    if get(&data, "version").and_then(Value::as_str) != Some(version) {
        return None;
    }
    let receipt = get(&data, "receipt").and_then(Value::as_str).filter(|r| is_receipt(r))?;
    let accepted_at = int(get(&data, "acceptedAt"))?;
    Some(Consent { receipt: receipt.to_string(), accepted_at })
}

/// The answer `policyConsentGuard()` sends (on top of the headers sent so far) when the policy is not accepted.
pub fn consent_refusal(ctx: &Ctx) -> Reply {
    let mut reply = ctx.out.clone();
    reply.status = 403;
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header("Cache-Control", "no-store");
    reply.body = crate::seal::php_json_unicode(&json!({"ok": false, "code": "policy_consent_required", "error": "Acepta las Políticas de uso y privacidad para continuar."}));
    reply
}

/// `policyConsentIssueCookie($evidence)` / `policyConsentAdopt` (cookie part).
pub fn issue_consent_cookie(ctx: &mut Ctx, secret: &Secret, host: &str, version: &str, receipt: &str, accepted_at: i64, now: i64) {
    let sealed = secret.seal(&json!({"kind": "policy-consent-v1", "host": host, "version": version, "receipt": receipt, "acceptedAt": accepted_at}));
    auth::set_cookie(ctx, CONSENT_COOKIE, &sealed, now + CONSENT_TTL);
}

// ---------------------------------------------------------------------------------------------------------------------
// platform-invite-lib.php (guest window), platform-period-lib.php, platform-auth-lib.php, account-addons-lib.php

/// `guestActive()`.
pub fn guest_active(ctx: &Ctx, secret: &Secret, host: &str, now: i64) -> bool {
    let Some(data) = open(secret, ctx, GUEST_COOKIE) else { return false };
    if !(data.is_object() || data.is_array()) || get(&data, "kind") != Some(&json!("guest-v1")) || php_str(get(&data, "host")) != host {
        return false;
    }
    int(get(&data, "expiresAt")).is_some_and(|e| e > now)
}

/// `hashcodAuthAdminKey()`; `Php` when a key may be in a store only PHP reads.
pub fn admin_key(ctx: &Ctx) -> Step<String> {
    for name in ["HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"] {
        let Ok(value) = ctx.env.secret(name) else { return Step::Php };
        let value = super::env::php_trim(&value);
        if !value.is_empty() {
            return Step::Go(value.to_string());
        }
    }
    Step::Go(String::new())
}

/// Everything the period, Pro and add-on checks read from one request, read once.
pub struct Visitor {
    pub secret: Secret,
    pub host: String,
    pub session: Option<auth::Session>,
    /// `platformPeriodData()`.
    pub period: Option<Value>,
    /// `hashcodAuthAdminKey() !== ''`.
    pub has_admin_key: bool,
}

impl Visitor {
    /// Reads the platform secret, Host, session, period cookie and whether a service key exists. `Php` where any of
    /// these is out of Rust's reach.
    pub fn read(ctx: &Ctx) -> Step<Visitor> {
        let secret = step!(auth::access_secret(&ctx.env));
        let host = step!(host(ctx));
        let session = step!(auth::auth_session(ctx));
        let period = step!(auth::period_data(ctx));
        let has_admin_key = !step!(admin_key(ctx)).is_empty();
        Step::Go(Visitor { secret, host, session, period, has_admin_key })
    }

    /// `hashcodAuthOk()`.
    pub fn auth_ok(&self, ctx: &Ctx) -> bool {
        !auth::auth_required(&ctx.env) || self.session.is_some()
    }

    pub fn guest_active(&self, ctx: &Ctx, now: i64) -> bool {
        guest_active(ctx, &self.secret, &self.host, now)
    }

    /// `platformPeriodActive()`.
    pub fn period_active(&self, ctx: &Ctx, now: i64) -> bool {
        if !self.auth_ok(ctx) {
            return false;
        }
        if self.guest_active(ctx, now) {
            return true;
        }
        let Some(data) = &self.period else { return false };
        get(data, "state") == Some(&json!("active"))
            && int(get(data, "days")).is_some_and(|d| [10, 20, 30, 60].contains(&d))
            && int(get(data, "expiresAt")).is_some_and(|e| e > now)
            && get(data, "token").and_then(Value::as_str).is_some_and(|t| !t.is_empty())
    }

    /// `platformProEnds()`. `Php` where PHP would ask the account service (`accountProEnds` with a service key).
    pub fn pro_ends(&self, ctx: &Ctx, now: i64) -> Step<Option<i64>> {
        if !self.period_active(ctx, now) {
            return Step::Go(None);
        }
        let signed = self.period.as_ref().and_then(|d| int(get(d, "proExpiresAt"))).filter(|u| *u > now);
        if self.session.is_none() {
            return Step::Go(signed);
        }
        if self.has_admin_key {
            return Step::Php;
        }
        Step::Go(signed)
    }

    /// `hashcodAuthTrialEnds()`. `Php` where PHP's integer would overflow into a float.
    pub fn trial_ends(&self, ctx: &Ctx) -> Step<Option<i64>> {
        let Some(session) = self.session.as_ref().filter(|s| s.ca > 0 && auth::auth_required(&ctx.env)) else { return Step::Go(None) };
        let raw = ctx.env.value("HASHCOD_TRIAL_DAYS");
        let mut days = hcs::int_of_str(if raw.is_empty() { "30" } else { &raw });
        if !(0..=365).contains(&days) {
            days = 30;
        }
        match session.ca.checked_add(days * 86400) {
            Some(v) => Step::Go(Some(v)),
            None => Step::Php,
        }
    }

    /// `accountAddonsActive()`. `Php` where PHP would ask the account service.
    pub fn addons_active(&self, ctx: &Ctx, now: i64) -> Step<Vec<&'static str>> {
        if std::env::var_os("HASHCOD_ADDONS_OPEN").is_some_and(|v| v == "1") {
            return Step::Go(ADDONS.to_vec());
        }
        let Some(session) = &self.session else { return Step::Go(Vec::new()) };
        if session.guest_until > 0 {
            return Step::Go(Vec::new());
        }
        if self.has_admin_key {
            return Step::Php; // accountAddonsLookup: PHP's cache, then GoTrue
        }
        // accountAddonsWithPro([], platformProActive()): Jupyter MFA for every account, Hashcod Craft with paid Pro.
        let pro = step!(self.pro_ends(ctx, now)).is_some();
        Step::Go(if pro { vec!["jupyter", "craft"] } else { vec!["jupyter"] })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unicode_escapes_like_php() {
        assert_eq!(escape_unicode("{\"a\":\"cañón €😀\"}".as_bytes()), br#"{"a":"ca\u00f1\u00f3n \u20ac\ud83d\ude00"}"#.to_vec());
        assert_eq!(escape_unicode(b"[1,2]"), b"[1,2]".to_vec());
    }

    #[test]
    fn receipts_and_empty() {
        assert!(is_receipt("0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b"));
        assert!(is_receipt("------------------------------------"));
        assert!(!is_receipt("0B6F1C2E-3A4D-4E5F-8A9B-0C1D2E3F4A5B"));
        assert!(!is_receipt("0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5"));
        assert!(php_empty(Some(&json!("0"))) && php_empty(Some(&json!(0.0))) && php_empty(Some(&json!({}))) && !php_empty(Some(&json!("a"))));
        assert_eq!(php_str(Some(&json!(5))), "5");
        assert_eq!(php_str(Some(&json!([1]))), "Array");
    }
}
