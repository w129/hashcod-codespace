use serde_json::{json, Value};

use super::super::platform_period::harness::*;
use super::*;

#[test]
fn codes() {
    assert!(is_code(&"ab".repeat(16)));
    assert!(!is_code(&"AB".repeat(16)));
    assert!(!is_code(&"ab".repeat(15)));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_platform_invite() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let secret = pair.secret();
    let version = policy_version();
    let mut out = Vec::new();
    let origin = format!("http://{HOST}");
    let req = |ip: &str, cookie: Option<String>| {
        let mut v = vec![("Host".to_string(), HOST.to_string()), ("X-Forwarded-For".to_string(), ip.to_string()), ("Origin".to_string(), origin.clone())];
        if let Some(c) = cookie {
            v.push(("Cookie".to_string(), c));
        }
        v
    };
    let anon = req("10.36.0.1", None);
    pair.both(handle, "method", "GET", PATH, &refs(&anon), b"", &mut out).await;
    pair.both(handle, "no origin", "POST", PATH, &refs(&anon)[..2], br#"{"action":"redeem"}"#, &mut out).await;
    let mut cross = refs(&anon);
    cross.push(("Sec-Fetch-Site", "cross-site"));
    pair.both(handle, "cross-site", "POST", PATH, &cross, br#"{"action":"redeem"}"#, &mut out).await;
    pair.both(handle, "bad json", "POST", PATH, &refs(&anon), b"{", &mut out).await;
    pair.both(handle, "bad action", "POST", PATH, &refs(&anon), br#"{"action":"steal"}"#, &mut out).await;
    pair.both(handle, "empty body", "POST", PATH, &refs(&anon), b"", &mut out).await;

    // Redeem: invalid codes, a stored invite (once), records PHP wrote in other shapes.
    pair.both(handle, "redeem no code", "POST", PATH, &refs(&anon), br#"{"action":"redeem"}"#, &mut out).await;
    pair.both(handle, "redeem bad code", "POST", PATH, &refs(&anon), br#"{"action":"redeem","code":"XYZ"}"#, &mut out).await;
    let code = "0123456789abcdef0123456789abcdef";
    pair.both(handle, "redeem unknown code", "POST", PATH, &refs(&anon), format!(r#"{{"action":"redeem","code":"{code}"}}"#).as_bytes(), &mut out).await;
    let records: [(&str, &str); 5] = [
        ("plain", r#"{"owner":"tok/x","createdAt":1797600000,"used":false}"#),
        ("unicode", r#"{"owner":"cañón","createdAt":1797600000,"used":0,"note":1.5e20}"#),
        ("list", r#"["a",{"b":1}]"#),
        ("used", r#"{"owner":"t","used":true}"#),
        ("empty", ""),
    ];
    for (i, (case, record)) in records.iter().enumerate() {
        let code = format!("{i:032x}");
        pair.put(&format!("data_storage/platform-invites/{code}.json"), record.as_bytes());
        let body = format!(r#"{{"action":"redeem","code":"{code}"}}"#);
        // Each side redeems its own copy of the same file; then both files must be the same.
        pair.both(handle, &format!("redeem {case}"), "POST", PATH, &refs(&req(&format!("10.36.1.{i}"), None)), body.as_bytes(), &mut out).await;
        pair.both(handle, &format!("redeem {case} again"), "POST", PATH, &refs(&req(&format!("10.36.1.{i}"), None)), body.as_bytes(), &mut out).await;
    }
    let (php_files, rust_files) = pair.files("platform-invites");
    assert_eq!(php_files, rust_files, "invite files after redeeming");

    // Create: consent, then Pro (sealed in the period cookie), then the stored record.
    let consent = consent_cookie(&secret, &version);
    let now = crate::core::auth::now();
    let pro = period_cookie(&secret, &[("proExpiresAt", json!(now + 3600))]);
    let no_pro = period_cookie(&secret, &[]);
    pair.both(handle, "create without consent", "POST", PATH, &refs(&req("10.36.2.1", Some(pro.clone()))), br#"{"action":"create"}"#, &mut out).await;
    pair.both(handle, "create without pro", "POST", PATH, &refs(&req("10.36.2.2", Some(format!("{consent}; {no_pro}")))), br#"{"action":"create"}"#, &mut out).await;
    let guest_session = auth_cookie(&secret, &[("guestUntil", json!(now + 7200))]);
    pair.both(handle, "create as guest", "POST", PATH, &refs(&req("10.36.2.3", Some(format!("{consent}; {pro}; {guest_session}")))), br#"{"action":"create"}"#, &mut out).await;
    let creator = req("10.36.2.4", Some(format!("{consent}; {pro}")));
    let before = pair.files("platform-invites");
    let php = pair.php("POST", PATH, &refs(&creator), br#"{"action":"create"}"#).await;
    let rust = pair.rust(handle, "POST", PATH, &refs(&creator), br#"{"action":"create"}"#).await.expect("Rust answers create");
    if let Err(e) = compare(&masked(&php, &["code"]), &masked(&rust, &["code"]), &secret) {
        out.push(format!("[create] {e}"));
    }
    let after = pair.files("platform-invites");
    let new_record = |before: &[(String, Vec<u8>)], after: &[(String, Vec<u8>)], code: &str| {
        let fresh: Vec<_> = after.iter().filter(|f| !before.contains(f)).collect();
        assert_eq!(fresh.len(), 1, "one new invite file");
        assert_eq!(fresh[0].0, format!("{code}.json"));
        serde_json::from_slice::<Value>(&fresh[0].1).unwrap()
    };
    let php_record = new_record(&before.0, &after.0, php.json()["code"].as_str().unwrap_or(""));
    let rust_record = new_record(&before.1, &after.1, rust.json()["code"].as_str().unwrap_or(""));
    if let Err(e) = json_close("", &php_record, &json!({"owner": PERIOD_TOKEN, "createdAt": php_record["createdAt"], "used": false})) {
        out.push(format!("[create record php] {e}"));
    }
    assert_eq!(php_record["owner"], rust_record["owner"]);
    assert!((php_record["createdAt"].as_i64().unwrap() - rust_record["createdAt"].as_i64().unwrap()).abs() <= 3);
    // Each side's invite redeems on the other side's files: swap the two new files.
    let php_code = php.json()["code"].as_str().unwrap().to_string();
    let rust_code = rust.json()["code"].as_str().unwrap().to_string();
    std::fs::copy(pair.rust_app.join(format!("data_storage/platform-invites/{rust_code}.json")), pair.php_app.join(format!("data_storage/platform-invites/{rust_code}.json"))).unwrap();
    std::fs::copy(pair.php_app.join(format!("data_storage/platform-invites/{php_code}.json")), pair.rust_app.join(format!("data_storage/platform-invites/{php_code}.json"))).unwrap();
    for code in [&php_code, &rust_code] {
        let body = format!(r#"{{"action":"redeem","code":"{code}"}}"#);
        pair.both(handle, "redeem a created invite", "POST", PATH, &refs(&req("10.36.3.1", None)), body.as_bytes(), &mut out).await;
    }
    // The create bucket: 10 per minute.
    let flood = req("10.36.4.1", Some(format!("{consent}; {no_pro}")));
    for i in 0..11 {
        pair.both(handle, &format!("create flood #{i}"), "POST", PATH, &refs(&flood), br#"{"action":"create"}"#, &mut out).await;
    }
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn create_with_a_service_key_goes_to_php() {
    let Some(_guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "service")]).await;
    let cookie = auth_cookie(&pair.secret(), &[]);
    let h = [("Host", HOST), ("X-Forwarded-For", "10.36.9.1"), ("Origin", "http://example.com"), ("Cookie", cookie.as_str())];
    assert!(pair.rust(handle, "POST", PATH, &h, br#"{"action":"create"}"#).await.is_none());
    let mut out = Vec::new();
    pair.both(handle, "redeem stays in Rust", "POST", PATH, &h, br#"{"action":"redeem","code":"x"}"#, &mut out).await;
    _guard.finish(out);
}
