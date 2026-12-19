//! `POST /api/upload`, `POST /api/file/upload` (api.php): uploads to the platform's file index. Before reading any file
//! api.php counts the request (`upload`, 20 a minute) and requires a signed-in account
//! (`securityRequireMutationAuthIfEnabled()`): Rust answers the rate-limit refusal and the 401 for a request without a
//! session token PHP would look up (none, or one shorter than 16 bytes). Through `ob_gzhandler`, after
//! `core::api_php::preamble`.
//!
//! PHP answers every request with a session token to validate (the upload itself, with its Dilithium hash, the SQLite
//! and JSON index, Supabase Storage and the security audits, only runs for an account), other methods (api.php's later
//! handlers), a rate-limit refusal whose abuse-gate record is PHP's, and array syntax in the query.

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{gates, platform_access, security, Ctx, Reply, Step};
use crate::{step, State};

fn ours(path: &str) -> bool {
    path == "/api/upload" || path == "/api/file/upload"
}

pub fn route_for(path: &str) -> Option<Route> {
    ours(path).then_some(Route { handler: handle, max_body: 1 << 20 })
}

/// router.php's steps are run by the handler itself (`routes::self_prelude`).
pub fn self_prelude(path: &str) -> bool {
    ours(path)
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// The start of a mutation api.php guards with `securityRateAllow($bucket, $limit, 60)` and an account session: the
/// refusal (429 or 401) for a request without a session token to validate; `Php` otherwise. Shared with the gateway.
pub async fn refuse_unsigned(state: &State, ctx: &mut Ctx, bucket: &str, limit: u32) -> Step<Reply> {
    step!(gates::router_prelude_gates_only(state, ctx).await);
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    if api_php::session_lookup_needed(&api_php::session_token(ctx, &get)) {
        return Step::Php;
    }
    if matches!(security::rate_deny_json(&platform_access::probe_copy(ctx), 30), Step::Php) {
        return Step::Php;
    }
    step!(api_php::preamble(state, ctx).await);
    let limit = step!(security::rate_allow_sliding(ctx, bucket, limit, 60, None));
    let reply = if !limit.allowed { step!(security::rate_deny_json(ctx, 30)) } else { security::unauthorized_json(ctx, "Se requiere sesión de cuenta") };
    ctx.out = Reply::new();
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method == hyper::Method::HEAD {
        return Step::Php; // PHP's built-in server answers HEAD itself (headers, no body)
    }
    if ctx.method != hyper::Method::POST {
        return Step::Php;
    }
    refuse_unsigned(state, ctx, "upload", 20).await
}
