use serde_json::{json, Value};

use super::super::platform_period::harness::*;
use super::*;
use crate::core::account_qr::Qr;

const RANDOM: &[&str] = &["token", "url", "ticket"];

async fn masked_case(pair: &Pair, case: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8], out: &mut Vec<String>) -> (Resp, Resp) {
    let php = pair.php(method, target, headers, body).await;
    let Some(rust) = pair.rust(handle, method, target, headers, body).await else {
        out.push(format!("[{case}] Rust handed the request to PHP"));
        return (php, Resp { status: 0, headers: vec![], body: vec![] });
    };
    if let Err(e) = compare(&masked(&php, RANDOM), &masked(&rust, RANDOM), &pair.secret()) {
        out.push(format!("[{case}] {e}"));
    }
    (php, rust)
}

#[test]
fn hkdf_and_code_match_php() {
    if !php_available() {
        return;
    }
    let out = std::process::Command::new("php")
        .args(["-r", r#"$k = hash('sha256', 'hc|mldsa87|v2|secret-secret-secret-secret-secret-x', true); echo bin2hex(hash_hkdf('sha256', $k, 32, 'hashcod-account-qr-v1:code'));"#])
        .output()
        .unwrap();
    let secret = crate::seal::Secret::from_value("secret-secret-secret-secret-secret-x");
    let ours: String = crate::core::account_qr::hkdf32(secret.key_bytes(), b"hashcod-account-qr-v1:code").iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(String::from_utf8(out.stdout).unwrap(), ours);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_account_qr() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let secret = pair.secret();
    let mut out = Vec::new();
    let origin = format!("http://{HOST}");
    let req = |ip: &str, cookie: Option<&str>| {
        let mut v = vec![("Host".to_string(), HOST.to_string()), ("X-Forwarded-For".to_string(), ip.to_string()), ("Origin".to_string(), origin.clone()), ("X-Requested-With".to_string(), "XMLHttpRequest".to_string())];
        if let Some(c) = cookie {
            v.push(("Cookie".to_string(), c.to_string()));
        }
        v
    };
    let auth = auth_cookie(&secret, &[]);
    let other = auth_cookie(&secret, &[("uid", json!("ffffffff-3a4d-4e5f-8a9b-0c1d2e3f4a5b")), ("email", json!("12345678901"))]);
    let guest = auth_cookie(&secret, &[("guestUntil", json!(crate::core::auth::now() + 7200))]);
    let anon = req("10.35.0.1", None);
    let signed = req("10.35.0.2", Some(&auth));

    pair.both(handle, "no xhr", "GET", &format!("{PATH}?action=issue"), &refs(&anon)[..3], b"", &mut out).await;
    let evil: Vec<(String, String)> = anon.iter().map(|(k, v)| if k == "Origin" { (k.clone(), "https://evil.example".into()) } else { (k.clone(), v.clone()) }).collect();
    pair.both(handle, "foreign origin", "GET", &format!("{PATH}?action=issue"), &refs(&evil), b"", &mut out).await;
    pair.both(handle, "bad action", "GET", &format!("{PATH}?action=nope"), &refs(&anon), b"", &mut out).await;
    pair.both(handle, "array action", "GET", &format!("{PATH}?action[]=issue"), &refs(&anon), b"", &mut out).await;
    pair.both(handle, "issue signed out", "GET", &format!("{PATH}?action=issue"), &refs(&anon), b"", &mut out).await;
    pair.both(handle, "issue guest", "GET", &format!("{PATH}?action=issue"), &refs(&req("10.35.0.3", Some(&guest))), b"", &mut out).await;
    pair.both(handle, "method", "PUT", PATH, &refs(&anon), b"", &mut out).await;
    pair.both(handle, "too large", "POST", PATH, &refs(&anon), &[b' '; 2100], &mut out).await;
    pair.both(handle, "not json", "POST", PATH, &refs(&anon), b"nope", &mut out).await;
    pair.both(handle, "scalar json", "POST", PATH, &refs(&anon), b"5", &mut out).await;
    pair.both(handle, "unknown action", "POST", PATH, &refs(&anon), br#"{"action":["open"]}"#, &mut out).await;

    // Issue on both sides; each side's token opens on the other side.
    let (php, rust) = masked_case(&pair, "issue", "GET", &format!("{PATH}?action=issue"), &refs(&signed), b"", &mut out).await;
    let php_token = php.json()["token"].as_str().unwrap_or("").to_string();
    let rust_token = rust.json()["token"].as_str().unwrap_or("").to_string();
    assert!(php.json()["url"].as_str().unwrap_or("").ends_with(&format!("/validar#{php_token}")));
    for (case, token) in [("open PHP's token", &php_token), ("open Rust's token", &rust_token)] {
        let body = serde_json::to_vec(&json!({"action": "open", "token": token})).unwrap();
        let (p, r) = masked_case(&pair, case, "POST", PATH, &refs(&anon), &body, &mut out).await;
        // Tickets: each side verifies the other's.
        for (who, ticket) in [("PHP", p.json()["ticket"].clone()), ("Rust", r.json()["ticket"].clone())] {
            let body = serde_json::to_vec(&json!({"action": "verify", "ticket": ticket})).unwrap();
            pair.both(handle, &format!("{case}: verify {who}'s ticket"), "POST", PATH, &refs(&signed), &body, &mut out).await;
            pair.both(handle, &format!("{case}: verify {who}'s ticket signed out"), "POST", PATH, &refs(&anon), &body, &mut out).await;
            pair.both(handle, &format!("{case}: verify {who}'s ticket other account"), "POST", PATH, &refs(&req("10.35.0.4", Some(&other))), &body, &mut out).await;
        }
    }
    // Tokens and tickets made here with a fixed nonce: expired, future, wrong purpose, tampered.
    let key = secret.key_bytes();
    let qr = Qr { secret: key, host: HOST };
    let now = crate::core::auth::now();
    let w = crate::core::account_qr::window(now);
    let cases: Vec<(&str, Value)> = vec![
        ("expired token", json!({"action": "open", "token": qr.seal_with(UID, w - 2, None, "scan", [3; 12]).unwrap()})),
        ("previous window", json!({"action": "open", "token": qr.seal_with(UID, w - 1, None, "scan", [3; 12]).unwrap()})),
        ("future token", json!({"action": "open", "token": qr.seal_with(UID, w + 1, None, "scan", [3; 12]).unwrap()})),
        ("ticket as token", json!({"action": "open", "token": qr.seal_with(UID, w, Some(now + 600), "ticket", [3; 12]).unwrap()})),
        ("numeric token", json!({"action": "open", "token": 12345})),
        ("missing token", json!({"action": "open"})),
        ("expired ticket", json!({"action": "verify", "ticket": qr.seal_with(UID, w, Some(now - 1), "ticket", [4; 12]).unwrap()})),
        ("token as ticket", json!({"action": "verify", "ticket": qr.seal_with(UID, w, None, "scan", [4; 12]).unwrap()})),
        ("guest verify", json!({"action": "verify", "ticket": qr.seal_with(UID, w, Some(now + 600), "ticket", [5; 12]).unwrap()})),
    ];
    for (case, body) in cases {
        let cookie = if case == "guest verify" { Some(guest.as_str()) } else { Some(auth.as_str()) };
        let headers = req("10.35.0.5", cookie);
        masked_case(&pair, case, "POST", PATH, &refs(&headers), &serde_json::to_vec(&body).unwrap(), &mut out).await;
    }
    // The open bucket: 30 per minute per IP.
    let flood = req("10.35.0.6", None);
    for i in 0..31 {
        pair.both(handle, &format!("open flood #{i}"), "POST", PATH, &refs(&flood), br#"{"action":"open","token":"x"}"#, &mut out).await;
    }
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn verify_with_a_service_key_goes_to_php() {
    let Some(_guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("SUPABASE_SERVICE_ROLE_KEY", "service")]).await;
    let h = vec![
        ("Host", HOST), ("X-Forwarded-For", "10.35.0.9"), ("Origin", "http://example.com"), ("X-Requested-With", "XMLHttpRequest"),
    ];
    let cookie = auth_cookie(&pair.secret(), &[]);
    let mut with_cookie = h.clone();
    with_cookie.push(("Cookie", &cookie));
    assert!(pair.rust(handle, "POST", PATH, &with_cookie, br#"{"action":"verify","ticket":"x"}"#).await.is_none());
    let mut out = Vec::new();
    pair.both(handle, "open still in Rust", "POST", PATH, &with_cookie, br#"{"action":"open","token":"x"}"#, &mut out).await;
    _guard.finish(out);
}
