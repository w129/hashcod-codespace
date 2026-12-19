//! Parity of `/api/platform-raas`, `/api/raas-debt` and `/api/ussd/*` with the real PHP code: `php -S router.php` over a
//! copy of the app, the same requests sent to it and to the Rust handlers (called directly, since the router prelude is
//! not ported yet), then the answers and the files left under `data_storage/` compared. Skipped without `php`.

use std::collections::BTreeMap;
use std::net::{IpAddr, SocketAddr};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use hyper::header::{HeaderMap, HeaderName, HeaderValue};
use hyper::Method;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::core::env::Env;
use crate::core::{parse_cookies, Ctx, Reply, Step};
use crate::seal::Secret;
use crate::State;

pub const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef";
pub const HOST: &str = "example.test";
pub const ORIGIN: &str = "http://example.test";

/// Settings that change what the shared steps answer; the parity checks wait while another test has them set.
const FOREIGN_VARS: &[&str] = &[
    "L8_REDIS_URL", "REDIS_URL", "L8_CORS_ORIGINS", "SUPABASE_URL", "DESKCOMM_CRM_URL", "HASHCOD_SHARED_CLOUD_URL", "RAILWAY_ENVIRONMENT_ID",
    "L8_TRUST_PROXY", "HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL", "L8_ABUSE_GATE", "HASHCOD_DESKTOP", "CF_TURNSTILE_SITE_KEY",
    "HASHCOD_REQUIRE_LOGIN", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY",
];
/// The settings these libraries read, set for both sides by each test.
const OWN_VARS: &[&str] = &["USSD_SHORTCODE", "SMS_NUMBER", "HASHCOD_PEAK_OFF", "HASHCOD_PEAK_CLOCK", "HASHCOD_PEAK_TZ", "HASHCOD_RAAS_DEBT_CLOCK"];

static LOCK: Mutex<()> = Mutex::new(());
static NEXT_IP: AtomicU32 = AtomicU32::new(0);

pub fn lock() -> MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|p| p.into_inner())
}

pub fn php_available() -> bool {
    Command::new("php").arg("-v").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
}

fn foreign_set() -> bool {
    FOREIGN_VARS.iter().any(|v| std::env::var_os(v).is_some())
}

