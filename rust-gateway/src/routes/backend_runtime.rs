//! `/api/backend-runtime/*` (backend-runtime.php's Toolbook panel API, reached through api.php).
//!
//! Rust answers what needs neither the certificates database nor a cron task: `POST run` refused for a request that is
//! not same-origin with `X-Requested-With: XMLHttpRequest` (403) or for an unknown task (404), and any other path or
//! method (404 "Ruta no encontrada"). The answers carry their own `Content-Length` (`hashcodJsonResponse`), so PHP
//! does not compress them. Runs after `core::api_php::preamble`.
//!
//! PHP answers `GET status` (live checks of the constancia SQLite database and its mirror queue) and `POST run` of a
//! known task (it runs the task); both decided before anything is counted.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::router_steps::server_var;
use crate::core::{auth, phpjson, Ctx, Reply, Step};
use crate::{step, State};

const TASKS: [&str; 2] = ["constancia-mirror", "diagram-cleanup"];

pub fn route_for(path: &str) -> Option<Route> {
    path.starts_with("/api/backend-runtime/").then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// `hashcodJsonResponse($payload, $status)`.
fn json_response(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    let body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("Content-Length", body.len().to_string());
    r.header("Connection", "close");
    r.body = body;
    r
}

/// `$body = json_decode(file_get_contents('php://input', false, null, 0, 4096), true)` → `(string)($body['task'] ?? '')`,
/// as far as it decides anything: whether it names a task.
fn task_named(body: &[u8]) -> Result<bool, ()> {
    let raw = &body[..body.len().min(4096)];
    let decoded = phpjson::decode(raw).map_err(|_| ())?;
    let task = match decoded.as_ref() {
        Some(Value::Object(m)) => m.get("task"),
        _ => None,
    };
    Ok(task.and_then(Value::as_str).is_some_and(|t| TASKS.contains(&t)))
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let sub = ctx.path["/api/backend-runtime/".len()..].to_string();
    let method = ctx.method.as_str().to_string();
    if sub == "status" && method == "GET" {
        return Step::Php;
    }
    let run = sub == "run" && method == "POST";
    let allowed = auth::origin_allowed(ctx)
        && server_var(ctx, "HTTP_X_REQUESTED_WITH").is_some_and(|v| v.eq_ignore_ascii_case("XMLHttpRequest"));
    if run && allowed {
        match task_named(&ctx.body) {
            Ok(false) => {}
            _ => return Step::Php,
        }
    }
    step!(api_php::preamble(state, ctx).await);
    let reply = if !run {
        json_response(ctx, &json!({"ok": false, "error": "Ruta no encontrada"}), 404)
    } else if !allowed {
        json_response(ctx, &json!({"ok": false, "error": "Se requiere una solicitud del mismo origen."}), 403)
    } else {
        json_response(ctx, &json!({"ok": false, "error": "Tarea desconocida."}), 404)
    };
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
