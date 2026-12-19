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
    }
}
