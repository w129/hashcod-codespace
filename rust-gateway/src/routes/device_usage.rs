//! `/api/device-usage` (GET, POST enter|touch), moved from `device-usage.php`: the per-device monthly usage meter of the
//! entry wizard and the platform tracker (HSCUs and touches), keyed by a signed device cookie.
//!
//! router.php runs `platformPeriodGuard(true)` and `pqaRequirePermitForMutation` before it, then the controller (no
//! `securityBootstrap`). The state lives in `data_storage/device_usage/<sha256(month|device)[..48]>.json`, written the way
//! PHP writes it (temporary file, flock, rename). With Supabase configured or the shared store in use
//! (`l8usEnabled`), PHP answers.

use chrono::{DateTime, Datelike};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::{Fut, Route};
use crate::core::phpjson::{self, NeedsPhp};
use crate::core::{auth, gates, pqa_permit, same_origin, secrets_data, supabase_cfg, Ctx, Reply, Step};
use crate::{step, State};

const PATH: &str = "/api/device-usage";
const COOKIE: &str = "hashcod_device_usage_v1";
const HSCU_LIMIT: f64 = 100.0;
const TOUCH_LIMIT: i64 = 1000;
const MAX_RECENT: usize = 64;

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        step!(gates::platform_period_guard(state, ctx, true, true).await);
        step!(pqa_permit::require_for_mutation(ctx, PATH));
        serve(ctx, now_ms())
    })
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| (d.as_micros() as f64 / 1000.0).round() as i64).unwrap_or(0)
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn b64u(raw: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw)
}

/// `hduB64ud`: pad, translate, strict `base64_decode`; '' when it fails.
fn b64ud(encoded: &str) -> Vec<u8> {
    let mut s = encoded.replace('-', "+").replace('_', "/");
    let pad = encoded.len() % 4;
    if pad != 0 {
        s.push_str(&"=".repeat(4 - pad));
    }
    crate::core::env::php_base64_decode_strict(s.as_bytes()).unwrap_or_default()
}

fn hmac(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("any key length");
    mac.update(msg);
    mac.finalize().into_bytes().into()
}

/// `hduSecret()`: `HASHCOD_DEVICE_USAGE_SECRET` hashed, else derived from the data key (`secretsDataKey` never fails
/// without throwing, so PHP's later fallbacks are unreachable).
fn signing_secret(ctx: &Ctx) -> Step<[u8; 32]> {
    let Ok(configured) = ctx.env.secret("HASHCOD_DEVICE_USAGE_SECRET") else { return Step::Php };
    let configured = phpjson::trim(&configured);
    if !configured.is_empty() {
        return Step::Go(Sha256::digest(configured.as_bytes()).into());
    }
    let base = step!(secrets_data::data_key(&ctx.env));
    Step::Go(hmac(&base, b"hashcod|device-usage|v1"))
}

/// `hduIsHttps()`.
fn is_https(ctx: &Ctx) -> Step<bool> {
    let proto = match same_origin::server_var(ctx, "HTTP_X_FORWARDED_PROTO") {
        Ok(v) => v.unwrap_or_default(),
        Err(()) => return Step::Php,
    };
    let proto = phpjson::trim(&proto).to_ascii_lowercase();
    // $_SERVER['HTTPS'] is never set under php -S.
    Step::Go(!proto.is_empty() && proto.split(',').next() == Some("https"))
}

/// `hduOpenDeviceToken($token)`.
fn open_token(token: &str, secret: &[u8; 32]) -> Option<String> {
    let (payload, sig) = token.split_once('.')?;
    let sig = b64ud(sig);
    if sig.len() != 32 || hmac(secret, payload.as_bytes()) != sig.as_slice() {
        return None;
    }
    let data = phpjson::decode(&b64ud(payload)).ok()??;
    if !phpjson::is_array(&data) {
        return None;
    }
    let id = phpjson::strval(phpjson::get(&data, "d")).ok()?;
    let id = phpjson::trim(&id).to_ascii_lowercase();
    phpjson::dollar_match(&id, |s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))).then(|| id.trim_end_matches('\n').to_string())
}

