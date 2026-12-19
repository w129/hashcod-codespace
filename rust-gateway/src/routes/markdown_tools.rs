//! `/api/markdown-tools` (markdown-tools-api.php), as PHP actually answers it.
//!
//! markdown-tools-api.php starts with `require_once 'hashcod-shared-cloud.php'` without defining `HCS_LIBRARY_ONLY`, so
//! that file's last line runs the shared-workspace facade (`hashcodSharedCloudHandle()`) and exits: no request ever
//! reaches the Markdown tool's own code (markdown-tools-lib.php). With `HASHCOD_SHARED_ROUTE` unset the facade serves its
//! default route, the cloud Files (`/api/hashcod-shared-files`), with `REQUEST_URI` left as `/api/markdown-tools` (so
//! `securityBootstrap('api')` counts it in the general API buckets), after router.php's generic period guard (Pro) and
//! permit check (`gates::router_prelude`; it is one of the routes dispatched before the web bootstrap).
//!
//! This handler gives that same answer through `shared_cloud::facade`. Should markdown-tools-api.php ever define
//! `HCS_LIBRARY_ONLY` (the tool then runs its own code: an external converter Rust does not run), the request goes to
//! PHP: the file is read on each request.

use super::{shared_cloud, Fut, Route};
use crate::core::{hcs, Ctx, Reply, Step};
use crate::State;

const PATH: &str = "/api/markdown-tools";

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: hcs::MAX_BODY })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// The controller still loads the facade as a running script: no `HCS_LIBRARY_ONLY` before its first `require`.
fn facade_runs(ctx: &Ctx) -> bool {
    let Ok(text) = std::fs::read_to_string(ctx.env.app_dir.join("markdown-tools-api.php")) else { return false };
    let facade = text.find("hashcod-shared-cloud.php");
    facade.is_some() && text.find("HCS_LIBRARY_ONLY").is_none_or(|flag| facade.is_some_and(|f| f < flag))
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if !facade_runs(ctx) {
        return Step::Php;
    }
    shared_cloud::facade(state, ctx, "/api/hashcod-shared-files", false).await
}
