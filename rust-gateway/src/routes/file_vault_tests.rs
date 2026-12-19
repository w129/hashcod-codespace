//! Tests of the File Vault and file-text routes: unit tests of their helpers, the TOTP check against the real Go helper
//! (when `go` can build it), and parity tests against the real PHP (`php -S … router.php`, parity_r4's harness, period
//! guard off on both sides) with a fake Supabase that records what each side sends. The parity tests (`d2parity_*`,
//! `#[ignore]`) run in a child process with a clean environment, one at a time, as `parity_d2_routes` starts them.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use super::*;
use crate::routes::parity_r4::{self as r4, App, Php, Resp};

#[test]
fn helpers() {
    assert_eq!(fast_mime("text/plain"), "text/plain");
    assert_eq!(fast_mime(" image/svg+xml\r\n"), "image/svg+xml");
    assert_eq!(fast_mime("text/plain; charset=utf-8"), "application/octet-stream");
    assert_eq!(fast_mime("/x"), "application/octet-stream");
    assert_eq!(fast_mime(".a/b"), "application/octet-stream");
    assert_eq!(encode_object_path("/files//vault/a b/ñ"), "files/vault/a%20b/%C3%B1");
    assert_eq!(direct_storage_origin("https://AbC-1.supabase.co/"), "https://AbC-1.storage.supabase.co");
    assert_eq!(direct_storage_origin("http://x.supabase.co"), "http://x.storage.supabase.co");
    assert_eq!(direct_storage_origin("http://127.0.0.1:9/"), "http://127.0.0.1:9");
    let secret = [3u8; 32];
    let t = make_ticket(&secret, &json!({"kind": "hfv-direct-upload-v1", "exp": auth::now() + 60, "id": "fv_x/é"}));
    assert_eq!(open_ticket(&secret, &format!(" {t} ")).unwrap()["id"], "fv_x/é");
    assert!(open_ticket(&[4u8; 32], &t).is_none());
    let old = make_ticket(&secret, &json!({"kind": "hfv-direct-upload-v1", "exp": auth::now() - 1}));
    assert!(open_ticket(&secret, &old).is_none());
    let other = make_ticket(&secret, &json!({"kind": "x", "exp": auth::now() + 60}));
    assert!(open_ticket(&secret, &other).is_none());
    assert!(open_ticket(&secret, "nodot").is_none());
}

