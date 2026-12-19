//! Parity tests of the administrator's dashboard routes against the real PHP app (router.php under `php -S`, through
//! `platform_period::harness::Pair`), with a fake GoTrue admin API that records what each side sends.
//!
//! The admin network is recognised from `X-L8-Render-Cf-Ip` only with `RENDER=true` in the process environment, which
//! other test modules must not see: `admin_g1_parity` runs the `admin_g1parity_*` tests in a child process of this
//! test binary with a clean environment (and `RENDER=true`), one at a time. Skipped without `php`.

use std::collections::HashMap;
use std::process::Command;
use std::sync::{Arc, Mutex};

use hmac::{Hmac, Mac};
use serde_json::json;
use sha2::Sha256;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::super::platform_period::harness::*;
use super::super::Fut;
use crate::core::{gates, Ctx, Step};
use crate::State;

const PEPPER: &str = "test-pepper-for-the-admin-ticket-0123456789";
const ADMIN_IP: &str = "38.196.115.7";
const SERVICE_KEY: &str = "service-key-test";
const KEYPAIR: &str = r#"{"public_key_b64":"cHVi","secret_key_b64":"c2VjcmV0LWtleS1mb3ItdGhlLWdhdGU="}"#;

/* ------------------------------------------------------------ unit tests ------------------------------------------------------------ */

#[test]
fn routes_registered() {
    for p in ["/api/admin/accounts", "/l8/api/admin/user-stats", "/api/admin/opencriptg-gate", "/hashcod-admin", "/hashcod-admin/"] {
        assert!(super::route_for(p).is_some(), "{p}");
    }
    assert!(super::route_for("/api/admin/raas-spend").is_none());
    assert!(super::self_prelude("/hashcod-admin") && !super::self_prelude("/api/admin/accounts"));
}

#[test]
fn pro_days() {
    assert_eq!(super::pro_days(Some(&json!("monthly")), None), Some(30));
    assert_eq!(super::pro_days(Some(&json!("custom")), Some(&json!(12))), Some(12));
    assert_eq!(super::pro_days(Some(&json!("custom")), Some(&json!(12.0))), None);
    assert_eq!(super::pro_days(Some(&json!("custom")), Some(&json!(3651))), None);
    assert_eq!(super::pro_days(Some(&json!(1)), None), None);
}

/* ------------------------------------------------------------ the child process ------------------------------------------------------------ */

fn in_child() -> bool {
    std::env::var("ADMIN_G1_PARITY_CHILD").is_ok()
}

#[test]
fn admin_g1_parity() {
    if !php_available() {
        eprintln!("php not on PATH: the admin dashboard parity tests are skipped");
        return;
    }
    let mut cmd = Command::new(std::env::current_exe().unwrap());
    cmd.args(["admin_g1parity_", "--ignored", "--test-threads=1"]).env("ADMIN_G1_PARITY_CHILD", "1").env("RENDER", "true");
    for v in [
        "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SHARED_CLOUD_URL", "SUPABASE_URL", "DESKCOMM_CRM_URL", "L8_CORS_ORIGINS",
        "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY", "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN", "HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL",
        "L8_GATE_TRACE", "HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER",
        "L8_VAULT_MASTER_KEY", "HASHCOD_REQUIRE_LOGIN", "HASHCOD_EDGE_GATEWAY_SECRET", "HASHCOD_ADDONS_OPEN", "HASHCOD_PUBLIC_ORIGIN", "HASHCOD_TRIAL_DAYS",
        "HASHCOD_AUTH_SUPABASE_URL", "HASHCOD_PQC_ACTION_ENFORCE", "HASHCOD_CACHE_DIR", "HASHCOD_SECURITY_DIR", "HASHCOD_VPN_GATE", "APP_ENV",
    ] {
        cmd.env_remove(v);
    }
    let out = cmd.output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "admin dashboard parity tests failed:\n{text}");
    assert!(text.contains("test result: ok") && !text.contains("running 0 tests"), "{text}");
    eprintln!("{}", text.lines().filter(|l| l.contains("admin_g1parity_") || l.contains("test result")).collect::<Vec<_>>().join("\n"));
}

/* ------------------------------------------------------------ helpers ------------------------------------------------------------ */

/// The pipeline `routes::answer` runs once the body is read.
fn piped<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let Some(route) = crate::routes::route_for(&ctx.path) else { return Step::Php };
        let prelude = if crate::routes::self_prelude(&ctx.path) { Step::Go(()) } else { gates::router_prelude(state, ctx).await };
        match prelude {
            Step::Go(()) => (route.handler)(state, ctx).await,
            Step::Halt(r) => Step::Halt(r),
            Step::Php => Step::Php,
        }
    })
}

