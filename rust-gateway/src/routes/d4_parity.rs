//! Parity tests of the routes in ussd_webhook.rs, pro_cedula.rs, nodes_install.rs, consigna.rs and issue_tickets.rs
//! against the real PHP app (`platform_period::harness`: `php -S … router.php` over a copy of the repo, its own
//! `data_storage/`), with the same requests, settings and starting files on both sides; the resulting data files are
//! compared too.
//!
//! These routes read settings with `getenv()` (webhook secrets, the cédula endpoint), which Rust reads from the process
//! environment: the tests (`d4parity_*`, `#[ignore]`) run in a child process with a clean environment, one at a time,
//! started by `parity_d4_routes`, so setting variables there cannot disturb other tests. Skipped without `php`.

use std::process::Command;
use std::sync::{Arc, Mutex};

use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::platform_period::harness::*;
use super::Fut;
use crate::core::{self, Ctx, Step};
use crate::State;

const CLEARED: &[&str] = &[
    "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SECURITY_DIR", "HASHCOD_CACHE_DIR", "HASHCOD_SHARED_CLOUD_URL",
    "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_PUBLISHABLE_KEY", "DESKCOMM_CRM_URL",
    "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY", "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN", "HASHCOD_STATE_DATABASE_URL",
    "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "HASHCOD_REQUIRE_LOGIN",
    "L8_DATA_ENCRYPTION_KEY", "HASHCOD_VPN_GATE", "HASHCOD_VPN_GATE_ALLOW", "APP_ENV", "HASHCOD_VPN_GATE_STUB", "HASHCOD_PQC_ACTION_ENFORCE", "IPQS_API_KEY",
    "HASHCOD_PROJECTS_DOMAIN", "USSD_WEBHOOK_SECRET", "USSD_SHORTCODE", "SMS_NUMBER", "SMS_WEBHOOK_SECRET", "SMS_GATEWAY_URL", "SMS_GATEWAY_USER",
    "SMS_GATEWAY_PASSWORD", "HASHCOD_CEDULA_DGII_ENDPOINT", "HASHCOD_CEDULA_DGII_LISTADO", "HASHCOD_ISSUE_TICKETS_DB", "HASHCOD_NODES_DOMAIN",
    "HASHCOD_CONSIGNA_URL", "HASHCOD_PUBLIC_ORIGIN", "HASHCOD_RAAS_DEBT_CLOCK", "HASHCOD_AUTH_SUPABASE_URL", "HASHCOD_AUTH_SUPABASE_SERVICE_KEY",
];

const DATA_KEY: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

#[test]
fn parity_d4_routes() {
    if !php_available() {
        eprintln!("php not on PATH: the PHP parity tests of the d4 routes are skipped");
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let mut cmd = Command::new(exe);
    cmd.args(["d4parity_", "--ignored", "--test-threads=1"]).env("D4_PARITY_CHILD", "1");
    for v in CLEARED {
        cmd.env_remove(v);
    }
    let out = cmd.output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "PHP parity tests failed:\n{text}");
    assert!(text.contains("test result: ok"), "{text}");
    eprintln!("{}", text.lines().filter(|l| l.contains("d4parity_") || l.contains("test result")).collect::<Vec<_>>().join("\n"));
}

fn in_child() -> bool {
    std::env::var("D4_PARITY_CHILD").is_ok()
}

/// Settings for both sides: PHP's environment and secret files (the harness), and this process's environment.
async fn pair(vars: &[(&str, &str)]) -> Pair {
    for (k, v) in vars {
        std::env::set_var(k, v);
    }
    let mut all = vec![("L8_DATA_ENCRYPTION_KEY", DATA_KEY)];
    all.extend_from_slice(vars);
    Pair::new(&all).await
}

fn unset(vars: &[&str]) {
    for k in vars {
        std::env::remove_var(k);
    }
}

/// What `routes::answer` runs for a self-prelude route: no prelude, the route's handler.
fn direct<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        assert!(super::self_prelude(&ctx.path), "{} is a self-prelude route", ctx.path);
        let Some(route) = super::route_for(&ctx.path) else { return Step::Php };
        (route.handler)(state, ctx).await
    })
}

/// What `routes::answer` runs for an /api/ route: `gates::router_prelude`, then the handler.
fn piped<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        assert!(!super::self_prelude(&ctx.path));
        let Some(route) = super::route_for(&ctx.path) else { return Step::Php };
        match core::gates::router_prelude(state, ctx).await {
            Step::Go(()) => (route.handler)(state, ctx).await,
            Step::Halt(r) => Step::Halt(r),
            Step::Php => Step::Php,
        }
    })
}

