//! `POST /api/pro/cedula` (pro-cedula-api.php, docs/PRO_CEDULA.md): checks a Dominican cédula for the Hashcod Pro
//! checkout (core/cedula.rs). router.php reaches it right after the gates, before any period exists, with
//! `REQUEST_URI` rewritten to `/api/admin-device/status` (the bootstrap's status bucket; `ctx.path` is rewritten too).
//!
//! Left to PHP, decided before the bootstrap counts the request: a cédula PHP would look up in the administrator's
//! DGII list (PostgreSQL, shared store on), and a body PHP's `json_decode` reads differently.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::raas_php as php;
use crate::core::{auth, cedula, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/pro/cedula").then_some(Route { handler, max_body: hcs::MAX_BODY })
}

fn handler<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(run(ctx))
}

fn json_reply(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    std::mem::take(&mut ctx.out).hcs_json(payload, status)
}

fn error(ctx: &mut Ctx, message: &str, status: u16) -> Step<Reply> {
    Step::Go(json_reply(ctx, &json!({"ok": false, "error": message}), status))
}

pub(crate) async fn run(ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method.as_str() != "POST" {
        return error(ctx, "Method not allowed.", 405);
    }
    if !auth::origin_allowed(ctx) || php::cross_site(ctx) {
        return error(ctx, "Same-origin request required.", 403);
    }
    // What hcsBody will read, asked now: a body only PHP reads, or a cédula it would look up in its own list.
    match hcs::body(ctx) {
        Step::Php => return Step::Php,
        Step::Go(body) if cedula::lookup_needs_php() && cedula::digits(php::get(Some(&body), "cedula")).is_some() => return Step::Php,
        _ => {}
    }
    ctx.path = "/api/admin-device/status".into();
    step!(security::bootstrap(ctx, "api"));
    let rate = step!(security::rate_allow_sliding(ctx, "pro_cedula", 12, 60, None));
    if !rate.allowed {
        return error(ctx, "Demasiadas verificaciones. Espera un minuto.", 429);
    }
    let day = step!(security::rate_allow_sliding(ctx, "pro_cedula_day", 60, 86400, None));
    if !day.allowed {
        return error(ctx, "Has alcanzado el límite diario de verificaciones.", 429);
    }
    let body = step!(hcs::body(ctx));
    let mut out = Map::new();
    out.insert("ok".into(), json!(true));
    for (k, v) in cedula::verify(php::get(Some(&body), "cedula")).await {
        out.entry(k).or_insert(v);
    }
    Step::Go(json_reply(ctx, &Value::Object(out), 200))
}
