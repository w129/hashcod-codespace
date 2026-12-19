//! The platform's client for its Supabase edge function, moved from `hashcod-shared-cloud.php`: `hcsEdgeUrl`,
//! `hcsGatewaySecret`, `hcsCall` / `hcsCallOnce`, `hcsForwardResponse` and `hcsBody`.
//!
//! The request the edge receives is the one PHP's curl sent: same URL (`<edge>?action=<rawurlencode(action)>`), method
//! (GET without a body, POST with one), headers (`Accept`, `X-Client-Route`, `X-Forwarded-For`, `X-Hashcod-Gateway` when
//! configured, `Content-Type` with a body), body (`json_encode` with `JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES`,
//! PHP's arrays and floats included), timeouts (8 s to connect, 70 s in all), no redirects followed and no retries: PHP
//! makes one attempt, and any transport failure becomes the same 503 JSON answer. The answers given to the browser
//! (`hcsForwardResponse`, `hcsBody`) are byte for byte PHP's.
//!
//! Three things depend on state only PHP has, and send the request to PHP (`Step::Php`) when they come into play: the
//! account's Pro signature (`accountPro`, unless the caller says who the account is and when its Pro ends), the renewal of
//! an expired edge period (`hcsRenewPeriod`), and the RaaS debt check before a file download (`raasDebtNoDownload`).

#![allow(dead_code)] // used by the shared-cloud routes as they move to Rust

use std::error::Error as StdError;
use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use hmac::{Hmac, Mac};
use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::header::{HeaderValue, CONTENT_TYPE};
use hyper::{Method, Request, Uri};
use hyper_rustls::HttpsConnector;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;
use serde_json::{json, Map, Value};
use sha2::Sha256;

use super::{Ctx, Reply, Step};

/// `HCS_MAX_BODY`.
pub const MAX_BODY: usize = 2_097_152;
/// `HASHCOD_SHARED_CLOUD_EDGE_DEFAULT` (security.php).
pub const EDGE_DEFAULT: &str = "https://azzzmfwoqcbvsfjvmqyz.supabase.co/functions/v1/hashcod-shared-cloud";
/// `CURLOPT_CONNECTTIMEOUT` and `CURLOPT_TIMEOUT` of `hcsCallOnce`.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const TOTAL_TIMEOUT: Duration = Duration::from_secs(70);
const PERIOD_EXPIRED: &str = "Tu plazo ha terminado. Renueva el acceso.";
/// `json_decode` / `json_encode` default depth.
const PHP_JSON_DEPTH: usize = 512;
/// serde_json refuses nesting past 128; deeper documents (that PHP still accepts) are left to PHP.
const SERDE_SAFE_DEPTH: usize = 120;

type HttpsClient = Client<Timed<HttpsConnector<HttpConnector>>, Full<Bytes>>;

/// What one edge call returned, as `hcsCallOnce`'s array: `status`, `type` (curl's `CURLINFO_CONTENT_TYPE`, `''` when
/// absent) and `raw`. PHP keeps no other response header.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EdgeResponse {
    pub status: u16,
    pub content_type: String,
    pub raw: Vec<u8>,
}

/// Who the signed-in account is, for the `accountPro` assertion that `hcsCallOnce` adds to `files.*`, `state`,
/// `state.read` and `tokenization.submit` calls (`hashcodAuthSession()['uid']` or `$GLOBALS['hcsAccountUidOverride']`,
/// and `accountProEnds($uid)`).
#[derive(Debug, Clone, Copy)]
pub enum AccountPro<'a> {
    /// The caller does not know: if the assertion could be needed, the request goes to PHP.
    Unknown,
    /// No signed-in account (PHP's uid is null or empty): no assertion.
    NoAccount,
    /// The account's uid, and `accountProEnds($uid)` (`None` when the account has no Pro).
    Account { uid: &'a str, pro_until: Option<i64> },
}

/// How `hcsForwardResponse`'s `$fileDownload` is set.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Download {
    /// `false`: the edge's JSON answer is decoded and sent again with `hcsJson`.
    No,
    /// `true`, and the caller already ran `raasDebtNoDownload()`, which let the download through.
    DebtCleared,
    /// `true`, and `raasDebtNoDownload()` was not run: a successful download goes to PHP.
    DebtUnchecked,
}

/// A reusable HTTPS client for the edge function (one per process; connections are kept for 30 s).
pub struct Edge {
    client: HttpsClient,
    total_timeout: Duration,
    /// Test overrides of `HASHCOD_SHARED_CLOUD_URL` / `HASHCOD_EDGE_GATEWAY_SECRET` (the process environment is shared
    /// by parallel tests). `None` reads the environment on every call, as PHP's `getenv` does.
    url: Option<String>,
    secret: Option<String>,
}

impl Default for Edge {
    fn default() -> Self {
        Edge::new()
    }
}

impl Edge {
    pub fn new() -> Edge {
        Edge::build(CONNECT_TIMEOUT, TOTAL_TIMEOUT)
    }

    /// A client with this module's TLS setup for other outbound calls (core::supabase_rest), its connect phase (DNS,
    /// TCP, TLS) bounded by `connect_timeout`; the caller bounds the whole exchange.
    pub fn outbound(connect_timeout: Duration) -> Edge {
        Edge::build(connect_timeout, TOTAL_TIMEOUT)
    }

    /// Sends `request` exactly as built (none of the edge call's headers are added).
    pub async fn send(&self, request: Request<Full<Bytes>>) -> Result<hyper::Response<hyper::body::Incoming>, hyper_util::client::legacy::Error> {
        self.client.request(request).await
    }

    fn build(connect_timeout: Duration, total_timeout: Duration) -> Edge {
        let mut http = HttpConnector::new();
        // ring builds anywhere (musl included) without a C toolchain beyond cc; it has no post-quantum key exchange,
        // which rustls flags as deprecated.
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        http.enforce_http(false);
        http.set_nodelay(true);
        let https = hyper_rustls::HttpsConnectorBuilder::new()
            .with_provider_and_webpki_roots(provider)
            .expect("ring supports the default TLS versions")
            .https_or_http()
            .enable_http1()
            .wrap_connector(http);
        let client = Client::builder(TokioExecutor::new())
            .pool_idle_timeout(Duration::from_secs(30))
            .build(Timed { inner: https, timeout: connect_timeout });
        Edge { client, total_timeout, url: None, secret: None }
    }

    fn edge_url(&self) -> String {
        match &self.url {
            Some(v) => edge_url_from(Some(v.clone())),
            None => edge_url(),
        }
    }

    fn gateway_secret(&self) -> String {
        match &self.secret {
            Some(v) => php_trim(v).to_string(),
            None => gateway_secret(),
        }
    }
}

#[cfg(test)]
impl Edge {
    /// An edge client for route tests, pointed at a fake edge without touching the process environment.
    pub(crate) fn with_url(url: &str) -> Edge {
        let mut edge = Edge::new();
        edge.url = Some(url.to_string());
        edge.secret = Some(String::new());
        edge
    }
}

/// Bounds DNS, TCP and TLS together, like `CURLOPT_CONNECTTIMEOUT`.
#[derive(Clone)]
struct Timed<C> {
    inner: C,
    timeout: Duration,
}

impl<C> tower_service::Service<Uri> for Timed<C>
where
    C: tower_service::Service<Uri> + Clone + Send + 'static,
    C::Future: Send + 'static,
    C::Error: Into<Box<dyn StdError + Send + Sync>>,
{
    type Response = C::Response;
    type Error = Box<dyn StdError + Send + Sync>;
    type Future = Pin<Box<dyn Future<Output = Result<C::Response, Self::Error>> + Send>>;

    fn poll_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        self.inner.poll_ready(cx).map_err(Into::into)
    }

    fn call(&mut self, uri: Uri) -> Self::Future {
        let connecting = self.inner.call(uri);
        let timeout = self.timeout;
        Box::pin(async move {
            match tokio::time::timeout(timeout, connecting).await {
                Ok(result) => result.map_err(Into::into),
                Err(_) => Err("connection timed out".into()),
            }
        })
    }
}

/// `hcsEdgeUrl()`.
pub fn edge_url() -> String {
    edge_url_from(std::env::var_os("HASHCOD_SHARED_CLOUD_URL").map(|v| v.to_string_lossy().into_owned()))
}

fn edge_url_from(value: Option<String>) -> String {
    let value = value.map(|v| php_trim(&v).to_string()).filter(|v| !v.is_empty()).unwrap_or_else(|| EDGE_DEFAULT.to_string());
    value.trim_end_matches('/').to_string()
}

/// `hcsGatewaySecret()`: `getenv` only (not `/etc/secrets`), trimmed; empty when not configured.
pub fn gateway_secret() -> String {
    std::env::var_os("HASHCOD_EDGE_GATEWAY_SECRET").map(|v| php_trim(&v.to_string_lossy()).to_string()).unwrap_or_default()
}

fn halt<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    Step::Halt(ctx.out.clone().hcs_json(&json!({"ok": false, "error": error}), status))
}

