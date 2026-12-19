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
//! Handed to PHP before anything is counted or written: a request PHP would gzip/deflate (`Accept-Encoding` naming
//! either), when one of the `.env` files `loadEnvFile` reads exists (it changes PHP's environment), and when
//! `data_storage/super_database.sqlite` does not exist yet (PHP creates it).

use serde_json::json;

use super::{Fut, Route};
use crate::core::router_steps::{pqa_require_permit_for_mutation, server_var, with_default_content_type};
use crate::core::{security, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    matches!(path, "/api/tokens/status" | "/api/tokens/consume" | "/api/tokens/unlock").then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// What only PHP can answer exactly (see the module notes).
fn needs_php(ctx: &Ctx) -> bool {
    if ctx.method.as_str() != "OPTIONS" {
        let encoding = server_var(ctx, "HTTP_ACCEPT_ENCODING").unwrap_or_default();
        if encoding.contains("gzip") || encoding.contains("deflate") {
            return true;
        }
    }
    let app = &ctx.env.app_dir;
    let secrets = &ctx.env.secrets_dir;
    let env_files = [app.join(".env"), secrets.join(".env"), secrets.join("env"), secrets.join(".env.local"), secrets.join("dotenv")];
    env_files.iter().any(|p| p.exists()) || !app.join("data_storage/super_database.sqlite").is_file()
}

/// `if (!file_exists($dir)) @mkdir($dir, 0777, true);`
fn ensure_dir(path: &std::path::Path) {
    if !path.exists() {
        use std::os::unix::fs::DirBuilderExt;
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o777).create(path);
    }
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if needs_php(ctx) {
        return Step::Php;
    }
    let path = ctx.path.clone();
    step!(crate::core::router_steps::period_guard(state, ctx, true, true).await);
    step!(pqa_require_permit_for_mutation(ctx, &path));
    step!(security::bootstrap(ctx, "web"));
    if ctx.method.as_str() == "OPTIONS" {
        let mut reply = ctx.out.clone();
        reply.status = 204;
        return Step::Go(with_default_content_type(reply));
    }
    // api.php
    step!(security::bootstrap(ctx, "api"));
    let app = ctx.env.app_dir.clone();
    ensure_dir(&app.join("data_storage"));
    ensure_dir(&app.join("uploads"));
    ensure_dir(&app.join("data_storage/repos"));
    let mut reply = ctx.out.clone();
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.status = 404;
    reply.body = crate::seal::php_json_unicode(&json!({"ok": false, "error": "Not found"}));
    reply.add_header("Vary", "Accept-Encoding");
    Step::Go(reply)
}
