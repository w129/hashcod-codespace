//! The account service calls of platform-auth-lib.php (Supabase Auth, "GoTrue"): `hashcodAuthConfig`,
//! `hashcodAuthRequest`, `hashcodAuthAdmin`, `hashcodAuthPatchMeta`, `hashcodAuthRecordLogin`, and the pure helpers
//! that read a GoTrue user (`hashcodAuthGuestUntil`, `hashcodAuthFields`, `hashcodAuthRental`), plus
//! `sessionAlertNote` (platform-session-alert-lib.php) and `policyConsentOnLogin` (policy-consent-lib.php).
//!
//! Each call is PHP's curl call: the same method, URL (`<url>/auth/v1[/admin]<path>`), headers (`apikey`,
//! `Authorization: Bearer`, `Content-Type` and `Accept` JSON), body (`json_encode($body, JSON_UNESCAPED_SLASHES)`),
//! a 3 s connect timeout and the given total timeout, no redirects, at most 1 MiB of answer (curl's
//! `CURLOPT_MAXFILESIZE`: past it the call fails, status 0). The answer is `{status, data}` where `data` is the decoded
//! JSON when it is a PHP array, as PHP returns it; a failed call is status 0, data null.
//!
//! Settings are read before anything is counted (`Gotrue::read`), so a setting only PHP can read hands the request to
//! PHP first.
//!
//! Not reproduced: PHP also memoizes in its per-process cache (APCu in production) that a session it just started is
//! valid (`hashcodAuthStartRaw`) and that an account accepted the policy (`policyConsentOnLogin`); the Rust side does
//! not write PHP's cache, so PHP's next check of that session or account asks GoTrue instead of reading the memo, and
//! gets the answer the memo would have held.

use std::collections::HashMap;
use std::io::Write;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use hyper::body::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{Method, Request};
use hyper_rustls::HttpsConnector;
use hyper_util::client::legacy::{connect::HttpConnector, Client};
use hyper_util::rt::TokioExecutor;
use serde_json::{json, Map, Value};

use super::env::php_trim;
use super::phpjson;
use super::platform_access as pa;
use super::{auth, Ctx, Step};
use crate::step;

type HttpsClient = Client<HttpsConnector<HttpConnector>, Full<Bytes>>;

/// One client per connect timeout (curl's `CURLOPT_CONNECTTIMEOUT` differs between the services).
fn client(connect_secs: u64) -> HttpsClient {
    static CLIENTS: OnceLock<Mutex<HashMap<u64, HttpsClient>>> = OnceLock::new();
    let map = CLIENTS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut map = map.lock().unwrap_or_else(|e| e.into_inner());
    map.entry(connect_secs)
        .or_insert_with(|| {
            let mut http = HttpConnector::new();
            http.enforce_http(false);
            http.set_nodelay(true);
            http.set_connect_timeout(Some(Duration::from_secs(connect_secs)));
            #[allow(deprecated)]
            let provider = rustls::crypto::ring::default_provider();
            let https = hyper_rustls::HttpsConnectorBuilder::new()
                .with_provider_and_webpki_roots(provider)
                .expect("ring supports the default TLS versions")
                .https_or_http()
                .enable_http1()
                .wrap_connector(http);
            Client::builder(TokioExecutor::new()).pool_idle_timeout(Duration::from_secs(30)).build(https)
        })
        .clone()
}

/// One HTTP(S) request as curl makes it without following redirects: `(status, body)`, or `None` where curl fails (no
/// connection, the total timeout, an answer over `max` bytes).
pub async fn send(method: Method, url: &str, headers: &[(&str, String)], body: Option<Vec<u8>>, connect_secs: u64, total_secs: u64, max: usize) -> Option<(u16, Vec<u8>)> {
    let mut req = Request::builder().method(method).uri(url);
    for (n, v) in headers {
        req = req.header(*n, v.as_str());
    }
    let req = req.body(Full::new(Bytes::from(body.unwrap_or_default()))).ok()?;
    let c = client(connect_secs);
    let call = async move {
        let resp = c.request(req).await.ok()?;
        let status = resp.status().as_u16();
        let mut body = resp.into_body();
        let mut out = Vec::new();
        while let Some(frame) = body.frame().await {
            let frame = frame.ok()?;
            if let Some(data) = frame.data_ref() {
                out.extend_from_slice(data);
                if out.len() > max {
                    return None;
                }
            }
        }
        Some((status, out))
    };
    tokio::time::timeout(Duration::from_secs(total_secs), call).await.ok().flatten()
}