/// `hcsBody()` over the body the route already read (at most `MAX_BODY + 1` bytes are needed) and its Content-Length.
/// An empty body is PHP's `[]`, returned as an empty object (both encode as `[]`).
pub fn body(ctx: &Ctx) -> Step<Value> {
    let length = ctx.header("content-length").map(|v| php_int(&v)).unwrap_or(0);
    if length > MAX_BODY as i64 || ctx.body.len() > MAX_BODY {
        return halt(ctx, "Request too large.", 413);
    }
    if php_trim_bytes(&ctx.body).is_empty() {
        return Step::Go(Value::Object(Map::new()));
    }
    match php_decode(&ctx.body) {
        Decoded::Array(v) => Step::Go(v),
        Decoded::NotArray | Decoded::Invalid => halt(ctx, "Invalid JSON.", 400),
        Decoded::Unsure => Step::Php,
    }
}

/// `hcsCall($action, $body)`: one call, and PHP's renewal of an expired edge period, which needs PHP's session (a 403
/// «Tu plazo ha terminado» for a non-`period.*` action whose body has a token): then `Step::Php`. That first call was
/// refused by the edge, so PHP repeating it changes nothing.
pub async fn call(edge: &Edge, ctx: &Ctx, client_ip: &str, action: &str, body: Option<&Value>, account: AccountPro<'_>) -> Step<EdgeResponse> {
    let result = crate::step!(call_once(edge, ctx, client_ip, action, body, account).await);
    if result.status == 403 && !action.starts_with("period.") {
        if let Some(Value::String(token)) = body.and_then(|b| b.get("token")) {
            if !token.is_empty() {
                match php_decode(&result.raw) {
                    Decoded::Array(data) if data.get("error") != Some(&Value::String(PERIOD_EXPIRED.into())) => {}
                    Decoded::NotArray | Decoded::Invalid => {}
                    _ => return Step::Php,
                }
            }
        }
    }
    Step::Go(result)
}

/// `hcsCallOnce($action, $body)`. `client_ip` is `securityClientIp()`.
pub async fn call_once(edge: &Edge, ctx: &Ctx, client_ip: &str, action: &str, body: Option<&Value>, account: AccountPro<'_>) -> Step<EdgeResponse> {
    let url = format!("{}?action={}", edge.edge_url(), rawurlencode(action));
    // URLs curl would read differently from hyper (credentials, a fragment, other schemes) stay with PHP.
    let Ok(uri) = url.parse::<Uri>() else { return Step::Php };
    if url.contains('#')
        || !matches!(uri.scheme_str(), Some("http") | Some("https"))
        || uri.authority().map_or(true, |a| a.as_str().contains('@') || a.host().is_empty())
    {
        return Step::Php;
    }

    // Host first and in curl's form (no default port), then curl's custom headers in order.
    let authority = uri.authority().expect("checked above");
    let default_port = if uri.scheme_str() == Some("https") { 443 } else { 80 };
    let host = match authority.port_u16() {
        Some(port) if port != default_port => format!("{}:{port}", authority.host()),
        _ => authority.host().to_string(),
    };
    let mut headers: Vec<(&str, String)> = vec![
        ("Host", host),
        ("Accept", "application/json, application/octet-stream".into()),
        ("X-Client-Route", "hashcod-shared-cloud".into()),
        ("X-Forwarded-For", client_ip.into()),
    ];
    let secret = edge.gateway_secret();
    if !secret.is_empty() {
        headers.push(("X-Hashcod-Gateway", secret));
    }

    let mut payload = None;
    if let Some(body) = body {
        if !body.is_object() && !body.is_array() {
            return Step::Php; // not a PHP array: PHP itself would fail on the type
        }
        let mut body = body.clone();
        if let Value::Object(map) = &mut body {
            map.shift_remove("accountPro");
            if action.starts_with("files.") || ["state", "state.read", "tokenization.submit"].contains(&action) {
                if let Some(pro) = crate::step!(account_pro(ctx, action, map.get("token"), account)) {
                    map.insert("accountPro".into(), pro);
                }
            }
        }
        let Some(encoded) = php_encode(&body) else { return halt(ctx, "Invalid request.", 400) };
        payload = Some(encoded);
        headers.push(("Content-Type", "application/json".into()));
    }

    let method = if payload.is_some() { Method::POST } else { Method::GET };
    let mut request = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        // curl leaves out a custom header whose value is only whitespace.
        if value.trim_start_matches([' ', '\t', '\n', '\x0B', '\x0C', '\r']).is_empty() {
            continue;
        }
        let Ok(value) = HeaderValue::from_str(&value) else { return Step::Php };
        request = request.header(name, value);
    }
    let Ok(request) = request.body(Full::new(Bytes::from(payload.unwrap_or_default()))) else { return Step::Php };

    let exchange = async {
        let response = edge.client.request(request).await.map_err(|_| ())?;
        let status = response.status().as_u16();
        let content_type = response
            .headers()
            .get_all(CONTENT_TYPE)
            .iter()
            .last()
            .map(|v| String::from_utf8_lossy(v.as_bytes()).trim().to_string())
            .unwrap_or_default();
        let raw = response.into_body().collect().await.map_err(|_| ())?.to_bytes().to_vec();
        Ok::<_, ()>(EdgeResponse { status, content_type, raw })
    };
    match tokio::time::timeout(edge.total_timeout, exchange).await {
        Ok(Ok(response)) if (200..600).contains(&response.status) => Step::Go(response),
        // curl got an answer, but with a status PHP refuses: curl_error is empty.
        Ok(Ok(_)) => halt(ctx, "Shared cloud is unavailable.", 503),
        // No answer (refused, reset, timed out, TLS): curl_error is set.
        _ => halt(ctx, "Shared cloud is temporarily unavailable.", 503),
    }
}

/// The `accountPro` assertion: `None` when PHP adds none.
fn account_pro(ctx: &Ctx, action: &str, token: Option<&Value>, account: AccountPro<'_>) -> Step<Option<Value>> {
    if php_empty(token) {
        return Step::Go(None);
    }
    let (uid, until) = match account {
        AccountPro::Unknown => return Step::Php,
        AccountPro::NoAccount => return Step::Go(None),
        AccountPro::Account { uid, pro_until } => (uid, pro_until),
    };
    if uid.is_empty() {
        return Step::Go(None);
    }
    let secret = crate::step!(admin_key(ctx));
    let Some(until) = until.filter(|_| !secret.is_empty()) else { return Step::Go(None) };
    let token = match token {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(true)) => "1".into(),
        Some(Value::Number(n)) if n.is_i64() => n.to_string(),
        _ => return Step::Php, // float or array tokens: PHP's string conversion is not reproduced
    };
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let expires = until.min(now + 60);
    Step::Go(Some(json!({"expires": expires, "signature": pro_signature(&secret, action, &token, expires)})))
}

/// `hash_hmac('sha256', "hashcod-pro-v1|$action|$token|$expires", $secret)`.
fn pro_signature(secret: &str, action: &str, token: &str, expires: i64) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length works");
    mac.update(format!("hashcod-pro-v1|{action}|{token}|{expires}").as_bytes());
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

/// `hashcodAuthAdminKey()` (platform-auth-lib.php).
fn admin_key(ctx: &Ctx) -> Step<String> {
    for name in ["HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"] {
        let Ok(value) = ctx.env.secret(name) else { return Step::Php };
        let value = php_trim(&value);
        if !value.is_empty() {
            return Step::Go(value.to_string());
        }
    }
    Step::Go(String::new())
}

/// `hcsForwardResponse($response, $fileDownload)` on top of the headers PHP sent before (`base`, normally `ctx.out`).
pub fn forward(base: Reply, response: &EdgeResponse, download: Download) -> Step<Reply> {
    let status = response.status;
    if download == Download::No || !(200..300).contains(&status) {
        return match php_decode(&response.raw) {
            Decoded::Array(decoded) => Step::Go(php_hcs_json(base, &decoded, status)),
            Decoded::NotArray | Decoded::Invalid => Step::Go(base.hcs_json(&json!({"ok": false, "error": "Invalid cloud response."}), 503)),
            Decoded::Unsure => Step::Php,
        };
    }
    if download == Download::DebtUnchecked {
        return Step::Php;
    }
    let mut reply = base;
    reply.status = status;
    let content_type = response.content_type.to_ascii_lowercase();
    let mut content_type = if content_type.is_empty() { "application/octet-stream".to_string() } else { content_type };
    // PHP's SAPI appends default_charset (UTF-8) to a text/* Content-Type set with header() that names no charset.
    if content_type.starts_with("text/") && !content_type.contains("charset=") {
        content_type.push_str(";charset=UTF-8");
    }
    reply.header("Content-Type", content_type);
    reply.header("Cache-Control", "no-store");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Content-Length", response.raw.len().to_string());
    reply.body = response.raw.clone();
    Step::Go(reply)
}

