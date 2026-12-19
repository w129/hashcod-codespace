//! Parity tests of the shared-cloud facade, the coupon, the entry product editor, `/health/live` and `/api/tokens/*`
//! against the real PHP: the repository's PHP files run under `php -S … router.php` in a scratch app directory, and
//! each request is sent to PHP and to the Rust handler (called directly, after the router's period guard, which is
//! `gates`' to port and test: PHP's copy is patched to return when `R4_GUARD_OFF=1`).

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use hyper::header::{HeaderMap, HeaderName, HeaderValue};
use hyper::Method;
use serde_json::{json, Value};

use crate::core::env::Env;
use crate::core::{Ctx, Reply, Step};

static LOCK: Mutex<()> = Mutex::new(());
static SEQ: AtomicUsize = AtomicUsize::new(0);
pub const SECRET: &str = "r4-parity-access-secret-0123456789abcdef";
pub const HOST: &str = "app.test";

fn lock() -> MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|p| p.into_inner())
}

pub fn php_available() -> bool {
    Command::new("php").arg("-v").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
}

/// Variables other tests of this crate set (and may leave behind) that change what the Rust side answers; PHP's
/// server runs without them. A Rust call made while one is set waits, and is repeated if one changed meanwhile.
const NOISY_VARS: &[&str] = &[
    "SUPABASE_URL", "L8_CORS_ORIGINS", "DESKCOMM_CRM_URL", "CF_TURNSTILE_SITE_KEY", "L8_TRUST_PROXY", "REDIS_URL", "L8_REDIS_URL",
    "HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "L8_ABUSE_GATE", "RAILWAY_ENVIRONMENT_ID", "HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL",
];

fn noisy_snapshot() -> Vec<Option<std::ffi::OsString>> {
    NOISY_VARS.iter().map(std::env::var_os).collect()
}

fn env_quiet() -> bool {
    noisy_snapshot().iter().all(Option::is_none)
}

/// Waits until no noisy variable is set. A value that stays the same for 15 s was left behind by a finished test
/// (they set variables and do not clear them): it is removed.
fn wait_quiet() {
    let mut last = noisy_snapshot();
    let mut since = Instant::now();
    while !env_quiet() {
        std::thread::sleep(Duration::from_millis(50));
        let now = noisy_snapshot();
        if now != last {
            last = now;
            since = Instant::now();
        } else if since.elapsed() > Duration::from_secs(15) {
            for v in NOISY_VARS {
                std::env::remove_var(v);
            }
        }
    }
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
}

/// A scratch copy of the PHP app with its own data_storage, secrets directory and session directory.
pub struct App {
    root: PathBuf,
    pub app: PathBuf,
    pub secrets: PathBuf,
    pub sessions: PathBuf,
    vars: Vec<(String, String)>,
}

