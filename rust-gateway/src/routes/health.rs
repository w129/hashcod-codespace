//! `/health/live` (`backend-runtime.php`, `hashcodHealthServe`): the liveness probe, which touches no dependency.
//!
//! router.php answers `/health/*` late: after its preamble (VPN and RaaS-debt gates: `gates::router_prelude`, which
//! therefore must also handle this non-`/api/` path), `pqaRequirePermitForMutation`, `securityBootstrap('web')` and
//! the blanket `OPTIONS` → 204. No period guard applies.
//!
//! `/health/ready` and `/health/startup` stay in PHP: they report the Supabase circuit breaker, which lives in PHP's
//! per-process APCu cache, so Rust cannot give the same answer.

use serde_json::json;

use super::{Fut, Route};
use crate::core::router_steps::{pqa_require_permit_for_mutation, with_default_content_type};
use crate::core::{security, Ctx, Reply, Step};
use crate::{step, State};

const LIVE: &str = "/health/live";

pub fn route_for(path: &str) -> Option<Route> {
    (path == LIVE).then_some(Route { handler: handle, max_body: 65_536 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve(ctx) })
}

fn serve(ctx: &mut Ctx) -> Step<Reply> {
    let path = ctx.path.clone();
    step!(pqa_require_permit_for_mutation(ctx, &path));
    step!(security::bootstrap(ctx, "web"));
    let method = ctx.method.as_str().to_string();
    let mut reply = ctx.out.clone();
    if method == "OPTIONS" {
        reply.status = 204;
        return Step::Go(with_default_content_type(reply));
    }
    reply.header("Cache-Control", "no-store");
    reply.header("X-Content-Type-Options", "nosniff");
    if method != "GET" && method != "HEAD" {
        reply.status = 405;
        reply.header("Allow", "GET, HEAD");
        return Step::Go(with_default_content_type(reply));
    }
    reply.status = 200;
    reply.header("Content-Type", "application/json; charset=utf-8");
    if method == "GET" {
        reply.body = crate::seal::php_json(&json!({"status": "ok", "probe": "live", "checks": []}));
    }
    Step::Go(reply)
}