/// `hcsJson($payload, $status)` for a payload that holds PHP arrays and floats (`Reply::hcs_json` encodes a `Value`
/// as is). When `json_encode` fails (nesting past 512), PHP echoes `false`: an empty body.
fn php_hcs_json(base: Reply, payload: &Value, status: u16) -> Reply {
    let mut reply = base.hcs_json(&Value::Null, status);
    reply.body = php_encode(payload).unwrap_or_default();
    reply
}

/// `json_decode($raw, true)` as routes read it: `Go(Some(v))` for a PHP array (object or list, numbers as PHP holds them),
/// `Go(None)` where PHP gets a scalar or `null`, `Php` where serde_json cannot say what PHP decodes.
pub fn php_json_decode(raw: &[u8]) -> Step<Option<Value>> {
    match php_decode(raw) {
        Decoded::Array(v) => Step::Go(Some(v)),
        Decoded::NotArray | Decoded::Invalid => Step::Go(None),
        Decoded::Unsure => Step::Php,
    }
}

/// `json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)` of the PHP array `v` stands for (objects with
/// keys 0..n-1 are lists, floats as PHP writes them); `None` where PHP returns `false`.
pub fn php_json_encode(v: &Value) -> Option<Vec<u8>> {
    php_encode(v)
}

/// `hcsJson($payload, $status)` for a payload holding PHP arrays and floats (see `php_hcs_json`).
pub fn hcs_json_php(base: Reply, payload: &Value, status: u16) -> Reply {
    php_hcs_json(base, payload, status)
}

// ---- PHP's json_decode($raw, true) / json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ----

#[derive(Debug, PartialEq)]
enum Decoded {
    /// An object or a list (PHP's `is_array`), with numbers as PHP holds them.
    Array(Value),
    /// Valid JSON, but a scalar.
    NotArray,
    /// `null` from PHP (syntax error, bad UTF-8 or surrogate, nesting of 512 or more).
    Invalid,
    /// PHP would decode it but serde_json cannot say how (deep nesting, a number beyond float range).
    Unsure,
}

fn php_decode(raw: &[u8]) -> Decoded {
    let depth = nesting(raw);
    if depth >= PHP_JSON_DEPTH {
        return Decoded::Invalid;
    }
    if depth > SERDE_SAFE_DEPTH {
        return Decoded::Unsure;
    }
    let raw = php_int_zeros(raw);
    match serde_json::from_slice::<Value>(&raw) {
        Ok(v) if v.is_object() || v.is_array() => Decoded::Array(php_numbers(v)),
        Ok(_) => Decoded::NotArray,
        Err(e) if e.to_string().contains("number out of range") => Decoded::Unsure,
        Err(_) => Decoded::Invalid,
    }
}

/// Deepest `[`/`{` nesting outside strings.
fn nesting(raw: &[u8]) -> usize {
    let (mut depth, mut max, mut in_string, mut escaped) = (0usize, 0usize, false, false);
    for &b in raw {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        match b {
            b'"' => in_string = true,
            b'[' | b'{' => {
                depth += 1;
                max = max.max(depth);
            }
            b']' | b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    max
}

/// The literal `-0` is the integer 0 for PHP but the float -0.0 for serde_json: read it as `0` (outside strings, and not
/// in an exponent such as `1e-0`).
fn php_int_zeros(raw: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    let mut out: Option<Vec<u8>> = None;
    let (mut in_string, mut escaped) = (false, false);
    for i in 0..raw.len() {
        let b = raw[i];
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        if b == b'"' {
            in_string = true;
        } else if b == b'-'
            && raw.get(i + 1) == Some(&b'0')
            && !matches!(raw.get(i + 2), Some(c) if c.is_ascii_digit() || matches!(c, b'.' | b'e' | b'E'))
            && !matches!(i.checked_sub(1).map(|p| raw[p]), Some(b'e' | b'E'))
        {
            out.get_or_insert_with(|| raw.to_vec())[i] = b' ';
        }
    }
    out.map_or(std::borrow::Cow::Borrowed(raw), std::borrow::Cow::Owned)
}

/// Integers above PHP_INT_MAX are floats in PHP.
fn php_numbers(v: Value) -> Value {
    match v {
        Value::Number(n) if n.is_u64() && n.as_i64().is_none() => {
            serde_json::Number::from_f64(n.as_u64().unwrap_or(0) as f64).map(Value::Number).unwrap_or(Value::Number(n))
        }
        Value::Array(items) => Value::Array(items.into_iter().map(php_numbers).collect()),
        Value::Object(map) => Value::Object(map.into_iter().map(|(k, v)| (k, php_numbers(v))).collect()),
        other => other,
    }
}

/// `json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)` of the PHP array `v` stands for: an object whose
/// keys are exactly 0..n-1 in order (an empty one included) is a list; floats are written as PHP writes them.
/// `None` where PHP returns `false` (nesting past 512).
fn php_encode(v: &Value) -> Option<Vec<u8>> {
    let mut out = String::new();
    encode_value(v, &mut out, 0).then(|| out.into_bytes())
}

fn encode_value(v: &Value, out: &mut String, depth: usize) -> bool {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => match n.as_i64() {
            Some(i) => out.push_str(&i.to_string()),
            None => out.push_str(&php_float(n.as_f64().unwrap_or(0.0))),
        },
        Value::String(s) => encode_str(s, out),
        Value::Array(items) => {
            if depth >= PHP_JSON_DEPTH {
                return false;
            }
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if !encode_value(item, out, depth + 1) {
                    return false;
                }
            }
            out.push(']');
        }
        Value::Object(map) => {
            if depth >= PHP_JSON_DEPTH {
                return false;
            }
            let list = map.keys().enumerate().all(|(i, k)| *k == i.to_string());
            out.push(if list { '[' } else { '{' });
            for (i, (key, item)) in map.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if !list {
                    encode_str(key, out);
                    out.push(':');
                }
                if !encode_value(item, out, depth + 1) {
                    return false;
                }
            }
            out.push(if list { ']' } else { '}' });
        }
    }
    true
}

fn encode_str(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 || c == '\u{2028}' || c == '\u{2029}' => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

/// A float as `json_encode` writes it with `serialize_precision = -1`: the shortest round-trip digits, in plain
/// notation for exponents -4..=16 (`1`, `0.0001`, `10000000000000000`), otherwise `1.0e+17` / `1.5e-7`.
fn php_float(f: f64) -> String {
    if f == 0.0 {
        return if f.is_sign_negative() { "-0".into() } else { "0".into() };
    }
    let sci = format!("{:e}", f.abs());
    let (mantissa, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let digits: String = mantissa.chars().filter(|c| c.is_ascii_digit()).collect();
    let decpt = exp.parse::<i32>().unwrap_or(0) + 1;
    let mut out = String::from(if f < 0.0 { "-" } else { "" });
    if decpt < -3 || decpt > 17 {
        out.push_str(&digits[..1]);
        out.push('.');
        out.push_str(if digits.len() > 1 { &digits[1..] } else { "0" });
        let e = decpt - 1;
        out.push_str(&format!("e{}{}", if e < 0 { '-' } else { '+' }, e.abs()));
    } else if decpt <= 0 {
        out.push_str("0.");
        out.push_str(&"0".repeat((-decpt) as usize));
        out.push_str(&digits);
    } else if digits.len() <= decpt as usize {
        out.push_str(&digits);
        out.push_str(&"0".repeat(decpt as usize - digits.len()));
    } else {
        out.push_str(&digits[..decpt as usize]);
        out.push('.');
        out.push_str(&digits[decpt as usize..]);
    }
    out
}

// ---- small PHP functions ----

const PHP_TRIM: [char; 6] = [' ', '\t', '\n', '\r', '\0', '\x0B'];

/// `trim($s)`.
fn php_trim(s: &str) -> &str {
    s.trim_matches(PHP_TRIM)
}

fn php_trim_bytes(b: &[u8]) -> &[u8] {
    let is_ws = |c: &u8| PHP_TRIM.contains(&(*c as char));
    let start = b.iter().position(|c| !is_ws(c)).unwrap_or(b.len());
    let end = b.iter().rposition(|c| !is_ws(c)).map_or(start, |i| i + 1);
    &b[start..end]
}

/// PHP's `empty()` of an array element.
fn php_empty(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::Bool(b)) => !b,
        Some(Value::Number(n)) => n.as_f64() == Some(0.0),
        Some(Value::String(s)) => s.is_empty() || s == "0",
        Some(Value::Array(a)) => a.is_empty(),
        Some(Value::Object(m)) => m.is_empty(),
    }
}

