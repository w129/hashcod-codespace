use serde_json::json;

use super::super::platform_period::harness::*;
use super::*;

#[test]
fn ua_and_client_hashes() {
    // php -r 'echo substr(hash("sha256", "Mozilla/5.0"), 0, 32), " ", hash_hmac("sha256", "policy-consent|10.0.0.1", "k");'
    let php = std::process::Command::new("php")
        .args(["-r", r#"echo substr(hash("sha256", "Mozilla/5.0"), 0, 32), " ", hash_hmac("sha256", "policy-consent|10.0.0.1", "k");"#])
        .output();
    if let Some(out) = php.ok().filter(|o| o.status.success()) {
        let text = String::from_utf8(out.stdout).unwrap();
        let (ua, client) = text.split_once(' ').unwrap();
        assert_eq!(client, client_hash(b"k", "10.0.0.1"));
        let map = {
            let mut m = hyper::HeaderMap::new();
            m.insert("user-agent", "Mozilla/5.0".parse().unwrap());
            m
        };
        let ctx = crate::core::Ctx {
            method: hyper::Method::GET,
            path: "/".into(),
            query: String::new(),
            cookies: Default::default(),
            headers: map,
            remote_addr: "127.0.0.1".parse().unwrap(),
            body: vec![],
            out: crate::core::Reply::new(),
            env: std::sync::Arc::new(crate::core::env::Env { app_dir: "/nonexistent".into(), secrets_dir: "/nonexistent".into() }),
        };
        assert_eq!(ua, ua_hash(&ctx));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_policy_consent() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let secret = pair.secret();
    let version = policy_version();
    let mut out = Vec::new();
    let h = browser("10.32.0.1");
    let with = |extra: &[(&str, String)]| {
        let mut v = h.clone();
        v.extend(extra.iter().map(|(k, val)| (k.to_string(), val.clone())));
        v
    };
    let consent = consent_cookie(&secret, &version);
    let old = consent_cookie(&secret, "2020.01.01-1");
    let origin = format!("http://{HOST}");

    pair.both(handle, "get none", "GET", PATH, &refs(&h), b"", &mut out).await;
    pair.both(handle, "get accepted", "GET", PATH, &refs(&with(&[("Cookie", consent.clone())])), b"", &mut out).await;
    pair.both(handle, "get old version", "GET", PATH, &refs(&with(&[("Cookie", old.clone())])), b"", &mut out).await;
    pair.both(handle, "method", "DELETE", PATH, &refs(&h), b"", &mut out).await;
    pair.both(handle, "post no origin", "POST", PATH, &refs(&h)[..2], b"{}", &mut out).await;
    pair.both(handle, "foreign origin", "GET", PATH, &refs(&with(&[("Origin", "http://evil.example".into())])), b"", &mut out).await;
    let mut cross = refs(&h)[..2].to_vec();
    cross.push(("Sec-Fetch-Site", "cross-site"));
    pair.both(handle, "cross-site", "GET", PATH, &cross, b"", &mut out).await;
    let ho = with(&[("Origin", origin.clone()), ("User-Agent", "Mozilla/5.0 (Prueba ñ)".into())]);
    pair.both(handle, "too large", "POST", PATH, &refs(&ho), &[b' '; 600], &mut out).await;
    pair.both(handle, "bad json", "POST", PATH, &refs(&ho), b"[", &mut out).await;
    pair.both(handle, "not accepted", "POST", PATH, &refs(&ho), br#"{"accept":1}"#, &mut out).await;
    pair.both(handle, "wrong version", "POST", PATH, &refs(&ho), br#"{"accept":true,"version":"1"}"#, &mut out).await;
    let accept = serde_json::to_vec(&json!({"accept": true, "version": version})).unwrap();
    let hoc = with(&[("Origin", origin.clone()), ("Cookie", consent.clone())]);
    pair.both(handle, "already accepted", "POST", PATH, &refs(&hoc), &accept, &mut out).await;
    pair.edge.answer("policy.consent", 200, r#"{"ok":true,"receipt":"abcdef01-2345-6789-abcd-ef0123456789","acceptedAt":1797600000}"#);
    let (php, _) = pair.both(handle, "accept", "POST", PATH, &refs(&ho), &accept, &mut out).await;
    assert!(php.cookie("hashcod_policy_consent_v1").is_some(), "PHP set the consent cookie: {:?}", php.headers);
    pair.both(handle, "accept over an old cookie", "POST", PATH, &refs(&with(&[("Origin", origin.clone()), ("Cookie", old)])), &accept, &mut out).await;
    pair.edge.answer("policy.consent", 500, r#"{"ok":false}"#);
    pair.both(handle, "edge error", "POST", PATH, &refs(&ho), &accept, &mut out).await;
    pair.edge.answer("policy.consent", 200, r#"{"ok":true,"receipt":"ABCDEF01-2345-6789-abcd-ef0123456789","acceptedAt":1797600000}"#);
    pair.both(handle, "edge bad receipt", "POST", PATH, &refs(&ho), &accept, &mut out).await;
    pair.edge.answer("policy.consent", 200, r#"{"ok":true,"receipt":"abcdef01-2345-6789-abcd-ef0123456789","acceptedAt":"1797600000"}"#);
    pair.both(handle, "edge string time", "POST", PATH, &refs(&ho), &accept, &mut out).await;
    // A signed-in visitor without a service key: the account part does nothing in PHP either.
    pair.edge.answer("policy.consent", 200, r#"{"ok":true,"receipt":"abcdef01-2345-6789-abcd-ef0123456789","acceptedAt":1797600000}"#);
    pair.both(handle, "accept signed in", "POST", PATH, &refs(&with(&[("Origin", origin.clone()), ("Cookie", auth_cookie(&secret, &[]))])), &accept, &mut out).await;
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn account_sync_goes_to_php() {
    let Some(_guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "service")]).await;
    let mut h = browser("10.32.0.2");
    h.push(("Cookie".into(), auth_cookie(&pair.secret(), &[])));
    assert!(pair.rust(handle, "GET", PATH, &refs(&h), b"").await.is_none());
    let mut out = Vec::new();
    pair.both(handle, "no session", "GET", PATH, &refs(&browser("10.32.0.3")), b"", &mut out).await;
    _guard.finish(out);
}

/// router.php's rewrite puts these APIs in the security layer's admin-device `status` bucket: 180 per minute per IP.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_status_bucket_limit() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let mut out = Vec::new();
    let h = browser("10.32.0.9");
    for i in 0..182 {
        pair.both(handle, &format!("poll #{i}"), "GET", PATH, &refs(&h), b"", &mut out).await;
    }
    let last = pair.rust(handle, "GET", PATH, &refs(&h), b"").await.unwrap();
    assert_eq!(last.status, 429, "{}", String::from_utf8_lossy(&last.body));
    guard.finish(out);
}