/// Waits (up to 30 s) until no other test has changed a setting the shared steps read.
pub fn wait_clean() {
    for _ in 0..3000 {
        if !foreign_set() {
            return;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("another test kept a shared setting set");
}

/// A loopback address of its own for each scenario, so rate-limit counters never mix.
pub fn fresh_ip() -> IpAddr {
    let n = NEXT_IP.fetch_add(1, Ordering::SeqCst) + std::process::id() % 200 * 256;
    IpAddr::from([127, 10 + (n / 65024 % 200) as u8, (n / 254 % 256) as u8, (n % 254 + 2) as u8])
}

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
}

fn copy_app(to: &Path) {
    std::fs::create_dir_all(to.join("config")).unwrap();
    for e in std::fs::read_dir(repo_root()).unwrap().flatten() {
        let p = e.path();
        if p.is_file() && p.extension().is_some_and(|x| x == "php") {
            std::fs::copy(&p, to.join(e.file_name())).unwrap();
        }
    }
    for e in std::fs::read_dir(repo_root().join("config")).unwrap().flatten() {
        if e.path().is_file() {
            std::fs::copy(e.path(), to.join("config").join(e.file_name())).unwrap();
        }
    }
    std::fs::write(to.join("__sign.php"), SIGN).unwrap();
    std::fs::write(to.join("__verify.php"), VERIFY).unwrap();
}

/// Signs journal records with PHP's own `pjSign` (stdin: `[{t, kind, label, usd, tamper?}]`, stdout: the JSONL file).
const SIGN: &str = r#"<?php
require __DIR__.'/security.php'; require_once __DIR__.'/platform-journal-lib.php';
$in = json_decode(stream_get_contents(STDIN), true); $prev = str_repeat('0', 64); $seq = 0; $out = '';
foreach ($in as $e) { $seq++; $entry = ['seq' => $seq, 't' => $e['t'], 'kind' => $e['kind'], 'label' => $e['label'], 'usd' => round($e['usd'], 2), 'prev' => $prev];
  $entry['hash'] = pjSign($entry, $prev); if (!empty($e['tamper'])) $entry['usd'] += 1;
  $out .= json_encode($entry, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n"; $prev = $entry['hash']; }
echo $out;
"#;

/// Checks Rust-written data with PHP's own readers: `{"journal": owner}` → pjVerify of the chain; `{"pin": [pin, hash]}`
/// → ussdPinOk.
const VERIFY: &str = r#"<?php
require __DIR__.'/security.php'; require_once __DIR__.'/platform-ussd-lib.php';
$in = json_decode(stream_get_contents(STDIN), true);
if (isset($in['journal'])) { ['entries' => $e, 'head' => $h] = pjEntries($in['journal']); echo json_encode(['ok' => pjVerify($e, $h), 'count' => count($e)]); }
if (isset($in['pin'])) echo json_encode(['ok' => ussdPinOk($in['pin'][0], $in['pin'][1])]);
if (isset($in['hash'])) echo json_encode(['hash' => ussdPinHash($in['hash'])]);
"#;

/// One scenario: a PHP app and a Rust app (each its own data_storage), and the settings both see.
pub struct Pair {
    _dir: tempfile::TempDir,
    pub php_app: PathBuf,
    pub rust_app: PathBuf,
    secrets: PathBuf,
    vars: Vec<(String, String)>,
    child: Child,
    port: u16,
    state: State,
    ip: std::cell::Cell<IpAddr>,
}

impl Pair {
    pub fn new(vars: &[(&str, &str)]) -> Pair {
        let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/raas-parity");
        std::fs::create_dir_all(&base).unwrap();
        let dir = tempfile::tempdir_in(&base).unwrap();
        let php_app = dir.path().join("php");
        let rust_app = dir.path().join("rust");
        let secrets = dir.path().join("secrets");
        copy_app(&php_app);
        copy_app(&rust_app);
        std::fs::create_dir_all(&secrets).unwrap();
        std::fs::write(secrets.join("L8_ACCESS_GATE_COOKIE_SECRET"), KEY).unwrap();
        let mut all: Vec<(String, String)> = vec![("L8_ACCESS_GATE_COOKIE_SECRET".into(), KEY.into())];
        all.extend(vars.iter().map(|(k, v)| (k.to_string(), v.to_string())));
        for v in OWN_VARS {
            std::env::remove_var(v);
        }
        for (k, v) in vars {
            std::env::set_var(k, v);
        }
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let child = Command::new("php")
            .args(["-d", "display_errors=stderr", "-S", &format!("127.0.0.1:{port}"), "router.php"])
            .current_dir(&php_app)
            .env_clear()
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .envs(all.iter().map(|(k, v)| (k.clone(), v.clone())))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("php -S");
        for _ in 0..400 {
            if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        let env = Arc::new(Env { app_dir: rust_app.clone(), secrets_dir: secrets.clone() });
        let client = hyper_util::client::legacy::Client::builder(hyper_util::rt::TokioExecutor::new()).build(hyper_util::client::legacy::connect::HttpConnector::new());
        let state = State { upstream: format!("127.0.0.1:{port}"), client, edge: crate::core::hcs::Edge::new(), env };
        Pair { _dir: dir, php_app, rust_app, secrets, vars: all, child, port, state, ip: std::cell::Cell::new(fresh_ip()) }
    }

    /// Later requests come from another address (rate-limit counters start over).
    pub fn next_ip(&self) {
        self.ip.set(fresh_ip());
    }

    /// Writes the same file (relative to the app) on both sides.
    pub fn seed(&self, rel: &str, data: &[u8]) {
        for app in [&self.php_app, &self.rust_app] {
            let p = app.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, data).unwrap();
        }
    }

    /// The directories router.php's debt gate (`raasDebtRouterGate`, part of the prelude, not of these handlers) creates
    /// when it reads a signed-in account's ledger before `/api/ussd/*`: made on both sides up front.
    pub fn debt_gate_dirs(&self) {
        for app in [&self.php_app, &self.rust_app] {
            for d in ["data_storage/platform-journal", "data_storage/raas-debt"] {
                crate::core::raas_php::mkdir_0700(&app.join(d));
            }
        }
    }

    /// Runs one of the helper scripts with PHP in `app`.
    pub fn php_script(&self, app: &Path, script: &str, stdin: &str) -> String {
        let mut child = Command::new("php")
            .arg(script)
            .current_dir(app)
            .env_clear()
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .envs(self.vars.iter().map(|(k, v)| (k.clone(), v.clone())))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        use std::io::Write;
        child.stdin.take().unwrap().write_all(stdin.as_bytes()).unwrap();
        let out = child.wait_with_output().unwrap();
        assert!(out.status.success(), "php {script}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap()
    }

    /// A journal file for `owner` with records signed by PHP, on both sides.
    pub fn seed_journal(&self, owner: &str, records: &Value) {
        let jsonl = self.php_script(&self.php_app, "__sign.php", &records.to_string());
        let name = crate::core::raas_php::sha256_hex(owner.as_bytes());
        self.seed(&format!("data_storage/platform-journal/{name}.jsonl"), jsonl.as_bytes());
    }

    /// Sends the request to PHP and to Rust (in that order) and returns both answers.
    pub fn both(&self, handler: super::super::Route, method: &str, path: &str, headers: &[(&str, &str)], body: &[u8]) -> (Answer, Answer) {
        wait_clean();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let php = rt.block_on(self.php(method, path, headers, body));
        wait_clean();
        let rust = rt.block_on(self.rust(handler, method, path, headers, body));
        (php, rust)
    }

    async fn php(&self, method: &str, path: &str, headers: &[(&str, &str)], body: &[u8]) -> Answer {
        let socket = tokio::net::TcpSocket::new_v4().unwrap();
        socket.bind(SocketAddr::new(self.ip.get(), 0)).unwrap();
        let mut stream = socket.connect(SocketAddr::from(([127, 0, 0, 1], self.port))).await.unwrap();
        let mut req = format!("{method} {path} HTTP/1.0\r\nHost: {HOST}\r\n");
        for (n, v) in headers {
            req.push_str(&format!("{n}: {v}\r\n"));
        }
        if !body.is_empty() || method == "POST" {
            req.push_str(&format!("Content-Length: {}\r\n", body.len()));
        }
        req.push_str("\r\n");
        stream.write_all(req.as_bytes()).await.unwrap();
        stream.write_all(body).await.unwrap();
        let mut raw = Vec::new();
        tokio::time::timeout(Duration::from_secs(60), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
        let end = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("an HTTP answer");
        let head = String::from_utf8_lossy(&raw[..end]).into_owned();
        let mut lines = head.split("\r\n");
        let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
        let headers = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(n, v)| (n.trim().to_string(), v.trim().to_string()))
            .filter(|(n, _)| !["host", "date", "connection", "x-powered-by"].contains(&n.to_ascii_lowercase().as_str()))
            .collect();
        Answer { status, headers, body: raw[end + 4..].to_vec() }
    }

    async fn rust(&self, route: super::super::Route, method: &str, path: &str, headers: &[(&str, &str)], body: &[u8]) -> Answer {
        let mut map = HeaderMap::new();
        map.append(hyper::header::HOST, HeaderValue::from_static(HOST));
        for (n, v) in headers {
            map.append(HeaderName::from_bytes(n.to_ascii_lowercase().as_bytes()).unwrap(), HeaderValue::from_str(v).unwrap());
        }
        if !body.is_empty() || method == "POST" {
            map.append(hyper::header::CONTENT_LENGTH, HeaderValue::from(body.len()));
        }
        let mut ctx = Ctx {
            method: Method::from_bytes(method.as_bytes()).unwrap(),
            path: path.to_string(),
            query: String::new(),
            cookies: parse_cookies(&map),
            headers: map,
            remote_addr: self.ip.get(),
            body: body.to_vec(),
            out: Reply::new(),
            env: self.state.env.clone(),
        };
        match (route.handler)(&self.state, &mut ctx).await {
            Step::Go(r) | Step::Halt(r) => Answer { status: r.status, headers: r.headers, body: r.body },
            Step::Php => panic!("Rust handed {method} {path} to PHP"),
        }
    }

    /// The files under data_storage/ on both sides (without the caches and the security counters), normalized.
    pub fn assert_same_files(&self, case: &str) {
        let php = files(&self.php_app.join("data_storage"));
        let rust = files(&self.rust_app.join("data_storage"));
        assert_eq!(php.keys().collect::<Vec<_>>(), rust.keys().collect::<Vec<_>>(), "file set, {case}");
        for (name, (pmode, pdata)) in &php {
            let (rmode, rdata) = &rust[name];
            assert_eq!(pmode, rmode, "mode of {name}, {case}");
            assert_eq!(normalize(pdata), normalize(rdata), "contents of {name}, {case}");
        }
    }
}

impl Drop for Pair {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        for v in OWN_VARS {
            std::env::remove_var(v);
        }
        let _ = &self.secrets;
    }
}

fn files(root: &Path) -> BTreeMap<String, (u32, String)> {
    let mut out = BTreeMap::new();
    fn walk(root: &Path, dir: &Path, out: &mut BTreeMap<String, (u32, String)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for e in entries.flatten() {
            let p = e.path();
            let rel = p.strip_prefix(root).unwrap().to_string_lossy().into_owned();
            if rel == "cache" || rel == "security" || rel.starts_with("cache/") || rel.starts_with("security/") {
                continue;
            }
            let mode = std::fs::metadata(&p).unwrap().permissions().mode() & 0o777;
            if p.is_dir() {
                out.insert(format!("{rel}/"), (mode, String::new()));
                walk(root, &p, out);
            } else {
                out.insert(rel, (mode, String::from_utf8_lossy(&std::fs::read(&p).unwrap()).into_owned()));
            }
        }
    }
    walk(root, root, &mut out);
    out
}

/// What one side answered.
#[derive(Debug, Clone)]
pub struct Answer {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Answer {
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or_else(|_| panic!("not JSON: {}", String::from_utf8_lossy(&self.body)))
    }
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().rev().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
    pub fn cookies(&self) -> Vec<&str> {
        self.headers.iter().filter(|(n, _)| n.eq_ignore_ascii_case("set-cookie")).map(|(_, v)| v.as_str()).collect()
    }
}

fn now() -> i64 {
    crate::core::auth::now()
}

/// Replaces values that differ between two runs by nature: instants of this moment, the CSP nonce, sealed cookie values,
/// cookie Max-Age, journal hashes (checked with PHP separately) and Argon2id hashes (checked with PHP separately).
pub fn normalize(s: &str) -> String {
    let b = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let t = now();
    let mut i = 0;
    while i < b.len() {
        if b[i].is_ascii_digit() && (i == 0 || !b[i - 1].is_ascii_alphanumeric()) {
            let start = i;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            let run = &s[start..i];
            let alnum_after = i < b.len() && b[i].is_ascii_alphabetic();
            match run.parse::<i64>() {
                Ok(v) if run.len() == 10 && (v - t).abs() <= 15 && !alnum_after => out.extend_from_slice(b"<now>"),
                _ => out.extend_from_slice(run.as_bytes()),
            }
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    let mut s = String::from_utf8(out).unwrap();
    s = replace_after(&s, "'nonce-", |c| c != '\'');
    s = replace_after(&s, "hashcod_visitor_v1=", |c| c != ';');
    s = replace_after(&s, "Max-Age=", |c| c.is_ascii_digit());
    s = replace_after(&s, "expires=", |c| c != ';');
    s = replace_after(&s, "\"hash\":\"", |c| c.is_ascii_hexdigit());
    s = replace_after(&s, "$argon2id$", |c| c != '"');
    s
}

fn replace_after(s: &str, marker: &str, keep: impl Fn(char) -> bool) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(pos) = rest.find(marker) {
        out.push_str(&rest[..pos + marker.len()]);
        rest = &rest[pos + marker.len()..];
        let end = rest.char_indices().find(|(_, c)| !keep(*c)).map(|(i, _)| i).unwrap_or(rest.len());
        out.push('…');
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// Status, headers (in order) and body, after `normalize`.
pub fn assert_same(php: &Answer, rust: &Answer, case: &str) {
    assert_eq!(php.status, rust.status, "status, {case}\nphp: {}\nrust: {}", php.text(), rust.text());
    let h = |a: &Answer| -> Vec<String> {
        a.headers
            .iter()
            .filter(|(n, _)| !n.eq_ignore_ascii_case("x-l8-request-id"))
            .map(|(n, v)| format!("{}: {}", n.to_ascii_lowercase(), normalize(v)))
            .collect()
    };
    assert_eq!(h(php), h(rust), "headers, {case}");
    assert_eq!(php.header("x-l8-request-id").is_some(), rust.header("x-l8-request-id").is_some(), "request id, {case}");
    assert_eq!(normalize(&php.text()), normalize(&rust.text()), "body, {case}");
}

/* ------------------------------------------------------------ cookies ------------------------------------------------------------ */

pub fn visitor_cookie(id: &str) -> String {
    let token = Secret::from_value(KEY).seal(&json!({"kind": "visitor-v1", "host": HOST, "id": id}));
    format!("hashcod_visitor_v1={token}")
}

pub fn session_cookie(uid: &str, email: &str, guest_until: i64) -> String {
    let exp = if guest_until > 0 { guest_until } else { now() + 3600 };
    let token = Secret::from_value(KEY).seal(&json!({"kind": "auth-v1", "host": HOST, "uid": uid, "email": email, "exp": exp, "ca": 1_700_000_000, "ep": 1, "guestUntil": guest_until}));
    format!("hashcod_auth_v1={token}")
}

/// Runs one parity test alone in a fresh copy of the test binary, with a clean environment: other modules' tests change
/// process-wide settings (and leave them set), which the shared steps read. `true` when this is the parent, which has
/// then checked the child's result.
pub fn isolated(name: &str) -> bool {
    if std::env::var_os("RAAS_PARITY_CHILD").is_some() {
        return false;
    }
    let full = format!("{}::{name}", module_path!().split_once("::").map(|(_, rest)| rest).unwrap_or(module_path!()));
    let out = Command::new(std::env::current_exe().unwrap())
        .args([full.as_str(), "--exact", "--test-threads=1", "--nocapture"])
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .env("RAAS_PARITY_CHILD", "1")
        .output()
        .unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success() && text.contains("1 passed"), "{full} failed in its own process:\n{text}");
    if text.contains("parity test skipped") {
        eprintln!("{full}: skipped (php not on PATH)");
    }
    true
}

pub fn skip() -> bool {
    if !php_available() {
        eprintln!("php not on PATH: parity test skipped");
        return true;
    }
    if foreign_set() {
        // Wait for other tests first; a setting that stays (the developer's own environment) skips the check.
        for _ in 0..500 {
            if !foreign_set() {
                return false;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        eprintln!("a shared setting is set in this environment: parity test skipped");
        return true;
    }
    false
}

/* ============================================================ the cases ============================================================ */

use super::super::Route;

const VISITOR: &str = "00112233445566778899aabbccddeeff";
const UID1: &str = "0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
const UID2: &str = "1c7a2d3f-4b5e-4f60-9bac-1d2e3f4a5b6c";
const UID3: &str = "2d8b3e40-5c6f-4071-8cbd-2e3f4a5b6c7d";
const UID4: &str = "3e9c4f51-6d70-4182-9dce-3f4a5b6c7d8e";
const UID5: &str = "4fad5062-7e81-4293-8edf-4a5b6c7d8e9f";

fn raas_route() -> Route {
    super::route_for("/api/platform-raas").unwrap()
}
fn debt_route() -> Route {
    super::route_for("/api/raas-debt").unwrap()
}
fn ussd_route(path: &str) -> Route {
    super::super::ussd::route_for(path).unwrap()
}

fn month_now() -> String {
    crate::core::raas_php::gm_month(now()).unwrap()
}

/// Sends one request to both sides and compares the answers; returns PHP's.
fn check(pair: &Pair, route: fn() -> Route, method: &str, path: &str, headers: &[(&str, &str)], body: &str, case: &str) -> Answer {
    let (php, rust) = pair.both(route(), method, path, headers, body.as_bytes());
    assert_same(&php, &rust, case);
    php
}

#[test]
fn parity_platform_raas_reads() {
    if isolated("parity_platform_raas_reads") || skip() {
        return;
    }
    let _g = lock();
    let pair = Pair::new(&[("HASHCOD_PEAK_OFF", "1")]);
    let month = month_now();
    let account = crate::core::raas::account_bucket(UID1);
    let by_email = crate::core::raas::account_bucket("Ana@Example.com ");
    pair.seed(
        &format!("data_storage/platform-raas/{VISITOR}.json"),
        json!({&month: {"1-1@49": 2, "1-1": 1, "3-2@199": 1, "zz": 5, "m-jupyter@50": 1, "1-2@20": "3", "4-4@020": 1.0, "5-1": 0}, "2025-01": {"1-1@49": 9}}).to_string().as_bytes(),
    );
    pair.seed(&format!("data_storage/platform-raas/{account}.json"), json!({&month: {"1-1@49": 1, "psot-cert@6700": 1}}).to_string().as_bytes());
    pair.seed(&format!("data_storage/platform-raas/{by_email}.json"), json!({&month: {"m-pdf@25": 4}}).to_string().as_bytes());
    pair.seed("data_storage/platform-raas/prices.json", br#"{"prices":{"1-4":35,"2-1":-5,"nope":10,"3-3":"70","4-2":0},"seen":{},"log":[]}"#);
    pair.seed(&format!("data_storage/platform-raas/budget-{VISITOR}.json"), br#"{"cents":1000,"avatar":"mujer","at":1790000000}"#);
    pair.seed(&format!("data_storage/platform-raas/budget-{account}.json"), br#"{"cents":12345678,"avatar":"x","at":"y"}"#);

    let v = visitor_cookie(VISITOR);
    let s = format!("{}; {}", session_cookie(UID1, "Ana@Example.com ", 0), v);
    let g = format!("{}; {}", session_cookie(UID2, "g@x.y", now() + 600), v);
    let php = check(&pair, raas_route, "GET", "/api/platform-raas", &[("Origin", ORIGIN), ("Cookie", &v)], "", "visitor");
    assert_eq!(php.status, 200);
    assert_eq!(php.json()["budget"]["limit"], json!(10));
    let php = check(&pair, raas_route, "GET", "/api/platform-raas", &[("Origin", ORIGIN)], "", "new visitor");
    assert_eq!(php.cookies().len(), 2, "two calls of platformVisitorId, two new visitors");
    let php = check(&pair, raas_route, "GET", "/api/platform-raas", &[("Origin", ORIGIN), ("Cookie", &s)], "", "account");
    assert!(php.json()["totalUsd"].as_f64().unwrap() > 67.0);
    check(&pair, raas_route, "GET", "/api/platform-raas", &[("Origin", ORIGIN), ("Cookie", &g)], "", "guest");
    check(&pair, raas_route, "GET", "/api/platform-raas", &[("Sec-Fetch-Site", "same-origin"), ("Cookie", &v)], "", "no origin, same-origin fetch");
    let php = check(&pair, raas_route, "PUT", "/api/platform-raas", &[("Origin", ORIGIN)], "", "method");
    assert_eq!(php.status, 405);
    let php = check(&pair, raas_route, "GET", "/api/platform-raas", &[("Origin", "http://evil.test")], "", "origin");
    assert_eq!(php.status, 403);
    let php = check(&pair, raas_route, "GET", "/api/platform-raas", &[("Origin", ORIGIN), ("Sec-Fetch-Site", "cross-site")], "", "cross-site");
    assert_eq!(php.status, 403);
    check(&pair, raas_route, "GET", "/api/platform-raas", &[], "", "nothing");
    pair.assert_same_files("reads");
}

#[test]
fn parity_platform_raas_clicks() {
    if isolated("parity_platform_raas_clicks") || skip() {
        return;
    }
    let _g = lock();
    let pair = Pair::new(&[("HASHCOD_PEAK_OFF", "1")]);
    pair.seed("data_storage/platform-raas/prices.json", br#"{"prices":{"2-3":25}}"#);
    let month = month_now();
    pair.seed(&format!("data_storage/platform-raas/{VISITOR}.json"), json!({"2024-01": {"1-1": 1}, "2024-02": {}, "2023-12": {"x": 1}, &month: {"1-1@49": 1}}).to_string().as_bytes());
    let v = visitor_cookie(VISITOR);
    let s = format!("{}; {}", session_cookie(UID1, "ana@example.com", 0), v);
    let h: &[(&str, &str)] = &[("Origin", ORIGIN), ("Cookie", &v), ("Content-Type", "application/json")];
    let php = check(&pair, raas_route, "POST", "/api/platform-raas", h, r#"{"button":"1-1"}"#, "click");
    assert_eq!(php.status, 200);
    check(&pair, raas_route, "POST", "/api/platform-raas", h, r#"{"button":"2-3"}"#, "click at the administrator's price");
    check(&pair, raas_route, "POST", "/api/platform-raas", h, r#"{"button":"1-1","extra":[1,{"a":null}]}"#, "second click");
    let hs: &[(&str, &str)] = &[("Origin", ORIGIN), ("Cookie", &s)];
    check(&pair, raas_route, "POST", "/api/platform-raas", hs, r#"{"button":"m-skills"}"#, "click with an account");
    for (body, case) in [
        ("{", "invalid JSON"),
        ("[1,2]", "a list"),
        ("{}", "no button"),
        (r#"{"button":"m-jupyter"}"#, "server-only"),
        (r#"{"button":"psot-cert"}"#, "server-only certificate"),
        (r#"{"button":5}"#, "not a string"),
        (r#"{"button":"nope"}"#, "unknown"),
        ("\"1-1\"", "a scalar"),
        ("", "empty"),
    ] {
        let php = check(&pair, raas_route, "POST", "/api/platform-raas", h, body, case);
        assert_eq!(php.status, 400, "{case}");
    }
    pair.assert_same_files("clicks");
    // PHP reads the journal Rust wrote and finds the chain intact.
    for owner in [format!("v:{VISITOR}"), format!("u:{UID1}")] {
        let out: Value = serde_json::from_str(&pair.php_script(&pair.rust_app, "__verify.php", &json!({"journal": owner}).to_string())).unwrap();
        assert_eq!(out["ok"], json!(true), "chain of {owner}");
    }
    // A click without any cookie: the counter goes to a new visitor, the journal to a third new visitor.
    let other = Pair::new(&[("HASHCOD_PEAK_OFF", "1")]);
    let php = check(&other, raas_route, "POST", "/api/platform-raas", &[("Origin", ORIGIN)], r#"{"button":"3-1"}"#, "click without cookies");
    assert_eq!(php.cookies().len(), 3);
    let count = |app: &Path, dir: &str| std::fs::read_dir(app.join("data_storage").join(dir)).map(|d| d.count()).unwrap_or(0);
    assert_eq!(count(&other.php_app, "platform-raas"), count(&other.rust_app, "platform-raas"));
    assert_eq!(count(&other.php_app, "platform-journal"), count(&other.rust_app, "platform-journal"));
}

#[test]
fn parity_platform_raas_budget() {
    if isolated("parity_platform_raas_budget") || skip() {
        return;
    }
    let _g = lock();
    let pair = Pair::new(&[("HASHCOD_PEAK_OFF", "1")]);
    let v = visitor_cookie(VISITOR);
    let h: &[(&str, &str)] = &[("Origin", ORIGIN), ("Cookie", &v)];
    for (body, status, case) in [
        (r#"{"budget":5}"#, 200, "a limit"),
        (r#"{"budget":"x"}"#, 400, "not a number"),
        (r#"{"budget":true}"#, 400, "a boolean"),
        (r#"{"budget":0}"#, 400, "too low"),
        (r#"{"budget":100000000}"#, 400, "too high"),
        (r#"{"avatar":"x"}"#, 400, "unknown face"),
        (r#"{"avatar":3}"#, 400, "face not a string"),
        (r#"{"avatar":"mujer"}"#, 200, "a face"),
        (r#"{"budget":false,"avatar":null}"#, 200, "nothing changes"),
        (r#"{"budget":12.345}"#, 200, "rounded to cents"),
        (r#"{"budget":null}"#, 200, "limit removed"),
        (r#"{"budget":0.5,"button":"1-1"}"#, 200, "the limit wins over a button"),
    ] {
        let php = check(&pair, raas_route, "POST", "/api/platform-raas", h, body, case);
        assert_eq!(php.status, status, "{case}");
    }
    pair.assert_same_files("budget");
    // The limit (0.50) with 0.40 spent: 0.20 more is refused, 0.10 fits.
    let month = month_now();
    pair.seed(&format!("data_storage/platform-raas/{VISITOR}.json"), json!({&month: {"1-2@20": 2}}).to_string().as_bytes());
    let php = check(&pair, raas_route, "POST", "/api/platform-raas", h, r#"{"button":"1-2"}"#, "over the limit");
    assert_eq!(php.status, 402);
    let php = check(&pair, raas_route, "POST", "/api/platform-raas", h, r#"{"button":"4-3"}"#, "within the limit");
    assert_eq!(php.status, 200);
    let php = check(&pair, raas_route, "POST", "/api/platform-raas", h, r#"{"button":"4-3"}"#, "now over");
    assert_eq!(php.status, 402);
    pair.assert_same_files("budget reached");
}

#[test]
fn parity_platform_raas_peak_and_rate() {
    if isolated("parity_platform_raas_peak_and_rate") || skip() {
        return;
    }
    let _g = lock();
    let v = visitor_cookie(VISITOR);
    let h: &[(&str, &str)] = &[("Origin", ORIGIN), ("Cookie", &v)];
    // 2026-12-18 20:10 UTC is 16:10 in Santo Domingo: a TBU pause. 21:00 UTC (17:00) is not.
    let pause = Pair::new(&[("HASHCOD_PEAK_CLOCK", "1797624600")]);
    let php = check(&pause, raas_route, "POST", "/api/platform-raas", h, r#"{"button":"1-1"}"#, "TBU pause");
    assert_eq!(php.status, 403);
    pause.assert_same_files("pause");
    let calm = Pair::new(&[("HASHCOD_PEAK_CLOCK", "1797627600"), ("HASHCOD_PEAK_TZ", "0")]);
    let php = check(&calm, raas_route, "POST", "/api/platform-raas", h, r#"{"button":"1-1"}"#, "no pause");
    assert_eq!(php.status, 200);
    let lima = Pair::new(&[("HASHCOD_PEAK_CLOCK", "1797627600"), ("HASHCOD_PEAK_TZ", "America/Lima")]);
    let php = check(&lima, raas_route, "POST", "/api/platform-raas", h, r#"{"button":"1-1"}"#, "pause in Lima (16:00)");
    assert_eq!(php.status, 403);
    // 30 reads a minute per address; the 31st is refused on both sides.
    let rate = Pair::new(&[("HASHCOD_PEAK_OFF", "1")]);
    let mut last = 0;
    for i in 0..31 {
        last = check(&rate, raas_route, "GET", "/api/platform-raas", h, "", &format!("read {i}")).status;
    }
    assert_eq!(last, 429);
}

/// 2026-12 charges, one January charge, a visit, a tampered charge and one from before the policy.
fn debt_journal(pair: &Pair, uid: &str) {
    let dec = 1_796_342_400 + 86_400;
    let jan = 1_798_761_600 + 86_400;
    pair.seed_journal(
        &format!("u:{uid}"),
        &json!([
            {"t": 1_796_000_000, "kind": "raas", "label": "antes", "usd": 50.0},
            {"t": dec, "kind": "raas", "label": "Abrió Diagramas", "usd": 0.6},
            {"t": dec + 60, "kind": "visit", "label": "Entrada", "usd": 0.0},
            {"t": dec + 120, "kind": "raas", "label": "Abrió OpenCode", "usd": 0.5},
            {"t": dec + 180, "kind": "raas", "label": "alterado", "usd": 3.0, "tamper": true},
            {"t": jan, "kind": "raas", "label": "Abrió drawDB", "usd": 0.3},
        ]),
    );
}

fn payments(pair: &Pair, uid: &str, list: Value) {
    let name = crate::core::raas_php::sha256_hex(format!("u:{uid}").as_bytes());
    pair.seed(&format!("data_storage/raas-debt/{name}.json"), json!({"list": list}).to_string().as_bytes());
}

#[test]
fn parity_raas_debt() {
    if isolated("parity_raas_debt") || skip() {
        return;
    }
    let _g = lock();
    // 2027-01-05: December is closed and due on 2027-01-15 at 23:59:59 (UTC−4).
    let pair = Pair::new(&[("HASHCOD_RAAS_DEBT_CLOCK", "1799107200")]);
    for uid in [UID1, UID2, UID3, UID4] {
        debt_journal(&pair, uid);
    }
    payments(&pair, UID2, json!([{"id": "a", "usd": 1.1, "kind": "pago", "note": "", "at": 1, "by": "admin"}]));
    payments(&pair, UID3, json!([{"id": "a", "usd": 2.0, "kind": "pago"}, {"id": "b", "usd": 5, "kind": "ajuste", "voided": {"at": 2, "by": "admin"}}, "junk"]));
    payments(&pair, UID4, json!([{"id": "a", "usd": 1.1, "kind": "pago", "voided": {"at": 2, "by": "admin"}}]));
    let h = |uid: &str| format!("{}", session_cookie(uid, "a@b.c", 0));
    let php = check(&pair, debt_route, "GET", "/api/raas-debt", &[("Origin", ORIGIN)], "", "no account");
    assert_eq!(php.json(), json!({"ok": true, "account": false, "state": "clear"}));
    let php = check(&pair, debt_route, "GET", "/api/raas-debt", &[("Origin", ORIGIN), ("Cookie", &h(UID1))], "", "due");
    assert_eq!(php.json()["state"], "due");
    assert!(php.json()["payUrl"].as_str().unwrap().starts_with("https://wa.me/"));
    let php = check(&pair, debt_route, "GET", "/api/raas-debt", &[("Origin", ORIGIN), ("Cookie", &h(UID2))], "", "paid");
    assert_eq!(php.json()["state"], "clear");
    let php = check(&pair, debt_route, "GET", "/api/raas-debt", &[("Origin", ORIGIN), ("Cookie", &h(UID3))], "", "credit");
    assert!(php.json()["creditUsd"].as_f64().unwrap() > 0.0);
    let php = check(&pair, debt_route, "GET", "/api/raas-debt", &[("Origin", ORIGIN), ("Cookie", &h(UID4))], "", "voided payment");
    assert_eq!(php.json()["state"], "due");
    check(&pair, debt_route, "GET", "/api/raas-debt", &[("Origin", ORIGIN), ("Cookie", &h(UID5))], "", "account without charges");
    let guest = session_cookie(UID1, "a@b.c", now() + 600);
    check(&pair, debt_route, "GET", "/api/raas-debt", &[("Origin", ORIGIN), ("Cookie", &guest)], "", "guest");
    let php = check(&pair, debt_route, "POST", "/api/raas-debt", &[("Origin", ORIGIN)], "", "method");
    assert_eq!(php.status, 405);
    let php = check(&pair, debt_route, "GET", "/api/raas-debt", &[("Origin", "https://example.test")], "", "origin");
    assert_eq!(php.status, 403);
    check(&pair, debt_route, "GET", "/api/raas-debt", &[("Sec-Fetch-Site", "cross-site")], "", "cross-site");
    pair.assert_same_files("debt");

    // 2027-01-20: past the due date, the account is blocked.
    let late = Pair::new(&[("HASHCOD_RAAS_DEBT_CLOCK", "1800403200")]);
    debt_journal(&late, UID1);
    let php = check(&late, debt_route, "GET", "/api/raas-debt", &[("Origin", ORIGIN), ("Cookie", &h(UID1))], "", "blocked");
    assert_eq!(php.json()["state"], "blocked");
    late.assert_same_files("debt blocked");

    // 60 a minute; the 61st is refused.
    let mut last = 0;
    for i in 0..61 {
        last = check(&late, debt_route, "GET", "/api/raas-debt", &[("Origin", ORIGIN)], "", &format!("read {i}")).status;
    }
    assert_eq!(last, 429);
}

fn ussd_pin_of(app: &Path, uid: &str) -> String {
    let doc: Value = serde_json::from_slice(&std::fs::read(app.join("data_storage/platform-ussd/ussd.json")).unwrap()).unwrap();
    doc["users"][uid]["pin"].as_str().unwrap().to_string()
}

#[test]
fn parity_ussd() {
    if isolated("parity_ussd") || skip() {
        return;
    }
    let _g = lock();
    let pair = Pair::new(&[("USSD_SHORTCODE", " *1290# "), ("SMS_NUMBER", "+1 (809) 555-0000")]);
    let config = || ussd_route("/api/ussd/config");
    let link = || ussd_route("/api/ussd/vincular");
    let s1 = session_cookie(UID1, "a@b.c", 0);
    let s2 = session_cookie(UID2, "b@b.c", 0);
    let h1: &[(&str, &str)] = &[("Origin", ORIGIN), ("Cookie", &s1)];
    let h2: &[(&str, &str)] = &[("Origin", ORIGIN), ("Cookie", &s2)];
    pair.debt_gate_dirs();

    let php = check(&pair, config, "GET", "/api/ussd/config", &[("Origin", ORIGIN)], "", "no session");
    assert_eq!(php.status, 401);
    let php = check(&pair, config, "POST", "/api/ussd/config", h1, "{}", "method on config");
    assert_eq!((php.status, php.header("Allow")), (405, Some("GET")));
    let php = check(&pair, link, "GET", "/api/ussd/vincular", h1, "", "method on vincular");
    assert_eq!((php.status, php.header("Allow")), (405, Some("POST, DELETE")));
    check(&pair, link, "PUT", "/api/ussd/vincular", h1, "", "PUT");
    check(&pair, config, "GET", "/api/ussd/config", &[("Origin", "http://evil.test"), ("Cookie", &s1)], "", "origin");
    check(&pair, config, "GET", "/api/ussd/config", &[("Origin", ORIGIN), ("Cookie", &s1), ("Sec-Fetch-Site", "cross-site")], "", "cross-site");
    let php = check(&pair, config, "GET", "/api/ussd/config", h1, "", "not linked");
    assert_eq!(php.json()["linked"], json!(false));
    pair.assert_same_files("read before linking");

    let php = check(&pair, link, "POST", "/api/ussd/vincular", h1, r#"{"phone":"+1 809 555 1234","pin":"4826"}"#, "link");
    assert_eq!(php.status, 200);
    pair.assert_same_files("linked");
    // Each side accepts the other's PIN hash.
    let rust_hash = ussd_pin_of(&pair.rust_app, UID1);
    let out: Value = serde_json::from_str(&pair.php_script(&pair.rust_app, "__verify.php", &json!({"pin": ["4826", rust_hash]}).to_string())).unwrap();
    assert_eq!(out["ok"], json!(true), "PHP verifies Rust's PIN hash");
    let out: Value = serde_json::from_str(&pair.php_script(&pair.rust_app, "__verify.php", &json!({"pin": ["4827", rust_hash]}).to_string())).unwrap();
    assert_eq!(out["ok"], json!(false));
    let php_hash = ussd_pin_of(&pair.php_app, UID1);
    let Step::Go(key) = crate::core::raas_php::access_key(&pair.state.env) else { panic!() };
    assert_eq!(crate::core::ussd::pin_ok(&key, "4826", &php_hash), Some(true), "Rust verifies PHP's PIN hash");
    assert_eq!(crate::core::ussd::pin_ok(&key, "4827", &php_hash), Some(false));

    let php = check(&pair, config, "GET", "/api/ussd/config", h1, "", "linked read");
    assert_eq!(php.json()["phone"], "+1809***1234");
    check(&pair, link, "POST", "/api/ussd/vincular", h1, r#"{"pin":"9182"}"#, "PIN only");
    check(&pair, link, "POST", "/api/ussd/vincular", h1, r#"{"phone":"","pin":"9183"}"#, "empty phone keeps the number");
    for (body, case) in [
        (r#"{"phone":"809","pin":"4826"}"#, "short phone"),
        (r#"{"phone":"+18095551234","pin":"12a4"}"#, "bad PIN"),
        (r#"{"phone":"+18095551234","pin":"1234"}"#, "weak PIN"),
        (r#"{"phone":5,"pin":"4826"}"#, "phone not a string"),
        (r#"{"phone":"+18095551234","pin":4826}"#, "PIN not a string"),
        ("{", "invalid JSON"),
    ] {
        let php = check(&pair, link, "POST", "/api/ussd/vincular", h1, body, case);
        assert_eq!(php.status, 400, "{case}");
    }
    pair.next_ip();
    let php = check(&pair, link, "POST", "/api/ussd/vincular", h2, r#"{"phone":"+18095551234","pin":"4826"}"#, "number of another account");
    assert_eq!(php.status, 400);
    let php = check(&pair, link, "POST", "/api/ussd/vincular", h2, r#"{"phone":"0018095550001","pin":"5739"}"#, "second account");
    assert_eq!(php.status, 200);
    check(&pair, link, "POST", "/api/ussd/vincular", h2, r#"{"pin":"5730"}"#, "second account, PIN only");
    check(&pair, link, "POST", "/api/ussd/vincular", h1, r#"{"phone":"+1-809-555-9999","pin":"4826"}"#, "new number");
    pair.assert_same_files("two accounts");
    check(&pair, link, "DELETE", "/api/ussd/vincular", h1, "", "unlink");
    check(&pair, link, "DELETE", "/api/ussd/vincular", h1, "", "unlink again");
    check(&pair, config, "GET", "/api/ussd/config", h1, "", "after unlink");
    pair.assert_same_files("unlinked");

    // 10 changes a minute; the 11th is refused.
    let h3s = session_cookie(UID3, "c@b.c", 0);
    let h3: &[(&str, &str)] = &[("Origin", ORIGIN), ("Cookie", &h3s)];
    pair.next_ip();
    let mut last = 0;
    for i in 0..11 {
        last = check(&pair, link, "POST", "/api/ussd/vincular", h3, "{}", &format!("change {i}")).status;
    }
    assert_eq!(last, 429);

    // Settings that do not look like a code or a phone are not shown.
    let other = Pair::new(&[("USSD_SHORTCODE", "*12A#"), ("SMS_NUMBER", "call me")]);
    let php = check(&other, config, "GET", "/api/ussd/config", &[("Origin", ORIGIN)], "", "no settings");
    assert_eq!(php.json()["shortcode"], Value::Null);
}
