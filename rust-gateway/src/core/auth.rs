//! Who the visitor is, read from the platform's signed cookies, exactly as PHP reads them:
//! - mldsa-access.php: `mldsaAccessSecret` (`access_secret`), `mldsaHost` (`host`), `mldsaOriginAllowed`
//!   (`origin_allowed`) and `mldsaCookie` (`set_cookie`, byte for byte PHP's `setcookie` header);
//! - platform-visits-lib.php: `platformVisitorId` (`visitor_id`), `hashcodClientTimeZone` / `hashcodClientDay`;
//! - platform-auth-lib.php: `hashcodAuthSession` (`auth_session`), `hashcodAuthRequired`, `hashcodAuthOk`;
//! - platform-period-lib.php: `platformPeriodData` (`period_data`).
//!
//! The request is handed to PHP (`Step::Php`) only where PHP would read something Rust cannot (the shared secret store,
//! the account service behind `hashcodAuthStillValid`) or write a secret it generates on first use.

use std::str::FromStr;

use chrono::DateTime;
use chrono_tz::Tz;
use serde_json::{json, Value};

use super::env::{on_railway, php_trim, php_trim_bytes, Env};
use super::{Ctx, Step};
use crate::seal::Secret;
use crate::step;

/// `HASHCOD_AUTH_COOKIE`.
pub const AUTH_COOKIE: &str = "hashcod_auth_v1";
/// `PLATFORM_VISITS_COOKIE`.
pub const VISITOR_COOKIE: &str = "hashcod_visitor_v1";
/// `PLATFORM_VISITS_TTL`.
pub const VISITOR_TTL: i64 = 400 * 86400;
/// The cookie `platformPeriodData` reads.
pub const PERIOD_COOKIE: &str = "hashcod_platform_period_v1";

/// PHP's `time()`.
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

// ---------------------------------------------------------------------------------------------------------------------
// mldsa-access.php

/// `mldsaAccessSecret()`: the first of three secrets with at least 32 bytes once trimmed, else the generated
/// `L8_ACCESS_GATE_COOKIE_SECRET` (`secretEnsure`). `Php` when a secret lives where only PHP reads it, or when PHP would
/// generate and store a new one (no secret anywhere yet).
pub fn access_secret(env: &Env) -> Step<Secret> {
    let mut first = String::new();
    for (i, name) in ["L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY"].iter().enumerate() {
        let Ok(raw) = env.secret(name) else { return Step::Php };
        let v = php_trim(&raw);
        if v.len() >= 32 {
            return Step::Go(Secret::from_value(v));
        }
        if i == 0 {
            first = raw;
        }
    }
    // secretEnsure('L8_ACCESS_GATE_COOKIE_SECRET', ...) returns the existing value as is, untrimmed.
    if !first.is_empty() {
        return Step::Go(Secret::from_value(&first));
    }
    Step::Php
}

fn header_bytes<'a>(ctx: &'a Ctx, name: &str) -> &'a [u8] {
    ctx.headers.get(name).map(|v| v.as_bytes()).unwrap_or(b"")
}

/// `mldsaHost()`: `strtolower(trim($_SERVER['HTTP_HOST']))`.
pub fn host(ctx: &Ctx) -> String {
    String::from_utf8_lossy(&host_bytes(ctx)).into_owned()
}

fn host_bytes(ctx: &Ctx) -> Vec<u8> {
    php_trim_bytes(header_bytes(ctx, "host")).to_ascii_lowercase()
}

/// `mldsaHost()` where it goes into a signed cookie or is compared with one: `Php` for a Host that is not UTF-8 (PHP
/// would use the raw bytes, which a Rust string cannot carry).
fn host_checked(ctx: &Ctx) -> Step<String> {
    match String::from_utf8(host_bytes(ctx)) {
        Ok(h) => Step::Go(h),
        Err(_) => Step::Php,
    }
}

/// `mldsaHttps()` with security.php loaded (the router loads it first): `securityIsHttps()`. Under `php -S
/// 127.0.0.1:8001`, PHP's `HTTPS` is never set and `SERVER_PORT` is never 443, so those two clauses drop out.
pub fn is_https(ctx: &Ctx) -> bool {
    https_from(ctx, on_railway())
}

fn https_from(ctx: &Ctx, railway: bool) -> bool {
    let forwarded = header_bytes(ctx, "x-forwarded-proto").eq_ignore_ascii_case(b"https");
    let remote = ctx.remote_addr.to_string();
    let railway_https = railway
        && (remote == "127.0.0.1" || remote == "::1")
        && php_trim_bytes(header_bytes(ctx, "x-l8-railway-proto")).eq_ignore_ascii_case(b"https");
    forwarded || railway_https
}

/// `mldsaScheme()`.
pub fn scheme(ctx: &Ctx) -> &'static str {
    if is_https(ctx) { "https" } else { "http" }
}

/// `mldsaOriginAllowed()`: the Origin must be exactly this scheme and Host; with no Origin, `Sec-Fetch-Site` must say
/// same-origin or same-site. (Referer is not consulted, as in PHP.)
pub fn origin_allowed(ctx: &Ctx) -> bool {
    origin_allowed_with(ctx, is_https(ctx))
}

fn origin_allowed_with(ctx: &Ctx, https: bool) -> bool {
    let origin = php_trim_bytes(header_bytes(ctx, "origin"));
    if origin.is_empty() {
        let site = php_trim_bytes(header_bytes(ctx, "sec-fetch-site")).to_ascii_lowercase();
        return site == b"same-origin" || site == b"same-site";
    }
    let Some(url) = php_parse_url(origin) else { return false };
    let mut actual = url.scheme.unwrap_or_default().to_ascii_lowercase();
    actual.extend_from_slice(b"://");
    actual.extend_from_slice(&url.host.unwrap_or_default().to_ascii_lowercase());
    if let Some(port) = url.port {
        actual.extend_from_slice(format!(":{port}").as_bytes());
    }
    let mut expected = if https { b"https://".to_vec() } else { b"http://".to_vec() };
    expected.extend_from_slice(&host_bytes(ctx));
    expected == actual
}

/// PHP's `parse_url($s)` reduced to `[scheme, host, port]` (the parts same-origin checks read); `None` where `parse_url`
/// returns false.
pub fn parse_url_scheme_host_port(s: &[u8]) -> Option<(Option<Vec<u8>>, Option<Vec<u8>>, Option<u16>)> {
    php_parse_url(s).map(|u| (u.scheme, u.host, u.port))
}

/// The parts of PHP's `parse_url()` that `mldsaOriginAllowed` reads. `None` where `parse_url` returns false.
#[derive(Debug, Default, PartialEq)]
struct PhpUrl {
    scheme: Option<Vec<u8>>,
    host: Option<Vec<u8>>,
    /// `isset($parts['port'])` and its value.
    port: Option<u16>,
}

/// `parse_url($s, PHP_URL_HOST)`: `None` when PHP gives null (no host) or false (unparsable).
pub fn parse_url_host(s: &[u8]) -> Option<Vec<u8>> {
    php_parse_url(s).and_then(|u| u.host)
}

/// `mldsaOpen($raw)` for any signed cookie: `None` when it does not open; `Php` when the platform secret is not readable here.
pub fn open_signed(env: &Env, raw: &str) -> Step<Option<Value>> {
    open(env, raw)
}

/// A port of `php_url_parse_ex2` (ext/standard/url.c, PHP 8.3), up to the host; the path, query and fragment that
/// follow never make it fail.
fn php_parse_url(s0: &[u8]) -> Option<PhpUrl> {
    enum Next {
        Port(usize),
        Host,
        Path,
    }
    let ue = s0.len();
    let ctrl = |b: &[u8]| -> Vec<u8> { b.iter().map(|&c| if c < 32 || c == 127 { b'_' } else { c }).collect() };
    let cspn = |from: usize, chars: &[u8]| -> usize { (from..ue).find(|&i| chars.contains(&s0[i])).unwrap_or(ue) };
    let rel = |s: usize| s + 1 < ue && s0[s] == b'/' && s0[s + 1] == b'/';
    let mut ret = PhpUrl::default();
    let mut port_value: u16 = 0;
    let mut s = 0usize;

    let next = match s0.iter().position(|&c| c == b':') {
        Some(e) if e != s => {
            let valid = s0[..e].iter().all(|&c| c.is_ascii_alphanumeric() || c == b'+' || c == b'.' || c == b'-');
            if !valid {
                if e + 1 < ue && e < cspn(s, b"?#") {
                    Next::Port(e)
                } else if rel(s) {
                    s += 2;
                    Next::Host
                } else {
                    Next::Path
                }
            } else if e + 1 == ue {
                ret.scheme = Some(ctrl(&s0[..e]));
                return Some(ret);
            } else if s0[e + 1] != b'/' {
                let mut p = e + 1;
                while p < ue && s0[p].is_ascii_digit() {
                    p += 1;
                }
                if (p == ue || s0[p] == b'/') && p - e < 7 {
                    Next::Port(e)
                } else {
                    ret.scheme = Some(ctrl(&s0[..e]));
                    Next::Path
                }
            } else {
                ret.scheme = Some(ctrl(&s0[..e]));
                if e + 2 < ue && s0[e + 2] == b'/' {
                    s = e + 3;
                    if s0[..e].eq_ignore_ascii_case(b"file") && e + 3 < ue && s0[e + 3] == b'/' {
                        Next::Path
                    } else {
                        Next::Host
                    }
                } else {
                    Next::Path
                }
            }
        }
        Some(e) => Next::Port(e),
        None if rel(s) => {
            s += 2;
            Next::Host
        }
        None => Next::Path,
    };

    let next = match next {
        Next::Port(e) => {
            let p = e + 1;
            let mut pp = p;
            while pp < ue && pp - p < 6 && s0[pp].is_ascii_digit() {
                pp += 1;
            }
            if pp - p > 0 && pp - p < 6 && (pp == ue || s0[pp] == b'/') {
                let port: u32 = std::str::from_utf8(&s0[p..pp]).ok()?.parse().ok()?;
                if port > 65535 {
                    return None;
                }
                ret.port = Some(port as u16);
                port_value = port as u16;
                if rel(s) {
                    s += 2;
                }
                Next::Host
            } else if p == pp && pp == ue {
                return None;
            } else if rel(s) {
                s += 2;
                Next::Host
            } else {
                Next::Path
            }
        }
        other => other,
    };
    if !matches!(next, Next::Host) {
        return Some(ret);
    }

    let e = cspn(s, b"/?#");
    if let Some(at) = (s..e).rev().find(|&i| s0[i] == b'@') {
        s = at + 1;
    }
    let colon = if s < ue && s0[s] == b'[' && s0[e - 1] == b']' { None } else { (s..e).rev().find(|&i| s0[i] == b':') };
    let host_end = match colon {
        Some(p) => {
            if port_value == 0 {
                let digits = &s0[p + 1..e];
                if digits.len() > 5 {
                    return None;
                } else if !digits.is_empty() {
                    match c_strtol(digits) {
                        Some(port) if (0..=65535).contains(&port) => ret.port = Some(port as u16),
                        _ => return None,
                    }
                }
            }
            p
        }
        None => e,
    };
    if host_end <= s {
        return None;
    }
    ret.host = Some(ctrl(&s0[s..host_end]));
    Some(ret)
}