/// The TOTP check against `tools/file-vault-totp` itself, built with `go` (skipped when it cannot be built).
#[test]
fn totp_matches_the_go_helper() {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let out = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/d2-totp-helper");
    let bin = out.join("hashcod-file-vault-totp");
    if !bin.exists() {
        std::fs::create_dir_all(&out).unwrap();
        let built = Command::new("go").args(["build", "-o"]).arg(&bin).arg(".").current_dir(repo.join("tools/file-vault-totp")).env("GOFLAGS", "-mod=mod").output();
        if !built.as_ref().is_ok_and(|o| o.status.success()) {
            eprintln!("the TOTP helper could not be built: comparison skipped");
            return;
        }
    }
    let now = auth::now();
    let key = b"12345678901234567890";
    let secrets = ["GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", "JBSWY3DPEHPK3PXP", "jbsw y3dp-ehpk3pxp", "JBSWY3DPEHPK3PXPA", "JBSWY3DPEHPK3PXPABC", "JBSWY3DPEHPK3PXPABCDEF", "JBSWY3DPEHPK3PX1"];
    for secret in secrets {
        let mut codes = vec!["000000".to_string(), "123456".to_string(), "12345".to_string()];
        if secret.starts_with("GEZD") {
            for c in [now / 30 - 2, now / 30 - 1, now / 30, now / 30 + 1, now / 30 + 2] {
                let k = ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, key);
                let sum = ring::hmac::sign(&k, &(c as u64).to_be_bytes());
                let s = sum.as_ref();
                let o = (s[19] & 0xf) as usize;
                let v = ((u32::from(s[o]) & 0x7f) << 24) | (u32::from(s[o + 1]) << 16) | (u32::from(s[o + 2]) << 8) | u32::from(s[o + 3]);
                codes.push(format!("{:06}", v % 1_000_000));
            }
        }
        for code in codes {
            let mut child = Command::new(&bin).arg("validate").stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).spawn().unwrap();
            child.stdin.take().unwrap().write_all(json!({"secret": secret, "code": code}).to_string().as_bytes()).unwrap();
            let o = child.wait_with_output().unwrap();
            let v: Value = serde_json::from_slice(&o.stdout).unwrap_or(Value::Null);
            let go = o.status.success() && v["ok"] == true && v["valid"] == true;
            assert_eq!(fv::totp_valid(secret.as_bytes(), &code, auth::now()), go, "secret {secret} code {code}");
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Parity with the PHP controllers.

const CHILD: &str = "D2_PARITY_CHILD";
const ENV_VARS: &[&str] = &[
    "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SECURITY_DIR", "HASHCOD_CACHE_DIR", "HASHCOD_SHARED_CLOUD_URL",
    "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_STORAGE_BUCKET",
    "DESKCOMM_CRM_URL", "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY", "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN",
    "HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY",
    "HASHCOD_REQUIRE_LOGIN", "HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "L8_DATA_ENCRYPTION_KEY", "HASHCOD_VPN_GATE", "HASHCOD_VPN_GATE_ALLOW", "APP_ENV",
    "HASHCOD_VPN_GATE_STUB", "HASHCOD_PQC_ACTION_ENFORCE", "IPQS_API_KEY", "HASHCOD_DOCMD_BIN",
];

fn in_child() -> bool {
    std::env::var(CHILD).is_ok()
}

#[test]
fn parity_d2_routes() {
    if !r4::php_available() {
        eprintln!("php not on PATH: the PHP parity tests of the File Vault routes are skipped");
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let mut cmd = Command::new(exe);
    cmd.args(["d2parity_", "--ignored", "--test-threads=1"]).env(CHILD, "1");
    for v in ENV_VARS {
        cmd.env_remove(v);
    }
    let out = cmd.output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "PHP parity tests failed:\n{text}");
    assert!(text.contains("test result: ok") && text.contains("d2parity_"), "{text}");
}

/// What the fake Supabase saw.
#[derive(Debug, Clone)]
struct Seen {
    method: String,
    target: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

type Rules = Arc<Mutex<Vec<(String, String, Vec<u8>)>>>;

/// A fake Supabase (PostgREST and Storage): the first rule whose method and target fragment match answers.
struct FakeSb {
    url: String,
    seen: Arc<Mutex<Vec<Seen>>>,
    rules: Rules,
}

impl FakeSb {
    fn start() -> FakeSb {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let rules: Rules = Arc::new(Mutex::new(Vec::new()));
        let (s, r) = (seen.clone(), rules.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let (s, r) = (s.clone(), r.clone());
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
                    let headers: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':')).map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string())).collect();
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
                    let answer = r
                        .lock()
                        .unwrap()
                        .iter()
                        .find(|(m, frag, _)| *m == method && target.contains(frag.as_str()))
                        .map(|(_, _, a)| a.clone())
                        .unwrap_or_else(|| r4::http_answer(404, "application/json", br#"{"message":"not found"}"#));
                    s.lock().unwrap().push(Seen { method, target, headers, body });
                    let _ = stream.write_all(&answer);
                    let _ = stream.shutdown(std::net::Shutdown::Both);
                });
            }
        });
        FakeSb { url, seen, rules }
    }

    fn rule(&self, method: &str, fragment: &str, answer: Vec<u8>) {
        self.rules.lock().unwrap().push((method.into(), fragment.into(), answer));
    }

    fn json(&self, method: &str, fragment: &str, status: u16, body: &Value) {
        self.rule(method, fragment, r4::http_answer(status, "application/json", body.to_string().as_bytes()));
    }

    fn reset(&self) {
        self.rules.lock().unwrap().clear();
        self.seen.lock().unwrap().clear();
    }

    fn take(&self) -> Vec<Seen> {
        std::mem::take(&mut *self.seen.lock().unwrap())
    }
}

/// Masks digits, random hex runs (12 or 16 characters: activity and queue ids), bcrypt hashes and upload tickets.
fn mask(s: &str) -> String {
    let mut s = s.to_string();
    let mut from = 0;
    while let Some(i) = s[from..].find("$2y$12$").map(|i| i + from) {
        let stop = (i + 60).min(s.len());
        s.replace_range(i..stop, "<BCRYPT>");
        from = i + 8;
    }
    if let Some(i) = s.find("\"ticket\":\"") {
        let start = i + 10;
        let to = s[start..].find('"').map(|e| start + e).unwrap_or(s.len());
        s.replace_range(start..to, "<TICKET>");
    }
    let b: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < b.len() {
        let run = b[i..].iter().take_while(|c| c.is_ascii_digit() || ('a'..='f').contains(c)).count();
        if run == 12 || run == 16 {
            out.push_str("<HEX>");
        } else if run > 0 {
            out.extend(&b[i..i + run]);
        } else {
            out.push(b[i]);
            i += 1;
            continue;
        }
        i += run;
    }
    crate::core::r5_harness::mask_digits(&out)
}

fn view(s: &Seen) -> String {
    let keep = ["apikey", "accept", "content-type", "authorization", "prefer", "x-upsert"];
    let headers: Vec<String> = s.headers.iter().filter(|(n, _)| keep.contains(&n.as_str())).map(|(n, v)| format!("{n}: {v}")).collect();
    mask(&format!("{} {}\n{}\n{}", s.method, s.target, headers.join("\n"), String::from_utf8_lossy(&s.body)))
}