/// The account service settings PHP reads, read once.
#[derive(Debug, Clone)]
pub struct Gotrue {
    /// `hashcodAuthConfig()['url']` (no trailing slash).
    pub url: String,
    /// The publishable key (`hashcodAuthConfig()['key']`).
    pub key: String,
    /// `hashcodAuthAdminKey()`.
    pub admin_key: String,
}

/// `trim(secretGet($name, envValue($name)))`; `Php` where the secret lives in a store only PHP reads.
fn setting(ctx: &Ctx, name: &str) -> Step<String> {
    match ctx.env.secret(name) {
        Ok(v) => Step::Go(php_trim(&v).to_string()),
        Err(_) => Step::Php,
    }
}

impl Gotrue {
    /// `hashcodAuthConfig()` and `hashcodAuthAdminKey()`.
    pub fn read(ctx: &Ctx) -> Step<Gotrue> {
        let mut url = step!(setting(ctx, "HASHCOD_AUTH_SUPABASE_URL"));
        if url.is_empty() {
            url = step!(setting(ctx, "SUPABASE_URL"));
        }
        let url = url.trim_end_matches('/').to_string();
        let mut key = step!(setting(ctx, "HASHCOD_AUTH_SUPABASE_KEY"));
        if key.is_empty() {
            key = step!(setting(ctx, "SUPABASE_PUBLISHABLE_KEY"));
        }
        if key.is_empty() {
            key = step!(setting(ctx, "SUPABASE_ANON_KEY"));
        }
        let admin_key = step!(pa::admin_key(ctx));
        Step::Go(Gotrue { url, key, admin_key })
    }

    async fn call(&self, key: &str, prefix: &str, method: &str, path: &str, body: Option<&Value>, timeout: u64) -> Answer {
        if self.url.is_empty() || key.is_empty() {
            return Answer::failed();
        }
        let Ok(m) = Method::from_bytes(method.as_bytes()) else { return Answer::failed() };
        let headers = [
            ("apikey", key.to_string()),
            ("Authorization", format!("Bearer {key}")),
            ("Content-Type", "application/json".to_string()),
            ("Accept", "application/json".to_string()),
        ];
        let body = body.map(|b| phpjson::encode(b, phpjson::SLASHES));
        let url = format!("{}{prefix}{path}", self.url);
        match send(m, &url, &headers, body, 3, timeout, 1_048_576).await {
            None => Answer::failed(),
            Some((status, raw)) => Answer { status, data: decode_array(&raw) },
        }
    }

    /// `hashcodAuthRequest($method, $path, $body, $timeout)` (publishable key).
    pub async fn request(&self, method: &str, path: &str, body: Option<&Value>, timeout: u64) -> Answer {
        self.call(&self.key, "/auth/v1", method, path, body, timeout).await
    }

    /// `hashcodAuthAdmin($method, $path, $body, $timeout)` (service key).
    pub async fn admin(&self, method: &str, path: &str, body: Option<&Value>, timeout: u64) -> Answer {
        self.call(&self.admin_key, "/auth/v1/admin", method, path, body, timeout).await
    }

    /// `hashcodAuthPatchMeta($uid, $patch)`: reads the account, changes only the keys in `patch` of its
    /// `app_metadata` (`array_merge`), writes it back.
    pub async fn patch_meta(&self, uid: &str, patch: &Map<String, Value>) -> Answer {
        let path = format!("/users/{}", auth::raw_url_encode(uid));
        let cur = self.admin("GET", &path, None, 5).await;
        let Some(data) = cur.data.as_ref().filter(|_| cur.status == 200) else {
            return Answer { status: if cur.status == 0 { 502 } else { cur.status }, data: None };
        };
        let meta = php_array(phpjson::get(data, "app_metadata"));
        let merged = array_merge(&meta, patch);
        self.admin("PUT", &path, Some(&json!({"app_metadata": Value::Object(merged)})), 5).await
    }

