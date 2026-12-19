//! `/api/tokens/status`, `/api/tokens/consume`, `/api/tokens/unlock`: the old token meter calls of the platform page.
//! No PHP route serves them any more; router.php sends them through to `api.php`, which ends in its unknown-route
//! answer (`404 {"ok":false,"error":"Not found"}`). This reproduces that path without loading PHP:
//!
//! router.php: period guard (Pro), `pqaRequirePermitForMutation`, `securityBootstrap('web')`, `OPTIONS` → 204, then
//! `api.php`: `loadEnvFile()`, `securityBootstrap('api')` a second time (so its rate buckets count twice, as in PHP),
//! `ob_start('ob_gzhandler')`, the `data_storage`, `uploads` and `data_storage/repos` directories, the SQLite index
//! (`SuperGlobalDatabase`), none of the route handlers matches, and the 404 with `Vary: Accept-Encoding` (added by the
//! output handler).
//!
//! The preamble and the output handler are `core::api_php`'s (shared by every route ported out of api.php). Handed to
//! PHP before anything is counted or written: see `api_php::needs_php`.

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    matches!(path, "/api/tokens/status" | "/api/tokens/consume" | "/api/tokens/unlock").then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    step!(api_php::preamble(state, ctx).await);
    let reply = api_php::not_found(ctx);
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
