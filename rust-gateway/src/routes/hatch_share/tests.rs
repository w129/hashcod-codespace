use serde_json::{json, Value};

use super::super::platform_period::harness::*;
use super::*;

/// Stored share files with `createdAt` masked (each side stamps its own second).
fn shares(pair: &Pair) -> (Vec<(String, Value)>, Vec<(String, Value)>) {
    let fix = |files: Vec<(String, Vec<u8>)>| {
        files
            .into_iter()
            .map(|(n, raw)| {
                let mut v: Value = serde_json::from_slice(&raw).unwrap_or(Value::String(String::from_utf8_lossy(&raw).into_owned()));
                if let Some(c) = v.get_mut("createdAt") {
                    assert!(c.as_str().is_some_and(|s| s.len() == 20 && s.ends_with('Z')), "createdAt {c}");
                    *c = json!("<T>");
                }
                (n, v)
            })
            .collect::<Vec<_>>()
    };
    let (p, r) = pair.files("hatch-share");
    (fix(p), fix(r))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_hatch_share() {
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
    let viewer = req("10.44.0.1", &consent);
    let check = |slug: &str| format!("{PATH}?action=check&slug={slug}");

    pair.both(handle, "method", "PUT", PATH, &refs(&viewer), b"", &mut out).await;
    pair.both(handle, "no origin", "GET", &check("abc"), &refs(&viewer)[..2], b"", &mut out).await;
    let mut cross = refs(&viewer);
    cross.push(("Sec-Fetch-Site", "cross-site"));
    pair.both(handle, "cross-site", "GET", &check("abc"), &cross, b"", &mut out).await;
    pair.both(handle, "no consent", "GET", &check("abc"), &refs(&req("10.44.0.2", "")), b"", &mut out).await;
    assert!(pair.rust(handle, "GET", &format!("{PATH}?action[]=check"), &refs(&viewer), b"").await.is_none(), "array parameters stay in PHP");

    pair.put("data_storage/hatch-share/taken.json", br#"{"code":"x"}"#);
    pair.put("data_storage/hatch-share/broken.json", b"{nope");
    pair.put("data_storage/hatch-share/empty.json", b"");
    pair.put("data_storage/hatch-share/scalar.json", b"5");
    for (case, target) in [
        ("check free", check("free-slug")),
        ("check default action", format!("{PATH}?slug=free")),
        ("check trimmed", check("%20%20MiXed%20")),
        ("check reserved", check("review-scientific-article")),
        ("check invalid", check("-bad")),
        ("check no slug", format!("{PATH}?action=check")),
        ("check taken", check("taken")),
        ("check broken file", check("broken")),
        ("check empty file", check("empty")),
        ("check scalar file", check("scalar")),
        ("other action", format!("{PATH}?action=list")),
        ("empty action", format!("{PATH}?action=")),
        ("create by GET", format!("{PATH}?action=create")),
    ] {
        pair.both(handle, case, "GET", &target, &refs(&viewer), b"", &mut out).await;
    }
    pair.both(handle, "check by POST", "POST", &check("taken"), &refs(&viewer), br#"{"action":"check"}"#, &mut out).await;
    pair.both(handle, "POST other action", "POST", PATH, &refs(&viewer), br#"{"action":["x"]}"#, &mut out).await;
    pair.both(handle, "POST bad json", "POST", PATH, &refs(&viewer), b"{", &mut out).await;
    pair.both(handle, "create without pro", "POST", PATH, &refs(&req("10.44.0.3", &free)), br#"{"slug":"a1","code":"x"}"#, &mut out).await;
    pair.both(handle, "create without period", "POST", PATH, &refs(&viewer), br#"{"slug":"a1","code":"x"}"#, &mut out).await;

    let author = req("10.44.1.1", &pro);
    let cases: Vec<(&str, Value)> = vec![
        ("invalid slug", json!({"slug": "Bad_Slug", "code": "x"})),
        ("slug not string", json!({"slug": 5, "code": "x"})),
        ("no code", json!({"slug": "no-code"})),
        ("code too long", json!({"slug": "long", "code": "x".repeat(80_001)})),
        ("old code too long", json!({"slug": "long", "code": "x", "oldCode": "y".repeat(80_001)})),
        ("code share", json!({"slug": " My-Share ", "code": "fn main() {}\n", "oldCode": "fn main(){}", "lang": "rust", "filename": "main.rs", "label": "Mi código / ñ"})),
        ("taken", json!({"slug": "my-share", "code": "again"})),
        ("reserved", json!({"slug": "review-scientific-article", "code": "x"})),
        ("defaults", json!({"slug": "defaults", "code": "x", "lang": 3, "filename": "", "label": ""})),
        ("cut inside a character", json!({"slug": "cut", "code": "x", "lang": format!("{}ñ", "a".repeat(39))})),
        ("long fields", json!({"slug": "long-fields", "code": "x", "filename": "f".repeat(130), "label": "l".repeat(90)})),
        ("tust", json!({"action": "create", "slug": "tust-1", "label": "Mi pila", "files": [
            {"id": "a1", "filename": "a.rs", "label": "A", "lang": "rust", "code": "1"},
            {"id": "b-2", "filename": "b.py", "label": "", "lang": "", "code": "ñ"}]})),
        ("tust default label", json!({"slug": "tust-2", "files": [{"id": "a", "filename": "a", "label": "", "lang": "", "code": ""}]})),
        ("tust null label", json!({"slug": "tust-3", "label": null, "files": [{"id": "a", "filename": "a", "label": "", "lang": "", "code": ""}]})),
        ("tust extra key", json!({"slug": "tust-4", "x": 1, "files": [{"id": "a", "filename": "a", "label": "", "lang": "", "code": ""}]})),
        ("tust bad file", json!({"slug": "tust-5", "files": [{"id": "a", "filename": "../a", "label": "", "lang": "", "code": ""}]})),
        ("tust empty", json!({"slug": "tust-6", "files": []})),
        ("tust null files", json!({"slug": "tust-7", "files": null})),
        ("tust label control", json!({"slug": "tust-8", "label": "a\tb", "files": [{"id": "a", "filename": "a", "label": "", "lang": "", "code": ""}]})),
        ("tust keyed list", json!({"slug": "tust-9", "files": {"0": {"id": "a", "filename": "a", "label": "", "lang": "", "code": ""}}})),
    ];
    for (i, (case, body)) in cases.into_iter().enumerate() {
        let h = req(&format!("10.44.2.{i}"), &pro);
        pair.both(handle, case, "POST", PATH, &refs(&h), &serde_json::to_vec(&body).unwrap(), &mut out).await;
    }
    let (p, r) = shares(&pair);
    assert_eq!(p, r, "share files");
    assert!(p.iter().any(|(n, _)| n == "my-share.json") && p.iter().any(|(n, _)| n == "tust-1.json"));

    // Rate limits: create 20 per minute, check 60 per minute.
    for i in 0..21 {
        pair.both(handle, &format!("create flood #{i}"), "POST", PATH, &refs(&author), br#"{"slug":"-"}"#, &mut out).await;
    }
    let flood = req("10.44.3.1", &consent);
    for i in 0..61 {
        pair.both(handle, &format!("check flood #{i}"), "GET", &check("x"), &refs(&flood), b"", &mut out).await;
    }
    guard.finish(out);
}