    /// `hashcodAuthRecordLogin($uid, $method)`: the account's sign-in counter and its last 30 sign-ins, best effort.
    pub async fn record_login(&self, uid: &str, method: &str, now: i64) {
        if self.admin_key.is_empty() || !["e", "g"].contains(&method) {
            return;
        }
        let path = format!("/users/{}", auth::raw_url_encode(uid));
        let cur = self.admin("GET", &path, None, 3).await;
        let Some(data) = cur.data.as_ref().filter(|_| cur.status == 200) else { return };
        let mut meta = php_array(phpjson::get(data, "app_metadata"));
        let old = php_array(meta.get("hashcod_logins").filter(|v| phpjson::is_array(v)));
        let mut times: Vec<Value> = match old.get("t").filter(|v| phpjson::is_array(v)) {
            Some(t) => phpjson::values(t)
                .into_iter()
                .filter(|e| {
                    phpjson::is_array(e)
                        && phpjson::get(e, "0").is_some_and(|v| v.as_i64().is_some())
                        && matches!(phpjson::get(e, "1"), Some(Value::String(s)) if s == "e" || s == "g")
                })
                .cloned()
                .collect(),
            None => Vec::new(),
        };
        times.push(json!([now, method]));
        let n = old.get("n").and_then(Value::as_i64).unwrap_or(0).saturating_add(1);
        let keep = times.split_off(times.len().saturating_sub(30));
        meta.insert("hashcod_logins".into(), json!({"n": n, "t": keep}));
        self.admin("PUT", &path, Some(&json!({"app_metadata": Value::Object(meta)})), 3).await;
    }
}

/// What a GoTrue call returned (`['status' => int, 'data' => array|null]`).
#[derive(Debug, Clone, PartialEq)]
pub struct Answer {
    /// 0 when the service could not be reached.
    pub status: u16,
    pub data: Option<Value>,
}

impl Answer {
    fn failed() -> Answer {
        Answer { status: 0, data: None }
    }

    /// `$r['data'][$a][$b]…` (`null` coalescing).
    pub fn get(&self, keys: &[&str]) -> Option<&Value> {
        let mut v = self.data.as_ref()?;
        for k in keys {
            v = phpjson::get(v, k)?;
        }
        Some(v)
    }
}

/// `json_decode($raw, true)` kept only when it is a PHP array. Where serde cannot say what PHP would hold (nesting past
/// serde's limit, numbers out of range) the answer reads as not an array; GoTrue never answers that way.
fn decode_array(raw: &[u8]) -> Option<Value> {
    phpjson::decode(raw).ok().flatten().filter(phpjson::is_array)
}

/// A decoded PHP array as an ordered map (a JSON list keyed `"0"`, `"1"`…), empty for anything else.
pub fn php_array(v: Option<&Value>) -> Map<String, Value> {
    match v {
        Some(Value::Object(m)) => m.clone(),
        Some(Value::Array(a)) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        _ => Map::new(),
    }
}

/// A key PHP holds as an integer (`"5"`, `"-3"`, not `"05"` or `"+1"`).
fn int_key(k: &str) -> bool {
    let digits = k.strip_prefix('-').unwrap_or(k);
    !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) && (digits == "0" || !digits.starts_with('0')) && k != "-0" && k.parse::<i64>().is_ok()
}

/// `array_merge($a, $b)`: string keys of `b` replace those of `a` in place or are appended; integer keys of both are
/// renumbered from 0 in order.
pub fn array_merge(a: &Map<String, Value>, b: &Map<String, Value>) -> Map<String, Value> {
    let mut out = Map::new();
    let mut next = 0usize;
    for (k, v) in a.iter().chain(b.iter()) {
        if int_key(k) {
            out.insert(next.to_string(), v.clone());
            next += 1;
        } else {
            out.insert(k.clone(), v.clone());
        }
    }
    out
}

