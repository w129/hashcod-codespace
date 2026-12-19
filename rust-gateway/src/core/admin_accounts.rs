//! The administrator's view of the accounts (admin-stats-lib.php, admin-accounts-lib.php, admin-sessions-lib.php and the
//! pure parts of account-pro-lib.php / account-addons-lib.php), and the account service call they use
//! (platform-auth-lib.php `hashcodAuthConfig`, `hashcodAuthAdmin`: GoTrue's admin API with the service key).
//!
//! `Err(NeedsPhp)` where PHP's reading is not reproduced: a timestamp in a form other than RFC 3339 (PHP's `strtotime`
//! reads many more), a field of a type PHP's strict typing would refuse (a fatal error there), a Pro plan whose first 16
//! bytes cut a character (PHP's `json_encode` would then fail), JSON serde cannot read as PHP does.

use std::time::Duration;

use chrono::{Datelike, NaiveDate, TimeZone};
use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::header::HeaderValue;
use hyper::{Method, Request, Uri};
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;
use serde_json::{json, Map, Value};

use super::phpjson::{self, NeedsPhp};
use super::{Ctx, Step};

type R<T> = Result<T, NeedsPhp>;

/* ---------------------------------------------------------------- the account service ---------------------------------------------------------------- */

/// `hashcodAuthConfig()['url']`.
pub fn auth_url(ctx: &Ctx) -> Step<String> {
    let get = |n: &str| ctx.env.secret(n).map(|v| super::env::php_trim(&v).to_string());
    let (Ok(a), Ok(b)) = (get("HASHCOD_AUTH_SUPABASE_URL"), get("SUPABASE_URL")) else { return Step::Php };
    let url = if !a.is_empty() { a } else { b };
    Step::Go(url.trim_end_matches('/').to_string())
}

/// What `hashcodAuthAdmin()` returned: `status` 0 when curl got no answer; `data` the decoded body when it is an array.
#[derive(Debug, Clone)]
pub struct AdminResponse {
    pub status: u16,
    pub data: Option<Value>,
}

type HttpsClient = Client<hyper_rustls::HttpsConnector<HttpConnector>, Full<Bytes>>;

fn build_client(connect_secs: u64) -> HttpsClient {
    let mut http = HttpConnector::new();
    http.enforce_http(false);
    http.set_nodelay(true);
    http.set_connect_timeout(Some(Duration::from_secs(connect_secs))); // CURLOPT_CONNECTTIMEOUT
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let https = hyper_rustls::HttpsConnectorBuilder::new()
        .with_provider_and_webpki_roots(provider)
        .expect("ring supports the default TLS versions")
        .https_or_http()
        .enable_http1()
        .wrap_connector(http);
    Client::builder(TokioExecutor::new()).pool_idle_timeout(Duration::from_secs(30)).build(https)
}

/// One client per connect timeout PHP's calls use (3 s for the account service, 8 s for Files).
fn client(connect_secs: u64) -> &'static HttpsClient {
    static C3: std::sync::OnceLock<HttpsClient> = std::sync::OnceLock::new();
    static C8: std::sync::OnceLock<HttpsClient> = std::sync::OnceLock::new();
    if connect_secs <= 3 { C3.get_or_init(|| build_client(3)) } else { C8.get_or_init(|| build_client(8)) }
}

/// `CURLOPT_MAXFILESIZE => 1048576`.
const MAX_BYTES: usize = 1_048_576;

/// What one curl transfer gave: `status` is `CURLINFO_RESPONSE_CODE` (0 without an answer); `body` is `None` when
/// `curl_exec` returned false (no answer, a timeout, a body over the limit).
#[derive(Debug)]
pub struct Fetched {
    pub status: u16,
    pub body: Option<Vec<u8>>,
}

