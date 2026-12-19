//! `POST /api/hashcod-file-code` `{action:'issue'}`, moved from `hashcod-file-code-api.php`: a new platform-generated
//! file code (`core::file_code::issue`), recorded in PHP's registry under `data_storage/security/file-codes/issued/`.
//!
//! router.php rewrites `REQUEST_URI` to `/api/admin-device/status` first, so `securityBootstrap('api')` and the API's
//! `platformPeriodGuard(true)` run with that path.
//!
//! `Step::Php` (before anything is counted or written): with the shared Redis state configured (the registry and the
//! rate counters live there), `{action:'contact'}` (the uploader's details: validation with `filter_var` and storage
//! in the shared KV, left to PHP), a body serde_json cannot read as PHP does, and whatever the guard or bootstrap leave
//! to PHP (a platform secret only PHP reads).

use serde_json::json;

use crate::core::platform_access as pa;
use crate::core::router_steps::php_index;
use crate::core::{auth, file_code, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/hashcod-file-code";

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: hcs::MAX_BODY })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

fn fail<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    pa::halt(ctx, json!({"ok": false, "error": error}), status)
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if security::shared_state_configured() {
        return Step::Php;
    }
    let post = ctx.method.as_str().eq_ignore_ascii_case("POST");
    if post {
        // What would end in PHP, decided before anything is counted or written.
        match hcs::body(ctx) {
            Step::Php => return Step::Php,
            Step::Go(body) if php_index(&body, "action") == Some(&json!("contact")) => return Step::Php,
            _ => {}
        }
        step!(file_code::secret(&ctx.env));
    }

    if !post {
        return fail(ctx, "Method not allowed.", 405);
    }
    if !auth::origin_allowed(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    step!(pa::bootstrap_status(ctx));
    let path = std::mem::replace(&mut ctx.path, pa::STATUS_URI.to_string());
    let guard = crate::core::router_steps::period_guard(state, ctx, true, true).await;
    ctx.path = path;
    step!(guard);
    let body = step!(hcs::body(ctx));
    if php_index(&body, "action") != Some(&json!("issue")) {
        return fail(ctx, "Acción no válida.", 400);
    }
    let rate = step!(security::rate_allow_sliding(ctx, "hashcod_file_code_issue", 120, 600, None));
    if !rate.allowed {
        return fail(ctx, "Demasiados códigos seguidos. Espera unos minutos.", 429);
    }
    let code = step!(file_code::issue(ctx));
    if code.is_empty() {
        return fail(ctx, "No se pudo generar el código. Intenta de nuevo.", 503);
    }
    Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "code": code}), 200))
}

#[cfg(test)]
mod tests;
