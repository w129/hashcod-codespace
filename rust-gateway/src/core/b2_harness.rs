//! Test harness for routes/{toolbook,gitdock,twindesk}.rs: the real PHP controllers under `php -S` (r5_harness's `App`)
//! next to the Rust handlers, with masks for the values that differ by design (times, random ids and tokens).
//!
//! The parity tests (`b2parity_*`, `#[ignore]`) run in a child process with a clean environment, one at a time, as
//! `parity_b2_routes` starts them. Skipped without `php`.

use std::process::Command;

use serde_json::json;

pub use super::r5_harness::{assert_same, php_available, App, Php, Resp};
use crate::seal::Secret;

pub const HOST: &str = "example.test";
pub const ACCESS: &str = "an-access-gate-cookie-secret-of-at-least-32-bytes";

const ENV_VARS: &[&str] = &[
    "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SECURITY_DIR", "HASHCOD_CACHE_DIR", "HASHCOD_SHARED_CLOUD_URL",
    "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_PUBLISHABLE_KEY", "DESKCOMM_CRM_URL",
    "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY", "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN", "HASHCOD_STATE_DATABASE_URL",
    "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "HASHCOD_REQUIRE_LOGIN",
    "L8_DATA_ENCRYPTION_KEY", "HASHCOD_VPN_GATE", "HASHCOD_VPN_GATE_ALLOW", "APP_ENV", "HASHCOD_VPN_GATE_STUB", "HASHCOD_PQC_ACTION_ENFORCE", "IPQS_API_KEY",
    "HASHCOD_GITHUB_API", "HASHCOD_GITHUB_AVATARS", "HASHCOD_GITHUB_CA", "GITHUB_TOKEN", "GH_TOKEN", "HASHCOD_PROJECTS_DOMAIN",
];

/// Inside the child process started by `parity_b2_routes`.
pub fn in_child() -> bool {
    std::env::var("B2_PARITY_CHILD").is_ok()
}

#[test]
fn parity_b2_routes() {
    if !php_available() {
        eprintln!("php not on PATH: the PHP parity tests of toolbook, gitdock and twindesk are skipped");
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let mut cmd = Command::new(exe);
    cmd.args(["b2parity_", "--ignored", "--test-threads=1"]).env("B2_PARITY_CHILD", "1");
    for v in ENV_VARS {
        cmd.env_remove(v);
    }
    let out = cmd.output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "PHP parity tests failed:\n{text}");
    assert!(text.contains("test result: ok"), "{text}");
    eprintln!("{}", text.lines().filter(|l| l.contains("b2parity_") || l.contains("test result")).collect::<Vec<_>>().join("\n"));
}

/// The controllers as router.php reaches them once its guards pass (same libraries loaded first).
const ROUTER: &str = r#"<?php
$p = (string)parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
require_once __DIR__ . '/constancia-project-serve.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/l8-html.php';
require_once __DIR__ . '/pqc-actions-lib.php';
require_once __DIR__ . '/vpn-gate-lib.php';
require_once __DIR__ . '/raas-debt-lib.php';
if ($p === '/api/twindesk') { require __DIR__ . '/twindesk-api.php'; exit; }
require_once __DIR__ . '/platform-period-lib.php';
if ($p === '/api/toolbook' || $p === '/api/toolbook/avatar') { require __DIR__ . '/toolbook-dock-api.php'; exit; }
if ($p === '/api/gitdock') { require_once __DIR__ . '/gitdock-api.php'; gitdockAccountServe(); }
http_response_code(404);
echo 'harness: no route';
"#;

/// An app with the access secret set and the harness router (`__b2.php`) written.
pub fn app() -> App {
    let mut app = App::new();
    app.set("L8_ACCESS_GATE_COOKIE_SECRET", ACCESS);
    std::fs::write(app.app.join("__b2.php"), ROUTER).unwrap();
    let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf();
    std::fs::copy(repo.join("gitdock-seed.json"), app.app.join("gitdock-seed.json")).unwrap();
    app
}

/// A signed-in session cookie for `uid` on `HOST` (`guest_until` > 0 for an invited guest).
pub fn session(uid: &str, guest_until: i64) -> String {
    let now = super::auth::now();
    let token = Secret::from_value(ACCESS).seal(&json!({"kind": "auth-v1", "host": HOST, "uid": uid, "email": "a@b.c", "exp": now + 3600, "ca": 0, "ep": 0, "guestUntil": guest_until}));
    format!("hashcod_auth_v1={token}")
}

