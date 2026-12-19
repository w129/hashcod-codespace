//! Parity of the actions that call the account service (GoTrue) and Turnstile: both sides talk to the same fake
//! GoTrue, and their calls are compared as well as their answers, cookies and files.

use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::super::super::platform_period::harness::*;
use super::super::fake::{shape, Call, Fake};
use super::super::{handle, PATH};
use crate::seal::Secret;

fn post(ip: &str, cookie: Option<String>) -> Vec<(String, String)> {
    let mut v = browser(ip);
    v.push(("Origin".into(), format!("http://{HOST}")));
    v.push(("Content-Type".into(), "application/json".into()));
    if let Some(c) = cookie {
        v.push(("Cookie".into(), c));
    }
    v
}

/// Clock-derived numbers inside sealed cookies read 0, so the harness compares the rest exactly.
const COOKIE_CLOCK: &[&str] = &["exp", "guestUntil", "until"];

fn steady(r: &Resp, secret: &Secret) -> Resp {
    let headers = r
        .headers
        .iter()
        .map(|(n, v)| {
            if n != "set-cookie" {
                return (n.clone(), v.clone());
            }
            let (first, rest) = v.split_once("; ").map(|(a, b)| (a, format!("; {b}"))).unwrap_or((v.as_str(), String::new()));
            let Some((name, raw)) = first.split_once('=') else { return (n.clone(), v.clone()) };
            let Some(mut payload) = secret.open(&crate::core::url_decode(raw)) else { return (n.clone(), v.clone()) };
            if let Some(m) = payload.as_object_mut() {
                for k in COOKIE_CLOCK {
                    if m.get(*k).is_some_and(Value::is_i64) {
                        m.insert((*k).into(), json!(0));
                    }
                }
            }
            (n.clone(), format!("{name}={}{rest}", crate::core::auth::raw_url_encode(&secret.seal(&payload))))
        })
        .collect();
    Resp { status: r.status, headers, body: r.body.clone() }
}

/// Both sides, the same request; answers and the fake service's calls compared.
#[allow(clippy::too_many_arguments)]
async fn both(pair: &Pair, fake: &Fake, case: &str, headers: &[(String, String)], body: &str, masks: &[&str], out: &mut Vec<String>) -> (Resp, Resp, Vec<Call>) {
    both_from(pair, fake, case, headers, body, masks, out, &|| {}).await
}

/// `both`, with `reset` run before each side (a fake account both sides must find in the same state).
#[allow(clippy::too_many_arguments)]
async fn both_from(pair: &Pair, fake: &Fake, case: &str, headers: &[(String, String)], body: &str, masks: &[&str], out: &mut Vec<String>, reset: &(dyn Fn() + Sync)) -> (Resp, Resp, Vec<Call>) {
    fake.take();
    reset();
    let php = pair.php("POST", PATH, &refs(headers), body.as_bytes()).await;
    let php_calls = fake.take();
    reset();
    let Some(rust) = pair.rust(handle, "POST", PATH, &refs(headers), body.as_bytes()).await else {
        out.push(format!("[{case}] Rust handed the request to PHP (PHP answered {} {})", php.status, String::from_utf8_lossy(&php.body)));
        return (php, Resp { status: 0, headers: vec![], body: vec![] }, php_calls);
    };
    let rust_calls = fake.take();
    let (p, r): (Vec<String>, Vec<String>) = (php_calls.iter().map(|c| shape(c, masks)).collect(), rust_calls.iter().map(|c| shape(c, masks)).collect());
    if p != r {
        out.push(format!("[{case}] service calls differ:\nPHP  {p:#?}\nRust {r:#?}"));
    }
    let secret = pair.secret();
    if let Err(e) = compare(&steady(&php, &secret), &steady(&rust, &secret), &secret) {
        out.push(format!("[{case}] {e}"));
    }
    (php, rust, rust_calls)
}

