//! `/api/prs/*` (PRS Code, api.php): every path under `/api/prs/` first needs an account session
//! (`securityRequireAccountSession`, run by api.php for its account tools before any route).
//!
//! Rust answers what PHP answers without looking anything up: no session token, or one shorter than 16 bytes after
//! `trim`, is refused with `401 {"ok":false,"error":"Se requiere sesión de cuenta","code":"unauthorized"}` (through
//! `ob_gzhandler`), after `core::api_php::preamble`. A request that carries a longer token goes to PHP, whose account
//! store validates it (and which then runs the PRS routes: session, boot, share, paste, paste/:id, analyze, lint).

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{security, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    path.starts_with("/api/prs/").then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    if api_php::session_lookup_needed(&api_php::session_token(ctx, &get)) {
        return Step::Php;
    }
    step!(api_php::preamble(state, ctx).await);
    let reply = security::unauthorized_json(ctx, "Se requiere sesión de cuenta");
    ctx.out = Reply::new();
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
