//! `/api/vpn-gate` (`?fresh=1` excepted), moved from vpn-gate-lib.php's `vpnGateStatusApi()`: whether this visitor's
//! connection is blocked by the VPN gate. The gate's page polls it ("Ya la desactivé"), and blocked visitors reach it too.
//!
//! router.php answers it before the VPN gate itself and before any other guard or `securityBootstrap` (only the TRACE
//! answer and the project-host checks run first), so `gates::router_prelude` must let this path through without the VPN
//! gate. A verdict that is not cached needs a provider lookup (network) and a cache write; `?fresh` drops the cached
//! verdict first: both are left to PHP.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::phpjson;
use crate::core::vpn_verdict;
use crate::core::{security, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/vpn-gate").then_some(Route { handler: handle, max_body: 1 << 16 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve(ctx) })
}

/// `isset($_GET['fresh'])`, read generously: any parameter whose name mentions it goes to PHP.
fn fresh(ctx: &Ctx) -> bool {
    ctx.query.split('&').any(|p| crate::core::url_decode(p.split('=').next().unwrap_or("")).contains("fresh"))
}

fn reply(ctx: &mut Ctx, body: &Value, flags: phpjson::Flags) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.body = phpjson::encode(body, flags);
    r
}

/// `vpnGateStatusApi()`.
pub(crate) fn serve(ctx: &mut Ctx) -> Step<Reply> {
    if !step!(vpn_verdict::enabled(ctx)) {
        return Step::Go(reply(ctx, &json!({"ok": true, "blocked": false, "enabled": false}), phpjson::DEFAULT));
    }
    let ip = step!(security::client_ip(ctx));
    if step!(vpn_verdict::ip_exempt(ctx, &ip)) {
        return Step::Go(reply(ctx, &json!({"ok": true, "blocked": false}), phpjson::DEFAULT));
    }
    if fresh(ctx) {
        return Step::Php;
    }
    let verdict = step!(vpn_verdict::cached_verdict(ctx, &ip));
    let blocked = verdict.should_block();
    let kind = if blocked { verdict.kind.clone() } else { Value::Null };
    let label = if blocked { json!(vpn_verdict::label(kind.as_str())) } else { Value::Null };
    Step::Go(reply(ctx, &json!({"ok": true, "blocked": blocked, "kind": kind, "label": label}), phpjson::UNICODE))
}