/// Both sides' answers, compared after `mask` (bodies); mismatches go to `out`.
#[allow(clippy::too_many_arguments)]
async fn both(p: &Pair, h: HandlerFn, case: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8], mask: fn(&str) -> String, out: &mut Vec<String>) -> Resp {
    let php = p.php(method, target, headers, body).await;
    match p.rust(h, method, target, headers, body).await {
        Some(r) => {
            let m = |x: &Resp| Resp { status: x.status, headers: x.headers.iter().map(|(n, v)| (n.clone(), mask(v))).collect(), body: mask(&String::from_utf8_lossy(&x.body)).into_bytes() };
            if let Err(e) = compare(&m(&php), &m(&r), &p.secret()) {
                out.push(format!("[{case}] {e}"));
            }
        }
        None => out.push(format!("[{case}] Rust handed the request to PHP (PHP answered {} {})", php.status, String::from_utf8_lossy(&php.body))),
    }
    php
}

fn same(s: &str) -> String {
    s.to_string()
}

/// The nonce of the report page (`nonce="…"`, `'nonce-…'`).
fn no_nonce(s: &str) -> String {
    let mut out = s.to_string();
    for marker in ["nonce=\"", "'nonce-"] {
        let mut from = 0;
        while let Some(i) = out[from..].find(marker) {
            let start = from + i + marker.len();
            let end = out[start..].find(['"', '\'']).map(|e| start + e).unwrap_or(out.len());
            out.replace_range(start..end, "N");
            from = start + 1;
        }
    }
    out
}

/// A file of both apps, compared after `mask`.
fn same_file(p: &Pair, rel: &str, mask: fn(&str) -> String, case: &str, out: &mut Vec<String>) {
    let a = std::fs::read(p.php_app.join(rel)).map(|b| mask(&String::from_utf8_lossy(&b)));
    let b = std::fs::read(p.rust_app.join(rel)).map(|b| mask(&String::from_utf8_lossy(&b)));
    match (a, b) {
        (Ok(a), Ok(b)) if a == b => {}
        (Err(_), Err(_)) => {}
        (a, b) => out.push(format!("[{case}] {rel} differs:\nPHP  {a:?}\nRust {b:?}")),
    }
}

/// Times written by the handlers (`"usedAt":1797…`, `"m:…":1797…`): masked.
fn times(s: &str) -> String {
    let mut out = s.to_string();
    for m in ["\"usedAt\":", "\":1"] {
        let mut from = 0;
        while let Some(i) = out[from..].find(m) {
            let start = from + i + m.len();
            let end = out[start..].find(|c: char| !c.is_ascii_digit()).map(|e| start + e).unwrap_or(out.len());
            out.replace_range(start..end, "#");
            from = start + 1;
        }
    }
    out
}

fn access_key(p: &Pair) -> [u8; 32] {
    match core::raas_php::access_key(&p.state.env) {
        Step::Go(k) => k,
        _ => panic!("access key"),
    }
}

/* ------------------------------------------------------------ USSD and SMS ------------------------------------------------------------ */

const UID2: &str = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

/// A linked phone with PIN 4826 for UID, and one (4 failures already) for UID2; a budget of US$10 and two signed RaaS
/// charges this month for UID.
fn seed_ussd(p: &Pair) {
    let key = access_key(p);
    let hash = core::ussd::pin_hash(&key, "4826").unwrap();
    let hash2 = core::ussd::pin_hash(&key, "7391").unwrap();
    let doc = json!({
        "users": {UID: {"phone": "+18095551234", "pin": hash, "enabled": true, "fails": 0, "at": 1_797_000_000, "usedAt": null},
                  UID2: {"phone": "+18095550000", "pin": hash2, "enabled": true, "fails": 3, "at": 1_797_000_000, "usedAt": 1_797_000_100}},
        "phones": {"+18095551234": UID, "+18095550000": UID2},
    });
    p.put("data_storage/platform-ussd/ussd.json", core::raas_php::encode(&doc, core::raas_php::DEFAULT).as_bytes());
    let app = &p.rust_app;
    let owner = format!("u:{UID}");
    for usd in [1.25, 2.5] {
        let Step::Go(Some(slot)) = core::raas_ledger::JournalSlot::prepare(app, &key, &owner) else { panic!("journal") };
        slot.append("raas", "Botón", usd);
    }
    let Step::Go(Ok(())) = core::raas::budget_set(app, &core::raas::account_bucket(UID), core::raas::Limit::Usd(10.0), None) else { panic!("budget") };
    for dir in ["data_storage/platform-journal", "data_storage/platform-raas"] {
        for e in std::fs::read_dir(app.join(dir)).unwrap().flatten() {
            if e.path().is_file() {
                p.put(&format!("{dir}/{}", e.file_name().to_string_lossy()), &std::fs::read(e.path()).unwrap());
            }
        }
    }
}

