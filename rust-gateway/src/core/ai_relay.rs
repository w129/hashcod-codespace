//! What the AI relay routes share (routes/groq_chat.rs, ai_chat.rs, notebook_ai.rs, skill_chat.rs):
//! - the outbound HTTPS call PHP makes with curl to an LLM provider or a sidecar (`send`): method, URL, headers and body
//!   as PHP sets them (curl's own `Accept: */*` when the caller sets none), its connect and total timeouts, its read cap
//!   (a longer answer is a failed call, as when PHP's write callback returns 0), no redirects;
//! - the owner's spending guard (ai-spend-guard.php, `spend_guard`): daily quotas counted with `l8CacheInc`, which in
//!   production is PHP's per-process APCu (Rust keeps its own counters with APCu's expiry rule; each process counts the
//!   calls it serves) and Redis when configured (then `Step::Php`, as every security counter);
//! - the request routing of a few router.php steps these routes run themselves.
//!
//! Tests point the provider hosts at a local fake server (`test_base`), as the parity tests patch PHP's copies.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::{Method, Request};
use hyper_rustls::HttpsConnector;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;
use serde_json::Value;

use super::{auth, gates, security, Ctx, Step};
use crate::step;

type HttpsClient = Client<HttpsConnector<HttpConnector>, Full<Bytes>>;

fn build_client(connect: Option<Duration>) -> HttpsClient {
    let mut http = HttpConnector::new();
    http.enforce_http(false);
    http.set_nodelay(true);
    http.set_connect_timeout(connect);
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

/// One client per connect timeout PHP uses (curl's default when unset is longer than every total timeout here).
fn client(connect_secs: u64) -> &'static HttpsClient {
    static C8: OnceLock<HttpsClient> = OnceLock::new();
    static C10: OnceLock<HttpsClient> = OnceLock::new();
    static CNONE: OnceLock<HttpsClient> = OnceLock::new();
    match connect_secs {
        8 => C8.get_or_init(|| build_client(Some(Duration::from_secs(8)))),
        10 => C10.get_or_init(|| build_client(Some(Duration::from_secs(10)))),
        _ => CNONE.get_or_init(|| build_client(None)),
    }
}

/// One curl call.
pub struct Call {
    pub method: &'static str,
    pub url: String,
    /// `CURLOPT_HTTPHEADER`, in order.
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
    /// `CURLOPT_CONNECTTIMEOUT` (0: not set).
    pub connect_secs: u64,
    /// `CURLOPT_TIMEOUT`.
    pub total_secs: u64,
    /// The write callback's cap: an answer longer than this fails the call.
    pub cap: Option<usize>,
}

/// What curl returned.
#[derive(Debug, Clone, PartialEq)]
pub struct Fetched {
    pub status: u16,
    pub body: Vec<u8>,
    /// `CURLINFO_CONTENT_TYPE` ('' when the answer has none).
    pub content_type: String,
}

/// Why `curl_exec` returned false, with what `curl_error()` says (curl's own wording; the times are this call's).
#[derive(Debug, Clone, PartialEq)]
pub enum Fail {
    /// The answer passed the write callback's cap (`curl_exec` false). `status` is the code curl had already read.
    TooLarge { status: u16 },
    Transport(String),
}

impl Fail {
    pub fn message(&self) -> String {
        match self {
            Fail::TooLarge { .. } => "Failure writing output to destination, passed 16384 returned 0".into(),
            Fail::Transport(m) => m.clone(),
        }
    }
}

/// The real provider URL, or (in tests) the fake server that stands for its host.
pub fn url(real: &str) -> String {
    #[cfg(test)]
    {
        if let Some(base) = test_base() {
            if let Some(rest) = real.strip_prefix("https://") {
                return format!("{base}/{rest}");
            }
        }
    }
    real.to_string()
}

#[cfg(test)]
static TEST_BASE: OnceLock<String> = OnceLock::new();

/// Tests only: every `https://host/…` URL passed through `url` goes to `{base}/host/…`.
#[cfg(test)]
pub fn set_test_base(base: &str) {
    let _ = TEST_BASE.set(base.to_string());
}

#[cfg(test)]
pub fn test_base() -> Option<&'static str> {
    TEST_BASE.get().map(String::as_str)
}