type Answers = Arc<Mutex<HashMap<String, (u16, String)>>>;
type Seen = Arc<Mutex<Vec<(String, String, Vec<(String, String)>, Vec<u8>)>>>;

/// A fake GoTrue: answers by method and path (with query), records every request.
struct FakeAuth {
    url: String,
    answers: Answers,
    seen: Seen,
}

impl FakeAuth {
    async fn start() -> FakeAuth {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let answers: Answers = Default::default();
        let seen: Seen = Default::default();
        let (a, s) = (answers.clone(), seen.clone());
        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else { return };
                let (a, s) = (a.clone(), s.clone());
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
                    let headers: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':')).map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string())).collect();
                    let length = headers.iter().find(|(n, _)| n == "content-length").and_then(|(_, v)| v.parse::<usize>().ok()).unwrap_or(0);
                    while body.len() < length {
                        match stream.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => body.extend_from_slice(&buf[..n]),
                        }
                    }
                    let answer = a.lock().unwrap().get(&format!("{method} {target}")).cloned().unwrap_or((404, r#"{"msg":"not found"}"#.into()));
                    s.lock().unwrap().push((method, target, headers, body));
                    let reply = format!("HTTP/1.1 {} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", answer.0, answer.1.len(), answer.1);
                    let _ = stream.write_all(reply.as_bytes()).await;
                    let _ = stream.shutdown().await;
                });
            }
        });
        FakeAuth { url, answers, seen }
    }

    fn answer(&self, key: &str, status: u16, body: &str) {
        self.answers.lock().unwrap().insert(key.into(), (status, body.into()));
    }

    /// What was asked since the last call: method, target and the headers curl and hyper both send.
    fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.seen.lock().unwrap())
            .into_iter()
            .map(|(m, t, h, b)| {
                let pick = |n: &str| h.iter().find(|(k, _)| k == n).map(|(_, v)| v.clone()).unwrap_or_default();
                format!("{m} {t} apikey={} auth={} ct={} accept={} body={}", pick("apikey"), pick("authorization"), pick("content-type"), pick("accept"), String::from_utf8_lossy(&b))
            })
            .collect()
    }
}

fn hmac(key: &[u8], msg: &[u8]) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).unwrap();
    m.update(msg);
    m.finalize().into_bytes().to_vec()
}