/// A visitor cookie with a fixed id, so both sides use the same anonymous owner.
pub fn visitor(id: &str) -> String {
    let token = Secret::from_value(ACCESS).seal(&json!({"kind": "visitor-v1", "host": HOST, "id": id}));
    format!("hashcod_visitor_v1={token}")
}

/// Masks digits and the values that are random on each side: 12-hex ids, gitdock tokens (`gdk_…`), base64url codes
/// and SHA-256 digests that depend on them (as quoted JSON strings).
pub fn mask(s: &str) -> String {
    let mut out = String::new();
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'"' {
            if let Some(end) = s[i + 1..].find('"') {
                let inner = &s[i + 1..i + 1 + end];
                let hex = |t: &str| !t.is_empty() && t.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c));
                let b64 = |t: &str| t.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_');
                let masked = if (inner.len() == 12 || inner.len() == 64) && hex(inner) {
                    Some("<HEX>".to_string())
                } else if inner.starts_with("gdk_") {
                    Some("<TOKEN>".to_string())
                } else if (inner.len() == 22 || inner.len() == 32) && b64(inner) && inner.bytes().any(|c| c.is_ascii_uppercase()) {
                    Some("<CODE>".to_string())
                } else if let Some(at) = inner.find("/twindesk/pair/") {
                    Some(format!("{}/twindesk/pair/<CODE>", &inner[..at]))
                } else if inner.starts_with("gitdock:gdk_") {
                    Some("gitdock:<TOKEN>".to_string())
                } else {
                    None
                };
                if let Some(m) = masked {
                    out.push('"');
                    out.push_str(&m);
                    out.push('"');
                    i += end + 2;
                    continue;
                }
            }
        }
        let c = s[i..].chars().next().unwrap();
        out.push(c);
        i += c.len_utf8();
    }
    super::r5_harness::mask_digits(&out)
}

/// Every file under `data_storage/<sub>`, names and contents masked (`names: true` also masks file names, for
/// files named after random values).
pub fn files(app: &App, sub: &str, names: bool) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = app
        .files(sub)
        .into_iter()
        .map(|(n, c)| {
            let n = if names && !n.ends_with('/') { mask(&format!("\"{}\"", n.rsplit('/').next().unwrap().trim_end_matches(".json"))) } else { n };
            (n, mask(&String::from_utf8_lossy(&c)))
        })
        .collect();
    out.sort();
    out
}

/// Runs the same request on both sides from the same files under `data_storage/<sub>` and compares the answers and
/// the files they leave. `f` is the Rust handler. Returns PHP's answer.
pub fn both(app: &App, php: &Php, subs: &[&str], names: bool, label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8], f: impl FnOnce(&mut super::Ctx) -> super::Step<super::Reply>) -> Resp {
    let all = |app: &App| subs.iter().flat_map(|s| files(app, s, names).into_iter().map(move |(n, c)| (format!("{s}:{n}"), c))).collect::<Vec<_>>();
    for (i, sub) in subs.iter().enumerate() {
        app.snapshot(sub, &format!("before{i}"), false);
    }
    align_second();
    let p = php.req(method, target, headers, body);
    let php_files = all(app);
    for (i, sub) in subs.iter().enumerate() {
        app.snapshot(sub, &format!("before{i}"), true);
    }
    align_second();
    let r = app.rust(method, target, headers, body, f).unwrap_or_else(|| panic!("{label}: Rust handed it to PHP ({} {})", p.status, p.text()));
    assert_same(label, &p, &r, mask);
    assert_eq!(php_files, all(app), "{label}: files");
    p
}

/// Waits for the next second when this one is nearly over, so the timestamps one request writes (several
/// resources at once, then sorted by them) fall within one second on both sides.
fn align_second() {
    let sub = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_millis();
    if sub > 750 {
        std::thread::sleep(std::time::Duration::from_millis(u64::from(1000 - sub) + 5));
    }
}

/// Blocks on an async handler (the harness calls handlers synchronously).
pub fn block<T>(f: impl std::future::Future<Output = T>) -> T {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(f)
}
