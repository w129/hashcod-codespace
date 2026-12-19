//! supabase.php's REST and Storage client, as the File Vault routes use it: `supabaseConfig`, `supabaseRequest` (with
//! its circuit breaker), `supabaseDbSelect`, `supabaseDbUpsert`, `supabaseDbDelete` (the soft delete),
//! `supabaseStorageDownload`, `supabaseSyncFileRecord`, `supabaseLogActivity` and `authPepper`.
//!
//! The request Supabase receives is the one PHP's curl sent: same URL (`<SUPABASE_URL>/<path>`), method, headers in
//! order (`apikey`, `Accept`, `Content-Type` unless empty, `Authorization: Bearer` for a key that is not `sb_…`, then the
//! caller's), body (`json_encode` without flags for JSON), timeouts (2 s to connect, 5 s in all unless the caller gives
//! another), no redirects followed and no retries. The answer is read as PHP reads it (`ok` for 2xx, the body decoded
//! as JSON, or kept as text when it is not JSON).
//!
//! The circuit breaker lives in PHP's cache (`sb_circuit_breaker`): APCu in production (each PHP process its own), Redis
//! when the shared state is configured, files otherwise. Callers check `breaker_pristine` before anything is counted
//! or written and hand the request to PHP unless the breaker is in its untouched state (no Redis, no cache file): then
//! Rust is a PHP process whose cache is cold, and keeps the breaker in the cache files exactly as PHP's file cache does
//! (where PHP has APCu nothing reads those files, as nothing reads a fresh PHP process's memory). The one thing not
//! reproduced byte for byte is the text of a transport error (curl's own message), which only ever reaches the
//! breaker's `last_reason` in that file.

use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;

use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Bytes;
use hyper::header::HeaderValue;
use hyper::{Method, Request, Uri};
use serde_json::{json, Map, Value};

use super::gates::{l8_cache_file_get, php_intval, sha256_hex};
use super::phpjson::{self, NeedsPhp};
use super::router_steps::{gmdate_c, secret_get};
use super::{Ctx, Step};
use crate::step;

const BREAKER_KEY: &str = "sb_circuit_breaker";
/// The largest answer read (PHP has no cap but its 512 MB memory limit).
const MAX_ANSWER: usize = 600 << 20;

/// `supabaseConfig()`.
#[derive(Debug, Clone)]
pub struct Cfg {
//! The platform's Supabase client (supabase.php), for the routes that read and write Supabase Storage and PostgREST:
//! `supabaseConfig`, `supabaseRequest` with its circuit breaker, `supabaseEnsureBucket`, `supabaseStorageUpload` /
//! `supabaseStorageDownload`, `supabaseDbRequest` / `supabaseDbSelect` / `supabaseDbUpsert`, and `authPepper` (auth.php),
//! which reads the pepper from Storage when Supabase is configured.
//! Each request is the one PHP's curl sends: same method, URL (`<url>/<path>`), headers in the same order (`apikey`,
//! `Accept`, `Content-Type` when set, `Authorization: Bearer` for keys not starting `sb_`, then the caller's), body
//! (`json_encode` with PHP's default flags for JSON content), 2 s to connect and the caller's total timeout (5 s by
//! default). The result has PHP's shape: `ok` for a 2xx status, `status` 0 on a transport failure, `error` from the
//! decoded body's `message` / `error` or the raw text, `body` decoded (the raw text when it is not JSON).
//! The circuit breaker lives in PHP's cache (`l8CacheGet('sb_circuit_breaker')`). Where PHP keeps that cache in files (no
//! APCu) this module reads and writes the same shard file with the same transitions; where PHP has APCu (production) the
//! file is this process's own breaker, as a PHP worker with a cold cache would start CLOSED. With the shared Redis state
//! configured PHP keeps it in Redis: callers check `ready()` first and hand those requests to PHP.
//! Not exact: a transport failure's error text is curl's (`Failed to connect to … after N ms: …`); this module writes
//! the same messages for the common failures (refused, unresolved host, timeouts), with its own millisecond counts.
use std::time::{Duration, Instant};
use http_body_util::{BodyExt, Full};
use hyper::{Method, Request};
use hyper_rustls::HttpsConnector;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::Client as HyperClient;
use hyper_util::rt::TokioExecutor;
use super::env::{php_trim, Env};
use super::{phpjson, security, Step};
type HttpsClient = HyperClient<HttpsConnector<HttpConnector>, Full<Bytes>>;
/// `CURLOPT_CONNECTTIMEOUT` of `supabaseRequest`.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
fn build_client(pooled: bool) -> HttpsClient {
        let mut http = HttpConnector::new();
        http.enforce_http(false);
        http.set_nodelay(true);
        http.set_connect_timeout(Some(CONNECT_TIMEOUT));
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        let https = hyper_rustls::HttpsConnectorBuilder::new()
            .with_provider_and_webpki_roots(provider)
            .expect("ring supports the default TLS versions")
            .https_or_http()
            .enable_http1()
            .wrap_connector(http);
        let mut b = HyperClient::builder(TokioExecutor::new());
        b.pool_idle_timeout(Duration::from_secs(30));
        if !pooled {
            b.pool_max_idle_per_host(0);
        }
        b.build(https)
}
fn client() -> &'static HttpsClient {
    static CLIENT: OnceLock<HttpsClient> = OnceLock::new();
    CLIENT.get_or_init(|| build_client(true))
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    pub url: String,
    pub publishable_key: String,
    pub secret_key: String,
    pub bucket: String,
    pub configured: bool,
}

/// `supabaseConfig()`: `Php` where `loadEnvFile()` would read a file Rust does not, or a value is in a store only PHP
/// reads.
pub fn config(ctx: &Ctx) -> Step<Cfg> {
    if super::supabase_cfg::env_files_present(&ctx.env) {
        return Step::Php;
    }
    let url = step!(secret_get(ctx, "SUPABASE_URL", "")).trim_end_matches('/').to_string();
    let mut publishable_key = step!(secret_get(ctx, "SUPABASE_PUBLISHABLE_KEY", ""));
    let mut secret_key = step!(secret_get(ctx, "SUPABASE_SECRET_KEY", ""));
    if publishable_key.is_empty() {
        publishable_key = step!(secret_get(ctx, "SUPABASE_ANON_KEY", ""));
    }
    if secret_key.is_empty() {
        secret_key = step!(secret_get(ctx, "SUPABASE_SERVICE_ROLE_KEY", ""));
    }
    let bucket = step!(secret_get(ctx, "SUPABASE_STORAGE_BUCKET", "l8-storage"));
    let configured = !url.is_empty() && (!publishable_key.is_empty() || !secret_key.is_empty());
    // A base URL hyper would not send as curl does (credentials, fragment, other schemes, unparsable): PHP's.
    if configured {
        let Ok(uri) = format!("{url}/x").parse::<Uri>() else { return Step::Php };
        if url.contains('#') || !matches!(uri.scheme_str(), Some("http") | Some("https")) || uri.authority().map_or(true, |a| a.as_str().contains('@') || a.host().is_empty()) {
            return Step::Php;
        }
    }
    Step::Go(Cfg { url, publishable_key, secret_key, bucket: if bucket.is_empty() { "l8-storage".into() } else { bucket }, configured })
}