/// A ticket as `adminIssueTicket()` makes it.
fn ticket(via: &str, ip: &str, exp_in: i64) -> String {
    use base64::Engine;
    let cred = gates::sha256_hex(b"HASHCOD1:d02c7f85eccb0e8eb63f26bda3bc82fb86a6f6e80b98c2b35ff982e07c215b5b");
    let payload = format!(
        r#"{{"v":1,"ip":"{ip}","net":"38.196.115.0/24","cred":"{cred}","via":"{via}","exp":{},"nonce":"00112233445566778899aabb"}}"#,
        crate::core::auth::now() + exp_in
    );
    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(payload.as_bytes());
    let key = hmac(PEPPER.as_bytes(), b"hashcod|admin-codekey-ticket|v1");
    let sig: String = hmac(&key, encoded.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    format!("{encoded}.{sig}")
}

fn admin_headers(xff: &str, cookie: Option<&str>) -> Vec<(String, String)> {
    let mut h = vec![
        ("Host".to_string(), "hashcodcodespace.dev".to_string()),
        ("X-Forwarded-For".to_string(), xff.to_string()),
        ("Sec-Fetch-Site".to_string(), "same-origin".to_string()),
        ("X-L8-Render-Cf-Ip".to_string(), ADMIN_IP.to_string()),
    ];
    if let Some(c) = cookie {
        h.push(("Cookie".into(), format!("__Host-hashcod_admin_ticket={c}")));
    }
    h
}

fn plus(base: &[(String, String)], extra: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut v = base.to_vec();
    for (k, val) in extra {
        v.retain(|(n, _)| !n.eq_ignore_ascii_case(k));
        v.push((k.to_string(), val.to_string()));
    }
    v
}

/// `generatedAt` comes from the clock of each side.
fn unclock(r: &mut Resp) {
    let text = String::from_utf8_lossy(&r.body).into_owned();
    let mut out = String::new();
    let mut rest = text.as_str();
    while let Some(i) = rest.find("\"generatedAt\":") {
        let (a, b) = rest.split_at(i + 14);
        out.push_str(a);
        out.push('0');
        rest = b.trim_start_matches(|c: char| c.is_ascii_digit());
    }
    out.push_str(rest);
    r.body = out.into_bytes();
}

#[allow(clippy::too_many_arguments)]
async fn check(pair: &Pair, auth: &FakeAuth, case: &str, method: &str, target: &str, headers: &[(String, String)], body: &[u8], out: &mut Vec<String>) {
    auth.take();
    let mut php = pair.php(method, target, &refs(headers), body).await;
    let php_calls = auth.take();
    let rust = pair.rust(piped, method, target, &refs(headers), body).await;
    let rust_calls = auth.take();
    match rust {
        Some(mut r) => {
            if std::env::var_os("ADMIN_TRACE").is_some() {
                eprintln!("[{case}] PHP {} {} | Rust {} {}", php.status, String::from_utf8_lossy(&php.body), r.status, String::from_utf8_lossy(&r.body));
            }
            unclock(&mut php);
            unclock(&mut r);
            if let Err(e) = compare(&php, &r, &pair.secret()) {
                out.push(format!("[{case}] {e}"));
            }
            if php_calls != rust_calls {
                out.push(format!("[{case}] account service calls differ:\nPHP  {php_calls:?}\nRust {rust_calls:?}"));
            }
        }
        None => out.push(format!("[{case}] Rust handed the request to PHP (PHP answered {} {})", php.status, String::from_utf8_lossy(&php.body))),
    }
}

/// A case Rust must hand to PHP (before any call or write).
#[allow(clippy::too_many_arguments)]
async fn to_php(pair: &Pair, auth: &FakeAuth, case: &str, method: &str, target: &str, headers: &[(String, String)], body: &[u8], out: &mut Vec<String>) {
    auth.take();
    let rust = pair.rust(piped, method, target, &refs(headers), body).await;
    let calls = auth.take();
    if let Some(r) = rust {
        out.push(format!("[{case}] Rust answered {} {} where PHP must", r.status, String::from_utf8_lossy(&r.body)));
    }
    if !calls.is_empty() {
        out.push(format!("[{case}] Rust called the account service before handing to PHP: {calls:?}"));
    }
}

const USERS: &str = r#"{"users":[
 {"id":"0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","email":"ana@example.com","created_at":"2026-12-01T10:00:00.123456Z","last_sign_in_at":"2026-12-18T09:00:00Z","email_confirmed_at":"2026-12-01T10:05:00Z",
  "app_metadata":{"provider":"GitHub","hashcod_pro":{"until":9999999999,"plan":"monthly-plan-name-long"},"hashcod_addons":{"psot":{"until":9999999999},"craft":{"until":5},"jupyter":7},
  "hashcod_logins":{"n":3,"t":[[1766000000,"e"],[1766100000,"g"],["x","e"],[5,"z"]]}}},
 {"id":"1b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","email":"bob@example.com","created_at":"2025-01-01T00:00:00+00:00","banned_until":"2099-01-01T00:00:00Z","app_metadata":{}},
 {"id":"BAD","email":"x@example.com","created_at":"2026-12-10T00:00:00Z"},
 {"id":"2b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","deleted_at":"2026-01-01T00:00:00Z","email":"gone@example.com"},
 {"id":"3b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","email":"ñandú/x@example.com","created_at":"2026-12-19T03:00:00-04:00","confirmed_at":"x","last_sign_in_at":"","app_metadata":{"provider":"","hashcod_pro":{"until":9999999999,"plan":"guest"},"hashcod_logins":{"n":1,"t":[[1766150000,"e"]]}}},
 {"id":"4b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","created_at":"2026-10-01T12:00:00Z","app_metadata":"text"}
]}"#;

async fn pair_with(auth: &FakeAuth, extra: &[(&str, &str)]) -> Pair {
    let mut vars: Vec<(&str, &str)> = vec![
        ("L8_AUTH_PEPPER", PEPPER),
        ("RENDER", "true"),
        ("SUPABASE_URL", &auth.url),
        ("HASHCOD_AUTH_SUPABASE_SERVICE_KEY", SERVICE_KEY),
        ("HASHCOD_RENTAL_CODE_SECRET", "rental-secret"),
        ("L8_HIN_CARD_MLDSA87_KEYPAIR_JSON", KEYPAIR),
    ];
    vars.extend_from_slice(extra);
    let pair = Pair::new(&vars).await;
    // hcsEdgeUrl() reads the process environment on both sides.
    std::env::set_var("HASHCOD_SHARED_CLOUD_URL", &pair.edge.url);
    pair
}