/// `rawurlencode($s)` (RFC 3986: only `A-Za-z0-9-_.~` kept).
fn rawurlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `(int)$string` in PHP 8: the leading numeric part (whitespace, sign, digits, fraction, exponent), saturating.
fn php_int(s: &str) -> i64 {
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() && matches!(b[i], b' ' | b'\t' | b'\n' | b'\r' | b'\x0B' | b'\x0C') {
        i += 1;
    }
    let start = i;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let int_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let mut digits = i - int_start;
    let mut float = false;
    if i < b.len() && b[i] == b'.' {
        let frac_start = i + 1;
        let mut j = frac_start;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if digits > 0 || j > frac_start {
            digits += j - frac_start;
            float = true;
            i = j;
        }
    }
    if digits == 0 {
        return 0;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let exp_start = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > exp_start {
            float = true;
            i = j;
        }
    }
    let text = &s[start..i];
    if !float {
        if let Ok(v) = text.parse::<i64>() {
            return v;
        }
    }
    text.parse::<f64>().map(|f| f as i64).unwrap_or(0)
}

// ---- Public helpers for routes that read the edge's answers themselves (additive) ----

/// `json_decode($raw, true)`: `Go(Some(v))` for a PHP array (object or list, numbers as PHP holds them), `Go(None)` where
/// PHP gets a scalar or `null`, `Php` where serde_json cannot say what PHP would hold (deep nesting, huge numbers).
pub fn decode_php(raw: &[u8]) -> Step<Option<Value>> {
    match php_decode(raw) {
        Decoded::Array(v) => Step::Go(Some(v)),
        Decoded::NotArray | Decoded::Invalid => Step::Go(None),
        Decoded::Unsure => Step::Php,
    }
}

/// `json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)` of a decoded PHP array (see `php_encode`).
pub fn encode_php(v: &Value) -> Option<Vec<u8>> {
    php_encode(v)
}

/// `hcsJson($payload, $status)` for a payload decoded with `decode_php` (PHP floats and arrays kept as PHP writes them).
pub fn json_reply(base: Reply, payload: &Value, status: u16) -> Reply {
    php_hcs_json(base, payload, status)
}

/// `(int)$string` (PHP 8): the leading numeric part, saturating.
pub fn int_of_str(s: &str) -> i64 {
    php_int(s)
}

#[cfg(test)]
impl Edge {
    /// An edge client pointed at `url` (tests: a fake edge), whatever the process environment says.
    pub(crate) fn for_tests(url: &str) -> Edge {
        let mut edge = Edge::new();
        edge.url = Some(url.to_string());
        edge.secret = Some(String::new());
        edge
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::io::Write as _;
    use std::net::{IpAddr, Ipv4Addr};
    use std::path::PathBuf;
    use std::process::{Child, Command, Stdio};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use base64::engine::general_purpose::STANDARD as B64;
    use base64::Engine;
    use hyper::header::HeaderMap;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    use crate::core::env::Env;

    // ---------- helpers ----------

    fn ctx(headers: &[(&str, &str)], body: &[u8]) -> Ctx {
        let mut map = HeaderMap::new();
        for (name, value) in headers {
            map.append(hyper::header::HeaderName::from_bytes(name.as_bytes()).unwrap(), HeaderValue::from_bytes(value.as_bytes()).unwrap());
        }
        Ctx {
            method: Method::POST,
            path: "/api/hashcod-shared-files".into(),
            query: String::new(),
            headers: map,
            remote_addr: IpAddr::V4(Ipv4Addr::LOCALHOST),
            cookies: HashMap::new(),
            body: body.to_vec(),
            out: Reply::new(),
            env: Arc::new(Env { app_dir: PathBuf::from("/nonexistent-hcs-test"), secrets_dir: PathBuf::from("/nonexistent-hcs-test/secrets") }),
        }
    }

    fn edge_for(url: &str, secret: Option<&str>) -> Edge {
        let mut edge = Edge::new();
        edge.url = Some(url.to_string());
        edge.secret = Some(secret.unwrap_or("").to_string());
        edge
    }

    fn repo_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
    }

    /// PHP CLI and the PHP sources, or `None` (the image's build has no PHP: these tests then only check Rust).
    fn php() -> Option<()> {
        let ok = Command::new("php").arg("-v").output().map(|o| o.status.success()).unwrap_or(false)
            && repo_root().join("hashcod-shared-cloud.php").exists();
        if !ok {
            eprintln!("php not available: PHP parity checks skipped");
        }
        ok.then_some(())
    }

    /// Runs `php -r code` in the repo with `input` on stdin; returns stdout.
    fn php_run(code: &str, input: &[u8]) -> String {
        let mut child = Command::new("php")
            .arg("-r")
            .arg(code)
            .current_dir(repo_root())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(input).unwrap();
        let out = child.wait_with_output().unwrap();
        String::from_utf8(out.stdout).unwrap()
    }

    fn dec(v: Decoded) -> String {
        match v {
            Decoded::Array(v) => String::from_utf8(php_encode(&v).unwrap()).unwrap(),
            Decoded::NotArray => "SCALAR".into(),
            Decoded::Invalid => "INVALID".into(),
            Decoded::Unsure => "UNSURE".into(),
        }
    }

    // ---------- fake edge ----------

    #[derive(Debug, Clone, PartialEq)]
    struct Seen {
        method: String,
        target: String,
        headers: Vec<(String, String)>,
        body: Vec<u8>,
    }

    impl Seen {
        /// Headers as compared between curl and hyper: lower-case names, in order. `Expect: 100-continue` is a curl
        /// transport detail (it waits for the server's go-ahead before a body over 1 MiB) and is left out.
        fn normalized(&self) -> (String, String, Vec<(String, String)>, Vec<u8>) {
            let headers: Vec<_> = self.headers.iter().filter(|(n, _)| n != "expect").cloned().collect();
            (self.method.clone(), self.target.clone(), headers, self.body.clone())
        }
    }

    #[derive(Clone)]
    enum Plan {
        Respond(Vec<u8>),
        Close,
        Sleep(Duration, Vec<u8>),
    }

    fn http(status_line: &str, headers: &[(&str, &str)], body: &[u8]) -> Vec<u8> {
        let mut out = format!("HTTP/1.1 {status_line}\r\n");
        for (n, v) in headers {
            out.push_str(&format!("{n}: {v}\r\n"));
        }
        out.push_str(&format!("Content-Length: {}\r\nConnection: close\r\n\r\n", body.len()));
        let mut out = out.into_bytes();
        out.extend_from_slice(body);
        out
    }

    struct FakeEdge {
        url: String,
        seen: Arc<Mutex<Vec<Seen>>>,
    }

    impl FakeEdge {
        fn take(&self) -> Vec<Seen> {
            std::mem::take(&mut *self.seen.lock().unwrap())
        }
    }

    async fn read_head(stream: &mut TcpStream) -> Option<(Vec<u8>, Vec<u8>)> {
        let mut seen = Vec::new();
        let mut buf = [0u8; 8192];
        loop {
            if let Some(end) = seen.windows(4).position(|w| w == b"\r\n\r\n") {
                let rest = seen.split_off(end + 4);
                return Some((seen, rest));
            }
            let n = stream.read(&mut buf).await.ok()?;
            if n == 0 {
                return None;
            }
            seen.extend_from_slice(&buf[..n]);
        }
    }

    async fn fake_edge(plan: Plan) -> FakeEdge {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/functions/v1/hashcod-shared-cloud", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let record = seen.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else { return };
                let record = record.clone();
                let plan = plan.clone();
                tokio::spawn(async move {
                    let Some((head, mut body)) = read_head(&mut stream).await else { return };
                    let head = String::from_utf8_lossy(&head).into_owned();
                    let mut lines = head.split("\r\n");
                    let mut first = lines.next().unwrap_or("").split(' ');
                    let method = first.next().unwrap_or("").to_string();
                    let target = first.next().unwrap_or("").to_string();
                    let headers: Vec<(String, String)> = lines
                        .filter(|l| !l.is_empty())
                        .filter_map(|l| l.split_once(':'))
                        .map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string()))
                        .collect();
                    let length = headers.iter().find(|(n, _)| n == "content-length").map(|(_, v)| v.parse::<usize>().unwrap()).unwrap_or(0);
                    if headers.iter().any(|(n, v)| n == "expect" && v.eq_ignore_ascii_case("100-continue")) {
                        let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await;
                    }
                    let mut buf = [0u8; 8192];
                    while body.len() < length {
                        match stream.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => body.extend_from_slice(&buf[..n]),
                        }
                    }
                    record.lock().unwrap().push(Seen { method, target, headers, body });
                    match plan {
                        Plan::Respond(bytes) => {
                            let _ = stream.write_all(&bytes).await;
                        }
                        Plan::Sleep(wait, bytes) => {
                            tokio::time::sleep(wait).await;
                            let _ = stream.write_all(&bytes).await;
                        }
                        Plan::Close => {}
                    }
                    let _ = stream.shutdown().await;
                });
            }
        });
        FakeEdge { url, seen }
    }

    async fn closed_url() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/functions/v1/hashcod-shared-cloud", listener.local_addr().unwrap());
        drop(listener);
        url
    }

    // ---------- PHP's built-in server running the real functions ----------

    const ROUTER: &str = r#"<?php
