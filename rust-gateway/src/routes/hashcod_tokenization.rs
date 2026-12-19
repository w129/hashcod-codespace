//! `POST /api/hashcod-tokenization` (and the old `/hashcod-tokenization.php`), moved from `hashcod-tokenization.php`:
//! accounts send a tokenization request (`submit`); the private requests area (`open`, `auth`, `list`, `update`,
//! `link`, `logout`) is the admin dashboard's.
//!
//! router.php dispatches it as a background controller (no Pro needed by the generic period guard, `REQUEST_URI`
//! rewritten to `/api/admin-device/status`). Rust answers every refusal PHP gives before the request reaches what only
//! PHP can do: the method, the same-origin check, the body (size, JSON, action), the admin-only actions for a visitor
//! who cannot be the administrator (403 `admin_required`), and for `submit` the period guard, the rate limit, the paid
//! guard and the signed-in account.
//!
//! `Step::Php`, decided before anything is counted: a request that may come from the administrator (the admin session
//! only PHP opens), and a `submit` that passes those checks (the xu.dni check, the edge call, the market index and the
//! Issue ticket stay in PHP); a body serde_json cannot read as PHP does; whatever the guards leave to PHP.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::platform_access as pa;
use crate::core::{auth, gates, hcs, router_steps, security, same_origin, vpn_gate, Ctx, Reply, Step};
use crate::{step, State};

const MAX: usize = 16384;
const ACTIONS: [&str; 7] = ["submit", "open", "auth", "list", "update", "link", "logout"];

