//! Tests of routes/browser_apps.rs and the shared harness of routes/jupyter.rs: the real router.php under `php -S`
//! (every step it runs before the apps) next to the Rust handler, on a copy of the app with built apps faked in it.
//!
//! The parity tests (`c4parity_*`, `#[ignore]`) run in a child process with a clean environment, one at a time, as
//! `parity_c4_routes` starts them. Skipped without `php`.

use std::process::Command;

use serde_json::{json, Value};

use super::*;
use crate::core::b2_harness::{self as b2, App, Php, Resp};
use crate::core::r5_harness::{assert_same, no_mask, php_available};
use crate::seal::Secret;

const ENV_VARS: &[&str] = &[
    "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SECURITY_DIR", "HASHCOD_CACHE_DIR", "HASHCOD_SHARED_CLOUD_URL",
    "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_PUBLISHABLE_KEY", "DESKCOMM_CRM_URL",
    "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY", "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN", "HASHCOD_STATE_DATABASE_URL",
    "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "HASHCOD_REQUIRE_LOGIN",
    "L8_DATA_ENCRYPTION_KEY", "HASHCOD_VPN_GATE", "HASHCOD_VPN_GATE_ALLOW", "APP_ENV", "HASHCOD_VPN_GATE_STUB", "HASHCOD_PQC_ACTION_ENFORCE", "IPQS_API_KEY",
    "HASHCOD_PROJECTS_DOMAIN", "HASHCOD_JUPYTER_DIR", "HASHCOD_JUPYTER_OPEN", "HASHCOD_ADDONS_OPEN", "HASHCOD_PEAK_OFF", "HASHCOD_TRIAL_DAYS",
];

#[test]
fn parity_c4_routes() {
    if !php_available() {
        eprintln!("php not on PATH: the PHP parity tests of the browser apps and Jupyter are skipped");
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let mut cmd = Command::new(exe);
    cmd.args(["c4parity_", "--ignored", "--test-threads=1"]).env("C4_PARITY_CHILD", "1");
    for v in ENV_VARS {
        cmd.env_remove(v);
    }
    let out = cmd.output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "PHP parity tests failed:\n{text}");
    assert!(text.contains("test result: ok"), "{text}");
    eprintln!("{}", text.lines().filter(|l| l.contains("c4parity_") || l.contains("test result")).collect::<Vec<_>>().join("\n"));
}

pub fn in_child() -> bool {
    std::env::var("C4_PARITY_CHILD").is_ok()
}

pub const HOST: &str = b2::HOST;
pub const UID: &str = "0b5e6f2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
pub const VISITOR: &str = "00112233445566778899aabbccddeeff";

fn seal(v: Value) -> String {
    Secret::from_value(b2::ACCESS).seal(&v)
}

pub fn consent() -> String {
    format!(
        "hashcod_policy_consent_v1={}",
        seal(json!({"kind": "policy-consent-v1", "host": HOST, "version": crate::core::gates::POLICY_CONSENT_VERSION, "receipt": "0123abcd-0123-4567-89ab-0123456789ab", "acceptedAt": auth::now() - 10}))
    )
}

pub fn period(pro: bool) -> String {
    let now = auth::now();
    let mut p = json!({"kind": "platform-period-v1", "host": HOST, "state": "active", "days": 30, "expiresAt": now + 86400, "token": "tok"});
    if pro {
        p["proExpiresAt"] = json!(now + 86400);
    }
    format!("hashcod_platform_period_v1={}", seal(p))
}

/// The cookies of a visitor in an active period (with a session and a fixed visitor id when `session`).
pub fn cookies(pro: bool, session: bool) -> String {
    let mut c = vec![consent(), period(pro)];
    if session {
        c.push(b2::session(UID, 0));
        c.push(b2::visitor(VISITOR));
    }
    c.join("; ")
}

/// `Host` and `Cookie` headers.
pub fn hd(cookie: &str) -> Vec<(&'static str, &'static str)> {
    vec![("Host", HOST), ("Cookie", Box::leak(cookie.to_string().into_boxed_str()))]
}