/* ---------------------------------------------------------------- circuit breaker (cache.php file mode) */

/// Whether PHP's circuit breaker is in its untouched state as far as Rust can know: no shared Redis state and no
/// breaker in the cache files. Anything else is PHP's to decide.
pub fn breaker_pristine(ctx: &Ctx) -> bool {
    !super::security::shared_state_configured() && l8_cache_file_get(ctx, BREAKER_KEY).is_none()
}

fn cache_dir(ctx: &Ctx) -> PathBuf {
    std::env::var("HASHCOD_CACHE_DIR").ok().filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| ctx.env.app_dir.join("data_storage/cache/shards"))
}

/// `l8CacheSet($key, $value, $ttl)` in file mode: `{key, val, exp, saved_at}` written to a temporary file and renamed.
pub fn l8_cache_file_set(ctx: &Ctx, key: &str, value: &Value, ttl: i64) -> bool {
    let now = super::auth::now();
    let dir = cache_dir(ctx);
    super::gates::mkdir_0700(&dir);
    let hash = sha256_hex(format!("l8:{key}").as_bytes());
    let shard = dir.join(&hash[0..2]).join(&hash[2..4]);
    super::gates::mkdir_0700(&shard);
    let path = shard.join(format!("c_{}.json", &hash[4..32]));
    let data = json!({"key": key, "val": value, "exp": if ttl > 0 { now + ttl } else { 0 }, "saved_at": now});
    let encoded = phpjson::encode(&data, phpjson::UNICODE_SLASHES);
    let mut rnd = [0u8; 6];
    getrandom::getrandom(&mut rnd).expect("the OS random source is available");
    let tmp = PathBuf::from(format!("{}.{}.tmp", path.display(), hex(&rnd)));
    if std::fs::write(&tmp, &encoded).is_err() {
        return false;
    }
    let _ = std::fs::rename(&tmp, &path);
    super::state_files::chmod(&path, 0o600);
    true
}

/// `supabaseCircuitBreaker()`.
fn breaker(ctx: &Ctx) -> Map<String, Value> {
    let mut cb = Map::new();
    cb.insert("state".into(), json!("CLOSED"));
    cb.insert("failures".into(), json!(0));
    cb.insert("last_failure".into(), json!(0));
    cb.insert("cooldown".into(), json!(30));
    if let Some(Value::Object(cached)) = l8_cache_file_get(ctx, BREAKER_KEY) {
        if cached.get("state").is_some_and(|s| !s.is_null()) {
            for (k, v) in cached {
                cb.insert(k, v);
            }
        }
    }
    let now = super::auth::now();
    if cb.get("state") == Some(&json!("OPEN")) && now - php_intval(&cb["last_failure"]) >= php_intval(&cb["cooldown"]) {
        cb.insert("state".into(), json!("HALF_OPEN"));
        l8_cache_file_set(ctx, BREAKER_KEY, &Value::Object(cb.clone()), 120);
    }
    cb
}

/// `substr($reason, 0, 100)` (the reasons are ASCII).
fn reason_cut(reason: &str) -> String {
    reason.chars().take(100).collect()
}

/// `supabaseCircuitRecordFailure($reason)`.
fn record_failure(ctx: &Ctx, reason: &str) {
    let mut cb = breaker(ctx);
    let now = super::auth::now();
    if cb.get("state") == Some(&json!("HALF_OPEN")) {
        cb.insert("state".into(), json!("OPEN"));
        cb.insert("cooldown".into(), json!(60));
        cb.insert("last_failure".into(), json!(now));
        cb.insert("last_reason".into(), json!(reason_cut(reason)));
    } else {
        let failures = cb.get("failures").map(php_intval).unwrap_or(0) + 1;
        cb.insert("failures".into(), json!(failures));
        cb.insert("last_failure".into(), json!(now));
        cb.insert("last_reason".into(), json!(reason_cut(reason)));
        if failures >= 3 {
            cb.insert("state".into(), json!("OPEN"));
            cb.insert("cooldown".into(), json!(30));
        }
    }
    l8_cache_file_set(ctx, BREAKER_KEY, &Value::Object(cb), 120);
}

/// `supabaseCircuitRecordSuccess()`.
fn record_success(ctx: &Ctx) {
    let mut cb = breaker(ctx);
    let failures = cb.get("failures").map(super::gates::php_floatval).unwrap_or(0.0);
    if cb.get("state") == Some(&json!("HALF_OPEN")) || failures > 0.0 {
        cb.insert("state".into(), json!("CLOSED"));
        cb.insert("failures".into(), json!(0));
        cb.insert("cooldown".into(), json!(30));
        l8_cache_file_set(ctx, BREAKER_KEY, &Value::Object(cb), 120);
    }
}

/* ---------------------------------------------------------------- supabaseRequest */

/// What `supabaseRequest` sends as its body.
pub enum Payload {
    None,
    /// A PHP array: `json_encode($payload)` (no flags) when the content type is `application/json`.
    Json(Value),
    /// A string, sent as is.
    Raw(Vec<u8>),
}

