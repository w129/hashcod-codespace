//! Parity harness for the entry APIs: the real PHP app (`php -S 127.0.0.1:<port> router.php` over a copy of the repo's
//! top-level *.php files, with its own `data_storage/`) and the Rust handlers, given the same requests, the same settings
//! and the same fake edge function. Responses are compared after removing what differs by design (CSP nonce, request
//! id, Date) and allowing a few seconds on clock-derived numbers.

use std::collections::HashMap;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use hyper::header::{HeaderMap, HeaderName, HeaderValue};
use hyper::Method;
use hyper_util::client::legacy::{connect::HttpConnector, Client};
use hyper_util::rt::TokioExecutor;
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::core::env::Env;
use crate::core::{parse_cookies, Ctx, Reply, Step};
use crate::seal::Secret;
use crate::State;

pub type HandlerFn = for<'a> fn(&'a State, &'a mut Ctx) -> crate::routes::Fut<'a>;

pub const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef";
pub const UID: &str = "0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
pub const HOST: &str = "example.com";
pub const PERIOD_TOKEN: &str = "0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b.0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

/// Variables of the process environment that change what either side answers. While another test module has one set
/// (they change the shared process environment), a comparison cannot be trusted.
const WATCHED: &[&str] = &[
    "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SHARED_CLOUD_URL", "SUPABASE_URL",
    "DESKCOMM_CRM_URL", "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY", "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN",
    "HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE", "HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY",
    "SUPABASE_SERVICE_ROLE_KEY", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "HASHCOD_REQUIRE_LOGIN",
    "HASHCOD_EDGE_GATEWAY_SECRET", "HASHCOD_ADDONS_OPEN", "HASHCOD_PUBLIC_ORIGIN", "HASHCOD_TRIAL_DAYS", "HASHCOD_AUTH_SUPABASE_URL",
];

fn watched_snapshot() -> Vec<Option<String>> {
    WATCHED.iter().map(|k| std::env::var(k).ok()).collect()
}

pub fn php_available() -> bool {
    Command::new("php").arg("-v").output().map(|o| o.status.success()).unwrap_or(false)
}