/// A curl transfer as PHP's calls set it up: no redirects, `Host` first in curl's form, then the custom headers in
/// order; `max` bytes at most (`MAXFILESIZE`, or a write callback that refuses more). `Php` for a URL curl would read
/// differently from hyper (credentials, a fragment, another scheme) or a header value hyper refuses.
pub async fn fetch(method: &str, url: &str, headers: &[(&str, String)], body: Option<Vec<u8>>, connect_secs: u64, timeout_secs: u64, max: usize) -> Step<Fetched> {
    let Ok(uri) = url.parse::<Uri>() else { return Step::Php };
    if url.contains('#') || !matches!(uri.scheme_str(), Some("http") | Some("https")) || uri.authority().map_or(true, |a| a.as_str().contains('@') || a.host().is_empty()) {
        return Step::Php;
    }
    let authority = uri.authority().expect("checked above");
    let default_port = if uri.scheme_str() == Some("https") { 443 } else { 80 };
    let host = match authority.port_u16() {
        Some(port) if port != default_port => format!("{}:{port}", authority.host()),
        _ => authority.host().to_string(),
    };
    let Ok(m) = Method::from_bytes(method.as_bytes()) else { return Step::Php };
    let mut req = Request::builder().method(m).uri(uri).header("Host", host);
    for (n, v) in headers {
        let Ok(v) = HeaderValue::from_str(v) else { return Step::Php };
        req = req.header(*n, v);
    }
    let Ok(req) = req.body(Full::new(Bytes::from(body.unwrap_or_default()))) else { return Step::Php };
    let status = std::sync::Arc::new(std::sync::atomic::AtomicU16::new(0));
    let seen = status.clone();
    let exchange = async move {
        let resp = client(connect_secs).request(req).await.ok()?;
        seen.store(resp.status().as_u16(), std::sync::atomic::Ordering::SeqCst);
        let declared = resp.headers().get(hyper::header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok());
        if declared.is_some_and(|n| n > max as u64) {
            return None;
        }
        let mut body = resp.into_body();
        let mut out = Vec::new();
        while let Some(frame) = body.frame().await {
            let frame = frame.ok()?;
            if let Some(d) = frame.data_ref() {
                out.extend_from_slice(d);
                if out.len() > max {
                    return None;
                }
            }
        }
        Some(out)
    };
    let body = tokio::time::timeout(Duration::from_secs(timeout_secs), exchange).await.ok().flatten();
    Step::Go(Fetched { status: status.load(std::sync::atomic::Ordering::SeqCst), body })
}

/// `hashcodAuthAdmin($method, $path, $body, $timeout)` with the configured URL and service key (both non-empty).
pub async fn call(url: &str, key: &str, method: &str, path: &str, body: Option<&Value>, timeout: u64) -> Step<AdminResponse> {
    let headers = [("apikey", key.to_string()), ("Authorization", format!("Bearer {key}")), ("Content-Type", "application/json".into()), ("Accept", "application/json".into())];
    let payload = body.map(|b| phpjson::encode(b, phpjson::SLASHES));
    let f = crate::step!(fetch(method, &format!("{url}/auth/v1/admin{path}"), &headers, payload, 3, timeout, MAX_BYTES).await);
    let Some(raw) = f.body else { return Step::Go(AdminResponse { status: 0, data: None }) };
    let data = match phpjson::decode(&raw) {
        Err(_) => return Step::Php,
        Ok(v) => v.filter(phpjson::is_array),
    };
    Step::Go(AdminResponse { status: f.status, data })
}

/// `adminStatsFetchUsers()`: every page of accounts, `(users, truncated)`, or `None` when the service cannot be read.
pub async fn fetch_users(ctx: &Ctx) -> Step<Option<(Vec<Value>, bool)>> {
    let key = crate::step!(super::platform_access::admin_key(ctx));
    let url = crate::step!(auth_url(ctx));
    if key.is_empty() || url.is_empty() {
        return Step::Go(None);
    }
    let mut users = Vec::new();
    for page in 1..=100 {
        let r = crate::step!(call(&url, &key, "GET", &format!("/users?page={page}&per_page=200"), None, 8).await);
        let batch = match (&r.data, r.status) {
            (Some(d), 200) => match phpjson::get(d, "users") {
                Some(b) if phpjson::is_array(b) => b.clone(),
                _ => return Step::Go(None),
            },
            _ => return Step::Go(None),
        };
        let n = phpjson::count(&batch);
        users.extend(phpjson::values(&batch).into_iter().cloned());
        if n < 200 {
            return Step::Go(Some((users, false)));
        }
    }
    Step::Go(Some((users, true)))
}

