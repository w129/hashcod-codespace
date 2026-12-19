//! Parity tests of the routes in ai_access.rs, admin_device_status.rs, health.rs (ready, startup), markdown_tools.rs and
//! turnstile_config.rs against the real PHP app (`platform_period::harness`): the same requests through router.php and
//! through Rust's whole pipeline (`gates::router_prelude` or its gates-only part, then the route's handler).

use serde_json::{json, Value};

use super::platform_period::harness::*;
use super::{Fut, GATES_ONLY};
use crate::core::{gates, Ctx, Step};
use crate::State;

/// What `routes::answer` does with a request once its body is read: the prelude, then the route's handler.
fn piped<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let Some(route) = super::route_for(&ctx.path) else { return Step::Php };
        let prelude = if GATES_ONLY.contains(&ctx.path.as_str()) {
            gates::router_prelude_gates_only(state, ctx).await
        } else {
            gates::router_prelude(state, ctx).await
        };
        match prelude {
            Step::Go(()) => (route.handler)(state, ctx).await,
            Step::Halt(r) => Step::Halt(r),
            Step::Php => Step::Php,
        }
    })
}

fn with(base: &[(String, String)], extra: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut v = base.to_vec();
    v.extend(extra.iter().map(|(k, val)| (k.to_string(), val.to_string())));
    v
}

/// Both sides with random values masked in the bodies; mismatches pushed to `out`.
#[allow(clippy::too_many_arguments)]
async fn both_masked(pair: &Pair, case: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8], keys: &[&str], out: &mut Vec<String>) -> (Resp, Option<Resp>) {
    let php = pair.php(method, target, headers, body).await;
    let rust = pair.rust(piped, method, target, headers, body).await;
    match &rust {
        Some(r) => {
            if let Err(e) = compare(&masked(&php, keys), &masked(r, keys), &pair.secret()) {
                out.push(format!("[{case}] {e}"));
            }
        }
        None => out.push(format!("[{case}] Rust handed the request to PHP (PHP answered {} {})", php.status, String::from_utf8_lossy(&php.body))),
    }
    (php, rust)
}