/// `parse_url($url)`'s scheme, host and port (`None` where `parse_url` returns false), for other modules.
pub fn parse_url_parts(url: &[u8]) -> Option<(Option<Vec<u8>>, Option<Vec<u8>>, Option<u16>)> {
    php_parse_url(url).map(|u| (u.scheme, u.host, u.port))
}

/// C's `strtol(buf, &end, 10)` on a short buffer: `None` when no digit was read (`end == buf`).
fn c_strtol(buf: &[u8]) -> Option<i64> {
    let mut i = 0;
    while i < buf.len() && matches!(buf[i], b' ' | b'\t' | b'\n' | b'\x0B' | b'\x0C' | b'\r') {
        i += 1;
    }
    let negative = i < buf.len() && buf[i] == b'-';
    if i < buf.len() && (buf[i] == b'-' || buf[i] == b'+') {
        i += 1;
    }
    let start = i;
    let mut value: i64 = 0;
    while i < buf.len() && buf[i].is_ascii_digit() {
        value = value * 10 + (buf[i] - b'0') as i64;
        i += 1;
    }
    (i > start).then_some(if negative { -value } else { value })
}

/// `mldsaCookie($name, $value, $expires)`: path `/`, Secure on HTTPS, HttpOnly, SameSite=Strict.
pub fn set_cookie(ctx: &mut Ctx, name: &str, value: &str, expires: i64) {
    set_cookie_at(ctx, name, value, expires, now());
}

fn set_cookie_at(ctx: &mut Ctx, name: &str, value: &str, expires: i64, now: i64) {
    let secure = is_https(ctx);
    if let Some(header) = setcookie_header(name, value, expires, "/", secure, true, "Strict", now) {
        ctx.out.add_header("Set-Cookie", header);
    }
}

/// The header PHP's `setcookie()` sends (ext/standard/head.c). `None` where PHP throws instead (an invalid name, an
/// expiry past year 9999).
#[allow(clippy::too_many_arguments)]
pub fn setcookie_header(name: &str, value: &str, expires: i64, path: &str, secure: bool, httponly: bool, samesite: &str, now: i64) -> Option<String> {
    if name.is_empty() || name.bytes().any(|b| matches!(b, b'=' | b',' | b';' | b' ' | b'\t' | b'\r' | b'\n' | b'\x0B' | b'\x0C')) {
        return None;
    }
    let mut out = String::from(name);
    if value.is_empty() {
        out.push_str("=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0");
    } else {
        out.push('=');
        out.push_str(&raw_url_encode(value));
        if expires > 0 {
            let date = DateTime::from_timestamp(expires, 0)?;
            if date.format("%Y").to_string().len() > 4 {
                return None;
            }
            out.push_str(&date.format("; expires=%a, %d %b %Y %H:%M:%S GMT").to_string());
            out.push_str(&format!("; Max-Age={}", (expires - now).max(0)));
        }
    }
    if !path.is_empty() {
        out.push_str("; path=");
        out.push_str(path);
    }
    if secure {
        out.push_str("; secure");
    }
    if httponly {
        out.push_str("; HttpOnly");
    }
    if !samesite.is_empty() {
        out.push_str("; SameSite=");
        out.push_str(samesite);
    }
    Some(out)
}

/// PHP's `rawurlencode()`.
pub fn raw_url_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// PHP's `(string)` cast of a decoded JSON value, as the host checks use it.
fn php_str(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => String::new(),
        Some(Value::Bool(true)) => "1".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => match (n.as_i64(), n.as_f64()) {
            (Some(i), _) => i.to_string(),
            (None, Some(f)) if f.fract() == 0.0 && f.abs() < 1e15 => format!("{f:.0}"),
            (None, Some(f)) => f.to_string(), // PHP writes large floats as 1.0E+25: no host ever looks like that
            _ => n.to_string(),
        },
        Some(Value::Array(_)) | Some(Value::Object(_)) => "Array".into(),
    }
}

/// `is_int($v)` for a decoded JSON value: integers that fit in PHP's int (larger ones decode as floats).
fn php_int(v: Option<&Value>) -> Option<i64> {
    v.and_then(Value::as_i64)
}