fn session_user(extra_meta: Value) -> Value {
    let mut meta = json!({"provider": "email", "providers": ["email"]});
    if let (Some(m), Some(e)) = (meta.as_object_mut(), extra_meta.as_object()) {
        m.extend(e.clone());
    }
    json!({"id": UID, "email": "ana@example.com", "created_at": "2026-01-02T03:04:05.123456Z", "app_metadata": meta})
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_login() {
    let Some(guard) = quiet_env().await else { return };
    let fake = Fake::start().await;
    fake.on(|c| {
        let pw = c.json().get("password").and_then(Value::as_str).unwrap_or("").to_string();
        let user = session_user(json!({}));
        match pw.as_str() {
            "good-pass-1" => (200, json!({"access_token": "at", "refresh_token": "rt", "user": user}).to_string()),
            "rental-pass" => (200, json!({"access_token": "at", "user": session_user(json!({"hashcod_epoch": 4, "hashcod_rental": {"plan": "15h", "hours": 15, "startedAt": 10, "expiresAt": 9_999_999_999i64}}))}).to_string()),
            "bad-pass-1" => (400, r#"{"code":400,"error_code":"invalid_credentials","msg":"Invalid login credentials"}"#.into()),
            "rate-pass-1" => (429, r#"{"msg":"slow down"}"#.into()),
            "over-pass-1" => (400, r#"{"error_code":"over_request_rate_limit"}"#.into()),
            "confirm-pass" => (400, r#"{"error_code":"email_not_confirmed"}"#.into()),
            "weak-pass-1" => (422, r#"{"error_code":"weak_password"}"#.into()),
            "down-pass-1" => (502, "bad gateway".into()),
            "nosession-1" => (200, json!({"user": user}).to_string()),
            "notjson-111" => (200, "[1,".into()),
            _ => (500, "{}".into()),
        }
    });
    let pair = Pair::new(&[("HASHCOD_AUTH_SUPABASE_URL", &format!("{}/", fake.url)), ("HASHCOD_AUTH_SUPABASE_KEY", "anon-key")]).await;
    let secret = pair.secret();
    let consent = consent_cookie(&secret, &policy_version());
    let mut out = Vec::new();
    for (i, pw) in ["good-pass-1", "rental-pass", "bad-pass-1", "rate-pass-1", "over-pass-1", "confirm-pass", "weak-pass-1", "down-pass-1", "nosession-1", "notjson-111"].iter().enumerate() {
        let body = json!({"action": "login", "email": " Ana@Example.COM ", "password": pw}).to_string();
        let (_, rust, calls) = both(&pair, &fake, pw, &post(&format!("10.34.0.{}", i + 1), Some(consent.clone())), &body, &[], &mut out).await;
        assert_eq!(calls.len(), 1, "{pw}: one GoTrue call");
        assert_eq!(calls[0].target, "/auth/v1/token?grant_type=password");
        if *pw == "good-pass-1" {
            let token = rust.cookie("hashcod_auth_v1").expect("a session");
            let p = secret.open(&token).unwrap();
            let now = crate::core::auth::now();
            assert!((p["exp"].as_i64().unwrap() - (now + 7 * 86400)).abs() <= 3);
            assert_eq!(p["email"], "ana@example.com");
        }
    }
    let (php_files, rust_files) = pair.files("platform-session-alert");
    assert_eq!(php_files.iter().map(|f| &f.0).collect::<Vec<_>>(), rust_files.iter().map(|f| &f.0).collect::<Vec<_>>());
    assert_eq!(rust_files.len(), 1);
    // The limit (15 per 10 minutes) is counted before the account service.
    for n in 0..16 {
        both(&pair, &fake, &format!("limit {n}"), &post("10.34.1.1", Some(consent.clone())), &json!({"action": "login", "email": "ana@example.com", "password": "bad-pass-1"}).to_string(), &[], &mut out).await;
    }
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_login_unreachable_and_turnstile() {
    let Some(guard) = quiet_env().await else { return };
    let fake = Fake::start().await;
    fake.on(|_| (200, json!({"access_token": "at", "user": session_user(json!({}))}).to_string()));
    let pair = Pair::new(&[
        ("HASHCOD_AUTH_SUPABASE_URL", &fake.url),
        ("HASHCOD_AUTH_SUPABASE_KEY", "anon-key"),
        ("CF_TURNSTILE_SITE_KEY", "site"),
        ("CF_TURNSTILE_SECRET_KEY", "sec"),
    ])
    .await;
    let consent = consent_cookie(&pair.secret(), &policy_version());
    let mut out = Vec::new();
    for (i, extra) in [
        json!({}),
        json!({"turnstileToken": ""}),
        json!({"turnstileToken": "2x00000000000000000000AB"}),
        json!({"turnstileToken": "3x00000000000000000000FF"}),
        json!({"cf_turnstile_response": "3x00000000000000000000FF"}),
        json!({"turnstileToken": "1x00000000000000000000AA"}),
        json!({"cf_turnstile_response": "cf_test_pass_token"}),
        json!({"turnstileToken": null, "cf_turnstile_response": "1x00000000000000000000AA"}),
        json!({"turnstileToken": false}),
    ]
    .iter()
    .enumerate()
    {
        let mut body = json!({"action": "login", "email": "ana@example.com", "password": "12345678"});
        body.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        both(&pair, &fake, &format!("turnstile {extra}"), &post(&format!("10.34.2.{}", i + 1), Some(consent.clone())), &body.to_string(), &[], &mut out).await;
    }
    guard.finish(out);

    let Some(guard) = quiet_env().await else { return };
    // Nothing listens there.
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let pair = Pair::new(&[("HASHCOD_AUTH_SUPABASE_URL", &format!("http://127.0.0.1:{port}")), ("SUPABASE_ANON_KEY", "anon-key")]).await;
    let consent = consent_cookie(&pair.secret(), &policy_version());
    let mut out = Vec::new();
    both(&pair, &fake, "unreachable", &post("10.34.3.1", Some(consent)), r#"{"action":"login","email":"ana@example.com","password":"12345678"}"#, &[], &mut out).await;
    guard.finish(out);
}

/// A GoTrue admin API with one account, kept between calls.
fn admin_api(fake: &Fake, user: Arc<Mutex<Value>>, fail: Arc<Mutex<Option<(String, u16)>>>) {
    fake.on(move |c| {
        if let Some((what, status)) = fail.lock().unwrap().clone() {
            if c.method == what || c.target.ends_with(&what) {
                return (status, r#"{"msg":"failed"}"#.into());
            }
        }
        let path = c.target.as_str();
        match (c.method.as_str(), path) {
            ("POST", "/auth/v1/admin/users") => {
                let body = c.json();
                let mut u = json!({"id": UID, "email": body["email"], "created_at": "2026-12-19T00:00:00Z", "app_metadata": body["app_metadata"]});
                u["app_metadata"]["provider"] = json!("email");
                *user.lock().unwrap() = u.clone();
                (200, u.to_string())
            }
            ("GET", p) if p == format!("/auth/v1/admin/users/{UID}") => (200, user.lock().unwrap().to_string()),
            ("PUT", p) if p == format!("/auth/v1/admin/users/{UID}") => {
                let mut u = user.lock().unwrap();
                u["app_metadata"] = c.json()["app_metadata"].clone();
                (200, u.to_string())
            }
            _ => (404, r#"{"msg":"not found"}"#.into()),
        }
    });
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_guest_entry() {
    let Some(guard) = quiet_env().await else { return };
    let fake = Fake::start().await;
    let user = Arc::new(Mutex::new(Value::Null));
    let fail = Arc::new(Mutex::new(None));
    admin_api(&fake, user.clone(), fail.clone());
    let pair = Pair::new(&[("HASHCOD_AUTH_SUPABASE_URL", &fake.url), ("SUPABASE_SECRET_KEY", "service-key")]).await;
    let secret = pair.secret();
    let consent = consent_cookie(&secret, &policy_version());
    let mut out = Vec::new();
    let masks = ["email", "password"];

    // A new guest account: created, then the browser's policy acceptance is written into it.
    let (_, rust, calls) = both(&pair, &fake, "new guest", &post("10.34.4.1", Some(consent.clone())), r#"{"action":"guest"}"#, &masks, &mut out).await;
    assert_eq!(calls.iter().map(|c| c.method.as_str()).collect::<Vec<_>>(), ["POST", "GET", "PUT"]);
    let sha = crate::core::policy_text::policies_sha256(&pair.rust_app).unwrap();
    assert_eq!(calls[2].json()["app_metadata"]["hashcod_policy_consent"]["policySha256"], json!(sha));
    let pass = rust.cookie("hashcod_guest_account_pass_v1").expect("a pass cookie");
    assert!(rust.cookie("hashcod_auth_v1").is_some());

    // The pass resumes the same account; it already holds the acceptance, so nothing is written.
    let with_pass = format!("{consent}; hashcod_guest_account_pass_v1={}", crate::core::auth::raw_url_encode(&pass));
    let (_, _, calls) = both(&pair, &fake, "pass, accepted account", &post("10.34.4.2", Some(with_pass.clone())), r#"{"action":"guest"}"#, &masks, &mut out).await;
    assert_eq!(calls.iter().map(|c| c.method.as_str()).collect::<Vec<_>>(), ["GET"]);

    // The account's window no longer matches the pass.
    let saved = user.lock().unwrap().clone();
    user.lock().unwrap()["app_metadata"]["hashcod_guest"]["until"] = json!(1);
    both(&pair, &fake, "pass, account changed", &post("10.34.4.3", Some(with_pass.clone())), r#"{"action":"guest"}"#, &masks, &mut out).await;
    *user.lock().unwrap() = saved.clone();
    user.lock().unwrap()["banned_until"] = json!("2099-01-01T00:00:00Z");
    both(&pair, &fake, "pass, account banned", &post("10.34.4.3", Some(with_pass.clone())), r#"{"action":"guest"}"#, &masks, &mut out).await;
    *user.lock().unwrap() = saved;
    *fail.lock().unwrap() = Some(("GET".into(), 404));
    both(&pair, &fake, "pass, account gone", &post("10.34.4.3", Some(with_pass)), r#"{"action":"guest"}"#, &masks, &mut out).await;
    *fail.lock().unwrap() = Some(("POST".into(), 500));
    both(&pair, &fake, "new guest, service fails", &post("10.34.4.4", Some(consent.clone())), r#"{"action":"guest"}"#, &masks, &mut out).await;
    *fail.lock().unwrap() = None;
    // Three new guest accounts a day per network.
    for n in 0..3 {
        both(&pair, &fake, &format!("new guest {n}"), &post("10.34.4.5", Some(consent.clone())), r#"{"action":"guest"}"#, &masks, &mut out).await;
    }
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_confirm_recovery() {
    let Some(guard) = quiet_env().await else { return };
    let fake = Fake::start().await;
    let initial = session_user(json!({"hashcod_logins": {"n": 2, "t": [[1_700_000_000, "e"], [1, "x"], {"0": 5, "1": "g"}]}, "7": "seven"}));
    let user = Arc::new(Mutex::new(initial.clone()));
    let fail = Arc::new(Mutex::new(None));
    admin_api(&fake, user.clone(), fail.clone());
    let pair = Pair::new(&[("HASHCOD_AUTH_SUPABASE_URL", &fake.url), ("HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "service-key")]).await;
    let secret = pair.secret();
    let consent = consent_cookie(&secret, &policy_version());
    let now = crate::core::auth::now();
    let pending = |mode: &str, extra: &[(&str, Value)]| {
        let mut p = json!({"kind": "auth-pending-v1", "host": HOST, "mode": mode, "uid": UID, "email": "ana@example.com", "ca": 1_767_323_045, "ep": 3,
            "record": {"v": 1, "nonce": "bm9uY2U", "issued": 1_797_000_000, "sig_sha256": "ab".repeat(32)}, "exp": now + 900});
        for (k, v) in extra {
            p[*k] = v.clone();
        }
        format!("{consent}; hashcod_auth_pending_v1={}", crate::core::auth::raw_url_encode(&secret.seal(&p)))
    };
    let mut out = Vec::new();
    let body = r#"{"action":"confirm-recovery"}"#;
    let u2 = user.clone();
    let reset = move || *u2.lock().unwrap() = initial.clone();
    let (_, rust, calls) = both_from(&pair, &fake, "session", &post("10.34.5.1", Some(pending("session", &[]))), body, &[], &mut out, &reset).await;
    assert_eq!(calls.iter().map(|c| c.method.as_str()).collect::<Vec<_>>(), ["GET", "PUT", "GET", "PUT"]);
    assert!(rust.cookie("hashcod_auth_v1").is_some());
    both_from(&pair, &fake, "rotate", &post("10.34.5.2", Some(pending("rotate", &[]))), body, &[], &mut out, &reset).await;
    both_from(&pair, &fake, "string casts", &post("10.34.5.3", Some(pending("session", &[("ca", json!("12")), ("ep", json!(true)), ("email", json!(7))]))), body, &[], &mut out, &reset).await;
    both_from(&pair, &fake, "expired", &post("10.34.5.4", Some(pending("session", &[("exp", json!(now - 1))]))), body, &[], &mut out, &reset).await;
    both_from(&pair, &fake, "bad mode", &post("10.34.5.4", Some(pending("other", &[]))), body, &[], &mut out, &reset).await;
    both_from(&pair, &fake, "bad record", &post("10.34.5.4", Some(pending("session", &[("record", json!({"v": 1.0, "nonce": "n", "issued": 1, "sig_sha256": "s"}))]))), body, &[], &mut out, &reset).await;
    *fail.lock().unwrap() = Some(("PUT".into(), 500));
    both_from(&pair, &fake, "write fails", &post("10.34.5.5", Some(pending("session", &[]))), body, &[], &mut out, &reset).await;
    *fail.lock().unwrap() = Some(("GET".into(), 404));
    both_from(&pair, &fake, "account gone", &post("10.34.5.5", Some(pending("session", &[]))), body, &[], &mut out, &reset).await;
    *fail.lock().unwrap() = None;
    let (php_files, rust_files) = pair.files("platform-session-alert");
    assert_eq!(php_files.len(), rust_files.len());
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn turnstile_call_reaches_cloudflare_as_php_sends_it() {
    // PHP's endpoint is fixed (challenges.cloudflare.com), so this checks the Rust request against what PHP's curl
    // call sends: a form-encoded POST of secret, response and (for a public client address) remoteip.
    let fake = Fake::start().await;
    fake.on(|c| match String::from_utf8_lossy(&c.body).contains("response=good") {
        true => (200, r#"{"success":true,"error-codes":[]}"#.into()),
        false => (400, r#"{"success":false,"error-codes":["invalid-input-response"]}"#.into()),
    });
    crate::core::turnstile::URL_OVERRIDE.with(|o| *o.borrow_mut() = Some(format!("{}/turnstile/v0/siteverify", fake.url)));
    let tmp = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(tmp.path().join("secrets")).unwrap();
    std::fs::write(tmp.path().join("secrets/CF_TURNSTILE_SITE_KEY"), "site").unwrap();
    std::fs::write(tmp.path().join("secrets/CF_TURNSTILE_SECRET_KEY"), "s e/c").unwrap();
    let env = std::sync::Arc::new(crate::core::env::Env { app_dir: tmp.path().to_path_buf(), secrets_dir: tmp.path().join("secrets") });
    let ctx = crate::core::Ctx {
        method: hyper::Method::POST,
        path: PATH.into(),
        query: String::new(),
        headers: hyper::HeaderMap::new(),
        cookies: Default::default(),
        remote_addr: "8.8.4.4".parse().unwrap(),
        body: vec![],
        out: crate::core::Reply::new(),
        env,
    };
    let Ok(ts) = (match crate::core::turnstile::Turnstile::read(&ctx) {
        crate::core::Step::Go(t) => Ok(t),
        _ => Err(()),
    }) else {
        return;
    };
    if !ts.enabled || std::env::var_os("CF_TURNSTILE_BYPASS").is_some() {
        return;
    }
    assert!(ts.verify(&ctx, "good token").await.ok);
    let calls = fake.take();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].method, "POST");
    assert_eq!(calls[0].header("content-type"), Some("application/x-www-form-urlencoded"));
    assert_eq!(String::from_utf8_lossy(&calls[0].body), "secret=s+e%2Fc&response=good+token&remoteip=8.8.4.4");
    let v = ts.verify(&ctx, "nope").await;
    assert!(!v.ok && v.has_code("invalid-input-response"));
    assert_eq!(fake.take().len(), 1, "a 400 with JSON is final");
    fake.on(|_| (503, "down".into()));
    assert!(!ts.verify(&ctx, "x").await.ok);
    assert_eq!(fake.take().len(), 2, "PHP posts once more with its stream wrapper");
    crate::core::turnstile::URL_OVERRIDE.with(|o| *o.borrow_mut() = None);
}