/// Every file under the data_storage subdirectories these routes write, names and contents masked.
fn files(app: &App) -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(&p, base, out);
            } else {
                out.push((mask(&p.strip_prefix(base).unwrap().display().to_string()), mask(&String::from_utf8_lossy(&std::fs::read(&p).unwrap_or_default()))));
            }
        }
    }
    let mut out = Vec::new();
    let ds = app.app.join("data_storage");
    for sub in ["activity_logs", "sync_queue", "security/file-codes", "security/uploader-contacts"] {
        walk(&ds.join(sub), &ds, &mut out);
    }
    // The Supabase circuit breaker's cache file, when there is one.
    if let Ok(c) = std::fs::read(breaker_file(app)) {
        out.push(("breaker".into(), mask(&String::from_utf8_lossy(&c))));
    }
    out.sort();
    out
}

fn copy_dir(from: &Path, to: &Path) {
    let _ = std::fs::create_dir_all(to);
    if let Ok(entries) = std::fs::read_dir(from) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                copy_dir(&p, &to.join(e.file_name()));
            } else {
                let _ = std::fs::copy(&p, to.join(e.file_name()));
            }
        }
    }
}

const SUBS: [&str; 4] = ["activity_logs", "sync_queue", "security/file-codes", "security/uploader-contacts"];

/// The breaker's cache file (the rest of the cache, rate counters included, keeps counting across both sides).
fn breaker_file(app: &App) -> std::path::PathBuf {
    let hash = crate::core::gates::sha256_hex(b"l8:sb_circuit_breaker");
    app.app.join("data_storage/cache/shards").join(&hash[0..2]).join(&hash[2..4]).join(format!("c_{}.json", &hash[4..32]))
}

fn save(app: &App) -> std::path::PathBuf {
    let snap = app.app.parent().unwrap().join("d2-snap");
    let _ = std::fs::remove_dir_all(&snap);
    for sub in SUBS {
        let from = app.app.join("data_storage").join(sub);
        if from.exists() {
            copy_dir(&from, &snap.join(sub));
        }
    }
    if let Ok(b) = std::fs::read(breaker_file(app)) {
        std::fs::create_dir_all(&snap).unwrap();
        std::fs::write(snap.join("breaker"), b).unwrap();
    }
    snap
}

fn restore(app: &App, snap: &Path) {
    for sub in SUBS {
        let live = app.app.join("data_storage").join(sub);
        let _ = std::fs::remove_dir_all(&live);
        if snap.join(sub).exists() {
            copy_dir(&snap.join(sub), &live);
        }
    }
    let _ = std::fs::remove_file(breaker_file(app));
    if let Ok(b) = std::fs::read(snap.join("breaker")) {
        std::fs::write(breaker_file(app), b).unwrap();
    }
}

#[derive(Clone, Copy)]
enum Which {
    Vault,
    Fast,
    Text,
}