fn form(phone: &str, text: &str) -> Vec<u8> {
    format!("sessionId=ATUid_1&serviceCode=%2A1290%23&phoneNumber={}&text={}", core::auth::raw_url_encode(phone), core::auth::raw_url_encode(text)).into_bytes()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn d4parity_ussd() {
    if !in_child() {
        return;
    }
    let mut out = Vec::new();
    let p = pair(&[("USSD_WEBHOOK_SECRET", "s3cret-ussd")]).await;
    seed_ussd(&p);
    let ct = ("Content-Type", "application/x-www-form-urlencoded");
    let ok = [("Host", HOST), ("X-Forwarded-For", "10.9.0.1"), ct, ("X-USSD-Secret", "s3cret-ussd")];
    both(&p, direct, "get", "GET", "/ussd", &[("Host", HOST)], b"", same, &mut out).await;
    both(&p, direct, "head", "HEAD", "/ussd", &[("Host", HOST)], b"", same, &mut out).await;
    both(&p, direct, "trace", "TRACE", "/ussd", &[("Host", HOST)], b"", same, &mut out).await;
    both(&p, direct, "no secret", "POST", "/ussd", &[("Host", HOST), ct], &form("+18095551234", ""), same, &mut out).await;
    both(&p, direct, "wrong bearer", "POST", "/ussd", &[("Host", HOST), ct, ("Authorization", "Bearer nope")], &form("+18095551234", ""), same, &mut out).await;
    both(&p, direct, "bearer", "POST", "/ussd", &[("Host", HOST), ct, ("Authorization", "Bearer s3cret-ussd")], &form("18095551234", ""), same, &mut out).await;
    both(&p, direct, "token", "POST", "/l8/ussd?token=s3cret-ussd", &[("Host", HOST), ct], &form("18095559999", ""), same, &mut out).await;
    both(&p, direct, "bad phone", "POST", "/ussd", &ok, &form("12", ""), same, &mut out).await;
    both(&p, direct, "bad text", "POST", "/ussd", &ok, &form("+18095551234", "12a"), same, &mut out).await;
    both(&p, direct, "large", "POST", "/ussd", &ok, &[b'a'; 8193], same, &mut out).await;
    let json_ct = [("Host", HOST), ("Content-Type", "application/json"), ("X-USSD-Secret", "s3cret-ussd")];
    both(&p, direct, "json", "POST", "/ussd", &json_ct, br#"{"phoneNumber":18095551234,"text":" "}"#, same, &mut out).await;
    both(&p, direct, "json list", "POST", "/ussd", &json_ct, br#"[1,2]"#, same, &mut out).await;
    for (case, text) in [("menu", "4826"), ("limit", "4826*1"), ("spent", "4826*2"), ("summary", "4826*3"), ("bad option", "4826*9"), ("too deep", "4826*1*2"), ("empty option", "4826*")] {
        both(&p, direct, case, "POST", "/ussd", &ok, &form("+18095551234", text), same, &mut out).await;
        same_file(&p, "data_storage/platform-ussd/ussd.json", times, case, &mut out);
    }
    for n in 0..3 {
        both(&p, direct, &format!("wrong pin {n}"), "POST", "/ussd", &ok, &form("+1 809 555 0000", "1111*1"), same, &mut out).await;
        same_file(&p, "data_storage/platform-ussd/ussd.json", times, "wrong pin", &mut out);
    }
    // Over the per-phone limit (30 in 10 minutes).
    let mut limited = false;
    for n in 0..34 {
        let r = both(&p, direct, &format!("per phone {n}"), "POST", "/ussd", &ok, &form("+18095557777", ""), same, &mut out).await;
        if String::from_utf8_lossy(&r.body).contains("Demasiados") {
            limited = true;
            break;
        }
    }
    assert!(limited, "the per-phone limit was reached");
    drop(p);
    unset(&["USSD_WEBHOOK_SECRET"]);
    // No secret configured: anyone passes.
    let p = pair(&[]).await;
    both(&p, direct, "open", "POST", "/ussd", &[("Host", HOST), ct], &form("+18095551234", ""), same, &mut out).await;
    // The shared store: PHP's.
    std::env::set_var("HASHCOD_STATE_DATABASE_URL", "postgres://x");
    assert!(p.rust(direct, "POST", "/ussd", &[("Host", HOST), ct], &form("+18095551234", "")).await.is_none());
    unset(&["HASHCOD_STATE_DATABASE_URL"]);
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}

fn signed(body: &str, key: &str) -> (String, String) {
    let ts = core::auth::now().to_string();
    let sig = core::raas_php::hex(&core::raas_php::hmac_sha256(key.as_bytes(), format!("{body}{ts}").as_bytes()));
    (ts, sig)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn d4parity_sms() {
    if !in_child() {
        return;
    }
    let mut out = Vec::new();
    let p = pair(&[]).await;
    both(&p, direct, "not configured", "POST", "/sms", &[("Host", HOST)], b"{}", same, &mut out).await;
    drop(p);
    let key = "sms-app-key";
    let p = pair(&[("SMS_WEBHOOK_SECRET", key)]).await;
    seed_ussd(&p);
    both(&p, direct, "get", "GET", "/l8/sms", &[("Host", HOST)], b"", same, &mut out).await;
    both(&p, direct, "head", "HEAD", "/sms", &[("Host", HOST)], b"", same, &mut out).await;
    both(&p, direct, "unsigned", "POST", "/sms", &[("Host", HOST)], b"{}", same, &mut out).await;
    let send = |id: &str, sender: &str, message: &str, event: &str| {
        let body = json!({"event": event, "id": id, "payload": {"messageId": "m", "sender": sender, "message": message}}).to_string();
        let (ts, sig) = signed(&body, key);
        (body, ts, sig)
    };
    let cases = [
        ("other event", send("e1", "+18095551234", "4826", "sms:sent")),
        ("short sender", send("e2", "CLARO", "4826", "sms:received")),
        ("help", send("e3", "809-555-1234", "hola", "sms:received")),
        ("menu", send("e4", "8095551234", "4826", "sms:received")),
        ("summary", send("e5", "+18095551234", "4826 3", "sms:received")),
        ("duplicate", send("e5", "+18095551234", "4826 3", "sms:received")),
        ("unlinked", send("e6", "+18095559999", "4826 1", "sms:received")),
        ("wrong pin", send("e7", "+18095550000", "1111,2", "sms:received")),
        ("locked", send("e8", "+18095550000", "7391", "sms:received")),
    ];
    for (case, (body, ts, sig)) in cases {
        let h = [("Host", HOST), ("Content-Type", "application/json"), ("X-Timestamp", ts.as_str()), ("X-Signature", sig.as_str())];
        both(&p, direct, case, "POST", "/sms", &h, body.as_bytes(), same, &mut out).await;
        same_file(&p, "data_storage/platform-ussd/ussd.json", times, case, &mut out);
        same_file(&p, "data_storage/platform-ussd/sms-seen.json", times, case, &mut out);
    }
    let (ts, _) = signed("x", key);
    let bad = "a".repeat(64);
    both(&p, direct, "bad sig", "POST", "/sms", &[("Host", HOST), ("X-Timestamp", ts.as_str()), ("X-Signature", bad.as_str())], b"x", same, &mut out).await;
    unset(&["SMS_WEBHOOK_SECRET"]);
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}

/* ------------------------------------------------------------ cédula ------------------------------------------------------------ */

/// A fake MegaPlus: answers by the `rnc` asked, records each request's first line, User-Agent and Accept.
#[derive(Clone, Default)]
struct FakeDgii {
    url: String,
    seen: Arc<Mutex<Vec<String>>>,
}

impl FakeDgii {
    async fn start() -> FakeDgii {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let fake = FakeDgii { url: format!("http://{}/api/consulta", listener.local_addr().unwrap()), ..Default::default() };
        let seen = fake.seen.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut s, _)) = listener.accept().await else { return };
                let seen = seen.clone();
                tokio::spawn(async move {
                    let mut raw = Vec::new();
                    let mut buf = [0u8; 4096];
                    while !raw.windows(4).any(|w| w == b"\r\n\r\n") {
                        match s.read(&mut buf).await {
                            Ok(0) | Err(_) => return,
                            Ok(n) => raw.extend_from_slice(&buf[..n]),
                        }
                    }
                    let head = String::from_utf8_lossy(&raw).into_owned();
                    let first = head.lines().next().unwrap_or("").to_string();
                    let pick = |n: &str| head.lines().find(|l| l.to_ascii_lowercase().starts_with(n)).unwrap_or("").to_ascii_lowercase();
                    seen.lock().unwrap().push(format!("{first} | {} | {}", pick("user-agent:"), pick("accept:")));
                    let rnc = first.split("rnc=").nth(1).unwrap_or("").split(' ').next().unwrap_or("").to_string();
                    let (status, body) = match rnc.as_str() {
                        "40223456786" => (200, json!({"error": false, "rnc_consultado": "402-2345678-6", "nombre_razon_social": "JUAN CARLOS PÉREZ GÓMEZ", "estado": " activo "}).to_string()),
                        "00100000005" => (200, json!({"error": false, "cedula_rnc": "00100000005", "nombre_razon_social": "o'brien maría", "estado": "SUSPENDIDO 1"}).to_string()),
                        "40223456780" => (404, json!({"error": true, "mensaje": "no encontrado"}).to_string()),
                        "11111111111" => (500, "<html>".to_string()),
                        _ => (200, json!({"error": false, "rnc_consultado": "99999999999"}).to_string()),
                    };
                    let reply = format!("HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                    let _ = s.write_all(reply.as_bytes()).await;
                    let _ = s.shutdown().await;
                });
            }
        });
        fake
    }
    fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.seen.lock().unwrap())
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn d4parity_cedula() {
    if !in_child() {
        return;
    }
    let mut out = Vec::new();
    let fake = FakeDgii::start().await;
    let p = pair(&[("HASHCOD_CEDULA_DGII_ENDPOINT", fake.url.as_str())]).await;
    let h = browser("10.7.0.1");
    let h = refs(&h);
    both(&p, piped, "get", "GET", "/api/pro/cedula", &h, b"", same, &mut out).await;
    both(&p, piped, "cross site", "POST", "/api/pro/cedula", &[("Host", HOST), ("Sec-Fetch-Site", "cross-site"), ("X-Forwarded-For", "10.7.0.1")], b"{}", same, &mut out).await;
    both(&p, piped, "bad json", "POST", "/api/pro/cedula", &h, b"{", same, &mut out).await;
    for (case, cedula) in [
        ("length", json!("123")),
        ("number", json!(40223456786u64)),
        ("found", json!("402-2345678-6")),
        ("found old", json!("001 0000000 5")),
        ("not found", json!("40223456780")),
        ("unavailable", json!("11111111111")),
        ("mismatch", json!("40223456781")),
    ] {
        fake.take();
        both(&p, piped, case, "POST", "/api/pro/cedula", &h, json!({"cedula": cedula}).to_string().as_bytes(), same, &mut out).await;
        let seen = fake.take();
        if (seen.len() == 2 && seen[0] != seen[1]) || seen.len() == 1 {
            out.push(format!("[{case}] lookups differ: {seen:?}"));
        }
    }
    // 12 a minute per address.
    let h2 = browser("10.7.0.2");
    let h2 = refs(&h2);
    let mut limited = false;
    for n in 0..14 {
        let r = both(&p, piped, &format!("rate {n}"), "POST", "/api/pro/cedula", &h2, br#"{"cedula":"1"}"#, same, &mut out).await;
        if r.status == 429 {
            limited = true;
            break;
        }
    }
    assert!(limited);
    // The administrator's DGII list (shared store): PHP's.
    std::env::set_var("HASHCOD_STATE_DATABASE_URL", "postgres://x");
    assert!(p.rust(piped, "POST", "/api/pro/cedula", &h, br#"{"cedula":"40223456786"}"#).await.is_none());
    unset(&["HASHCOD_STATE_DATABASE_URL", "HASHCOD_CEDULA_DGII_ENDPOINT"]);
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}

/* ------------------------------------------------------------ installers ------------------------------------------------------------ */

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn d4parity_installers() {
    if !in_child() {
        return;
    }
    let mut out = Vec::new();
    let p = pair(&[]).await;
    let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf();
    for dir in ["local-agent", "local-agent/install"] {
        for e in std::fs::read_dir(repo.join(dir)).unwrap().flatten() {
            if e.path().is_file() {
                p.put(&format!("{dir}/{}", e.file_name().to_string_lossy()), &std::fs::read(e.path()).unwrap());
            }
        }
    }
    let h = [("Host", HOST), ("X-Forwarded-For", "10.6.0.1")];
    let local = [("Host", "127.0.0.1:8080")];
    let bad_host = [("Host", "ex_ample")];
    for (case, target, headers) in [
        ("ps1", "/servidor/instalar.ps1?code=hcn-abcd-2345", &h[..]),
        ("sh", "/servidor/instalar.sh?code=abcd2340", &h[..]),
        ("sh local", "/servidor/instalar.sh?code=ABCD2345", &local[..]),
        ("terminal ps1", "/servidor/terminal.ps1", &h[..]),
        ("terminal sh", "/l8/servidor/terminal.sh", &h[..]),
        ("uninstall ps1", "/servidor/desinstalar.ps1", &h[..]),
        ("uninstall sh", "/servidor/desinstalar.sh", &h[..]),
        ("cmd", "/servidor/instalar.cmd?code=ABCD2345", &h[..]),
        ("cmd repair", "/servidor/instalar.cmd?repair=1", &h[..]),
        ("cmd repair with code", "/servidor/instalar.cmd?repair=1&code=ABCD2345", &h[..]),
        ("agent", "/servidor/agente/agent.js", &h[..]),
        ("agent json", "/servidor/agente/package.json", &h[..]),
        ("agent unknown", "/servidor/agente/evil.js", &h[..]),
        ("unknown", "/servidor/x", &h[..]),
        ("bad host", "/servidor/instalar.sh", &bad_host[..]),
    ] {
        both(&p, direct, case, "GET", target, headers, b"", same, &mut out).await;
    }
    both(&p, direct, "post", "POST", "/servidor/instalar.sh", &h, b"", same, &mut out).await;
    both(&p, direct, "head", "HEAD", "/servidor/instalar.sh", &h, b"", same, &mut out).await;
    for (case, target) in [("report", "/denunciar"), ("report server", "/denunciar?s=0012"), ("report project", "/denunciar?p=mi-proyecto"), ("report bad", "/denunciar?s=12345678&p=AB")] {
        both(&p, direct, case, "GET", target, &h, b"", no_nonce, &mut out).await;
    }
    both(&p, direct, "report post", "POST", "/denunciar", &h, b"", no_nonce, &mut out).await;
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}

/* ------------------------------------------------------------ consigna ------------------------------------------------------------ */

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn d4parity_consigna() {
    if !in_child() {
        return;
    }
    let mut out = Vec::new();
    let p = pair(&[]).await;
    let mut key = [0u8; 32];
    for (i, pair) in DATA_KEY.as_bytes().chunks(2).enumerate() {
        key[i] = u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap();
    }
    let good = format!("/c/ABCDE.{}", core::consigna::sign(&key, "ABCDE"));
    let h = [("Host", HOST), ("X-Forwarded-For", "10.5.0.1")];
    both(&p, direct, "bad signature", "GET", "/c/ABCDE.abcdefghijklmnop", &h, b"", no_nonce, &mut out).await;
    both(&p, direct, "bad signature head", "HEAD", "/l8/c/ABCDE.abcdefghijklmnop", &h, b"", no_nonce, &mut out).await;
    both(&p, direct, "post", "POST", &good, &h, b"", no_nonce, &mut out).await;
    both(&p, direct, "options", "OPTIONS", &good, &h, b"", no_nonce, &mut out).await;
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}

/// A fake FileCodeBox over HTTPS (Python's http.server + ssl) with a certificate made as `consignaTlsEnsure` makes it.
const FAKE_FILECODEBOX: &str = r#"
import http.server, ssl, sys
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        code = self.path.split('code=')[-1]
        if code == 'FILE1':
            body = b'hola consigna\n'
            self.send_response(200); self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Disposition', 'attachment; filename="clave.txt"'); self.send_header('Content-Length', str(len(body)))
            self.end_headers(); self.wfile.write(body)
        elif code == 'BIN22':
            self.send_response(200); self.send_header('Content-Type', 'weird type')
            self.send_header('Content-Disposition', 'ATTACHMENT; filename="x.bin"'); self.end_headers(); self.wfile.write(bytes(range(256)) * 40)
        elif code == 'EMPTY':
            self.send_response(200); self.send_header('Content-Disposition', 'attachment; filename="e"'); self.send_header('Content-Length', '0'); self.end_headers()
        elif code == 'ERR500':
            body = b'{"detail":"boom"}'
            self.send_response(500); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
        else:
            body = b'{"code":404,"message":"no existe"}'
            self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(sys.argv[2] + '/cert.pem', sys.argv[2] + '/key.pem')
srv = http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), H)
srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
srv.serve_forever()
"#;

/// `consignaTlsEnsure()`'s certificate, in `dir`.
fn make_cert(dir: &std::path::Path) {
    std::fs::create_dir_all(dir).unwrap();
    let st = Command::new("openssl")
        .args(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "3650", "-subj", "/CN=127.0.0.1"])
        .args(["-addext", "subjectAltName=IP:127.0.0.1", "-addext", "basicConstraints=critical,CA:TRUE", "-keyout"])
        .arg(dir.join("key.pem"))
        .arg("-out")
        .arg(dir.join("cert.pem"))
        .output()
        .unwrap();
    assert!(st.status.success(), "{}", String::from_utf8_lossy(&st.stderr));
}