/// `/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D`.
pub fn is_uuid_lower(v: &str) -> bool {
    let b = v.as_bytes();
    b.len() == 36 && b.iter().enumerate().all(|(i, &c)| if [8, 13, 18, 23].contains(&i) { c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(&c) })
}

/// `hashcodAuthGuestUntil($user)`: the trusted 72-hour window, 0 for a normal account.
pub fn guest_until(user: &Value) -> i64 {
    let Some(guest) = phpjson::get(user, "app_metadata").and_then(|m| phpjson::get(m, "hashcod_guest")).filter(|g| phpjson::is_array(g)) else { return 0 };
    let (Some(issued), Some(until)) = (phpjson::get(guest, "issuedAt").and_then(Value::as_i64), phpjson::get(guest, "until").and_then(Value::as_i64)) else { return 0 };
    if issued.checked_add(3 * 86400) != Some(until) {
        return 0;
    }
    until
}

/// What `hashcodAuthFields($user)` keeps for the session.
#[derive(Debug, Clone, PartialEq)]
pub struct Fields {
    pub ca: i64,
    pub ep: i64,
    pub guest_until: i64,
    /// `hashcodAuthRental($user)`, as the array the cookie carries.
    pub rental: Option<Value>,
}

/// `strtotime($s)` for the timestamps GoTrue writes (RFC 3339, with or without fractional seconds); `None` for
/// anything else (PHP reads more forms, which GoTrue does not write).
fn strtotime(s: &str) -> Option<i64> {
    if let Ok(d) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(d.timestamp());
    }
    chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.f").ok().map(|d| d.and_utc().timestamp())
}

/// `hashcodAuthFields($user)`.
pub fn fields(user: &Value) -> Fields {
    let meta = phpjson::get(user, "app_metadata");
    let is_guest = meta.and_then(|m| phpjson::get(m, "hashcod_guest")).is_some();
    let created = match phpjson::get(user, "created_at") {
        Some(Value::String(s)) => strtotime(s),
        _ => None,
    };
    let ep = meta.and_then(|m| phpjson::get(m, "hashcod_epoch")).and_then(Value::as_i64).unwrap_or(0);
    let rental = auth::rental_from_value(meta.and_then(|m| phpjson::get(m, "hashcod_rental")))
        .map(|r| json!({"plan": r.plan, "hours": r.hours, "startedAt": r.started_at, "expiresAt": r.expires_at}));
    Fields { ca: if is_guest { 0 } else { created.unwrap_or(0) }, ep, guest_until: guest_until(user), rental }
}

/// `hashcodAuthStartRaw(...)`: the signed session cookie (7 days, or up to the end of a guest window).
#[allow(clippy::too_many_arguments)]
pub fn start_raw(ctx: &mut Ctx, secret: &crate::seal::Secret, host: &str, uid: &str, email: &str, f: &Fields, now: i64) -> Step<()> {
    const TTL: i64 = 7 * 86400;
    let exp = if f.guest_until > 0 { (now + TTL).min(f.guest_until) } else { now + TTL };
    let mut payload = json!({"kind": "auth-v1", "host": host, "uid": uid, "email": email, "exp": exp, "ca": f.ca, "ep": f.ep, "guestUntil": f.guest_until});
    if let Some(r) = &f.rental {
        payload["rental"] = r.clone();
    }
    let sealed = step!(pa::seal_php(secret, &payload));
    auth::set_cookie(ctx, auth::AUTH_COOKIE, &sealed, exp);
    Step::Go(())
}

/// `sessionAlertNote($uid)` where the marker is a file (callers hand the request to PHP first when the shared Redis
/// state is configured): `data_storage/platform-session-alert/<uid>.txt`, written under an exclusive lock.
pub fn session_alert_note(ctx: &Ctx, uid: &str, now: i64) {
    let dir = ctx.env.app_dir.join("data_storage/platform-session-alert");
    super::state_files::mkdir_0700(&dir);
    super::state_files::chmod(&dir, 0o700);
    let _ = put_locked(&dir.join(format!("{uid}.txt")), now.to_string().as_bytes());
}

