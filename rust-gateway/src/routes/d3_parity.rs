//! Parity tests of routes/{hashcod_send,pdf_launch,hashcod_cloud,hashcod_sync,hashcod_comments}.rs: the real router.php
//! under `php -S` next to the Rust pipeline (`gates::router_prelude` + the handler), from the same files, with fake
//! Supabase and S3 servers that record what each side sends (the fake S3 checks every AWS Signature V4 the way the
//! specification computes it, from the request it received).
//!
//! The tests (`d3parity_*`, `#[ignore]`) run in a child process with a clean environment, one at a time, as
//! `parity_d3_routes` starts them. Skipped without `php`.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::sync::{Arc, Mutex};

use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::core::b2_harness::{self as b2, App, Php, Resp};
use crate::core::r5_harness::{assert_same, php_available};
use crate::core::{auth, file_body, gates, Step};
use crate::routes::browser_apps::tests::{cookies, state, HOST, UID};

const ENV_VARS: &[&str] = &[
    "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SECURITY_DIR", "HASHCOD_CACHE_DIR", "HASHCOD_SHARED_CLOUD_URL",
    "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_STORAGE_BUCKET",
    "DESKCOMM_CRM_URL", "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY", "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN",
    "HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY",
    "HASHCOD_REQUIRE_LOGIN", "L8_DATA_ENCRYPTION_KEY", "HASHCOD_VPN_GATE", "HASHCOD_VPN_GATE_ALLOW", "APP_ENV", "HASHCOD_VPN_GATE_STUB",
    "HASHCOD_PQC_ACTION_ENFORCE", "IPQS_API_KEY", "HASHCOD_PROJECTS_DOMAIN", "HASHCOD_PEAK_OFF", "HASHCOD_TRIAL_DAYS", "HASHCOD_ADDONS_OPEN",
    "HASHCOD_CLOUD_S3_ENDPOINT", "HASHCOD_CLOUD_S3_REGION", "HASHCOD_CLOUD_S3_BUCKET", "HASHCOD_CLOUD_S3_ACCESS_KEY", "HASHCOD_CLOUD_S3_SECRET_KEY",
];

#[test]
fn parity_d3_routes() {
    if !php_available() {
        eprintln!("php not on PATH: the PHP parity tests of hashcod-send, pdf-launch, hashcod-cloud, hashcod-sync and hashcod-comments are skipped");
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let mut cmd = Command::new(exe);
    cmd.args(["d3parity_", "--ignored", "--test-threads=1"]).env("D3_PARITY_CHILD", "1");
    for v in ENV_VARS {
        cmd.env_remove(v);
    }
    let out = cmd.output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "PHP parity tests failed:\n{text}");
    assert!(text.contains("test result: ok"), "{text}");
    eprintln!("{}", text.lines().filter(|l| l.contains("d3parity_") || l.contains("test result")).collect::<Vec<_>>().join("\n"));
}

fn in_child() -> bool {
    std::env::var("D3_PARITY_CHILD").is_ok()
}

/* ------------------------------------------------------------ fake servers ------------------------------------------------------------ */

#[derive(Debug, Clone, PartialEq)]
pub struct Rec {
    pub method: String,
    pub target: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Rec {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }
}

type Store = BTreeMap<String, Vec<u8>>;
type Handler = fn(&mut Rec, &mut Store) -> (u16, &'static str, Vec<u8>);

pub struct Fake {
    pub port: u16,
    pub log: Arc<Mutex<Vec<Rec>>>,
    pub store: Arc<Mutex<Store>>,
}

impl Fake {
    pub fn start(handler: Handler) -> Fake {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let log = Arc::new(Mutex::new(Vec::new()));
        let store = Arc::new(Mutex::new(Store::new()));
        let (l, s) = (log.clone(), store.clone());
        std::thread::spawn(move || {
            for conn in listener.incoming().flatten() {
                let (l, s) = (l.clone(), s.clone());
                std::thread::spawn(move || serve_conn(conn, handler, l, s));
            }
        });
        Fake { port, log, store }
    }
    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }
    fn take_log(&self) -> Vec<Rec> {
        std::mem::take(&mut *self.log.lock().unwrap())
    }
}

fn serve_conn(mut conn: TcpStream, handler: Handler, log: Arc<Mutex<Vec<Rec>>>, store: Arc<Mutex<Store>>) {
    conn.set_read_timeout(Some(std::time::Duration::from_secs(10))).unwrap();
    let mut buf = Vec::new();
    let mut tmp = [0u8; 65536];
    let head_end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        match conn.read(&mut tmp) {
            Ok(0) | Err(_) => return,
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).into_owned();
    let mut lines = head.split("\r\n");
    let first: Vec<&str> = lines.next().unwrap_or("").split(' ').collect();
    let mut headers: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':').map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string()))).collect();
    let length: usize = headers.iter().find(|(n, _)| n == "content-length").and_then(|(_, v)| v.parse().ok()).unwrap_or(0);
    if headers.iter().any(|(n, v)| n == "expect" && v.eq_ignore_ascii_case("100-continue")) {
        let _ = conn.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
    }
    let mut body = buf[head_end + 4..].to_vec();
    while body.len() < length {
        match conn.read(&mut tmp) {
            Ok(0) | Err(_) => break,
            Ok(n) => body.extend_from_slice(&tmp[..n]),
        }
    }
    let signed_length = headers.iter().find(|(n, _)| n == "content-length").map(|(_, v)| v.clone());
    headers.retain(|(n, _)| !["host", "content-length", "expect", "user-agent", "accept-encoding", "connection", "transfer-encoding", "te"].contains(&n.as_str()));
    headers.sort();
    let mut rec = Rec { method: first.first().unwrap_or(&"").to_string(), target: first.get(1).unwrap_or(&"").to_string(), headers, body };
    if let Some(l) = signed_length {
        rec.headers.push(("x-test-length".into(), l));
    }
    let (status, ctype, out) = handler(&mut rec, &mut store.lock().unwrap());
    rec.headers.retain(|(n, _)| n != "x-test-length");
    log.lock().unwrap().push(rec);
    let mut resp = format!("HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n", out.len());
    if !ctype.is_empty() {
        resp.push_str(&format!("Content-Type: {ctype}\r\n"));
    }
    resp.push_str("\r\n");
    let _ = conn.write_all(resp.as_bytes());
    let _ = conn.write_all(&out);
}

