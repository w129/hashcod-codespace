use super::super::platform_period::harness::*;
use super::*;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_ai_chat_gate() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let secret = pair.secret();
    let mut out = Vec::new();
    let origin = format!("http://{HOST}");
    let base = |ip: &str, extra: &[(&str, String)]| {
        let mut v = vec![("Host".to_string(), HOST.to_string()), ("X-Forwarded-For".to_string(), ip.to_string())];
        v.extend(extra.iter().map(|(k, val)| (k.to_string(), val.clone())));
        v
    };
    let auth = auth_cookie(&secret, &[]);
    pair.both(handle, "no origin", "GET", PATH, &refs(&base("10.34.0.1", &[("X-Requested-With", "XMLHttpRequest".into())])), b"", &mut out).await;
    pair.both(handle, "no xhr", "GET", PATH, &refs(&base("10.34.0.1", &[("Origin", origin.clone())])), b"", &mut out).await;
    let cross = base("10.34.0.1", &[("Origin", origin.clone()), ("X-Requested-With", "xmlhttprequest".into()), ("Sec-Fetch-Site", "cross-site".into())]);
    pair.both(handle, "cross-site", "GET", PATH, &refs(&cross), b"", &mut out).await;
    let signed_out = base("10.34.0.1", &[("Origin", origin.clone()), ("X-Requested-With", "XMLHttpRequest".into())]);
    pair.both(handle, "signed out", "GET", PATH, &refs(&signed_out), b"", &mut out).await;
    let ok = base("10.34.0.2", &[("Origin", origin.clone()), ("X-Requested-With", "XMLHttpRequest".into()), ("Cookie", auth)]);
    for i in 0..91 {
        pair.both(handle, &format!("signed in #{i}"), "POST", PATH, &refs(&ok), b"", &mut out).await;
    }
    guard.finish(out);
}
