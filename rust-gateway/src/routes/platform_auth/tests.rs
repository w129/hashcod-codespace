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
    // Every other action, method or query stays in PHP.
    for target in [format!("{PATH}?action=oauth"), format!("{PATH}?action[]=session"), format!("{PATH}?action=")] {
        assert!(pair.rust(handle, "GET", &target, &refs(&h), b"").await.is_none(), "{target}");
    }
    assert!(pair.rust(handle, "POST", PATH, &refs(&h), br#"{"action":"logout"}"#).await.is_none());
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
