use serde_json::json;

use super::super::platform_period::harness::*;
use super::*;

#[test]
fn markdown_names() {
    assert!(markdown_name("a.md") && markdown_name("A.MARKDOWN") && !markdown_name("a.md\n") && !markdown_name("a.txt"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_hfm_qr() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let secret = pair.secret();
    let version = policy_version();
    let mut out = Vec::new();
    let inside = format!("{}; {}", consent_cookie(&secret, &version), period_cookie(&secret, &[]));
    let origin = format!("http://{HOST}");
    let req = |ip: &str, cookie: Option<&str>| {
        let mut v = vec![("Host".to_string(), HOST.to_string()), ("X-Forwarded-For".to_string(), ip.to_string()), ("Origin".to_string(), origin.clone())];
        if let Some(c) = cookie {
            v.push(("Cookie".to_string(), c.to_string()));
        }
        v
    };
    let anon = req("10.42.0.1", None);
    let inner = req("10.42.0.2", Some(&inside));
    pair.both(handle, "method", "GET", PATH, &refs(&anon), b"", &mut out).await;
    // (same-site never reaches the API: router.php answers it first, sibling_origin.)
    for site in ["cross-site"] {
        let mut h = refs(&anon);
        h.push(("Sec-Fetch-Site", site));
        pair.both(handle, site, "POST", PATH, &h, br#"{"action":"read"}"#, &mut out).await;
    }
    pair.both(handle, "no origin", "POST", PATH, &refs(&anon)[..2], br#"{"action":"read"}"#, &mut out).await;
    pair.both(handle, "bad json", "POST", PATH, &refs(&anon), b"[", &mut out).await;
    pair.both(handle, "scalar json", "POST", PATH, &refs(&anon), b"true", &mut out).await;
    pair.both(handle, "empty body", "POST", PATH, &refs(&anon), b"  ", &mut out).await;
    pair.both(handle, "other action", "POST", PATH, &refs(&anon), br#"{"action":"write"}"#, &mut out).await;
    pair.both(handle, "read bad token", "POST", PATH, &refs(&anon), br#"{"action":"read","token":"x"}"#, &mut out).await;
    let token = "a".repeat(48);
    pair.both(handle, "read good token", "POST", PATH, &refs(&anon), format!(r#"{{"action":"read","token":"{token}"}}"#).as_bytes(), &mut out).await;
    pair.both(handle, "read token not string", "POST", PATH, &refs(&anon), br#"{"action":"read","token":[1]}"#, &mut out).await;
    pair.both(handle, "issue outside", "POST", PATH, &refs(&anon), br#"{"action":"issue","name":"a.md","doc":"x"}"#, &mut out).await;
    for (case, body) in [
        ("issue", json!({"action": "issue", "name": "notas.md", "doc": "# Hola\nñ", "dark": true})),
        ("issue markdown", json!({"action": "issue", "name": "A.MARKDOWN", "doc": ""})),
        ("issue bad name", json!({"action": "issue", "name": "a.txt", "doc": "x"})),
        ("issue control char", json!({"action": "issue", "name": "a\u{7f}.md", "doc": "x"})),
        ("issue long name", json!({"action": "issue", "name": format!("{}.md", "a".repeat(238)), "doc": "x"})),
        ("issue doc not string", json!({"action": "issue", "name": "a.md", "doc": 5})),
        ("issue big doc", json!({"action": "issue", "name": "a.md", "doc": "x".repeat(262_145)})),
    ] {
        pair.both(handle, case, "POST", PATH, &refs(&inner), &serde_json::to_vec(&body).unwrap(), &mut out).await;
    }
    // Rate limits: issue 20 per minute, read 60 per minute.
    let flood = req("10.42.1.1", Some(&inside));
    for i in 0..21 {
        pair.both(handle, &format!("issue flood #{i}"), "POST", PATH, &refs(&flood), br#"{"action":"issue"}"#, &mut out).await;
    }
    let flood = req("10.42.1.2", None);
    for i in 0..61 {
        pair.both(handle, &format!("read flood #{i}"), "POST", PATH, &refs(&flood), br#"{"action":"read"}"#, &mut out).await;
    }
    guard.finish(out);
}
