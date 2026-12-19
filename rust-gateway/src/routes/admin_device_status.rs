//! `GET /api/admin-device/status` (admin-device.php, `adminDeviceApi`): what the access screen polls. router.php reaches
//! it after `securityBootstrap('web')` and the blanket `OPTIONS` (`gates::router_prelude`, which lets exactly this path
//! through; every other `/api/admin-device/*` path stays in PHP).
//!
//! Answered here only where PHP's answer never reads the admin session (signed ticket cookie, PHP session files, key
//! and passkey stores): the desktop bridge (always authenticated), or a client address outside the admin network
//! (never authenticated, no key entry). A visitor inside the admin network gets `Step::Php`, whatever cookies it sends.
//! Other methods: the 403 (outside the network) and the 405 (not POST) are answered here; a POST goes to PHP.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::{phpjson, security, Ctx, Reply, Step};
use crate::State;

const PATH: &str = "/api/admin-device/status";
const RP: &str = "hashcodcodespace.dev";
const ORIGIN: &str = "https://hashcodcodespace.dev";

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: 65_536 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method == hyper::Method::HEAD;
        crate::core::router_steps::head_without_body(head, serve(ctx))
    })
}

fn trim(s: &str) -> &str {
    crate::core::env::php_trim(s)
}

/// `adminClientIp($_SERVER)`.
fn client_ip(ctx: &Ctx, desktop: bool) -> String {
    if desktop {
        return "127.0.0.1".into();
    }
    if ctx.remote_addr.to_string() != "127.0.0.1" {
        return String::new();
    }
    let header = |var: &str| {
        let v = trim(&security::php_server_var(ctx, var).unwrap_or_default()).to_string();
        if security::filter_valid_ip(&v, false) { v } else { String::new() }
    };
    if std::env::var("RAILWAY_ENVIRONMENT_ID").is_ok_and(|v| !trim(&v).is_empty()) {
        return header("HTTP_X_L8_RAILWAY_REAL_IP");
    }
    if std::env::var("RENDER").as_deref() != Ok("true") {
        return String::new();
    }
    header("HTTP_X_L8_RENDER_CF_IP")
}

/// `adminIpAllowed($ip)`: an IPv4 address in 38.196.115.0/24 (or the desktop bridge).
fn ip_allowed(ip: &str, desktop: bool) -> bool {
    desktop || (!ip.contains(':') && security::filter_valid_ip(ip, false) && ip.parse::<std::net::Ipv4Addr>().is_ok_and(|a| a.octets()[..3] == [38, 196, 115]))
}

/// `adminSameOrigin($_SERVER)`.
fn same_origin(ctx: &Ctx, desktop: bool) -> bool {
    if desktop {
        return true;
    }
    if security::php_server_var(ctx, "HTTP_HOST").as_deref() != Some(RP) {
        return false;
    }
    if let Some(origin) = security::php_server_var(ctx, "HTTP_ORIGIN") {
        return origin == ORIGIN;
    }
    ctx.method.as_str() == "GET" && security::php_server_var(ctx, "HTTP_SEC_FETCH_SITE").as_deref() == Some("same-origin")
}

/// `adminJson($status, $body)` on top of the headers sent so far.
fn admin_json(ctx: &mut Ctx, status: u16, body: &Value) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("Vary", "Cookie");
    r.body = phpjson::encode(body, phpjson::UNICODE_SLASHES);
    Step::Halt(r)
}

pub fn serve(ctx: &mut Ctx) -> Step<Reply> {
    let desktop = security::desktop_bridge_valid(ctx);
    if !same_origin(ctx, desktop) {
        return admin_json(ctx, 403, &json!({"ok": false, "error": "Origen no autorizado"}));
    }
    let ip = client_ip(ctx, desktop);
    let allowed = ip_allowed(&ip, desktop);
    if allowed && !desktop {
        return Step::Php; // adminAuthorized(), the key and passkey state: the admin session is PHP's
    }
    if ctx.method.as_str() == "GET" {
        // Here either the desktop bridge (allowed, authenticated, nothing offered) or outside the network (nothing at all).
        return admin_json(
            ctx,
            200,
            &json!({
                "ok": true, "ipAllowed": allowed, "detectedIp": ip, "authenticated": desktop, "desktop": desktop,
                "authMode": if desktop { "desktop-loopback-bridge" } else { "codekey-jupyter" },
                "keyEntry": false, "dual": false, "passkeyPending": false,
            }),
        );
    }
    if !allowed {
        return admin_json(ctx, 403, &json!({"ok": false, "error": "Acceso administrativo restringido."}));
    }
    if ctx.method.as_str() != "POST" {
        return admin_json(ctx, 405, &json!({"ok": false, "error": "Método no permitido"}));
    }
    Step::Php
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network() {
        assert!(ip_allowed("38.196.115.7", false));
        assert!(!ip_allowed("38.196.116.7", false));
        assert!(!ip_allowed("038.196.115.7", false));
        assert!(!ip_allowed("", false));
        assert!(ip_allowed("", true));
    }
}