fn pct_decode(s: &str) -> String {
    crate::core::url_decode(&s.replace('+', "%2B"))
}

/// A Supabase project: Storage objects (`obj:<path>`) and PostgREST tables (`tbl:<name>`, a JSON list); a
/// `fail:<table>` entry makes that table answer 500.
fn supabase(rec: &mut Rec, store: &mut Store) -> (u16, &'static str, Vec<u8>) {
    let (path, query) = rec.target.split_once('?').map(|(p, q)| (p.to_string(), q.to_string())).unwrap_or((rec.target.clone(), String::new()));
    let json_ct = "application/json";
    if path == "/auth/v1/health" {
        return (200, json_ct, br#"{"name":"GoTrue"}"#.to_vec());
    }
    if let Some(bucket) = path.strip_prefix("/storage/v1/bucket/") {
        return (200, json_ct, format!("{{\"id\":\"{bucket}\"}}").into_bytes());
    }
    if let Some(rest) = path.strip_prefix("/storage/v1/object/") {
        let object = pct_decode(rest.split_once('/').map(|(_, o)| o).unwrap_or(""));
        return match rec.method.as_str() {
            "POST" | "PUT" => {
                store.insert(format!("obj:{object}"), rec.body.clone());
                (200, json_ct, format!("{{\"Key\":\"{object}\"}}").into_bytes())
            }
            "GET" => match store.get(&format!("obj:{object}")) {
                Some(b) => (200, "application/octet-stream", b.clone()),
                None => (400, json_ct, br#"{"statusCode":"404","error":"not_found","message":"Object not found"}"#.to_vec()),
            },
            "DELETE" => {
                let v: Value = serde_json::from_slice(&rec.body).unwrap_or(Value::Null);
                for p in v["prefixes"].as_array().cloned().unwrap_or_default() {
                    store.remove(&format!("obj:{}", p.as_str().unwrap_or("")));
                }
                (200, json_ct, b"[]".to_vec())
            }
            _ => (405, json_ct, b"{}".to_vec()),
        };
    }
    if let Some(table) = path.strip_prefix("/rest/v1/") {
        let key = format!("tbl:{table}");
        if store.contains_key(&format!("fail:{table}")) {
            return (500, json_ct, br#"{"message":"relation does not exist"}"#.to_vec());
        }
        let mut rows: Vec<Value> = store.get(&key).and_then(|b| serde_json::from_slice(b).ok()).unwrap_or_default();
        if rec.method == "POST" {
            let incoming: Value = serde_json::from_slice(&rec.body).unwrap_or(Value::Null);
            for row in incoming.as_array().cloned().unwrap_or_default() {
                rows.retain(|r| r.get("id") != row.get("id"));
                rows.push(row);
            }
            store.insert(key, serde_json::to_vec(&rows).unwrap());
            return (201, "", Vec::new());
        }
        for pair in query.split('&') {
            let Some((k, v)) = pair.split_once('=') else { continue };
            if let Some(want) = v.strip_prefix("eq.") {
                let want = pct_decode(want);
                rows.retain(|r| r.get(k).map(|x| x.as_str().map(str::to_string).unwrap_or_else(|| x.to_string())) == Some(want.clone()));
            }
        }
        return (200, json_ct, serde_json::to_vec(&rows).unwrap());
    }
    (404, json_ct, br#"{"message":"not found"}"#.to_vec())
}

const S3_ACCESS: &str = "AKIDEXAMPLE";
const S3_SECRET: &str = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";

fn hmac(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).unwrap();
    m.update(data);
    m.finalize().into_bytes().to_vec()
}

fn hexs(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn enc(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// Checks the request's AWS Signature V4 from what was received (SigV4 specification, S3 flavour). The signed host is
/// the endpoint's host as configured: `x-test-host`, put there by the caller.
fn sigv4_valid(rec: &Rec) -> bool {
    let Some(auth) = rec.header("authorization") else { return false };
    let Some(rest) = auth.strip_prefix("AWS4-HMAC-SHA256 Credential=") else { return false };
    let mut parts = rest.split(", ");
    let cred = parts.next().unwrap_or("");
    let signed = parts.next().and_then(|p| p.strip_prefix("SignedHeaders=")).unwrap_or("");
    let sig = parts.next().and_then(|p| p.strip_prefix("Signature=")).unwrap_or("");
    let c: Vec<&str> = cred.split('/').collect();
    if c.len() != 5 || c[0] != S3_ACCESS || c[3] != "s3" || c[4] != "aws4_request" {
        return false;
    }
    let (path, query) = rec.target.split_once('?').unwrap_or((&rec.target, ""));
    let mut pairs: Vec<(String, String)> = query
        .split('&')
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (enc(&pct_decode(k)), enc(&pct_decode(v)))
        })
        .collect();
    pairs.sort();
    let cq = pairs.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&");
    let mut ch = String::new();
    for h in signed.split(';') {
        let v = match h {
            "host" => rec.header("x-test-host").unwrap_or(""),
            "content-length" => rec.header("x-test-length").unwrap_or(""),
            _ => rec.header(h).unwrap_or(""),
        };
        ch.push_str(&format!("{h}:{}\n", v.trim()));
    }
    let payload = rec.header("x-amz-content-sha256").unwrap_or("");
    if payload != "UNSIGNED-PAYLOAD" && payload != hexs(&Sha256::digest(&rec.body)) {
        return false;
    }
    let creq = format!("{}\n{path}\n{cq}\n{ch}\n{signed}\n{payload}", rec.method);
    let date = rec.header("x-amz-date").unwrap_or("");
    if !date.starts_with(c[1]) {
        return false;
    }
    let scope = format!("{}/{}/s3/aws4_request", c[1], c[2]);
    let sts = format!("AWS4-HMAC-SHA256\n{date}\n{scope}\n{}", hexs(&Sha256::digest(creq.as_bytes())));
    let k = hmac(&hmac(&hmac(&hmac(format!("AWS4{S3_SECRET}").as_bytes(), c[1].as_bytes()), c[2].as_bytes()), b"s3"), b"aws4_request");
    hexs(&hmac(&k, sts.as_bytes())) == sig
}

/// An S3-compatible bucket `bk`: PUT, GET object, ListObjectsV2 (two keys a page), every signature checked.
fn s3(rec: &mut Rec, store: &mut Store) -> (u16, &'static str, Vec<u8>) {
    rec.headers.push(("x-test-host".into(), "127.0.0.1".into()));
    let ok = sigv4_valid(rec);
    rec.headers.retain(|(n, _)| n != "x-test-host" && n != "x-test-length");
    // Signatures and dates differ by the second each side ran: record whether the signature held instead.
    for (n, v) in rec.headers.iter_mut() {
        if n == "authorization" {
            *v = format!("{}{}", v.split("Signature=").next().unwrap_or(""), if ok { "Signature=<valid>" } else { "Signature=<INVALID>" });
        }
    }
    if !ok {
        return (403, "application/xml", b"<?xml version=\"1.0\"?><Error><Code>SignatureDoesNotMatch</Code></Error>".to_vec());
    }
    let (path, query) = rec.target.split_once('?').map(|(p, q)| (p.to_string(), q.to_string())).unwrap_or((rec.target.clone(), String::new()));
    let Some(rest) = path.strip_prefix("/bk") else { return (404, "application/xml", b"<Error><Code>NoSuchBucket</Code></Error>".to_vec()) };
    let key = pct_decode(rest.trim_start_matches('/'));
    match rec.method.as_str() {
        "PUT" => {
            store.insert(key, rec.body.clone());
            (200, "", Vec::new())
        }
        "GET" if key.is_empty() => {
            let q = crate::core::parse_query(&query);
            let prefix = q.get("prefix").cloned().unwrap_or_default();
            let from: usize = q.get("continuation-token").and_then(|t| t.strip_prefix('p').and_then(|n| n.parse().ok())).unwrap_or(0);
            let keys: Vec<&String> = store.keys().filter(|k| k.starts_with(&prefix)).collect();
            let truncated = from + 2 < keys.len();
            let mut xml = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><Name>bk</Name>");
            xml.push_str(&format!("<IsTruncated>{truncated}</IsTruncated>"));
            if truncated {
                xml.push_str(&format!("<NextContinuationToken>p{}</NextContinuationToken>", from + 2));
            }
            for (i, k) in keys.iter().skip(from).take(2).enumerate() {
                let lm = format!("2026-12-{:02}T10:00:00.000Z", 10 + (k.len() + i) % 9);
                xml.push_str(&format!(
                    "<Contents><Key>{}</Key><LastModified>{lm}</LastModified><Size>{}</Size><StorageClass>STANDARD</StorageClass></Contents>",
                    k.replace('&', "&amp;"),
                    store[k.as_str()].len()
                ));
            }
            xml.push_str("</ListBucketResult>");
            (200, "application/xml", xml.into_bytes())
        }
        "GET" => match store.get(&key) {
            Some(b) => (200, "application/octet-stream", b.clone()),
            None => (404, "application/xml", b"<?xml version=\"1.0\"?><Error><Code>NoSuchKey</Code></Error>".to_vec()),
        },
        _ => (405, "", Vec::new()),
    }
}

/* ------------------------------------------------------------ harness ------------------------------------------------------------ */

fn served(extra: &[(&str, &str)]) -> (App, Php) {
    let mut app = b2::app();
    std::env::set_var("HASHCOD_PEAK_OFF", "1");
    app.set("HASHCOD_PEAK_OFF", "1");
    for (k, v) in extra {
        app.set(k, v);
    }
    let php = app.serve("router.php");
    (app, php)
}

/// The Rust pipeline's answer (`None`: handed to PHP), a streamed body read whole.
fn rust(app: &App, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Option<Resp> {
    let st = state(app);
    let path = target.split('?').next().unwrap().to_string();
    let route = super::route_for(&path).expect("a ported route");
    app.rust(method, target, headers, body, |ctx| {
        b2::block(async {
            let out = match gates::router_prelude(&st, ctx).await {
                Step::Go(()) => (route.handler)(&st, ctx).await,
                Step::Halt(r) => Step::Halt(r),
                Step::Php => Step::Php,
            };
            match out {
                Step::Go(mut r) | Step::Halt(mut r) => {
                    if let Some(p) = file_body::take(&mut r) {
                        // Read off this runtime's thread, which still drives the connections the body comes from.
                        r.body = tokio::task::spawn_blocking(move || std::fs::read(&p).unwrap_or_default()).await.unwrap_or_default();
                    }
                    Step::Go(r)
                }
                Step::Php => Step::Php,
            }
        })
    })
}

/// b2's masks, and the retry queue's ids (`mut_<time>_<12 hex>`).
fn mask(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find("mut_") {
        out.push_str(&rest[..i + 4]);
        let tail = &rest[i + 4..];
        let digits = tail.bytes().take_while(u8::is_ascii_digit).count();
        let hex = tail.get(digits + 1..digits + 13).filter(|h| tail.as_bytes().get(digits) == Some(&b'_') && h.bytes().all(|b| b.is_ascii_hexdigit()));
        if digits > 0 && hex.is_some() {
            out.push_str("<ID>");
            rest = &tail[digits + 13..];
        } else {
            rest = tail;
        }
    }
    out.push_str(rest);
    // Hashcod Cloud keys: `<ms>-<12 random hex>-<name>`.
    let b = out.as_bytes().to_vec();
    let mut masked = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'-' && i + 14 <= b.len() && b[i + 13] == b'-' && b[i + 1..i + 13].iter().all(u8::is_ascii_hexdigit) {
            masked.extend_from_slice(b"-<HEX>-");
            i += 14;
            continue;
        }
        masked.push(b[i]);
        i += 1;
    }
    b2::mask(&String::from_utf8_lossy(&masked))
}

fn files(app: &App, subs: &[&str]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = subs
        .iter()
        .flat_map(|s| app.files(s).into_iter().map(move |(n, c)| (mask(&format!("{s}:\"{n}\"")), mask(&String::from_utf8_lossy(&c)))))
        // Of the cache, only the Supabase client's entries (the breaker and cached selects) are this module's.
        .filter(|(n, c)| !n.starts_with("cache:") || c.contains("\"key\":\"sb_"))
        .collect();
    out.sort();
    out
}

fn logs(fakes: &[&Fake]) -> Vec<String> {
    fakes.iter().flat_map(|f| f.take_log()).map(|r| mask(&format!("{} {} {:?} {}", r.method, r.target, r.headers, String::from_utf8_lossy(&r.body)))).collect()
}

/// The same request on both sides from the same files and fake stores: same answer, same files, same outbound requests.
#[allow(clippy::too_many_arguments)]
fn both(app: &App, php: &Php, fakes: &[&Fake], subs: &[&str], label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Resp {
    for (i, sub) in subs.iter().enumerate() {
        app.snapshot(sub, &format!("d3b{i}"), false);
    }
    let stores: Vec<Store> = fakes.iter().map(|f| f.store.lock().unwrap().clone()).collect();
    logs(fakes);
    let p = php.req(method, target, headers, body);
    let php_files = files(app, subs);
    let php_logs = logs(fakes);
    let php_stores: Vec<Store> = fakes.iter().map(|f| f.store.lock().unwrap().clone()).collect();
    for (i, sub) in subs.iter().enumerate() {
        app.snapshot(sub, &format!("d3b{i}"), true);
    }
    for (f, s) in fakes.iter().zip(stores) {
        *f.store.lock().unwrap() = s;
    }
    let r = rust(app, method, target, headers, body).unwrap_or_else(|| panic!("{label}: Rust handed it to PHP ({} {})", p.status, p.text()));
    assert_same(label, &p, &r, mask);
    assert_eq!(php_files, files(app, subs), "{label}: files");
    assert_eq!(php_logs, logs(fakes), "{label}: outbound requests");
    let m = |s: &Store| s.iter().map(|(k, v)| (mask(&format!("\"{k}\"")), mask(&String::from_utf8_lossy(v)))).collect::<Vec<_>>();
    for (f, ps) in fakes.iter().zip(&php_stores) {
        assert_eq!(m(ps), m(&f.store.lock().unwrap()), "{label}: fake store");
    }
    p
}

fn headers(cookie: &str, extra: &[(&'static str, &'static str)]) -> Vec<(&'static str, &'static str)> {
    let mut h = vec![("Host", HOST), ("Origin", "http://example.test"), ("Cookie", Box::leak(cookie.to_string().into_boxed_str()) as &str)];
    h.extend_from_slice(extra);
    h
}

fn form(fields: &[(&str, &str)], files: &[(&str, &str, &str, &[u8])]) -> (Vec<u8>, &'static str) {
    (crate::core::multipart::build("d3Bnd", fields, files), "multipart/form-data; boundary=d3Bnd")
}

fn jv(r: &Resp) -> Value {
    serde_json::from_slice(&r.body).unwrap_or(Value::Null)
}

fn leak(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

/* ------------------------------------------------------------ hashcod-send ------------------------------------------------------------ */

fn send_package(php: &Php, h: &[(&str, &str)], files: Value) -> (String, String, i64) {
    let mut hj = h.to_vec();
    hj.push(("Content-Type", "application/json"));
    let r = php.req("POST", "/api/hashcod-send", &hj, json!({"action": "create", "files": files, "note": "hola"}).to_string().as_bytes());
    let v = jv(&r);
    assert_eq!(v["ok"], json!(true), "create: {}", r.text());
    (v["code"].as_str().unwrap().to_string(), v["ownerToken"].as_str().unwrap().to_string(), v["chunkSize"].as_i64().unwrap())
}

fn send_flow(fakes: &[&Fake], extra: &[(&str, &str)]) {
    let (app, php) = served(extra);
    // No account session when a service key is configured: PHP's guards would then ask GoTrue about the account.
    let ck = cookies(true, fakes.is_empty());
    let h = headers(&ck, &[]);
    let hj = headers(&ck, &[("Content-Type", "application/json")]);
    let subs = ["hashcod-send"];
    let chunk = send_package(&php, &h, json!([{"name": "x.bin", "size": 1, "type": "application/octet-stream"}])).2;
    let size = chunk + 10;
    let data: Vec<u8> = (0..size).map(|i| (i * 7 % 251) as u8).collect();
    let (code, token, _) = send_package(&php, &h, json!([{"name": "foto ñ.png", "size": size, "type": "image/png", "path": "a/b"}, {"name": "notas.json", "size": 5, "type": "application/json"}]));
    let run = |label: &str, method: &str, target: &str, hh: &[(&str, &str)], body: &[u8]| both(&app, &php, fakes, &subs, label, method, target, hh, body);
    let post = |label: &str, body: Value| run(label, "POST", "/api/hashcod-send", &hj, body.to_string().as_bytes());

    // The first chunk sniffs the type (finfo): PHP's.
    let (b0, ct) = form(&[("action", "chunk"), ("code", &code), ("ownerToken", &token), ("index", "0"), ("offset", "0")], &[("chunk", "blob", "application/octet-stream", &data[..chunk as usize])]);
    let hm = headers(&ck, &[("Content-Type", ct)]);
    assert!(rust(&app, "POST", "/api/hashcod-send", &hm, &b0).is_none(), "the first chunk goes to PHP");
    run("status before upload", "GET", &format!("/api/hashcod-send?action=status&code={code}&ownerToken={token}"), &h, b"");
    let r = php.req("POST", "/api/hashcod-send", &hm, &b0);
    assert_eq!(jv(&r)["received"], json!(chunk), "{}", r.text());

    let chunk_req = |label: &str, fields: &[(&str, &str)], data: &[u8]| {
        let (b, ct) = form(fields, &[("chunk", "blob", "application/octet-stream", data)]);
        run(label, "POST", "/api/hashcod-send", &headers(&ck, &[("Content-Type", ct)]), &b)
    };
    let off = chunk.to_string();
    let r = chunk_req("chunk wrong size", &[("action", "chunk"), ("code", &code), ("ownerToken", &token), ("index", "0"), ("offset", &off)], &data[chunk as usize..chunk as usize + 3]);
    assert_eq!(r.status, 400);
    chunk_req("chunk bad offset", &[("action", "chunk"), ("code", &code), ("ownerToken", &token), ("index", "0"), ("offset", "5")], &data[..10]);
    chunk_req("chunk undeclared file", &[("action", "chunk"), ("code", &code), ("ownerToken", &token), ("index", "7"), ("offset", "0")], &data[..10]);
    chunk_req("chunk wrong owner", &[("action", "chunk"), ("code", &code), ("ownerToken", "nope"), ("index", "0"), ("offset", &off)], &data[chunk as usize..]);
    chunk_req("chunk unknown code", &[("action", "chunk"), ("code", "ZZZ-ZZZ"), ("ownerToken", &token), ("index", "0"), ("offset", &off)], &data[chunk as usize..]);
    post("chunk as json", json!({"action": "chunk", "code": code, "ownerToken": token}));
    let (bn, ctn) = form(&[("action", "chunk"), ("code", &code), ("ownerToken", &token), ("index", "0"), ("offset", &off)], &[]);
    run("chunk without bytes", "POST", "/api/hashcod-send", &headers(&ck, &[("Content-Type", ctn)]), &bn);
    let r = post("finish incomplete", json!({"action": "finish", "code": code, "ownerToken": token}));
    assert_eq!(r.status, 400);
    // Keep the upload made by PHP (both() puts back what was there before each side).
    let (b2nd, ct2nd) = form(&[("action", "chunk"), ("code", &code), ("ownerToken", &token), ("index", "0"), ("offset", &off)], &[("chunk", "blob", "application/octet-stream", &data[chunk as usize..])]);
    let r = run("chunk 2", "POST", "/api/hashcod-send", &headers(&ck, &[("Content-Type", ct2nd)]), &b2nd);
    assert_eq!(jv(&r)["received"], json!(size), "{}", r.text());
    php.req("POST", "/api/hashcod-send", &headers(&ck, &[("Content-Type", ct2nd)]), &b2nd);
    run("chunk 2 again", "POST", "/api/hashcod-send", &headers(&ck, &[("Content-Type", ct2nd)]), &b2nd);
    chunk_req("chunk offset mismatch", &[("action", "chunk"), ("code", &code), ("ownerToken", &token), ("index", "1"), ("offset", "65536")], b"abcde");
    // The second file is small: its only chunk is the first, PHP's.
    let (b1, ct1) = form(&[("action", "chunk"), ("code", &code), ("ownerToken", &token), ("index", "1"), ("offset", "0")], &[("chunk", "notas.json", "application/json", b"{\"a\"}")]);
    let r = php.req("POST", "/api/hashcod-send", &headers(&ck, &[("Content-Type", ct1)]), &b1);
    assert_eq!(r.status, 200, "{}", r.text());

    let r = post("finish", json!({"action": "finish", "code": code, "ownerToken": token}));
    assert_eq!(jv(&r)["package"]["status"], json!("ready"), "{}", r.text());
    php.req("POST", "/api/hashcod-send", &hj, json!({"action": "finish", "code": code, "ownerToken": token}).to_string().as_bytes());
    post("note", json!({"action": "note", "code": code, "ownerToken": token, "note": "  nueva\r\n\r\n\r\n\r\n\r\nnota\u{1}  ", "baseRevision": 1}));
    let r = post("note stale", json!({"action": "note", "code": code, "ownerToken": token, "note": "x", "baseRevision": 7}));
    assert_eq!(r.status, 409);
    run("note by GET", "GET", &format!("/api/hashcod-send?action=note&code={code}&ownerToken={token}"), &h, b"");
    run("open", "GET", &format!("/api/hashcod-send?action=open&code={}", code.to_lowercase()), &h, b"");
    run("open unknown", "GET", "/api/hashcod-send?action=open&code=ZZZ-ZZZ", &h, b"");
    run("open malformed", "GET", "/api/hashcod-send?action=open&code=1", &h, b"");
    run("status", "GET", &format!("/api/hashcod-send?action=status&code={code}&ownerToken={token}"), &h, b"");
    run("status bad token", "GET", &format!("/api/hashcod-send?action=status&code={code}&ownerToken=x"), &h, b"");
    let base = format!("/api/hashcod-send?action=file&code={code}&index=0");
    let r = run("download", "GET", &base, &h, b"");
    assert_eq!(r.body, data, "download bytes");
    run("inline", "GET", &format!("{base}&disposition=inline"), &h, b"");
    let range = leak(format!("bytes={}-{}", chunk - 3, chunk + 2));
    let r = run("inline range across parts", "GET", &format!("{base}&disposition=inline"), &headers(&ck, &[("Range", range)]), b"");
    assert_eq!(r.status, 206);
    run("inline suffix range", "GET", &format!("{base}&disposition=inline"), &headers(&ck, &[("Range", "bytes=-4")]), b"");
    run("inline bad range", "GET", &format!("{base}&disposition=inline"), &headers(&ck, &[("Range", "bytes=999999999-")]), b"");
    run("text of json", "GET", &format!("/api/hashcod-send?action=file&code={code}&index=1&disposition=text"), &h, b"");
    run("missing file", "GET", &format!("/api/hashcod-send?action=file&code={code}&index=9"), &h, b"");
    run("bad action", "GET", "/api/hashcod-send?action=nope", &h, b"");
    run("put", "PUT", "/api/hashcod-send", &h, b"");
    run("cross-site", "GET", "/api/hashcod-send?action=status", &headers(&ck, &[("Sec-Fetch-Site", "cross-site")]), b"");
    run("post without origin", "POST", "/api/hashcod-send", &[("Host", HOST), ("Cookie", leak(ck.clone()))], b"{}");
    if fakes.is_empty() {
        run("free period", "GET", "/api/hashcod-send?action=status", &headers(&cookies(false, true), &[]), b"");
    }
    run("no period", "GET", "/api/hashcod-send?action=status", &[("Host", HOST)], b"");
    run("invalid json", "POST", "/api/hashcod-send", &hj, b"{nope");
    post("delete wrong owner", json!({"action": "delete", "code": code, "ownerToken": "x"}));
    let r = post("delete", json!({"action": "delete", "code": code, "ownerToken": token}));
    assert_eq!(jv(&r)["deleted"], json!(true));
    php.req("POST", "/api/hashcod-send", &hj, json!({"action": "delete", "code": code, "ownerToken": token}).to_string().as_bytes());
    run("status after delete", "GET", &format!("/api/hashcod-send?action=status&code={code}&ownerToken={token}"), &h, b"");
    // create is PHP's (its chunk size comes from PHP's ini)
    assert!(rust(&app, "POST", "/api/hashcod-send", &hj, br#"{"action":"create","files":[]}"#).is_none());
}

#[test]
#[ignore]
fn d3parity_send_local() {
    if !in_child() {
        return;
    }
    send_flow(&[], &[]);
}

#[test]
#[ignore]
fn d3parity_send_cloud() {
    if !in_child() {
        return;
    }
    let sb = Fake::start(supabase);
    let url = sb.url();
    send_flow(&[&sb], &[("SUPABASE_URL", &url), ("SUPABASE_SECRET_KEY", "service-key-not-sb"), ("SUPABASE_STORAGE_BUCKET", "bk1")]);
    assert!(sb.store.lock().unwrap().keys().all(|k| !k.starts_with("obj:hashcod-send/")), "every part deleted");
}

/* ------------------------------------------------------------ pdf-launch ------------------------------------------------------------ */

#[test]
#[ignore]
fn d3parity_pdf_launch() {
    if !in_child() {
        return;
    }
    let (app, php) = served(&[]);
    let anon = cookies(false, false);
    let signed = cookies(true, true);
    let run = |label: &str, method: &str, hh: &[(&str, &str)], body: &[u8]| both(&app, &php, &[], &[], label, method, "/api/pdf-launch", hh, body);
    assert_eq!(run("no session", "GET", &headers(&anon, &[]), b"").status, 401);
    assert_eq!(run("signed in", "GET", &headers(&signed, &[]), b"").status, 503);
    let (b, ct) = form(&[("action", "create"), ("confirm", "1")], &[("file", "a.pdf", "application/pdf", b"%PDF-1.4\n%%EOF")]);
    run("create", "POST", &headers(&signed, &[("Content-Type", ct)]), &b);
    run("put", "PUT", &headers(&signed, &[]), b"");
    run("cross-site", "GET", &headers(&signed, &[("Sec-Fetch-Site", "cross-site")]), b"");
    run("same-site", "GET", &headers(&signed, &[("Sec-Fetch-Site", "same-site")]), b"");
    run("no origin", "GET", &[("Host", HOST), ("Cookie", leak(signed.clone()))], b"");
    run("no origin, same-origin fetch", "GET", &[("Host", HOST), ("Sec-Fetch-Site", "same-origin"), ("Cookie", leak(signed.clone()))], b"");
    run("foreign origin", "GET", &[("Host", HOST), ("Origin", "http://evil.test")], b"");
    let guest = format!("{}; {}", cookies(false, false), b2::session(UID, auth::now() + 3600));
    run("guest", "GET", &headers(&guest, &[]), b"");
    std::env::set_var("HASHCOD_STATE_DATABASE_URL", "postgres://x");
    assert!(rust(&app, "GET", "/api/pdf-launch", &headers(&signed, &[]), b"").is_none(), "the PostgreSQL store is PHP's");
    std::env::remove_var("HASHCOD_STATE_DATABASE_URL");
}

/* ------------------------------------------------------------ hashcod-cloud ------------------------------------------------------------ */

#[test]
#[ignore]
fn d3parity_cloud() {
    if !in_child() {
        return;
    }
    {
        let (app, php) = served(&[]);
        let ck = cookies(false, true);
        let run = |label: &str, target: &str| both(&app, &php, &[], &[], label, "GET", target, &headers(&ck, &[]), b"");
        run("status unconfigured", "/api/hashcod-cloud");
        run("list unconfigured", "/api/hashcod-cloud?action=list");
        both(&app, &php, &[], &[], "no consent", "GET", "/api/hashcod-cloud", &[("Host", HOST), ("Origin", "http://example.test")], b"");
        both(&app, &php, &[], &[], "no period", "GET", "/api/hashcod-cloud?action=list", &headers(&crate::routes::browser_apps::tests::consent(), &[]), b"");
    }
    let s3f = Fake::start(s3);
    let endpoint = s3f.url();
    let (app, php) = served(&[
        ("HASHCOD_CLOUD_S3_ENDPOINT", &endpoint), ("HASHCOD_CLOUD_S3_REGION", "auto"), ("HASHCOD_CLOUD_S3_BUCKET", "bk"),
        ("HASHCOD_CLOUD_S3_ACCESS_KEY", S3_ACCESS), ("HASHCOD_CLOUD_S3_SECRET_KEY", S3_SECRET),
    ]);
    let free = cookies(false, true);
    let pro = cookies(true, true);
    let fk = [&s3f];
    let run = |label: &str, method: &str, target: &str, hh: &[(&str, &str)], body: &[u8]| both(&app, &php, &fk, &[], label, method, target, hh, body);
    run("status free", "GET", "/api/hashcod-cloud", &headers(&free, &[]), b"");
    run("status pro", "GET", "/api/hashcod-cloud?action=status", &headers(&pro, &[]), b"");
    run("list empty", "GET", "/api/hashcod-cloud?action=list", &headers(&free, &[]), b"");
    let (b, ct) = form(&[], &[("file", "mi foto (1).jpg", "image/jpeg", b"\xff\xd8 jpeg bytes")]);
    run("upload without pro", "POST", "/api/hashcod-cloud", &headers(&free, &[("Content-Type", ct)]), &b);
    // The stored key carries the millisecond and random bytes: upload on PHP, then on Rust, and compare the shapes.
    s3f.take_log();
    let p = php.req("POST", "/api/hashcod-cloud", &headers(&pro, &[("Content-Type", ct)]), &b);
    let r = rust(&app, "POST", "/api/hashcod-cloud", &headers(&pro, &[("Content-Type", ct)]), &b).unwrap();
    assert_same("upload", &p, &r, mask);
    let sent = s3f.take_log();
    assert_eq!(sent.len(), 2);
    assert!(sent.iter().all(|l| l.header("authorization").unwrap().ends_with("Signature=<valid>")), "{sent:?}");
    assert_eq!(mask(&format!("{:?} {:?}", sent[0].headers, sent[0].body)), mask(&format!("{:?} {:?}", sent[1].headers, sent[1].body)));
    let (b2_, ct2) = form(&[("action", "upload")], &[("file", "x&y.txt", "", b"hello")]);
    php.req("POST", "/api/hashcod-cloud", &headers(&pro, &[("Content-Type", ct2)]), &b2_);
    let big: Vec<u8> = (0..10_000u32).map(|i| (i % 253) as u8).collect();
    let (b3, ct3) = form(&[], &[("file", "big.bin", "application/octet-stream", &big)]);
    let r = php.req("POST", "/api/hashcod-cloud", &headers(&pro, &[("Content-Type", ct3)]), &b3);
    let big_key = jv(&r)["file"]["key"].as_str().unwrap().to_string();
    let r = run("download big", "GET", &format!("/api/hashcod-cloud?action=download&key={}", gates::rawurlencode(&big_key)), &headers(&free, &[]), b"");
    assert_eq!(r.body, big);
    let (empty, cte) = form(&[], &[("file", "e.txt", "text/plain", b"")]);
    run("upload empty", "POST", "/api/hashcod-cloud", &headers(&pro, &[("Content-Type", cte)]), &empty);
    let (none, ctn) = form(&[("action", "upload")], &[]);
    run("upload nothing", "POST", "/api/hashcod-cloud", &headers(&pro, &[("Content-Type", ctn)]), &none);
    let r = run("list", "GET", "/api/hashcod-cloud?action=list", &headers(&free, &[]), b"");
    let listed = jv(&r)["files"].as_array().cloned().unwrap();
    assert_eq!(listed.len(), 4, "{}", r.text());
    let key = listed[0]["key"].as_str().unwrap().to_string();
    let r = run("download", "GET", &format!("/api/hashcod-cloud?action=download&key={}", gates::rawurlencode(&key)), &headers(&free, &[]), b"");
    assert_eq!(r.status, 200);
    assert!(!r.body.is_empty());
    let owner_prefix = key.rsplit_once('/').unwrap().0.to_string();
    run("download missing object", "GET", &format!("/api/hashcod-cloud?action=download&key={}", gates::rawurlencode(&format!("{owner_prefix}/1-aa-none.txt"))), &headers(&free, &[]), b"");
    run("download other owner", "GET", "/api/hashcod-cloud?action=download&key=users%2Fother%2F1-aa-x.txt", &headers(&free, &[]), b"");
    run("download traversal", "GET", &format!("/api/hashcod-cloud?action=download&key={}", gates::rawurlencode(&format!("{owner_prefix}/../x"))), &headers(&free, &[]), b"");
    run("unknown action", "GET", "/api/hashcod-cloud?action=zap", &headers(&free, &[]), b"");
    run("upload by GET", "GET", "/api/hashcod-cloud?action=upload", &headers(&pro, &[]), b"");
    run("delete method", "DELETE", "/api/hashcod-cloud", &headers(&pro, &[]), b"");
    run("cross-site", "GET", "/api/hashcod-cloud", &headers(&free, &[("Sec-Fetch-Site", "cross-site")]), b"");
    run("urlencoded list action", "POST", "/api/hashcod-cloud", &headers(&free, &[("Content-Type", "application/x-www-form-urlencoded")]), b"action=list");
}

/* ------------------------------------------------------------ hashcod-sync ------------------------------------------------------------ */

#[test]
#[ignore]
fn d3parity_sync() {
    if !in_child() {
        return;
    }
    let long_token = "abcdefghijklmnopqrstuvwxyz";
    {
        let (app, php) = served(&[]);
        let pro = cookies(true, true);
        let run = |label: &str, method: &str, target: &str, hh: &[(&str, &str)], body: &[u8]| both(&app, &php, &[], &[], label, method, target, hh, body);
        run("status unconfigured", "GET", "/api/hashcod-sync", &headers(&pro, &[]), b"");
        run("pull unconfigured", "GET", "/hashcod-sync.php?action=links.pull", &headers(&pro, &[]), b"");
        run("free period", "GET", "/api/hashcod-sync", &headers(&cookies(false, true), &[]), b"");
        run("images.list no session", "GET", "/api/hashcod-sync?action=images.list", &headers(&pro, &[]), b"");
        run("images.get short token", "GET", "/api/hashcod-sync?action=images.get&id=x&token=short", &headers(&pro, &[]), b"");
        assert!(rust(&app, "GET", &format!("/api/hashcod-sync?action=images.list&token={long_token}"), &headers(&pro, &[]), b"").is_none());
        run("images.upload not ajax", "POST", "/api/hashcod-sync?action=images.upload", &headers(&pro, &[]), b"");
        run("images.upload no session", "POST", "/api/hashcod-sync?action=images.upload", &headers(&pro, &[("X-Requested-With", "XMLHttpRequest")]), b"");
        run("push not ajax", "POST", "/api/hashcod-sync?action=links.push", &headers(&pro, &[]), b"{}");
        assert!(rust(&app, "POST", "/api/hashcod-sync?action=links.push", &headers(&pro, &[("X-Requested-With", "XMLHttpRequest")]), b"{}").is_none());
        let aj = headers(&pro, &[("X-Requested-With", "XMLHttpRequest"), ("Content-Type", "application/json")]);
        run("open bad slot", "POST", "/api/hashcod-sync?action=links.open", &aj, br#"{"slot":"07","code":"abcdef"}"#);
        run("open short code", "POST", "/api/hashcod-sync?action=links.open", &aj, br#"{"slot":3,"code":"abc"}"#);
        run("open unconfigured", "POST", "/api/hashcod-sync?action=links.open", &aj, br#"{"slot":3,"code":"abcdefg"}"#);
        run("open empty body", "POST", "/api/hashcod-sync?action=links.open", &aj, b"");
        run("unknown", "GET", "/api/hashcod-sync?action=zap", &headers(&pro, &[]), b"");
        run("pull by POST", "POST", "/api/hashcod-sync?action=links.pull", &aj, b"");
    }
    let sb = Fake::start(supabase);
    let url = sb.url();
    let code_hash = gates::sha256_hex(b"secret-code");
    sb.store.lock().unwrap().insert(
        "tbl:hashcod_shared_links".into(),
        serde_json::to_vec(&json!([
            {"slot": 3, "url": "https://example.org/x", "code_hash": code_hash, "created_at_ms": 1700000000000i64, "updated_at_ms": 1700000000500i64},
            {"slot": "5", "url": "javascript:alert(1)", "code_hash": code_hash, "created_at_ms": null},
            {"slot": 250, "url": "https://x"},
        ]))
        .unwrap(),
    );
    let (app, php) = served(&[("SUPABASE_URL", &url), ("SUPABASE_SECRET_KEY", "sb_secret_x")]);
    let pro = cookies(true, false);
    let fk = [&sb];
    // The cache holds the breaker and supabaseDbSelectCached's answer: both sides start from the same one.
    let run = |label: &str, method: &str, target: &str, hh: &[(&str, &str)], body: &[u8]| both(&app, &php, &fk, &["cache"], label, method, target, hh, body);
    let aj = headers(&pro, &[("X-Requested-With", "XMLHttpRequest"), ("Content-Type", "application/json")]);
    run("status", "GET", "/api/hashcod-sync", &headers(&pro, &[]), b"");
    run("status again (cached probe)", "GET", "/api/hashcod-sync", &headers(&pro, &[]), b"");
    run("pull", "GET", "/api/hashcod-sync?action=links.pull", &headers(&pro, &[]), b"");
    let r = run("open", "POST", "/api/hashcod-sync?action=links.open", &aj, br#"{"slot":3,"code":"secret-code"}"#);
    assert_eq!(jv(&r)["url"], json!("https://example.org/x"), "{}", r.text());
    run("open wrong code", "POST", "/api/hashcod-sync?action=links.open", &aj, br#"{"slot":3,"code":"wrong-code"}"#);
    run("open bad url", "POST", "/api/hashcod-sync?action=links.open", &aj, br#"{"slot":"5","code":"secret-code"}"#);
    run("open missing slot", "POST", "/api/hashcod-sync?action=links.open", &aj, br#"{"slot":9,"code":"secret-code"}"#);
    sb.store.lock().unwrap().insert("fail:hashcod_shared_links".into(), Vec::new());
    run("pull failing table", "GET", "/api/hashcod-sync?action=links.pull", &headers(&pro, &[]), b"");
}

/* ------------------------------------------------------------ hashcod-comments ------------------------------------------------------------ */

fn comments_flow(fakes: &[&Fake], extra: &[(&str, &str)]) {
    let (app, php) = served(extra);
    let ck = cookies(false, false);
    let subs = ["chat_messages", "sync_queue"];
    let run = |label: &str, method: &str, target: &str, hh: &[(&str, &str)], body: &[u8]| both(&app, &php, fakes, &subs, label, method, target, hh, body);
    let aj = headers(&ck, &[("X-Requested-With", "XMLHttpRequest"), ("Content-Type", "application/json")]);
    run("no client", "GET", "/api/hashcod-comments", &headers(&ck, &[]), b"");
    run("list empty", "GET", "/api/hashcod-comments?client_id=client-0001&limit=5", &headers(&ck, &[]), b"");
    run("client header", "GET", "/api/hashcod-comments", &headers(&ck, &[("X-Hashcod-Chat-Client", "client_header_1")]), b"");
    run("post not ajax", "POST", "/api/hashcod-comments", &headers(&ck, &[]), b"{}");
    run("post invalid json", "POST", "/api/hashcod-comments", &aj, b"[nope");
    run("post no client", "POST", "/api/hashcod-comments", &aj, br#"{"content":"x"}"#);
    run("post empty", "POST", "/api/hashcod-comments", &aj, br#"{"client_id":"client-0001","content":"  \u0001 "}"#);
    let long = "é".repeat(1201);
    run("post too long", "POST", "/api/hashcod-comments", &aj, json!({"client_id": "client-0001", "content": long}).to_string().as_bytes());
    let first = br#"{"client_id":"client-0001","content":"Hola / mundo","client_nonce":"nonce-0001"}"#;
    run("post", "POST", "/api/hashcod-comments", &aj, first);
    // Keep PHP's result for the next steps (both() puts back what was there before each side).
    php.req("POST", "/api/hashcod-comments", &aj, first);
    php.req("POST", "/api/hashcod-comments", &aj, br#"{"client_id":"client-0002","content":"Segundo","client_nonce":"nonce-0002"}"#);
    run("list mine", "GET", "/api/hashcod-comments?client_id=client-0001", &headers(&ck, &[]), b"");
    run("list theirs", "GET", "/api/hashcod-comments?client_id=client-0002&limit=1", &headers(&ck, &[]), b"");
    run("put", "PUT", "/api/hashcod-comments?client_id=client-0001", &headers(&ck, &[]), b"");
    assert!(rust(&app, "GET", "/api/hashcod-comments?client_id=client-0001", &headers(&ck, &[("Authorization", "Bearer 0123456789abcdef0123")]), b"").is_none());
    run("short bearer", "GET", "/api/hashcod-comments?client_id=client-0001", &headers(&ck, &[("Authorization", "Bearer short")]), b"");
}

#[test]
#[ignore]
fn d3parity_comments_local() {
    if !in_child() {
        return;
    }
    comments_flow(&[], &[]);
}

#[test]
#[ignore]
fn d3parity_comments_supabase() {
    if !in_child() {
        return;
    }
    let sb = Fake::start(supabase);
    let url = sb.url();
    comments_flow(&[&sb], &[("SUPABASE_URL", &url), ("SUPABASE_ANON_KEY", "anon-key")]);
    // The message table failing: the l8_app_states snapshot takes the message.
    sb.store.lock().unwrap().insert("fail:l8_chat_messages".into(), Vec::new());
    comments_flow(&[&sb], &[("SUPABASE_URL", &url), ("SUPABASE_SECRET_KEY", "sb_secret_y"), ("L8_AUTH_PEPPER", "pepper-1")]);
}