fn rust(st: &crate::State, which: Which, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Option<Resp> {
    let mut c = r4::ctx(st.env.clone(), method, target, headers, body);
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    crate::core::router_steps::GUARD_OFF.with(|g| g.set(true));
    let step = rt.block_on(async {
        match which {
            Which::Vault => serve_vault(st, &mut c, false).await,
            Which::Fast => serve_fast(st, &mut c, false).await,
            Which::Text => super::super::file_text::serve(st, &mut c, false).await,
        }
    });
    crate::core::router_steps::GUARD_OFF.with(|g| g.set(false));
    match step {
        Step::Go(r) | Step::Halt(r) => Some(Resp { status: r.status, headers: r.headers, body: r.body }),
        Step::Php => None,
    }
}

fn assert_masked(label: &str, php: &Resp, rust: &Resp) {
    assert_eq!(rust.status, php.status, "{label}: status (PHP body {})", String::from_utf8_lossy(&php.body));
    let ph: Vec<String> = r4::normalized(php).iter().map(|h| mask(h)).collect();
    let rh: Vec<String> = r4::normalized(rust).iter().map(|h| mask(h)).collect();
    assert_eq!(rh, ph, "{label}: headers");
    assert_eq!(mask(&String::from_utf8_lossy(&rust.body)), mask(&String::from_utf8_lossy(&php.body)), "{label}: body");
}

/// Sends one request to PHP and to Rust from the same files, and compares the answers, what Supabase saw and the files.
#[allow(clippy::too_many_arguments)]
fn both(app: &App, php: &Php, st: &crate::State, sb: &FakeSb, which: Which, label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Resp {
    let snap = save(app);
    sb.take();
    let p = php.send(method, target, headers, body);
    let php_seen: Vec<String> = sb.take().iter().map(view).collect();
    let php_files = files(app);
    restore(app, &snap);
    let r = rust(st, which, method, target, headers, body).unwrap_or_else(|| panic!("{label}: Rust handed it to PHP ({} {})", p.status, String::from_utf8_lossy(&p.body)));
    let rust_seen: Vec<String> = sb.take().iter().map(view).collect();
    assert_masked(label, &p, &r);
    assert_eq!(rust_seen, php_seen, "{label}: what Supabase saw");
    assert_eq!(files(app), php_files, "{label}: files");
    p
}

fn secret_key() -> [u8; 32] {
    *crate::seal::Secret::from_value(r4::SECRET).key()
}

fn row(id: &str, account: &str, meta: Value) -> Value {
    json!({"id": id, "account_key": account, "filename": "Informe final.pdf", "mime_type": "application/pdf", "size_bytes": 12, "hash": "",
        "supabase_object": format!("files/vault/{account}/{id}.pdf"), "upload_date": "2026-12-01T10:00:00+00:00", "meta": meta})
}

fn vault_app(sb: &FakeSb, key: &str, pepper: bool) -> App {
    let mut app = App::new();
    app.set("SUPABASE_URL", &sb.url);
    app.set("SUPABASE_SECRET_KEY", key);
    if pepper {
        app.set("L8_AUTH_PEPPER", "a-pepper-for-the-activity-log-of-the-vault");
    }
    app
}

#[test]
#[ignore]
fn d2parity_vault() {
    if !in_child() {
        return;
    }
    let sb = FakeSb::start();
    for (n, (key, pepper)) in [("sb_secret_parity", true), ("eyJhbGciOi.parity.key", false)].into_iter().enumerate() {
        sb.reset();
        let app = vault_app(&sb, key, pepper);
        let php = app.php(&[]);
        let st = r4::state(app.env(), None);
        let ip = format!("203.0.113.{}", 10 + n);
        let base = [("Host", r4::HOST), ("X-Forwarded-For", ip.as_str())];
        let xhr = [("Host", r4::HOST), ("X-Forwarded-For", ip.as_str()), ("X-Requested-With", "XMLHttpRequest"), ("Content-Type", "application/json")];
        let secret = secret_key();
        let account = fv::account(&secret);
        let hash = fv::access_code_hash("HC-AAAAA-BBBBB-CCCCC", "fv_coded0001", &secret);
        let rows = json!([
            row("fv_older00001", &account, json!({"vault": "hashcod-file-vault", "access_protection": "access-code", "access_code_hash": "x", "price_usd_cents": 250})),
            row("bad id", &account, json!({})),
            row("fv_other00001", &account, json!({"vault": "elsewhere"})),
            row("fv_string0001", &account, json!("{\"totp_protected\":true,\"totp_secret_cipher\":\"abc\"}")),
            {"id": "fv_bare000001", "upload_date": "2026-12-05T00:00:00+00:00", "size_bytes": "77", "meta": null},
            row("fv_older00001", &account, json!({})),
        ]);
        sb.json("GET", "account_key=eq.hfv_", 200, &rows);
        both(&app, &php, &st, &sb, Which::Vault, "list", "GET", "/api/hashcod-file-vault", &base, b"");
        both(&app, &php, &st, &sb, Which::Vault, "list (php path)", "GET", "/hashcod-file-vault.php?action=LIST", &base, b"");
        both(&app, &php, &st, &sb, Which::Vault, "GET download", "GET", "/api/hashcod-file-vault?action=download", &base, b"");
        both(&app, &php, &st, &sb, Which::Vault, "unsupported", "GET", "/api/hashcod-file-vault?action=nope", &base, b"");
        both(&app, &php, &st, &sb, Which::Vault, "no xhr", "POST", "/api/hashcod-file-vault?action=download", &base, br#"{"id":"fv_coded0001"}"#);
        both(&app, &php, &st, &sb, Which::Vault, "foreign origin", "POST", "/api/hashcod-file-vault?action=download", &[xhr.as_slice(), &[("Origin", "http://evil.test")]].concat(), br#"{"id":"fv_coded0001"}"#);
        both(&app, &php, &st, &sb, Which::Vault, "cross-site", "POST", "/api/hashcod-file-vault?action=delete", &[xhr.as_slice(), &[("Sec-Fetch-Site", "cross-site")]].concat(), br#"{"id":"fv_coded0001"}"#);
        both(&app, &php, &st, &sb, Which::Vault, "bad id", "POST", "/api/hashcod-file-vault?action=download", &[xhr.as_slice(), &[("Origin", "http://app.test")]].concat(), br#"{"id":"fv_short"}"#);
        both(&app, &php, &st, &sb, Which::Vault, "bad json", "POST", "/api/hashcod-file-vault?action=download", &xhr, b"{nope");
        both(&app, &php, &st, &sb, Which::Vault, "not found", "POST", "/api/hashcod-file-vault?action=download", &xhr, br#"{"id":" fv_missing001 ","code":"x"}"#);

        sb.reset();
        sb.json("GET", "id=eq.fv_coded0001", 200, &json!([row("fv_coded0001", &account, json!({"access_protection": "access-code", "access_code_hash": hash}))]));
        sb.json("GET", "id=eq.fv_plain00001", 200, &json!([row("fv_plain00001", &account, json!({"vault": "hashcod-file-vault"}))]));
        sb.json("GET", "id=eq.fv_totp000001", 200, &json!([row("fv_totp000001", &account, json!({"totp_protected": true, "totp_secret_cipher": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}))]));
        sb.json("GET", "id=eq.fv_noobj00001", 200, &json!([{"id": "fv_noobj00001", "filename": "0", "meta": {"access_code_hash": hash}}]));
        sb.json("GET", "id=eq.fv_gone000001", 200, &json!([row("fv_gone000001", &account, json!({"access_code_hash": hash}))]));
        sb.rule("GET", &format!("/storage/v1/object/l8-storage/files/vault/{account}/fv_coded0001.pdf"), r4::http_answer(200, "application/pdf", b"%PDF-1.7 bytes\x00\xff"));
        sb.rule("GET", "/storage/v1/object/l8-storage/meta/auth_pepper", r4::http_answer(200, "text/plain", b"  pepper-kept-in-storage \n"));
        sb.json("DELETE", "/storage/v1/object/l8-storage", 200, &json!([]));
        sb.rule("PATCH", "/rest/v1/l8_files?id=eq.fv_coded0001", r4::http_answer(204, "", b""));
        let dl = |id: &str, code: &str| json!({"id": id, "code": code}).to_string().into_bytes();
        both(&app, &php, &st, &sb, Which::Vault, "wrong code", "POST", "/api/hashcod-file-vault?action=download", &xhr, &dl("fv_coded0001", "HC-AAAAA-BBBBB-CCCCD"));
        both(&app, &php, &st, &sb, Which::Vault, "right code", "POST", "/api/hashcod-file-vault?action=download", &xhr, &dl("fv_coded0001", "HC-AAAAA-BBBBB-CCCCC"));
        both(&app, &php, &st, &sb, Which::Vault, "unprotected", "POST", "/api/hashcod-file-vault?action=download", &xhr, &dl("fv_plain00001", "x"));
        both(&app, &php, &st, &sb, Which::Vault, "totp, no helper", "POST", "/api/hashcod-file-vault?action=download", &xhr, &dl("fv_totp000001", "123456"));
        both(&app, &php, &st, &sb, Which::Vault, "no object", "POST", "/api/hashcod-file-vault?action=download", &xhr, &dl("fv_noobj00001", "HC-AAAAA-BBBBB-CCCCC"));
        both(&app, &php, &st, &sb, Which::Vault, "storage refuses", "POST", "/api/hashcod-file-vault?action=download", &xhr, &dl("fv_gone000001", "HC-AAAAA-BBBBB-CCCCC"));
        both(&app, &php, &st, &sb, Which::Vault, "delete", "POST", "/api/hashcod-file-vault?action=delete", &[xhr.as_slice(), &[("User-Agent", "Mozilla/5.0 (X11)")]].concat(), &dl("fv_coded0001", "HC-AAAAA-BBBBB-CCCCC"));
        both(&app, &php, &st, &sb, Which::Vault, "delete, index refuses", "POST", "/api/hashcod-file-vault?action=delete", &xhr, &dl("fv_gone000001", "HC-AAAAA-BBBBB-CCCCC"));
        // Eight attempts a minute per file, then 429.
        let mut last = 0;
        for i in 0..9 {
            last = both(&app, &php, &st, &sb, Which::Vault, &format!("attempt {i}"), "POST", "/api/hashcod-file-vault?action=download", &xhr, &dl("fv_totp000001", "000000")).status;
        }
        assert_eq!(last, 429, "the attempt limit was never reached");
        // What stays with PHP.
        assert!(rust(&st, Which::Vault, "POST", "/api/hashcod-file-vault?action=upload", &xhr, b"").is_none());
        assert!(rust(&st, Which::Vault, "GET", "/api/hashcod-file-vault?action[]=list", &base, b"").is_none());
        assert!(rust(&st, Which::Vault, "GET", "/api/hashcod-file-vault", &[base.as_slice(), &[("Cookie", "l8_auth_session=abcdefghijklmnopqrstu")]].concat(), b"").is_none());
        assert!(rust(&st, Which::Vault, "POST", "/api/hashcod-file-vault?action=delete", &[("Host", r4::HOST), ("Content-Type", "application/x-www-form-urlencoded")], b"id=fv_coded0001").is_none());
        // A Supabase failure is recorded in the breaker's cache file as PHP records it; later requests are PHP's.
        sb.reset();
        sb.json("GET", "account_key=eq.hfv_", 500, &json!({"message": "down"}));
        both(&app, &php, &st, &sb, Which::Vault, "list, Supabase down", "GET", "/api/hashcod-file-vault", &base, b"");
        assert!(rust(&st, Which::Vault, "GET", "/api/hashcod-file-vault", &base, b"").is_none(), "a breaker in the cache: PHP's");
    }

    // Through router.php's own steps (its gates and period guard on): no policy consent, refused alike.
    {
        let sb = FakeSb::start();
        let mut app = vault_app(&sb, "sb_secret_parity", true);
        // The VPN gate would ask a provider about an address it has no verdict for (PHP's): off on both sides.
        app.set("HASHCOD_VPN_GATE", "off");
        let php = app.php(&[("R4_GUARD_OFF", "0")]);
        let st = r4::state(app.env(), None);
        let h = [("Host", r4::HOST), ("X-Forwarded-For", "203.0.113.39")];
        for (target, which) in [("/api/hashcod-file-vault", Which::Vault), ("/hashcod-file-vault-fast-upload.php", Which::Fast), ("/api/hashcod-file-text", Which::Text)] {
            let p = php.send("GET", target, &h, b"");
            let mut c = r4::ctx(st.env.clone(), "GET", target, &h, b"");
            let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
            let step = rt.block_on(async {
                match which {
                    Which::Vault => serve_vault(&st, &mut c, true).await,
                    Which::Fast => serve_fast(&st, &mut c, true).await,
                    Which::Text => super::super::file_text::serve(&st, &mut c, true).await,
                }
            });
            let r = match step { Step::Halt(r) => r, Step::Go(r) => panic!("{target}: Go {}", String::from_utf8_lossy(&r.body)), Step::Php => panic!("{target}: Php (PHP: {} {})", p.status, String::from_utf8_lossy(&p.body)) };
            assert_eq!(p.status, 403, "{target}");
            assert_masked(target, &p, &Resp { status: r.status, headers: r.headers, body: r.body });
        }
    }

    // Not configured: 503 after the bootstrap.
    let app = App::new();
    let php = app.php(&[]);
    let st = r4::state(app.env(), None);
    let sb = FakeSb::start();
    let base = [("Host", r4::HOST), ("X-Forwarded-For", "203.0.113.40")];
    both(&app, &php, &st, &sb, Which::Vault, "not configured", "GET", "/api/hashcod-file-vault", &base, b"");
    both(&app, &php, &st, &sb, Which::Vault, "not configured, download", "GET", "/api/hashcod-file-vault?action=download", &base, b"");

    // A legacy numeric-series device also reads its workspace's files.
    let sb = FakeSb::start();
    let app = vault_app(&sb, "sb_secret_parity", true);
    let php = app.php(&[]);
    let st = r4::state(app.env(), None);
    let ua = "Legacy UA";
    let ua_hash = &fv::hex(&<sha2::Sha256 as sha2::Digest>::digest(ua.as_bytes()))[..32];
    let cookie = format!(
        "l8_numeric_series_access_v1={}",
        r4::sealed(json!({"kind": "numeric-series-access-v1", "exp": auth::now() + 3600, "ua": ua_hash, "host": r4::HOST, "proof": "AB".repeat(32)}))
    );
    let account = fv::account(&secret_key());
    sb.json("GET", &format!("account_key=eq.{account}"), 200, &json!([row("fv_newer00001", &account, json!({}))]));
    sb.json("GET", "account_key=eq.hcw_", 200, &json!([row("fv_legacy0001", "hcw", json!({"price_usd_cents": "1200"})), row("fv_newer00001", "hcw", json!({}))]));
    let h = [("Host", r4::HOST), ("X-Forwarded-For", "203.0.113.41"), ("User-Agent", ua), ("Cookie", cookie.as_str())];
    both(&app, &php, &st, &sb, Which::Vault, "legacy device", "GET", "/api/hashcod-file-vault", &h, b"");
    // A stored price PHP cannot read: an uncaught exception.
    sb.reset();
    sb.json("GET", "account_key=eq.", 200, &json!([row("fv_badprice01", &account, json!({"price_usd_cents": -5}))]));
    both(&app, &php, &st, &sb, Which::Vault, "bad stored price", "GET", "/api/hashcod-file-vault", &[("Host", r4::HOST), ("X-Forwarded-For", "203.0.113.42")], b"");
}

#[test]
#[ignore]
fn d2parity_fast_upload() {
    if !in_child() {
        return;
    }
    const P: &str = "/api/hashcod-file-vault-fast-upload";
    let sb = FakeSb::start();
    let app = vault_app(&sb, "sb_secret_parity", true);
    let php = app.php(&[]);
    let st = r4::state(app.env(), None);
    let secret = secret_key();
    let account = fv::account(&secret);
    let ip = "203.0.113.60";
    let base = [("Host", r4::HOST), ("X-Forwarded-For", ip)];
    let xhr = [("Host", r4::HOST), ("X-Forwarded-For", ip), ("X-Requested-With", "XMLHttpRequest"), ("Content-Type", "application/json")];
    both(&app, &php, &st, &sb, Which::Fast, "GET", "GET", P, &base, b"");
    both(&app, &php, &st, &sb, Which::Fast, "no xhr", "POST", P, &base, b"{}");
    both(&app, &php, &st, &sb, Which::Fast, "bad origin", "POST", P, &[xhr.as_slice(), &[("Origin", "ftp://app.test")]].concat(), b"{}");
    both(&app, &php, &st, &sb, Which::Fast, "unsupported", "POST", &format!("{P}?action=nope"), &xhr, br#"{"action":"prepare"}"#);
    both(&app, &php, &st, &sb, Which::Fast, "verify, no helper", "POST", P, &xhr, br#"{"action":"verify-totp","totp_secret":"JBSWY3DPEHPK3PXP","totp_code":"123456"}"#);
    let prep = |extra: Value| {
        let mut b = json!({"action": "prepare", "id": "fv_upload0001", "name": "C:\\docs\\Plan Ñ.TXT", "type": "text/plain", "size": 1024});
        for (k, v) in extra.as_object().unwrap() {
            b[k] = v.clone();
        }
        b.to_string().into_bytes()
    };
    both(&app, &php, &st, &sb, Which::Fast, "bad id", "POST", P, &xhr, &prep(json!({"id": "fv_bad"})));
    both(&app, &php, &st, &sb, Which::Fast, "bad price", "POST", P, &xhr, &prep(json!({"priceUsdCents": "1.50"})));
    both(&app, &php, &st, &sb, Which::Fast, "too large", "POST", P, &xhr, &prep(json!({"size": 99614721})));
    both(&app, &php, &st, &sb, Which::Fast, "no size", "POST", P, &xhr, &prep(json!({"size": null})));
    both(&app, &php, &st, &sb, Which::Fast, "code not issued", "POST", P, &xhr, &prep(json!({"access_code": "HC-AAAAA-BBBBB-CCCCC"})));
    // An issued code, with the uploader's contact details waiting for it.
    let issue = |code: &str| {
        let key = crate::core::file_code::key(&secret, code);
        let dir = app.app.join("data_storage/security/file-codes/issued");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(&key), auth::now().to_string()).unwrap();
        let pending = app.app.join("data_storage/security/uploader-contacts/pending");
        std::fs::create_dir_all(&pending).unwrap();
        std::fs::write(pending.join(fv::hex(&<sha2::Sha256 as sha2::Digest>::digest(key.as_bytes()))), b"v1.contact-blob").unwrap();
    };
    issue("HC-22222-33333-44444");
    sb.json("POST", "/storage/v1/object/upload/sign/l8-storage/", 200, &json!({"url": "/object/upload/sign/l8-storage/files/x?token=abc"}));
    both(&app, &php, &st, &sb, Which::Fast, "prepare", "POST", P, &xhr, &prep(json!({"access_code": "hc 22222 33333 44444", "priceUsdCents": 990})));
    issue("HC-55555-66666-77777");
    sb.reset();
    sb.json("POST", "/storage/v1/object/upload/sign/l8-storage/", 400, &json!({"error": "nope"}));
    both(&app, &php, &st, &sb, Which::Fast, "sign refused", "POST", P, &xhr, &prep(json!({"id": "fv_upload0002", "access_code": "HC-55555-66666-77777"})));

    // complete, with a ticket both sides accept.
    let now = auth::now();
    let ticket = |id: &str, acct: &str| {
        make_ticket(
            &secret,
            &json!({"kind": "hfv-direct-upload-v1", "id": id, "account": acct, "name": "Plan.txt", "mime": "text/plain", "size": 10, "priceUsdCents": null,
                "object": format!("files/vault/{acct}/{id}.txt"), "protection": "access-code", "access_code_hash": format!("$2y$12${}", "a".repeat(53)), "iat": now, "exp": now + 600}),
        )
    };
    let complete = |t: &str, sha: &str| json!({"action": "complete", "ticket": t, "sha256": sha}).to_string().into_bytes();
    sb.reset();
    sb.rule("POST", "/rest/v1/l8_files?on_conflict=id", r4::http_answer(201, "", b""));
    both(&app, &php, &st, &sb, Which::Fast, "bad ticket", "POST", P, &xhr, &complete("x.y", ""));
    both(&app, &php, &st, &sb, Which::Fast, "wrong account", "POST", P, &xhr, &complete(&ticket("fv_upload0001", "hfv_other"), ""));
    both(&app, &php, &st, &sb, Which::Fast, "bad ticket id", "POST", P, &xhr, &complete(&ticket("fv_x", &account), ""));
    both(&app, &php, &st, &sb, Which::Fast, "complete", "POST", P, &[xhr.as_slice(), &[("User-Agent", "Agent/1.0")]].concat(), &complete(&ticket("fv_upload0001", &account), &"AB".repeat(32)));
    sb.reset();
    sb.json("POST", "/rest/v1/l8_files?on_conflict=id", 500, &json!({"message": "down"}));
    both(&app, &php, &st, &sb, Which::Fast, "index refuses", "POST", P, &xhr, &complete(&ticket("fv_upload0003", &account), "zz"));

    // Not configured: prepare binds the code, then answers the device fallback.
    let app = App::new();
    let php = app.php(&[]);
    let st = r4::state(app.env(), None);
    let sb = FakeSb::start();
    let key = crate::core::file_code::key(&secret, "HC-88888-99999-AAAAA");
    let dir = app.app.join("data_storage/security/file-codes/issued");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(&key), "").unwrap();
    let xhr = [("Host", r4::HOST), ("X-Forwarded-For", "203.0.113.61"), ("X-Requested-With", "XMLHttpRequest")];
    both(&app, &php, &st, &sb, Which::Fast, "not configured", "POST", P, &xhr, &prep(json!({"access_code": "HC-88888-99999-AAAAA"})));
    both(&app, &php, &st, &sb, Which::Fast, "code taken", "POST", P, &xhr, &prep(json!({"id": "fv_upload0009", "access_code": "HC-88888-99999-AAAAA"})));
    // Sixty requests a minute per address, then 429.
    let mut limited = false;
    for i in 0..62 {
        let p = both(&app, &php, &st, &sb, Which::Fast, &format!("burst {i}"), "GET", P, &[("Host", r4::HOST), ("X-Forwarded-For", "203.0.113.62")], b"");
        if p.status == 429 {
            limited = true;
            break;
        }
    }
    assert!(limited, "the fast-upload limit was never reached");
}

#[test]
#[ignore]
fn d2parity_file_text() {
    if !in_child() {
        return;
    }
    let app = App::new();
    // A stand-in converter: a fixed answer chosen by the file name.
    let bin = app.app.parent().unwrap().join("fake-docmd");
    let script = r##"#!/bin/sh
cat > /dev/null
case "$1" in
  bad*) printf '{"ok":false,"error":"ñu no se pudo","review":{"sha256":"%s","kind":"zip","notes":["n",1],"script":1}}' "$(printf 'a%.0s' $(seq 64))" ;;
  junk*) echo 'not json' ;;
  big*) printf '{"ok":true,"markdown":"' ; head -c 1048580 /dev/zero | tr '\0' 'x' ; printf 'é","pages":"3","words":-2,"warnings":["w1",2,"w3"],"format":"txt","title":[1]}' ;;
  *) printf '{"ok":true,"markdown":"# Hola\\n","format":"pdf","title":"T","pages":2,"words":5,"warnings":[],"review":{"sha256":"x"}}' ;;
esac
"##;
    std::fs::write(&bin, script).unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
    let bin_s = bin.display().to_string();
    let php = app.php(&[("HASHCOD_DOCMD_BIN", bin_s.as_str())]);
    std::env::set_var("HASHCOD_DOCMD_BIN", &bin_s);
    let st = r4::state(app.env(), None);
    let sb = FakeSb::start();
    let uid = "0f8fad5b-d9cb-469f-a165-70867728950e";
    let session = format!(
        "hashcod_auth_v1={}",
        r4::sealed(json!({"kind": "auth-v1", "host": r4::HOST, "uid": uid, "email": "a@b.c", "exp": auth::now() + 3600, "ca": 0, "ep": 0, "guestUntil": 0}))
    );
    let ok = |name: &str| -> Vec<(&'static str, String)> {
        vec![
            ("Host", r4::HOST.into()),
            ("X-Forwarded-For", "203.0.113.80".into()),
            ("X-Requested-With", "XMLHttpRequest".into()),
            ("Origin", "http://app.test".into()),
            ("Cookie", session.clone()),
            ("X-Hashcod-File-Name", name.into()),
        ]
    };
    let call = |php: &Php, label: &str, method: &str, h: &[(&'static str, String)], body: &[u8]| {
        let h: Vec<(&str, &str)> = h.iter().map(|(n, v)| (*n, v.as_str())).collect();
        both(&app, php, &st, &sb, Which::Text, label, method, "/api/hashcod-file-text", &h, body)
    };
    call(&php, "GET", "GET", &ok("a.pdf"), b"");
    call(&php, "no session", "POST", &[("Host", r4::HOST.into()), ("X-Requested-With", "XMLHttpRequest".into())], b"x");
    call(&php, "no origin", "POST", &[("Host", r4::HOST.into()), ("Cookie", session.clone()), ("X-Requested-With", "XMLHttpRequest".into())], b"x");
    call(&php, "no name", "POST", &ok(""), b"x");
    call(&php, "control in name", "POST", &ok("a%0Ab.pdf"), b"x");
    call(&php, "name with path", "POST", &ok("..%5C..%2Fdir%2Fdoc%20%C3%B1.pdf"), b"%PDF");
    call(&php, "empty", "POST", &ok("a.pdf"), b"");
    call(&php, "converter error", "POST", &ok("bad.zip"), b"PK");
    call(&php, "junk output", "POST", &ok("junk.bin"), b"x");
    call(&php, "truncated", "POST", &ok("big.txt"), b"x");
    std::env::set_var("HASHCOD_DOCMD_BIN", "/nonexistent/docmd");
    let php2 = app.php(&[("HASHCOD_DOCMD_BIN", "/nonexistent/docmd")]);
    call(&php2, "no converter", "POST", &ok("a.pdf"), b"x");
    std::env::set_var("HASHCOD_DOCMD_BIN", &bin_s);
    // Thirty conversions a minute per account, then 429.
    let mut limited = false;
    for i in 0..32 {
        let p = call(&php, &format!("burst {i}"), "POST", &ok("a.pdf"), b"x");
        if p.status == 429 {
            limited = true;
            break;
        }
    }
    assert!(limited, "the file-text limit was never reached");
}
