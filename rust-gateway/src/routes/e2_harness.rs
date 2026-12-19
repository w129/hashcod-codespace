//! Test harness for routes/{hashcod_review,hashcod_tokenization,hashcod_nodes,minired}.rs: the real `router.php` under
//! `php -S` (r5_harness's `App`) next to the same request answered by the whole Rust pipeline (the router prelude, then
//! the route's handler), with masks for values that differ by design.
//!
//! The parity tests (`e2parity_*`, `#[ignore]`) run in a child process with a clean environment, one at a time, as
//! `parity_e2_routes` starts them. Skipped without `php`.

use std::process::Command;

use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;
use serde_json::json;

pub use crate::core::b2_harness::{block, mask};
pub use crate::core::r5_harness::{assert_same, php_available, App, Php, Resp};
use crate::core::{gates, Ctx, Reply, Step};
use crate::seal::Secret;
use crate::State;

pub const HOST: &str = "example.test";
pub const ACCESS: &str = "an-access-gate-cookie-secret-of-at-least-32-bytes";

const ENV_VARS: &[&str] = &[
    "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SECURITY_DIR", "HASHCOD_CACHE_DIR", "HASHCOD_SHARED_CLOUD_URL",
    "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_PUBLISHABLE_KEY", "DESKCOMM_CRM_URL",
    "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY", "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN", "HASHCOD_STATE_DATABASE_URL",
    "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "HASHCOD_REQUIRE_LOGIN",
    "L8_DATA_ENCRYPTION_KEY", "HASHCOD_VPN_GATE", "HASHCOD_VPN_GATE_ALLOW", "APP_ENV", "HASHCOD_VPN_GATE_STUB", "HASHCOD_PQC_ACTION_ENFORCE", "IPQS_API_KEY",
    "HASHCOD_PROJECTS_DOMAIN", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_ZONE_ID", "HASHCOD_NODES_DOMAIN", "HASHCOD_CLOUDFLARE_API_BASE",
    "HASHCOD_NODES_PRO_SERVERS", "HASHCOD_NODES_PRO_GB", "HASHCOD_NODES_FREE_SERVERS", "HASHCOD_NODES_FREE_GB", "HASHCOD_NODES_MONTHLY_GB",
    "HASHCOD_NODES_FREE_PUBLIC", "HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "HASHCOD_REVIEW_BACKEND_TEST_URL", "HASHCOD_MINIRED_INTERNAL_KEY",
    "HASHCOD_MINIRED_INTERNAL_KEY_FILE", "HASHCOD_MINIRED_TLS_DIR", "HASHCOD_TOKENIZATION_FIXTURE_UID",
];

/// Inside the child process started by `parity_e2_routes`.
pub fn in_child() -> bool {
    std::env::var("E2_PARITY_CHILD").is_ok()
}

#[test]
fn parity_e2_routes() {
    if !php_available() {
        eprintln!("php not on PATH: the PHP parity tests of review, tokenization, nodes and minired are skipped");
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let mut cmd = Command::new(exe);
    cmd.args(["e2parity_", "--ignored", "--test-threads=1"]).env("E2_PARITY_CHILD", "1");
    for v in ENV_VARS {
        cmd.env_remove(v);
    }
    let out = cmd.output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "PHP parity tests failed:\n{text}");
    assert!(text.contains("test result: ok"), "{text}");
    eprintln!("{}", text.lines().filter(|l| l.contains("e2parity_") || l.contains("test result")).collect::<Vec<_>>().join("\n"));
}

/// An app with the access secret set.
pub fn app() -> App {
    let mut app = App::new();
    app.set("L8_ACCESS_GATE_COOKIE_SECRET", ACCESS);
    app
}

/// Replaces a PHP file of the app copy (the copies are hard links to the repository: unlink first).
pub fn patch(app: &App, name: &str, from: &str, to: &str) {
    let path = app.app.join(name);
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains(from), "{name}: {from}");
    std::fs::remove_file(&path).unwrap();
    std::fs::write(&path, text.replace(from, to)).unwrap();
}

/// A signed-in session cookie for `uid` on `HOST` (`guest_until` > 0 for an invited guest).
pub fn session(uid: &str, guest_until: i64) -> String {
    let now = crate::core::auth::now();
    let token = Secret::from_value(ACCESS).seal(&json!({"kind": "auth-v1", "host": HOST, "uid": uid, "email": "a@b.c", "exp": now + 3600, "ca": 0, "ep": 0, "guestUntil": guest_until}));
    format!("hashcod_auth_v1={token}")
}

/// A sealed cookie value of any kind (a period, a policy consent...).
pub fn seal(data: serde_json::Value) -> String {
    Secret::from_value(ACCESS).seal(&data)
}

pub fn state(app: &App) -> State {
    State { upstream: "127.0.0.1:1".into(), client: Client::builder(TokioExecutor::new()).build_http(), edge: crate::core::hcs::Edge::new(), env: app.env() }
}

/// The whole Rust pipeline for one request, as `routes::answer` runs it for these routes.
pub fn pipeline(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let route = super::route_for(&ctx.path).expect("route registered");
    block(async {
        match gates::router_prelude(state, ctx).await {
            Step::Go(()) => (route.handler)(state, ctx).await,
            Step::Halt(r) => Step::Halt(r),
            Step::Php => Step::Php,
        }
    })
}

/// Runs the same request on PHP (`router.php`) and on the Rust pipeline from the same files under `data_storage/<sub>`,
/// and compares the answers and the files they leave. Returns PHP's answer.
pub fn both(app: &App, php: &Php, subs: &[&str], label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Resp {
    let state = state(app);
    crate::core::b2_harness::both(app, php, subs, true, label, method, target, headers, body, |c| pipeline(&state, c))
}

/// The Rust pipeline alone (`None`: handed to PHP).
pub fn rust(app: &App, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Option<Resp> {
    let state = state(app);
    app.rust(method, target, headers, body, |c| pipeline(&state, c))
}

/// The cookies of a visitor with an active platform period and the policy accepted (`pro`: a paid term too).
pub fn period_cookies(pro: bool) -> String {
    let now = crate::core::auth::now();
    let consent = seal(json!({"kind": "policy-consent-v1", "host": HOST, "version": gates::POLICY_CONSENT_VERSION, "receipt": "0123abcd-0123-4567-89ab-0123456789ab", "acceptedAt": now - 10}));
    let mut p = json!({"kind": "platform-period-v1", "host": HOST, "state": "active", "days": 30, "expiresAt": now + 86400, "token": "tok"});
    if pro {
        p["proExpiresAt"] = json!(now + 86400);
    }
    format!("hashcod_policy_consent_v1={consent}; hashcod_platform_period_v1={}", seal(p))
}