define('HCS_LIBRARY_ONLY', true);
require getenv('HCS_REPO') . '/hashcod-shared-cloud.php';
$op = $_GET['op'] ?? '';
if ($op === 'body') {
    if (isset($_SERVER['HTTP_X_TEST_CL'])) $_SERVER['CONTENT_LENGTH'] = $_SERVER['HTTP_X_TEST_CL'];
    hcsJson(['ok' => true, 'data' => hcsBody()]);
}
if ($op === 'call') {
    $a = json_decode(file_get_contents('php://input'), true);
    $r = hcsCall($a['action'], $a['body'] === null ? null : json_decode($a['body'], true));
    hcsJson(['status' => $r['status'], 'type' => $r['type'], 'raw' => base64_encode($r['raw'])]);
}
if ($op === 'forward') {
    $a = json_decode(file_get_contents('php://input'), true);
    hcsForwardResponse(['status' => $a['status'], 'type' => $a['type'], 'raw' => base64_decode($a['raw'])], $a['download']);
}
echo 'unknown op';
"#;

    struct PhpServer {
        child: Child,
        addr: String,
    }

    impl Drop for PhpServer {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    static ROUTERS: AtomicUsize = AtomicUsize::new(0);

    async fn php_server(env: &[(&str, &str)]) -> PhpServer {
        let dir = std::env::temp_dir().join(format!("hcs-router-{}-{}", std::process::id(), ROUTERS.fetch_add(1, Ordering::SeqCst)));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("router.php"), ROUTER).unwrap();
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let addr = format!("127.0.0.1:{port}");
        let mut cmd = Command::new("php");
        cmd.args(["-d", "display_errors=stderr", "-S", &addr, "router.php"])
            .current_dir(&dir)
            .env("HCS_REPO", repo_root())
            .env_remove("HASHCOD_SHARED_CLOUD_URL")
            .env_remove("HASHCOD_EDGE_GATEWAY_SECRET")
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        for (k, v) in env {
            cmd.env(k, v);
        }
        let child = cmd.spawn().unwrap();
        for _ in 0..100 {
            if TcpStream::connect(&addr).await.is_ok() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        PhpServer { child, addr }
    }

    struct PhpReply {
        status: u16,
        headers: Vec<(String, String)>,
        body: Vec<u8>,
    }

    async fn php_request(server: &PhpServer, op: &str, extra: &[(&str, &str)], body: &[u8]) -> PhpReply {
        let mut stream = TcpStream::connect(&server.addr).await.unwrap();
        let mut head = format!("POST /?op={op} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\nContent-Length: {}\r\n", server.addr, body.len());
        for (n, v) in extra {
            head.push_str(&format!("{n}: {v}\r\n"));
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes()).await.unwrap();
        stream.write_all(body).await.unwrap();
        let mut raw = Vec::new();
        tokio::time::timeout(Duration::from_secs(120), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
        let end = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let head = String::from_utf8_lossy(&raw[..end]).into_owned();
        let mut lines = head.split("\r\n");
        let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
        let headers = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string()))
            .filter(|(n, _)| !["host", "date", "connection", "x-powered-by"].contains(&n.as_str()))
            .collect();
        PhpReply { status, headers, body: raw[end + 4..].to_vec() }
    }

    fn assert_same_reply(php: &PhpReply, rust: &Reply, case: &str) {
        let rust_headers: Vec<(String, String)> = rust.headers.iter().map(|(n, v)| (n.to_ascii_lowercase(), v.clone())).collect();
        assert_eq!(php.status, rust.status, "status, {case}");
        assert_eq!(php.headers, rust_headers, "headers, {case}");
        assert_eq!(String::from_utf8_lossy(&php.body), String::from_utf8_lossy(&rust.body), "body, {case}");
    }

    // ---------- pure functions against PHP ----------

    #[test]
    fn edge_url_and_secret_like_php() {
        assert_eq!(edge_url_from(None), EDGE_DEFAULT);
        assert_eq!(edge_url_from(Some("  \t".into())), EDGE_DEFAULT);
        assert_eq!(edge_url_from(Some(" https://x.example/fn/// \n".into())), "https://x.example/fn");
        assert_eq!(edge_url_from(Some("\0https://x.example\x0B".into())), "https://x.example");
        let edge = edge_for("http://h/", Some(" s3cr3t\n"));
        assert_eq!(edge.edge_url(), "http://h");
        assert_eq!(edge.gateway_secret(), "s3cr3t");
        // The process environment, as PHP's getenv (only this test touches these two names).
        std::env::set_var("HASHCOD_SHARED_CLOUD_URL", " http://override.test/fn/ ");
        std::env::set_var("HASHCOD_EDGE_GATEWAY_SECRET", "  g  ");
        assert_eq!(edge_url(), "http://override.test/fn");
        assert_eq!(gateway_secret(), "g");
        assert_eq!(Edge::new().edge_url(), "http://override.test/fn");
        std::env::remove_var("HASHCOD_SHARED_CLOUD_URL");
        std::env::remove_var("HASHCOD_EDGE_GATEWAY_SECRET");
        assert_eq!(edge_url(), EDGE_DEFAULT);
        assert_eq!(gateway_secret(), "");
        if php().is_some() {
            let out = php_run("define('HCS_LIBRARY_ONLY', true); require 'hashcod-shared-cloud.php'; echo hcsEdgeUrl(), '|', HCS_MAX_BODY;", b"");
            assert_eq!(out, format!("{EDGE_DEFAULT}|{MAX_BODY}"));
        }
    }

    #[test]
    fn rawurlencode_like_php() {
        let cases = ["files.list", "state.read", "a b/c?d=e&f#g", "ñandú €", "-_.~!*'()", "%2e%2e", ""];
        let ours: Vec<String> = cases.iter().map(|c| rawurlencode(c)).collect();
        assert_eq!(ours[2], "a%20b%2Fc%3Fd%3De%26f%23g");
        if php().is_some() {
            let out = php_run("foreach (json_decode(stream_get_contents(STDIN)) as $c) echo rawurlencode($c), \"\\n\";", serde_json::to_string(&cases).unwrap().as_bytes());
            assert_eq!(out.lines().collect::<Vec<_>>(), ours.iter().map(String::as_str).collect::<Vec<_>>());
        }
    }

    #[test]
    fn int_cast_like_php() {
        let cases = ["12", " 12", "12abc", "abc", "1e3", "3000000", "99999999999999999999", "1e30", "-1", "2097152.5", " 2097153 ", "\t5", "0x10", "+7", ".5e7", "", "-", ".", "1.", "1e", "1e+", " \x0C 8", "2097152", "2097153", "-99999999999999999999"];
        let ours: Vec<i64> = cases.iter().map(|c| php_int(c)).collect();
        assert_eq!(&ours[..5], &[12, 12, 12, 0, 1000]);
        if php().is_some() {
            let out = php_run("foreach (json_decode(stream_get_contents(STDIN)) as $c) echo (int)$c, \"\\n\";", serde_json::to_string(&cases).unwrap().as_bytes());
            let theirs: Vec<i64> = out.lines().map(|l| l.parse().unwrap()).collect();
            assert_eq!(theirs, ours, "{cases:?}");
        }
    }

    #[test]
    fn floats_like_php() {
        let mut values = vec![1.0, -1.0, 0.1, 0.5, 1e15, 1e16, 1e17, 1e-4, 1e-5, 1.5e300, 5e-324, f64::MAX, f64::MIN_POSITIVE, 123456789.123456789, 0.00012345, 2.5e-5, 1e21, 9.223372036854776e18, -0.0, 0.0, 3.0e-7, 100.0, 12345678901234567.0, 0.3, 2.0 / 3.0];
        // Spread over the whole range by bit pattern.
        let mut x: u64 = 0x9E3779B97F4A7C15;
        while values.len() < 3000 {
            x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let f = f64::from_bits(x);
            if f.is_finite() {
                values.push(f);
            }
            values.push((x >> 11) as f64 / 1e6);
        }
        assert_eq!(php_float(1.0), "1");
        assert_eq!(php_float(1e17), "1.0e+17");
        assert_eq!(php_float(1e-5), "1.0e-5");
        assert_eq!(php_float(0.0001), "0.0001");
        assert_eq!(php_float(-0.0), "-0");
        if php().is_some() {
            let bits: Vec<String> = values.iter().map(|f| f.to_le_bytes().iter().map(|b| format!("{b:02x}")).collect()).collect();
            let out = php_run(
                "foreach (explode(',', stream_get_contents(STDIN)) as $b) { $f = unpack('e', hex2bin($b))[1]; echo json_encode($f), \"\\n\"; }",
                bits.join(",").as_bytes(),
            );
            for (line, f) in out.lines().zip(&values) {
                assert_eq!(line, php_float(*f), "bits {}", f.to_bits());
            }
            assert_eq!(out.lines().count(), values.len());
        }
    }

    #[test]
    fn json_round_trip_like_php() {
        let mut docs: Vec<Vec<u8>> = [
            "{}", "[]", r#"{"0":"a","1":"b"}"#, r#"{"1":"a","0":"b"}"#, r#"{"0":"a","2":"b"}"#, r#"{"a":{"0":1,"1":{}}}"#, r#"{"00":1}"#,
            r#"{"-0":1}"#, r#"{"0":1,"accountPro":2}"#,
            "[1.0,-0,-0.0,-0e0,1e-0,1E-0,[-0],{\"a\":-0},0.1,1e16,1e17,1e-5,123456789.123456789,9223372036854775807,9223372036854775808,-9223372036854775808,-9223372036854775809,18446744073709551615,18446744073709551616,1.7976931348623157e308,5e-324,2.5e-5,0.00012345,1234567890123456789012,1E2,1e-400]",
            r#"["ñandú €","\u2028\u2029","\u0001\u001f\u007f","/","\"\\","\ud83d\ude00","\b\f\n\r\t","<>&'"]"#,
            r#"["\udd1e"]"#, r#"["\ud800"]"#, r#"["\ud800x"]"#, r#"{"a":1,"b":2,"a":3}"#, r#"{"":1}"#, "[[[[1]]],{\"x\":[{}]}]",
            "\"str\"", "1", "true", "null", "nul", "[1,]", "{\"a\":1} x", " \t\n[1]\r\n ", "[01]", "[1.]", "[.5]", "[+1]", "[NaN]", "", " ",
            "{\"a\":\"\x01\"}", "['a']", "[\"\\x\"]", "[1e400]", "{\"k\":-1e400}",
        ]
        .iter()
        .map(|s| s.as_bytes().to_vec())
        .collect();
        docs.push(b"\xEF\xBB\xBF[1]".to_vec());
        docs.push(b"[\"\xC3\x28\"]".to_vec());
        docs.push(b"[\"\xED\xA0\x80\"]".to_vec());
        docs.push(b"[\"\xF4\x90\x80\x80\"]".to_vec());
        docs.push(b"[\"\xC0\xAF\"]".to_vec());
        for n in [100usize, 120, 121, 511, 512, 513] {
            docs.push(format!("{}{}", "[".repeat(n), "]".repeat(n)).into_bytes());
        }
        let ours: Vec<String> = docs.iter().map(|d| dec(php_decode(d))).collect();
        assert_eq!(ours[0], "[]");
        assert_eq!(ours[2], r#"["a","b"]"#);
        assert_eq!(ours[3], r#"{"1":"a","0":"b"}"#);
        if php().is_some() {
            let input: Vec<String> = docs.iter().map(|d| B64.encode(d)).collect();
            let out = php_run(
                "foreach (explode(',', stream_get_contents(STDIN)) as $b) { $d = json_decode(base64_decode($b), true); \
                 if (is_array($d)) { $e = json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); echo $e === false ? 'ENCODE-FAILS' : $e; } \
                 else echo json_last_error() ? 'INVALID' : 'SCALAR'; echo \"\\n\"; }",
                input.join(",").as_bytes(),
            );
            let theirs: Vec<&str> = out.lines().collect();
            assert_eq!(theirs.len(), docs.len());
            for ((ours, theirs), doc) in ours.iter().zip(&theirs).zip(&docs) {
                if ours == "UNSURE" {
                    // Left to PHP: deep nesting serde cannot read, or a number past float range (PHP's INF).
                    assert!(*theirs != "INVALID" || nesting(doc) > SERDE_SAFE_DEPTH || String::from_utf8_lossy(doc).contains("e400"), "{}", String::from_utf8_lossy(doc));
                    continue;
                }
                assert_eq!(ours, theirs, "doc {}", String::from_utf8_lossy(doc));
            }
        }
    }

    #[test]
    fn encode_fails_past_512_like_php() {
        let mut v = json!(1);
        for _ in 0..512 {
            v = json!([v]);
        }
        assert!(php_encode(&v).is_some(), "512 levels encode");
        assert!(php_encode(&json!([v])).is_none(), "513 levels fail");
    }

    #[test]
    fn pro_signature_like_php() {
        let ours = pro_signature("service-key", "files.prepare", "tok/€", 1797700000);
        if php().is_some() {
            let out = php_run("echo hash_hmac('sha256', 'hashcod-pro-v1|files.prepare|tok/€|1797700000', 'service-key');", b"");
            assert_eq!(out, ours);
        }
        assert_eq!(ours.len(), 64);
    }

    // ---------- hcsBody ----------

    fn body_reply(c: &Ctx) -> Option<Reply> {
        match body(c) {
            Step::Go(v) => Some(php_hcs_json(Reply::new(), &json!({"ok": true, "data": v}), 200)),
            Step::Halt(r) => Some(r),
            Step::Php => None,
        }
    }

    #[tokio::test]
    async fn body_like_php() {
        let big_ok = format!("[\"{}\"]", "a".repeat(MAX_BODY - 4)).into_bytes();
        let big_bad = format!("[\"{}\"]", "a".repeat(MAX_BODY - 3)).into_bytes();
        assert_eq!(big_ok.len(), MAX_BODY);
        let cases: Vec<(Option<&str>, Vec<u8>)> = vec![
            (None, b"".to_vec()),
            (None, b"  \n\t".to_vec()),
            (None, b"\x0B\0".to_vec()),
            (None, br#"{"a":1,"b":{},"c":1.0,"d":"\u00f1/"}"#.to_vec()),
            (None, b"[1,2]".to_vec()),
            (None, b"{}".to_vec()),
            (None, b"\"s\"".to_vec()),
            (None, b"12".to_vec()),
            (None, b"nope".to_vec()),
            (None, b"\xEF\xBB\xBF{}".to_vec()),
            (None, big_ok.clone()),
            (None, big_bad.clone()),
            (Some("3000000"), b"{}".to_vec()),
            (Some("1e30"), b"{}".to_vec()),
            (Some("2097153"), b"{}".to_vec()),
            (Some(" 2097152"), b"{\"x\":true}".to_vec()),
            (Some("abc"), b"[3]".to_vec()),
            (Some("-5"), b"[]".to_vec()),
        ];
        // Rust-only expectations.
        assert_eq!(body_reply(&ctx(&[], b"")).unwrap().body, br#"{"ok":true,"data":[]}"#);
        let r = body_reply(&ctx(&[("content-length", "3000000")], b"{}")).unwrap();
        assert_eq!((r.status, r.body.as_slice()), (413, br#"{"ok":false,"error":"Request too large."}"#.as_slice()));
        let r = body_reply(&ctx(&[], b"nope")).unwrap();
        assert_eq!((r.status, r.body.as_slice()), (400, br#"{"ok":false,"error":"Invalid JSON."}"#.as_slice()));
        assert!(body_reply(&ctx(&[], b"[1e400]")).is_none(), "PHP's INF goes to PHP");
        assert!(body_reply(&ctx(&[], format!("{}{}", "[".repeat(200), "]".repeat(200)).as_bytes())).is_none(), "deep nesting goes to PHP");
        let r = body_reply(&ctx(&[], format!("{}{}", "[".repeat(512), "]".repeat(512)).as_bytes())).unwrap();
        assert_eq!(r.status, 400, "PHP refuses 512 levels");

        if php().is_none() {
            return;
        }
        let server = php_server(&[]).await;
        for (cl, raw) in &cases {
            let extra: Vec<(&str, &str)> = cl.iter().map(|v| ("X-Test-CL", *v)).collect();
            let theirs = php_request(&server, "body", &extra, raw).await;
            let len = raw.len().to_string();
            let c = ctx(&[("content-length", cl.unwrap_or(&len))], raw);
            let ours = body_reply(&c).expect("decided in Rust");
            assert_same_reply(&theirs, &ours, &format!("cl {cl:?}, body {}", String::from_utf8_lossy(&raw[..raw.len().min(60)])));
        }
    }

    // ---------- hcsForwardResponse ----------

    #[tokio::test]
    async fn forward_like_php() {
        let deep = format!("{}{}", "[".repeat(300), "]".repeat(300));
        let cases: Vec<(u16, &str, Vec<u8>, bool)> = vec![
            (200, "application/json", br#"{"ok":true,"files":[],"meta":{},"n":1.0,"u":"\u00f1/\u2028"}"#.to_vec(), false),
            (403, "application/json", br#"{"ok":false,"error":"Tu plazo ha terminado. Renueva el acceso."}"#.to_vec(), false),
            (200, "", b"[1,2,{\"0\":\"x\"}]".to_vec(), false),
            (201, "text/plain", b"{}".to_vec(), false),
            (302, "application/json", br#"{"ok":false}"#.to_vec(), false),
            (500, "text/html", b"<h1>oops</h1>".to_vec(), false),
            (200, "application/json", b"\"just a string\"".to_vec(), false),
            (200, "application/json", b"".to_vec(), false),
            (599, "application/json", br#"{"big":18446744073709551616,"f":1e-7}"#.to_vec(), false),
            (200, "Application/JSON; Charset=UTF-8", br#"{"ok":true}"#.to_vec(), true),
            (200, "", b"\x00\x01binary\xff".to_vec(), true),
            (206, "TEXT/PLAIN", b"plain text".to_vec(), true),
            (200, "text/csv; charset=latin1", b"a,b".to_vec(), true),
            (200, "text/html;CHARSET=x", b"<p>".to_vec(), true),
            (404, "application/json", br#"{"ok":false,"error":"No existe."}"#.to_vec(), true),
            (500, "text/plain", b"down".to_vec(), true),
            (200, "application/json", deep.clone().into_bytes(), false),
        ];
        let deep_case = EdgeResponse { status: 200, content_type: "application/json".into(), raw: deep.into_bytes() };
        assert!(matches!(forward(Reply::new(), &deep_case, Download::No), Step::Php));
        let file = EdgeResponse { status: 200, content_type: "text/plain".into(), raw: b"x".to_vec() };
        assert!(matches!(forward(Reply::new(), &file, Download::DebtUnchecked), Step::Php), "the debt check needs PHP");
        let mut base = Reply::new();
        base.header("X-Frame-Options", "DENY");
        base.header("Content-Type", "text/html");
        let Step::Go(r) = forward(base, &file, Download::DebtCleared) else { panic!() };
        assert_eq!(r.headers[0], ("X-Frame-Options".into(), "DENY".into()), "earlier headers are kept");
        assert_eq!(r.get_header("content-type"), Some("text/plain;charset=UTF-8"));
        assert_eq!(r.headers.iter().filter(|(n, _)| n.eq_ignore_ascii_case("content-type")).count(), 1);

        if php().is_none() {
            return;
        }
        let server = php_server(&[]).await;
        for (status, ty, raw, download) in cases {
            let response = EdgeResponse { status, content_type: ty.to_string(), raw: raw.clone() };
            let args = json!({"status": status, "type": ty, "raw": B64.encode(&raw), "download": download});
            let theirs = php_request(&server, "forward", &[], args.to_string().as_bytes()).await;
            match forward(Reply::new(), &response, if download { Download::DebtCleared } else { Download::No }) {
                Step::Go(ours) => assert_same_reply(&theirs, &ours, &format!("{status} {ty} {}", String::from_utf8_lossy(&raw[..raw.len().min(40)]))),
                Step::Php => assert!(nesting(&raw) > SERDE_SAFE_DEPTH),
                Step::Halt(_) => unreachable!(),
            }
        }
    }

    // ---------- hcsCall ----------

    struct Outcome {
        php_requests: Vec<Seen>,
        rust_requests: Vec<Seen>,
        rust: Step<EdgeResponse>,
    }

    /// Runs `hcsCall($action, json_decode($body, true))` in PHP and `call` in Rust against the same fake edge, and
    /// checks that the edge saw the same requests and that both gave the same result (unless Rust handed it to PHP).
    async fn call_parity(plan: Plan, action: &str, body: Option<&str>, secret: Option<&str>, account: AccountPro<'_>) -> Option<Outcome> {
        php()?;
        let edge = fake_edge(plan).await;
        let mut env = vec![("HASHCOD_SHARED_CLOUD_URL", edge.url.as_str())];
        if let Some(s) = secret {
            env.push(("HASHCOD_EDGE_GATEWAY_SECRET", s));
        }
        let server = php_server(&env).await;
        let theirs = php_request(&server, "call", &[], json!({"action": action, "body": body}).to_string().as_bytes()).await;
        let php_requests = edge.take();
        // The client IP is securityClientIp()'s, which another module ports: give Rust the one PHP sent.
        let ip = php_requests.first().and_then(|s| s.headers.iter().find(|(n, _)| n == "x-forwarded-for")).map(|(_, v)| v.clone()).unwrap_or_default();

        let decoded = body.map(|b| match php_decode(b.as_bytes()) {
            Decoded::Array(v) => v,
            other => panic!("test body must be a PHP array: {other:?}"),
        });
        let rust = call(&edge_for(&edge.url, secret), &ctx(&[], b""), &ip, action, decoded.as_ref(), account).await;
        let rust_requests = edge.take();

        match &rust {
            Step::Go(response) => {
                let expected = json!({"status": response.status, "type": response.content_type, "raw": B64.encode(&response.raw)});
                assert_eq!(theirs.status, 200, "PHP returned a result: {}", String::from_utf8_lossy(&theirs.body));
                assert_eq!(String::from_utf8_lossy(&theirs.body), String::from_utf8(php_encode(&expected).unwrap()).unwrap());
            }
            Step::Halt(reply) => assert_same_reply(&theirs, reply, action),
            Step::Php => {}
        }
        let norm = |v: &Vec<Seen>| v.iter().map(Seen::normalized).collect::<Vec<_>>();
        assert_eq!(norm(&php_requests), norm(&rust_requests), "requests seen by the edge");
        Some(Outcome { php_requests, rust_requests, rust })
    }

    fn ok_json(body: &str) -> Plan {
        Plan::Respond(http("200 OK", &[("Content-Type", "application/json; charset=utf-8")], body.as_bytes()))
    }

    #[tokio::test]
    async fn call_get_like_php() {
        let Some(o) = call_parity(ok_json(r#"{"ok":true,"used":1}"#), "storage.status", None, None, AccountPro::Unknown).await else { return };
        let seen = &o.rust_requests[0];
        assert_eq!(seen.method, "GET");
        assert_eq!(seen.target, "/functions/v1/hashcod-shared-cloud?action=storage.status");
        assert!(seen.headers.iter().all(|(n, _)| n != "content-type" && n != "content-length" && n != "x-hashcod-gateway"));
        assert!(matches!(o.rust, Step::Go(ref r) if r.status == 200 && r.content_type == "application/json; charset=utf-8"));
    }

    #[tokio::test]
    async fn call_post_body_like_php() {
        let body = r#"{"action":"save","accountPro":{"forged":true},"data":{"0":"a","1":{},"t":"ñ/€\u2028","n":[1.0,1e17,-0.0,9223372036854775808]},"empty":{},"token":"tok"}"#;
        let Some(o) = call_parity(ok_json(r#"{"ok":true}"#), "builder.save", Some(body), Some(" gw-secret "), AccountPro::Unknown).await else { return };
        let seen = &o.rust_requests[0];
        assert_eq!(seen.method, "POST");
        assert!(seen.headers.contains(&("x-hashcod-gateway".into(), "gw-secret".into())));
        assert!(seen.headers.contains(&("content-type".into(), "application/json".into())));
        assert!(!String::from_utf8_lossy(&seen.body).contains("forged"), "the browser's accountPro is dropped");
    }

    #[tokio::test]
    async fn call_list_body_and_odd_action_like_php() {
        call_parity(ok_json("[]"), "files list/ñ?#", Some(r#"[1,{"accountPro":1}]"#), None, AccountPro::Unknown).await;
    }

    #[tokio::test]
    async fn call_large_body_like_php() {
        let body = format!(r#"{{"blob":"{}"}}"#, "x".repeat(1_500_000));
        let Some(o) = call_parity(ok_json(r#"{"ok":true}"#), "state", Some(&body), None, AccountPro::Unknown).await else { return };
        assert!(o.php_requests[0].headers.iter().any(|(n, _)| n == "expect"), "curl asks for 100-continue past 1 MiB");
        assert!(o.rust_requests[0].headers.iter().all(|(n, _)| n != "expect"));
    }

    #[tokio::test]
    async fn call_files_without_account_like_php() {
        // A token makes the Pro assertion possible; with no signed-in account (PHP here has no session) none is added.
        let Some(o) = call_parity(ok_json(r#"{"ok":true}"#), "files.list", Some(r#"{"token":"tok","accountPro":"x"}"#), None, AccountPro::NoAccount).await else { return };
        assert_eq!(o.php_requests[0].body, br#"{"token":"tok"}"#);
    }

    #[tokio::test]
    async fn call_errors_are_returned_as_is_without_retry() {
        for (plan, status) in [
            (Plan::Respond(http("500 Internal Server Error", &[("Content-Type", "text/plain")], b"boom")), 500),
            (Plan::Respond(http("502 Bad Gateway", &[], b"")), 502),
            (Plan::Respond(http("302 Found", &[("Location", "https://elsewhere.test/")], b"")), 302),
            (Plan::Respond(http("204 No Content", &[], b"")), 204),
            (Plan::Respond(http("599 Odd", &[("Content-Type", "a/b"), ("Content-Type", "c/d")], b"x")), 599),
            (Plan::Respond(http("403 Forbidden", &[("Content-Type", "application/json")], br#"{"ok":false,"error":"Tu plazo ha terminado. Renueva el acceso."}"#)), 403),
        ] {
            let Some(o) = call_parity(plan, "state", Some(r#"{"token":""}"#), None, AccountPro::Unknown).await else { return };
            assert_eq!(o.php_requests.len(), 1, "PHP makes one attempt");
            assert!(matches!(o.rust, Step::Go(ref r) if r.status == status), "status {status}");
        }
    }

    #[tokio::test]
    async fn call_unavailable_like_php() {
        // A status curl reads but PHP refuses (curl_error empty).
        let Some(o) = call_parity(Plan::Respond(http("600 Beyond", &[], b"{}")), "state", None, None, AccountPro::Unknown).await else { return };
        assert!(matches!(o.rust, Step::Halt(ref r) if r.status == 503 && r.body == br#"{"ok":false,"error":"Shared cloud is unavailable."}"#));
        // The edge closes the connection without answering.
        let Some(o) = call_parity(Plan::Close, "state", Some(r#"{"a":1}"#), None, AccountPro::Unknown).await else { return };
        assert_eq!(o.php_requests.len(), 1);
        assert!(matches!(o.rust, Step::Halt(ref r) if r.body == br#"{"ok":false,"error":"Shared cloud is temporarily unavailable."}"#));
    }

    #[tokio::test]
    async fn call_edge_down_like_php() {
        if php().is_none() {
            return;
        }
        let url = closed_url().await;
        let server = php_server(&[("HASHCOD_SHARED_CLOUD_URL", url.as_str())]).await;
        let theirs = php_request(&server, "call", &[], br#"{"action":"state","body":null}"#).await;
        let Step::Halt(ours) = call(&edge_for(&url, None), &ctx(&[], b""), "127.0.0.1", "state", None, AccountPro::Unknown).await else { panic!() };
        assert_same_reply(&theirs, &ours, "edge down");
    }

    #[tokio::test]
    async fn expired_period_with_token_goes_to_php() {
        let expired = http("403 Forbidden", &[("Content-Type", "application/json")], br#"{"ok":false,"error":"Tu plazo ha terminado. Renueva el acceso."}"#);
        // PHP (no session here) cannot renew and returns the 403; Rust cannot know the session and hands it to PHP.
        if let Some(o) = call_parity(Plan::Respond(expired.clone()), "state", Some(r#"{"token":"tok"}"#), None, AccountPro::NoAccount).await {
            assert!(matches!(o.rust, Step::Php));
            assert_eq!(o.rust_requests.len(), 1);
        }
        // period.* actions and other 403s are returned as they are.
        if let Some(o) = call_parity(Plan::Respond(expired), "period.status", Some(r#"{"token":"tok"}"#), None, AccountPro::NoAccount).await {
            assert!(matches!(o.rust, Step::Go(ref r) if r.status == 403));
        }
        let other = http("403 Forbidden", &[("Content-Type", "application/json")], br#"{"ok":false,"error":"Pro requerido."}"#);
        if let Some(o) = call_parity(Plan::Respond(other), "state", Some(r#"{"token":"tok"}"#), None, AccountPro::NoAccount).await {
            assert!(matches!(o.rust, Step::Go(ref r) if r.status == 403));
        }
    }

    /// The two account-Pro tests read and write the same process variable: run them one at a time.
    static ACCOUNT_ENV: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[tokio::test]
    async fn account_pro_needs_the_account() {
        let _env = ACCOUNT_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let edge = fake_edge(ok_json("{}")).await;
        let e = edge_for(&edge.url, None);
        let c = ctx(&[], b"");
        let body = json!({"token": "tok"});
        // Unknown account with a token: PHP's session decides.
        assert!(matches!(call(&e, &c, "1.2.3.4", "files.prepare", Some(&body), AccountPro::Unknown).await, Step::Php));
        assert!(edge.take().is_empty(), "nothing was sent");
        // No token, or an action without the assertion: no account needed.
        assert!(matches!(call(&e, &c, "1.2.3.4", "files.prepare", Some(&json!({"token": "0"})), AccountPro::Unknown).await, Step::Go(_)));
        assert!(matches!(call(&e, &c, "1.2.3.4", "builder.save", Some(&body), AccountPro::Unknown).await, Step::Go(_)));
        assert_eq!(edge.take().len(), 2);
        // An account whose Pro is known, with no admin key configured: no assertion (hashcodAuthAdminKey() is '').
        assert!(matches!(call(&e, &c, "1.2.3.4", "files.prepare", Some(&body), AccountPro::Account { uid: "u1", pro_until: Some(1000) }).await, Step::Go(_)));
        assert_eq!(edge.take()[0].body, br#"{"token":"tok"}"#);
    }

    #[tokio::test]
    async fn account_pro_signature_like_php() {
        let _env = ACCOUNT_ENV.lock().unwrap_or_else(|e| e.into_inner());
        // The only test that sets this name.
        std::env::set_var("HASHCOD_AUTH_SUPABASE_SERVICE_KEY", " service-key ");
        let edge = fake_edge(ok_json("{}")).await;
        let body = json!({"token": "tok/€", "accountPro": "forged", "z": 1});
        let step = call(&edge_for(&edge.url, None), &ctx(&[], b""), "1.2.3.4", "tokenization.submit", Some(&body), AccountPro::Account { uid: "u1", pro_until: Some(1000) }).await;
        std::env::remove_var("HASHCOD_AUTH_SUPABASE_SERVICE_KEY");
        assert!(matches!(step, Step::Go(_)));
        let sent = String::from_utf8(edge.take()[0].body.clone()).unwrap();
        if php().is_some() {
            let expected = php_run(
                "$b = ['token' => 'tok/€', 'accountPro' => 'forged', 'z' => 1]; unset($b['accountPro']); $e = min(1000, time() + 60); \
                 $b['accountPro'] = ['expires' => $e, 'signature' => hash_hmac('sha256', 'hashcod-pro-v1|tokenization.submit|' . $b['token'] . '|' . $e, 'service-key')]; \
                 echo json_encode($b, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);",
                b"",
            );
            assert_eq!(sent, expected);
        }
        assert!(sent.starts_with(r#"{"token":"tok/€","z":1,"accountPro":{"expires":1000,"signature":""#));
    }

    #[tokio::test]
    async fn rust_edge_cases() {
        let c = ctx(&[], b"");
        // A URL curl and hyper would read differently stays with PHP.
        for url in ["https://user:pw@edge.test/fn", "https://edge.test/fn#frag", "ftp://edge.test/fn", "not a url"] {
            assert!(matches!(call(&edge_for(url, None), &c, "1.2.3.4", "state", None, AccountPro::Unknown).await, Step::Php), "{url}");
        }
        // A client IP with a line break cannot be a header: PHP decides.
        let edge = fake_edge(ok_json("{}")).await;
        assert!(matches!(call(&edge_for(&edge.url, None), &c, "1.2.3.4\r\nX: y", "state", None, AccountPro::Unknown).await, Step::Php));
        // An empty client IP leaves the header out, as curl does with an empty custom header.
        assert!(matches!(call(&edge_for(&edge.url, None), &c, "", "state", None, AccountPro::Unknown).await, Step::Go(_)));
        let seen = edge.take();
        assert_eq!(seen.len(), 1);
        assert!(seen[0].headers.iter().all(|(n, _)| n != "x-forwarded-for"));
        // A body that encodes past 512 levels: 400 like json_encode's false.
        let mut deep = json!(1);
        for _ in 0..513 {
            deep = json!([deep]);
        }
        let Step::Halt(r) = call(&edge_for(&edge.url, None), &c, "1.2.3.4", "state", Some(&json!({"d": deep})), AccountPro::Unknown).await else { panic!() };
        assert_eq!((r.status, r.body.as_slice()), (400, br#"{"ok":false,"error":"Invalid request."}"#.as_slice()));
        assert!(edge.take().is_empty());
    }

    #[tokio::test]
    async fn timeout_gives_503_once() {
        let edge = fake_edge(Plan::Sleep(Duration::from_secs(3), http("200 OK", &[], b"{}"))).await;
        let mut e = Edge::build(Duration::from_millis(500), Duration::from_millis(300));
        e.url = Some(edge.url.clone());
        e.secret = Some(String::new());
        let started = std::time::Instant::now();
        let Step::Halt(r) = call(&e, &ctx(&[], b""), "1.2.3.4", "state", Some(&json!({"a": 1})), AccountPro::Unknown).await else { panic!() };
        assert!(started.elapsed() < Duration::from_secs(2));
        assert_eq!((r.status, r.body.as_slice()), (503, br#"{"ok":false,"error":"Shared cloud is temporarily unavailable."}"#.as_slice()));
        assert_eq!(edge.take().len(), 1, "no retry");
    }

    /// PHP's real 70 s timeout against Rust's (slow: `cargo test -- --ignored`).
    #[tokio::test]
    #[ignore]
    async fn timeout_like_php_70s() {
        let started = std::time::Instant::now();
        let Some(o) = call_parity(Plan::Sleep(Duration::from_secs(80), http("200 OK", &[], b"{}")), "state", None, None, AccountPro::Unknown).await else { return };
        assert!(matches!(o.rust, Step::Halt(ref r) if r.status == 503));
        let elapsed = started.elapsed();
        assert!(elapsed >= Duration::from_secs(140) && elapsed < Duration::from_secs(150), "{elapsed:?}");
    }
}
