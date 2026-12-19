//! `/api/pdf-launch`, moved from pdf-launch-api.php (`pdfLaunchOwnerServe`): the owner's list (GET), create and revoke
//! (POST) of PDF Launch publications.
//!
//! The publications live only in the platform's shared PostgreSQL store (`pdfLaunchDb()` → `sharedKvPdo()`), which only
//! PHP reaches: with that store enabled (`HASHCOD_STATE_DATABASE_URL` / `HASHCOD_SEAL_DATABASE_URL`) every request goes
//! to PHP before anything runs. Without it PHP's checks run here in its order (method, origin, `securityBootstrap('api')`,
//! the signed-in account, the per-IP limit) and every request that passes them reaches `pdfLaunchDb()`, which throws:
//! PHP answers its generic 503, and so does this module.
//!
//! The public host (`docs.p.hashcodcodespace.dev`, pdf-launch-public.php) stays in PHP: Caddy sends that host straight to
//! PHP, never to this server (Caddyfile), and its documents are in the same PostgreSQL store.
//!
//! `Step::Php` (before anything is counted): the store enabled, a Host that is not UTF-8, and a session check that needs
//! what only PHP reaches.

use serde_json::json;

use crate::core::platform_access as pa;
use crate::core::{auth, env::shared_kv_enabled, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/pdf-launch";

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: 65536 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    let _ = state;
    Box::pin(async move { run(ctx) })
}

/// `throw new PdfLaunchError($message, $status)` caught by `pdfLaunchOwnerServe`.
fn fail<T>(ctx: &mut Ctx, status: u16, message: &str) -> Step<T> {
    if status == 429 {
        ctx.out.header("Retry-After", "60");
    }
    Step::Halt(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": false, "error": message}), status))
}

/// `preg_match('/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/D', $uid)`.
fn lower_uuid(uid: &str) -> bool {
    let b = uid.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, &c)| if [8, 13, 18, 23].contains(&i) { c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(&c) })
}

fn run(ctx: &mut Ctx) -> Step<Reply> {
    if shared_kv_enabled() {
        return Step::Php;
    }
    step!(pa::host(ctx));
    let session = step!(auth::auth_session(ctx));
    let method = ctx.method.as_str().to_ascii_uppercase();
    if method != "GET" && method != "POST" {
        ctx.out.header("Allow", "GET, POST");
        return fail(ctx, 405, "Método no permitido.");
    }
    let site = pa::server_var(ctx, "HTTP_SEC_FETCH_SITE").unwrap_or_default().to_ascii_lowercase();
    let origin_empty = pa::server_var(ctx, "HTTP_ORIGIN").is_none_or(|o| o.is_empty() || o == "0");
    if site == "cross-site" || site == "same-site" || !auth::origin_allowed(ctx) || (origin_empty && site != "same-origin") {
        return fail(ctx, 403, "Origen no autorizado.");
    }
    step!(security::bootstrap(ctx, "api"));
    ctx.out.remove_header("Access-Control-Allow-Origin");
    ctx.out.remove_header("Access-Control-Allow-Credentials");
    let signed_in = session.as_ref().is_some_and(|s| lower_uuid(&s.uid) && s.guest_until == 0);
    if !signed_in {
        return fail(ctx, 401, "Inicia sesión con tu cuenta para publicar documentos.");
    }
    let rate = step!(security::rate_allow_sliding(ctx, "pdf_launch_owner_ip", 60, 60, None));
    if !rate.allowed {
        return fail(ctx, 429, "Demasiados intentos. Espera un momento.");
    }
    // pdfLaunchDb(): sharedKvPdo() throws RuntimeException('shared_kv_unavailable') without the store.
    Step::Halt(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": false, "error": "No se pudo completar la publicación. Intenta de nuevo."}), 503))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uuids() {
        assert!(lower_uuid("0f8fad5b-d9cb-469f-a165-70867728950e"));
        assert!(!lower_uuid("0F8FAD5B-d9cb-469f-a165-70867728950e"));
        assert!(!lower_uuid("0f8fad5b-d9cb-469f-a165-70867728950"));
    }
}
