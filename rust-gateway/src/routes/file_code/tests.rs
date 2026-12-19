use serde_json::json;

use super::super::platform_period::harness::*;
use super::*;

#[test]
fn registry_key_matches_php() {
    if !php_available() {
        return;
    }
    let code = crate::core::file_code::draw();
    let script = format!(
        "$s = hash('sha256', 'hc|mldsa87|v2|{KEY}', true); echo hash_hmac('sha256', 'hashcod-file-code-v1|{code}', $s);"
    );
    let out = std::process::Command::new("php").args(["-r", &script]).output().unwrap();
    let secret = *crate::seal::Secret::from_value(KEY).key();
    assert_eq!(String::from_utf8(out.stdout).unwrap(), crate::core::file_code::key(&secret, &code));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_file_code() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let secret = pair.secret();
    let version = policy_version();
    let mut out = Vec::new();
    let consent = consent_cookie(&secret, &version);
    let now = crate::core::auth::now();
    let pro = format!("{consent}; {}", period_cookie(&secret, &[("proExpiresAt", json!(now + 3600))]));
    let free = format!("{consent}; {}", period_cookie(&secret, &[]));
    let origin = format!("http://{HOST}");
    let req = |ip: &str, cookie: &str| {
        vec![("Host".to_string(), HOST.to_string()), ("X-Forwarded-For".to_string(), ip.to_string()), ("Origin".to_string(), origin.clone()), ("Cookie".to_string(), cookie.to_string())]
    };
    let ok = req("10.43.0.1", &pro);
    pair.both(handle, "method", "GET", PATH, &refs(&ok), b"", &mut out).await;
    pair.both(handle, "no origin", "POST", PATH, &refs(&ok)[..2], br#"{"action":"issue"}"#, &mut out).await;
    pair.both(handle, "no consent", "POST", PATH, &refs(&req("10.43.0.2", "")), br#"{"action":"issue"}"#, &mut out).await;
    pair.both(handle, "no pro", "POST", PATH, &refs(&req("10.43.0.3", &free)), br#"{"action":"issue"}"#, &mut out).await;
    pair.both(handle, "bad json", "POST", PATH, &refs(&ok), b"{", &mut out).await;
    pair.both(handle, "scalar", "POST", PATH, &refs(&ok), b"1", &mut out).await;
    pair.both(handle, "empty body", "POST", PATH, &refs(&ok), b"", &mut out).await;
    pair.both(handle, "other action", "POST", PATH, &refs(&ok), br#"{"action":"steal"}"#, &mut out).await;
    assert!(pair.rust(handle, "POST", PATH, &refs(&ok), br#"{"action":"contact","code":"x"}"#).await.is_none(), "contact stays in PHP");

    // Issue: a fresh code on each side, recorded in the registry under its HMAC with the issue time.
    let (php, rust) = (pair.php("POST", PATH, &refs(&ok), br#"{"action":"issue"}"#).await, pair.rust(handle, "POST", PATH, &refs(&ok), br#"{"action":"issue"}"#).await.unwrap());
    if let Err(e) = compare(&masked(&php, &["code"]), &masked(&rust, &["code"]), &secret) {
        out.push(format!("[issue] {e}"));
    }
    let key = *secret.key();
    for (who, resp, app) in [("PHP", &php, &pair.php_app), ("Rust", &rust, &pair.rust_app)] {
        let code = resp.json()["code"].as_str().unwrap_or("").to_string();
        if resp.status != 200 {
            continue; // a peak pause answered both sides the same way
        }
        assert_eq!(crate::core::file_code::normalize(&code), code, "{who}: a canonical code");
        let file = app.join("data_storage/security/file-codes/issued").join(crate::core::file_code::key(&key, &code));
        let at: i64 = std::fs::read_to_string(&file).unwrap_or_else(|_| panic!("{who}: registry file")).parse().unwrap();
        assert!((at - now).abs() <= 5, "{who}: issue time");
    }
    // The issue bucket: 120 per 10 minutes (the action is checked first, so only issues count).
    let flood = req("10.43.1.1", &pro);
    let mut last = 0;
    for i in 0..121 {
        let php = pair.php("POST", PATH, &refs(&flood), br#"{"action":"issue"}"#).await;
        let rust = pair.rust(handle, "POST", PATH, &refs(&flood), br#"{"action":"issue"}"#).await.unwrap();
        if let Err(e) = compare(&masked(&php, &["code"]), &masked(&rust, &["code"]), &secret) {
            out.push(format!("[flood #{i}] {e}"));
        }
        last = php.status;
    }
    assert!(last == 429 || last == 503, "the bucket fills ({last})");
    guard.finish(out);
}
