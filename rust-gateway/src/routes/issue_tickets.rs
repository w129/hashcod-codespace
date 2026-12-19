//! `POST /api/issue-tickets` (issue-tickets-api.php, docs/ISSUE_TICKETS.md): read-only access to the sealed tickets of
//! the signed-in account (`list`, `get`), through core/issue_ticket.rs.
//!
//! router.php dispatches it as a background controller: no period guard, `REQUEST_URI` rewritten to
//! `/api/admin-device/status` (plus the query) before the controller, so `securityBootstrap('api')` uses the status bucket.
//!
//! Left to PHP, decided before the bootstrap counts the request: the shared PostgreSQL store (the tickets live there),
//! and a request that could carry the administrator's credential (the admin session is PHP's; the administrator sees
//! every ticket).

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::env::shared_kv_enabled;
use crate::core::issue_ticket::{self as itk, Failed};
use crate::core::raas_php as php;
use crate::core::{auth, hcs, security, vpn_gate, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/issue-tickets").then_some(Route { handler, max_body: 4096 })
}

fn handler<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve(ctx) })
}

/// `itkJson($payload, $status)`.
fn reply(ctx: &mut Ctx, payload: &Value, status: u16, printable: bool) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("X-Content-Type-Options", "nosniff");
    // json_encode fails (false, printed as nothing) on text that is not UTF-8.
    r.body = if printable { php::encode(payload, php::UNICODE_SLASHES).into_bytes() } else { Vec::new() };
    Step::Go(r)
}

fn fail(ctx: &mut Ctx, payload: Value, status: u16) -> Step<Reply> {
    reply(ctx, &payload, status, true)
}

pub(crate) fn serve(ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method.as_str() != "POST" {
        return fail(ctx, json!({"ok": false, "error": "Method not allowed."}), 405);
    }
    let xhr = crate::core::gates::server_var(ctx, "HTTP_X_REQUESTED_WITH").unwrap_or_default();
    if !auth::origin_allowed(ctx) || php::cross_site(ctx) || !xhr.eq_ignore_ascii_case("XMLHttpRequest") {
        return fail(ctx, json!({"ok": false, "error": "Same-origin request required."}), 403);
    }
    // Stores and credentials only PHP reads, decided before the bootstrap counts the request.
    if shared_kv_enabled() || !vpn_gate::admin_certainly_not_authorized(ctx) {
        return Step::Php;
    }
    let access = step!(php::access_key(&ctx.env));
    ctx.path = "/api/admin-device/status".into();
    step!(security::bootstrap(ctx, "api"));
    let length = ctx.header("content-length").map(|v| hcs::int_of_str(&v)).unwrap_or(0);
    if length > 2048 {
        return fail(ctx, json!({"ok": false, "error": "Request too large."}), 413);
    }
    let raw = &ctx.body[..ctx.body.len().min(2049)];
    let body = match step!(php::decode(raw)) {
        Some(v) if v.is_object() || v.is_array() => v,
        _ => return fail(ctx, json!({"ok": false, "error": "Invalid JSON."}), 400),
    };
    let action = match php::get(Some(&body), "action") {
        Some(Value::String(a)) if a == "list" || a == "get" => a.clone(),
        _ => return fail(ctx, json!({"ok": false, "code": "read_only", "error": "Los tickets no se pueden crear, editar ni borrar desde aquí."}), 400),
    };
    let session = step!(auth::auth_session(ctx));
    let Some(session) = session.filter(|s| s.guest_until == 0) else {
        return fail(ctx, json!({"ok": false, "code": "signin_required", "error": "Inicia sesión con tu cuenta para ver tus tickets."}), 401);
    };
    let owner = session.uid.clone();
    let rate = step!(security::rate_allow_sliding(ctx, "issue_tickets", 90, 60, None));
    if !rate.allowed {
        return fail(ctx, json!({"ok": false, "error": "Demasiadas consultas. Espera un minuto."}), 429);
    }
    let unavailable = |ctx: &mut Ctx| fail(ctx, json!({"ok": false, "error": "No se pudieron leer los tickets ahora. Intenta de nuevo."}), 503);
    let app = ctx.env.app_dir.clone();
    if action == "list" {
        let mut store = match itk::open(&app, &access) {
            Ok(s) => s,
            Err(Failed) => return unavailable(ctx),
        };
        return match store.list(Some(&owner)) {
            Ok(tickets) => reply(ctx, &json!({"ok": true, "admin": false, "tickets": tickets}), 200, !store.bad_text),
            Err(Failed) => unavailable(ctx),
        };
    }
    let number = match php::get(Some(&body), "number") {
        Some(Value::String(n)) => n.to_ascii_uppercase(),
        _ => String::new(),
    };
    if !itk::valid_number(&number) {
        return fail(ctx, json!({"ok": false, "error": "Número de ticket incorrecto."}), 400);
    }
    let mut store = match itk::open(&app, &access) {
        Ok(s) => s,
        Err(Failed) => return unavailable(ctx),
    };
    match store.get(&number, Some(&owner)) {
        Ok(Some(ticket)) => reply(ctx, &json!({"ok": true, "admin": false, "ticket": ticket}), 200, !store.bad_text),
        Ok(None) => fail(ctx, json!({"ok": false, "error": "Ese ticket no existe o no es de tu cuenta."}), 404),
        Err(Failed) => unavailable(ctx),
    }
}
