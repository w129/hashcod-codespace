//! Test harness: the real PHP files under `php -S`, next to the same requests answered by the Rust handlers, for the
//! routes in routes/{inbox,device_usage,text_editor,neural,vpn_gate}.rs.
//!
//! The parity tests (`r5parity_*`, marked `#[ignore]`) change nothing in the process environment, but other test
//! modules do (security.rs sets and leaves variables such as `RAILWAY_ENVIRONMENT_ID`). So `parity_r5_routes` runs
//! them in a child process of this test binary with a clean environment, one at a time. Skipped without `php`.

use std::io::{Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use hyper::header::{HeaderName, HeaderValue};
use hyper::{HeaderMap, Method};

use super::env::Env;
use super::{Ctx, Reply, Step};

/// Variables any part of the code under test reads from the process environment.
const ENV_VARS: &[&str] = &[
    "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SECURITY_DIR", "HASHCOD_CACHE_DIR", "HASHCOD_SHARED_CLOUD_URL",
    "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_PUBLISHABLE_KEY", "DESKCOMM_CRM_URL",
    "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY", "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN", "HASHCOD_STATE_DATABASE_URL",
    "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "HASHCOD_REQUIRE_LOGIN",
    "L8_DATA_ENCRYPTION_KEY", "L8_NEURAL", "L8_NEURAL_DIR", "HASHCOD_VPN_GATE", "HASHCOD_VPN_GATE_ALLOW", "APP_ENV", "HASHCOD_VPN_GATE_STUB",
    "INBOX_STORAGE", "HASHCOD_PQC_ACTION_ENFORCE", "HASHCOD_DEVICE_USAGE_SECRET", "HASHCOD_NEURAL_WEBHOOK_SECRET", "IPQS_API_KEY",
];

pub fn php_available() -> bool {
    Command::new("php").arg("-v").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
}

/// Inside the child process started by `parity_r5_routes`.
pub fn in_child() -> bool {
    std::env::var("R5_PARITY_CHILD").is_ok()
}

#[test]
fn parity_r5_routes() {
    if !php_available() {
        eprintln!("php not on PATH: the PHP parity tests of the r5 routes are skipped");
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let mut cmd = Command::new(exe);
    cmd.args(["r5parity_", "--ignored", "--test-threads=1"]).env("R5_PARITY_CHILD", "1");
    for v in ENV_VARS {
        cmd.env_remove(v);
    }
    let out = cmd.output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "PHP parity tests failed:\n{text}");
    assert!(text.contains("test result: ok"), "{text}");
    eprintln!("{}", text.lines().filter(|l| l.contains("r5parity_") || l.contains("test result")).collect::<Vec<_>>().join("\n"));
}

static SEQ: AtomicUsize = AtomicUsize::new(0);

/// A copy of the PHP app (top-level *.php and config/) with its own `data_storage/`, and the settings given to both
/// sides: process environment for PHP, secret files for Rust.
pub struct App {
    pub root: PathBuf,
    pub app: PathBuf,
    pub secrets: PathBuf,
    vars: Vec<(String, String)>,
}

impl App {
    pub fn new() -> App {
        let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
        let root = manifest.join("target/r5-parity").join(format!("{}-{}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst)));
        let _ = std::fs::remove_dir_all(&root);
        let app = root.join("app");
        let secrets = root.join("secrets");
        std::fs::create_dir_all(app.join("config")).unwrap();
        std::fs::create_dir_all(app.join("data_storage")).unwrap();
        std::fs::create_dir_all(&secrets).unwrap();
        let repo = manifest.parent().unwrap();
        for e in std::fs::read_dir(repo).unwrap().flatten() {
            let p = e.path();
            if p.is_file() && p.extension().is_some_and(|x| x == "php") {
                let to = app.join(e.file_name());
                if std::fs::hard_link(&p, &to).is_err() {
                    std::fs::copy(&p, &to).unwrap();
                }
            }
        }
        for e in std::fs::read_dir(repo.join("config")).unwrap().flatten() {
            if e.path().is_file() {
                std::fs::copy(e.path(), app.join("config").join(e.file_name())).unwrap();
            }
        }
        std::fs::write(app.join("__r5.php"), HARNESS_ROUTER).unwrap();
        App { root, app, secrets, vars: Vec::new() }
    }

    pub fn set(&mut self, name: &str, value: &str) {
        std::fs::write(self.secrets.join(name), value).unwrap();
        self.vars.push((name.into(), value.into()));
    }

    pub fn env(&self) -> Arc<Env> {
        Arc::new(Env { app_dir: self.app.clone(), secrets_dir: self.secrets.clone() })
    }

    /// `php -S` with the given router script (`router.php`, or `__r5.php`: the controllers as router.php dispatches
    /// them once its guards pass).
    pub fn serve(&self, router: &str) -> Php {
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let child = Command::new("php")
            .args(["-d", "display_errors=stderr", "-d", "expose_php=0", "-S", &format!("127.0.0.1:{port}"), "-t"])
            .arg(&self.app)
            .arg(self.app.join(router))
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
        Php { child, port }
    }

    /// The Rust handler's answer to the same request (`None`: it handed the request to PHP).
    pub fn rust(&self, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8], f: impl FnOnce(&mut Ctx) -> Step<Reply>) -> Option<Resp> {
        let mut map = HeaderMap::new();
        for (n, v) in headers {
            map.append(HeaderName::from_bytes(n.as_bytes()).unwrap(), HeaderValue::from_bytes(v.as_bytes()).unwrap());
        }
        let (path, query) = target.split_once('?').unwrap_or((target, ""));
        let mut ctx = Ctx {
            method: Method::from_bytes(method.as_bytes()).unwrap(),
            path: path.to_string(),
            query: query.to_string(),
            cookies: super::parse_cookies(&map),
            headers: map,
            remote_addr: "127.0.0.1".parse::<IpAddr>().unwrap(),
            body: body.to_vec(),
            out: Reply::new(),
            env: self.env(),
        };
        match f(&mut ctx) {
            Step::Go(r) | Step::Halt(r) => Some(Resp { status: r.status, headers: r.headers, body: r.body }),
            Step::Php => None,
        }
    }

    /// Every file under `data_storage/<sub>` with its content, sorted by path.
    pub fn files(&self, sub: &str) -> Vec<(String, Vec<u8>)> {
        fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, Vec<u8>)>) {
            let Ok(entries) = std::fs::read_dir(dir) else { return };
            for e in entries.flatten() {
                let p = e.path();
                if p.is_dir() {
                    out.push((format!("{}/", p.strip_prefix(base).unwrap().display()), Vec::new()));
                    walk(&p, base, out);
                } else {
                    out.push((p.strip_prefix(base).unwrap().display().to_string(), std::fs::read(&p).unwrap_or_default()));
                }
            }
        }
        let base = self.app.join("data_storage").join(sub);
        let mut out = Vec::new();
        walk(&base, &base, &mut out);
        out.sort();
        out
    }

    pub fn clear(&self, sub: &str) {
        let _ = std::fs::remove_dir_all(self.app.join("data_storage").join(sub));
    }

    /// Copies `data_storage/<sub>` aside (`save`) or puts it back (`restore`), so both sides start from the same files.
    pub fn snapshot(&self, sub: &str, name: &str, restore: bool) {
        let live = self.app.join("data_storage").join(sub);
        let saved = self.root.join("snap").join(name).join(sub);
        let (from, to) = if restore { (&saved, &live) } else { (&live, &saved) };
        let _ = std::fs::remove_dir_all(to);
        if from.exists() {
            copy_dir(from, to);
        }
    }
}

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            copy_dir(&p, &to.join(e.file_name()));
        } else {
            std::fs::copy(&p, to.join(e.file_name())).unwrap();
        }
    }
}

