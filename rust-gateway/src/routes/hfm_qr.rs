//! `POST /api/hfm-qr`, moved from `hfm-qr-api.php` and `hfm-qr-lib.php`: `{action:'issue', name, doc, dark}` keeps a
//! Markdown document for 20 seconds under a one-time QR token; `{action:'read', token}` gives it back.
//!
//! The documents live only in the shared Redis state (`sharedStateSetEx('hfm-qr', …)`). Without Redis configured PHP
//! can store nothing: `issue` answers 503 and `read` 410 once the request passes its checks, and Rust answers the same.
//! With Redis configured the whole route goes to PHP (`Step::Php`, before anything is counted).
//!
//! router.php rewrites `REQUEST_URI` to `/api/admin-device/status` first, so `securityBootstrap('api')` runs with that path.

use serde_json::{json, Value};

use crate::core::platform_access as pa;
use crate::core::router_steps::php_index;
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/hfm-qr";
/// `HFM_QR_MAX`.
const QR_MAX: usize = 262_144;
/// `securityReadJsonBody(HFM_QR_MAX*6+4096)`.
const BODY_MAX: usize = QR_MAX * 6 + 4096;

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: BODY_MAX })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

fn fail<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    pa::halt(ctx, json!({"ok": false, "error": error}), status)
}

/// `securityReadJsonBody($max)`: `Some(data)` when it reads, `None` for its `ok => false` answers.
fn read_json_body(ctx: &Ctx, max: usize) -> Step<Option<Value>> {
    if pa::content_length(ctx) > max as i64 || ctx.body.len() > max {
        return Step::Go(None);
    }
    if crate::core::env::php_trim_bytes(&ctx.body).is_empty() {
        return Step::Go(Some(Value::Array(Vec::new())));
    }
    hcs::decode_php(&ctx.body)
}

/// `preg_match('/\.(md|markdown)$/iD', $name)`.
fn markdown_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if security::shared_state_configured() {
        return Step::Php; // the QR documents and the rate counters live in Redis
    }
    let post = ctx.method.as_str() == "POST";
    if post {
        step!(read_json_body(ctx, BODY_MAX));
    }

    step!(pa::bootstrap_status(ctx));
    ctx.out.header("Cache-Control", "no-store");
    ctx.out.header("Referrer-Policy", "no-referrer");
    if !post {
        return fail(ctx, "Method not allowed", 405);
    }
    let site = pa::server_var(ctx, "HTTP_SEC_FETCH_SITE");
    if !auth::origin_allowed(ctx) || matches!(site.as_deref(), Some("cross-site") | Some("same-site")) {
        return fail(ctx, "Same-origin request required", 403);
    }
    let Some(body) = step!(read_json_body(ctx, BODY_MAX)) else { return fail(ctx, "Documento demasiado grande o inválido.", 400) };
    let action = php_index(&body, "action");

    if action == Some(&json!("issue")) {
        let path = std::mem::replace(&mut ctx.path, pa::STATUS_URI.to_string());
        let guard = crate::core::router_steps::period_guard(state, ctx, false, true).await;
        ctx.path = path;
        step!(guard);
        let rate = step!(security::rate_allow_sliding(ctx, "hfm_qr_issue", 20, 60, None));
        if !rate.allowed {
            return fail(ctx, "Demasiados QR. Intenta de nuevo en un minuto.", 429);
        }
        let doc_ok = matches!(php_index(&body, "doc"), Some(Value::String(d)) if d.len() <= QR_MAX);
        let name_ok = match php_index(&body, "name") {
            Some(Value::String(n)) => n.len() <= 240 && markdown_name(n) && !n.bytes().any(|b| b < 0x20 || b == 0x7f),
            _ => false,
        };
        if !doc_ok || !name_ok {
            return fail(ctx, "Selecciona un Markdown de hasta 256 KiB.", 400);
        }
        // hfmQrIssue(): sharedStateSetEx() without Redis is "unavailable", so nothing is stored.
        return fail(ctx, "El almacenamiento temporal no está disponible.", 503);
    }
    if action == Some(&json!("read")) {
        let rate = step!(security::rate_allow_sliding(ctx, "hfm_qr_read", 60, 60, None));
        if !rate.allowed {
            return fail(ctx, "Demasiados intentos.", 429);
        }
        // hfmQrRead(): sharedStateGet() without Redis reads nothing, whatever the token.
        return fail(ctx, "Este QR ha vencido o no existe. Solicita uno nuevo.", 410);
    }
    fail(ctx, "Acción inválida", 400)
}

#[cfg(test)]
mod tests;