struct Server(std::process::Child);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn fake_filecodebox(root: &std::path::Path, certs: &std::path::Path) -> (Server, u16) {
    let script = root.join("fake_filecodebox.py");
    std::fs::write(&script, FAKE_FILECODEBOX).unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let child = Command::new("python3").arg("-I").arg(&script).arg(port.to_string()).arg(certs).current_dir(root).spawn().unwrap();
    for _ in 0..200 {
        if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    (Server(child), port)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn d4parity_consigna_download() {
    if !in_child() {
        return;
    }
    let root = tempfile::tempdir().unwrap();
    let (good, other) = (root.path().join("tls"), root.path().join("other"));
    make_cert(&good);
    make_cert(&other);
    let (_s1, port) = fake_filecodebox(root.path(), &good);
    let (_s2, wrong_port) = fake_filecodebox(root.path(), &other);
    let mut key = [0u8; 32];
    for (i, pair) in DATA_KEY.as_bytes().chunks(2).enumerate() {
        key[i] = u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap();
    }
    let link = |code: &str| format!("/c/{code}.{}", core::consigna::sign(&key, code));
    let h = [("Host", HOST), ("X-Forwarded-For", "10.5.0.2")];
    let mut out = Vec::new();
    let url = format!("https://127.0.0.1:{port}");
    let dir = good.to_string_lossy().into_owned();
    let p = pair(&[("HASHCOD_CONSIGNA_URL", url.as_str()), ("HASHCOD_CONSIGNA_TLS_DIR", dir.as_str())]).await;
    let mut seen = Vec::new();
    for code in ["FILE1", "BIN22", "EMPTY", "ERR500", "NOPE1"] {
        for method in ["GET", "HEAD"] {
            let r = both(&p, direct, &format!("{method} {code}"), method, &link(code), &h, b"", no_nonce, &mut out).await;
            seen.push((r.status, r.body.len()));
        }
    }
    assert_eq!(seen, vec![(200, 14), (200, 0), (200, 10240), (200, 0), (404, 692), (404, 0), (404, 692), (404, 0), (404, 692), (404, 0)], "PHP's answers");
    drop(p);
    // A server with another certificate: curl refuses it.
    let url = format!("https://127.0.0.1:{wrong_port}/");
    let p = pair(&[("HASHCOD_CONSIGNA_URL", url.as_str()), ("HASHCOD_CONSIGNA_TLS_DIR", dir.as_str())]).await;
    let r = both(&p, direct, "other certificate", "GET", &link("FILE1"), &h, b"", no_nonce, &mut out).await;
    assert_eq!(r.status, 503);
    drop(p);
    // Nobody listening.
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let url = format!("https://127.0.0.1:{closed}");
    let p = pair(&[("HASHCOD_CONSIGNA_URL", url.as_str()), ("HASHCOD_CONSIGNA_TLS_DIR", dir.as_str())]).await;
    both(&p, direct, "unreachable", "GET", &link("FILE1"), &h, b"", no_nonce, &mut out).await;
    drop(p);
    // No certificate, or an address that is not https: refused before the call.
    let missing = root.path().join("missing").to_string_lossy().into_owned();
    let p = pair(&[("HASHCOD_CONSIGNA_URL", "https://127.0.0.1:1"), ("HASHCOD_CONSIGNA_TLS_DIR", missing.as_str())]).await;
    both(&p, direct, "no certificate", "GET", &link("FILE1"), &h, b"", no_nonce, &mut out).await;
    drop(p);
    let p = pair(&[("HASHCOD_CONSIGNA_URL", "http://127.0.0.1:1"), ("HASHCOD_CONSIGNA_TLS_DIR", dir.as_str())]).await;
    both(&p, direct, "plain http", "GET", &link("FILE1"), &h, b"", no_nonce, &mut out).await;
    // Another host: only curl decides.
    std::env::set_var("HASHCOD_CONSIGNA_URL", "https://localhost:1");
    assert!(p.rust(direct, "GET", &link("FILE1"), &h, b"").await.is_none());
    unset(&["HASHCOD_CONSIGNA_URL", "HASHCOD_CONSIGNA_TLS_DIR"]);
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}

/* ------------------------------------------------------------ issue tickets ------------------------------------------------------------ */

/// Issues two tickets for UID and one for another account through PHP's own `itkIssue`, in PHP's app; then copies the
/// SQLite file to Rust's app.
fn seed_tickets(p: &Pair) {
    let code = r#"require 'issue-ticket-lib.php';
$t = 1797000000;
itkIssue(['request_id' => 'req-1', 'owner_uid' => 'UID', 'owner_email' => 'ana@example.com', 'file_id' => 'f1', 'file_name' => "informe\nfinal.pdf", 'file_mime' => 'application/pdf', 'file_size' => 1234, 'created_at' => $t],
    [['received', 'Recibido', 'Archivo recibido', $t * 1000], ['queued', 'En cola', 'Turno 3', $t * 1000 + 5]]);
itkAppend('req-1', 'status', 'Estado: En proceso', 'Actualizado por el administrador (in_progress)');
itkIssue(['request_id' => 'req-2', 'owner_uid' => 'UID', 'owner_email' => '', 'file_id' => 'f2', 'file_name' => 'ñandú.png', 'file_mime' => '', 'file_size' => 9, 'created_at' => $t + 60],
    [['received', 'Recibido', '', $t * 1000 + 60000]]);
itkIssue(['request_id' => 'req-3', 'owner_uid' => 'OTHER', 'owner_email' => 'o@x.y', 'file_id' => 'f3', 'file_name' => 'x', 'file_mime' => 'text/plain', 'file_size' => 1, 'created_at' => $t],
    [['received', 'Recibido', '', $t * 1000]]);
$pdo = itkPdo(); $pdo->exec('PRAGMA wal_checkpoint(TRUNCATE)');
"#
    .replace("'UID'", &format!("'{UID}'"))
    .replace("'OTHER'", "'99999999-9999-4999-8999-999999999999'");
    let run = Command::new("php").arg("-r").arg(&code).current_dir(&p.php_app).env_clear().env("L8_ACCESS_GATE_COOKIE_SECRET", KEY).output().unwrap();
    assert!(run.status.success(), "{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
    let db = "data_storage/issue-tickets/tickets.sqlite";
    p.put(db, &std::fs::read(p.php_app.join(db)).unwrap());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn d4parity_issue_tickets() {
    if !in_child() {
        return;
    }
    let mut out = Vec::new();
    let p = pair(&[]).await;
    let secret = p.secret();
    let me = auth_cookie(&secret, &[]);
    let guest = auth_cookie(&secret, &[("guestUntil", json!(core::auth::now() + 600))]);
    let base = |cookie: &str| vec![("Host".to_string(), HOST.to_string()), ("X-Forwarded-For".into(), "10.4.0.1".into()), ("Sec-Fetch-Site".into(), "same-origin".into()), ("X-Requested-With".into(), "XMLHttpRequest".into()), ("Cookie".into(), cookie.to_string())];
    let mine = base(&me);
    let h = refs(&mine);
    let list = br#"{"action":"list"}"#;
    both(&p, piped, "get", "GET", "/api/issue-tickets", &h, b"", same, &mut out).await;
    both(&p, piped, "no xhr", "POST", "/api/issue-tickets", &[("Host", HOST), ("Sec-Fetch-Site", "same-origin"), ("Cookie", me.as_str())], list, same, &mut out).await;
    let anon = base("");
    both(&p, piped, "signed out", "POST", "/api/issue-tickets", &refs(&anon), list, same, &mut out).await;
    let invited = base(&guest);
    both(&p, piped, "guest", "POST", "/api/issue-tickets", &refs(&invited), list, same, &mut out).await;
    both(&p, piped, "bad json", "POST", "/api/issue-tickets", &h, b"[", same, &mut out).await;
    both(&p, piped, "create", "POST", "/api/issue-tickets", &h, br#"{"action":"create"}"#, same, &mut out).await;
    both(&p, piped, "too large", "POST", "/api/issue-tickets", &h, &[b' '; 2049], same, &mut out).await;
    both(&p, piped, "empty list", "POST", "/api/issue-tickets?x=1", &h, list, same, &mut out).await;
    let db = "data_storage/issue-tickets/tickets.sqlite";
    if p.php_app.join(db).is_file() != p.rust_app.join(db).is_file() || !p.rust_app.join(db).is_file() {
        out.push("the ticket store was not created on both sides".into());
    }
    let _ = std::fs::remove_dir_all(p.php_app.join("data_storage/issue-tickets"));
    let _ = std::fs::remove_dir_all(p.rust_app.join("data_storage/issue-tickets"));
    seed_tickets(&p);
    let r = both(&p, piped, "list", "POST", "/api/issue-tickets", &h, list, same, &mut out).await;
    let tickets = r.json()["tickets"].clone();
    assert_eq!(tickets.as_array().map(Vec::len), Some(2), "{tickets}");
    let number = tickets[1]["number"].as_str().unwrap().to_string();
    let get = |n: &str| json!({"action": "get", "number": n}).to_string().into_bytes();
    both(&p, piped, "get one", "POST", "/api/issue-tickets", &h, &get(&number.to_lowercase()), same, &mut out).await;
    let other = tickets[0]["number"].as_str().unwrap().to_string();
    both(&p, piped, "get second", "POST", "/api/issue-tickets", &h, &get(&other), same, &mut out).await;
    both(&p, piped, "get missing", "POST", "/api/issue-tickets", &h, &get("TK-00000-00000"), same, &mut out).await;
    both(&p, piped, "bad number", "POST", "/api/issue-tickets", &h, &get("TK-1"), same, &mut out).await;
    both(&p, piped, "number not text", "POST", "/api/issue-tickets", &h, br#"{"action":"get","number":5}"#, same, &mut out).await;
    // The shared store: PHP's.
    std::env::set_var("HASHCOD_STATE_DATABASE_URL", "postgres://x");
    assert!(p.rust(piped, "POST", "/api/issue-tickets", &h, list).await.is_none());
    unset(&["HASHCOD_STATE_DATABASE_URL"]);
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}