/// `supabaseRequest`'s options.
pub struct Opts {
    pub method: &'static str,
    pub use_secret: bool,
    /// `content_type` (`''`: no Content-Type header).
    pub content_type: String,
    pub headers: Vec<String>,
    pub body: Payload,
fn secret(env: &Env, name: &str) -> Step<String> {
    match env.secret(name) {
        Ok(v) => Step::Go(v),
        Err(_) => Step::Php,
/// `supabaseConfig()`: `Php` where `loadEnvFile()` would `putenv` an env file, or a secret is in a store only PHP reads.
pub fn config(env: &Env) -> Step<Config> {
    if super::supabase_cfg::env_files_present(env) {
    let url = crate::step!(secret(env, "SUPABASE_URL")).trim_end_matches('/').to_string();
    let mut publishable = crate::step!(secret(env, "SUPABASE_PUBLISHABLE_KEY"));
    let mut secret_key = crate::step!(secret(env, "SUPABASE_SECRET_KEY"));
    if publishable.is_empty() {
        publishable = crate::step!(secret(env, "SUPABASE_ANON_KEY"));
        secret_key = crate::step!(secret(env, "SUPABASE_SERVICE_ROLE_KEY"));
    let mut bucket = crate::step!(secret(env, "SUPABASE_STORAGE_BUCKET"));
    if bucket.is_empty() {
        bucket = "l8-storage".into();
    let configured = !url.is_empty() && (!publishable.is_empty() || !secret_key.is_empty());
    Step::Go(Config { url, publishable_key: publishable, secret_key, bucket, configured })
/// Whether this module answers as PHP would: `Php` with the shared Redis state configured (PHP's cache, and so the
/// circuit breaker, lives there) or where `config` would hand over.
pub fn ready(env: &Env) -> Step<Config> {
    if security::shared_state_configured() {
    config(env)
/// A request body: JSON (`json_encode`d when the content type is `application/json`) or bytes as they are.
#[derive(Debug, Clone)]
pub enum Body {
    Bytes(Vec<u8>),
/// `supabaseRequest`'s `$options`.
#[derive(Debug, Clone)]
    /// `content_type`: `None` is the default `application/json`; `Some("")` sends none.
    pub content_type: Option<String>,
    pub body: Option<Body>,
    pub timeout: u64,
    pub raw_response: bool,
}

impl Opts {
    pub fn new(method: &'static str) -> Opts {
        Opts { method, use_secret: true, content_type: "application/json".into(), headers: Vec::new(), body: Payload::None, timeout: 5, raw_response: false }
    }
}

/// `supabaseRequest`'s result: `ok`, `status` (0 when no HTTP answer), `body` (the decoded JSON; a non-JSON answer as a
/// string) and `raw` (`None` when there was no answer).
#[derive(Debug, Clone)]
pub struct Res {
    pub ok: bool,
    pub status: u16,
    pub body: Option<Value>,
    pub raw: Option<Vec<u8>>,
}

impl Res {
    fn failed(status: u16) -> Res {
        Res { ok: false, status, body: None, raw: None }
    }
    /// `is_array($res['body'])`.
    pub fn body_is_array(&self) -> bool {
        matches!(self.body, Some(Value::Object(_)) | Some(Value::Array(_)))
    }
}

fn client() -> &'static super::hcs::Edge {
    static CLIENT: OnceLock<super::hcs::Edge> = OnceLock::new();
    CLIENT.get_or_init(|| super::hcs::Edge::outbound(Duration::from_secs(2)))
}

/// How curl reports a transfer that got no HTTP answer (only ever stored as the breaker's `last_reason`).
fn curl_error(host: &str, port: u16, timeout: u64, connect_failed: bool, timed_out: bool) -> String {
    if timed_out {
        format!("Operation timed out after {} milliseconds with 0 bytes received", timeout * 1000)
    } else if connect_failed {
        format!("Failed to connect to {host} port {port} after 0 ms: Couldn't connect to server")
    } else {
        "Recv failure: Connection reset by peer".into()
    }
}

/// `supabaseRequest($path, $options)`.
pub async fn request(ctx: &Ctx, cfg: &Cfg, path: &str, opts: Opts) -> Res {
    if breaker(ctx).get("state") == Some(&json!("OPEN")) {
        return Res::failed(503);
    }
    if !cfg.configured {
        return Res::failed(0);
    }
    let key = if opts.use_secret {
        if cfg.secret_key.is_empty() { &cfg.publishable_key } else { &cfg.secret_key }
    } else if cfg.publishable_key.is_empty() {
        &cfg.secret_key
    } else {
        &cfg.publishable_key
    };
    if key.is_empty() {
        return Res::failed(0);
    }
    let url = format!("{}/{}", cfg.url, path.trim_start_matches('/'));
    let Ok(uri) = url.parse::<Uri>() else {
        // curl refuses a malformed URL before connecting: a failure all the same.
        record_failure(ctx, "URL rejected: Malformed input to a URL function");
        return Res::failed(0);
    };
    let authority = uri.authority().expect("checked by config").clone();
    let https = uri.scheme_str() == Some("https");
    let default_port = if https { 443 } else { 80 };
    let port = authority.port_u16().unwrap_or(default_port);
    let host = if port != default_port { format!("{}:{port}", authority.host()) } else { authority.host().to_string() };

    let mut headers: Vec<(String, String)> = vec![("Host".into(), host), ("apikey".into(), key.clone()), ("Accept".into(), "application/json".into())];
    if !opts.content_type.is_empty() {
        headers.push(("Content-Type".into(), opts.content_type.clone()));
    }
    if !key.starts_with("sb_") {
        headers.push(("Authorization".into(), format!("Bearer {key}")));
    }
    for h in &opts.headers {
        if let Some((n, v)) = h.split_once(':') {
            headers.push((n.to_string(), v.trim_start_matches([' ', '\t']).to_string()));
        }
    }
    let body = match opts.body {
        Payload::None => Vec::new(),
        Payload::Raw(b) => b,
        Payload::Json(v) => {
            if opts.content_type == "application/json" {
                phpjson::encode(&v, phpjson::DEFAULT)
            } else {
                phpjson::encode(&v, phpjson::DEFAULT) // a non-string body with another type: never used by the routes
            }
        }
    };
    let method = Method::from_bytes(opts.method.as_bytes()).unwrap_or(Method::GET);
    let mut req = Request::builder().method(method).uri(uri);
    for (n, v) in headers {
        if v.trim_start_matches([' ', '\t', '\n', '\x0B', '\x0C', '\r']).is_empty() {
            continue;
        }
        let Ok(v) = HeaderValue::from_str(&v) else { continue };
        req = req.header(n, v);
    }
    let Ok(req) = req.body(Full::new(Bytes::from(body))) else {
        record_failure(ctx, "URL rejected: Malformed input to a URL function");
        return Res::failed(0);
    };
    let timeout = opts.timeout;
    let exchange = async {
        let resp = client().send(req).await.map_err(|e| e.is_connect())?;
        let status = resp.status().as_u16();
        let raw = Limited::new(resp.into_body(), MAX_ANSWER).collect().await.map_err(|_| false)?.to_bytes().to_vec();
        Ok::<_, bool>((status, raw))
    };
    let (status, raw) = match tokio::time::timeout(Duration::from_secs(timeout.max(1)), exchange).await {
        Ok(Ok(answer)) => answer,
        Ok(Err(connect_failed)) => {
            record_failure(ctx, &curl_error(authority.host(), port, timeout, connect_failed, false));
            return Res::failed(0);
        }
        Err(_) => {
            record_failure(ctx, &curl_error(authority.host(), port, timeout, false, true));
            return Res::failed(0);
        }
    };
    if status >= 500 || status == 429 {
        record_failure(ctx, &format!("HTTP status {status}"));
    } else {
        record_success(ctx);
    }
    let decoded = if !raw.is_empty() && !opts.raw_response {
        match phpjson::decode(&raw) {
            Ok(Some(v)) => Some(v),
            // `null` itself decodes to null without an error.
            Ok(None) if super::php_text::trim(&raw) == b"null" => None,
            Ok(None) | Err(NeedsPhp) => Some(Value::String(String::from_utf8_lossy(&raw).into_owned())),
        }
    } else {
        None
    };
    Res { ok: (200..300).contains(&status), status, body: decoded, raw: Some(raw) }
}

/// `supabaseDbRequest($tablePath, $options)`: the `Prefer` header PHP adds or strips.
pub async fn db_request(ctx: &Ctx, cfg: &Cfg, table_path: &str, mut opts: Opts) -> Res {
    let has_prefer = opts.headers.iter().any(|h| h.len() >= 7 && h[..7].eq_ignore_ascii_case("prefer:"));
    if opts.method == "GET" {
        opts.headers.retain(|h| !(h.len() >= 7 && h[..7].eq_ignore_ascii_case("prefer:")));
    } else if !has_prefer {
        opts.headers.push(if opts.method == "POST" { "Prefer: resolution=merge-duplicates,return=representation".into() } else { "Prefer: return=minimal".into() });
    }
    request(ctx, cfg, &format!("rest/v1/{}", table_path.trim_start_matches('/')), opts).await
}

/// `supabaseDbSelect($table, $query)`.
pub async fn db_select(ctx: &Ctx, cfg: &Cfg, table: &str, query: &str) -> Res {
    let q = if query.is_empty() { String::new() } else { format!("?{}", query.trim_start_matches('?')) };
    db_request(ctx, cfg, &format!("{table}{q}"), Opts::new("GET")).await
}

/// `supabaseDbUpsert($table, $rows, $onConflict)` (rows not empty).
pub async fn db_upsert(ctx: &Ctx, cfg: &Cfg, table: &str, rows: Vec<Value>, on_conflict: &str) -> Res {
    let mut opts = Opts::new("POST");
    opts.headers.push("Prefer: resolution=merge-duplicates,return=minimal".into());
    opts.body = Payload::Json(Value::Array(rows));
    db_request(ctx, cfg, &format!("{table}?on_conflict={}", super::gates::rawurlencode(on_conflict)), opts).await
}

/// `supabaseDbDelete($table, $query)`: the soft delete (`is_deleted`, `deleted_at`).
pub async fn db_soft_delete(ctx: &Ctx, cfg: &Cfg, table: &str, query: &str) -> Res {
    let q = if query.is_empty() { String::new() } else { format!("?{}", query.trim_start_matches('?')) };
    let mut opts = Opts::new("PATCH");
    opts.headers.push("Prefer: return=minimal".into());
    let mut body = Map::new();
    body.insert("is_deleted".into(), json!(true));
    body.insert("deleted_at".into(), json!(gmdate_c(super::auth::now()).unwrap_or_default()));
    opts.body = Payload::Json(Value::Object(body));
    db_request(ctx, cfg, &format!("{table}{q}"), opts).await
}

/// `ltrim(str_replace('\\', '/', $objectPath), '/')`.
pub fn object_path(object: &str) -> String {
    object.replace('\\', "/").trim_start_matches('/').to_string()
}

/// `supabaseStorageDownload($objectPath)`: `ok` and the raw bytes.
pub async fn storage_download(ctx: &Ctx, cfg: &Cfg, object: &str) -> Res {
    let mut opts = Opts::new("GET");
    opts.content_type = String::new();
    opts.raw_response = true;
    opts.timeout = 120;
    request(ctx, cfg, &format!("storage/v1/object/{}/{}", super::gates::rawurlencode(&cfg.bucket), object_path(object)), opts).await
}

/* ---------------------------------------------------------------- activity log */

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `authMasterPepper()`.
pub fn master_pepper() -> String {
    sha256_hex(b"l8_auth_master_pepper_pqc_HASHCOD_PQC_MASTER_PEPPER_V1_2026_STABLE_SUPABASE_PERSISTENCE")
}

/// One request's view of supabase.php: its configuration and `authPepper()`'s static cache.
pub struct Supa {
    pub cfg: Cfg,
    local_pepper: String,
    pepper: Option<String>,
}

impl Supa {
    /// Reads everything that could need PHP (configuration, the local pepper) before anything is counted or written.
    pub fn new(ctx: &Ctx) -> Step<Supa> {
        let cfg = step!(config(ctx));
        let local_pepper = step!(secret_get(ctx, "L8_AUTH_PEPPER", ""));
        Step::Go(Supa { cfg, local_pepper, pepper: None })
    }

    /// `authPepper()`: the configured pepper, else the one kept in Supabase Storage (`meta/auth_pepper`), else the
    /// permanent master pepper.
    pub async fn auth_pepper(&mut self, ctx: &Ctx) -> String {
        if let Some(p) = &self.pepper {
            return p.clone();
        }
        let mut pepper = self.local_pepper.clone();
        if pepper.is_empty() && self.cfg.configured {
            let remote = storage_download(ctx, &self.cfg, "meta/auth_pepper").await;
            if remote.ok {
                let raw = remote.raw.unwrap_or_default();
                let t = super::php_text::trim(&raw);
                if !t.is_empty() {
                    pepper = String::from_utf8_lossy(t).into_owned();
                }
            }
        }
        if pepper.is_empty() {
            pepper = master_pepper();
        }
        self.pepper = Some(pepper.clone());
        pepper
    }

    /// `supabaseLogActivity($action, $target, $payload, $accountKey)` with a non-empty account key: one line in
    /// `data_storage/activity_logs/<account>/<Y-m>.jsonl` and one queued mutation in `data_storage/sync_queue/`.
    pub async fn log_activity(&mut self, ctx: &Ctx, action: &str, target: &[u8], payload: Value, acct: &str) {
        let now = super::auth::now();
        let mut rnd = [0u8; 8];
        getrandom::getrandom(&mut rnd).expect("the OS random source is available");
        let id = format!("act_{}_{now}", hex(&rnd));
        let pepper = self.auth_pepper(ctx).await;
        let ip_hash = sha256_hex(format!("{}{pepper}", ctx.remote_addr).as_bytes());
        let ua_raw = ctx.headers.get("user-agent").map(|v| v.as_bytes().to_vec()).unwrap_or_default();
        let ua = &ua_raw[..ua_raw.len().min(200)];
        let target = &target[..target.len().min(255)];
        let created = gmdate_c(now).unwrap_or_default();
        // json_encode fails on bytes that are not UTF-8: PHP then writes "\n" to the log and an empty queue file.
        let row = match (std::str::from_utf8(target), std::str::from_utf8(ua)) {
            (Ok(t), Ok(u)) => {
                let mut row = Map::new();
                row.insert("id".into(), json!(id));
                row.insert("account_key".into(), json!(acct));
                row.insert("action".into(), json!(action));
                row.insert("target".into(), json!(t));
                row.insert("payload".into(), payload);
                row.insert("ip_hash".into(), json!(ip_hash));
                row.insert("user_agent".into(), json!(u));
                row.insert("status".into(), json!("ok"));
                row.insert("created_at".into(), json!(created));
                Some(Value::Object(row))
            }
            _ => None,
        };
        let log_dir = ctx.env.app_dir.join("data_storage/activity_logs").join(super::gates::rawurlencode(acct));
        super::gates::mkdir_0700(&log_dir);
        let month = created.get(..7).unwrap_or("").to_string();
        let mut line = row.as_ref().map(|r| phpjson::encode(r, phpjson::UNICODE)).unwrap_or_default();
        line.push(b'\n');
        {
            use std::io::Write;
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log_dir.join(format!("{month}.jsonl"))) {
                let _ = f.write_all(&line);
            }
        }
        // supabaseQueueSyncMutation('l8_activity_log', 'upsert', $row)
        let queue = ctx.env.app_dir.join("data_storage/sync_queue");
        super::gates::mkdir_0700(&queue);
        let mut rnd6 = [0u8; 6];
        getrandom::getrandom(&mut rnd6).expect("the OS random source is available");
        let qid = format!("mut_{now}_{}", hex(&rnd6));
        let content = match row {
            Some(row) => {
                let item = json!({"id": qid, "table": "l8_activity_log", "action": "upsert", "payload": row, "queued_at": created});
                super::api_php::encode_pretty(&item, phpjson::UNICODE)
            }
            None => Vec::new(),
        };
        let path = queue.join(format!("{qid}.json"));
        // file_put_contents($path, $json, LOCK_EX): opened without truncating, locked, then emptied and written.
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).write(true).truncate(false).open(&path) {
            use std::io::Write;
            if f.lock().is_ok() {
                let _ = f.set_len(0);
                let _ = f.write_all(&content);
                let _ = f.unlock();
            }
        }
    }

    /// `supabaseSyncFileRecord($file, $accountKey)`: the `l8_files` upsert and its `FILE_SYNC` log line. Returns the
    /// upsert's result (`$record['db']`).
    #[allow(clippy::too_many_arguments)]
    pub async fn sync_file_record(&mut self, ctx: &Ctx, acct: &str, id: &str, filename: &str, mime: &str, size: i64, hash: &str, object: &str, upload_date: &str, meta: Value) -> Res {
        let mut row = Map::new();
        row.insert("id".into(), json!(id));
        row.insert("account_key".into(), json!(acct));
        row.insert("filename".into(), json!(filename));
        row.insert("mime_type".into(), json!(mime));
        row.insert("size_bytes".into(), json!(size));
        row.insert("hash".into(), json!(hash));
        row.insert("storage_path".into(), json!(object));
        row.insert("supabase_object".into(), json!(object));
        row.insert("meta".into(), meta);
        row.insert("is_deleted".into(), json!(false));
        row.insert("deleted_at".into(), Value::Null);
        row.insert("upload_date".into(), json!(upload_date));
        let db = db_upsert(ctx, &self.cfg, "l8_files", vec![Value::Object(row)], "id").await;
        let mut payload = Map::new();
        payload.insert("size".into(), json!(size));
        payload.insert("mime".into(), json!(mime));
        self.log_activity(ctx, "FILE_SYNC", filename.as_bytes(), Value::Object(payload), acct).await;
        db
    }
        Opts { method, use_secret: true, content_type: None, headers: Vec::new(), body: None, timeout: 5, raw_response: false }
/// `supabaseRequest`'s result.
#[derive(Debug, Clone, PartialEq)]
    pub status: i64,
    /// `error`: `null`, the decoded body's `message` / `error` (any JSON value), or the raw text.
    pub error: Value,
    /// `body`: the decoded body (`null` when there was none), or the raw text when it is not JSON.
    pub body: Value,
    /// The result came from the circuit breaker, without a network call.
    pub breaker_open: bool,
    fn failed(status: i64, error: &str) -> Res {
        Res { ok: false, status, error: Value::String(error.into()), body: Value::Null, raw: None, breaker_open: false }
/* ------------------------------------------------------------ the breaker (cache.php) ------------------------------------------------------------ */
fn cache_dir(app: &std::path::Path) -> PathBuf {
    std::env::var("HASHCOD_CACHE_DIR").ok().filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| app.join("data_storage/cache/shards"))
/// `l8CacheShardPath($key)` (creating its directories, as PHP does on every read and write).
fn shard_path(app: &std::path::Path, key: &str) -> PathBuf {
    let hash = super::gates::sha256_hex(format!("l8:{key}").as_bytes());
    let dir = cache_dir(app).join(&hash[0..2]).join(&hash[2..4]);
    super::state_files::mkdir_0700(&dir);
    dir.join(format!("c_{}.json", &hash[4..32]))
fn now() -> i64 {
    super::auth::now()
/// `l8CacheGet($key)` from the shard file.
fn cache_get(app: &std::path::Path, key: &str) -> Option<Value> {
    let path = shard_path(app, key);
    let raw = std::fs::read(&path).ok().filter(|r| !r.is_empty())?;
    let decoded = phpjson::decode(&raw).ok().flatten()?;
    let obj = decoded.as_object()?;
    let val = obj.get("val")?.clone();
    let exp = obj.get("exp").filter(|e| !e.is_null())?;
    let exp = super::gates::php_intval(exp);
    if exp != 0 && exp < now() {
        let _ = std::fs::remove_file(&path);
        return None;
    Some(val)
/// `l8CacheSet($key, $value, $ttl)` into the shard file (temporary file, rename, chmod 0600).
pub fn cache_set(app: &std::path::Path, key: &str, value: &Value, ttl: i64) -> bool {
    let path = shard_path(app, key);
    let t = now();
    let exp = if ttl > 0 { t + ttl } else { 0 };
    let data = json!({"key": key, "val": value, "exp": exp, "saved_at": t});
    let json = phpjson::encode(&data, phpjson::UNICODE_SLASHES);
    let mut rnd = [0u8; 6];
    getrandom::getrandom(&mut rnd).expect("the OS random source is available");
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(format!(".{}.tmp", rnd.iter().map(|b| format!("{b:02x}")).collect::<String>()));
    let tmp = PathBuf::from(tmp);
    if std::fs::write(&tmp, json).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
        super::state_files::chmod(&path, 0o600);
        return true;
    false
/// `supabaseCircuitBreaker()`.
fn breaker(app: &std::path::Path) -> Map<String, Value> {
    let mut cb = Map::new();
    cb.insert("state".into(), json!("CLOSED"));
    cb.insert("failures".into(), json!(0));
    cb.insert("last_failure".into(), json!(0));
    cb.insert("cooldown".into(), json!(30));
    if let Some(Value::Object(cached)) = cache_get(app, BREAKER_KEY) {
        if cached.get("state").is_some_and(|s| !s.is_null()) {
            for (k, v) in cached {
                cb.insert(k, v);
    let t = now();
    if cb.get("state") == Some(&json!("OPEN")) {
        let last = super::gates::php_intval(cb.get("last_failure").unwrap_or(&Value::Null));
        let cooldown = super::gates::php_intval(cb.get("cooldown").unwrap_or(&Value::Null));
        if t - last >= cooldown {
            cb.insert("state".into(), json!("HALF_OPEN"));
            cache_set(app, BREAKER_KEY, &Value::Object(cb.clone()), 120);
    cb
/// `substr($reason, 0, 100)`; a cut inside a UTF-8 character would make PHP's `json_encode` fail (nothing is written),
/// which the curl messages and statuses here never produce.
fn reason_prefix(reason: &str) -> String {
    let mut end = reason.len().min(100);
    while !reason.is_char_boundary(end) {
        end -= 1;
    reason[..end].to_string()
fn record_failure(app: &std::path::Path, reason: &str) {
    let mut cb = breaker(app);
    let t = now();
    if cb.get("state") == Some(&json!("HALF_OPEN")) {
        cb.insert("state".into(), json!("OPEN"));
        cb.insert("cooldown".into(), json!(60));
        cb.insert("last_failure".into(), json!(t));
        cb.insert("last_reason".into(), json!(reason_prefix(reason)));
        let failures = super::gates::php_intval(cb.get("failures").unwrap_or(&Value::Null)) + 1;
        cb.insert("failures".into(), json!(failures));
        cb.insert("last_failure".into(), json!(t));
        cb.insert("last_reason".into(), json!(reason_prefix(reason)));
        if failures >= 3 {
            cb.insert("state".into(), json!("OPEN"));
            cb.insert("cooldown".into(), json!(30));
    cache_set(app, BREAKER_KEY, &Value::Object(cb), 120);
fn record_success(app: &std::path::Path) {
    let mut cb = breaker(app);
    let failures = cb.get("failures").map(super::gates::php_intval).unwrap_or(0);
    if cb.get("state") == Some(&json!("HALF_OPEN")) || failures > 0 {
        cb.insert("state".into(), json!("CLOSED"));
        cb.insert("failures".into(), json!(0));
        cb.insert("cooldown".into(), json!(30));
        cache_set(app, BREAKER_KEY, &Value::Object(cb), 120);
/// `supabaseCircuitBreaker()['state']`, as `supabaseHealthCheck` reads it.
pub fn breaker_state(app: &std::path::Path) -> String {
    breaker(app).get("state").map(|v| super::gates::php_str(v)).unwrap_or_default()
/* ------------------------------------------------------------ requests ------------------------------------------------------------ */
/// The Supabase client of one request: its configuration and the per-request statics PHP keeps
/// (`supabaseEnsureBucket`'s result, `authPepper`'s value).
pub struct Supabase {
    pub cfg: Config,
    app: PathBuf,
    /// A client of its own, without pooled connections (for a body produced on its own thread and runtime).
    own: Option<HttpsClient>,
    ensured: Option<Ensured>,
/// `supabaseEnsureBucket()`'s result.
#[derive(Debug, Clone, PartialEq)]
pub struct Ensured {
    pub error: Value,
/// curl's message for a failed transfer (`curl_error`), as libcurl 8 writes the common ones.
fn curl_error(url: &hyper::Uri, err: &(dyn std::error::Error + 'static), started: Instant) -> String {
    let ms = started.elapsed().as_millis();
    let host = url.host().unwrap_or("").to_string();
    let port = url.port_u16().unwrap_or(if url.scheme_str() == Some("https") { 443 } else { 80 });
    let mut text = err.to_string();
    let mut source = err.source();
    while let Some(s) = source {
        text.push_str(": ");
        text.push_str(&s.to_string());
        source = s.source();
    let lower = text.to_ascii_lowercase();
    if lower.contains("dns error") || lower.contains("failed to lookup") || lower.contains("name or service not known") {
        format!("Could not resolve host: {host}")
    } else if lower.contains("timed out") || lower.contains("timeout") {
        format!("Failed to connect to {host} port {port} after {ms} ms: Timeout was reached")
    } else if lower.contains("tls") || lower.contains("certificate") {
        format!("SSL certificate problem: {text}")
        format!("Failed to connect to {host} port {port} after {ms} ms: Couldn't connect to server")
impl Supabase {
    pub fn new(env: &Env, cfg: Config) -> Supabase {
        Supabase { cfg, app: env.app_dir.clone(), own: None, ensured: None, pepper: None }
    /// A client for a thread and runtime of its own: no connection is shared with the server's runtime.
    pub fn detached(env: &Env, cfg: Config) -> Supabase {
        Supabase { own: Some(build_client(false)), ..Supabase::new(env, cfg) }
    pub fn bucket(&self) -> &str {
        &self.cfg.bucket
    /// `supabaseRequest($path, $options)`.
    pub async fn request(&self, path: &str, opts: Opts) -> Res {
        if breaker(&self.app).get("state") == Some(&json!("OPEN")) {
            let mut r = Res::failed(503, "Supabase Circuit Breaker is OPEN (degraded mode, using local fallback)");
            r.breaker_open = true;
            return r;
        let cfg = &self.cfg;
        if !cfg.configured {
            return Res::failed(0, "Supabase no configurado. Define SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY / SUPABASE_SECRET_KEY");
        let api_key = if opts.use_secret {
            if cfg.secret_key.is_empty() { &cfg.publishable_key } else { &cfg.secret_key }
        } else if cfg.publishable_key.is_empty() {
            &cfg.secret_key
        } else {
            &cfg.publishable_key
        if api_key.is_empty() {
            return Res::failed(0, "Falta API key de Supabase");
        let method = opts.method.to_ascii_uppercase();
        let url = format!("{}/{}", cfg.url, path.trim_start_matches('/'));
        let content_type = opts.content_type.clone().unwrap_or_else(|| "application/json".into());
        let mut headers: Vec<(String, String)> = vec![("apikey".into(), api_key.clone()), ("Accept".into(), "application/json".into())];
        if !content_type.is_empty() {
            headers.push(("Content-Type".into(), content_type.clone()));
        if !api_key.starts_with("sb_") {
            headers.push(("Authorization".into(), format!("Bearer {api_key}")));
        for h in &opts.headers {
            if let Some((n, v)) = h.split_once(':') {
                headers.push((n.trim().to_string(), v.trim_start().to_string()));
        let body: Option<Vec<u8>> = match &opts.body {
            None => None,
            Some(Body::Bytes(b)) => Some(b.clone()),
            Some(Body::Json(v)) => Some(if content_type == "application/json" {
                phpjson::encode(v, phpjson::DEFAULT)
                match v {
                    Value::String(s) => s.clone().into_bytes(),
                    other => phpjson::encode(other, phpjson::DEFAULT),
            }),
        // curl sends a form type with POSTFIELDS when no Content-Type header was given.
        if body.is_some() && content_type.is_empty() {
            headers.push(("Content-Type".into(), "application/x-www-form-urlencoded".into()));
        let Ok(uri) = url.parse::<hyper::Uri>() else {
            record_failure(&self.app, "URL using bad/illegal format or missing URL");
            return Res::failed(0, "URL using bad/illegal format or missing URL");
        let mut builder = Request::builder().method(Method::from_bytes(method.as_bytes()).unwrap_or(Method::GET)).uri(uri.clone());
        for (n, v) in &headers {
            builder = builder.header(n.as_str(), v.as_str());
        let Ok(req) = builder.body(Full::new(Bytes::from(body.unwrap_or_default()))) else {
            return Res::failed(0, "Error cURL");
        let started = Instant::now();
        let timeout = Duration::from_secs(opts.timeout.max(1));
        let call = async {
            let resp = self.own.as_ref().unwrap_or_else(|| client()).request(req).await.map_err(|e| curl_error(&uri, &e, started))?;
            let status = resp.status().as_u16() as i64;
            let mut body = resp.into_body();
            let mut out = Vec::new();
            while let Some(frame) = body.frame().await {
                let frame = frame.map_err(|_| "Recv failure: Connection reset by peer".to_string())?;
                if let Some(data) = frame.data_ref() {
                    out.extend_from_slice(data);
            Ok::<_, String>((status, out))
        let (status, raw) = match tokio::time::timeout(timeout, call).await {
            Ok(Ok(v)) => v,
            Ok(Err(e)) => {
                record_failure(&self.app, &e);
                return Res::failed(0, &e);
            Err(_) => {
                let e = format!("Operation timed out after {} milliseconds with 0 bytes received", started.elapsed().as_millis());
                record_failure(&self.app, &e);
                return Res::failed(0, &e);
        if status >= 500 || status == 429 {
            record_failure(&self.app, &format!("HTTP status {status}"));
        } else {
            record_success(&self.app);
        let decoded = if !raw.is_empty() && !opts.raw_response {
            match phpjson::decode(&raw) {
                Ok(Some(v)) => v,
                Ok(None) => {
                    if serde_json::from_slice::<Value>(&raw).is_ok_and(|v| v.is_null()) {
                        Value::Null
                    } else {
                        Value::String(String::from_utf8_lossy(&raw).into_owned())
                    }
                Err(_) => Value::String(String::from_utf8_lossy(&raw).into_owned()),
        } else {
            Value::Null
        let ok = (200..300).contains(&status);
        let raw_text = Value::String(String::from_utf8_lossy(&raw).into_owned());
        let error = if ok {
            Value::Null
        } else if phpjson::is_array(&decoded) {
            match phpjson::get(&decoded, "message").filter(|v| !v.is_null()).or_else(|| phpjson::get(&decoded, "error").filter(|v| !v.is_null())) {
                Some(v) => v.clone(),
                None => raw_text,
        } else {
            raw_text
        Res { ok, status, error, body: decoded, raw: Some(raw), breaker_open: false }
    /// `supabaseEnsureBucket()` (once per request, as PHP's static).
    pub async fn ensure_bucket(&mut self) -> Ensured {
        if let Some(e) = &self.ensured {
            return e.clone();
        let bucket = self.cfg.bucket.clone();
        let get = self.request(&format!("storage/v1/bucket/{}", rawurlencode(&bucket)), Opts::new("GET")).await;
        let ensured = if get.ok {
            Ensured { ok: true, error: Value::Null }
        } else {
            let mut opts = Opts::new("POST");
            opts.body = Some(Body::Json(json!({"id": bucket, "name": bucket, "public": false, "file_size_limit": 104857600})));
            let create = self.request("storage/v1/bucket", opts).await;
            Ensured { ok: create.ok || create.status == 409, error: create.error.clone() }
        self.ensured = Some(ensured.clone());
        ensured
    /// `supabaseStorageUpload($objectPath, $data, $contentType)`: `(ok, error)`.
    pub async fn storage_upload(&mut self, object: &str, data: Vec<u8>, content_type: &str) -> (bool, Value) {
        let ensure = self.ensure_bucket().await;
        if !ensure.ok {
            let err = match &ensure.error {
                Value::Null => "desconocido".to_string(),
                v => super::gates::php_str(v),
            };
            return (false, json!(format!("No se pudo preparar bucket: {err}")));
        let path = object.replace('\\', "/").trim_start_matches('/').to_string();
        let target = format!("storage/v1/object/{}/{}", rawurlencode(&self.cfg.bucket), path);
        let opts = |method: &'static str| {
            let mut o = Opts::new(method);
            o.content_type = Some(content_type.to_string());
            o.headers = vec!["x-upsert: true".into()];
            o.body = Some(Body::Bytes(data.clone()));
            o.timeout = 120;
            o
        let mut res = self.request(&target, opts("POST")).await;
        if !res.ok && (res.status == 400 || res.status == 409) {
            res = self.request(&target, opts("PUT")).await;
        (res.ok, res.error)
    /// `supabaseStorageDownload($objectPath)`: the bytes when `ok`.
    pub async fn storage_download(&self, object: &str) -> Res {
        let path = object.replace('\\', "/").trim_start_matches('/').to_string();
        let mut opts = Opts::new("GET");
        opts.content_type = Some(String::new());
        opts.raw_response = true;
        opts.timeout = 120;
        self.request(&format!("storage/v1/object/{}/{}", rawurlencode(&self.cfg.bucket), path), opts).await
    /// `supabaseDbRequest($tablePath, $options)`.
    pub async fn db_request(&self, table_path: &str, mut opts: Opts) -> Res {
        let path = format!("rest/v1/{}", table_path.trim_start_matches('/'));
        let method = opts.method.to_ascii_uppercase();
        let has_prefer = opts.headers.iter().any(|h| h.len() >= 7 && h[..7].eq_ignore_ascii_case("Prefer:"));
        if method == "GET" {
            opts.headers.retain(|h| !(h.len() >= 7 && h[..7].eq_ignore_ascii_case("Prefer:")));
        } else if !has_prefer {
            opts.headers.push(if method == "POST" { "Prefer: resolution=merge-duplicates,return=representation".into() } else { "Prefer: return=minimal".into() });
        self.request(&path, opts).await
    /// `supabaseDbSelect($table, $query)`.
    pub async fn db_select(&self, table: &str, query: &str) -> Res {
        let q = if query.is_empty() { String::new() } else { format!("?{}", query.trim_start_matches('?')) };
        self.db_request(&format!("{table}{q}"), Opts::new("GET")).await
    /// `supabaseDbUpsert($table, $rows, $onConflict)` (`rows` a non-empty list).
    pub async fn db_upsert(&self, table: &str, rows: Value, on_conflict: &str) -> Res {
        let mut opts = Opts::new("POST");
        opts.headers = vec!["Prefer: resolution=merge-duplicates,return=minimal".into()];
        opts.body = Some(Body::Json(rows));
        self.db_request(&format!("{table}?on_conflict={}", rawurlencode(on_conflict)), opts).await
    /// `authPepper()` (auth.php): `L8_AUTH_PEPPER`, else (Supabase configured) the pepper kept in Storage, else the
    /// permanent master pepper. `Php` when the setting is in a store only PHP reads.
    pub async fn auth_pepper(&mut self, env: &Env) -> Step<String> {
            return Step::Go(p.clone());
        let configured = crate::step!(secret(env, "L8_AUTH_PEPPER"));
        let pepper = if !configured.is_empty() {
            configured
        } else {
            let mut found = None;
            if self.cfg.configured {
                let remote = self.storage_download("meta/auth_pepper").await;
                if remote.ok {
                    if let Some(raw) = &remote.raw {
                        let text = String::from_utf8_lossy(raw);
                        let t = php_trim(&text);
                        if !t.is_empty() {
                            if std::str::from_utf8(raw).is_err() {
                                return Step::Php; // the bytes are PHP's, not valid UTF-8 text
                            }
                            found = Some(t.to_string());
                        }
                    }
            found.unwrap_or_else(master_pepper)
        Step::Go(pepper)
/// `authMasterPepper()` (`DILITHIUM5_ADMIN_SIGNATURE_EXACT` is never defined).
    super::gates::sha256_hex(b"l8_auth_master_pepper_pqc_HASHCOD_PQC_MASTER_PEPPER_V1_2026_STABLE_SUPABASE_PERSISTENCE")
/// PHP's `rawurlencode`.
pub fn rawurlencode(s: &str) -> String {
    super::gates::rawurlencode(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn master_pepper_is_php_s() {
        // php -r "echo hash('sha256', 'l8_auth_master_pepper_pqc_HASHCOD_PQC_MASTER_PEPPER_V1_2026_STABLE_SUPABASE_PERSISTENCE');"
        assert_eq!(master_pepper().len(), 64);
        assert_eq!(object_path("\\/a\\b"), "a/b");
        assert_eq!(reason_cut(&"x".repeat(150)).len(), 100);
    fn breaker_transitions_follow_php() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path();
        if std::env::var("HASHCOD_CACHE_DIR").is_ok() {
            return;
        }
        assert_eq!(breaker_state(app), "CLOSED");
        record_success(app); // nothing to reset: nothing written
        assert!(cache_get(app, BREAKER_KEY).is_none());
        record_failure(app, "HTTP status 500");
        let cb = cache_get(app, BREAKER_KEY).unwrap();
        assert_eq!(cb["failures"], json!(1));
        assert_eq!(cb["state"], json!("CLOSED"));
        assert_eq!(cb.as_object().unwrap().keys().collect::<Vec<_>>(), ["state", "failures", "last_failure", "cooldown", "last_reason"]);
        record_failure(app, "x");
        record_failure(app, "y");
        assert_eq!(breaker_state(app), "OPEN");
        // cooldown elapsed: HALF_OPEN, then a success closes it
        let mut cb = cache_get(app, BREAKER_KEY).unwrap();
        cb["last_failure"] = json!(now() - 31);
        cache_set(app, BREAKER_KEY, &cb, 120);
        assert_eq!(breaker_state(app), "HALF_OPEN");
        record_success(app);
        assert_eq!(breaker_state(app), "CLOSED");
        assert_eq!(cache_get(app, BREAKER_KEY).unwrap()["failures"], json!(0));
        let long = "é".repeat(80);
        assert_eq!(reason_prefix(&long).len(), 100);
    }

    #[test]
    fn master_pepper_is_the_php_value() {
    }
}
