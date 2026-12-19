//! `/api/ai-chat-gate`, moved from `ai-chat-gate.php`: the AI relay asks here, with the visit's cookies, browser and host,
//! whether it may serve the chat (204 only with a signed-in Hashcod account).

use serde_json::json;

use crate::core::platform_access as pa;
use crate::core::{auth, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/ai-chat-gate";

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: 0 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

/// The `$deny` closure: Content-Type, status, `json_encode(..., JSON_UNESCAPED_UNICODE)`.
fn deny(ctx: &Ctx, status: u16, error: &str) -> Step<Reply> {
    let mut reply = ctx.out.clone();
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.status = status;
    reply.body = crate::seal::php_json_unicode(&json!({"ok": false, "error": error}));
    Step::Halt(reply)
}

async fn run(_state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let session = step!(auth::auth_session(ctx));
    ctx.out.header("Cache-Control", "no-store, private");
    ctx.out.header("Vary", "Cookie");
    let xhr = pa::server_var(ctx, "HTTP_X_REQUESTED_WITH").unwrap_or_default();
    if !auth::origin_allowed(ctx) || !xhr.eq_ignore_ascii_case("XMLHttpRequest") {
        return deny(ctx, 403, "Petición de otro sitio.");
    }
    if pa::cross_site(ctx) {
        return deny(ctx, 403, "Petición de otro sitio.");
    }
    // mldsaAccessAuthorized() is always true (ML-DSA-87 is no longer an entry requirement).
    if session.is_none() {
        return deny(ctx, 401, "Inicia sesión en tu cuenta de Hashcod para usar la IA.");
    }
    step!(pa::bootstrap_status(ctx));
    let rate = step!(security::rate_allow_sliding(ctx, "ai-chat", 90, 60, None));
    if !rate.allowed {
        return deny(ctx, 429, "Demasiados mensajes seguidos. Espera un minuto.");
    }
    let mut reply = std::mem::take(&mut ctx.out);
    reply.status = 204;
    // PHP's SAPI adds its default type to any answer that set none, 204 included.
    reply.header("Content-Type", "text/html; charset=UTF-8");
    reply.body = Vec::new();
    Step::Go(reply)
}

#[cfg(test)]
mod tests;