/* ---------------------------------------------------------------- PHP values ---------------------------------------------------------------- */

/// `$a[$k] ?? null` on a value that may not be an array (a string offset or a scalar reads as null there).
fn at<'a>(v: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    v.filter(|v| phpjson::is_array(v)).and_then(|v| phpjson::get(v, key))
}

/// `is_int($v)`.
fn int_of(v: Option<&Value>) -> Option<i64> {
    match v {
        Some(Value::Number(n)) => n.as_i64(),
        _ => None,
    }
}

/// An `?string` parameter under `declare(strict_types=1)`: anything but a string or null is a fatal TypeError in PHP.
fn opt_str(v: Option<&Value>) -> R<Option<&str>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        _ => Err(NeedsPhp),
    }
}

/// An RFC 3339 timestamp (`YYYY-MM-DDTHH:MM:SS[.frac](Z|±HH:MM|±HHMM)`, `T` or a space) as Unix seconds (the fraction is
/// dropped, as `strtotime` drops it). `Err` for any other form.
fn parse_iso(s: &str) -> R<i64> {
    let b = s.as_bytes();
    let digits = |r: std::ops::Range<usize>| -> R<i64> {
        let part = b.get(r).ok_or(NeedsPhp)?;
        if part.is_empty() || !part.iter().all(u8::is_ascii_digit) {
            return Err(NeedsPhp);
        }
        std::str::from_utf8(part).map_err(|_| NeedsPhp)?.parse().map_err(|_| NeedsPhp)
    };
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || !(b[10] == b'T' || b[10] == b't' || b[10] == b' ') || b[13] != b':' || b[16] != b':' {
        return Err(NeedsPhp);
    }
    let (y, mo, d, h, mi, se) = (digits(0..4)?, digits(5..7)?, digits(8..10)?, digits(11..13)?, digits(14..16)?, digits(17..19)?);
    let mut i = 19;
    if b.get(i) == Some(&b'.') {
        i += 1;
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == start || i - start > 9 {
            return Err(NeedsPhp);
        }
    }
    let rest = &s[i..];
    let offset = match rest {
        "Z" | "z" => 0,
        _ => {
            let rb = rest.as_bytes();
            let sign = match rb.first() {
                Some(b'+') => 1,
                Some(b'-') => -1,
                _ => return Err(NeedsPhp),
            };
            let (oh, om) = match rb.len() {
                6 if rb[3] == b':' => (digits(i + 1..i + 3)?, digits(i + 4..i + 6)?),
                5 => (digits(i + 1..i + 3)?, digits(i + 3..i + 5)?),
                _ => return Err(NeedsPhp),
            };
            if oh > 23 || om > 59 {
                return Err(NeedsPhp);
            }
            sign * (oh * 3600 + om * 60)
        }
    };
    if !(1..=12).contains(&mo) || d < 1 || h > 23 || mi > 59 || se > 59 {
        return Err(NeedsPhp);
    }
    let date = NaiveDate::from_ymd_opt(y as i32, mo as u32, d as u32).ok_or(NeedsPhp)?;
    let days = date.num_days_from_ce() as i64 - 719_163; // 1970-01-01
    Ok(days * 86400 + h * 3600 + mi * 60 + se - offset)
}

/// `adminStatsTime($iso)`.
pub fn stats_time(v: Option<&Value>) -> R<Option<i64>> {
    match opt_str(v)? {
        None | Some("") => Ok(None),
        Some(s) => parse_iso(s).map(Some),
    }
}

/// `Y-m-d` of a Unix time in America/Santo_Domingo (`adminStatsTimezone()`).
pub fn day_of(t: i64) -> String {
    let tz = chrono_tz::America::Santo_Domingo;
    match tz.timestamp_opt(t, 0).single() {
        Some(dt) => format!("{:04}-{:02}-{:02}", dt.year(), dt.month(), dt.day()),
        None => String::new(),
    }
}