/// `hduDeviceId()`: the device in a valid cookie, or a new one with its Set-Cookie.
fn device_id(ctx: &mut Ctx, secret: &[u8; 32], now: i64) -> Step<String> {
    let token = same_origin::php_cookie(ctx, COOKIE).unwrap_or_default();
    let token = phpjson::trim(&token).to_string();
    if !token.is_empty() {
        if let Some(id) = open_token(&token, secret) {
            if !id.is_empty() {
                return Step::Go(id);
            }
        }
    }
    let mut raw = [0u8; 16];
    getrandom::getrandom(&mut raw).expect("the OS random source is available");
    let id = hex(&raw);
    let payload = b64u(&phpjson::encode(&json!({"d": id, "v": 1}), phpjson::SLASHES));
    let sealed = format!("{payload}.{}", b64u(&hmac(secret, payload.as_bytes())));
    let https = step!(is_https(ctx));
    if let Some(header) = auth::setcookie_header(COOKIE, &sealed, now + 86400 * 400, "/", https, true, "Lax", now) {
        ctx.out.add_header("Set-Cookie", header);
    }
    Step::Go(id)
}

fn month(now: i64) -> String {
    DateTime::from_timestamp(now, 0).map(|d| d.format("%Y-%m").to_string()).unwrap_or_default()
}

/// `hduNextResetIso()`: the first day of next month, 00:00:00 UTC.
fn next_reset(now: i64) -> String {
    let d = DateTime::from_timestamp(now, 0).expect("valid time");
    let (y, m) = if d.month() == 12 { (d.year() + 1, 1) } else { (d.year(), d.month() + 1) };
    format!("{y:04}-{m:02}-01T00:00:00Z")
}

#[derive(Debug, Clone, PartialEq)]
struct UsageState {
    month: String,
    half_units: i64,
    touches: i64,
    last_enter_ms: i64,
    window_start_ms: i64,
    window_count: i64,
    recent: Vec<String>,
    updated_at_ms: i64,
}

impl UsageState {
    fn default_for(month: &str) -> UsageState {
        UsageState { month: month.to_string(), half_units: 0, touches: 0, last_enter_ms: 0, window_start_ms: 0, window_count: 0, recent: Vec::new(), updated_at_ms: 0 }
    }

    /// `hduNormalizeState($state)` of a decoded array.
    fn normalize(v: &Value, month: &str) -> Result<UsageState, NeedsPhp> {
        let mut out = UsageState::default_for(month);
        if phpjson::get(v, "month").and_then(Value::as_str) != Some(month) {
            return Ok(out);
        }
        let int = |k: &str| phpjson::intval(phpjson::get(v, k)).map(|n| n.max(0));
        out.half_units = int("hscu_half_units")?;
        out.touches = int("touches")?;
        out.last_enter_ms = int("last_enter_ms")?;
        out.window_start_ms = int("touch_window_start_ms")?;
        out.window_count = int("touch_window_count")?;
        if let Some(recent) = phpjson::get(v, "recent_event_ids").filter(|r| phpjson::is_array(r)) {
            let mut ids = Vec::new();
            for item in phpjson::values(recent) {
                let s = phpjson::strval(Some(item))?;
                if !s.is_empty() && s != "0" {
                    ids.push(s);
                }
            }
            let skip = ids.len().saturating_sub(MAX_RECENT);
            out.recent = ids.split_off(skip);
        }
        out.updated_at_ms = int("updated_at_ms")?;
        Ok(out)
    }

    fn renormalize(mut self) -> UsageState {
        for n in [&mut self.half_units, &mut self.touches, &mut self.last_enter_ms, &mut self.window_start_ms, &mut self.window_count, &mut self.updated_at_ms] {
            *n = (*n).max(0);
        }
        self.recent.retain(|s| !s.is_empty() && s != "0");
        let skip = self.recent.len().saturating_sub(MAX_RECENT);
        self.recent = self.recent.split_off(skip);
        self
    }

    fn to_json(&self) -> Value {
        json!({
            "month": self.month, "hscu_half_units": self.half_units, "touches": self.touches, "last_enter_ms": self.last_enter_ms,
            "touch_window_start_ms": self.window_start_ms, "touch_window_count": self.window_count, "recent_event_ids": self.recent,
            "updated_at_ms": self.updated_at_ms,
        })
    }
}

