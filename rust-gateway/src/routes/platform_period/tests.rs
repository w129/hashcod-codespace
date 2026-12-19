use serde_json::json;

use super::harness::*;
use super::*;

fn status_answer(state: &str, extra: &str) -> String {
    let days = if state == "choose" { String::new() } else { r#","days":30,"expiresAt":1797999999"#.to_string() };
    format!(
        r#"{{"ok":true,"state":"{state}","token":"{PERIOD_TOKEN}","serverNow":1797644000{days},"subscription":{{"tier":"free","trial":{{"active":true,"endsAt":1798000000}},"note":"cañón / ü"}},"ratio":1.5,"big":1e20,"empty":{{}},"list":[1,2.0,"x"]{extra}}}"#
    )
}

#[test]
fn period_tokens() {
    assert!(is_period_token(PERIOD_TOKEN));
    assert!(!is_period_token(&PERIOD_TOKEN.to_uppercase()));
    assert!(!is_period_token(&format!("{PERIOD_TOKEN}0")));
    assert!(!is_period_token("abc"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_status_and_entry() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let secret = pair.secret();
    let version = policy_version();
    let mut out = Vec::new();
    let h = browser("10.31.0.1");
    let base = refs(&h);
    let with = |extra: &[(&'static str, String)]| {
        let mut v = h.clone();
        v.extend(extra.iter().map(|(k, val)| (k.to_string(), val.clone())));
        v
    };
    let period = period_cookie(&secret, &[]);
    let consent = consent_cookie(&secret, &version);
    let both_cookies = format!("{period}; {consent}");

    // GET, first visit: 'choose' and no token yet, so the cookie is written.
    pair.edge.answer("period.status", 200, &status_answer("choose", ""));
    pair.both(handle, "get choose", "GET", PATH, &base, b"", &mut out).await;
    // GET with a period cookie: 'choose' does not overwrite it; 'active' and 'expired' do.
    let hc = with(&[("Cookie", period.clone())]);
    pair.both(handle, "get choose with token", "GET", PATH, &refs(&hc), b"", &mut out).await;
    for state in ["active", "expired"] {
        pair.edge.answer("period.status", 200, &status_answer(state, r#","extra":"\u2028/x""#));
        pair.both(handle, state, "GET", PATH, &refs(&hc), b"", &mut out).await;
    }
    // Edge failures and malformed answers.
    pair.edge.answer("period.status", 429, r#"{"ok":false,"error":{"msg":"slow down","n":1.25}}"#);
    pair.both(handle, "edge refusal", "GET", PATH, &base, b"", &mut out).await;
    pair.edge.answer("period.status", 502, r#"{"ok":0}"#);
    pair.both(handle, "edge refusal default error", "GET", PATH, &base, b"", &mut out).await;
    pair.edge.answer("period.status", 200, "not json");
    pair.both(handle, "edge not json", "GET", PATH, &base, b"", &mut out).await;
    pair.edge.answer("period.status", 200, &status_answer("active", "").replace(PERIOD_TOKEN, "bad"));
    pair.both(handle, "edge bad token", "GET", PATH, &base, b"", &mut out).await;
    pair.edge.answer("period.status", 200, &status_answer("active", "").replace(r#""tier":"free""#, r#""tier":"gold""#));
    pair.both(handle, "edge bad tier", "GET", PATH, &base, b"", &mut out).await;
    pair.edge.answer("period.status", 200, &status_answer("active", "").replace(r#""tier":"free""#, r#""tier":"pro","expiresAt":1799000000"#));
    pair.both(handle, "edge pro tier", "GET", PATH, &refs(&hc), b"", &mut out).await;
    pair.edge.answer("period.status", 200, r#"{"ok":true,"state":"choose","token":"x"}"#);
    pair.both(handle, "edge missing fields", "GET", PATH, &base, b"", &mut out).await;

    // Request checks.
    pair.both(handle, "method", "PUT", PATH, &base, b"", &mut out).await;
    let cross = with(&[("Sec-Fetch-Site", "cross-site".into())]);
    pair.both(handle, "get bare", "GET", PATH, &refs(&cross)[..2], b"", &mut out).await;
    let mut cross_only = refs(&h)[..2].to_vec();
    cross_only.push(("Sec-Fetch-Site", "cross-site"));
    pair.both(handle, "cross-site get", "GET", PATH, &cross_only, b"", &mut out).await;
    let evil = with(&[("Origin", "https://evil.example".into())]);
    pair.both(handle, "foreign origin", "GET", PATH, &refs(&evil), b"", &mut out).await;
    pair.both(handle, "post without origin", "POST", PATH, &refs(&h)[..2], b"{}", &mut out).await;
    pair.both(handle, "post without consent", "POST", PATH, &base, br#"{"days":10}"#, &mut out).await;
    let hp = with(&[("Cookie", both_cookies.clone()), ("Origin", format!("http://{HOST}"))]);
    pair.both(handle, "post bad json", "POST", PATH, &refs(&hp), b"{bad", &mut out).await;
    pair.both(handle, "post pro", "POST", PATH, &refs(&hp), br#"{"entry":"pro"}"#, &mut out).await;
    pair.both(handle, "post bad days", "POST", PATH, &refs(&hp), br#"{"days":15}"#, &mut out).await;
    pair.both(handle, "post float days", "POST", PATH, &refs(&hp), br#"{"days":10.0}"#, &mut out).await;
    let long = format!(r#"{{"days":10,"code":"{}"}}"#, "a".repeat(257));
    pair.both(handle, "post long code", "POST", PATH, &refs(&hp), long.as_bytes(), &mut out).await;
    let consent_only = with(&[("Cookie", consent.clone()), ("Origin", format!("http://{HOST}"))]);
    pair.both(handle, "post without token", "POST", PATH, &refs(&consent_only), br#"{"days":10}"#, &mut out).await;
    pair.edge.answer("period.accept", 200, &status_answer("active", ""));
    pair.both(handle, "post accept", "POST", PATH, &refs(&hp), r#"{"days":20,"code":"ñ/x"}"#.as_bytes(), &mut out).await;
    pair.edge.answer("period.free", 200, &status_answer("choose", ""));
    pair.both(handle, "post free", "POST", PATH, &refs(&consent_only), br#"{"entry":"free"}"#, &mut out).await;
    let big = vec![b' '; 3000];
    pair.both(handle, "too large", "POST", PATH, &refs(&hp), &big, &mut out).await;

    // Jupyter submissions: the workspace must be this account's.
    let jupyter = with(&[("X-Hashcod-Jupyter-Workspace", "nope".into())]);
    pair.both(handle, "jupyter mismatch", "GET", PATH, &refs(&jupyter), b"", &mut out).await;
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_accounts_required() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("HASHCOD_REQUIRE_LOGIN", "1"), ("HASHCOD_TRIAL_DAYS", "45")]).await;
    let secret = pair.secret();
    let version = policy_version();
    let mut out = Vec::new();
    let h = browser("10.31.0.2");
    let consent = consent_cookie(&secret, &version);
    let period = period_cookie(&secret, &[("proExpiresAt", json!(crate::core::auth::now() + 999))]);
    let auth = auth_cookie(&secret, &[]);
    let cookie = |parts: &[&str]| {
        let mut v = h.clone();
        v.push(("Cookie".into(), parts.join("; ")));
        v.push(("Origin".into(), format!("http://{HOST}")));
        v
    };
    pair.both(handle, "post signed out", "POST", PATH, &refs(&cookie(&[&consent])), br#"{"entry":"free"}"#, &mut out).await;
    pair.edge.answer("period.status", 200, &status_answer("active", ""));
    pair.both(handle, "trial from the account", "GET", PATH, &refs(&cookie(&[&auth, &period])), b"", &mut out).await;
    let guest = auth_cookie(&secret, &[("guestUntil", json!(crate::core::auth::now() + 7200))]);
    let gcookie = guest_cookie(&secret, crate::core::auth::now() + 500);
    pair.both(handle, "guest account", "GET", PATH, &refs(&cookie(&[&guest, &period, &gcookie])), b"", &mut out).await;
    // Jupyter: the workspace hash of this account, and an expired cloud period renewed through period.free.
    let ws = {
        use sha2::{Digest, Sha256};
        Sha256::digest(format!("jupyter-account:{UID}").as_bytes()).iter().map(|b| format!("{b:02x}")).collect::<String>()
    };
    let mut j = cookie(&[&auth, &period, &consent]);
    j.push(("X-Hashcod-Jupyter-Workspace".into(), ws.clone()));
    pair.edge.answer("period.status", 200, &status_answer("expired", ""));
    pair.edge.answer("period.free", 200, &status_answer("active", ""));
    pair.both(handle, "jupyter renewal", "GET", PATH, &refs(&j), b"", &mut out).await;
    pair.edge.answer("period.free", 200, &status_answer("expired", ""));
    pair.both(handle, "jupyter renewal fails", "GET", PATH, &refs(&j), b"", &mut out).await;
    let mut j2 = cookie(&[&auth, &period]);
    j2.push(("X-Hashcod-Jupyter-Workspace".into(), ws));
    pair.both(handle, "jupyter renewal without consent", "GET", PATH, &refs(&j2), b"", &mut out).await;
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn service_key_with_a_session_goes_to_php() {
    let Some(_guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("SUPABASE_SECRET_KEY", "service")]).await;
    let secret = pair.secret();
    let mut h = browser("10.31.0.3");
    h.push(("Cookie".into(), auth_cookie(&secret, &[])));
    assert!(pair.rust(handle, "GET", PATH, &refs(&h), b"").await.is_none());
    // Without a session the key changes nothing.
    pair.edge.answer("period.status", 200, &status_answer("choose", ""));
    let mut out = Vec::new();
    pair.both(handle, "no session", "GET", PATH, &refs(&browser("10.31.0.4")), b"", &mut out).await;
    _guard.finish(out);
}
