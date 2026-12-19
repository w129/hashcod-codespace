//! `/api/ai-access`, `/api/ai-access/request` and `/api/ai-access/status`: router.php's inline block (after
//! `securityBootstrap('web')` and the blanket `OPTIONS`, both in `gates::router_prelude`), with ai-access-lib.php
//! (`core::ai_access`).
//!
//! `Step::Php` (before anything is counted or written): a `multipart/form-data` body (PHP's `php://input` is then
//! empty), and the cases `core::ai_access` leaves to PHP.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::ai_access::{self, Submitted};
use crate::core::{auth, gates, phpjson, security, Ctx, Reply, Step};
use crate::{step, State};

const GUIDE: &str = "/api/ai-access";
const REQUEST: &str = "/api/ai-access/request";
const STATUS: &str = "/api/ai-access/status";

pub fn route_for(path: &str) -> Option<Route> {
    matches!(path, GUIDE | REQUEST | STATUS).then_some(Route { handler: handle, max_body: 65_536 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method == hyper::Method::HEAD;
        crate::core::router_steps::head_without_body(head, serve(ctx, auth::now()))
    })
}

/// `$aiReply($body, $status)`.
fn reply(ctx: &mut Ctx, body: &Value, status: u16) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.body = phpjson::encode(body, phpjson::UNICODE_SLASHES);
    Step::Halt(r)
}

fn not_allowed(ctx: &mut Ctx) -> Step<Reply> {
    reply(ctx, &json!({"ok": false, "error": "Método no permitido"}), 405)
}

fn with_ok(rest: Map<String, Value>) -> Value {
    let mut out = Map::new();
    out.insert("ok".into(), json!(true));
    for (k, v) in rest {
        out.entry(k).or_insert(v);
    }
    Value::Object(out)
}

pub fn serve(ctx: &mut Ctx, now: i64) -> Step<Reply> {
    let uri = gates::sync_path(&ctx.path);
    let method = ctx.method.as_str().to_string();
    if uri != GUIDE && method == "POST" {
        let multipart = ctx.header("content-type").is_some_and(|t| t.trim_start().to_ascii_lowercase().starts_with("multipart/form-data"));
        if multipart {
            return Step::Php;
        }
    }
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    ctx.out.header("Cache-Control", "no-store");
    if uri == GUIDE {
        if method != "GET" {
            return not_allowed(ctx);
        }
        let base = ctx.env.value("PUBLIC_BASE_URL");
        let base = if base.is_empty() { "https://hashcodcodespace.dev".to_string() } else { base };
        let Value::Object(guide) = ai_access::guide(base.trim_end_matches('/')) else { unreachable!() };
        return reply(ctx, &with_ok(guide), 200);
    }
    if method != "POST" {
        return not_allowed(ctx);
    }

    // What PHP will read is decided before the rate limit counts the request.
    let input = if ctx.body.len() <= 4096 {
        match phpjson::decode(&ctx.body) {
            Ok(v) => v.filter(phpjson::is_array),
            Err(_) => return Step::Php,
        }
    } else {
        None
    };
    let fields = match (&input, uri == REQUEST) {
        (Some(v), true) => Some(step!(ai_access::validate(v))),
        _ => None,
    };
    if matches!(fields, Some(Ok(_))) {
        step!(ai_access::submit_precheck(ctx, now));
    }
    let text = |k: &str| match input.as_ref().and_then(|i| phpjson::get(i, k)) {
        Some(Value::String(s)) => s.clone(),
        _ => String::new(),
    };
    let (id, secret) = (text("id"), text("secret"));
    let status = match (&input, uri == STATUS) {
        (Some(_), true) => Some(step!(ai_access::status(ctx, &id, &secret, false))),
        _ => None,
    };

    let rate = if uri == REQUEST {
        step!(security::rate_allow_sliding(ctx, "ai_access_request", 5, 3600, None))
    } else {
        step!(security::rate_allow_sliding(ctx, "ai_access_status", 30, 60, None))
    };
    if !rate.allowed {
        ctx.out.header("Retry-After", rate.retry_after.to_string());
        return reply(ctx, &json!({"ok": false, "code": "rate_limited", "error": "Demasiados intentos. Espera un poco."}), 429);
    }
    let Some(_input) = input else {
        return reply(ctx, &json!({"ok": false, "error": "Envía un JSON válido de hasta 4 KB."}), 400);
    };
    if uri == REQUEST {
        let fields = match fields.expect("validated above") {
            Ok(f) => f,
            Err(error) => return reply(ctx, &json!({"ok": false, "error": error}), 400),
        };
        return match step!(ai_access::submit(ctx, &fields, now)) {
            Submitted::Refused { status, error } => reply(ctx, &json!({"ok": false, "error": error}), status),
            Submitted::Ok { id, secret } => reply(
                ctx,
                &json!({"ok": true, "id": id, "secret": secret, "status": "pending", "next": "Guarda id y secret. Consulta POST /api/ai-access/status con ellos; el administrador debe aprobar tu acceso."}),
                200,
            ),
        };
    }
    if ai_access::status_reads_store(&id, &secret) {
        ai_access::file(ctx); // aiAccessFile()'s mkdir, as PHP reads the store now
    }
    match status.expect("read above") {
        None => reply(ctx, &json!({"ok": false, "error": "Solicitud no encontrada."}), 404),
        Some(found) => reply(ctx, &with_ok(found), 200),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routes() {
        assert!(route_for("/api/ai-access").is_some());
        assert!(route_for("/api/ai-access/status").is_some());
        assert!(route_for("/api/ai-access/other").is_none());
    }
}