pub fn state(app: &App) -> State {
    use hyper_util::client::legacy::Client;
    use hyper_util::rt::TokioExecutor;
    State { upstream: "127.0.0.1:1".into(), client: Client::builder(TokioExecutor::new()).build_http(), edge: crate::core::hcs::Edge::new(), env: app.env() }
}

pub type Handler = for<'a> fn(&'a State, &'a mut Ctx) -> super::super::Fut<'a>;

/// The Rust answer (`None`: handed to PHP).
pub fn rust(app: &App, handler: Handler, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Option<Resp> {
    let st = state(app);
    app.rust(method, target, headers, body, |ctx| b2::block(handler(&st, ctx)))
}

/// Same request on both sides; same status, headers and body. Returns PHP's answer.
pub fn same(app: &App, php: &Php, handler: Handler, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Resp {
    let p = php.req(method, target, headers, body);
    let label = format!("{method} {target}");
    let r = rust(app, handler, method, target, headers, body).unwrap_or_else(|| panic!("{label}: Rust handed it to PHP ({} {})", p.status, p.text()));
    assert_same(&label, &p, &r, no_mask);
    p
}

pub fn write(app: &App, rel: &str, content: &[u8]) {
    let p = app.app.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, content).unwrap();
}

fn gz(data: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    e.write_all(data).unwrap();
    e.finish().unwrap()
}

/// A copy of the app served by `php -S router.php`, peak hours off on both sides.
pub fn served(extra: &[(&str, &str)]) -> (App, Php) {
    let mut app = b2::app();
    std::env::set_var("HASHCOD_PEAK_OFF", "1");
    app.set("HASHCOD_PEAK_OFF", "1");
    for (k, v) in extra {
        std::env::set_var(k, v);
        app.set(k, v);
    }
    let php = app.serve("router.php");
    (app, php)
}

/* ---------------------------------------------------------------- unit ---------------------------------------------------------------- */

#[test]
fn prefixes() {
    assert!(under("/apps/bash", "/apps/bash"));
    assert!(under("/apps/bash/x", "/apps/bash"));
    assert!(!under("/apps/bashful", "/apps/bash"));
    assert!(route_for("/apps/pdfcraft/").is_some());
    assert!(route_for("/l8/apps/drawdb").is_some());
    assert!(route_for("/L8-Codespace/builder-review/x").is_some());
    assert!(route_for("/apps/open-design/").is_none());
    assert!(route_for("/apps").is_none());
    assert!(self_prelude("/apps/ocr/a.html") && !self_prelude("/api/x"));
    assert_eq!(bash_connect().split(' ').count(), 20);
    assert!(bash_connect().starts_with("http://127.0.0.1:47615 ws://127.0.0.1:47615 http://127.0.0.1:47616"));
}

#[test]
fn builder_runtime_hash() {
    let dir = tempfile::tempdir().unwrap();
    let h = "A".repeat(43) + "=";
    std::fs::write(dir.path().join("runtime.sha256"), format!(" {h}\n")).unwrap();
    assert_eq!(builder_runtime(dir.path()), format!(" 'sha256-{h}'"));
    std::fs::write(dir.path().join("runtime.sha256"), "short=").unwrap();
    assert_eq!(builder_runtime(dir.path()), "");
}

/* ---------------------------------------------------------------- PHP ---------------------------------------------------------------- */

#[test]
#[ignore]
fn c4parity_apps_guards_and_files() {
    if !in_child() {
        return;
    }
    let (app, php) = served(&[]);
    let h: Handler = handle;
    let good = hd(&cookies(false, false));
    let pro = hd(&cookies(true, true));

    // Not built yet: every app answers its 503 (after the guards).
    for p in ["/apps/bash/", "/apps/pdfcraft/", "/apps/wordcraft/", "/apps/ocr/", "/apps/builder/", "/apps/pi/", "/apps/opencode/", "/apps/drawdb/x", "/builder-review/"] {
        let headers = if p.starts_with("/apps/wordcraft") { pro.clone() } else { good.clone() };
        let r = same(&app, &php, h, "GET", p, &headers, b"");
        assert_eq!(r.status, 503, "{p}");
    }

    write(&app, "apps/bash/index.html", b"<!doctype html><title>bash</title>");
    write(&app, "apps/bash/assets/image.data", b"\x00\x01binary");
    write(&app, "apps/bash/manifest.json", b"{\"a\":1}");
    write(&app, "secret.txt", b"outside");
    for (m, p) in [
        ("GET", "/apps/bash"), ("GET", "/apps/bash/"), ("HEAD", "/apps/bash/"), ("GET", "/apps/bash/index.html"), ("GET", "/apps/bash/assets/image.data"),
        ("GET", "/apps/bash/manifest.json"), ("GET", "/apps/bash/missing.js"), ("GET", "/apps/bash/assets/../index.html"), ("GET", "/apps/bash/../../secret.txt"),
        ("GET", "/apps/bash/%2e%2e/secret.txt"), ("GET", "/apps/bash/index.html/"), ("GET", "/apps/bash/assets/"), ("GET", "/l8/apps/bash/"),
        ("POST", "/apps/bash/"), ("PUT", "/apps/bash/x"), ("OPTIONS", "/apps/bash/"), ("TRACE", "/apps/bash/"),
    ] {
        same(&app, &php, h, m, p, &good, b"");
    }
    let r = same(&app, &php, h, "GET", "/apps/bash/", &good, b"");
    assert_eq!((r.status, r.text().as_str()), (200, "<!doctype html><title>bash</title>"));
    assert_eq!(r.header("cache-control"), Some("no-cache"));
    assert_eq!(same(&app, &php, h, "GET", "/apps/bash/assets/image.data", &good, b"").header("cache-control"), Some("private, max-age=31536000, immutable"));
    assert_eq!(same(&app, &php, h, "GET", "/apps/bash/../../secret.txt", &good, b"").status, 404);
    assert_eq!(same(&app, &php, h, "GET", "/apps/bash", &good, b"").header("location"), Some("/apps/bash/"));
    // The guards: no consent, no period.
    same(&app, &php, h, "GET", "/apps/bash/", &[("Host", HOST)], b"");
    same(&app, &php, h, "GET", "/apps/bash/", &hd(&consent()), b"");
    // The source tarballs stay in PHP.
    for p in ["/apps/bash/source.tar.gz", "/apps/builder/source.tar.gz", "/apps/pi/source.tar.gz", "/apps/opencode/source.tar.gz", "/apps/drawdb/source.tar.gz"] {
        assert!(rust(&app, h, "GET", p, &good, b"").is_none(), "{p}");
    }

    // PdfCraft from its fallback folder, with the gzipped engine, the models and the licences.
    write(&app, "opencriptg-web/web/pdfcraft/index.html", b"<html>pdf</html>");
    write(&app, "opencriptg-web/web/pdfcraft/engine.wasm.gz", &gz(b"\0asm-engine-bytes"));
    write(&app, "opencriptg-web/web/pdfcraft/model.onnx", b"onnx");
    write(&app, "opencriptg-web/web/pdfcraft/LICENSE-MIT", b"MIT");
    write(&app, "opencriptg-web/web/pdfcraft/README.md", b"# readme");
    write(&app, "opencriptg-web/web/pdfcraft/app.js", b"js()");
    let gzip = [good.clone(), vec![("Accept-Encoding", "gzip, br")]].concat();
    for p in [
        "/apps/pdfcraft", "/apps/pdfcraft/", "/apps/pdfcraft/model.onnx", "/apps/pdfcraft/LICENSE-MIT", "/apps/pdfcraft/README.md", "/apps/pdfcraft/app.js",
        "/apps/pdfcraft/engine.wasm", "/apps/pdfcraft/nope.wasm", "/apps/pdfcraft/source.tar.gz",
    ] {
        same(&app, &php, h, "GET", p, &good, b"");
    }
    let r = same(&app, &php, h, "GET", "/apps/pdfcraft/engine.wasm", &gzip, b"");
    assert_eq!(r.header("content-encoding"), Some("gzip"));
    assert_eq!(same(&app, &php, h, "GET", "/apps/pdfcraft/engine.wasm", &good, b"").body, b"\0asm-engine-bytes");
    same(&app, &php, h, "HEAD", "/apps/pdfcraft/engine.wasm", &good, b"");
    // The copy in apps/pdfcraft wins once it exists.
    write(&app, "apps/pdfcraft/index.html", b"<html>pdf copy</html>");
    same(&app, &php, h, "GET", "/apps/pdfcraft/", &good, b"");

    // WordCraft: Hashcod Craft comes with Pro.
    write(&app, "wordcraft-build/dist/index.html", b"<html>word</html>");
    write(&app, "wordcraft-build/dist/wc.wasm.gz", &gz(b"\0asm-word"));
    write(&app, "wordcraft-build/dist/bad.wasm.gz", b"not gzip");
    let pro_gzip = [pro.clone(), vec![("Accept-Encoding", "GZIP")]].concat();
    let r = same(&app, &php, h, "GET", "/apps/wordcraft/", &good, b"");
    assert_eq!(r.status, 403);
    for p in ["/apps/wordcraft", "/apps/wordcraft/", "/apps/wordcraft/wc.wasm", "/apps/wordcraft/bad.wasm", "/apps/wordcraft/index.html"] {
        same(&app, &php, h, "GET", p, &pro, b"");
    }
    same(&app, &php, h, "GET", "/apps/wordcraft/wc.wasm", &pro_gzip, b"");

    // OCR, PI, OpenCode: their files with their CSPs.
    write(&app, "apps/ocr/index.html", b"<html>ocr</html>");
    write(&app, "apps/ocr/lang/eng.traineddata", b"model");
    write(&app, "apps/pi/index.html", b"<html>pi</html>");
    write(&app, "apps/opencode/index.html", b"<html>oc</html>");
    write(&app, "apps/opencode/monaco/editor.json", b"{}");
    for p in ["/apps/ocr/", "/apps/ocr/lang/eng.traineddata", "/apps/ocr", "/apps/pi/", "/apps/pi", "/apps/opencode/", "/apps/opencode/monaco/editor.json", "/apps/opencode/x"] {
        same(&app, &php, h, "GET", p, &good, b"");
    }

    // The builder with its runtime hash, and the public review page (no period needed).
    write(&app, "apps/builder/index.html", b"<html>builder</html>");
    write(&app, "apps/builder/runtime.sha256", format!("{}=\n", "a".repeat(43)).as_bytes());
    write(&app, "apps/builder-review/index.html", b"<html>review</html>");
    write(&app, "apps/builder-review/runtime.sha256", b"x");
    write(&app, "apps/builder-review/assets/r.json", b"[]");
    for p in ["/apps/builder/", "/apps/builder/runtime.sha256", "/apps/builder"] {
        same(&app, &php, h, "GET", p, &good, b"");
    }
    for p in ["/builder-review", "/builder-review/", "/builder-review/runtime.sha256", "/builder-review/assets/r.json", "/builder-review/nope"] {
        same(&app, &php, h, "GET", p, &[("Host", HOST)], b"");
    }
    same(&app, &php, h, "POST", "/builder-review/", &[("Host", HOST)], b"");

    // drawDB: the editor route falls back to the app, a missing asset is a 404.
    write(&app, "apps/drawdb/index.html", b"<html>drawdb</html>");
    write(&app, "apps/drawdb/assets/x.js", b"x()");
    write(&app, "apps/drawdb/favicon.ico", b"ico");
    for p in ["/apps/drawdb", "/apps/drawdb/", "/apps/drawdb/editor", "/apps/drawdb/editor/diagrams/1", "/apps/drawdb/assets/x.js", "/apps/drawdb/assets/y.js", "/apps/drawdb/favicon.ico", "/apps/drawdb/editor/"] {
        same(&app, &php, h, "GET", p, &good, b"");
    }
}