impl Drop for App {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

impl App {
    pub fn new() -> App {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("target/r4-parity/run-{}-{}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst)));
        let _ = std::fs::remove_dir_all(&root);
        let app = root.join("app");
        let secrets = root.join("secrets");
        let sessions = root.join("sessions");
        for d in [&app, &secrets, &sessions] {
            std::fs::create_dir_all(d).unwrap();
        }
        for entry in std::fs::read_dir(repo_root()).unwrap().flatten() {
            let path = entry.path();
            if path.is_file() && path.extension().is_some_and(|e| e == "php") {
                let to = app.join(path.file_name().unwrap());
                if std::fs::hard_link(&path, &to).is_err() {
                    std::fs::copy(&path, &to).unwrap();
                }
            }
        }
        std::os::unix::fs::symlink(repo_root().join("config"), app.join("config")).unwrap();
        // The router's period guard is ported and tested by `gates`; here it is switched off on both sides.
        let lib = std::fs::read_to_string(repo_root().join("platform-period-lib.php")).unwrap();
        let head = "function platformPeriodGuard(bool $requirePro = false, bool $peak = true): void {";
        assert!(lib.contains(head));
        std::fs::remove_file(app.join("platform-period-lib.php")).unwrap();
        std::fs::write(app.join("platform-period-lib.php"), lib.replace(head, &format!("{head}\n    if (getenv('R4_GUARD_OFF') === '1') return;"))).unwrap();
        let mut a = App { root, app, secrets, sessions, vars: Vec::new() };
        a.set("L8_ACCESS_GATE_COOKIE_SECRET", SECRET);
        a
    }

    /// A setting both sides see: PHP as an environment variable, Rust as a secret file (the process environment is
    /// shared by parallel tests).
    pub fn set(&mut self, name: &str, value: &str) {
        std::fs::write(self.secrets.join(name), value).unwrap();
        self.vars.push((name.into(), value.into()));
    }

    pub fn env(&self) -> Arc<Env> {
        Arc::new(Env { app_dir: self.app.clone(), secrets_dir: self.secrets.clone() })
    }

    pub fn php(&self, extra: &[(&str, &str)]) -> Php {
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let child = Command::new("php")
            .args(["-d", "display_errors=0", "-d", "expose_php=0", "-d", "session.gc_probability=0", "-d", "session.sid_length=32"])
            .args(["-d", "session.sid_bits_per_character=4"])
            .arg("-d")
            .arg(format!("session.save_path={}", self.sessions.display()))
            .args(["-S", &format!("127.0.0.1:{port}"), "router.php"])
            .current_dir(&self.app)
            .env_clear()
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .env("TMPDIR", std::env::temp_dir())
            .env("R4_GUARD_OFF", "1")
            .envs(self.vars.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .envs(extra.iter().copied())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let started = Instant::now();
        while TcpStream::connect(("127.0.0.1", port)).is_err() {
            assert!(started.elapsed() < Duration::from_secs(10), "php -S did not start");
            std::thread::sleep(Duration::from_millis(20));
        }
        Php { child, port }
    }
}

pub struct Php {
    child: Child,
    port: u16,
}

impl Drop for Php {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Debug, Clone)]
pub struct Resp {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Resp {
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or_else(|_| panic!("not JSON: {}", String::from_utf8_lossy(&self.body)))
    }
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().rev().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

impl Php {
    pub fn send(&self, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Resp {
        let mut stream = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(60))).unwrap();
        let mut req = format!("{method} {target} HTTP/1.1\r\nConnection: close\r\n");
        for (k, v) in headers {
            req.push_str(&format!("{k}: {v}\r\n"));
        }
        if !body.is_empty() || method == "POST" {
            req.push_str(&format!("Content-Length: {}\r\n", body.len()));
        }
        req.push_str("\r\n");
        stream.write_all(req.as_bytes()).unwrap();
        stream.write_all(body).unwrap();
        let mut raw = Vec::new();
        let _ = stream.read_to_end(&mut raw);
        let end = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("PHP answered");
        let head = String::from_utf8_lossy(&raw[..end]).into_owned();
        let body = raw[end + 4..].to_vec();
        let mut lines = head.split("\r\n");
        let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
        let headers = lines.filter_map(|l| l.split_once(": ").map(|(n, v)| (n.to_string(), v.to_string()))).collect();
        Resp { status, headers, body }
    }
}

/// What a Rust handler answered.
#[derive(Debug)]
pub enum Out {
    Reply(Resp),
    Php,
}

impl Out {
    pub fn reply(self) -> Resp {
        match self {
            Out::Reply(r) => r,
            Out::Php => panic!("Rust handed the request to PHP"),
        }
    }
}

pub fn state(env: Arc<Env>, edge_url: Option<&str>) -> crate::State {
    let client = hyper_util::client::legacy::Client::builder(hyper_util::rt::TokioExecutor::new())
        .build(hyper_util::client::legacy::connect::HttpConnector::new());
    let edge = match edge_url {
        Some(url) => crate::core::hcs::Edge::with_url(url),
        None => crate::core::hcs::Edge::new(),
    };
    crate::State { upstream: "127.0.0.1:1".into(), client, edge, env }
}

pub fn ctx(env: Arc<Env>, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Ctx {
    let mut map = HeaderMap::new();
    for (n, v) in headers {
        map.append(HeaderName::from_bytes(n.as_bytes()).unwrap(), HeaderValue::from_str(v).unwrap());
    }
    if !body.is_empty() || method == "POST" {
        map.append("content-length", HeaderValue::from_str(&body.len().to_string()).unwrap());
    }
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    Ctx {
        method: Method::from_bytes(method.as_bytes()).unwrap(),
        path: path.to_string(),
        query: query.to_string(),
        cookies: crate::core::parse_cookies(&map),
        headers: map,
        remote_addr: "127.0.0.1".parse::<IpAddr>().unwrap(),
        body: body.to_vec(),
        out: Reply::new(),
        env,
    }
}

/// Calls the route's handler as the pipeline would after `router_prelude`, with the period guard off.
pub fn rust(state: &crate::State, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Out {
    let path = target.split('?').next().unwrap();
    let route = super::route_for(path).expect("a ported route");
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    loop {
        wait_quiet();
        let mut c = ctx(state.env.clone(), method, target, headers, body);
        crate::core::router_steps::GUARD_OFF.with(|g| g.set(true));
        let step = rt.block_on((route.handler)(state, &mut c));
        crate::core::router_steps::GUARD_OFF.with(|g| g.set(false));
        if !env_quiet() {
            continue; // another test changed the shared environment mid-call
        }
        return match step {
            Step::Go(r) | Step::Halt(r) => Out::Reply(Resp { status: r.status, headers: r.headers, body: r.body }),
            Step::Php => Out::Php,
        };
    }
}

/// The header lines compared: per-request random values masked, transport headers dropped, and the default edge's
/// origins taken out of the CSP (PHP points at the fake edge, the Rust process at the default one).
pub fn normalized(r: &Resp) -> Vec<String> {
    r.headers
        .iter()
        .filter(|(n, _)| !["host", "date", "connection", "x-powered-by"].contains(&n.to_ascii_lowercase().as_str()))
        .map(|(n, v)| {
            let mut v = v.clone();
            if n.eq_ignore_ascii_case("x-l8-request-id") {
                v = "<ID>".into();
            }
            while let Some(i) = v.find("'nonce-") {
                let end = v[i + 7..].find('\'').map(|e| i + 7 + e).unwrap_or(v.len());
                v.replace_range(i..end, "<NONCE");
            }
            if n.eq_ignore_ascii_case("content-security-policy") {
                for o in [" https://azzzmfwoqcbvsfjvmqyz.supabase.co", " https://azzzmfwoqcbvsfjvmqyz.storage.supabase.co", " wss://azzzmfwoqcbvsfjvmqyz.supabase.co"] {
                    v = v.replace(o, "");
                }
                v = v.replace(" ;", ";");
            }
            if n.eq_ignore_ascii_case("set-cookie") && v.starts_with("PHPSESSID=") {
                let end = v.find(';').unwrap_or(v.len());
                assert_eq!(end, "PHPSESSID=".len() + 32, "session id length in {v}");
                v.replace_range("PHPSESSID=".len()..end, "<SID>");
            }
            // Header names go out lower-cased by hyper; PHP's spelling ("Content-type") does not reach the client.
            format!("{}: {v}", n.to_ascii_lowercase())
        })
        .collect()
}

pub fn assert_same(label: &str, php: &Resp, rust: &Resp) {
    assert_eq!(rust.status, php.status, "{label}: status (PHP body {})", String::from_utf8_lossy(&php.body));
    assert_eq!(normalized(rust), normalized(php), "{label}: headers");
    assert_eq!(String::from_utf8_lossy(&rust.body), String::from_utf8_lossy(&php.body), "{label}: body");
}

/// `mldsaSeal($data)`.
pub fn sealed(data: Value) -> String {
    crate::seal::Secret::from_value(SECRET).seal(&data)
}

pub fn period_cookie(token: &str) -> String {
    format!("hashcod_platform_period_v1={}", sealed(json!({"kind": "platform-period-v1", "host": HOST, "token": token})))
}

// ---------------------------------------------------------------------------------------------------------------------
// A fake edge function both sides call.

#[derive(Debug, Clone, PartialEq)]
pub struct Seen {
    pub method: String,
    pub target: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

pub struct FakeEdge {
    pub url: String,
    seen: Arc<Mutex<Vec<Seen>>>,
    answers: Arc<Mutex<HashMap<String, Vec<u8>>>>,
}

pub fn http_answer(status: u16, content_type: &str, body: &[u8]) -> Vec<u8> {
    let mut out = format!("HTTP/1.1 {status} X\r\n").into_bytes();
    if !content_type.is_empty() {
        out.extend_from_slice(format!("Content-Type: {content_type}\r\n").as_bytes());
    }
    out.extend_from_slice(format!("Content-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes());
    out.extend_from_slice(body);
    out
}

impl FakeEdge {
    pub fn start() -> FakeEdge {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/functions/v1/hashcod-shared-cloud", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let answers: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::new(Mutex::new(HashMap::new()));
        let (s, a) = (seen.clone(), answers.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let (s, a) = (s.clone(), a.clone());
                std::thread::spawn(move || {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
                    let mut raw = Vec::new();
                    let mut buf = [0u8; 8192];
                    let end = loop {
                        if let Some(e) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                            break e;
                        }
                        match stream.read(&mut buf) {
                            Ok(0) | Err(_) => return,
                            Ok(n) => raw.extend_from_slice(&buf[..n]),
                        }
                    };
                    let head = String::from_utf8_lossy(&raw[..end]).into_owned();
                    let mut body = raw[end + 4..].to_vec();
                    let mut lines = head.split("\r\n");
                    let mut first = lines.next().unwrap_or("").split(' ');
                    let method = first.next().unwrap_or("").to_string();
                    let target = first.next().unwrap_or("").to_string();
                    let headers: Vec<(String, String)> =
                        lines.filter_map(|l| l.split_once(':')).map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string())).collect();
                    let length = headers.iter().find(|(n, _)| n == "content-length").map(|(_, v)| v.parse::<usize>().unwrap()).unwrap_or(0);
                    if headers.iter().any(|(n, v)| n == "expect" && v.eq_ignore_ascii_case("100-continue")) {
                        let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
                    }
                    while body.len() < length {
                        match stream.read(&mut buf) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => body.extend_from_slice(&buf[..n]),
                        }
                    }
                    let action = target.split("action=").nth(1).unwrap_or("").to_string();
                    let answer = a.lock().unwrap().get(&action).cloned().unwrap_or_else(|| http_answer(200, "application/json", br#"{"ok":true}"#));
                    s.lock().unwrap().push(Seen { method, target, headers, body });
                    let _ = stream.write_all(&answer);
                    let _ = stream.shutdown(std::net::Shutdown::Both);
                });
            }
        });
        FakeEdge { url, seen, answers }
    }

    pub fn answer(&self, action: &str, bytes: Vec<u8>) {
        self.answers.lock().unwrap().insert(action.to_string(), bytes);
    }

    pub fn take(&self) -> Vec<Seen> {
        std::mem::take(&mut *self.seen.lock().unwrap())
    }
}

/// What the edge saw, as compared between curl and hyper: method, target, the headers PHP sets, and the body as JSON.
pub fn edge_view(s: &Seen) -> (String, String, Vec<(String, String)>, Value) {
    let headers = s
        .headers
        .iter()
        .filter(|(n, _)| ["accept", "x-client-route", "x-forwarded-for", "content-type", "x-hashcod-gateway"].contains(&n.as_str()))
        .cloned()
        .collect();
    let body = if s.body.is_empty() { Value::Null } else { serde_json::from_slice(&s.body).unwrap() };
    (s.method.clone(), s.target.clone(), headers, body)
}

#[path = "parity_r4_cases.rs"]
mod cases;

pub fn guard() -> MutexGuard<'static, ()> {
    lock()
}