pub fn route_for(path: &str) -> Option<Route> {
    matches!(path, "/api/hashcod-tokenization" | "/hashcod-tokenization.php").then_some(Route { handler: handle, max_body: MAX })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn json(ctx: &mut Ctx, payload: Value, status: u16) -> Step<Reply> {
    Step::Go(std::mem::take(&mut ctx.out).hcs_json(&payload, status))
}

/// `platformPeriodGuard()` / `platformPaidGuard()` with the controller's `REQUEST_URI`.
async fn guard(state: &State, ctx: &mut Ctx, paid: bool) -> Step<()> {
    let path = std::mem::replace(&mut ctx.path, pa::STATUS_URI.to_string());
    let r = if paid { gates::platform_paid_guard(state, ctx).await } else { router_steps::period_guard(state, ctx, false, true).await };
    ctx.path = path;
    r
}

/// Whether a `submit` stops at a refusal Rust reproduces (`true`), before the xu.dni check that only PHP runs.
async fn submit_stops_early(state: &State, ctx: &Ctx) -> Step<bool> {
    for paid in [false, true] {
        let mut probe = pa::probe_copy(ctx);
        match guard(state, &mut probe, paid).await {
            Step::Halt(_) => return Step::Go(true),
            Step::Php => return Step::Php,
            Step::Go(()) => {}
        }
    }
    let session = step!(auth::auth_session(ctx));
    Step::Go(session.map_or(true, |s| s.guest_until != 0))
}

trait MapPhp {
    fn map_php(self) -> Option<Step<()>>;
}

impl MapPhp for Step<()> {
    /// `None` when the step wants PHP (the caller then returns `Step::Php`).
    fn map_php(self) -> Option<Step<()>> {
        match self {
            Step::Php => None,
            other => Some(other),
        }
    }
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    match serve_inner(state, ctx).await {
        Some(step) => step,
        None => Step::Php,
    }
}

async fn serve_inner(state: &State, ctx: &mut Ctx) -> Option<Step<Reply>> {
    if ctx.method.as_str() != "POST" {
        return Some(json(ctx, json!({"ok": false, "error": "Method not allowed."}), 405));
    }
    let xhr = match same_origin::server_var(ctx, "HTTP_X_REQUESTED_WITH") {
        Ok(v) => v.unwrap_or_default(),
        Err(()) => return None,
    };
    if !auth::origin_allowed(ctx) || pa::cross_site(ctx) || !xhr.eq_ignore_ascii_case("XMLHttpRequest") {
        return Some(json(ctx, json!({"ok": false, "error": "Same-origin request required."}), 403));
    }
    // Everything that decides whether PHP must answer, before securityBootstrap counts the request.
    let body = match hcs::decode_php(&ctx.body) {
        Step::Go(v) => v,
        _ => return None,
    };
    let action = body.as_ref().and_then(|b| b.get("action")).and_then(Value::as_str).filter(|a| ACTIONS.contains(a)).map(str::to_string);
    if let Some(action) = &action {
        if action == "submit" {
            match submit_stops_early(state, ctx).await {
                Step::Go(true) => {}
                _ => return None,
            }
        } else if !vpn_gate::admin_surely_not(ctx) {
            return None;
        }
    }

    if let Step::Halt(r) = pa::bootstrap_status(ctx).map_php()? {
        return Some(Step::Halt(r));
    }
    if body.is_none() {
        return Some(json(ctx, json!({"ok": false, "error": "Invalid JSON."}), 400));
    }
    let Some(action) = action else { return Some(json(ctx, json!({"ok": false, "error": "Unsupported action."}), 400)) };
    if action != "submit" {
        return Some(json(
            ctx,
            json!({"ok": false, "code": "admin_required", "error": "El área de solicitudes solo está disponible en el panel de administración."}),
            403,
        ));
    }
    if let Step::Halt(r) = guard(state, ctx, false).await.map_php()? {
        return Some(Step::Halt(r));
    }
    let rate = match security::rate_allow_sliding(ctx, "tokenization_submit", 60, 60, None) {
        Step::Go(r) => r,
        Step::Halt(r) => return Some(Step::Halt(r)),
        Step::Php => return None,
    };
    if !rate.allowed {
        return Some(json(ctx, json!({"ok": false, "error": "Demasiados intentos. Espera un minuto."}), 429));
    }
    if let Step::Halt(r) = guard(state, ctx, true).await.map_php()? {
        return Some(Step::Halt(r));
    }
    match auth::auth_session(ctx) {
        Step::Go(Some(s)) if s.guest_until == 0 => None, // not reached: submit_stops_early said it stops before
        Step::Go(_) => Some(json(ctx, json!({"ok": false, "error": "Inicia sesión con tu cuenta."}), 401)),
        Step::Halt(r) => Some(Step::Halt(r)),
        Step::Php => None,
    }
}

#[cfg(test)]
mod parity {
    use super::super::e2_harness::{app, both, in_child, period_cookies, rust, session, HOST};

    const UID: &str = "0123abcd-0123-4567-89ab-0123456789ab";

    #[test]
    #[ignore]
    fn e2parity_tokenization() {
        if !in_child() {
            return;
        }
        let app = app();
        let php = app.serve("router.php");
        for path in ["/api/hashcod-tokenization", "/hashcod-tokenization.php"] {
            let ip = if path.starts_with("/api") { "10.3.0.1" } else { "10.3.0.2" };
            let period = period_cookies(false);
            let pro = format!("{}; {}", period_cookies(true), session(UID, 0));
            let guest = format!("{}; {}", period_cookies(true), session(UID, crate::core::auth::now() + 7200));
            let paid_anon = period_cookies(true);
            let xhr = |cookie: &'static str| -> Vec<(&'static str, &'static str)> {
                vec![("Host", HOST), ("X-Forwarded-For", ip_static(ip)), ("Origin", "http://example.test"), ("X-Requested-With", "XMLHttpRequest"), ("Cookie", cookie)]
            };
            let leak = |s: String| -> &'static str { Box::leak(s.into_boxed_str()) };
            let (period, pro, guest, paid_anon) = (leak(period), leak(pro), leak(guest), leak(paid_anon));
            let l = |s: &str| format!("{path}: {s}");
            both(&app, &php, &[], &l("GET"), "GET", path, &xhr(period), b"");
            both(&app, &php, &[], &l("no xhr"), "POST", path, &[("Host", HOST), ("X-Forwarded-For", ip), ("Cookie", period)], br#"{"action":"submit"}"#);
            both(&app, &php, &[], &l("cross-site"), "POST", path, &[("Host", HOST), ("X-Forwarded-For", ip), ("Cookie", period), ("X-Requested-With", "XMLHttpRequest"), ("Sec-Fetch-Site", "cross-site")], br#"{"action":"submit"}"#);
            both(&app, &php, &[], &l("bad json"), "POST", path, &xhr(period), b"{");
            both(&app, &php, &[], &l("list body"), "POST", path, &xhr(period), b"[1]");
            both(&app, &php, &[], &l("bad action"), "POST", path, &xhr(period), br#"{"action":"drop"}"#);
            both(&app, &php, &[], &l("action not a string"), "POST", path, &xhr(period), br#"{"action":1}"#);
            for a in ["open", "auth", "list", "update", "link", "logout"] {
                both(&app, &php, &[], &l(a), "POST", path, &xhr(period), format!(r#"{{"action":"{a}"}}"#).as_bytes());
            }
            both(&app, &php, &[], &l("submit without Pro"), "POST", path, &xhr(period), br#"{"action":"submit"}"#);
            both(&app, &php, &[], &l("submit without account"), "POST", path, &xhr(paid_anon), br#"{"action":"submit"}"#);
            both(&app, &php, &[], &l("submit as guest"), "POST", path, &xhr(guest), br#"{"action":"submit"}"#);
            both(&app, &php, &[], &l("submit no period"), "POST", path, &[("Host", HOST), ("X-Forwarded-For", ip), ("Origin", "http://example.test"), ("X-Requested-With", "XMLHttpRequest")], br#"{"action":"submit"}"#);
            assert!(rust(&app, "POST", path, &xhr(pro), br#"{"action":"submit"}"#).is_none(), "a signed-in Pro submit goes to PHP");
        }
        // The submit rate limit (60 a minute per IP), with an account-less paid period.
        let paid_anon = period_cookies(true);
        let h = [("Host", HOST), ("X-Forwarded-For", "10.3.0.9"), ("Origin", "http://example.test"), ("X-Requested-With", "XMLHttpRequest"), ("Cookie", paid_anon.as_str())];
        let mut limited = false;
        for n in 0..65 {
            let p = php.req("POST", "/api/hashcod-tokenization", &h, br#"{"action":"submit"}"#);
            let r = rust(&app, "POST", "/api/hashcod-tokenization", &h, br#"{"action":"submit"}"#).unwrap();
            assert_eq!(p.status, r.status, "request {n}: {}", p.text());
            if p.status == 429 {
                super::super::e2_harness::assert_same("limited", &p, &r, super::super::e2_harness::mask);
                limited = true;
                break;
            }
        }
        assert!(limited);
    }

    fn ip_static(ip: &str) -> &'static str {
        Box::leak(ip.to_string().into_boxed_str())
    }
}
