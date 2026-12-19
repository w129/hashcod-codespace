//! Parity tests of public_paths.rs against the real PHP app (`platform_period::harness`): the same requests through
//! router.php and through the route's handler (which runs router.php's steps itself), with the files these pages read
//! copied into both apps.

use std::path::Path;

use serde_json::json;

use super::super::platform_period::harness::*;
use super::super::Fut;
use crate::core::{file_body, Ctx, Step};
use crate::State;

/// What `routes::answer` does for these paths (no prelude: `self_prelude`), with a streamed file read into the body so
/// it can be compared. The harness cannot see PHP's own `Connection` header (php -S always closes and adds one), so it
/// is left out on this side too (the cron refusals send `Connection: close`, as `hashcodJsonResponse` does: checked in
/// `c3_parity_cron`).
fn piped<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let Some(route) = super::super::route_for(&ctx.path) else { return Step::Php };
        assert!(super::super::self_prelude(&ctx.path));
        let read = |mut r: crate::core::Reply| {
            if let Some(path) = file_body::take(&mut r) {
                r.body = std::fs::read(path).unwrap();
            }
            r.remove_header("Connection");
            r
        };
        match (route.handler)(state, ctx).await {
            Step::Go(r) => Step::Go(read(r)),
            Step::Halt(r) => Step::Halt(read(r)),
            Step::Php => Step::Php,
        }
    })
}

fn repo() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap()
}

/// Copies a file of the repository into both apps.
fn copy(pair: &Pair, rel: &str) {
    pair.put(rel, &std::fs::read(repo().join(rel)).unwrap());
}

fn remove(pair: &Pair, rel: &str) {
    let _ = std::fs::remove_file(pair.php_app.join(rel));
    let _ = std::fs::remove_file(pair.rust_app.join(rel));
}

fn with(base: &[(String, String)], extra: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut v = base.to_vec();
    v.extend(extra.iter().map(|(k, val)| (k.to_string(), val.to_string())));
    v
}

/// The nonce of a reply's CSP, replaced by `<NONCE>` in its body (pages that print it).
fn nonce_masked(r: &Resp) -> Resp {
    let csp = r.headers.iter().find(|(n, _)| n == "content-security-policy").map(|(_, v)| v.clone()).unwrap_or_default();
    let nonce = csp.split("'nonce-").nth(1).and_then(|s| s.split('\'').next()).unwrap_or("").to_string();
    let body = if nonce.is_empty() { r.body.clone() } else { String::from_utf8_lossy(&r.body).replace(&nonce, "<NONCE>").into_bytes() };
    Resp { status: r.status, headers: r.headers.clone(), body }
}