fn local_dir(ctx: &Ctx) -> std::path::PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/device_usage");
    crate::core::state_files::mkdir_0700(&dir);
    crate::core::state_files::chmod(&dir, 0o700);
    dir
}

fn local_path(ctx: &Ctx, device: &str, month: &str) -> std::path::PathBuf {
    let name = hex(&Sha256::digest(format!("{month}|{device}").as_bytes()));
    local_dir(ctx).join(format!("{}.json", &name[..48]))
}

/// `hduLocalLoad`: `Ok(None)` when the file is missing or not an array.
fn local_load(ctx: &Ctx, device: &str, month: &str) -> Result<Option<UsageState>, NeedsPhp> {
    let path = local_path(ctx, device, month);
    let Ok(raw) = std::fs::read(&path) else { return Ok(None) };
    match phpjson::decode(&raw)? {
        Some(v) if phpjson::is_array(&v) => Ok(Some(UsageState::normalize(&v, month)?)),
        _ => Ok(None),
    }
}

/// `hduLocalSave`: a temporary file written under flock, then renamed over the state file.
fn local_save(ctx: &Ctx, device: &str, state: &UsageState) {
    let path = local_path(ctx, device, &state.month);
    let payload = phpjson::encode(&state.to_json(), phpjson::UNICODE_SLASHES);
    crate::core::state_files::write_atomic_flock(&path, &payload);
}

/// `hduEventId($body)`.
fn event_id(body: &Value) -> Result<String, NeedsPhp> {
    let id = phpjson::strval(phpjson::get(body, "event_id"))?;
    let id = phpjson::trim(&id);
    let ok = |s: &str| (8..=96).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'));
    Ok(if id.is_empty() || !phpjson::dollar_match(id, ok) { String::new() } else { id.to_string() })
}

fn json_reply(ctx: &mut Ctx, status: u16, payload: &Value) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    r
}

/// `hduApplyEvent`: `Err(reply)` for the touch window's 429.
fn apply_event(mut state: UsageState, action: &str, event: &str, now_ms: i64) -> Result<UsageState, ()> {
    if !event.is_empty() && state.recent.iter().any(|r| r == event) {
        return Ok(state);
    }
    if action == "enter" {
        let last = state.last_enter_ms;
        if last == 0 || now_ms - last >= 750 {
            state.half_units = state.half_units.max(0) + 1;
            state.last_enter_ms = now_ms;
        }
    } else if action == "touch" {
        let (mut start, mut count) = (state.window_start_ms, state.window_count);
        if start == 0 || now_ms - start >= 10000 {
            start = now_ms;
            count = 0;
        }
        if count >= 120 {
            return Err(());
        }
        state.touches = state.touches.max(0) + 1;
        state.window_start_ms = start;
        state.window_count = count + 1;
    }
    if !event.is_empty() {
        state.recent.push(event.to_string());
        let mut seen = std::collections::HashSet::new();
        state.recent.retain(|r| seen.insert(r.clone()));
        let skip = state.recent.len().saturating_sub(MAX_RECENT);
        state.recent = state.recent.split_off(skip);
    }
    state.updated_at_ms = now_ms;
    Ok(state.renormalize())
}

fn payload(state: &UsageState, now: i64) -> Value {
    let hscu = state.half_units as f64 / 2.0;
    let pct = |v: f64| {
        let r = phpjson::round(v, 2);
        if r < 100.0 { phpjson::num(r) } else { json!(100) }
    };
    json!({
        "ok": true,
        "month": month(now),
        "resets_on": next_reset(now),
        "hscus": {"used": phpjson::num(hscu), "limit": phpjson::num(HSCU_LIMIT), "percent": pct((hscu / HSCU_LIMIT) * 100.0)},
        "touches": {"used": state.touches, "limit": TOUCH_LIMIT, "percent": pct((state.touches as f64 / TOUCH_LIMIT as f64) * 100.0)},
    })
}