/// `file_put_contents($path, $data, LOCK_EX)`: open (create, keep), lock, truncate, write.
pub fn put_locked(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(path)?;
    f.lock()?;
    f.set_len(0)?;
    f.write_all(data)?;
    let _ = f.unlock();
    Ok(())
}

/// `policyConsentFromUser($user)`: the account's acceptance of the current policy version.
pub fn consent_from_user(user: &Value, version: &str) -> Option<(String, i64)> {
    let r = phpjson::get(user, "app_metadata").and_then(|m| phpjson::get(m, "hashcod_policy_consent")).filter(|r| phpjson::is_array(r))?;
    if phpjson::get(r, "version").and_then(Value::as_str) != Some(version) {
        return None;
    }
    let receipt = phpjson::get(r, "receipt").and_then(Value::as_str).filter(|v| pa::is_receipt(v))?;
    let at = phpjson::get(r, "acceptedAt").and_then(Value::as_i64)?;
    Some((receipt.to_string(), at))
}

/// `policyConsentOnLogin($uid, $user)` for a request that passed `policyConsentGuard()` (so this browser's acceptance
/// is `here`): an account that already accepted needs nothing more here (PHP only memoizes it); otherwise this
/// browser's acceptance is written into the account (`policyConsentSaveToAccount`, service key only). `policy_sha` is
/// `hashcodPlatformPoliciesSha256()`, needed only with a service key.
pub async fn consent_on_login(g: &Gotrue, uid: &str, user: &Value, version: &str, here: &pa::Consent, policy_sha: Option<&str>) {
    if consent_from_user(user, version).is_some() || g.admin_key.is_empty() {
        return;
    }
    let Some(sha) = policy_sha else { return };
    let mut patch = Map::new();
    patch.insert("hashcod_policy_consent".into(), json!({"version": version, "receipt": here.receipt, "acceptedAt": here.accepted_at, "policySha256": sha}));
    g.patch_meta(uid, &patch).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_like_php() {
        let a: Map<String, Value> = serde_json::from_str(r#"{"x":1,"5":"a","providers":["email"],"y":2}"#).unwrap();
        let b: Map<String, Value> = serde_json::from_str(r#"{"y":3,"z":4,"9":"b"}"#).unwrap();
        let m = array_merge(&a, &b);
        assert_eq!(Value::Object(m).to_string(), r#"{"x":1,"0":"a","providers":["email"],"y":3,"z":4,"1":"b"}"#);
        assert!(int_key("0") && int_key("-3") && !int_key("05") && !int_key("+1") && !int_key("-0") && !int_key(""));
    }

    #[test]
    fn user_fields() {
        let u = json!({"id": "x", "created_at": "2026-01-02T03:04:05.123456Z", "app_metadata": {"hashcod_epoch": 7, "hashcod_rental": {"plan": "5h", "hours": 5, "startedAt": 1, "expiresAt": 2}}});
        let f = fields(&u);
        assert_eq!(f.ca, 1_767_323_045);
        assert_eq!(f.ep, 7);
        assert_eq!(f.guest_until, 0);
        assert!(f.rental.is_some());
        let g = json!({"created_at": "2026-01-02T03:04:05Z", "app_metadata": {"hashcod_guest": {"issuedAt": 100, "until": 259_300}, "hashcod_epoch": 1.5}});
        let f = fields(&g);
        assert_eq!((f.ca, f.ep, f.guest_until), (0, 0, 259_300));
        assert_eq!(guest_until(&json!({"app_metadata": {"hashcod_guest": {"issuedAt": 100, "until": 101}}})), 0);
        assert_eq!(strtotime("2026-01-02T03:04:05+02:00"), Some(1_767_315_845));
    }

    #[test]
    fn consent_on_account() {
        let u = json!({"app_metadata": {"hashcod_policy_consent": {"version": "v1", "receipt": "11111111-2222-3333-4444-555555555555", "acceptedAt": 5}}});
        assert_eq!(consent_from_user(&u, "v1"), Some(("11111111-2222-3333-4444-555555555555".into(), 5)));
        assert_eq!(consent_from_user(&u, "v2"), None);
    }
}