fn host_port(url: &str) -> (String, u16) {
    let uri: hyper::Uri = url.parse().unwrap_or_default();
    let host = uri.host().unwrap_or("").to_string();
    let port = uri.port_u16().unwrap_or(if uri.scheme_str() == Some("http") { 80 } else { 443 });
    (host, port)
}

/// `curl_exec`: the status and the whole body, or why it failed.
pub async fn send(call: Call) -> Result<Fetched, Fail> {
    let started = Instant::now();
    let (host, port) = host_port(&call.url);
    let method = Method::from_bytes(call.method.as_bytes()).unwrap_or(Method::POST);
    let mut req = Request::builder().method(method).uri(&call.url);
    if !call.headers.iter().any(|(n, _)| n.eq_ignore_ascii_case("accept")) {
        req = req.header("Accept", "*/*");
    }
    for (n, v) in &call.headers {
        req = req.header(n.as_str(), v.as_str());
    }
    let body = call.body.unwrap_or_default();
    let req = match req.body(Full::new(Bytes::from(body))) {
        Ok(r) => r,
        Err(_) => return Err(Fail::Transport("Malformed input to a URL function".into())),
    };
    let received = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let seen = received.clone();
    let cap = call.cap;
    let exchange = async move {
        let resp = client(call.connect_secs).request(req).await.map_err(|e| {
            let ms = started.elapsed().as_millis();
            if e.is_connect() {
                let text = format!("{e:?}");
                if text.contains("dns error") || text.contains("failed to lookup") {
                    Fail::Transport(format!("Could not resolve host: {host}"))
                } else if call.connect_secs > 0 && ms as u64 >= call.connect_secs * 1000 {
                    Fail::Transport(format!("Connection timed out after {ms} milliseconds"))
                } else {
                    Fail::Transport(format!("Failed to connect to {host} port {port} after {ms} ms: Couldn't connect to server"))
                }
            } else {
                Fail::Transport("Recv failure: Connection reset by peer".into())
            }
        })?;
        let status = resp.status().as_u16();
        let content_type = resp.headers().get(hyper::header::CONTENT_TYPE).map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned()).unwrap_or_default();
        let mut body = resp.into_body();
        let mut out = Vec::new();
        while let Some(frame) = body.frame().await {
            let frame = frame.map_err(|_| Fail::Transport("transfer closed with outstanding read data remaining".into()))?;
            if let Some(data) = frame.data_ref() {
                if cap.is_some_and(|c| out.len() + data.len() > c) {
                    return Err(Fail::TooLarge { status });
                }
                out.extend_from_slice(data);
                seen.store(out.len(), std::sync::atomic::Ordering::Relaxed);
            }
        }
        Ok(Fetched { status, body: out, content_type })
    };
    match tokio::time::timeout(Duration::from_secs(call.total_secs), exchange).await {
        Ok(r) => r,
        Err(_) => {
            let ms = started.elapsed().as_millis();
            let n = received.load(std::sync::atomic::Ordering::Relaxed);
            Err(Fail::Transport(format!("Operation timed out after {ms} milliseconds with {n} bytes received")))
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// ai-spend-guard.php

/// `getenv($name)` (tests can override it for their own thread).
pub fn getenv(name: &str) -> Option<String> {
    #[cfg(test)]
    {
        if let Some(v) = TEST_ENV.with(|m| m.borrow().get(name).cloned()) {
            return v;
        }
    }
    std::env::var(name).ok()
}

#[cfg(test)]
thread_local! {
    static TEST_ENV: std::cell::RefCell<HashMap<String, Option<String>>> = std::cell::RefCell::new(HashMap::new());
}

/// Tests only: `getenv($name)` for this thread (`None`: unset).
#[cfg(test)]
pub fn set_test_env(name: &str, value: Option<&str>) {
    TEST_ENV.with(|m| m.borrow_mut().insert(name.to_string(), value.map(str::to_string)));
}

/// `aiSpendLimit($name, $default)`.
pub fn spend_limit(name: &str, default: i64) -> i64 {
    match getenv(name) {
        Some(v) => {
            let t = super::router_steps::php_trim(&v);
            if !t.is_empty() && t.len() <= 7 && t.bytes().all(|b| b.is_ascii_digit()) {
                t.parse().unwrap_or(default)
            } else {
                default
            }
        }
        None => default,
    }
}

/// APCu-like counters of this process: an increment keeps the entry's first expiry.
struct Counters(HashMap<String, (i64, i64)>);

#[cfg(not(test))]
fn with_counters<T>(f: impl FnOnce(&mut Counters) -> T) -> T {
    static C: OnceLock<Mutex<Counters>> = OnceLock::new();
    let mut g = C.get_or_init(|| Mutex::new(Counters(HashMap::new()))).lock().unwrap_or_else(|p| p.into_inner());
    f(&mut g)
}

#[cfg(test)]
thread_local! {
    static COUNTERS: std::cell::RefCell<Counters> = std::cell::RefCell::new(Counters(HashMap::new()));
}

/// Tests keep one counter store per thread (each parity scenario starts from an empty store, as PHP's does).
#[cfg(test)]
fn with_counters<T>(f: impl FnOnce(&mut Counters) -> T) -> T {
    let _ = Mutex::new(()); // keeps the import used in both configurations
    COUNTERS.with(|c| f(&mut c.borrow_mut()))
}

/// `l8CacheInc($key, 1, $ttl)` where PHP has APCu.
pub fn cache_inc(key: &str, ttl: i64, now: i64) -> i64 {
    with_counters(|c| {
        if c.0.len() > 4096 {
            c.0.retain(|_, (_, exp)| now <= *exp);
        }
        match c.0.get_mut(key) {
            Some((n, exp)) if now <= *exp => {
                *n += 1;
                *n
            }
            _ => {
                c.0.insert(key.to_string(), (1, now + ttl));
                1
            }
        }
    })
}

/// What `aiSpendGuard` refuses with.
#[derive(Debug, Clone, PartialEq)]
pub struct Quota {
    pub error: &'static str,
    pub retry_after: i64,
    pub scope: &'static str,
}

impl Quota {
    pub fn code(&self) -> &'static str {
        "ai_quota"
    }
}

/// `aiSpendIdentity()`.
pub fn spend_identity(ctx: &Ctx) -> Step<String> {
    if let Some(d) = step!(auth::period_data(ctx)) {
        if let Some(Value::String(t)) = d.get("token") {
            if !t.is_empty() && t != "0" {
                return Step::Go(format!("p:{}", gates::sha256_hex(t.as_bytes())));
            }
        }
    }
    let ip = step!(security::client_ip(ctx));
    Step::Go(format!("i:{}", gates::sha256_hex(ip.as_bytes())))
}

pub fn spend_guard_at(channel: &str, identity: &str, pro: bool, now: i64) -> Option<Quota> {
    let day = chrono::DateTime::from_timestamp(now, 0).map(|d| d.format("%Y%m%d").to_string()).unwrap_or_default();
    let retry = (86400 - now.rem_euclid(86400)).max(60);
    let user = if pro { spend_limit("L8_AI_ENV_DAILY_LIMIT_PRO", 200) } else { spend_limit("L8_AI_ENV_DAILY_LIMIT", 40) };
    let global = spend_limit("L8_AI_ENV_GLOBAL_DAILY", 1000);
    let deny = |scope: &'static str, error: &'static str| Some(Quota { error, retry_after: retry, scope });
    if user == 0 || global == 0 {
        return deny("global", "El asistente con IA del servidor está desactivado por ahora.");
    }
    if cache_inc(&format!("aispend:{channel}:{day}:global"), 90000, now) > global {
        return deny("global", "Se alcanzó el límite diario del asistente con IA. Vuelve mañana o conecta tu propia cuenta.");
    }
    if cache_inc(&format!("aispend:{channel}:{day}:{}", gates::sha256_hex(identity.as_bytes())), 90000, now) > user {
        return deny("user", "Alcanzaste tu límite diario del asistente con IA. Vuelve mañana o conecta tu propia cuenta.");
    }
    None
}

// ---------------------------------------------------------------------------------------------------------------------
// Router steps

/// Paths whose handlers run router.php's steps themselves (`core::api_php::runs_router_steps` asks here), so they can
/// hand a request to PHP before anything is counted.
pub fn runs_router_steps(path: &str) -> bool {
    matches!(
        path,
        "/api/groq-chat" | "/api/ai" | "/api/ai/status" | "/api/ai/providers" | "/api/ai/oauth/start" | "/api/ai/oauth/callback" | "/api/ai/login"
            | "/api/ai/logout" | "/api/ai/chat" | "/api/ai/complete" | "/api/notebook-ai" | "/api/anatomy/status" | "/api/anatomy/generate"
    ) || path.starts_with("/api/notebook-ai/")
        || path.starts_with("/api/pi-agent/")
        || path.starts_with("/api/diagram-design/")
        || path.starts_with("/api/skill-chat/")
}

/// router.php from the generic period guard to the web bootstrap and its `OPTIONS` 204: the steps before
/// `/api/groq-chat` (and the first half of `api_php::preamble`).
pub async fn router_web_steps(state: &crate::State, ctx: &mut Ctx) -> Step<()> {
    let path = ctx.path.clone();
    if !gates::period_bootstrap_route(&path) && gates::period_guard_path(&path) {
        step!(super::router_steps::period_guard(state, ctx, gates::period_requires_pro(&path), gates::period_peak(&path)).await);
    }
    step!(super::router_steps::pqa_require_permit_for_mutation(ctx, &path));
    step!(security::bootstrap(ctx, "web"));
    if ctx.method.as_str() == "OPTIONS" {
        let mut reply = ctx.out.clone();
        reply.status = 204;
        return Step::Halt(super::router_steps::with_default_content_type(reply));
    }
    Step::Go(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_parse_like_php() {
        set_test_env("L8_AI_ENV_DAILY_LIMIT", Some(" 12 "));
        assert_eq!(spend_limit("L8_AI_ENV_DAILY_LIMIT", 40), 12);
        set_test_env("L8_AI_ENV_DAILY_LIMIT", Some("12345678"));
        assert_eq!(spend_limit("L8_AI_ENV_DAILY_LIMIT", 40), 40);
        set_test_env("L8_AI_ENV_DAILY_LIMIT", Some("-1"));
        assert_eq!(spend_limit("L8_AI_ENV_DAILY_LIMIT", 40), 40);
        set_test_env("L8_AI_ENV_DAILY_LIMIT", Some(""));
        assert_eq!(spend_limit("L8_AI_ENV_DAILY_LIMIT", 40), 40);
        set_test_env("L8_AI_ENV_DAILY_LIMIT", None);
        assert_eq!(spend_limit("L8_AI_ENV_DAILY_LIMIT", 40), 40);
    }

    #[test]
    fn guard_counts_global_then_user() {
        set_test_env("L8_AI_ENV_DAILY_LIMIT", Some("2"));
        set_test_env("L8_AI_ENV_GLOBAL_DAILY", Some("3"));
        let now = 1_766_000_000;
        assert_eq!(spend_guard_at("t", "a", false, now), None);
        assert_eq!(spend_guard_at("t", "a", false, now), None);
        assert_eq!(spend_guard_at("t", "a", false, now).unwrap().scope, "user");
        let q = spend_guard_at("t", "b", false, now).unwrap();
        assert_eq!((q.scope, q.retry_after), ("global", 86400 - now % 86400));
        set_test_env("L8_AI_ENV_GLOBAL_DAILY", Some("0"));
        assert_eq!(spend_guard_at("t", "c", false, now).unwrap().error, "El asistente con IA del servidor está desactivado por ahora.");
        set_test_env("L8_AI_ENV_DAILY_LIMIT", None);
        set_test_env("L8_AI_ENV_GLOBAL_DAILY", None);
        // Pro has its own limit; the next day starts again.
        set_test_env("L8_AI_ENV_DAILY_LIMIT_PRO", Some("1"));
        assert_eq!(spend_guard_at("u", "p", true, now), None);
        assert!(spend_guard_at("u", "p", true, now).is_some());
        assert_eq!(spend_guard_at("u", "p", true, now + 86400), None);
        set_test_env("L8_AI_ENV_DAILY_LIMIT_PRO", None);
        assert_eq!(spend_guard_at("v", "x", false, 86399).unwrap_or(Quota { error: "", retry_after: 0, scope: "" }).retry_after, 0);
    }

    #[test]
    fn retry_at_least_a_minute() {
        set_test_env("L8_AI_ENV_GLOBAL_DAILY", Some("0"));
        assert_eq!(spend_guard_at("w", "x", false, 86399).unwrap().retry_after, 60);
        set_test_env("L8_AI_ENV_GLOBAL_DAILY", None);
    }
}