/// The AI request store of each side, with the per-request random and clock values masked.
fn ai_store(pair: &Pair) -> (Value, Value) {
    let read = |root: &std::path::Path| {
        let raw = std::fs::read(root.join("data_storage/security/ai-requests.json")).unwrap_or_default();
        let mut v: Value = serde_json::from_slice(&raw).unwrap_or(Value::Null);
        if let Value::Array(rows) = &mut v {
            for r in rows.iter_mut().filter_map(Value::as_object_mut) {
                for k in ["id", "secretHash"] {
                    if let Some(x) = r.get_mut(k) {
                        *x = json!("<MASK>");
                    }
                }
                if let Some(x) = r.get_mut("createdAt").filter(|x| x.as_i64().is_some_and(|t| t > 1_700_000_000)) {
                    *x = json!(0);
                }
            }
        }
        (v, raw)
    };
    let (p, praw) = read(&pair.php_app);
    let (r, rraw) = read(&pair.rust_app);
    // The bytes too (escaping, key order), apart from the masked values.
    let shape = |raw: &[u8]| String::from_utf8_lossy(raw).chars().filter(|c| !c.is_ascii_hexdigit()).collect::<String>();
    assert_eq!(shape(&praw), shape(&rraw), "store bytes");
    (p, r)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn b4_parity_ai_access() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("PUBLIC_BASE_URL", "https://agents.example.com/")]).await;
    let mut out = Vec::new();
    let h = browser("10.41.0.1");
    let json_h = with(&h, &[("Content-Type", "application/json")]);
    pair.both(piped, "guide", "GET", "/api/ai-access", &refs(&h), b"", &mut out).await;
    pair.both(piped, "guide POST", "POST", "/api/ai-access", &refs(&json_h), b"{}", &mut out).await;
    pair.both(piped, "guide OPTIONS", "OPTIONS", "/api/ai-access", &refs(&h), b"", &mut out).await;
    pair.both(piped, "request GET", "GET", "/api/ai-access/request", &refs(&h), b"", &mut out).await;
    pair.both(piped, "status GET", "GET", "/api/ai-access/status", &refs(&h), b"", &mut out).await;
    for (case, body) in [
        ("not json", &b"nope"[..]),
        ("empty", b""),
        ("a string", br#""x""#),
        ("a list", b"[1,2]"),
        ("bad email", br#"{"email":"nope","agent":"a","task":"t","plan":"monthly"}"#),
        ("email upper, no agent", br#"{"email":"  Bot@Example.COM ","agent":" \u0001 ","task":"t","plan":"monthly"}"#),
        ("no task", br#"{"email":"bot@example.com","agent":"Agente","task":5,"plan":"monthly"}"#),
        ("bad plan", br#"{"email":"bot@example.com","agent":"Agente","task":"Hacer cosas","plan":"weekly"}"#),
    ] {
        pair.both(piped, case, "POST", "/api/ai-access/request", &refs(&json_h), body, &mut out).await;
    }
    pair.both(piped, "too large", "POST", "/api/ai-access/request", &refs(&json_h), format!(r#"{{"x":"{}"}}"#, "a".repeat(4100)).as_bytes(), &mut out).await;
    let ip2 = browser("10.41.0.2");
    let json2 = with(&ip2, &[("Content-Type", "application/json")]);
    let valid = r#"{"email":"Bot@Example.com","agent":"Agente\tX  ñ","task":"Revisar \n el código","plan":"yearly","reference":"ref/1","contact":"@bot"}"#;
    both_masked(&pair, "valid", "POST", "/api/ai-access/request", &refs(&json2), valid.as_bytes(), &["id", "secret"], &mut out).await;
    let (p, r) = ai_store(&pair);
    assert_eq!(p, r, "store after a request");
    pair.both(piped, "duplicate", "POST", "/api/ai-access/request", &refs(&json2), valid.as_bytes(), &mut out).await;
    let other = r#"{"email":"otro@example.com","agent":"B","task":"T","plan":"monthly"}"#;
    both_masked(&pair, "second", "POST", "/api/ai-access/request", &refs(&json2), other.as_bytes(), &["id", "secret"], &mut out).await;
    let (p, r) = ai_store(&pair);
    assert_eq!(p, r, "store after two requests");
    for n in 0..4 {
        pair.both(piped, &format!("request {n} towards the limit"), "POST", "/api/ai-access/request", &refs(&json2), b"{}", &mut out).await;
    }

    // Status, from a store both sides share.
    let secret = "0123456789abcdef0123456789abcdef0123456789abcdef";
    let hash = crate::core::ai_access::secret_hash(secret);
    let now = crate::core::auth::now();
    let store = json!([
        {"email": "a@example.com", "id": "00000000000000aa", "secretHash": hash, "status": "pending", "createdAt": now, "decidedAt": 0, "note": ""},
        {"email": "b@example.com", "id": "00000000000000bb", "secretHash": hash, "status": "approved", "createdAt": now, "decidedAt": now, "note": "x"},
        {"email": "c@example.com", "id": "00000000000000cc", "secretHash": hash, "status": "rejected", "createdAt": now, "decidedAt": now, "note": "No / ñ"},
        {"email": "d@example.com", "id": "00000000000000dd", "secretHash": hash, "status": "rejected", "createdAt": 1, "decidedAt": 1, "note": 7},
        "junk",
        {"id": "00000000000000ee", "secretHash": hash, "status": "weird"}
    ]);
    pair.put("data_storage/security/ai-requests.json", store.to_string().as_bytes());
    let ip3 = browser("10.41.0.3");
    let json3 = with(&ip3, &[("Content-Type", "application/json")]);
    for id in ["00000000000000aa", "00000000000000bb", "00000000000000cc", "00000000000000dd", "00000000000000ee", "00000000000000ff"] {
        let body = format!(r#"{{"id":"{id}","secret":"{secret}"}}"#);
        pair.both(piped, &format!("status {id}"), "POST", "/api/ai-access/status", &refs(&json3), body.as_bytes(), &mut out).await;
    }
    pair.both(piped, "status wrong secret", "POST", "/api/ai-access/status", &refs(&json3), format!(r#"{{"id":"00000000000000aa","secret":"{}"}}"#, "f".repeat(48)).as_bytes(), &mut out).await;
    pair.both(piped, "status bad id", "POST", "/api/ai-access/status", &refs(&json3), br#"{"id":"XYZ","secret":5}"#, &mut out).await;
    // A request that drops the old decided row and keeps the rest.
    let ip4 = browser("10.41.0.4");
    let json4 = with(&ip4, &[("Content-Type", "application/json")]);
    both_masked(&pair, "request purges", "POST", "/api/ai-access/request", &refs(&json4), br#"{"email":"e@example.com","agent":"E","task":"T","plan":"monthly"}"#, &["id", "secret"], &mut out).await;
    let (p, r) = ai_store(&pair);
    assert_eq!(p, r, "store after a purge");

    // Left to PHP.
    let multipart = with(&ip4, &[("Content-Type", "multipart/form-data; boundary=x")]);
    assert!(pair.rust(piped, "POST", "/api/ai-access/status", &refs(&multipart), b"--x--").await.is_none());
    pair.put("data_storage/security/ai-requests.json", br#"[{"status":"approved","decidedAt":"5"}]"#);
    assert!(pair.rust(piped, "POST", "/api/ai-access/request", &refs(&json4), br#"{"email":"f@example.com","agent":"F","task":"T","plan":"monthly"}"#).await.is_none());
    assert!(pair.rust(piped, "POST", "/api/ai-access/request", &refs(&json4), br#"{"email":"\"q\"@example.com","agent":"F","task":"T","plan":"monthly"}"#).await.is_none());
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn b4_parity_admin_device_status() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let mut out = Vec::new();
    let path = "/api/admin-device/status";
    let rp = |ip: &str, extra: &[(&str, &str)]| {
        let mut v = vec![("Host".to_string(), "hashcodcodespace.dev".to_string()), ("X-Forwarded-For".to_string(), ip.to_string())];
        v.extend(extra.iter().map(|(k, val)| (k.to_string(), val.to_string())));
        v
    };
    pair.both(piped, "foreign host", "GET", path, &refs(&browser("10.42.0.1")), b"", &mut out).await;
    pair.both(piped, "same-origin fetch", "GET", path, &refs(&rp("10.42.0.2", &[("Sec-Fetch-Site", "same-origin")])), b"", &mut out).await;
    pair.both(piped, "no fetch metadata", "GET", path, &refs(&rp("10.42.0.2", &[])), b"", &mut out).await;
    pair.both(piped, "own origin", "GET", path, &refs(&rp("10.42.0.3", &[("Origin", "https://hashcodcodespace.dev")])), b"", &mut out).await;
    pair.both(piped, "other origin", "GET", path, &refs(&rp("10.42.0.3", &[("Origin", "https://evil.example")])), b"", &mut out).await;
    pair.both(piped, "with an admin ticket outside the network", "GET", path, &refs(&rp("10.42.0.3", &[("Sec-Fetch-Site", "same-origin"), ("Cookie", "__Host-hashcod_admin_ticket=abc.def; __Host-hashcod_admin=xyz")])), b"", &mut out).await;
    pair.both(piped, "POST outside", "POST", path, &refs(&rp("10.42.0.4", &[("Origin", "https://hashcodcodespace.dev"), ("Content-Type", "application/json")])), b"{}", &mut out).await;
    pair.both(piped, "POST no origin", "POST", path, &refs(&rp("10.42.0.4", &[("Sec-Fetch-Site", "same-origin")])), b"{}", &mut out).await;
    pair.both(piped, "PUT outside", "PUT", path, &refs(&rp("10.42.0.4", &[("Origin", "https://hashcodcodespace.dev")])), b"", &mut out).await;
    pair.both(piped, "OPTIONS", "OPTIONS", path, &refs(&rp("10.42.0.5", &[])), b"", &mut out).await;
    for n in 0..181 {
        let (php, _) = pair.both(piped, &format!("poll {n}"), "GET", path, &refs(&rp("10.42.0.6", &[("Sec-Fetch-Site", "same-origin")])), b"", &mut out).await;
        if php.status == 429 {
            break;
        }
    }
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn b4_parity_health() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let mut out = Vec::new();
    let h = browser("10.43.0.1");
    for path in ["/health/ready", "/health/startup", "/health/live"] {
        pair.both(piped, &format!("GET {path}"), "GET", path, &refs(&h), b"", &mut out).await;
        pair.both(piped, &format!("HEAD {path}"), "HEAD", path, &refs(&h), b"", &mut out).await;
        pair.both(piped, &format!("POST {path}"), "POST", path, &refs(&h), b"", &mut out).await;
        pair.both(piped, &format!("OPTIONS {path}"), "OPTIONS", path, &refs(&h), b"", &mut out).await;
    }
    let (php, rust) = pair.files("");
    let probes = |v: &Vec<(String, Vec<u8>)>| v.iter().filter(|(n, _)| n.starts_with(".health-")).count();
    assert_eq!((probes(&php), probes(&rust)), (0, 0), "the probe files are removed");
    drop(pair);
    let pair = Pair::new(&[("SUPABASE_URL", "https://x.supabase.co"), ("SUPABASE_ANON_KEY", "anon")]).await;
    for path in ["/health/ready", "/health/startup"] {
        assert!(pair.rust(piped, "GET", path, &refs(&h), b"").await.is_none(), "{path} with Supabase configured stays in PHP");
    }
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn b4_parity_turnstile_config() {
    let Some(guard) = quiet_env().await else { return };
    let mut out = Vec::new();
    let path = "/api/cloudflare/turnstile/config";
    for (round, vars) in [vec![], vec![("CF_TURNSTILE_SITE_KEY", "\"0x4AAA/site\""), ("CF_TURNSTILE_SECRET_KEY", "secret")], vec![("CF_TURNSTILE_SITE_KEY", "only-site")]].into_iter().enumerate() {
        let pair = Pair::new(&vars).await;
        let h = browser(&format!("10.44.{round}.1"));
        // The database api.php opens: PHP creates it on the first request; until then Rust leaves the route to PHP.
        assert!(pair.rust(piped, "GET", path, &refs(&h), b"").await.is_none(), "no database yet");
        let first = pair.php("GET", path, &refs(&h), b"").await;
        assert_eq!(first.status, 200);
        let db = std::fs::read(pair.php_app.join("data_storage/super_database.sqlite")).unwrap();
        pair.put("data_storage/super_database.sqlite", &db);
        assert!(!pair.rust_app.join("data_storage/uploads").exists());
        pair.both(piped, "config", "GET", path, &refs(&h), b"", &mut out).await;
        pair.both(piped, "config POST", "POST", path, &refs(&with(&h, &[("Content-Type", "application/json")])), b"{}", &mut out).await;
        let (php_files, rust_files) = pair.files("");
        // The rate counters (data_storage/security, and data_storage/cache for PHP without APCu as here) are the security
        // layer's, compared in its own tests (and other tests may move Rust's with HASHCOD_SECURITY_DIR).
        let names = |v: &Vec<(String, Vec<u8>)>| v.iter().map(|(n, _)| n.clone()).filter(|n| n != "cache" && n != "security").collect::<Vec<_>>();
        assert_eq!(names(&php_files), names(&rust_files), "data_storage entries");
        assert!(pair.rust_app.join("uploads").is_dir() && pair.php_app.join("uploads").is_dir());
        assert!(pair.rust(piped, "GET", path, &refs(&with(&h, &[("Accept-Encoding", "gzip, br")])), b"").await.is_none(), "gzip stays in PHP");
        // The Turnstile bucket (180 a minute, counted twice per request): the 429 comes from either bootstrap.
        let hb = browser(&format!("10.44.{round}.9"));
        for n in 0..95 {
            let (php, _) = pair.both(piped, &format!("burst {n}"), "GET", path, &refs(&hb), b"", &mut out).await;
            if php.status == 429 {
                break;
            }
        }
    }
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn b4_parity_markdown_tools() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let mut out = Vec::new();
    let secret = pair.secret();
    let path = "/api/markdown-tools";
    let now = crate::core::auth::now();
    let cookies = format!("{}; {}", consent_cookie(&secret, &policy_version()), period_cookie(&secret, &[("proExpiresAt", json!(now + 86400))]));
    let free = format!("{}; {}", consent_cookie(&secret, &policy_version()), period_cookie(&secret, &[]));
    let h = browser("10.45.0.1");
    pair.edge.answer("files.list", 200, r#"{"ok":true,"files":[{"id":"1","name":"a/b é"}]}"#);
    pair.both(piped, "no period", "POST", path, &refs(&with(&h, &[("Content-Type", "application/json")])), br#"{"action":"lint","content":"x"}"#, &mut out).await;
    pair.both(piped, "free period", "POST", path, &refs(&with(&h, &[("Cookie", &free)])), br#"{"action":"lint"}"#, &mut out).await;
    let pro = with(&h, &[("Cookie", &cookies), ("Content-Type", "application/json")]);
    pair.both(piped, "no X-Requested-With", "POST", path, &refs(&pro), br##"{"action":"lint","content":"# hi"}"##, &mut out).await;
    let xhr = with(&pro, &[("X-Requested-With", "XMLHttpRequest"), ("Origin", "http://example.com")]);
    pair.both(piped, "the Files list", "POST", path, &refs(&xhr), br##"{"action":"lint","content":"# hi"}"##, &mut out).await;
    pair.both(piped, "GET", "GET", path, &refs(&with(&h, &[("Cookie", &cookies)])), b"", &mut out).await;
    pair.both(piped, "unknown files action", "GET", &format!("{path}?action=zip"), &refs(&with(&h, &[("Cookie", &cookies)])), b"", &mut out).await;
    pair.both(piped, "bad json", "POST", path, &refs(&xhr), b"{nope", &mut out).await;
    pair.both(piped, "PUT", "PUT", path, &refs(&with(&h, &[("Cookie", &cookies)])), b"", &mut out).await;
    assert!(pair.rust(piped, "POST", &format!("{path}?action=prepare"), &refs(&xhr), b"{}").await.is_none(), "a Files upload stays in PHP");
    guard.finish(out);
}