/// The controller itself (what PHP runs once router.php's guards let the request through).
pub(crate) fn serve(ctx: &mut Ctx, now_ms: i64) -> Step<Reply> {
    let now = now_ms.div_euclid(1000);
    // Supabase or the shared store (`l8usEnabled`): PHP answers.
    if !step!(supabase_cfg::local_files_only(&ctx.env)) {
        return Step::Php;
    }
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    ctx.out.header("Cache-Control", "no-store, no-cache, must-revalidate");
    ctx.out.header("Pragma", "no-cache");
    ctx.out.header("X-Content-Type-Options", "nosniff");
    let method = ctx.method.as_str().to_ascii_uppercase();
    if method != "GET" && method != "POST" {
        ctx.out.header("Allow", "GET, POST");
        return Step::Go(json_reply(ctx, 405, &json!({"ok": false, "error": "method_not_allowed"})));
    }
    let https = step!(is_https(ctx));
    if !step!(same_origin::same_origin(ctx, &["", "same-origin", "same-site", "none"], https)) {
        return Step::Go(json_reply(ctx, 403, &json!({"ok": false, "error": "origin_mismatch"})));
    }
    let secret = step!(signing_secret(ctx));
    let mut action = String::new();
    let mut event = String::new();
    if method == "POST" {
        let xhr = match same_origin::server_var(ctx, "HTTP_X_REQUESTED_WITH") {
            Ok(v) => v.unwrap_or_default(),
            Err(()) => return Step::Php,
        };
        if xhr.eq_ignore_ascii_case("XMLHttpRequest") {
            let body = match phpjson::decode(&ctx.body) {
                Ok(Some(v)) if phpjson::is_array(&v) => v,
                Ok(_) => json!([]),
                Err(NeedsPhp) => return Step::Php,
            };
            action = phpjson::trim(&phpjson::strval(phpjson::get(&body, "action")).unwrap_or_default()).to_ascii_lowercase();
            if action == "enter" || action == "touch" {
                event = match event_id(&body) {
                    Ok(e) => e,
                    Err(NeedsPhp) => return Step::Php,
                };
            }
        }
    }
    let m = month(now);
    let device = step!(device_id(ctx, &secret, now));
    let mut state = match local_load(ctx, &device, &m) {
        Ok(s) => s.unwrap_or_else(|| UsageState::default_for(&m)),
        Err(NeedsPhp) => return Step::Php,
    };
    if method == "POST" {
        let xhr = same_origin::server_var(ctx, "HTTP_X_REQUESTED_WITH").ok().flatten().unwrap_or_default();
        if !xhr.eq_ignore_ascii_case("XMLHttpRequest") {
            return Step::Go(json_reply(ctx, 403, &json!({"ok": false, "error": "xhr_required"})));
        }
        if action != "enter" && action != "touch" {
            return Step::Go(json_reply(ctx, 400, &json!({"ok": false, "error": "invalid_action"})));
        }
        state = match apply_event(state, &action, &event, now_ms) {
            Ok(s) => s,
            Err(()) => return Step::Go(json_reply(ctx, 429, &json!({"ok": false, "error": "touch_rate_limited"}))),
        };
        local_save(ctx, &device, &state);
    }
    let p = payload(&state, now);
    Step::Go(json_reply(ctx, 200, &p))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_and_tokens() {
        assert_eq!(month(1797642058), "2026-12");
        assert_eq!(next_reset(1797642058), "2027-01-01T00:00:00Z");
        assert_eq!(next_reset(1790000000), "2026-10-01T00:00:00Z");
        let secret = [7u8; 32];
        let payload = b64u(br#"{"d":"0123456789abcdef0123456789abcdef","v":1}"#);
        let token = format!("{payload}.{}", b64u(&hmac(&secret, payload.as_bytes())));
        assert_eq!(open_token(&token, &secret).as_deref(), Some("0123456789abcdef0123456789abcdef"));
        assert_eq!(open_token(&token, &[8u8; 32]), None);
        assert_eq!(open_token("nodot", &secret), None);
    }

    #[test]
    fn events() {
        let s = UsageState::default_for("2026-12");
        let s = apply_event(s, "enter", "evt-00000001", 10_000).unwrap();
        assert_eq!((s.half_units, s.last_enter_ms), (1, 10_000));
        let s = apply_event(s, "enter", "", 10_500).unwrap();
        assert_eq!(s.half_units, 1, "a duplicate start within 750 ms does not count");
        let s = apply_event(s, "enter", "evt-00000001", 20_000).unwrap();
        assert_eq!(s.half_units, 1, "a repeated event id is ignored");
        let mut s = apply_event(s, "touch", "", 20_000).unwrap();
        s.window_count = 120;
        assert!(apply_event(s.clone(), "touch", "", 25_000).is_err());
        assert_eq!(apply_event(s, "touch", "", 30_000).unwrap().window_count, 1);
    }

    // ---- Parity with device-usage.php (run by core::r5_harness::parity_r5_routes) ----

    use crate::core::r5_harness::{assert_same, in_child, mask_digits, App, Php, Resp};

    const HOST: &str = "example.test";
    const KEY: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    fn mask(s: &str) -> String {
        let s = match s.strip_prefix("set-cookie: hashcod_device_usage_v1=") {
            Some(rest) => format!("set-cookie: hashcod_device_usage_v1=<T>{}", &rest[rest.find(';').unwrap_or(rest.len())..]),
            None => s.to_string(),
        };
        mask_digits(&s)
    }

    /// The same request to PHP and to Rust from the same starting files; compares answers and resulting files.
    fn both(app: &App, php: &Php, label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8], compare_files: bool) -> Resp {
        app.snapshot("device_usage", "before", false);
        let p = php.req(method, target, headers, body);
        let php_files = app.files("device_usage");
        app.snapshot("device_usage", "before", true);
        let r = app.rust(method, target, headers, body, |c| serve(c, now_ms())).unwrap_or_else(|| panic!("{label}: Rust handed it to PHP"));
        assert_same(label, &p, &r, mask);
        if compare_files {
            let rust_files = app.files("device_usage");
            let norm = |f: Vec<(String, Vec<u8>)>| f.into_iter().filter(|(n, _)| !n.ends_with(".tmp")).map(|(n, c)| (n, mask_digits(&String::from_utf8_lossy(&c)))).collect::<Vec<_>>();
            assert_eq!(norm(php_files), norm(rust_files), "{label}: files");
        }
        p
    }

    #[test]
    #[ignore]
    fn r5parity_device_usage() {
        if !in_child() {
            return;
        }
        let mut app = App::new();
        app.set("L8_DATA_ENCRYPTION_KEY", KEY);
        let php = app.serve("__r5.php");
        let base = [("Host", HOST)];
        both(&app, &php, "PUT", "PUT", "/api/device-usage", &base, b"", true);
        both(&app, &php, "foreign origin", "GET", "/api/device-usage", &[("Host", HOST), ("Origin", "https://evil.test")], b"", true);
        both(&app, &php, "cross-site fetch", "GET", "/api/device-usage", &[("Host", HOST), ("Sec-Fetch-Site", "cross-site")], b"", true);
        both(&app, &php, "origin with port", "GET", "/api/device-usage", &[("Host", "example.test:8080"), ("Origin", "http://example.test:8080")], b"", false);
        both(&app, &php, "forwarded https", "GET", "/api/device-usage", &[("Host", HOST), ("X-Forwarded-Proto", "https, http"), ("Origin", "https://example.test")], b"", false);
        let first = both(&app, &php, "new device", "GET", "/api/device-usage", &base, b"", false);
        assert!(first.status == 200 && first.text().contains("\"resets_on\""), "{}", first.text());
        let set = first.header("Set-Cookie").expect("a device cookie").to_string();
        let token = set.split(';').next().unwrap().split_once('=').unwrap().1.to_string();
        let cookie = format!("hashcod_device_usage_v1={token}");
        let known = [("Host", HOST), ("Cookie", cookie.as_str())];
        let xhr = [("Host", HOST), ("Cookie", cookie.as_str()), ("X-Requested-With", "XMLHttpRequest")];
        both(&app, &php, "known device", "GET", "/api/device-usage", &known, b"", true);
        both(&app, &php, "forged cookie", "GET", "/api/device-usage", &[("Host", HOST), ("Cookie", "hashcod_device_usage_v1=abc.def")], b"", false);
        both(&app, &php, "no xhr", "POST", "/api/device-usage", &known, br#"{"action":"enter"}"#, true);
        both(&app, &php, "bad action", "POST", "/api/device-usage", &xhr, br#"{"action":"jump"}"#, true);
        both(&app, &php, "not json", "POST", "/api/device-usage", &xhr, b"{", true);
        both(&app, &php, "enter", "POST", "/api/device-usage", &xhr, br#"{"action":" Enter ","event_id":"evt-000000001"}"#, true);
        let st = app.files("device_usage");
        assert!(st.iter().any(|(n, c)| n.ends_with(".json") && String::from_utf8_lossy(c).contains("\"hscu_half_units\":1")), "{st:?}");
        both(&app, &php, "same event", "POST", "/api/device-usage", &xhr, br#"{"action":"enter","event_id":"evt-000000001"}"#, true);
        std::thread::sleep(std::time::Duration::from_millis(800));
        both(&app, &php, "enter again", "POST", "/api/device-usage", &xhr, br#"{"action":"enter","event_id":12345678}"#, true);
        both(&app, &php, "touch", "POST", "/api/device-usage", &xhr, br#"{"action":"touch","event_id":"bad id!"}"#, true);
        both(&app, &php, "touch list body", "POST", "/api/device-usage", &xhr, br#"["touch"]"#, true);
        // A full touch window: 120 touches within 10 s.
        let files = app.files("device_usage");
        let (name, raw) = files.iter().find(|(n, _)| n.ends_with(".json")).cloned().expect("state file");
        let mut st: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        st["touch_window_start_ms"] = serde_json::json!(now_ms() - 1000);
        st["touch_window_count"] = serde_json::json!(120);
        st["recent_event_ids"] = serde_json::json!(["a1234567", 5, "0", ""]);
        std::fs::write(app.app.join("data_storage/device_usage").join(&name), serde_json::to_vec(&st).unwrap()).unwrap();
        both(&app, &php, "touch limit", "POST", "/api/device-usage", &xhr, br#"{"action":"touch"}"#, true);
        both(&app, &php, "enter after limit", "POST", "/api/device-usage", &xhr, br#"{"action":"enter"}"#, true);
        // Another month's file, or an unreadable one, starts from zero.
        std::fs::write(app.app.join("data_storage/device_usage").join(&name), br#"{"month":"1999-01","touches":50}"#).unwrap();
        both(&app, &php, "old month", "GET", "/api/device-usage", &known, b"", true);
        std::fs::write(app.app.join("data_storage/device_usage").join(&name), b"[1,2").unwrap();
        both(&app, &php, "broken file", "POST", "/api/device-usage", &xhr, br#"{"action":"touch"}"#, true);
        // A float event id: PHP's (string) cast of floats is not reproduced.
        assert!(app.rust("POST", "/api/device-usage", &xhr, br#"{"action":"touch","event_id":12345678.5}"#, |c| serve(c, now_ms())).is_none());
        drop(php);

        // A configured device-usage secret signs the cookie instead of the data key.
        let mut app2 = App::new();
        app2.set("L8_DATA_ENCRYPTION_KEY", KEY);
        app2.set("HASHCOD_DEVICE_USAGE_SECRET", "  device secret  ");
        let php2 = app2.serve("__r5.php");
        let first = both(&app2, &php2, "secret: new device", "GET", "/api/device-usage", &base, b"", false);
        let set = first.header("Set-Cookie").unwrap().to_string();
        let cookie = format!("hashcod_device_usage_v1={}", set.split(';').next().unwrap().split_once('=').unwrap().1);
        both(&app2, &php2, "secret: enter", "POST", "/api/device-usage", &[("Host", HOST), ("Cookie", cookie.as_str()), ("X-Requested-With", "xmlhttprequest")], br#"{"action":"enter"}"#, true);
        drop(php2);

        // Supabase or the shared store: PHP answers.
        let mut app3 = App::new();
        app3.set("L8_DATA_ENCRYPTION_KEY", KEY);
        app3.set("SUPABASE_URL", "https://x.supabase.co");
        app3.set("SUPABASE_ANON_KEY", "anon");
        assert!(app3.rust("GET", "/api/device-usage", &base, b"", |c| serve(c, now_ms())).is_none());
    }
}