/// Waits (up to 10 s) for a process environment no other test is using; `None` (skip) when it stays busy or PHP is
/// missing. The returned guard reports, at the end, whether the environment moved during the test.
pub async fn quiet_env() -> Option<EnvGuard> {
    if !php_available() {
        eprintln!("php not on PATH: parity test skipped");
        return None;
    }
    for _ in 0..200 {
        let snap = watched_snapshot();
        if snap.iter().all(Option::is_none) {
            return Some(EnvGuard { start: snap });
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    eprintln!("process environment busy with another test's settings: parity test skipped");
    None
}

pub struct EnvGuard {
    start: Vec<Option<String>>,
}

impl EnvGuard {
    /// Asserts there are no mismatches, unless the environment changed under the test (then the run says so and passes).
    pub fn finish(self, mismatches: Vec<String>) {
        if mismatches.is_empty() {
            return;
        }
        if watched_snapshot() != self.start {
            eprintln!("process environment changed during the test: {} comparison(s) not trusted", mismatches.len());
            return;
        }
        panic!("PHP and Rust differ:\n{}", mismatches.join("\n\n"));
    }
}

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
}

fn copy_app(to: &Path) {
    std::fs::create_dir_all(to.join("data_storage")).unwrap();
    for entry in std::fs::read_dir(repo_root()).unwrap() {
        let path = entry.unwrap().path();
        if path.is_file() && path.extension().is_some_and(|e| e == "php") {
            let dest = to.join(path.file_name().unwrap());
            if std::fs::hard_link(&path, &dest).is_err() {
                std::fs::copy(&path, &dest).unwrap();
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Fake edge function

#[derive(Debug, Clone)]
pub struct EdgeCall {
    pub action: String,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

#[derive(Clone, Default)]
pub struct FakeEdge {
    pub url: String,
    answers: Arc<Mutex<HashMap<String, (u16, String)>>>,
    seen: Arc<Mutex<Vec<EdgeCall>>>,
}

impl FakeEdge {
    pub async fn start() -> FakeEdge {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/functions/v1/hashcod-shared-cloud", listener.local_addr().unwrap());
        let edge = FakeEdge { url, ..Default::default() };
        let (answers, seen) = (edge.answers.clone(), edge.seen.clone());
        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else { return };
                let (answers, seen) = (answers.clone(), seen.clone());
                tokio::spawn(async move {
                    let mut raw = Vec::new();
                    let mut buf = [0u8; 8192];
                    let (head, mut body) = loop {
                        if let Some(end) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                            let body = raw.split_off(end + 4);
                            break (String::from_utf8_lossy(&raw).into_owned(), body);
                        }
                        match stream.read(&mut buf).await {
                            Ok(0) | Err(_) => return,
                            Ok(n) => raw.extend_from_slice(&buf[..n]),
                        }
                    };
                    let mut lines = head.split("\r\n");
                    let mut first = lines.next().unwrap_or("").split(' ');
                    let method = first.next().unwrap_or("").to_string();
                    let target = first.next().unwrap_or("").to_string();
                    let headers: Vec<(String, String)> = lines
                        .filter_map(|l| l.split_once(':'))
                        .map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string()))
                        .collect();
                    let length = headers.iter().find(|(n, _)| n == "content-length").and_then(|(_, v)| v.parse::<usize>().ok()).unwrap_or(0);
                    while body.len() < length {
                        match stream.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => body.extend_from_slice(&buf[..n]),
                        }
                    }
                    let action = target.split("action=").nth(1).unwrap_or("").to_string();
                    let answer = answers.lock().unwrap().get(&action).cloned().unwrap_or((404, r#"{"ok":false,"error":"no answer set"}"#.into()));
                    seen.lock().unwrap().push(EdgeCall { action, method, headers, body });
                    let reply = format!(
                        "HTTP/1.1 {} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        answer.0,
                        answer.1.len(),
                        answer.1
                    );
                    let _ = stream.write_all(reply.as_bytes()).await;
                    let _ = stream.shutdown().await;
                });
            }
        });
        edge
    }

    pub fn answer(&self, action: &str, status: u16, body: &str) {
        self.answers.lock().unwrap().insert(action.to_string(), (status, body.to_string()));
    }

    pub fn take(&self) -> Vec<EdgeCall> {
        std::mem::take(&mut *self.seen.lock().unwrap())
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The two sides

#[derive(Debug)]
pub struct Resp {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Resp {
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
    pub fn cookie(&self, name: &str) -> Option<String> {
        self.headers.iter().filter(|(n, _)| n == "set-cookie").find_map(|(_, v)| {
            let first = v.split(';').next()?;
            let (n, value) = first.split_once('=')?;
            (n == name).then(|| crate::core::url_decode(value))
        })
    }
}

pub struct Pair {
    _dir: tempfile::TempDir,
    pub php_app: PathBuf,
    pub rust_app: PathBuf,
    secrets: PathBuf,
    vars: Vec<(String, String)>,
    php: Option<(Child, u16)>,
    pub edge: FakeEdge,
    pub state: State,
}

impl Drop for Pair {
    fn drop(&mut self) {
        if let Some((child, _)) = &mut self.php {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Pair {
    /// Two copies of the app (PHP's and Rust's), the same settings on both sides (PHP: process environment; Rust: secret
    /// files, as the process environment is shared by every test), one fake edge.
    pub async fn new(vars: &[(&str, &str)]) -> Pair {
        let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/php-parity");
        std::fs::create_dir_all(&base).unwrap();
        let dir = tempfile::tempdir_in(&base).unwrap();
        let (php_app, rust_app, secrets) = (dir.path().join("php"), dir.path().join("rust"), dir.path().join("secrets"));
        copy_app(&php_app);
        copy_app(&rust_app);
        std::fs::create_dir_all(&secrets).unwrap();
        let edge = FakeEdge::start().await;
        let mut all: Vec<(String, String)> = vec![("L8_ACCESS_GATE_COOKIE_SECRET".into(), KEY.into())];
        all.extend(vars.iter().map(|(k, v)| (k.to_string(), v.to_string())));
        for (k, v) in &all {
            std::fs::write(secrets.join(k), v).unwrap();
        }
        all.push(("HASHCOD_SHARED_CLOUD_URL".into(), edge.url.clone()));
        let client = Client::builder(TokioExecutor::new()).build(HttpConnector::new());
        let state = State {
            upstream: "127.0.0.1:9".into(),
            client,
            edge: crate::core::hcs::Edge::for_tests(&edge.url),
            env: Arc::new(Env { app_dir: rust_app.clone(), secrets_dir: secrets.clone() }),
        };
        let mut pair = Pair { _dir: dir, php_app, rust_app, secrets, vars: all, php: None, edge, state };
        pair.start_php();
        pair
    }

    fn start_php(&mut self) {
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let child = Command::new("php")
            .args(["-d", "display_errors=0", "-d", "expose_php=0", "-S", &format!("127.0.0.1:{port}"), "router.php"])
            .current_dir(&self.php_app)
            .env_clear()
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .envs(self.vars.iter().map(|(k, v)| (k, v)))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        for _ in 0..400 {
            if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        self.php = Some((child, port));
    }

    pub fn secret(&self) -> Secret {
        Secret::from_value(KEY)
    }

    fn env(&self) -> Arc<Env> {
        Arc::new(Env { app_dir: self.rust_app.clone(), secrets_dir: self.secrets.clone() })
    }

    pub async fn php(&self, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Resp {
        let port = self.php.as_ref().unwrap().1;
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let mut head = format!("{method} {target} HTTP/1.1\r\nConnection: close\r\n");
        for (k, v) in headers {
            head.push_str(&format!("{k}: {v}\r\n"));
        }
        if !body.is_empty() || method == "POST" {
            head.push_str(&format!("Content-Length: {}\r\n", body.len()));
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes()).await.unwrap();
        stream.write_all(body).await.unwrap();
        let mut raw = Vec::new();
        tokio::time::timeout(Duration::from_secs(30), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
        let end = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("an HTTP answer from PHP");
        let head = String::from_utf8_lossy(&raw[..end]).into_owned();
        let mut lines = head.split("\r\n");
        let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
        let headers = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string()))
            .filter(|(n, _)| !["host", "date", "connection", "x-powered-by"].contains(&n.as_str()))
            .collect();
        Resp { status, headers, body: raw[end + 4..].to_vec() }
    }

    /// The Rust handler given the same request; `None` when it hands the request to PHP.
    pub async fn rust(&self, handler: HandlerFn, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Option<Resp> {
        let mut map = HeaderMap::new();
        for (k, v) in headers {
            map.append(HeaderName::from_bytes(k.as_bytes()).unwrap(), HeaderValue::from_bytes(v.as_bytes()).unwrap());
        }
        if !body.is_empty() || method == "POST" {
            map.append(hyper::header::CONTENT_LENGTH, HeaderValue::from(body.len()));
        }
        let (path, query) = target.split_once('?').unwrap_or((target, ""));
        let mut ctx = Ctx {
            method: Method::from_bytes(method.as_bytes()).unwrap(),
            path: path.to_string(),
            query: query.to_string(),
            cookies: parse_cookies(&map),
            headers: map,
            remote_addr: "127.0.0.1".parse::<IpAddr>().unwrap(),
            body: body.to_vec(),
            out: Reply::new(),
            env: self.env(),
        };
        match handler(&self.state, &mut ctx).await {
            Step::Go(r) | Step::Halt(r) => Some(Resp {
                status: r.status,
                headers: r.headers.iter().map(|(n, v)| (n.to_ascii_lowercase(), v.clone())).collect(),
                body: r.body,
            }),
            Step::Php => None,
        }
    }

    /// Both sides, compared; mismatches are pushed to `out`. Returns both answers.
    #[allow(clippy::too_many_arguments)]
    pub async fn both(&self, handler: HandlerFn, case: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8], out: &mut Vec<String>) -> (Resp, Option<Resp>) {
        self.edge.take();
        let php = self.php(method, target, headers, body).await;
        let php_calls = self.edge.take();
        let rust = self.rust(handler, method, target, headers, body).await;
        let rust_calls = self.edge.take();
        if std::env::var_os("PARITY_TRACE").is_some() {
            eprintln!("[{case}] PHP {} {} cookies={:?} | Rust {:?}", php.status, String::from_utf8_lossy(&php.body), php.headers.iter().filter(|(n, _)| n == "set-cookie").count(), rust.as_ref().map(|r| (r.status, String::from_utf8_lossy(&r.body).into_owned())));
        }
        let key = |c: &EdgeCall| {
            let pick = |n: &str| c.headers.iter().find(|(h, _)| h == n).map(|(_, v)| v.clone());
            (c.action.clone(), c.method.clone(), String::from_utf8_lossy(&c.body).into_owned(), pick("x-forwarded-for"), pick("content-type"), pick("accept"), pick("x-client-route"))
        };
        if rust.is_some() && php_calls.iter().map(key).collect::<Vec<_>>() != rust_calls.iter().map(key).collect::<Vec<_>>() {
            out.push(format!("[{case}] edge calls differ:\nPHP  {:?}\nRust {:?}", php_calls.iter().map(key).collect::<Vec<_>>(), rust_calls.iter().map(key).collect::<Vec<_>>()));
        }
        match &rust {
            Some(r) => {
                if let Err(e) = compare(&php, r, &self.secret()) {
                    out.push(format!("[{case}] {e}"));
                }
            }
            None => out.push(format!("[{case}] Rust handed the request to PHP (PHP answered {} {})", php.status, String::from_utf8_lossy(&php.body))),
        }
        (php, rust)
    }

    /// Files under `data_storage/<sub>` on both sides (names and contents).
    pub fn files(&self, sub: &str) -> (Vec<(String, Vec<u8>)>, Vec<(String, Vec<u8>)>) {
        let read = |root: &Path| {
            let mut out = Vec::new();
            if let Ok(entries) = std::fs::read_dir(root.join("data_storage").join(sub)) {
                for e in entries.flatten() {
                    out.push((e.file_name().to_string_lossy().into_owned(), std::fs::read(e.path()).unwrap_or_default()));
                }
            }
            out.sort();
            out
        };
        (read(&self.php_app), read(&self.rust_app))
    }

    /// Writes the same file on both sides.
    pub fn put(&self, rel: &str, contents: &[u8]) {
        for root in [&self.php_app, &self.rust_app] {
            let path = root.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, contents).unwrap();
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Comparison

const CLOCK_KEYS: &[&str] = &["serverNow", "expiresAt", "checkedAt", "window"];

/// JSON equality allowing a few seconds on clock-derived numbers.
pub fn json_close(key: &str, a: &Value, b: &Value) -> Result<(), String> {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let kx: Vec<&String> = x.keys().collect();
            let ky: Vec<&String> = y.keys().collect();
            if kx != ky {
                return Err(format!("keys differ under {key:?}: {kx:?} vs {ky:?}"));
            }
            x.iter().try_for_each(|(k, v)| json_close(k, v, &y[k]))
        }
        (Value::Array(x), Value::Array(y)) if x.len() == y.len() => x.iter().zip(y).try_for_each(|(a, b)| json_close(key, a, b)),
        _ => match (a.as_i64(), b.as_i64()) {
            (Some(x), Some(y)) if CLOCK_KEYS.contains(&key) && (x - y).abs() <= 3 => Ok(()),
            _ if a == b => Ok(()),
            _ => Err(format!("{key:?}: {a} vs {b}")),
        },
    }
}

fn normalize_header(name: &str, value: &str) -> String {
    let mut v = value.to_string();
    if name == "content-security-policy" {
        while let Some(i) = v.find("'nonce-") {
            let end = v[i + 7..].find('\'').map(|e| i + 7 + e).unwrap_or(v.len() - 1);
            v.replace_range(i..end + 1, "<NONCE>");
        }
    }
    if name == "content-security-policy" {
        // PHP's edge is the fake one (plain http, so not in its CSP); Rust's security layer reads the real default from
        // the process environment, which tests leave alone.
        for origin in [" https://azzzmfwoqcbvsfjvmqyz.supabase.co", " https://azzzmfwoqcbvsfjvmqyz.storage.supabase.co", " wss://azzzmfwoqcbvsfjvmqyz.supabase.co"] {
            v = v.replace(origin, "");
        }
        v = v.replace(" ;", ";");
    }
    if name == "x-l8-request-id" {
        v = "<ID>".into();
    }
    v
}

/// A Set-Cookie line: name, the payload of a sealed value (opened), the rest without the clock-derived parts, Max-Age.
fn cookie_parts(value: &str, secret: &Secret) -> (String, Value, String, i64) {
    let mut parts = value.split("; ");
    let first = parts.next().unwrap_or("");
    let (name, raw) = first.split_once('=').unwrap_or((first, ""));
    let decoded = crate::core::url_decode(raw);
    let payload = secret.open(&decoded).unwrap_or(Value::String(decoded));
    let mut max_age = -1;
    let rest: Vec<String> = parts
        .filter_map(|p| {
            if p.starts_with("expires=") {
                return None;
            }
            if let Some(m) = p.strip_prefix("Max-Age=") {
                max_age = m.parse().unwrap_or(-1);
                return None;
            }
            Some(p.to_string())
        })
        .collect();
    (name.to_string(), payload, rest.join("; "), max_age)
}

pub fn compare(php: &Resp, rust: &Resp, secret: &Secret) -> Result<(), String> {
    if php.status != rust.status {
        return Err(format!("status {} vs {} (PHP body {}, Rust body {})", php.status, rust.status, String::from_utf8_lossy(&php.body), String::from_utf8_lossy(&rust.body)));
    }
    let plain = |r: &Resp| -> Vec<(String, String)> { r.headers.iter().filter(|(n, _)| n != "set-cookie").map(|(n, v)| (n.clone(), normalize_header(n, v))).collect() };
    if plain(php) != plain(rust) {
        let (p, r) = (plain(php), plain(rust));
        let only_php: Vec<_> = p.iter().filter(|h| !r.contains(h)).collect();
        let only_rust: Vec<_> = r.iter().filter(|h| !p.contains(h)).collect();
        return Err(format!("headers differ (order or set): only PHP {only_php:?}, only Rust {only_rust:?}\nPHP names  {:?}\nRust names {:?}", p.iter().map(|h| &h.0).collect::<Vec<_>>(), r.iter().map(|h| &h.0).collect::<Vec<_>>()));
    }
    let cookies = |r: &Resp| -> Vec<(String, Value, String, i64)> { r.headers.iter().filter(|(n, _)| n == "set-cookie").map(|(_, v)| cookie_parts(v, secret)).collect() };
    let (pc, rc) = (cookies(php), cookies(rust));
    if pc.len() != rc.len() {
        return Err(format!("Set-Cookie count {} vs {}: {pc:?} vs {rc:?}", pc.len(), rc.len()));
    }
    for (p, r) in pc.iter().zip(&rc) {
        if p.0 != r.0 || p.2 != r.2 || (p.3 - r.3).abs() > 3 {
            return Err(format!("cookie differs: {p:?} vs {r:?}"));
        }
        json_close(&p.0, &p.1, &r.1).map_err(|e| format!("cookie {}: {e}", p.0))?;
    }
    match (serde_json::from_slice::<Value>(&php.body), serde_json::from_slice::<Value>(&rust.body)) {
        (Ok(a), Ok(b)) => {
            json_close("", &a, &b).map_err(|e| format!("body: {e}\nPHP  {a}\nRust {b}"))?;
            // Same bytes apart from clock-derived digits (escaping, number forms, key order).
            let shape = |s: &[u8]| String::from_utf8_lossy(s).chars().filter(|c| !c.is_ascii_digit()).collect::<String>();
            if shape(&php.body) != shape(&rust.body) {
                return Err(format!("body bytes differ:\nPHP  {}\nRust {}", String::from_utf8_lossy(&php.body), String::from_utf8_lossy(&rust.body)));
            }
            Ok(())
        }
        _ if php.body == rust.body => Ok(()),
        _ => Err(format!("body {:?} vs {:?}", String::from_utf8_lossy(&php.body), String::from_utf8_lossy(&rust.body))),
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Cookies the platform signs

pub fn auth_cookie(secret: &Secret, extra: &[(&str, Value)]) -> String {
    let now = crate::core::auth::now();
    let mut payload = serde_json::json!({"kind": "auth-v1", "host": HOST, "uid": UID, "email": "ana@example.com", "exp": now + 3600, "ca": now - 86400, "ep": 0, "guestUntil": 0});
    for (k, v) in extra {
        payload[*k] = v.clone();
    }
    format!("hashcod_auth_v1={}", secret.seal(&payload))
}

pub fn consent_cookie(secret: &Secret, version: &str) -> String {
    let payload = serde_json::json!({"kind": "policy-consent-v1", "host": HOST, "version": version, "receipt": "11111111-2222-3333-4444-555555555555", "acceptedAt": 1_797_000_000});
    format!("hashcod_policy_consent_v1={}", secret.seal(&payload))
}

pub fn period_cookie(secret: &Secret, extra: &[(&str, Value)]) -> String {
    let now = crate::core::auth::now();
    let mut payload = serde_json::json!({"kind": "platform-period-v1", "host": HOST, "token": PERIOD_TOKEN, "state": "active", "days": 30, "expiresAt": now + 86400, "proExpiresAt": 0, "trialEndsAt": 0});
    for (k, v) in extra {
        payload[*k] = v.clone();
    }
    format!("hashcod_platform_period_v1={}", secret.seal(&payload))
}

pub fn guest_cookie(secret: &Secret, expires_at: i64) -> String {
    format!("hashcod_guest_v1={}", secret.seal(&serde_json::json!({"kind": "guest-v1", "host": HOST, "expiresAt": expires_at})))
}

/// The policy version the copied PHP app declares.
pub fn policy_version() -> String {
    let text = std::fs::read_to_string(repo_root().join("platform-policies.php")).unwrap();
    let line = text.lines().find(|l| l.starts_with("const HASHCOD_POLICIES_VERSION = '")).unwrap();
    line.trim_start_matches("const HASHCOD_POLICIES_VERSION = '").trim_end_matches("';").to_string()
}

/// Headers of a same-origin browser request from `ip` (a private address: no reputation lookups, its own rate counters).
pub fn browser(ip: &str) -> Vec<(String, String)> {
    vec![("Host".into(), HOST.into()), ("X-Forwarded-For".into(), ip.into()), ("Sec-Fetch-Site".into(), "same-origin".into())]
}

pub fn refs(v: &[(String, String)]) -> Vec<(&str, &str)> {
    v.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect()
}

/// A copy of `r` whose random string values under `keys` (anywhere in the JSON body) read `<MASK>`, bytes otherwise kept.
pub fn masked(r: &Resp, keys: &[&str]) -> Resp {
    fn collect(v: &Value, keys: &[&str], out: &mut Vec<String>) {
        match v {
            Value::Object(map) => {
                for (k, v) in map {
                    match v {
                        Value::String(s) if keys.contains(&k.as_str()) => out.push(s.clone()),
                        _ => collect(v, keys, out),
                    }
                }
            }
            Value::Array(items) => items.iter().for_each(|v| collect(v, keys, out)),
            _ => {}
        }
    }
    let mut values = Vec::new();
    collect(&r.json(), keys, &mut values);
    values.sort_by_key(|v| std::cmp::Reverse(v.len()));
    let mut body = String::from_utf8_lossy(&r.body).into_owned();
    for v in values {
        let encoded = String::from_utf8(crate::seal::php_json_unicode(&Value::String(v))).unwrap();
        body = body.replace(&encoded[1..encoded.len() - 1], "<MASK>");
    }
    Resp { status: r.status, headers: r.headers.clone(), body: body.into_bytes() }
}
