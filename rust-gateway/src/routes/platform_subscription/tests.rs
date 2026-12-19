use serde_json::json;

use super::super::platform_period::harness::*;
use super::*;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_platform_subscription() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let secret = pair.secret();
    let version = policy_version();
    let mut out = Vec::new();
    let consent = consent_cookie(&secret, &version);
    let period = period_cookie(&secret, &[]);
    let inside = format!("{consent}; {period}");
    let origin = format!("http://{HOST}");
    let req = |ip: &str, cookie: &str| {
        vec![
            ("Host".to_string(), HOST.to_string()),
            ("X-Forwarded-For".to_string(), ip.to_string()),
            ("Origin".to_string(), origin.clone()),
            ("Cookie".to_string(), cookie.to_string()),
        ]
    };
    let ok = req("10.41.0.1", &inside);

    // The guard first (before the security headers), then the API's own checks.
    pair.both(handle, "no consent", "POST", PATH, &refs(&req("10.41.0.2", &period)), br#"{"action":"auth"}"#, &mut out).await;
    pair.both(handle, "no period", "POST", PATH, &refs(&req("10.41.0.3", &consent)), br#"{"action":"auth"}"#, &mut out).await;
    let expired = period_cookie(&secret, &[("expiresAt", json!(1))]);
    pair.both(handle, "expired period", "POST", PATH, &refs(&req("10.41.0.3", &format!("{consent}; {expired}"))), b"{}", &mut out).await;
    pair.both(handle, "method", "GET", PATH, &refs(&ok), b"", &mut out).await;
    let mut cross = refs(&ok);
    cross.push(("Sec-Fetch-Site", "cross-site"));
    pair.both(handle, "cross-site", "POST", PATH, &cross, b"{}", &mut out).await;
    let evil: Vec<(String, String)> = ok.iter().map(|(k, v)| if k == "Origin" { (k.clone(), "http://evil.example".into()) } else { (k.clone(), v.clone()) }).collect();
    pair.both(handle, "foreign origin", "POST", PATH, &refs(&evil), b"{}", &mut out).await;
    pair.both(handle, "bad json", "POST", PATH, &refs(&ok), b"{", &mut out).await;
    pair.both(handle, "empty body", "POST", PATH, &refs(&ok), b"", &mut out).await;
    pair.both(handle, "scalar", "POST", PATH, &refs(&ok), b"7", &mut out).await;
    pair.both(handle, "other action", "POST", PATH, &refs(&ok), br#"{"action":"subscribe"}"#, &mut out).await;
    pair.both(handle, "list body", "POST", PATH, &refs(&ok), br#"["auth"]"#, &mut out).await;

    // auth: the edge's answer goes back without the ticket; a valid ticket is sealed in the admin cookie.
    let now = crate::core::auth::now();
    pair.edge.answer("tokenization.auth", 200, &format!(r#"{{"ok":true,"adminTicket":"tick/€t","expiresAt":{},"role":"admin","n":1.5}}"#, now + 3600));
    pair.both(handle, "auth ok", "POST", PATH, &refs(&ok), r#"{"action":"auth","key":"clave/ñ"}"#.as_bytes(), &mut out).await;
    pair.both(handle, "auth key not string", "POST", PATH, &refs(&ok), br#"{"action":"auth","key":5}"#, &mut out).await;
    pair.edge.answer("tokenization.auth", 200, r#"{"ok":true,"adminTicket":"t","expiresAt":"123"}"#);
    pair.both(handle, "auth ticket without int expiry", "POST", PATH, &refs(&ok), br#"{"action":"auth"}"#, &mut out).await;
    pair.edge.answer("tokenization.auth", 401, r#"{"ok":false,"error":"Clave incorrecta.","adminTicket":"x"}"#);
    pair.both(handle, "auth refused", "POST", PATH, &refs(&ok), br#"{"action":"auth","key":"x"}"#, &mut out).await;
    pair.edge.answer("tokenization.auth", 200, r#"{"0":"a","adminTicket":"t","1":"b"}"#);
    pair.both(handle, "auth answer becomes a list", "POST", PATH, &refs(&ok), br#"{"action":"auth"}"#, &mut out).await;
    pair.edge.answer("tokenization.auth", 200, "not json");
    pair.both(handle, "auth bad answer", "POST", PATH, &refs(&ok), br#"{"action":"auth"}"#, &mut out).await;
    pair.edge.answer("tokenization.auth", 502, r#""down""#);
    pair.both(handle, "auth scalar answer", "POST", PATH, &refs(&ok), br#"{"action":"auth"}"#, &mut out).await;

    // storage_*: the admin ticket from the cookie.
    pair.both(handle, "issue unconfirmed", "POST", PATH, &refs(&ok), br#"{"action":"storage_issue","confirmedPayment":1}"#, &mut out).await;
    pair.both(handle, "inspect without ticket", "POST", PATH, &refs(&ok), br#"{"action":"storage_inspect"}"#, &mut out).await;
    let ticket = |payload: serde_json::Value| format!("hashcod_tokenization_admin_v1={}", secret.seal(&payload));
    let good = ticket(json!({"kind": "tokenization-admin-v1", "host": HOST, "ticket": "T-1", "expiresAt": now + 600}));
    let admin = req("10.41.0.4", &format!("{inside}; {good}"));
    pair.edge.answer("storage.inspect", 200, r#"{"ok":true,"reference":"R","usedMiB":12.5}"#);
    pair.both(handle, "inspect", "POST", PATH, &refs(&admin), br#"{"action":"storage_inspect","reference":"R","grantMiB":"9"}"#, &mut out).await;
    pair.edge.answer("storage.issue", 409, r#"{"ok":false,"error":"Ya emitido."}"#);
    pair.both(handle, "issue", "POST", PATH, &refs(&admin), br#"{"action":"storage_issue","confirmedPayment":true,"reference":"R","grantMiB":512}"#, &mut out).await;
    pair.edge.answer("storage.issue", 200, "<html>");
    pair.both(handle, "issue bad answer", "POST", PATH, &refs(&admin), br#"{"action":"storage_issue","confirmedPayment":true}"#, &mut out).await;
    for (case, payload) in [
        ("expired ticket", json!({"kind": "tokenization-admin-v1", "host": HOST, "ticket": "T", "expiresAt": now - 1})),
        ("other host", json!({"kind": "tokenization-admin-v1", "host": "other.example", "ticket": "T", "expiresAt": now + 600})),
        ("other kind", json!({"kind": "x", "host": HOST, "ticket": "T", "expiresAt": now + 600})),
        ("ticket not string", json!({"kind": "tokenization-admin-v1", "host": HOST, "ticket": 5, "expiresAt": now + 600})),
    ] {
        let h = req("10.41.0.5", &format!("{inside}; {}", ticket(payload)));
        pair.both(handle, case, "POST", PATH, &refs(&h), br#"{"action":"storage_inspect"}"#, &mut out).await;
    }
    guard.finish(out);
}