/* ------------------------------------------------------------ parity ------------------------------------------------------------ */

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn admin_g1parity_gate_page_and_codes() {
    if !in_child() {
        return;
    }
    let auth = FakeAuth::start().await;
    let pair = pair_with(&auth, &[("HASHCOD_ADMIN_DUAL", "off")]).await;
    let mut out = Vec::new();
    let good = ticket("key", ADMIN_IP, 3600);
    let outside = browser("10.51.0.1");
    let inside = admin_headers("10.51.0.2", Some(&good));

    // OpencriptG gate.
    check(&pair, &auth, "gate outside", "GET", "/api/admin/opencriptg-gate", &outside, b"", &mut out).await;
    check(&pair, &auth, "gate outside document", "GET", "/api/admin/opencriptg-gate", &plus(&outside, &[("Sec-Fetch-Dest", "document")]), b"", &mut out).await;
    check(&pair, &auth, "gate outside POST iframe", "GET", "/api/admin/opencriptg-gate", &plus(&outside, &[("Sec-Fetch-Dest", "iframe"), ("X-Forwarded-Method", "post")]), b"", &mut out).await;
    check(&pair, &auth, "gate admin", "GET", "/api/admin/opencriptg-gate", &inside, b"", &mut out).await;
    check(&pair, &auth, "gate admin other origin", "GET", "/api/admin/opencriptg-gate", &plus(&inside, &[("Origin", "https://evil.example")]), b"", &mut out).await;
    to_php(&pair, &auth, "gate ticket of another address", "GET", "/api/admin/opencriptg-gate", &admin_headers("10.51.0.3", Some(&ticket("key", "38.196.115.8", 3600))), b"", &mut out).await;
    to_php(&pair, &auth, "gate expired ticket", "GET", "/api/admin/opencriptg-gate", &admin_headers("10.51.0.3", Some(&ticket("key", ADMIN_IP, -10))), b"", &mut out).await;
    to_php(&pair, &auth, "gate admin without ticket", "GET", "/api/admin/opencriptg-gate", &admin_headers("10.51.0.4", None), b"", &mut out).await;
    to_php(&pair, &auth, "gate admin forged ticket", "GET", "/api/admin/opencriptg-gate", &admin_headers("10.51.0.4", Some("abc.def")), b"", &mut out).await;

    // The dashboard page.
    check(&pair, &auth, "page outside", "GET", "/hashcod-admin", &outside, b"", &mut out).await;
    check(&pair, &auth, "page admin", "GET", "/hashcod-admin/", &inside, b"", &mut out).await;
    check(&pair, &auth, "page admin l8", "GET", "/l8/hashcod-admin", &inside, b"", &mut out).await;

    // adminRequire refusals.
    check(&pair, &auth, "codes outside", "GET", "/api/admin/rental-codes", &outside, b"", &mut out).await;
    check(&pair, &auth, "codes other origin", "GET", "/api/admin/rental-codes", &plus(&inside, &[("Origin", "https://evil.example")]), b"", &mut out).await;
    check(&pair, &auth, "codes not same-origin fetch", "GET", "/api/admin/rental-codes", &plus(&inside, &[("Sec-Fetch-Site", "cross-site")]), b"", &mut out).await;

    // Codes.
    check(&pair, &auth, "rental codes", "GET", "/api/admin/rental-codes", &inside, b"", &mut out).await;
    check(&pair, &auth, "factory gate", "GET", "/api/admin/factory-gate", &inside, b"", &mut out).await;
    to_php(&pair, &auth, "rental codes POST", "POST", "/api/admin/rental-codes", &plus(&inside, &[("Origin", "https://hashcodcodespace.dev")]), b"{}", &mut out).await;
    drop(pair);
    // Without the HIN keypair PHP generates one.
    let pair = Pair::new(&[("L8_AUTH_PEPPER", PEPPER), ("RENDER", "true"), ("HASHCOD_ADMIN_DUAL", "off")]).await;
    to_php(&pair, &auth, "factory gate without keypair", "GET", "/api/admin/factory-gate", &inside, b"", &mut out).await;
    drop(pair);
    // Dual entry not switched off: the passkey count is in a database that does not exist yet.
    let pair = Pair::new(&[("L8_AUTH_PEPPER", PEPPER), ("RENDER", "true"), ("HASHCOD_RENTAL_CODE_SECRET", "x")]).await;
    to_php(&pair, &auth, "dual entry undecided", "GET", "/api/admin/rental-codes", &inside, b"", &mut out).await;
    check(&pair, &auth, "dual entry undecided, outside", "GET", "/api/admin/rental-codes", &outside, b"", &mut out).await;
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn admin_g1parity_accounts() {
    if !in_child() {
        return;
    }
    let auth = FakeAuth::start().await;
    auth.answer("GET /auth/v1/admin/users?page=1&per_page=200", 200, USERS);
    let pair = pair_with(&auth, &[("HASHCOD_ADMIN_DUAL", "off")]).await;
    let mut out = Vec::new();
    let good = ticket("codekey", ADMIN_IP, 3600);
    let inside = admin_headers("10.52.0.2", Some(&good));
    let post = plus(&inside, &[("Origin", "https://hashcodcodespace.dev"), ("Content-Type", "application/json")]);

    check(&pair, &auth, "accounts outside", "GET", "/api/admin/accounts", &browser("10.52.0.1"), b"", &mut out).await;
    check(&pair, &auth, "accounts", "GET", "/api/admin/accounts", &inside, b"", &mut out).await;
    check(&pair, &auth, "sessions", "GET", "/api/admin/sessions", &inside, b"", &mut out).await;
    check(&pair, &auth, "user stats", "GET", "/api/admin/user-stats", &inside, b"", &mut out).await;
    let (pc, rc) = (cache_files(&pair.php_app), cache_files(&pair.rust_app));
    if pc.len() != 1 || rc.len() != 1 || pc[0].0 != rc[0].0 {
        out.push(format!("[stats cache] files differ: {:?} vs {:?}", pc.iter().map(|f| &f.0).collect::<Vec<_>>(), rc.iter().map(|f| &f.0).collect::<Vec<_>>()));
    }
    // From the cache now: the account service is not asked again.
    check(&pair, &auth, "user stats cached", "GET", "/api/admin/user-stats", &inside, b"", &mut out).await;
    check(&pair, &auth, "accounts POST", "POST", "/api/admin/accounts", &post, b"{}", &mut out).await;
    check(&pair, &auth, "delete GET", "GET", "/api/admin/account-delete", &inside, b"", &mut out).await;
    for (case, body) in [("delete not json", &b"nope"[..]), ("delete list", b"[]"), ("delete bad id", br#"{"id":"x","email":"a@b.c"}"#), ("delete too large", &[b' '; 5000][..])] {
        check(&pair, &auth, case, "POST", "/api/admin/account-delete", &post, body, &mut out).await;
    }
    to_php(&pair, &auth, "delete valid", "POST", "/api/admin/account-delete", &post, br#"{"id":"0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","email":"ana@example.com"}"#, &mut out).await;
    for (case, path, body) in [
        ("pro not json", "/api/admin/pro-grant", &b"x"[..]),
        ("pro bad plan", "/api/admin/pro-grant", br#"{"id":"0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","plan":"weekly"}"#),
        ("pro custom float", "/api/admin/pro-grant", br#"{"id":"0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","plan":"custom","days":3.0}"#),
        ("pro bad id", "/api/admin/pro-grant", br#"{"id":"nope","plan":"yearly"}"#),
        ("revoke bad id", "/api/admin/pro-revoke", br#"{"email":"a@b.c"}"#),
        ("addon unknown", "/api/admin/addon-grant", br#"{"id":"0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","addon":"nada"}"#),
        ("addon bad days", "/api/admin/addon-grant", br#"{"id":"0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","addon":"psot","days":0}"#),
        ("addon bad id", "/api/admin/addon-grant", br#"{"id":"x","addon":"craft","days":null}"#),
        ("addon revoke unknown", "/api/admin/addon-revoke", br#"{"id":"0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","addon":5}"#),
    ] {
        check(&pair, &auth, case, "POST", path, &post, body, &mut out).await;
    }
    to_php(&pair, &auth, "pro valid", "POST", "/api/admin/pro-grant", &post, br#"{"id":"0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","email":"ana@example.com","plan":"monthly"}"#, &mut out).await;
    to_php(&pair, &auth, "addon valid", "POST", "/api/admin/addon-revoke", &post, br#"{"id":"0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","email":"ana@example.com","addon":"psot"}"#, &mut out).await;
    to_php(&pair, &auth, "pro GET", "GET", "/api/admin/pro-grant", &inside, b"", &mut out).await;
    to_php(&pair, &auth, "sessions POST", "POST", "/api/admin/sessions", &post, b"{}", &mut out).await;

    // The account service answers badly.
    auth.answer("GET /auth/v1/admin/users?page=1&per_page=200", 500, r#"{"msg":"boom"}"#);
    check(&pair, &auth, "accounts unavailable", "GET", "/api/admin/accounts", &inside, b"", &mut out).await;
    check(&pair, &auth, "sessions unavailable", "GET", "/api/admin/sessions", &inside, b"", &mut out).await;
    auth.answer("GET /auth/v1/admin/users?page=1&per_page=200", 200, r#"{"users":"none"}"#);
    check(&pair, &auth, "accounts not a list", "GET", "/api/admin/accounts", &inside, b"", &mut out).await;
    drop(pair);

    // Without a service key nothing is asked.
    let pair = Pair::new(&[("L8_AUTH_PEPPER", PEPPER), ("RENDER", "true"), ("HASHCOD_ADMIN_DUAL", "off"), ("SUPABASE_URL", &auth.url)]).await;
    check(&pair, &auth, "accounts no key", "GET", "/api/admin/accounts", &inside, b"", &mut out).await;
    check(&pair, &auth, "stats no key", "GET", "/api/admin/user-stats", &inside, b"", &mut out).await;
    check(&pair, &auth, "pro no key", "POST", "/api/admin/pro-revoke", &post, br#"{"id":"0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b","email":"a@b.c"}"#, &mut out).await;
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}

fn cache_files(app: &std::path::Path) -> Vec<(String, Vec<u8>)> {
    fn walk(d: &std::path::Path, out: &mut Vec<(String, Vec<u8>)>) {
        for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(&p, out);
            } else if p.extension().is_some_and(|x| x == "json") {
                out.push((p.file_name().unwrap().to_string_lossy().into_owned(), std::fs::read(&p).unwrap_or_default()));
            }
        }
    }
    let mut out = Vec::new();
    walk(&app.join("data_storage/cache/shards"), &mut out);
    out.retain(|(_, body)| String::from_utf8_lossy(body).contains("admin_user_stats_v1_"));
    out
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn admin_g1parity_ai_and_files() {
    if !in_child() {
        return;
    }
    let auth = FakeAuth::start().await;
    let pair = pair_with(&auth, &[("HASHCOD_ADMIN_DUAL", "off")]).await;
    let mut out = Vec::new();
    let good = ticket("dual", ADMIN_IP, 3600);
    let inside = admin_headers("10.53.0.2", Some(&good));
    let post = plus(&inside, &[("Origin", "https://hashcodcodespace.dev"), ("Content-Type", "application/json")]);
    let store = json!([
        {"email": "a@example.com", "agent": "A/1", "task": "ñ", "plan": "yearly", "reference": "", "contact": "", "id": "aaaaaaaaaaaaaaaa", "secretHash": "h1", "status": "pending", "createdAt": 1766000000, "decidedAt": 0, "note": ""},
        {"email": "b@example.com", "agent": "B", "task": "t", "plan": "monthly", "id": "bbbbbbbbbbbbbbbb", "secretHash": "h2", "status": "rejected", "createdAt": 1766100000, "decidedAt": 1766100100, "note": "no"},
        {"email": "c@example.com", "id": "cccccccccccccccc", "status": "pending"},
        "junk"
    ]);
    pair.put("data_storage/security/ai-requests.json", store.to_string().as_bytes());
    check(&pair, &auth, "ai list", "GET", "/api/admin/ai-requests", &inside, b"", &mut out).await;
    check(&pair, &auth, "ai list POST", "POST", "/api/admin/ai-requests", &post, b"{}", &mut out).await;
    for (case, body) in [
        ("decide not json", &b"x"[..]),
        ("decide bad decision", br#"{"id":"aaaaaaaaaaaaaaaa","decision":"maybe"}"#),
        ("decide unknown", br#"{"id":"zzzzzzzzzzzzzzzz","decision":"reject"}"#),
        ("decide decided", br#"{"id":"bbbbbbbbbbbbbbbb","decision":"approve"}"#),
        ("decide bad plan", br#"{"id":"aaaaaaaaaaaaaaaa","decision":"approve","plan":"weekly"}"#),
        ("decide custom no days", br#"{"id":"cccccccccccccccc","decision":"approve","plan":"custom"}"#),
    ] {
        check(&pair, &auth, case, "POST", "/api/admin/ai-request-decide", &post, body, &mut out).await;
    }
    to_php(&pair, &auth, "decide reject", "POST", "/api/admin/ai-request-decide", &post, br#"{"id":"aaaaaaaaaaaaaaaa","decision":"reject","note":"x"}"#, &mut out).await;
    to_php(&pair, &auth, "decide approve", "POST", "/api/admin/ai-request-decide", &post, br#"{"id":"cccccccccccccccc","decision":"approve","plan":""}"#, &mut out).await;
    let (p, r) = pair.files("security");
    let pick = |v: &Vec<(String, Vec<u8>)>| v.iter().find(|(n, _)| n == "ai-requests.json").map(|(_, b)| b.clone());
    if pick(&p) != pick(&r) {
        out.push("[ai store] differs".into());
    }

    // Uploaded documents.
    check(&pair, &auth, "files POST", "POST", "/api/admin/uploaded-files", &post, b"{}", &mut out).await;
    check(&pair, &auth, "file POST", "POST", "/api/admin/uploaded-file?id=fv_abcdefgh", &post, b"{}", &mut out).await;
    check(&pair, &auth, "file bad id", "GET", "/api/admin/uploaded-file?id=nope", &inside, b"", &mut out).await;
    check(&pair, &auth, "file no id", "GET", "/api/admin/uploaded-file", &inside, b"", &mut out).await;
    check(&pair, &auth, "file no storage key", "GET", "/api/admin/uploaded-file?id=fv_abcdefgh&mode=inline", &inside, b"", &mut out).await;
    pair.edge.answer("files.list", 500, r#"{"ok":false}"#);
    check(&pair, &auth, "files list unavailable", "GET", "/api/admin/uploaded-files", &inside, b"", &mut out).await;
    pair.edge.answer(
        "files.list",
        200,
        r#"{"ok":true,"files":[{"id":"fv_abcdefgh1","name":"Informe (v2).PDF","type":"application/octet-stream","size":10,"uploadedAt":"2026-12-01"},
           {"id":"fv_abcdefgh2","name":"code.rs","type":"text/x-rust","size":"7"},{"id":"fv_abcdefgh3","name":"foto","type":"image/png"},
           {"id":5},"junk",{"id":"fv_abcdefgh4","name":"grande.txt","size":6000000}]}"#,
    );
    // The uploader's details of one file, encrypted as hucEncrypt() does.
    let secret = match crate::core::file_code::secret(&pair.state.env) {
        Step::Go(s) => s,
        _ => panic!("access secret"),
    };
    let blob = huc_blob(&secret, r#"{"name":"Ana Pérez","email":"ana@example.com","phone":"+1 809 555 0101","at":1766000000}"#);
    pair.put(&format!("data_storage/security/uploader-contacts/file/{}", gates::sha256_hex(b"fv_abcdefgh2")), blob.as_bytes());
    pair.put(&format!("data_storage/security/uploader-contacts/file/{}", gates::sha256_hex(b"fv_abcdefgh3")), b"v1.not-base64!");
    pair.edge.take();
    check(&pair, &auth, "files list", "GET", "/api/admin/uploaded-files", &inside, b"", &mut out).await;
    let calls = pair.edge.take();
    let shape = |c: &EdgeCall| {
        let pick = |n: &str| c.headers.iter().find(|(h, _)| h == n).map(|(_, v)| v.clone());
        (c.action.clone(), c.method.clone(), pick("accept"), pick("x-client-route"), pick("x-forwarded-for"), pick("x-hashcod-gateway"))
    };
    if calls.len() != 2 || shape(&calls[0]) != shape(&calls[1]) {
        out.push(format!("[files list] edge calls differ: {:?}", calls.iter().map(shape).collect::<Vec<_>>()));
    }
    check(&pair, &auth, "file not listed", "GET", "/api/admin/uploaded-file?id=fv_zzzzzzzzz", &inside, b"", &mut out).await;
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}

fn huc_blob(secret: &[u8; 32], json: &str) -> String {
    use aes_gcm::aead::{Aead, KeyInit};
    use base64::Engine;
    let key = hmac(secret, b"hashcod-uploader-contact-v1");
    let cipher = aes_gcm::Aes256Gcm::new_from_slice(&key).unwrap();
    let iv = [7u8; 12];
    let sealed = cipher.encrypt(aes_gcm::Nonce::from_slice(&iv), json.as_bytes()).unwrap();
    let (ct, tag) = sealed.split_at(sealed.len() - 16);
    let mut raw = iv.to_vec();
    raw.extend_from_slice(tag);
    raw.extend_from_slice(ct);
    format!("v1.{}", base64::engine::general_purpose::STANDARD.encode(raw))
}

/// A constancia database as `constanciaDb()` and `adminPasskeyDb()` leave it, with `passkeys` enrolled passkeys.
fn constancia_db(app: &std::path::Path, passkeys: usize) {
    let dir = app.join("data_storage/constancia");
    std::fs::create_dir_all(&dir).unwrap();
    let conn = rusqlite::Connection::open(dir.join("constancias.sqlite")).unwrap();
    conn.query_row("PRAGMA journal_mode=WAL", [], |_| Ok(())).unwrap();
    conn.execute_batch(
        "CREATE TABLE counters (year INTEGER PRIMARY KEY, last INTEGER NOT NULL);
         CREATE TABLE constancias (number TEXT PRIMARY KEY);
         CREATE TABLE ledger (seq INTEGER PRIMARY KEY AUTOINCREMENT, entry_json TEXT NOT NULL, prev_hash TEXT NOT NULL, entry_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
         CREATE TABLE unlock_attempts (ip_hash TEXT NOT NULL, at INTEGER NOT NULL);
         CREATE TRIGGER ledger_no_update BEFORE UPDATE ON ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
         CREATE TRIGGER ledger_no_delete BEFORE DELETE ON ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
         INSERT INTO ledger (entry_json, prev_hash, entry_hash, created_at) VALUES ('{}', '0', '1', 1);
         CREATE TABLE admin_passkeys (id TEXT PRIMARY KEY, public_key_pem TEXT NOT NULL, sign_count BIGINT NOT NULL DEFAULT 0, label TEXT NOT NULL, created_at BIGINT NOT NULL, last_used_at BIGINT NOT NULL DEFAULT 0);
         CREATE TABLE admin_nonces (nonce TEXT PRIMARY KEY, expires_at BIGINT NOT NULL);
         CREATE TABLE admin_audit (seq BIGINT PRIMARY KEY, at BIGINT NOT NULL, event TEXT NOT NULL, data TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, mac TEXT NOT NULL);",
    )
    .unwrap();
    for i in 0..passkeys {
        conn.execute("INSERT INTO admin_passkeys (id, public_key_pem, label, created_at) VALUES (?1, 'pem', 'Llave', 1)", [format!("key{i}")]).unwrap();
    }
}

/// `data_storage/security/admin-dual.json` with its clock value masked.
fn dual_note(app: &std::path::Path) -> Option<String> {
    let raw = std::fs::read_to_string(app.join("data_storage/security/admin-dual.json")).ok()?;
    Some(raw.chars().map(|c| if c.is_ascii_digit() { '#' } else { c }).collect())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn admin_g1parity_dual_entry() {
    if !in_child() {
        return;
    }
    let auth = FakeAuth::start().await;
    let mut out = Vec::new();
    for passkeys in [0usize, 2] {
        let pair = pair_with(&auth, &[]).await;
        constancia_db(&pair.php_app, passkeys);
        constancia_db(&pair.rust_app, passkeys);
        let key = admin_headers("10.54.0.2", Some(&ticket("key", ADMIN_IP, 3600)));
        let dual = admin_headers("10.54.0.3", Some(&ticket("dual", ADMIN_IP, 3600)));
        let post = plus(&dual, &[("Origin", "https://hashcodcodespace.dev"), ("Content-Type", "application/json")]);
        if passkeys == 0 {
            check(&pair, &auth, "not armed, key ticket", "GET", "/api/admin/rental-codes", &key, b"", &mut out).await;
            check(&pair, &auth, "not armed, action", "POST", "/api/admin/pro-grant", &post, br#"{"id":"x","plan":"monthly"}"#, &mut out).await;
        } else {
            to_php(&pair, &auth, "armed, key ticket", "GET", "/api/admin/rental-codes", &key, b"", &mut out).await;
            check(&pair, &auth, "armed, dual ticket", "GET", "/api/admin/rental-codes", &dual, b"", &mut out).await;
            check(&pair, &auth, "armed, gate", "GET", "/api/admin/opencriptg-gate", &dual, b"", &mut out).await;
            check(&pair, &auth, "armed, action without JSON", "POST", "/api/admin/pro-grant", &post, b"x", &mut out).await;
            to_php(&pair, &auth, "armed, action", "POST", "/api/admin/pro-grant", &post, br#"{"id":"x","plan":"monthly"}"#, &mut out).await;
        }
        let (p, r) = (dual_note(&pair.php_app), dual_note(&pair.rust_app));
        if p.is_none() || p != r {
            out.push(format!("[{passkeys} passkeys] admin-dual.json: {p:?} vs {r:?}"));
        }
    }
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}
