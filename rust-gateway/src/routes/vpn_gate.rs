//! `/api/vpn-gate` (`?fresh=1` excepted), moved from vpn-gate-lib.php's `vpnGateStatusApi()`: whether this visitor's
//! connection is blocked by the VPN gate. The gate's page polls it ("Ya la desactivé"), and blocked visitors reach it too.
//!
//! router.php answers it before the VPN gate itself and before any other guard or `securityBootstrap` (only the TRACE
//! answer and the project-host checks run first), so `gates::router_prelude` must let this path through without the VPN
//! gate. A verdict that is not cached needs a provider lookup (network) and a cache write; `?fresh` drops the cached
//! verdict first: both are left to PHP.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::phpjson;
use crate::core::vpn_verdict;
use crate::core::{security, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/vpn-gate").then_some(Route { handler: handle, max_body: 1 << 16 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve(ctx) })
}

/// `isset($_GET['fresh'])`, read generously: any parameter whose name mentions it goes to PHP.
fn fresh(ctx: &Ctx) -> bool {
    ctx.query.split('&').any(|p| crate::core::url_decode(p.split('=').next().unwrap_or("")).contains("fresh"))
}

fn reply(ctx: &mut Ctx, body: &Value, flags: phpjson::Flags) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.body = phpjson::encode(body, flags);
    r
}

/// `vpnGateStatusApi()`.
pub(crate) fn serve(ctx: &mut Ctx) -> Step<Reply> {
    if !step!(vpn_verdict::enabled(ctx)) {
        return Step::Go(reply(ctx, &json!({"ok": true, "blocked": false, "enabled": false}), phpjson::DEFAULT));
    }
    let ip = step!(security::client_ip(ctx));
    if step!(vpn_verdict::ip_exempt(ctx, &ip)) {
        return Step::Go(reply(ctx, &json!({"ok": true, "blocked": false}), phpjson::DEFAULT));
    }
    if fresh(ctx) {
        return Step::Php;
    }
    let verdict = step!(vpn_verdict::cached_verdict(ctx, &ip));
    let blocked = verdict.should_block();
    let kind = if blocked { verdict.kind.clone() } else { Value::Null };
    let label = if blocked { json!(vpn_verdict::label(kind.as_str())) } else { Value::Null };
    Step::Go(reply(ctx, &json!({"ok": true, "blocked": blocked, "kind": kind, "label": label}), phpjson::UNICODE))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::r5_harness::{assert_same, in_child, no_mask, App, Php};

    fn both(app: &App, php: &Php, label: &str, target: &str, headers: &[(&str, &str)]) -> String {
        let p = php.req("GET", target, headers, b"");
        let r = app.rust("GET", target, headers, b"", serve).unwrap_or_else(|| panic!("{label}: Rust handed it to PHP ({})", p.text()));
        assert_same(label, &p, &r, no_mask);
        p.text()
    }

    fn verdict(app: &App, ip: &str, body: &str) {
        use sha2::Digest;
        let dir = app.app.join("data_storage/security/vpn-gate");
        std::fs::create_dir_all(&dir).unwrap();
        let name: String = sha2::Sha256::digest(ip.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
        std::fs::write(dir.join(format!("{}.json", &name[..40])), body).unwrap();
    }

    #[test]
    #[ignore]
    fn r5parity_vpn_gate() {
        if !in_child() {
            return;
        }
        let mut app = App::new();
        app.set("HASHCOD_VPN_GATE_ALLOW", "1.1.1.1 ; 9.9.9.9,");
        let until = crate::core::auth::now() + 3600;
        verdict(&app, "8.8.4.4", &format!(r#"{{"blocked":true,"kind":"proxy","source":"proxycheck","until":{until}}}"#));
        verdict(&app, "8.8.4.5", &format!(r#"{{"blocked":true,"kind":"tor","source":"ipqualityscore","until":{until}}}"#));
        verdict(&app, "8.8.4.6", &format!(r#"{{"blocked":true,"kind":"vpn","source":"proxycheck","until":{until}}}"#));
        verdict(&app, "8.8.4.7", &format!(r#"{{"blocked":false,"kind":null,"until":"{until}"}}"#));
        verdict(&app, "8.8.4.8", &format!(r#"{{"blocked":1,"kind":"proxy","until":{until}}}"#));
        verdict(&app, "8.8.4.9", r#"{"blocked":true,"kind":"proxy","until":5}"#);
        for router in ["__r5.php", "router.php"] {
            let php = app.serve(router);
            let at = |ip: &'static str| [("Host", "example.test"), ("X-Forwarded-For", ip)];
            both(&app, &php, "loopback", "/api/vpn-gate", &[("Host", "example.test")]);
            both(&app, &php, "private", "/api/vpn-gate", &at("192.168.1.9"));
            both(&app, &php, "allow-listed", "/api/vpn-gate?x=1", &at("9.9.9.9"));
            let t = both(&app, &php, "proxy", "/api/vpn-gate", &at("8.8.4.4"));
            assert_eq!(t, r#"{"ok":true,"blocked":true,"kind":"proxy","label":"un proxy"}"#);
            both(&app, &php, "tor", "/api/vpn-gate", &at("8.8.4.5"));
            both(&app, &php, "vpn passes", "/api/vpn-gate", &at("8.8.4.6"));
            both(&app, &php, "clean", "/api/vpn-gate", &at("8.8.4.7"));
            both(&app, &php, "blocked as 1", "/api/vpn-gate", &at("8.8.4.8"));
            for (label, target, ip) in [("expired", "/api/vpn-gate", "8.8.4.9"), ("not cached", "/api/vpn-gate", "8.8.8.8"), ("fresh", "/api/vpn-gate?fresh=1", "8.8.4.4")] {
                assert!(app.rust("GET", target, &at(ip), b"", serve).is_none(), "{label}: a provider lookup stays in PHP");
            }
            drop(php);
        }
        let mut off = App::new();
        off.set("HASHCOD_VPN_GATE", "Off");
        let php = off.serve("router.php");
        both(&off, &php, "gate off", "/api/vpn-gate", &[("Host", "example.test"), ("X-Forwarded-For", "8.8.8.8")]);
    }
}