fn is_hex32(v: &str) -> bool {
    v.len() == 32 && v.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D`.
fn is_uuid(v: &str) -> bool {
    let b = v.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, &c)| if [8, 13, 18, 23].contains(&i) { c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(&c) })
}

/// Opens a signed cookie with the platform secret (`mldsaOpen`), or answers `None` when it does not open.
fn open(env: &Env, raw: &str) -> Step<Option<Value>> {
    let secret = step!(access_secret(env));
    Step::Go(secret.open(raw))
}

// ---------------------------------------------------------------------------------------------------------------------
// platform-visits-lib.php

/// `platformVisitorId()`: the id in a valid visitor cookie for this host, or a new one (and its Set-Cookie).
pub fn visitor_id(ctx: &mut Ctx) -> Step<String> {
    visitor_id_at(ctx, now(), random_hex16)
}

fn visitor_id_at(ctx: &mut Ctx, now: i64, new_id: impl FnOnce() -> Option<String>) -> Step<String> {
    let host = step!(host_checked(ctx));
    let env = ctx.env.clone();
    let secret = step!(access_secret(&env));
    let raw = ctx.cookie(VISITOR_COOKIE).unwrap_or("");
    if !raw.is_empty() {
        if let Some(data) = secret.open(raw) {
            if data.get("kind") == Some(&json!("visitor-v1")) && php_str(data.get("host")) == host {
                if let Some(Value::String(id)) = data.get("id") {
                    if is_hex32(id) {
                        return Step::Go(id.clone());
                    }
                }
            }
        }
    }
    let Some(id) = new_id() else { return Step::Php };
    let sealed = secret.seal(&json!({"kind": "visitor-v1", "host": host, "id": id}));
    set_cookie_at(ctx, VISITOR_COOKIE, &sealed, now + VISITOR_TTL, now);
    Step::Go(id)
}

/// `bin2hex(random_bytes(16))`.
fn random_hex16() -> Option<String> {
    use std::io::Read;
    let mut buf = [0u8; 16];
    std::fs::File::open("/dev/urandom").ok()?.read_exact(&mut buf).ok()?;
    Some(buf.iter().map(|b| format!("{b:02x}")).collect())
}

/// `hashcodClientTimeZone()`: the IANA name in `X-Hashcod-Time-Zone` when it is one of PHP's
/// `DateTimeZone::listIdentifiers()`, else UTC.
pub fn client_time_zone(ctx: &Ctx) -> Tz {
    let name = php_trim_bytes(header_bytes(ctx, "x-hashcod-time-zone"));
    let valid = !name.is_empty()
        && name.len() <= 64
        && name.iter().all(|&c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'+' | b'-' | b'/'));
    if valid {
        let name = std::str::from_utf8(name).unwrap_or("");
        if PHP_TIME_ZONES.contains(&name) {
            if let Ok(tz) = Tz::from_str(name) {
                return tz;
            }
        }
    }
    Tz::UTC
}

/// `hashcodClientDay($t)`: `Y-m-d` of instant `$t` in the visitor's time zone.
pub fn client_day(ctx: &Ctx, t: i64) -> String {
    let tz = client_time_zone(ctx);
    DateTime::from_timestamp(t, 0).map(|d| d.with_timezone(&tz).format("%Y-%m-%d").to_string()).unwrap_or_default()
}

// ---------------------------------------------------------------------------------------------------------------------
// platform-auth-lib.php

/// An hourly rental plan (`hashcodAuthRentalFromArray`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rental {
    pub plan: String,
    pub hours: i64,
    pub started_at: i64,
    pub expires_at: i64,
}

/// What `hashcodAuthSession()` returns.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Session {
    pub uid: String,
    pub email: String,
    pub exp: i64,
    /// Account creation (starts the free month), 0 when unknown.
    pub ca: i64,
    /// Account epoch (a recovery moves it).
    pub ep: i64,
    /// End of an invited guest's window, 0 for a normal account.
    pub guest_until: i64,
    pub rental: Option<Rental>,
}

impl Session {
    /// The array PHP returns, as JSON (same keys, same order).
    pub fn to_php_json(&self) -> Value {
        json!({
            "uid": self.uid, "email": self.email, "exp": self.exp, "ca": self.ca, "ep": self.ep, "guestUntil": self.guest_until,
            "rental": self.rental.as_ref().map(|r| json!({"plan": r.plan, "hours": r.hours, "startedAt": r.started_at, "expiresAt": r.expires_at})),
        })
    }
}

/// `hashcodAuthRentalFromArray($raw)`.
pub fn rental_from_value(raw: Option<&Value>) -> Option<Rental> {
    let raw = raw.filter(|v| v.is_object() || v.is_array())?;
    let plan = raw.get("plan").and_then(Value::as_str).filter(|p| ["5h", "15h", "24h"].contains(p))?;
    let hours = php_int(raw.get("hours")).filter(|h| *h > 0)?;
    let started_at = php_int(raw.get("startedAt"))?;
    let expires_at = php_int(raw.get("expiresAt")).filter(|e| *e > started_at)?;
    Some(Rental { plan: plan.to_string(), hours, started_at, expires_at })
}

/// `hashcodAuthRequired()`: `HASHCOD_REQUIRE_LOGIN` is 1, true, yes or on.
pub fn auth_required(env: &Env) -> bool {
    ["1", "true", "yes", "on"].contains(&php_trim(&env.value("HASHCOD_REQUIRE_LOGIN")).to_ascii_lowercase().as_str())
}

/// `hashcodAuthSession()`: the signed-in account, if the session cookie is valid for this host and not expired.
///
/// `Php` when the platform secret is not readable here (see `access_secret`), and, for an otherwise valid cookie, when
/// `hashcodAuthStillValid` would ask the account service: `HASHCOD_REQUIRE_LOGIN` is on AND a service key
/// (`HASHCOD_AUTH_SUPABASE_SERVICE_KEY`, `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`) is set (PHP checks its
/// per-instance cache, then GoTrue's admin API), or that key is in a store only PHP reads.
pub fn auth_session(ctx: &Ctx) -> Step<Option<Session>> {
    auth_session_at(ctx, now())
}

fn auth_session_at(ctx: &Ctx, now: i64) -> Step<Option<Session>> {
    let raw = ctx.cookie(AUTH_COOKIE).unwrap_or("");
    if raw.is_empty() {
        return Step::Go(None);
    }
    let host = step!(host_checked(ctx));
    let Some(d) = step!(open(&ctx.env, raw)) else { return Step::Go(None) };
    if d.get("kind") != Some(&json!("auth-v1")) || php_str(d.get("host")) != host {
        return Step::Go(None);
    }
    let Some(exp) = php_int(d.get("exp")).filter(|e| *e > now) else { return Step::Go(None) };
    let Some(uid) = d.get("uid").and_then(Value::as_str).filter(|u| is_uuid(u)) else { return Step::Go(None) };
    let session = Session {
        uid: uid.to_string(),
        email: d.get("email").and_then(Value::as_str).unwrap_or("").to_string(),
        exp,
        ca: php_int(d.get("ca")).unwrap_or(0),
        ep: php_int(d.get("ep")).unwrap_or(0),
        guest_until: php_int(d.get("guestUntil")).unwrap_or(0),
        rental: rental_from_value(d.get("rental")),
    };
    if session.guest_until > 0 && (session.guest_until <= now || session.exp > session.guest_until) {
        return Step::Go(None);
    }
    // hashcodAuthStillValid: true without the login flag or without a service key; otherwise PHP asks the service.
    if auth_required(&ctx.env) {
        for name in ["HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"] {
            match ctx.env.secret(name) {
                Err(_) => return Step::Php,
                Ok(v) if !php_trim(&v).is_empty() => return Step::Php,
                Ok(_) => {}
            }
        }
    }
    Step::Go(Some(session))
}

/// `hashcodAuthOk()`: no account needed, or the visitor has one.
pub fn auth_ok(ctx: &Ctx) -> Step<bool> {
    if !auth_required(&ctx.env) {
        return Step::Go(true);
    }
    Step::Go(step!(auth_session(ctx)).is_some())
}

// ---------------------------------------------------------------------------------------------------------------------
// platform-period-lib.php

/// `platformPeriodData()`: `None` without the cookie; `{"state":"expired"}` when it does not open, is another kind or is
/// for another host; otherwise the signed data as is.
pub fn period_data(ctx: &Ctx) -> Step<Option<Value>> {
    let raw = ctx.cookie(PERIOD_COOKIE).unwrap_or("");
    if raw.is_empty() {
        return Step::Go(None);
    }
    let host = step!(host_checked(ctx));
    let expired = json!({"state": "expired"});
    let Some(data) = step!(open(&ctx.env, raw)) else { return Step::Go(Some(expired)) };
    if data.get("kind") != Some(&json!("platform-period-v1")) || php_str(data.get("host")) != host {
        return Step::Go(Some(expired));
    }
    Step::Go(Some(data))
}

/// `DateTimeZone::listIdentifiers()` of PHP 8.3 (generated with `php -r 'echo json_encode(...)'`).
pub const PHP_TIME_ZONES: &[&str] = &[
    "Africa/Abidjan", "Africa/Accra", "Africa/Addis_Ababa", "Africa/Algiers", "Africa/Asmara", "Africa/Bamako",
    "Africa/Bangui", "Africa/Banjul", "Africa/Bissau", "Africa/Blantyre", "Africa/Brazzaville", "Africa/Bujumbura",
    "Africa/Cairo", "Africa/Casablanca", "Africa/Ceuta", "Africa/Conakry", "Africa/Dakar", "Africa/Dar_es_Salaam",
    "Africa/Djibouti", "Africa/Douala", "Africa/El_Aaiun", "Africa/Freetown", "Africa/Gaborone", "Africa/Harare",
    "Africa/Johannesburg", "Africa/Juba", "Africa/Kampala", "Africa/Khartoum", "Africa/Kigali", "Africa/Kinshasa",
    "Africa/Lagos", "Africa/Libreville", "Africa/Lome", "Africa/Luanda", "Africa/Lubumbashi", "Africa/Lusaka",
    "Africa/Malabo", "Africa/Maputo", "Africa/Maseru", "Africa/Mbabane", "Africa/Mogadishu", "Africa/Monrovia",
    "Africa/Nairobi", "Africa/Ndjamena", "Africa/Niamey", "Africa/Nouakchott", "Africa/Ouagadougou",
    "Africa/Porto-Novo", "Africa/Sao_Tome", "Africa/Tripoli", "Africa/Tunis", "Africa/Windhoek", "America/Adak",
    "America/Anchorage", "America/Anguilla", "America/Antigua", "America/Araguaina", "America/Argentina/Buenos_Aires",
    "America/Argentina/Catamarca", "America/Argentina/Cordoba", "America/Argentina/Jujuy",
    "America/Argentina/La_Rioja", "America/Argentina/Mendoza", "America/Argentina/Rio_Gallegos",
    "America/Argentina/Salta", "America/Argentina/San_Juan", "America/Argentina/San_Luis",
    "America/Argentina/Tucuman", "America/Argentina/Ushuaia", "America/Aruba", "America/Asuncion", "America/Atikokan",
    "America/Bahia", "America/Bahia_Banderas", "America/Barbados", "America/Belem", "America/Belize",
    "America/Blanc-Sablon", "America/Boa_Vista", "America/Bogota", "America/Boise", "America/Cambridge_Bay",
    "America/Campo_Grande", "America/Cancun", "America/Caracas", "America/Cayenne", "America/Cayman",
    "America/Chicago", "America/Chihuahua", "America/Ciudad_Juarez", "America/Costa_Rica", "America/Coyhaique",
    "America/Creston", "America/Cuiaba", "America/Curacao", "America/Danmarkshavn", "America/Dawson",
    "America/Dawson_Creek", "America/Denver", "America/Detroit", "America/Dominica", "America/Edmonton",
    "America/Eirunepe", "America/El_Salvador", "America/Fort_Nelson", "America/Fortaleza", "America/Glace_Bay",
    "America/Goose_Bay", "America/Grand_Turk", "America/Grenada", "America/Guadeloupe", "America/Guatemala",
    "America/Guayaquil", "America/Guyana", "America/Halifax", "America/Havana", "America/Hermosillo",
    "America/Indiana/Indianapolis", "America/Indiana/Knox", "America/Indiana/Marengo", "America/Indiana/Petersburg",
    "America/Indiana/Tell_City", "America/Indiana/Vevay", "America/Indiana/Vincennes", "America/Indiana/Winamac",
    "America/Inuvik", "America/Iqaluit", "America/Jamaica", "America/Juneau", "America/Kentucky/Louisville",
    "America/Kentucky/Monticello", "America/Kralendijk", "America/La_Paz", "America/Lima", "America/Los_Angeles",
    "America/Lower_Princes", "America/Maceio", "America/Managua", "America/Manaus", "America/Marigot",
    "America/Martinique", "America/Matamoros", "America/Mazatlan", "America/Menominee", "America/Merida",
    "America/Metlakatla", "America/Mexico_City", "America/Miquelon", "America/Moncton", "America/Monterrey",
    "America/Montevideo", "America/Montserrat", "America/Nassau", "America/New_York", "America/Nome",
    "America/Noronha", "America/North_Dakota/Beulah", "America/North_Dakota/Center", "America/North_Dakota/New_Salem",
    "America/Nuuk", "America/Ojinaga", "America/Panama", "America/Paramaribo", "America/Phoenix",
    "America/Port-au-Prince", "America/Port_of_Spain", "America/Porto_Velho", "America/Puerto_Rico",
    "America/Punta_Arenas", "America/Rankin_Inlet", "America/Recife", "America/Regina", "America/Resolute",
    "America/Rio_Branco", "America/Santarem", "America/Santiago", "America/Santo_Domingo", "America/Sao_Paulo",
    "America/Scoresbysund", "America/Sitka", "America/St_Barthelemy", "America/St_Johns", "America/St_Kitts",
    "America/St_Lucia", "America/St_Thomas", "America/St_Vincent", "America/Swift_Current", "America/Tegucigalpa",
    "America/Thule", "America/Tijuana", "America/Toronto", "America/Tortola", "America/Vancouver",
    "America/Whitehorse", "America/Winnipeg", "America/Yakutat", "Antarctica/Casey", "Antarctica/Davis",
    "Antarctica/DumontDUrville", "Antarctica/Macquarie", "Antarctica/Mawson", "Antarctica/McMurdo",
    "Antarctica/Palmer", "Antarctica/Rothera", "Antarctica/Syowa", "Antarctica/Troll", "Antarctica/Vostok",
    "Arctic/Longyearbyen", "Asia/Aden", "Asia/Almaty", "Asia/Amman", "Asia/Anadyr", "Asia/Aqtau", "Asia/Aqtobe",
    "Asia/Ashgabat", "Asia/Atyrau", "Asia/Baghdad", "Asia/Bahrain", "Asia/Baku", "Asia/Bangkok", "Asia/Barnaul",
    "Asia/Beirut", "Asia/Bishkek", "Asia/Brunei", "Asia/Chita", "Asia/Colombo", "Asia/Damascus", "Asia/Dhaka",
    "Asia/Dili", "Asia/Dubai", "Asia/Dushanbe", "Asia/Famagusta", "Asia/Gaza", "Asia/Hebron", "Asia/Ho_Chi_Minh",
    "Asia/Hong_Kong", "Asia/Hovd", "Asia/Irkutsk", "Asia/Jakarta", "Asia/Jayapura", "Asia/Jerusalem", "Asia/Kabul",
    "Asia/Kamchatka", "Asia/Karachi", "Asia/Kathmandu", "Asia/Khandyga", "Asia/Kolkata", "Asia/Krasnoyarsk",
    "Asia/Kuala_Lumpur", "Asia/Kuching", "Asia/Kuwait", "Asia/Macau", "Asia/Magadan", "Asia/Makassar", "Asia/Manila",
    "Asia/Muscat", "Asia/Nicosia", "Asia/Novokuznetsk", "Asia/Novosibirsk", "Asia/Omsk", "Asia/Oral",
    "Asia/Phnom_Penh", "Asia/Pontianak", "Asia/Pyongyang", "Asia/Qatar", "Asia/Qostanay", "Asia/Qyzylorda",
    "Asia/Riyadh", "Asia/Sakhalin", "Asia/Samarkand", "Asia/Seoul", "Asia/Shanghai", "Asia/Singapore",
    "Asia/Srednekolymsk", "Asia/Taipei", "Asia/Tashkent", "Asia/Tbilisi", "Asia/Tehran", "Asia/Thimphu", "Asia/Tokyo",
    "Asia/Tomsk", "Asia/Ulaanbaatar", "Asia/Urumqi", "Asia/Ust-Nera", "Asia/Vientiane", "Asia/Vladivostok",
    "Asia/Yakutsk", "Asia/Yangon", "Asia/Yekaterinburg", "Asia/Yerevan", "Atlantic/Azores", "Atlantic/Bermuda",
    "Atlantic/Canary", "Atlantic/Cape_Verde", "Atlantic/Faroe", "Atlantic/Madeira", "Atlantic/Reykjavik",
    "Atlantic/South_Georgia", "Atlantic/St_Helena", "Atlantic/Stanley", "Australia/Adelaide", "Australia/Brisbane",
    "Australia/Broken_Hill", "Australia/Darwin", "Australia/Eucla", "Australia/Hobart", "Australia/Lindeman",
    "Australia/Lord_Howe", "Australia/Melbourne", "Australia/Perth", "Australia/Sydney", "Europe/Amsterdam",
    "Europe/Andorra", "Europe/Astrakhan", "Europe/Athens", "Europe/Belgrade", "Europe/Berlin", "Europe/Bratislava",
    "Europe/Brussels", "Europe/Bucharest", "Europe/Budapest", "Europe/Busingen", "Europe/Chisinau",
    "Europe/Copenhagen", "Europe/Dublin", "Europe/Gibraltar", "Europe/Guernsey", "Europe/Helsinki",
    "Europe/Isle_of_Man", "Europe/Istanbul", "Europe/Jersey", "Europe/Kaliningrad", "Europe/Kirov", "Europe/Kyiv",
    "Europe/Lisbon", "Europe/Ljubljana", "Europe/London", "Europe/Luxembourg", "Europe/Madrid", "Europe/Malta",
    "Europe/Mariehamn", "Europe/Minsk", "Europe/Monaco", "Europe/Moscow", "Europe/Oslo", "Europe/Paris",
    "Europe/Podgorica", "Europe/Prague", "Europe/Riga", "Europe/Rome", "Europe/Samara", "Europe/San_Marino",
    "Europe/Sarajevo", "Europe/Saratov", "Europe/Simferopol", "Europe/Skopje", "Europe/Sofia", "Europe/Stockholm",
    "Europe/Tallinn", "Europe/Tirane", "Europe/Ulyanovsk", "Europe/Vaduz", "Europe/Vatican", "Europe/Vienna",
    "Europe/Vilnius", "Europe/Volgograd", "Europe/Warsaw", "Europe/Zagreb", "Europe/Zurich", "Indian/Antananarivo",
    "Indian/Chagos", "Indian/Christmas", "Indian/Cocos", "Indian/Comoro", "Indian/Kerguelen", "Indian/Mahe",
    "Indian/Maldives", "Indian/Mauritius", "Indian/Mayotte", "Indian/Reunion", "Pacific/Apia", "Pacific/Auckland",
    "Pacific/Bougainville", "Pacific/Chatham", "Pacific/Chuuk", "Pacific/Easter", "Pacific/Efate", "Pacific/Fakaofo",
    "Pacific/Fiji", "Pacific/Funafuti", "Pacific/Galapagos", "Pacific/Gambier", "Pacific/Guadalcanal", "Pacific/Guam",
    "Pacific/Honolulu", "Pacific/Kanton", "Pacific/Kiritimati", "Pacific/Kosrae", "Pacific/Kwajalein",
    "Pacific/Majuro", "Pacific/Marquesas", "Pacific/Midway", "Pacific/Nauru", "Pacific/Niue", "Pacific/Norfolk",
    "Pacific/Noumea", "Pacific/Pago_Pago", "Pacific/Palau", "Pacific/Pitcairn", "Pacific/Pohnpei",
    "Pacific/Port_Moresby", "Pacific/Rarotonga", "Pacific/Saipan", "Pacific/Tahiti", "Pacific/Tarawa",
    "Pacific/Tongatapu", "Pacific/Wake", "Pacific/Wallis", "UTC",
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{parse_cookies, Reply};
    use hyper::header::{HeaderMap, HeaderName, HeaderValue};
    use hyper::Method;
    use std::path::{Path, PathBuf};
    use std::sync::Arc;

    pub(super) const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef";
    const UID: &str = "0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";

    pub(super) fn test_ctx(env: Arc<Env>, headers: &[(&str, &str)]) -> Ctx {
        let mut map = HeaderMap::new();
        for (k, v) in headers {
            map.append(HeaderName::from_bytes(k.as_bytes()).unwrap(), HeaderValue::from_str(v).unwrap());
        }
        Ctx {
            method: Method::GET,
            path: "/".into(),
            query: String::new(),
            cookies: parse_cookies(&map),
            headers: map,
            remote_addr: "127.0.0.1".parse().unwrap(),
            body: Vec::new(),
            out: Reply::new(),
            env,
        }
    }

    fn set_cookies(ctx: &Ctx) -> Vec<String> {
        ctx.out.headers.iter().filter(|(n, _)| n.eq_ignore_ascii_case("set-cookie")).map(|(_, v)| v.clone()).collect()
    }

    /// An Env whose secrets come from files in a temp dir (the process environment is left alone).
    fn env_with(dir: &Path, secrets: &[(&str, &str)]) -> Arc<Env> {
        let secrets_dir = dir.join("secrets");
        std::fs::create_dir_all(&secrets_dir).unwrap();
        std::fs::create_dir_all(dir.join("app")).unwrap();
        for (k, v) in secrets {
            std::fs::write(secrets_dir.join(k), v).unwrap();
        }
        Arc::new(Env { app_dir: dir.join("app"), secrets_dir })
    }

    fn clean_process_env() -> bool {
        ["L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "HASHCOD_REQUIRE_LOGIN", "RAILWAY_ENVIRONMENT_ID"]
            .iter()
            .all(|k| std::env::var(k).is_err())
            && !crate::core::env::shared_kv_enabled()
    }

    #[test]
    fn setcookie_matches_php_output() {
        // Captured from php -S (PHP 8.3): setcookie("ab", "x y/+é;~*=", [expires => time()+100, path => "/", secure, httponly, SameSite=Strict]).
        assert_eq!(
            setcookie_header("ab", "x y/+é;~*=", 1797642058, "/", true, true, "Strict", 1797641958).unwrap(),
            "ab=x%20y%2F%2B%C3%A9%3B~%2A%3D; expires=Sat, 19 Dec 2026 01:00:58 GMT; Max-Age=100; path=/; secure; HttpOnly; SameSite=Strict"
        );
        assert_eq!(
            setcookie_header("d", "", 1797641958 - 3600, "/", false, true, "Strict", 1797641958).unwrap(),
            "d=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0; path=/; HttpOnly; SameSite=Strict"
        );
        assert_eq!(setcookie_header("e", "v", 1797641958 - 3600, "/", false, false, "", 1797641958).unwrap(), "e=v; expires=Fri, 18 Dec 2026 23:59:18 GMT; Max-Age=0; path=/");
        assert_eq!(setcookie_header("f", "v", 0, "/", false, false, "", 1797641958).unwrap(), "f=v; path=/");
        assert!(setcookie_header("g", "v", 253402300800, "/", false, false, "", 0).is_none(), "PHP throws past year 9999");
        assert!(setcookie_header("a b", "v", 0, "/", false, false, "", 0).is_none());
    }

    #[test]
    fn parse_url_cases() {
        let p = |s: &str| php_parse_url(s.as_bytes()).map(|u| (u.scheme.map(|v| String::from_utf8(v).unwrap()), u.host.map(|v| String::from_utf8(v).unwrap()), u.port));
        let some = |s: &str, h: &str, port: Option<u16>| Some((Some(s.to_string()), Some(h.to_string()), port));
        assert_eq!(p("https://hashcodcodespace.dev"), some("https", "hashcodcodespace.dev", None));
        assert_eq!(p("http://localhost:8000"), some("http", "localhost", Some(8000)));
        assert_eq!(p("https://user:pw@Example.com:443/x?y#z"), some("https", "Example.com", Some(443)));
        assert_eq!(p("http://[::1]:8080"), some("http", "[::1]", Some(8080)));
        assert_eq!(p("null"), Some((None, None, None)));
        assert_eq!(p("http://"), None);
        assert_eq!(p("http://a:99999"), None);
        assert_eq!(p("http://a:123456"), None);
        assert_eq!(p("http://a:80abc"), some("http", "a", Some(80)));
        assert_eq!(p("a.com:80"), Some((None, Some("a.com".into()), Some(80))));
        assert_eq!(p(":"), None);
    }

    #[test]
    fn origin_rules() {
        let tmp = tempfile::tempdir().unwrap();
        let env = env_with(tmp.path(), &[]);
        let check = |headers: &[(&str, &str)], https: bool| origin_allowed_with(&test_ctx(env.clone(), headers), https);
        assert!(check(&[("host", "hashcodcodespace.dev"), ("origin", "https://hashcodcodespace.dev")], true));
        assert!(!check(&[("host", "hashcodcodespace.dev"), ("origin", "https://hashcodcodespace.dev")], false));
        assert!(check(&[("host", "Localhost:8000"), ("origin", "http://localhost:8000")], false));
        assert!(!check(&[("host", "localhost"), ("origin", "http://localhost:80")], false));
        assert!(check(&[("host", "x"), ("sec-fetch-site", " Same-Site ")], false));
        assert!(!check(&[("host", "x"), ("sec-fetch-site", "cross-site")], false));
        assert!(!check(&[("host", "x")], false));
        assert!(!check(&[("host", "x"), ("origin", "null")], false));
    }

    #[test]
    fn https_rules() {
        let tmp = tempfile::tempdir().unwrap();
        let env = env_with(tmp.path(), &[]);
        let ctx = |h: &[(&str, &str)]| test_ctx(env.clone(), h);
        assert!(https_from(&ctx(&[("x-forwarded-proto", "HTTPS")]), false));
        assert!(!https_from(&ctx(&[("x-forwarded-proto", "http")]), false));
        assert!(!https_from(&ctx(&[("x-l8-railway-proto", "https")]), false));
        assert!(https_from(&ctx(&[("x-forwarded-proto", "http"), ("x-l8-railway-proto", " https ")]), true));
        let mut remote = ctx(&[("x-l8-railway-proto", "https")]);
        remote.remote_addr = "10.0.0.2".parse().unwrap();
        assert!(!https_from(&remote, true), "the Railway header counts only from the local proxy");
    }

    #[test]
    fn access_secret_order() {
        if !clean_process_env() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let none = env_with(&tmp.path().join("a"), &[]);
        assert!(matches!(access_secret(&none), Step::Php), "PHP would generate and store one");
        let pepper = env_with(&tmp.path().join("b"), &[("L8_ACCESS_GATE_COOKIE_SECRET", "short"), ("L8_AUTH_PEPPER", KEY)]);
        let Step::Go(s) = access_secret(&pepper) else { panic!() };
        assert_eq!(s.seal(&json!({"a": 1})), Secret::from_value(KEY).seal(&json!({"a": 1})));
        let short = env_with(&tmp.path().join("c"), &[("L8_ACCESS_GATE_COOKIE_SECRET", "short")]);
        let Step::Go(s) = access_secret(&short) else { panic!() };
        assert_eq!(s.seal(&json!({"a": 1})), Secret::from_value("short").seal(&json!({"a": 1})), "secretEnsure keeps the existing value");
    }

    #[test]
    fn small_helpers() {
        assert!(is_uuid(UID));
        assert!(!is_uuid(&UID.to_uppercase()));
        assert!(!is_uuid(&format!("{UID}\n")));
        assert!(is_hex32("0123456789abcdef0123456789abcdef"));
        assert!(!is_hex32("0123456789ABCDEF0123456789abcdef"));
        assert_eq!(php_str(Some(&json!(12))), "12");
        assert_eq!(php_str(Some(&json!(true))), "1");
        assert_eq!(php_str(Some(&json!(null))), "");
        assert_eq!(php_str(Some(&json!([1]))), "Array");
        assert_eq!(raw_url_encode("a b+~"), "a%20b%2B~");
        assert_eq!(c_strtol(b" +80x"), Some(80));
        assert_eq!(c_strtol(b"-"), None);
        assert_eq!(rental_from_value(Some(&json!({"plan": "5h", "hours": 5, "startedAt": 10, "expiresAt": 20}))).unwrap().hours, 5);
        assert!(rental_from_value(Some(&json!({"plan": "6h", "hours": 5, "startedAt": 10, "expiresAt": 20}))).is_none());
        assert!(rental_from_value(Some(&json!({"plan": "5h", "hours": 5, "startedAt": 10, "expiresAt": 10}))).is_none());
        assert!(rental_from_value(Some(&json!({"plan": "5h", "hours": 5.0, "startedAt": 10, "expiresAt": 20}))).is_none());
    }

    #[test]
    fn every_php_time_zone_is_known() {
        for name in PHP_TIME_ZONES {
            assert!(Tz::from_str(name).is_ok(), "{name}");
        }
    }

    #[test]
    fn client_day_uses_the_header_zone() {
        let tmp = tempfile::tempdir().unwrap();
        let env = env_with(tmp.path(), &[]);
        let day = |tz: &str, t: i64| client_day(&test_ctx(env.clone(), &[("x-hashcod-time-zone", tz)]), t);
        assert_eq!(day("America/Santo_Domingo", 1797642058), "2026-12-18");
        assert_eq!(day("Asia/Tokyo", 1797642058), "2026-12-19");
        assert_eq!(day("US/Eastern", 1797642058), "2026-12-19", "not in listIdentifiers: UTC");
        assert_eq!(day("../etc/passwd", 0), "1970-01-01");
        assert_eq!(client_day(&test_ctx(env.clone(), &[]), 0), "1970-01-01");
    }

    #[test]
    fn sessions() {
        if !clean_process_env() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let env = env_with(tmp.path(), &[("L8_ACCESS_GATE_COOKIE_SECRET", KEY)]);
        let secret = Secret::from_value(KEY);
        let now = 1_800_000_000;
        let base = json!({"kind": "auth-v1", "host": "example.com", "uid": UID, "email": "a@b.c", "exp": now + 60, "ca": 5, "ep": 0, "guestUntil": 0});
        let read = |payload: &Value, host: &str| {
            let cookie = format!("{AUTH_COOKIE}={}", secret.seal(payload));
            match auth_session_at(&test_ctx(env.clone(), &[("host", host), ("cookie", &cookie)]), now) {
                Step::Go(s) => s,
                _ => panic!("unexpected Php"),
            }
        };
        let s = read(&base, "Example.COM").unwrap();
        assert_eq!((s.uid.as_str(), s.email.as_str(), s.exp, s.ca, s.ep, s.guest_until, s.rental), (UID, "a@b.c", now + 60, 5, 0, 0, None));
        assert!(read(&base, "other.com").is_none());
        let with = |k: &str, v: Value| {
            let mut p = base.clone();
            p[k] = v;
            p
        };
        assert!(read(&with("exp", json!(now)), "example.com").is_none());
        assert!(read(&with("exp", json!(1.0e10)), "example.com").is_none());
        assert!(read(&with("kind", json!("auth-v2")), "example.com").is_none());
        assert!(read(&with("uid", json!(UID.to_uppercase())), "example.com").is_none());
        assert_eq!(read(&with("email", json!(5)), "example.com").unwrap().email, "");
        assert_eq!(read(&with("guestUntil", json!(now + 60)), "example.com").unwrap().guest_until, now + 60);
        assert!(read(&with("guestUntil", json!(now + 30)), "example.com").is_none());
        let rental = json!({"plan": "24h", "hours": 24, "startedAt": now - 10, "expiresAt": now + 100});
        assert_eq!(read(&with("rental", rental), "example.com").unwrap().rental.unwrap().plan, "24h");
        let no_cookie = test_ctx(env.clone(), &[("host", "example.com")]);
        assert!(matches!(auth_session_at(&no_cookie, now), Step::Go(None)));

        // With the login flag and a service key, a valid session is checked by PHP against the account service.
        let strict = env_with(&tmp.path().join("strict"), &[("L8_ACCESS_GATE_COOKIE_SECRET", KEY), ("HASHCOD_REQUIRE_LOGIN", "1"), ("SUPABASE_SECRET_KEY", "k")]);
        let cookie = format!("{AUTH_COOKIE}={}", secret.seal(&base));
        assert!(matches!(auth_session_at(&test_ctx(strict.clone(), &[("host", "example.com"), ("cookie", &cookie)]), now), Step::Php));
        let bad = format!("{AUTH_COOKIE}={}", secret.seal(&with("host", json!("other"))));
        assert!(matches!(auth_session_at(&test_ctx(strict.clone(), &[("host", "example.com"), ("cookie", &bad)]), now), Step::Go(None)));
        let flag_only = env_with(&tmp.path().join("flag"), &[("L8_ACCESS_GATE_COOKIE_SECRET", KEY), ("HASHCOD_REQUIRE_LOGIN", "yes")]);
        assert!(matches!(auth_session_at(&test_ctx(flag_only, &[("host", "example.com"), ("cookie", &cookie)]), now), Step::Go(Some(_))));
    }

    #[test]
    fn visitor_cookie_roundtrip() {
        if !clean_process_env() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let env = env_with(tmp.path(), &[("L8_ACCESS_GATE_COOKIE_SECRET", KEY)]);
        let mut ctx = test_ctx(env.clone(), &[("host", "example.com"), ("x-forwarded-proto", "https")]);
        let id = "00112233445566778899aabbccddeeff";
        let Step::Go(got) = visitor_id_at(&mut ctx, 1_800_000_000, || Some(id.to_string())) else { panic!() };
        assert_eq!(got, id);
        let cookies = set_cookies(&ctx);
        assert_eq!(cookies.len(), 1);
        assert!(cookies[0].ends_with("; expires=Sat, 19 Feb 2028 08:00:00 GMT; Max-Age=34560000; path=/; secure; HttpOnly; SameSite=Strict"), "{}", cookies[0]);
        let token = cookies[0].split(';').next().unwrap().trim_start_matches("hashcod_visitor_v1=").to_string();
        let mut again = test_ctx(env.clone(), &[("host", "example.com"), ("cookie", &format!("hashcod_visitor_v1={token}"))]);
        let Step::Go(read) = visitor_id_at(&mut again, 1_800_000_000, || None) else { panic!() };
        assert_eq!(read, id);
        assert!(set_cookies(&again).is_empty());
        let mut other = test_ctx(env, &[("host", "other.com"), ("cookie", &format!("hashcod_visitor_v1={token}"))]);
        let Step::Go(fresh) = visitor_id_at(&mut other, 1_800_000_000, || Some("ff".repeat(16))) else { panic!() };
        assert_eq!(fresh, "ff".repeat(16));
        assert_eq!(set_cookies(&other).len(), 1);
    }

    #[test]
    fn period_cookie() {
        if !clean_process_env() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let env = env_with(tmp.path(), &[("L8_ACCESS_GATE_COOKIE_SECRET", KEY)]);
        let secret = Secret::from_value(KEY);
        let read = |cookie: Option<String>| {
            let mut h = vec![("host", "example.com".to_string())];
            if let Some(c) = cookie {
                h.push(("cookie", format!("{PERIOD_COOKIE}={c}")));
            }
            let h: Vec<(&str, &str)> = h.iter().map(|(k, v)| (*k, v.as_str())).collect();
            match period_data(&test_ctx(env.clone(), &h)) {
                Step::Go(v) => v,
                _ => panic!(),
            }
        };
        assert_eq!(read(None), None);
        let data = json!({"kind": "platform-period-v1", "host": "example.com", "state": "active", "days": 10});
        assert_eq!(read(Some(secret.seal(&data))), Some(data.clone()));
        let mut other = data.clone();
        other["host"] = json!("x.com");
        assert_eq!(read(Some(secret.seal(&other))), Some(json!({"state": "expired"})));
        assert_eq!(read(Some("garbage".into())), Some(json!({"state": "expired"})));
    }

    // ---- Parity with the real PHP files (skipped when `php` is not on PATH) ----------------------------------------

    mod php {
        use super::*;
        use std::io::{Read, Write};
        use std::net::TcpStream;
        use std::process::{Child, Command, Stdio};
        use std::time::{Duration, Instant};

        pub fn available() -> bool {
            Command::new("php").arg("-v").output().map(|o| o.status.success()).unwrap_or(false)
        }

        fn repo_root() -> PathBuf {
            Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
        }

        /// A copy of the PHP app (top-level *.php, hard-linked when possible) with its own `data_storage/`, plus the
        /// settings given to both sides: process environment for PHP, secret files for Rust.
        pub struct App {
            _dir: tempfile::TempDir,
            pub app: PathBuf,
            secrets: PathBuf,
            vars: Vec<(String, String)>,
        }

        impl App {
            pub fn new() -> App {
                let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/php-parity");
                std::fs::create_dir_all(&base).unwrap();
                let dir = tempfile::tempdir_in(&base).unwrap();
                let app = dir.path().join("app");
                let secrets = dir.path().join("secrets");
                std::fs::create_dir_all(&app).unwrap();
                std::fs::create_dir_all(&secrets).unwrap();
                for entry in std::fs::read_dir(repo_root()).unwrap() {
                    let path = entry.unwrap().path();
                    if path.is_file() && path.extension().is_some_and(|e| e == "php") {
                        let to = app.join(path.file_name().unwrap());
                        if std::fs::hard_link(&path, &to).is_err() {
                            std::fs::copy(&path, &to).unwrap();
                        }
                    }
                }
                App { _dir: dir, app, secrets, vars: Vec::new() }
            }
            pub fn set(&mut self, name: &str, value: &str) {
                std::fs::write(self.secrets.join(name), value).unwrap();
                self.vars.push((name.into(), value.into()));
            }
            pub fn env(&self) -> Arc<Env> {
                Arc::new(Env { app_dir: self.app.clone(), secrets_dir: self.secrets.clone() })
            }
            pub fn script(&self, name: &str, code: &str) {
                std::fs::write(self.app.join(name), format!("<?php\n{code}\n")).unwrap();
            }
            /// `php -r` in the app directory with the app's environment; returns stdout.
            pub fn run(&self, code: &str, stdin: &str) -> String {
                let mut child = Command::new("php")
                    .args(["-d", "display_errors=stderr", "-r", code])
                    .current_dir(&self.app)
                    .env_clear()
                    .env("PATH", std::env::var("PATH").unwrap_or_default())
                    .envs(self.vars.iter().map(|(k, v)| (k, v)))
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .spawn()
                    .unwrap();
                child.stdin.take().unwrap().write_all(stdin.as_bytes()).unwrap();
                let out = child.wait_with_output().unwrap();
                assert!(out.status.success(), "php -r failed: {}", String::from_utf8_lossy(&out.stderr));
                String::from_utf8(out.stdout).unwrap()
            }
            pub fn serve(&self) -> Server {
                let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
                let child = Command::new("php")
                    .args(["-d", "display_errors=stderr", "-S", &format!("127.0.0.1:{port}"), "-t"])
                    .arg(&self.app)
                    .current_dir(&self.app)
                    .env_clear()
                    .env("PATH", std::env::var("PATH").unwrap_or_default())
                    .envs(self.vars.iter().map(|(k, v)| (k, v)))
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .unwrap();
                let started = Instant::now();
                while TcpStream::connect(("127.0.0.1", port)).is_err() {
                    assert!(started.elapsed() < Duration::from_secs(10), "php -S did not start");
                    std::thread::sleep(Duration::from_millis(20));
                }
                Server { child, port }
            }
        }

        pub struct Server {
            child: Child,
            port: u16,
        }

        pub struct Response {
            pub headers: Vec<(String, String)>,
            pub body: String,
        }

        impl Response {
            pub fn set_cookies(&self) -> Vec<String> {
                self.headers.iter().filter(|(n, _)| n.eq_ignore_ascii_case("set-cookie")).map(|(_, v)| v.clone()).collect()
            }
            pub fn json(&self) -> Value {
                serde_json::from_str(&self.body).unwrap_or_else(|_| panic!("not JSON: {}", self.body))
            }
        }

        impl Server {
            /// One HTTP/1.0 request with exactly these headers (no Host unless given).
            pub fn get(&self, path: &str, headers: &[(&str, &str)]) -> Response {
                let mut stream = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
                let mut req = format!("GET {path} HTTP/1.0\r\n");
                for (k, v) in headers {
                    req.push_str(&format!("{k}: {v}\r\n"));
                }
                req.push_str("\r\n");
                stream.write_all(req.as_bytes()).unwrap();
                let mut raw = Vec::new();
                stream.read_to_end(&mut raw).unwrap();
                let raw = String::from_utf8_lossy(&raw).into_owned();
                let (head, body) = raw.split_once("\r\n\r\n").unwrap_or((&raw, ""));
                let mut lines = head.lines();
                let status = lines.next().unwrap_or("");
                assert!(status.contains(" 200 "), "PHP answered {status}: {body}");
                let headers = lines.filter_map(|l| l.split_once(": ").map(|(n, v)| (n.to_string(), v.to_string()))).collect();
                Response { headers, body: body.to_string() }
            }
        }

        impl Drop for Server {
            fn drop(&mut self) {
                let _ = self.child.kill();
                let _ = self.child.wait();
            }
        }

        /// PHP's `urldecode` of a cookie value as `$_COOKIE` would hold it.
        pub fn cookie_token(set_cookie: &str, name: &str) -> String {
            let value = set_cookie.split(';').next().unwrap().strip_prefix(&format!("{name}=")).unwrap();
            crate::core::url_decode(value)
        }
    }

    macro_rules! need_php {
        () => {
            if !php::available() || !clean_process_env() {
                eprintln!("php not on PATH (or secrets set in the environment): parity test skipped");
                return;
            }
        };
    }

    #[test]
    fn parity_time_zone_list() {
        need_php!();
        let app = php::App::new();
        let list: Vec<String> = serde_json::from_str(&app.run("echo json_encode(DateTimeZone::listIdentifiers());", "")).unwrap();
        // The list comes from the time zone database PHP was built with; report differences instead of failing on a
        // newer or older database than the one this list was generated from.
        let ours: Vec<String> = PHP_TIME_ZONES.iter().map(|s| s.to_string()).collect();
        if list != ours {
            eprintln!("note: this PHP lists {} time zones, Rust {}", list.len(), ours.len());
        }
        let common = list.iter().filter(|z| PHP_TIME_ZONES.contains(&z.as_str())).count();
        assert!(common + 5 >= list.len(), "PHP's time zone list differs a lot from PHP_TIME_ZONES");
    }

    #[test]
    fn parity_client_day() {
        need_php!();
        let app = php::App::new();
        app.script("day.php", "require __DIR__.'/platform-visits-lib.php';\n$ts=[0,1797642058,1797600000,-946684800,1798761599,1790000000];\necho json_encode(array_map('hashcodClientDay',$ts));");
        let server = app.serve();
        let env = app.env();
        let ts = [0i64, 1797642058, 1797600000, -946684800, 1798761599, 1790000000];
        for zone in [
            "America/Santo_Domingo", "Asia/Kolkata", "Pacific/Kiritimati", "Pacific/Pago_Pago", "  Europe/Madrid ", "US/Eastern", "utc", "UTC",
            "../../etc/passwd", "", "Asia/Kathmandu", "Australia/Lord_Howe", "America/St_Johns", "America/Argentina/Buenos_Aires",
        ] {
            let mut headers = vec![("Host", "example.com")];
            if !zone.is_empty() {
                headers.push(("X-Hashcod-Time-Zone", zone));
            }
            let php = server.get("/day.php", &headers).json();
            let lower: Vec<(String, &str)> = headers.iter().map(|(k, v)| (k.to_ascii_lowercase(), *v)).collect();
            let ctx = test_ctx(env.clone(), &lower.iter().map(|(k, v)| (k.as_str(), *v)).collect::<Vec<_>>());
            let ours: Vec<String> = ts.iter().map(|t| client_day(&ctx, *t)).collect();
            assert_eq!(php, json!(ours), "zone {zone:?}");
        }
    }

    #[test]
    fn parity_parse_url() {
        need_php!();
        let app = php::App::new();
        let inputs = [
            "https://hashcodcodespace.dev", "http://localhost:8000", "http://localhost:8000/", "HTTPS://Example.COM", "null", "", "http://",
            "http:///x", "http://a:99999", "http://a:65535", "http://a:0", "http://a:", "http://a:80abc", "http://a:+80", "http://a: 80",
            "http://a:-0", "http://a:-1", "http://a:123456", "a.com:80", "a.com:80/x", "//a.com:81", "//a.com", ":", ":80", "x:", "x:y",
            "mailto:me@x.com", "file:///etc/passwd", "http://u:p@h.com:8/p?q#f", "http://u@h.com", "http://@h.com", "http://h.com@",
            "http://[::1]:8080", "http://[::1]", "http://[::1", "http://h.com?x", "http://h.com#x", "http://h.com:8?x", "ht tp://h.com",
            "http:/h.com", "http:h.com", "https://hashcodcodespace.dev.evil.com", "https://evil.com#https://hashcodcodespace.dev",
            "https://hashcodcodespace.dev:443", "1http://x", "+x://h", "x+y.z-1://h:1", "http://h\tx.com", "http://h.com:8:9",
            "http://a:b@c:d@e.com:5", "?:80", "/:80", "a/b:80", "a?b:80", "http://ex.com:080",
        ];
        let php: Vec<Value> = serde_json::from_str(&app.run(
            r#"$in=json_decode(stream_get_contents(STDIN),true); $o=[]; foreach($in as $s){ $p=@parse_url($s); $o[]=$p===false?false:[$p['scheme']??null,$p['host']??null,$p['port']??null]; } echo json_encode($o);"#,
            &serde_json::to_string(&inputs[..]).unwrap(),
        ))
        .unwrap();
        for (input, expected) in inputs.iter().zip(php) {
            let ours = match php_parse_url(input.as_bytes()) {
                None => json!(false),
                Some(u) => json!([
                    u.scheme.map(|v| String::from_utf8(v).unwrap()),
                    u.host.map(|v| String::from_utf8(v).unwrap()),
                    u.port
                ]),
            };
            assert_eq!(ours, expected, "parse_url({input:?})");
        }
    }

    #[test]
    fn parity_origin_and_cookie_headers() {
        need_php!();
        let mut app = php::App::new();
        app.set("L8_ACCESS_GATE_COOKIE_SECRET", KEY);
        app.script("origin.php", "require __DIR__.'/security.php'; require __DIR__.'/mldsa-access.php';\necho json_encode(['allowed'=>mldsaOriginAllowed(),'host'=>mldsaHost(),'scheme'=>mldsaScheme()]);");
        app.script(
            "cookie.php",
            "require __DIR__.'/security.php'; require __DIR__.'/mldsa-access.php';\n$t=time(); mldsaCookie('l8_t1','valor ñ/+ =;~*',$t+100); mldsaCookie('l8_t2','',$t-3600); mldsaCookie('l8_t3','v',$t-10); mldsaCookie('l8_t4',mldsaSeal(['a'=>'b/c']),$t+86400*400); echo $t;",
        );
        let server = app.serve();
        let env = app.env();
        let cases: Vec<Vec<(&str, &str)>> = vec![
            vec![("Host", "hashcodcodespace.dev"), ("Origin", "https://hashcodcodespace.dev")],
            vec![("Host", "hashcodcodespace.dev"), ("Origin", "https://hashcodcodespace.dev"), ("X-Forwarded-Proto", "https")],
            vec![("Host", "hashcodcodespace.dev"), ("Origin", "https://hashcodcodespace.dev"), ("X-Forwarded-Proto", "HTTPS")],
            vec![("Host", "hashcodcodespace.dev"), ("Origin", "https://evil.com"), ("X-Forwarded-Proto", "https")],
            vec![("Host", "hashcodcodespace.dev"), ("Origin", "https://hashcodcodespace.dev:443"), ("X-Forwarded-Proto", "https")],
            vec![("Host", "HashcodCodespace.DEV"), ("Origin", "HTTPS://HASHCODCODESPACE.dev"), ("X-Forwarded-Proto", "https")],
            vec![("Host", "localhost:8000"), ("Origin", "http://localhost:8000")],
            vec![("Host", "localhost:8000"), ("Origin", "http://localhost:8001")],
            vec![("Host", "localhost"), ("Origin", "http://localhost:80")],
            vec![("Host", "localhost"), ("Origin", " http://localhost ")],
            vec![("Host", "localhost"), ("Origin", "null")],
            vec![("Host", "localhost"), ("Origin", "http://user@localhost")],
            vec![("Host", "localhost"), ("Origin", "http://localhost/path")],
            vec![("Host", "localhost"), ("Sec-Fetch-Site", "same-origin")],
            vec![("Host", "localhost"), ("Sec-Fetch-Site", " Same-Site")],
            vec![("Host", "localhost"), ("Sec-Fetch-Site", "cross-site")],
            vec![("Host", "localhost"), ("Sec-Fetch-Site", "none")],
            vec![("Host", "localhost"), ("Referer", "http://localhost/")],
            vec![("Origin", "http://")],
            vec![("Host", "[::1]:8000"), ("Origin", "http://[::1]:8000")],
            vec![("Host", "localhost"), ("Origin", "http://localhost"), ("X-L8-Railway-Proto", "https")],
        ];
        for case in &cases {
            let php = server.get("/origin.php", case).json();
            let lower: Vec<(String, &str)> = case.iter().map(|(k, v)| (k.to_ascii_lowercase(), *v)).collect();
            let headers: Vec<(&str, &str)> = lower.iter().map(|(k, v)| (k.as_str(), *v)).collect();
            let ctx = test_ctx(env.clone(), &headers);
            assert_eq!(php, json!({"allowed": origin_allowed(&ctx), "host": host(&ctx), "scheme": scheme(&ctx)}), "{case:?}");
        }
        let secret = Secret::from_value(KEY);
        for https in [false, true] {
            let mut headers = vec![("Host", "example.com")];
            if https {
                headers.push(("X-Forwarded-Proto", "https"));
            }
            let mut matched = false;
            for _ in 0..3 {
                let php = server.get("/cookie.php", &headers);
                let t: i64 = php.body.trim().parse().unwrap();
                let lower: Vec<(String, &str)> = headers.iter().map(|(k, v)| (k.to_ascii_lowercase(), *v)).collect();
                let mut ctx = test_ctx(env.clone(), &lower.iter().map(|(k, v)| (k.as_str(), *v)).collect::<Vec<_>>());
                set_cookie_at(&mut ctx, "l8_t1", "valor ñ/+ =;~*", t + 100, t);
                set_cookie_at(&mut ctx, "l8_t2", "", t - 3600, t);
                set_cookie_at(&mut ctx, "l8_t3", "v", t - 10, t);
                set_cookie_at(&mut ctx, "l8_t4", &secret.seal(&json!({"a": "b/c"})), t + 86400 * 400, t);
                if php.set_cookies() == set_cookies(&ctx) {
                    matched = true;
                    break;
                }
                eprintln!("retrying (clock tick?): PHP {:?} vs Rust {:?}", php.set_cookies(), set_cookies(&ctx));
            }
            assert!(matched, "Set-Cookie headers differ (https = {https})");
        }
    }

    #[test]
    fn parity_vault() {
        need_php!();
        // One write per process: secretsVaultLoad() caches the vault for the whole request, so a second write in the same
        // process would start from the stale copy.
        let put_one = "require 'secrets.php'; secretPutVault('RUSTP_ONE','valor ñ € \"q\" /');";
        let put_two = "require 'secrets.php'; secretPutVault('RUSTP_TWO','x');";
        let get = "require 'secrets.php'; echo json_encode([secretGet('RUSTP_ONE'),secretGet('RUSTP_TWO'),secretGet('RUSTP_NONE')], JSON_UNESCAPED_UNICODE);";
        let hex = "ab".repeat(32);
        let b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, [3u8; 32]);
        for key in [Some("plain text master key"), Some(hex.as_str()), Some(b64.as_str()), Some("\"quoted key\""), None] {
            let mut app = php::App::new();
            if let Some(key) = key {
                app.set("L8_VAULT_MASTER_KEY", key);
            }
            app.run(put_one, "");
            app.run(put_two, "");
            let php: Value = serde_json::from_str(&app.run(get, "")).unwrap();
            assert!(app.app.join("data_storage/security/vault.enc").exists());
            let env = app.env();
            let ours = json!([env.secret("RUSTP_ONE").unwrap(), env.secret("RUSTP_TWO").unwrap(), env.secret("RUSTP_NONE").unwrap()]);
            assert_eq!(php, ours, "master key {key:?}");
            assert_eq!(ours[0], "valor ñ € \"q\" /");
        }
        // No vault key at all and no key file yet: PHP would generate one, so Rust leaves it to PHP.
        let mut app = php::App::new();
        app.run("require 'secrets.php'; secretPutVault('RUSTP_ONE','v');", "");
        std::fs::remove_file(app.app.join("data_storage/security/.vault_master")).unwrap();
        assert_eq!(app.env().secret("RUSTP_ONE"), Err(crate::core::env::Unavailable));
        // A wrong key reads as empty on both sides.
        app.set("L8_VAULT_MASTER_KEY", "another key");
        assert_eq!(app.run("require 'secrets.php'; echo json_encode(secretGet('RUSTP_ONE'));", ""), "\"\"");
        assert_eq!(app.env().secret("RUSTP_ONE").unwrap(), "");
    }

    #[test]
    fn parity_generated_access_secret() {
        need_php!();
        let mut app = php::App::new();
        app.set("L8_VAULT_MASTER_KEY", "short vault key");
        assert!(matches!(access_secret(&app.env()), Step::Php), "no secret yet: PHP generates it");
        let token = app.run("require 'mldsa-access.php'; echo mldsaSeal(['kind'=>'x','n'=>'ñ/']);", "");
        let Step::Go(secret) = access_secret(&app.env()) else { panic!("the generated secret is in the vault now") };
        assert_eq!(secret.open(&token), Some(json!({"kind": "x", "n": "ñ/"})));
        assert_eq!(secret.seal(&json!({"kind": "x", "n": "ñ/"})), token);
    }

    #[test]
    fn parity_visitor_id() {
        need_php!();
        let mut app = php::App::new();
        app.set("L8_ACCESS_GATE_COOKIE_SECRET", KEY);
        app.script("visitor.php", "require __DIR__.'/security.php'; require __DIR__.'/platform-visits-lib.php';\n$t=time(); echo json_encode(['t'=>$t,'id'=>platformVisitorId()]);");
        let server = app.serve();
        let env = app.env();
        let secret = Secret::from_value(KEY);
        let rust_ctx = |headers: &[(&str, &str)]| test_ctx(env.clone(), headers);

        // A new visitor: PHP creates the cookie; Rust reads it back as the same id, without a new cookie.
        let php = server.get("/visitor.php", &[("Host", "example.com"), ("X-Forwarded-Proto", "https")]);
        let php_json = php.json();
        let php_id = php_json["id"].as_str().unwrap().to_string();
        let php_cookie = php.set_cookies().pop().expect("PHP sets the visitor cookie");
        let token = php::cookie_token(&php_cookie, VISITOR_COOKIE);
        let cookie = format!("{VISITOR_COOKIE}={token}");
        let mut ctx = rust_ctx(&[("host", "example.com"), ("cookie", &cookie)]);
        assert!(matches!(visitor_id(&mut ctx), Step::Go(ref id) if *id == php_id));
        assert!(set_cookies(&ctx).is_empty());

        // Rust's new cookie is PHP's header with only the sealed value changed.
        let t = php_json["t"].as_i64().unwrap();
        let our_id = "00112233445566778899aabbccddeeff";
        let mut ctx = rust_ctx(&[("host", "example.com"), ("x-forwarded-proto", "https")]);
        let Step::Go(_) = visitor_id_at(&mut ctx, t, || Some(our_id.to_string())) else { panic!() };
        let ours = set_cookies(&ctx).pop().unwrap();
        let our_token = secret.seal(&json!({"kind": "visitor-v1", "host": "example.com", "id": our_id}));
        let php_value = php_cookie.split(';').next().unwrap().to_string();
        let expected = php_cookie.replacen(&php_value, &format!("{VISITOR_COOKIE}={}", raw_url_encode(&our_token)), 1);
        // PHP's Max-Age is counted when setcookie runs, which may be a second after $t.
        let max_age = |s: &str| s.split("; ").find_map(|p| p.strip_prefix("Max-Age=")).unwrap().parse::<i64>().unwrap();
        assert!((max_age(&expected) - max_age(&ours)).abs() <= 1);
        assert_eq!(expected.replace(&format!("Max-Age={}", max_age(&expected)), ""), ours.replace(&format!("Max-Age={}", max_age(&ours)), ""));

        // PHP reads Rust's cookie as the same id and sets nothing.
        let php = server.get("/visitor.php", &[("Host", "example.com"), ("Cookie", &format!("{VISITOR_COOKIE}={our_token}"))]);
        assert_eq!(php.json()["id"], our_id);
        assert!(php.set_cookies().is_empty());

        // Another host, a forged cookie or a malformed id: both sides start a new visitor.
        let bad_id = secret.seal(&json!({"kind": "visitor-v1", "host": "example.com", "id": "XYZ"}));
        let mut forged = our_token.clone();
        forged.replace_range(5..6, if &forged[5..6] == "A" { "B" } else { "A" });
        for (host_header, token) in [("other.com", our_token.as_str()), ("example.com", forged.as_str()), ("example.com", bad_id.as_str())] {
            let cookie = format!("{VISITOR_COOKIE}={token}");
            let php = server.get("/visitor.php", &[("Host", host_header), ("Cookie", &cookie)]);
            assert_ne!(php.json()["id"], our_id);
            assert_eq!(php.set_cookies().len(), 1);
            let mut ctx = rust_ctx(&[("host", host_header), ("cookie", &cookie)]);
            let Step::Go(id) = visitor_id(&mut ctx) else { panic!() };
            assert_ne!(id, our_id);
            assert!(is_hex32(&id));
            assert_eq!(set_cookies(&ctx).len(), 1);
        }
    }

    fn session_cases(now: i64) -> Vec<(Value, &'static str)> {
        let base = json!({"kind": "auth-v1", "host": "example.com", "uid": UID, "email": "a@b.c", "exp": now + 3600, "ca": 1700000000, "ep": 3, "guestUntil": 0});
        let with = |pairs: &[(&str, Value)]| {
            let mut p = base.clone();
            for (k, v) in pairs {
                p[*k] = v.clone();
            }
            p
        };
        let without = |k: &str| {
            let mut p = base.clone();
            p.as_object_mut().unwrap().remove(k);
            p
        };
        vec![
            (base.clone(), "example.com"),
            (base.clone(), " EXAMPLE.com"),
            (base.clone(), "other.com"),
            (with(&[("exp", json!(now - 10))]), "example.com"),
            (with(&[("exp", json!(1.0e10))]), "example.com"),
            (with(&[("exp", json!("9999999999"))]), "example.com"),
            (with(&[("kind", json!("auth-v2"))]), "example.com"),
            (with(&[("uid", json!(UID.to_uppercase()))]), "example.com"),
            (with(&[("uid", json!(5))]), "example.com"),
            (with(&[("email", json!(5)), ("ca", json!("x")), ("ep", json!(2.5))]), "example.com"),
            (without("email"), "example.com"),
            (without("guestUntil"), "example.com"),
            (with(&[("guestUntil", json!(now + 3600))]), "example.com"),
            (with(&[("guestUntil", json!(now + 60))]), "example.com"),
            (with(&[("guestUntil", json!(now - 60)), ("exp", json!(now - 120))]), "example.com"),
            (with(&[("rental", json!({"plan": "15h", "hours": 15, "startedAt": now - 10, "expiresAt": now + 100}))]), "example.com"),
            (with(&[("rental", json!({"plan": "15h", "hours": 15, "startedAt": now - 10, "expiresAt": now - 10}))]), "example.com"),
            (with(&[("rental", json!({"plan": "1h", "hours": 1, "startedAt": 1, "expiresAt": 2}))]), "example.com"),
            (with(&[("rental", json!([1, 2]))]), "example.com"),
            (with(&[("host", json!(null))]), ""),
            (with(&[("email", json!("ñandú@b.c"))]), "example.com"),
            (json!([1, 2]), "example.com"),
        ]
    }

    #[test]
    fn parity_auth_session() {
        need_php!();
        for login in [false, true] {
            let mut app = php::App::new();
            app.set("L8_ACCESS_GATE_COOKIE_SECRET", KEY);
            if login {
                app.set("HASHCOD_REQUIRE_LOGIN", "1");
            }
            app.script("session.php", "require __DIR__.'/security.php'; require __DIR__.'/platform-auth-lib.php';\necho json_encode(['t'=>time(),'s'=>hashcodAuthSession(),'ok'=>hashcodAuthOk()]);");
            let server = app.serve();
            let env = app.env();
            let secret = Secret::from_value(KEY);
            let now = now();
            let mut cases: Vec<(String, &str)> = session_cases(now).into_iter().map(|(p, h)| (secret.seal(&p), h)).collect();
            let mut forged = cases[0].0.clone();
            forged.replace_range(3..4, if &forged[3..4] == "A" { "B" } else { "A" });
            cases.push((forged, "example.com"));
            cases.push((String::new(), "example.com"));
            for (token, host_header) in &cases {
                let cookie = format!("{AUTH_COOKIE}={token}");
                let mut headers = vec![];
                if !host_header.is_empty() {
                    headers.push(("Host", *host_header));
                }
                if !token.is_empty() {
                    headers.push(("Cookie", cookie.as_str()));
                }
                let php = server.get("/session.php", &headers).json();
                let lower: Vec<(String, &str)> = headers.iter().map(|(k, v)| (k.to_ascii_lowercase(), *v)).collect();
                let ctx = test_ctx(env.clone(), &lower.iter().map(|(k, v)| (k.as_str(), *v)).collect::<Vec<_>>());
                let t = php["t"].as_i64().unwrap();
                let Step::Go(session) = auth_session_at(&ctx, t) else { panic!("unexpected Php") };
                let Step::Go(ok) = auth_ok(&ctx) else { panic!() };
                assert_eq!(php["s"], session.map(|s| s.to_php_json()).unwrap_or(Value::Null), "login {login}, cookie {token}, host {host_header:?}");
                assert_eq!(php["ok"], json!(ok));
            }
        }
    }

    #[test]
    fn parity_period_data() {
        need_php!();
        let mut app = php::App::new();
        app.set("L8_ACCESS_GATE_COOKIE_SECRET", KEY);
        app.script("period.php", "require __DIR__.'/security.php'; require __DIR__.'/platform-period-lib.php';\necho json_encode(platformPeriodData(), JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE);");
        let server = app.serve();
        let env = app.env();
        let secret = Secret::from_value(KEY);
        let data = json!({"kind": "platform-period-v1", "host": "example.com", "state": "active", "days": 10, "expiresAt": 1797700000, "token": "abc/def", "proExpiresAt": 1797700001, "nota": "cañón"});
        let mut other_host = data.clone();
        other_host["host"] = json!("x.com");
        let mut other_kind = data.clone();
        other_kind["kind"] = json!("platform-period-v2");
        let mut forged = secret.seal(&data);
        forged.replace_range(4..5, if &forged[4..5] == "A" { "B" } else { "A" });
        let cases = [None, Some(secret.seal(&data)), Some(secret.seal(&other_host)), Some(secret.seal(&other_kind)), Some(forged), Some(secret.seal(&json!([1, 2]))), Some("garbage".into())];
        for cookie in &cases {
            let header = cookie.as_ref().map(|c| format!("{PERIOD_COOKIE}={c}"));
            let mut headers = vec![("Host", "example.com")];
            if let Some(h) = &header {
                headers.push(("Cookie", h.as_str()));
            }
            let php = server.get("/period.php", &headers).json();
            let lower: Vec<(String, &str)> = headers.iter().map(|(k, v)| (k.to_ascii_lowercase(), *v)).collect();
            let ctx = test_ctx(env.clone(), &lower.iter().map(|(k, v)| (k.as_str(), *v)).collect::<Vec<_>>());
            let Step::Go(ours) = period_data(&ctx) else { panic!() };
            assert_eq!(php, ours.unwrap_or(Value::Null), "{cookie:?}");
        }
    }
}