impl Drop for App {
    fn drop(&mut self) {
        if !std::thread::panicking() {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }
}

pub struct Php {
    child: Child,
    port: u16,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Resp {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Resp {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().rev().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
    /// The headers both sides must agree on, lower-cased names, with the per-request random values masked.
    pub fn comparable_headers(&self) -> Vec<String> {
        self.headers
            .iter()
            .filter(|(n, _)| !["host", "date", "connection", "x-powered-by"].contains(&n.to_ascii_lowercase().as_str()))
            .map(|(n, v)| {
                let mut v = v.clone();
                while let Some(i) = v.find("'nonce-") {
                    let end = v[i + 7..].find('\'').map(|e| i + 7 + e).unwrap_or(v.len());
                    v.replace_range(i..end, "<NONCE>");
                }
                if n.eq_ignore_ascii_case("x-l8-request-id") {
                    v = "<ID>".into();
                }
                format!("{}: {v}", n.to_ascii_lowercase())
            })
            .collect()
    }
}

impl Php {
    /// One HTTP/1.0 request with exactly these headers and body.
    pub fn req(&self, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Resp {
        let mut stream = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
        let mut req = format!("{method} {target} HTTP/1.0\r\n").into_bytes();
        for (k, v) in headers {
            req.extend_from_slice(format!("{k}: {v}\r\n").as_bytes());
        }
        if !body.is_empty() || method == "POST" {
            req.extend_from_slice(format!("Content-Length: {}\r\n", body.len()).as_bytes());
        }
        req.extend_from_slice(b"\r\n");
        req.extend_from_slice(body);
        stream.write_all(&req).unwrap();
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).unwrap();
        let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap_or(raw.len());
        let head = String::from_utf8_lossy(&raw[..split]).into_owned();
        let body = raw.get(split + 4..).unwrap_or_default().to_vec();
        let mut lines = head.split("\r\n");
        let status = lines.next().unwrap_or("").split(' ').nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
        let headers = lines.filter_map(|l| l.split_once(": ").map(|(n, v)| (n.to_string(), v.to_string()))).collect();
        Resp { status, headers, body }
    }
}

impl Drop for Php {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Asserts that both answers are the same: status, headers (as `comparable_headers`, after `mask`) and body (after
/// `mask`). `mask` replaces values that differ by design (times, random ids).
pub fn assert_same(label: &str, php: &Resp, rust: &Resp, mask: impl Fn(&str) -> String) {
    assert_eq!(php.status, rust.status, "{label}: status (PHP body: {})", php.text());
    let ph: Vec<String> = php.comparable_headers().iter().map(|h| mask(h)).collect();
    let rh: Vec<String> = rust.comparable_headers().iter().map(|h| mask(h)).collect();
    assert_eq!(ph, rh, "{label}: headers");
    assert_eq!(mask(&php.text()), mask(&rust.text()), "{label}: body");
}

/// Masks every run of digits (for values that depend on the second or millisecond a side ran at).
pub fn mask_digits(s: &str) -> String {
    let mut out = String::new();
    let mut in_num = false;
    for c in s.chars() {
        if c.is_ascii_digit() {
            if !in_num {
                out.push('#');
            }
            in_num = true;
        } else {
            in_num = false;
            out.push(c);
        }
    }
    out
}

pub fn no_mask(s: &str) -> String {
    s.to_string()
}

/// The controllers, as router.php reaches them once its guards pass (same libraries loaded, same `REQUEST_URI`).
const HARNESS_ROUTER: &str = r#"<?php
$p = (string)parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
require_once __DIR__ . '/constancia-project-serve.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/l8-html.php';
require_once __DIR__ . '/pqc-actions-lib.php';
require_once __DIR__ . '/vpn-gate-lib.php';
if ($p === '/api/vpn-gate') vpnGateStatusApi();
require_once __DIR__ . '/raas-debt-lib.php';
if ($p === '/api/inbox') {
    $q = parse_url($_SERVER['REQUEST_URI'], PHP_URL_QUERY);
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status' . (is_string($q) && $q !== '' ? '?' . $q : '');
    require __DIR__ . '/inbox-api.php';
    exit;
}
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/platform-peak-lib.php';
if ($p === '/api/hashcod-text-editor') { require __DIR__ . '/hashcod-text-editor.php'; exit; }
if (preg_match('~^/api/neural/(?:estado|sesion|webhook)$~', $p) === 1) { require __DIR__ . '/hashcod-neural.php'; exit; }
if ($p === '/api/device-usage') { require __DIR__ . '/device-usage.php'; exit; }
http_response_code(404);
echo 'harness: no route';
"#;