async fn both_nonce(pair: &Pair, case: &str, method: &str, target: &str, headers: &[(&str, &str)], out: &mut Vec<String>) -> Resp {
    let php = pair.php(method, target, headers, b"").await;
    match pair.rust(piped, method, target, headers, b"").await {
        Some(r) => {
            if let Err(e) = compare(&nonce_masked(&php), &nonce_masked(&r), &pair.secret()) {
                out.push(format!("[{case}] {e}"));
            }
        }
        None => out.push(format!("[{case}] Rust handed the request to PHP (PHP answered {})", php.status)),
    }
    php
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn c3_parity_files_and_pages() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let mut out = Vec::new();
    for rel in [".well-known/security.txt", ".well-known/security-policy.txt", "assets/manual/manual-hashcod-codespace.pdf", "legal-evidence/onapi-marca-hashcod.pdf", "legal-evidence/registro-mercantil.pdf", "googlea70d56fb90b51ee5.html"] {
        copy(&pair, rel);
    }
    for e in std::fs::read_dir(repo().join("docs-site")).unwrap().flatten() {
        if e.path().is_file() {
            copy(&pair, &format!("docs-site/{}", e.file_name().to_string_lossy()));
        }
    }
    pair.put("apk-downloads/pdfcraft.apk", b"PK\x03\x04 a small stand-in for the PdfCraft APK");
    let h = browser("10.61.0.1");
    let r = refs(&h);
    let cases: &[(&str, &str, &str)] = &[
        ("hfm preview", "GET", "/hfm/preview"),
        ("hfm preview HEAD", "HEAD", "/hfm/preview"),
        ("hfm preview POST", "POST", "/hfm/preview"),
        ("hfm preview l8", "GET", "/l8/hfm/preview?x=1"),
        ("validar", "GET", "/validar"),
        ("validar DELETE", "DELETE", "/validar"),
        ("manual", "GET", "/manual.pdf"),
        ("manual HEAD", "HEAD", "/manual.pdf"),
        ("manual POST", "POST", "/manual.pdf"),
        ("legal onapi", "GET", "/legal/onapi.pdf"),
        ("legal onapi download", "GET", "/legal/onapi.pdf?download=1"),
        ("legal mercantil other download", "GET", "/legal/mercantil.pdf?download=yes"),
        ("legal HEAD", "HEAD", "/legal/mercantil.pdf"),
        ("legal POST", "POST", "/legal/onapi.pdf"),
        ("legal missing", "GET", "/legal/rnc.pdf"),
        ("download local", "GET", "/download-local-version"),
        ("download local php", "POST", "/download-local-version.php"),
        ("security.txt", "GET", "/.well-known/security.txt"),
        ("security.txt HEAD", "HEAD", "/.well-known/security.txt"),
        ("security.txt POST", "POST", "/.well-known/security.txt"),
        ("security-policy", "GET", "/.well-known/security-policy.txt"),
        ("security.txt OPTIONS", "OPTIONS", "/.well-known/security.txt"),
        ("assetlinks", "GET", "/.well-known/assetlinks.json"),
        ("assetlinks POST", "POST", "/.well-known/assetlinks.json"),
        ("twindesk apk missing", "GET", "/twindesk/app.apk"),
        ("overview POST", "POST", "/api/public/overview"),
        ("overview HEAD", "HEAD", "/api/public/overview"),
        ("overview OPTIONS", "OPTIONS", "/api/public/overview"),
        ("docs", "GET", "/docs"),
        ("docs slash", "GET", "/docs/"),
        ("docs faq", "GET", "/docs/faq"),
        ("docs faq slash HEAD", "HEAD", "/docs/faq/"),
        ("docs l8", "GET", "/l8-codespace/docs/planes"),
        ("docs POST", "POST", "/docs/soporte"),
        ("figcraft", "GET", "/figcraft"),
        ("figcraft slash", "GET", "/figcraft/"),
        ("installer", "GET", "/instalador-apk"),
        ("installer slash HEAD", "HEAD", "/instalador-apk/"),
        ("installer download", "GET", "/instalador-apk/descargar?app=pdfcraft"),
        ("installer download HEAD", "HEAD", "/instalador-apk/descargar?app=pdfcraft"),
        ("installer download POST", "POST", "/instalador-apk/descargar?app=pdfcraft"),
        ("installer download not built", "GET", "/instalador-apk/descargar?app=wordcraft"),
        ("installer download unknown", "GET", "/instalador-apk/descargar?app=nope"),
        ("installer download none", "GET", "/instalador-apk/descargar"),
        ("google", "GET", "/googlea70d56fb90b51ee5.html"),
        ("google HEAD", "HEAD", "/googlea70d56fb90b51ee5.html"),
        ("TRACE", "TRACE", "/docs"),
        ("cron closed", "GET", "/_cron/constancia-mirror"),
        ("cron closed bad name", "POST", "/_cron/Bad_Name"),
    ];
    for (case, method, target) in cases {
        pair.both(piped, case, method, target, &r, b"", &mut out).await;
    }

    // The TwinDesk APK, once built (a small stand-in).
    pair.put("twindesk-android/dist/twindesk-debug.apk", &vec![7u8; 200_000]);
    for (case, method) in [("twindesk apk", "GET"), ("twindesk apk HEAD", "HEAD"), ("twindesk apk POST", "POST")] {
        pair.both(piped, case, method, "/twindesk/app.apk", &r, b"", &mut out).await;
    }
    // security.txt and the manual, when they are not there.
    remove(&pair, ".well-known/security-policy.txt");
    remove(&pair, "assets/manual/manual-hashcod-codespace.pdf");
    pair.both(piped, "security-policy missing", "GET", "/.well-known/security-policy.txt", &r, b"", &mut out).await;
    pair.both(piped, "manual missing", "GET", "/manual.pdf", &r, b"", &mut out).await;

    // Left to PHP, before any step.
    for target in ["/api/public/overview", "/docs/nope", "/google0000.html", "/legal/onapi.pdf?download[]=1", "/instalador-apk/descargar?app=pdfcraft&app[]=x"] {
        assert!(pair.rust(piped, "GET", target, &r, b"").await.is_none(), "{target}");
    }
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn c3_parity_cron() {
    let Some(guard) = quiet_env().await else { return };
    let secret = "a-cron-secret-of-at-least-24-bytes";
    let pair = Pair::new(&[("HASHCOD_CRON_SECRET", secret)]).await;
    let mut out = Vec::new();
    let h = browser("10.62.0.1");
    let bearer = |v: &str| with(&h, &[("Authorization", v)]);
    pair.both(piped, "no secret given", "GET", "/_cron/constancia-mirror", &refs(&h), b"", &mut out).await;
    pair.both(piped, "wrong secret", "POST", "/_cron/constancia-mirror", &refs(&bearer("Bearer nope")), b"", &mut out).await;
    pair.both(piped, "other scheme", "GET", "/_cron/diagram-cleanup", &refs(&bearer(&format!("Token {secret}"))), b"", &mut out).await;
    pair.both(piped, "bad task name", "GET", "/_cron/Diagram", &refs(&bearer(&format!("Bearer {secret}"))), b"", &mut out).await;
    pair.both(piped, "long task name", "GET", &format!("/_cron/{}", "a".repeat(41)), &refs(&bearer(&format!("Bearer {secret}"))), b"", &mut out).await;
    pair.both(piped, "OPTIONS", "OPTIONS", "/_cron/x", &refs(&h), b"", &mut out).await;
    let route = super::route_for("/_cron/x").unwrap();
    let mut ctx_h = hyper::HeaderMap::new();
    for (k, v) in &h {
        ctx_h.insert(hyper::header::HeaderName::from_bytes(k.as_bytes()).unwrap(), v.parse().unwrap());
    }
    let mut ctx = Ctx {
        method: hyper::Method::GET,
        path: "/_cron/x".into(),
        query: String::new(),
        cookies: Default::default(),
        headers: ctx_h,
        remote_addr: "127.0.0.1".parse().unwrap(),
        body: vec![],
        out: crate::core::Reply::new(),
        env: pair.state.env.clone(),
    };
    match (route.handler)(&pair.state, &mut ctx).await {
        Step::Go(r) => assert_eq!((r.status, r.get_header("Connection")), (401, Some("close"))),
        _ => panic!("the refusal is Rust's"),
    }
    // The right secret runs the job: PHP's.
    for auth in [format!("Bearer {secret}"), format!("bearer  {secret}"), secret.to_string()] {
        assert!(pair.rust(piped, "GET", "/_cron/unknown-task", &refs(&bearer(&auth)), b"").await.is_none(), "{auth}");
    }
    let short = Pair::new(&[("HASHCOD_CRON_SECRET", "short")]).await;
    short.both(piped, "short secret", "GET", "/_cron/x", &refs(&bearer("Bearer short")), b"", &mut out).await;
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn c3_parity_session_pages() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let mut out = Vec::new();
    let secret = pair.secret();
    let now = crate::core::auth::now();
    let signed = format!("{}; {}; {}", consent_cookie(&secret, &policy_version()), auth_cookie(&secret, &[]), period_cookie(&secret, &[]));
    let guest = format!("{}; {}; {}", consent_cookie(&secret, &policy_version()), auth_cookie(&secret, &[("guestUntil", json!(now + 3600))]), guest_cookie(&secret, now + 3600));
    let h = browser("10.63.0.1");
    let signed_h = with(&h, &[("Cookie", signed.as_str())]);
    let guest_h = with(&h, &[("Cookie", guest.as_str())]);

    // The MCSI skill-creation page: without a period, with one, embedded, with its bundles built.
    pair.both(piped, "skills no period", "GET", "/skills-editor", &refs(&h), b"", &mut out).await;
    pair.both(piped, "skills", "GET", "/skills-editor", &refs(&signed_h), b"", &mut out).await;
    pair.both(piped, "skills embed", "GET", "/skills-editor?embed=jupyter", &refs(&signed_h), b"", &mut out).await;
    let stamp = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_797_000_123);
    for (asset, bytes) in [("components/skills-editor.bundle.js", &b"console.log(1)"[..]), ("components/skills-editor.bundle.css", b"body{}")] {
        pair.put(asset, bytes);
        for root in [&pair.php_app, &pair.rust_app] {
            std::fs::File::options().write(true).open(root.join(asset)).unwrap().set_modified(stamp).unwrap();
        }
    }
    let (p, _) = pair.both(piped, "skills built", "GET", "/skills-editor?embed=other", &refs(&signed_h), b"", &mut out).await;
    assert!(p.status == 403 || String::from_utf8_lossy(&p.body).contains("bundle.js?v="), "{}", String::from_utf8_lossy(&p.body));
    assert!(pair.rust(piped, "GET", "/skills-editor?embed[]=jupyter", &refs(&signed_h), b"").await.is_none());

    // The OpencriptG JSON viewer: its period and add-on guards, and the page with its nonce.
    pair.both(piped, "opencriptg no period", "GET", "/json/opencriptg", &refs(&h), b"", &mut out).await;
    pair.both(piped, "opencriptg POST", "POST", "/json/opencriptg", &refs(&signed_h), b"", &mut out).await;
    let (p, _) = pair.both(piped, "opencriptg guest", "GET", "/json/opencriptg", &refs(&guest_h), b"", &mut out).await;
    assert!(String::from_utf8_lossy(&p.body).contains("addon_required"), "{}", String::from_utf8_lossy(&p.body));
    let p = both_nonce(&pair, "opencriptg", "GET", "/json/opencriptg", &refs(&signed_h), &mut out).await;
    assert!(p.status == 200 && String::from_utf8_lossy(&p.body).contains("<style nonce=\""));
    both_nonce(&pair, "opencriptg HEAD", "HEAD", "/json/opencriptg", &refs(&signed_h), &mut out).await;

    // The TwinDesk pairing page: unknown, live and expired codes (the expired record is removed on both sides).
    pair.both(piped, "pair unknown", "GET", "/twindesk/pair/AbCdEf_-123", &refs(&h), b"", &mut out).await;
    let code = "LiveCode_0123456789-xy";
    let rel = |code: &str| format!("data_storage/security/twindesk-pairing/{}.json", crate::core::gates::sha256_hex(code.as_bytes()));
    pair.put(&rel(code), json!({"uid": UID, "status": "pending", "created_at": now, "_stored_at": now, "_ttl": 1200}).to_string().as_bytes());
    let (p, _) = pair.both(piped, "pair live", "GET", &format!("/twindesk/pair/{code}/"), &refs(&h), b"", &mut out).await;
    assert!(String::from_utf8_lossy(&p.body).contains(&format!("/twindesk/pair/{code}\">Ya la instalé")));
    let old = "OldCode_0123456789-xyz";
    pair.put(&rel(old), json!({"uid": UID, "status": "pending", "created_at": 1, "_stored_at": 1, "_ttl": 1200}).to_string().as_bytes());
    let (p, _) = pair.both(piped, "pair expired", "GET", &format!("/l8/twindesk/pair/{old}"), &refs(&h), b"", &mut out).await;
    assert!(String::from_utf8_lossy(&p.body).contains("Código vencido"));
    assert!(!pair.php_app.join(rel(old)).exists() && !pair.rust_app.join(rel(old)).exists(), "the expired record is removed");
    assert!(pair.rust_app.join(rel(code)).exists());
    guard.finish(out);
}
