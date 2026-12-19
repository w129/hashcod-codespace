//! `/health/live` (`backend-runtime.php`, `hashcodHealthServe`): the liveness probe, which touches no dependency.
//!
//! router.php answers `/health/*` late: after its preamble (VPN and RaaS-debt gates: `gates::router_prelude`, which
//! therefore must also handle this non-`/api/` path), `pqaRequirePermitForMutation`, `securityBootstrap('web')` and
//! the blanket `OPTIONS` → 204. No period guard applies.
//!
//! `/health/ready` and `/health/startup` run the dependency checks (`hashcodHealthChecks`): `storage` (write and delete
//! a probe file in `data_storage/`), `disk` (more than 50 MB free there), `constancia-db` (passes: router.php never has
//! the constancia library loaded when it reaches these probes on a path Rust answers), `crypto` (passes: the platform's
//! PHP is built with sodium and OpenSSL) and `supabase` (the circuit breaker in PHP's APCu cache, which only ever opens
//! after a failed Supabase call). With Supabase configured the breaker's state is PHP's alone: `Step::Php`. Without it
//! no Supabase call is ever made, the breaker stays closed and the check passes. The startup probe's latch is a PHP
//! `static`, reset on every request, so both probes answer alike.

use serde_json::json;

use super::{Fut, Route};
use crate::core::router_steps::{pqa_require_permit_for_mutation, with_default_content_type};
use crate::core::{security, Ctx, Reply, Step};
use crate::{step, State};

const LIVE: &str = "/health/live";
const READY: &str = "/health/ready";
const STARTUP: &str = "/health/startup";

pub fn route_for(path: &str) -> Option<Route> {
    matches!(path, LIVE | READY | STARTUP).then_some(Route { handler: handle, max_body: 65_536 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve(ctx) })
}

/// `disk_free_space($dir)` (statvfs: available blocks × fragment size); `None` where PHP gets `false`.
fn disk_free_space(dir: &std::path::Path) -> Option<f64> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(dir.as_os_str().as_bytes()).ok()?;
    let mut buf: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: `c` is a valid NUL-terminated path and `buf` a writable statvfs.
    if unsafe { libc::statvfs(c.as_ptr(), &mut buf) } != 0 {
        return None;
    }
    let unit = if buf.f_frsize != 0 { buf.f_frsize as f64 } else { buf.f_bsize as f64 };
    Some(buf.f_bavail as f64 * unit)
}

/// `hashcodHealthRun(hashcodHealthChecks())`: the status and the per-check results, in PHP's order.
fn health_run(ctx: &Ctx) -> (&'static str, serde_json::Map<String, serde_json::Value>) {
    let data = ctx.env.app_dir.join("data_storage");
    let storage = || {
        if !data.is_dir() {
            let mut b = std::fs::DirBuilder::new();
            b.recursive(true);
            std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
            if b.create(&data).is_err() {
                return false;
            }
        }
        let probe = data.join(format!(".health-{}", std::process::id()));
        let ok = std::fs::write(&probe, b"1").is_ok();
        let _ = std::fs::remove_file(&probe);
        ok
    };
    let disk = || disk_free_space(if data.is_dir() { &data } else { &ctx.env.app_dir }).is_none_or(|free| free > 50.0 * 1024.0 * 1024.0);
    let checks: [(&str, bool, &dyn Fn() -> bool); 5] =
        [("storage", true, &storage), ("disk", true, &disk), ("constancia-db", false, &|| true), ("crypto", true, &|| true), ("supabase", false, &|| true)];
    let mut status = "ok";
    let mut results = serde_json::Map::new();
    for (name, required, check) in checks {
        let started = std::time::Instant::now();
        let pass = check();
        let ms = crate::core::gates::php_round(started.elapsed().as_secs_f64() * 1000.0, 0) as i64;
        let state = if pass { "ok" } else if required { "unavailable" } else { "degraded" };
        results.insert(name.into(), json!({"status": state, "ms": ms}));
        if !pass {
            status = if required { "unavailable" } else if status == "unavailable" { status } else { "degraded" };
        }
    }
    (status, results)
}

fn serve(ctx: &mut Ctx) -> Step<Reply> {
    let probe = if ctx.path == LIVE { "live" } else if ctx.path == READY { "ready" } else { "startup" };
    if probe != "live" && step!(crate::core::supabase_cfg::configured(&ctx.env)) {
        return Step::Php; // the circuit breaker's state lives in PHP's cache
    }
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
    if probe == "live" {
        reply.status = 200;
        reply.header("Content-Type", "application/json; charset=utf-8");
        if method == "GET" {
            reply.body = crate::seal::php_json(&json!({"status": "ok", "probe": "live", "checks": []}));
        }
        return Step::Go(reply);
    }
    let (status, results) = health_run(ctx);
    reply.status = if status == "unavailable" { 503 } else { 200 };
    reply.header("Content-Type", "application/json; charset=utf-8");
    if method == "GET" {
        let body = json!({"status": status, "probe": probe, "checks": results});
        reply.body = crate::core::phpjson::encode(&body, crate::core::phpjson::SLASHES);
    }
    Step::Go(reply)
}