/// `adminStatsDay($iso, $tz)`.
fn stats_day(v: Option<&Value>) -> R<Option<String>> {
    Ok(stats_time(v)?.map(day_of))
}

/// `!empty($u['email_confirmed_at']) || !empty($u['confirmed_at'])`.
fn confirmed(u: &Value) -> bool {
    !phpjson::empty(phpjson::get(u, "email_confirmed_at")) || !phpjson::empty(phpjson::get(u, "confirmed_at"))
}

/// The account's sign-in provider (lower case), `email` when unknown.
fn provider(u: &Value) -> String {
    match at(Some(u), "app_metadata").and_then(|m| phpjson::get(m, "provider")) {
        Some(Value::String(p)) if !p.is_empty() => p.to_ascii_lowercase(),
        _ => "email".into(),
    }
}

/// `adminAccountsValidId($id)`.
pub fn valid_id(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::String(s)) if valid_id_str(s))
}

pub fn valid_id_str(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { *c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(c) })
}

/// `accountProFromUser($user, $now)`.
pub fn pro_from_user(u: &Value, now: i64) -> R<Value> {
    let pro = at(at(Some(u), "app_metadata"), "hashcod_pro");
    let Some(pro) = pro.filter(|p| phpjson::is_array(p)) else { return Ok(Value::Null) };
    let plan = phpjson::get(pro, "plan");
    if plan == Some(&json!("guest")) {
        return Ok(Value::Null);
    }
    let Some(until) = int_of(phpjson::get(pro, "until")) else { return Ok(Value::Null) };
    if until <= now {
        return Ok(Value::Null);
    }
    let plan = match plan {
        Some(Value::String(p)) => {
            let cut = &p.as_bytes()[..p.len().min(16)];
            String::from_utf8(cut.to_vec()).map_err(|_| NeedsPhp)?
        }
        _ => "custom".into(),
    };
    Ok(json!({"until": until, "plan": plan}))
}

/// `accountAddonsFromUser($user, $now)` as `{key: until}`.
pub fn addons_from_user(u: &Value, now: i64) -> Map<String, Value> {
    let raw = at(at(Some(u), "app_metadata"), "hashcod_addons");
    let mut out = Map::new();
    if let Some(raw) = raw.filter(|r| phpjson::is_array(r)) {
        for key in super::platform_access::ADDONS {
            let until = at(phpjson::get(raw, key), "until");
            if let Some(t) = int_of(until).filter(|t| *t > now) {
                out.insert(key.into(), json!(t));
            }
        }
    }
    out
}

/* ---------------------------------------------------------------- aggregates ---------------------------------------------------------------- */

const STATS_DAYS: i64 = 90;

