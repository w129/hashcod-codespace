use serde_json::json;

use super::super::platform_period::harness::*;
use super::*;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_session() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let secret = pair.secret();
    let mut out = Vec::new();
    let h = browser("10.33.0.1");
    let with = |extra: &[(&str, String)]| {
        let mut v = h.clone();
        v.extend(extra.iter().map(|(k, val)| (k.to_string(), val.clone())));
        v
    };
    let auth = auth_cookie(&secret, &[]);
    pair.both(handle, "signed out", "GET", PATH, &refs(&h), b"", &mut out).await;
    pair.both(handle, "explicit action", "GET", &format!("{PATH}?action=session&x=1"), &refs(&h), b"", &mut out).await;
    pair.both(handle, "signed in, no marker", "GET", PATH, &refs(&with(&[("Cookie", auth.clone())])), b"", &mut out).await;
    assert_eq!(pair.files("").0.iter().any(|(n, _)| n == "platform-session-alert"), pair.files("").1.iter().any(|(n, _)| n == "platform-session-alert"));
    for (case, contents) in [("marker", "1797600000"), ("marker zero-padded", "0001797600000"), ("marker junk", "abc"), ("marker empty", "")] {
        pair.put(&format!("data_storage/platform-session-alert/{UID}.txt"), contents.as_bytes());
        pair.both(handle, case, "GET", PATH, &refs(&with(&[("Cookie", auth.clone())])), b"", &mut out).await;
    }
    let guest = auth_cookie(&secret, &[("guestUntil", json!(crate::core::auth::now() + 7200))]);
    pair.both(handle, "guest", "GET", PATH, &refs(&with(&[("Cookie", guest)])), b"", &mut out).await;
    pair.both(handle, "foreign origin", "GET", PATH, &refs(&with(&[("Origin", "https://evil.example".into())])), b"", &mut out).await;
    let mut cross = refs(&h)[..2].to_vec();
    cross.push(("Sec-Fetch-Site", "cross-site"));
    pair.both(handle, "cross-site get is allowed", "GET", PATH, &cross, b"", &mut out).await;
    // The query that sets action as an array stays in PHP.
    assert!(pair.rust(handle, "GET", &format!("{PATH}?action[]=session"), &refs(&h), b"").await.is_none());
    // The marker is plain digits on both sides' disk; the directory exists on both.
    let (php_dirs, rust_dirs) = pair.files("");
    let names = |v: &Vec<(String, Vec<u8>)>| v.iter().map(|(n, _)| n.clone()).filter(|n| n == "platform-session-alert").collect::<Vec<_>>();
    assert_eq!(names(&php_dirs), names(&rust_dirs));
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_session_accounts_required() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("HASHCOD_REQUIRE_LOGIN", "on")]).await;
    let mut out = Vec::new();
    let mut h = browser("10.33.0.2");
    assert!(pair.rust(handle, "GET", PATH, &refs(&h), b"").await.is_none(), "signed out: GoTrue settings and Turnstile stay in PHP");
    h.push(("Cookie".into(), auth_cookie(&pair.secret(), &[])));
    pair.both(handle, "required, signed in", "GET", PATH, &refs(&h), b"", &mut out).await;
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_other_actions() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let secret = pair.secret();
    let mut out = Vec::new();
    let h = browser("10.33.1.1");
    let post = |ip: &str, cookie: Option<String>| {
        let mut v = browser(ip);
        v.push(("Origin".into(), format!("http://{HOST}")));
        v.push(("Content-Type".into(), "application/json".into()));
        if let Some(c) = cookie {
            v.push(("Cookie".into(), c));
        }
        v
    };
    let consent = consent_cookie(&secret, &policy_version());
    // GET: the retired OAuth doors, other actions, other methods.
    for target in [format!("{PATH}?action=oauth&provider=github"), format!("{PATH}?action=callback&code=abcdefgh"), format!("{PATH}?action="), format!("{PATH}?action=nope")] {
        pair.both(handle, &target, "GET", &target, &refs(&h), b"", &mut out).await;
    }
    pair.both(handle, "oauth, foreign origin", "GET", &format!("{PATH}?action=oauth"), &refs(&[h.clone(), vec![("Origin".into(), "https://evil.example".into())]].concat()), b"", &mut out).await;
    for method in ["PUT", "DELETE", "HEAD"] {
        pair.both(handle, method, method, PATH, &refs(&h), b"", &mut out).await;
    }
    let ho = browser("10.33.1.2");
    for n in 0..21 {
        pair.both(handle, &format!("oauth {n}"), "GET", &format!("{PATH}?action=oauth"), &refs(&ho), b"", &mut out).await;
    }
    // POST: checks shared by every action.
    pair.both(handle, "post, no origin", "POST", PATH, &refs(&browser("10.33.1.3")), br#"{"action":"logout"}"#, &mut out).await;
    pair.both(handle, "post, cross-site", "POST", PATH, &refs(&[post("10.33.1.3", None), vec![("Sec-Fetch-Site".into(), "cross-site".into())]].concat()), br#"{"action":"logout"}"#, &mut out).await;
    pair.both(handle, "post, bad json", "POST", PATH, &refs(&post("10.33.1.3", None)), b"{nope", &mut out).await;
    pair.both(handle, "post, a string", "POST", PATH, &refs(&post("10.33.1.3", None)), br#""logout""#, &mut out).await;
    pair.both(handle, "post, empty", "POST", PATH, &refs(&post("10.33.1.3", None)), b"", &mut out).await;
    pair.both(handle, "post, over 2 KB", "POST", PATH, &refs(&post("10.33.1.3", None)), format!(r#"{{"action":"logout","x":"{}"}}"#, "a".repeat(2100)).as_bytes(), &mut out).await;
    pair.both(handle, "post, over 8 KB", "POST", PATH, &refs(&post("10.33.1.3", None)), format!(r#"{{"action":"logout","x":"{}"}}"#, "a".repeat(8300)).as_bytes(), &mut out).await;
    pair.both(handle, "signup", "POST", PATH, &refs(&post("10.33.1.3", None)), br#"{"action":"signup","email":"a@b.co"}"#, &mut out).await;
    pair.both(handle, "unknown", "POST", PATH, &refs(&post("10.33.1.3", None)), br#"{"action":"dance"}"#, &mut out).await;
    pair.both(handle, "action not a string", "POST", PATH, &refs(&post("10.33.1.3", None)), br#"{"action":["logout"]}"#, &mut out).await;
    // Logout.
    pair.both(handle, "logout, signed out", "POST", PATH, &refs(&post("10.33.1.4", None)), br#"{"action":"logout"}"#, &mut out).await;
    pair.both(handle, "logout, signed in", "POST", PATH, &refs(&post("10.33.1.4", Some(auth_cookie(&secret, &[])))), br#"{"action":"logout"}"#, &mut out).await;
    let guest = auth_cookie(&secret, &[("guestUntil", json!(crate::core::auth::now() + 7200)), ("exp", json!(crate::core::auth::now() + 3600))]);
    pair.both(handle, "logout, guest", "POST", PATH, &refs(&post("10.33.1.4", Some(guest))), br#"{"action":"logout"}"#, &mut out).await;
    // Guest entry up to the account service.
    pair.both(handle, "guest, no consent", "POST", PATH, &refs(&post("10.33.1.5", None)), br#"{"action":"guest"}"#, &mut out).await;
    pair.both(handle, "guest, no service key", "POST", PATH, &refs(&post("10.33.1.5", Some(consent.clone()))), br#"{"action":"guest"}"#, &mut out).await;
    pair.both(handle, "guest, signed in", "POST", PATH, &refs(&post("10.33.1.5", Some(format!("{consent}; {}", auth_cookie(&secret, &[]))))), br#"{"action":"guest"}"#, &mut out).await;
    for n in 0..20 {
        pair.both(handle, &format!("guest {n}"), "POST", PATH, &refs(&post("10.33.1.6", Some(consent.clone()))), br#"{"action":"guest"}"#, &mut out).await;
    }
    // Login up to GoTrue.
    for (case, body) in [
        ("login, bad email", r#"{"action":"login","email":"nope","password":"12345678"}"#),
        ("login, email not a string", r#"{"action":"login","email":5,"password":"12345678"}"#),
        ("login, short password", r#"{"action":"login","email":" Ana@Example.com ","password":"1234567"}"#),
    ] {
        pair.both(handle, case, "POST", PATH, &refs(&post("10.33.1.7", Some(consent.clone()))), body.as_bytes(), &mut out).await;
    }
    pair.both(handle, "login, no consent", "POST", PATH, &refs(&post("10.33.1.7", None)), br#"{"action":"login","email":"ana@example.com","password":"12345678"}"#, &mut out).await;
    pair.both(handle, "login, no account service configured", "POST", PATH, &refs(&post("10.33.1.7", Some(consent.clone()))), br#"{"action":"login","email":"ana@example.com","password":"12345678"}"#, &mut out).await;
    pair.both(handle, "confirm-recovery, no pending step", "POST", PATH, &refs(&post("10.33.1.7", Some(consent.clone()))), br#"{"action":"confirm-recovery"}"#, &mut out).await;
    pair.both(handle, "confirm-recovery, no consent", "POST", PATH, &refs(&post("10.33.1.7", None)), br#"{"action":"confirm-recovery"}"#, &mut out).await;
    pair.both(handle, "recover, no service key", "POST", PATH, &refs(&post("10.33.1.8", Some(consent.clone()))), br#"{"action":"recover"}"#, &mut out).await;
    for action in ["pq-invite", "pq-signup", "pq-login"] {
        let body = format!(r#"{{"action":"{action}"}}"#);
        assert!(pair.rust(handle, "POST", PATH, &refs(&post("10.33.1.8", Some(consent.clone()))), body.as_bytes()).await.is_none(), "{action}");
    }
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_guest_with_service_key() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("SUPABASE_SECRET_KEY", "sb_secret_test"), ("CF_TURNSTILE_SITE_KEY", "site"), ("CF_TURNSTILE_SECRET_KEY", "sec")]).await;
    let secret = pair.secret();
    let mut out = Vec::new();
    let consent = consent_cookie(&secret, &policy_version());
    let post = |cookie: String| {
        let mut v = browser("10.33.2.1");
        v.push(("Origin".into(), format!("http://{HOST}")));
        v.push(("Cookie".into(), cookie));
        v
    };
    pair.both(handle, "guest, turnstile on, no token", "POST", PATH, &refs(&post(consent.clone())), br#"{"action":"guest"}"#, &mut out).await;
    pair.both(handle, "guest, turnstile refuses", "POST", PATH, &refs(&post(consent.clone())), br#"{"action":"guest","turnstileToken":"2x00000000000000000000AB"}"#, &mut out).await;
    pair.both(handle, "guest, turnstile passes, no account service", "POST", PATH, &refs(&post(consent.clone())), br#"{"action":"guest","turnstileToken":"1x00000000000000000000AA"}"#, &mut out).await;
    guard.finish(out);

    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("SUPABASE_SECRET_KEY", "sb_secret_test")]).await;
    let secret = pair.secret();
    let mut out = Vec::new();
    let consent = consent_cookie(&secret, &policy_version());
    let now = crate::core::auth::now();
    let pass = |payload: serde_json::Value| format!("{consent}; hashcod_guest_account_pass_v1={}", secret.seal(&payload));
    let p = |cookie: String| {
        let mut v = browser("10.33.2.2");
        v.push(("Origin".into(), format!("http://{HOST}")));
        v.push(("Cookie".into(), cookie));
        v
    };
    pair.both(handle, "guest, broken pass", "POST", PATH, &refs(&p(format!("{consent}; hashcod_guest_account_pass_v1=junk"))), br#"{"action":"guest"}"#, &mut out).await;
    pair.both(handle, "guest, pass of another host", "POST", PATH, &refs(&p(pass(json!({"kind": "guest-account-pass-v1", "host": "evil.example", "uid": UID, "until": now + 99})))), br#"{"action":"guest"}"#, &mut out).await;
    pair.both(handle, "guest, pass expired", "POST", PATH, &refs(&p(pass(json!({"kind": "guest-account-pass-v1", "host": HOST, "uid": UID, "until": now - 5})))), br#"{"action":"guest"}"#, &mut out).await;
    pair.both(handle, "guest, pass with a float until", "POST", PATH, &refs(&p(pass(json!({"kind": "guest-account-pass-v1", "host": HOST, "uid": UID, "until": 1.5})))), br#"{"action":"guest"}"#, &mut out).await;
    pair.both(handle, "guest, valid pass, account service unreachable", "POST", PATH, &refs(&p(pass(json!({"kind": "guest-account-pass-v1", "host": HOST, "uid": UID, "until": now + 99})))), br#"{"action":"guest"}"#, &mut out).await;
    pair.both(handle, "guest, new, account service unreachable", "POST", PATH, &refs(&p(consent.clone())), br#"{"action":"guest"}"#, &mut out).await;
    guard.finish(out);
}

mod service;
mod recovery;