/// `adminUserStatsFromUsers($users, $now, $truncated)`.
pub fn user_stats(users: &[Value], now: i64, truncated: bool) -> R<Value> {
    let today = NaiveDate::parse_from_str(&day_of(now), "%Y-%m-%d").map_err(|_| NeedsPhp)?;
    let day_keys: Vec<String> = (0..STATS_DAYS).rev().map(|i| (today - chrono::Duration::days(i)).format("%Y-%m-%d").to_string()).collect();
    let mut per_day: Vec<i64> = vec![0; day_keys.len()];
    let first = day_keys[0].clone();
    let last_key = day_keys[day_keys.len() - 1].clone();
    let mut before = 0i64;
    let (mut total, mut conf, mut active7, mut active30, mut banned) = (0i64, 0i64, 0i64, 0i64, 0i64);
    let mut providers: Vec<(String, i64)> = Vec::new();
    let (mut n_today, mut d7, mut d30, mut prev7, mut prev30) = (0i64, 0i64, 0i64, 0i64, 0i64);
    for u in users {
        if !phpjson::is_array(u) || !phpjson::empty(phpjson::get(u, "deleted_at")) {
            continue;
        }
        total += 1;
        let created = stats_time(phpjson::get(u, "created_at"))?;
        let day = stats_day(phpjson::get(u, "created_at"))?;
        if let Some(day) = &day {
            if *day < first {
                before += 1;
            } else if let Some(i) = day_keys.iter().position(|k| k == day) {
                per_day[i] += 1;
            }
        }
        if let Some(c) = created {
            let age = now - c;
            if day.as_deref() == Some(last_key.as_str()) {
                n_today += 1;
            }
            if age >= 0 && age < 7 * 86400 {
                d7 += 1;
            } else if age >= 7 * 86400 && age < 14 * 86400 {
                prev7 += 1;
            }
            if age >= 0 && age < 30 * 86400 {
                d30 += 1;
            } else if age >= 30 * 86400 && age < 60 * 86400 {
                prev30 += 1;
            }
        }
        if confirmed(u) {
            conf += 1;
        }
        if let Some(last) = stats_time(phpjson::get(u, "last_sign_in_at"))? {
            if now - last < 7 * 86400 {
                active7 += 1;
            }
            if now - last < 30 * 86400 {
                active30 += 1;
            }
        }
        if stats_time(phpjson::get(u, "banned_until"))?.is_some_and(|t| t > now) {
            banned += 1;
        }
        let p = provider(u);
        match providers.iter_mut().find(|(k, _)| *k == p) {
            Some(e) => e.1 += 1,
            None => providers.push((p, 1)),
        }
    }
    let mut daily = Vec::new();
    let mut running = before;
    for (date, n) in day_keys.iter().zip(&per_day) {
        running += n;
        daily.push(json!({"date": date, "new": n, "total": running}));
    }
    // arsort(): by count, highest first; PHP 8's sort is stable.
    providers.sort_by(|a, b| b.1.cmp(&a.1));
    let mut pmap = Map::new();
    for (k, n) in providers {
        pmap.insert(k, json!(n));
    }
    Ok(json!({
        "ok": true, "source": "supabase", "generatedAt": now, "truncated": truncated, "total": total,
        "new": {"today": n_today, "d7": d7, "d30": d30, "prev7": prev7, "prev30": prev30},
        "confirmed": conf, "active7": active7, "active30": active30, "banned": banned, "providers": Value::Object(pmap), "daily": daily,
    }))
}

/// `adminAccountsFromUsers($users, $now)`: newest account first.
pub fn accounts_from_users(users: &[Value], now: i64) -> R<Vec<Value>> {
    let mut rows: Vec<(i64, Value)> = Vec::new();
    for u in users {
        if !phpjson::is_array(u) || !phpjson::empty(phpjson::get(u, "deleted_at")) || !valid_id(phpjson::get(u, "id")) {
            continue;
        }
        let until = stats_time(phpjson::get(u, "banned_until"))?;
        let created = stats_time(phpjson::get(u, "created_at"))?.unwrap_or(0);
        let email = match phpjson::get(u, "email") {
            Some(Value::String(s)) => s.clone(),
            _ => String::new(),
        };
        let row = json!({
            "id": phpjson::get(u, "id").cloned().unwrap_or(Value::Null),
            "email": email,
            "provider": provider(u),
            "createdAt": created,
            "lastSignIn": stats_time(phpjson::get(u, "last_sign_in_at"))?,
            "confirmed": confirmed(u),
            "banned": until.is_some_and(|t| t > now),
            "pro": pro_from_user(u, now)?,
            "addons": object_or_marker(addons_from_user(u, now)),
        });
        rows.push((created, row));
    }
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(rows.into_iter().map(|(_, r)| r).collect())
}

/// `(object)$array`: an empty one is written `{}`, which a PHP array never is; it is held as a marker until
/// `encode_accounts` writes it.
const EMPTY_OBJECT: &str = "\u{0}hashcod-empty-object\u{0}";

fn object_or_marker(m: Map<String, Value>) -> Value {
    if m.is_empty() { Value::String(EMPTY_OBJECT.into()) } else { Value::Object(m) }
}

/// `json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)` of `accounts_list`'s answer.
pub fn encode_accounts(out: &Value) -> Vec<u8> {
    let marker = String::from_utf8(phpjson::encode(&json!(EMPTY_OBJECT), phpjson::UNICODE_SLASHES)).unwrap_or_default();
    String::from_utf8_lossy(&phpjson::encode(out, phpjson::UNICODE_SLASHES)).replace(&marker, "{}").into_bytes()
}

/// `adminAccountsList()` given what `adminStatsFetchUsers()` returned.
pub fn accounts_list(fetched: Option<(Vec<Value>, bool)>, now: i64) -> R<Value> {
    let Some((users, truncated)) = fetched else {
        return Ok(json!({"ok": false, "code": "unavailable", "error": "No se pudieron leer las cuentas. Revisa la conexión con Supabase y la clave de servicio."}));
    };
    // The marker for `{}` must not be confused with text an account holds.
    if users.iter().any(|u| u.to_string().contains("hashcod-empty-object")) {
        return Err(NeedsPhp);
    }
    let rows = accounts_from_users(&users, now)?;
    let total = rows.len();
    Ok(json!({
        "ok": true, "total": total, "truncated": truncated || total > 2000, "accounts": rows.into_iter().take(2000).collect::<Vec<_>>(),
        "passwords": "No se pueden mostrar: la plataforma guarda solo un hash.",
    }))
}

/// `adminSessionsEntries($meta)`.
fn session_entries(meta: Option<&Value>) -> Vec<(i64, &'static str)> {
    let t = at(at(meta, "hashcod_logins"), "t");
    let mut out = Vec::new();
    if let Some(t) = t.filter(|t| phpjson::is_array(t)) {
        for e in phpjson::values(t) {
            if !phpjson::is_array(e) {
                continue;
            }
            let Some(when) = int_of(phpjson::get(e, "0")).filter(|w| *w > 0) else { continue };
            match phpjson::get(e, "1") {
                Some(Value::String(m)) if m == "e" => out.push((when, "email")),
                Some(Value::String(m)) if m == "g" => out.push((when, "github")),
                _ => {}
            }
        }
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out
}

/// `adminSessionsReport()` given what `adminStatsFetchUsers()` returned.
pub fn sessions_report(fetched: Option<(Vec<Value>, bool)>, now: i64) -> R<Value> {
    let Some((users, truncated)) = fetched else {
        return Ok(json!({"ok": false, "code": "unavailable", "error": "No se pudieron leer las cuentas. Revisa la conexión con Supabase y la clave de servicio."}));
    };
    let today = day_of(now);
    let mut accounts: Vec<(i64, Value)> = Vec::new();
    let mut feed: Vec<(i64, Value)> = Vec::new();
    let (mut s_today, mut s7, mut s30, mut recorded, mut entered7, mut tracked) = (0i64, 0i64, 0i64, 0i64, 0i64, 0i64);
    let mut since: Option<i64> = None;
    for u in &users {
        if !phpjson::is_array(u) || !phpjson::empty(phpjson::get(u, "deleted_at")) {
            continue;
        }
        let Some(Value::String(email)) = phpjson::get(u, "email") else { continue };
        let meta = at(Some(u), "app_metadata");
        let entries = session_entries(meta);
        let count = int_of(at(at(meta, "hashcod_logins"), "n")).filter(|n| *n > 0).unwrap_or(0);
        let last = stats_time(phpjson::get(u, "last_sign_in_at"))?;
        let latest = entries.first().map(|e| e.0);
        if count > 0 {
            tracked += 1;
            recorded = recorded.checked_add(count).ok_or(NeedsPhp)?;
        }
        let mut touched7 = false;
        for (when, method) in &entries {
            if now - when < 7 * 86400 {
                s7 += 1;
                touched7 = true;
            }
            if now - when < 30 * 86400 {
                s30 += 1;
            }
            if day_of(*when) == today {
                s_today += 1;
            }
            since = Some(since.map_or(*when, |s| s.min(*when)));
            feed.push((*when, json!({"at": when, "email": email, "method": method})));
        }
        if touched7 {
            entered7 += 1;
        }
        let last_sign_in = latest.unwrap_or(0).max(last.unwrap_or(0));
        let recent: Vec<Value> = entries.iter().take(10).map(|(w, m)| json!({"at": w, "method": m})).collect();
        accounts.push((
            last_sign_in,
            json!({
                "email": email, "provider": provider(u), "count": count, "lastSignIn": if last_sign_in == 0 { Value::Null } else { json!(last_sign_in) },
                "recorded": count > 0, "recent": recent,
            }),
        ));
    }
    accounts.sort_by(|a, b| b.0.cmp(&a.0));
    feed.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(json!({
        "ok": true, "generatedAt": now, "trackingSince": since,
        "summary": {"today": s_today, "d7": s7, "d30": s30, "recorded": recorded, "accountsEntered7": entered7, "accountsTracked": tracked},
        "accounts": accounts.into_iter().map(|(_, a)| a).collect::<Vec<_>>(),
        "feed": feed.into_iter().take(100).map(|(_, f)| f).collect::<Vec<_>>(),
        "truncated": truncated,
    }))
}

/* ---------------------------------------------------------------- the statistics cache ---------------------------------------------------------------- */

/// `adminStatsCacheKey()`.
pub fn stats_cache_key(url: &str) -> String {
    format!("admin_user_stats_v1_{}", &super::gates::sha256_hex(url.as_bytes())[..12])
}

/// `l8CacheSet($key, $value, $ttl)` where PHP keeps its cache in files (no APCu, no Redis): the shard file, written to
/// a temporary name and renamed, mode 0600. (Where PHP has APCu the file is never read by PHP.)
pub fn l8_cache_file_set(ctx: &Ctx, key: &str, value: &Value, ttl: i64) {
    let dir = std::env::var("HASHCOD_CACHE_DIR").ok().filter(|v| !v.is_empty()).map(std::path::PathBuf::from).unwrap_or_else(|| ctx.env.app_dir.join("data_storage/cache/shards"));
    super::state_files::mkdir_0700(&dir);
    let hash = super::gates::sha256_hex(format!("l8:{key}").as_bytes());
    let shard = dir.join(&hash[0..2]).join(&hash[2..4]);
    super::state_files::mkdir_0700(&shard);
    let path = shard.join(format!("c_{}.json", &hash[4..32]));
    let now = super::auth::now();
    let exp = if ttl > 0 { now + ttl } else { 0 };
    let mut data = Map::new();
    data.insert("key".into(), json!(key));
    data.insert("val".into(), value.clone());
    data.insert("exp".into(), json!(exp));
    data.insert("saved_at".into(), json!(now));
    let body = phpjson::encode(&Value::Object(data), phpjson::UNICODE_SLASHES);
    let mut rnd = [0u8; 6];
    let _ = getrandom::getrandom(&mut rnd);
    let tmp = std::path::PathBuf::from(format!("{}.{}.tmp", path.display(), rnd.iter().map(|b| format!("{b:02x}")).collect::<String>()));
    if std::fs::write(&tmp, body).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
        super::state_files::chmod(&path, 0o600);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso() {
        assert_eq!(parse_iso("1970-01-01T00:00:00Z").unwrap(), 0);
        assert_eq!(parse_iso("2024-05-01T12:34:56.789012Z").unwrap(), 1_714_566_896);
        assert_eq!(parse_iso("2024-05-01T12:34:56+02:00").unwrap(), 1_714_566_896 - 7200);
        assert!(parse_iso("yesterday").is_err());
        assert_eq!(day_of(1_714_521_600), "2024-04-30"); // 00:00 UTC is 20:00 the day before in Santo Domingo
    }

    #[test]
    fn ids() {
        assert!(valid_id_str("0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b"));
        assert!(!valid_id_str("0B6F1C2E-3A4D-4E5F-8A9B-0C1D2E3F4A5B"));
    }

    #[test]
    fn pro() {
        let u = json!({"app_metadata": {"hashcod_pro": {"until": 200, "plan": "monthly"}}});
        assert_eq!(pro_from_user(&u, 100).unwrap(), json!({"until": 200, "plan": "monthly"}));
        assert_eq!(pro_from_user(&u, 300).unwrap(), Value::Null);
        assert_eq!(pro_from_user(&json!({"app_metadata": "x"}), 1).unwrap(), Value::Null);
    }
}
