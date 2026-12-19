//! `POST /api/platform-subscription`, moved from `platform-subscription-api.php` (and `tokenizationAdminTicket()` from
//! tokenization-lib.php): `{action:'auth', key}` checks the administrator's tokenization key with the edge function and,
//! when it answers with a ticket, keeps that ticket in the sealed `hashcod_tokenization_admin_v1` cookie;
//! `{action:'storage_inspect'|'storage_issue', ...}` forwards a storage-unlock request with that ticket; anything else
//! is 410 (Premium+ is assigned from the admin panel).
//!
//! router.php rewrites `REQUEST_URI` to `/api/admin-device/status` first, so the API's `platformPeriodGuard()` and
//! `securityBootstrap('api')` run with that path (`pa::bootstrap_status`).
//!
//! `Step::Php`: whatever the guard or the bootstrap leave to PHP; a body PHP would decode differently from serde_json
//! (decided before anything is counted); after the edge call, the renewal of an expired edge period (`hcs::call`), an
//! edge answer serde_json cannot read as PHP does, and a ticket expiry `setcookie()` would refuse (PHP throws there).

use serde_json::{json, Map, Value};

use crate::core::platform_access as pa;
use crate::core::router_steps::{php_index, php_intval, php_string};
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/platform-subscription";
const ADMIN_COOKIE: &str = "hashcod_tokenization_admin_v1";
const MAX: usize = 16384;

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: MAX })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

fn fail<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    pa::halt(ctx, json!({"ok": false, "error": error}), status)
}

/// `tokenizationAdminTicket()`: the ticket sealed in the admin cookie, `''` when absent, foreign or expired.
pub fn admin_ticket(ctx: &Ctx) -> Step<String> {
    let secret = step!(auth::access_secret(&ctx.env));
    let host = step!(pa::host(ctx));
    let Some(data) = pa::open(&secret, ctx, ADMIN_COOKIE) else { return Step::Go(String::new()) };
    if pa::get(&data, "kind") != Some(&json!("tokenization-admin-v1"))
        || pa::php_str(pa::get(&data, "host")) != host
        || php_intval(pa::get(&data, "expiresAt").unwrap_or(&Value::Null)) <= auth::now()
    {
        return Step::Go(String::new());
    }
    Step::Go(match pa::get(&data, "ticket") {
        Some(Value::String(t)) => t.clone(),
        _ => String::new(),
    })
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    // A body PHP would read differently goes to PHP before the guard or the bootstrap count anything.
    let post = ctx.method.as_str() == "POST";
    if post && ctx.body.len() <= MAX {
        step!(hcs::decode_php(&ctx.body));
    }

    // router.php set REQUEST_URI to the admin-device status path before requiring the API.
    let path = std::mem::replace(&mut ctx.path, pa::STATUS_URI.to_string());
    let guard = crate::core::router_steps::period_guard(state, ctx, false, true).await;
    ctx.path = path;
    step!(guard);
    step!(pa::bootstrap_status(ctx));
    if !post {
        return fail(ctx, "Method not allowed.", 405);
    }
    if !auth::origin_allowed(ctx) || pa::cross_site(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    if pa::content_length(ctx) > MAX as i64 {
        return fail(ctx, "Request too large.", 413);
    }
    let body = if ctx.body.len() <= MAX { step!(hcs::decode_php(&ctx.body)) } else { None };
    let Some(body) = body else { return fail(ctx, "Invalid request.", 400) };
    let period = step!(auth::period_data(ctx));
    let Some(token) = php_string(period.as_ref().and_then(|d| php_index(d, "token"))) else { return Step::Php };
    let action = php_index(&body, "action");
    let client_ip = step!(security::client_ip(ctx));

    if action == Some(&json!("auth")) {
        let key = match php_index(&body, "key") {
            Some(Value::String(k)) => k.clone(),
            _ => String::new(),
        };
        let forward = json!({"token": token, "key": key});
        let response = step!(hcs::call(&state.edge, ctx, &client_ip, "tokenization.auth", Some(&forward), hcs::AccountPro::NoAccount).await);
        let Some(mut data) = step!(hcs::decode_php(&response.raw)) else { return fail(ctx, "Servicio no disponible.", 503) };
        let ticket = php_index(&data, "adminTicket").and_then(Value::as_str).filter(|t| t.len() <= 4096).map(str::to_string);
        let expires = php_index(&data, "expiresAt").and_then(Value::as_i64);
        if !pa::php_empty(php_index(&data, "ok")) {
            if let (Some(ticket), Some(expires)) = (ticket, expires) {
                let secret = step!(auth::access_secret(&ctx.env));
                let host = step!(pa::host(ctx));
                let sealed = secret.seal(&json!({"kind": "tokenization-admin-v1", "host": host, "ticket": ticket, "expiresAt": expires}));
                let secure = auth::is_https(ctx);
                // setcookie() throws for an expiry past year 9999: PHP ends in an error there.
                let Some(header) = auth::setcookie_header(ADMIN_COOKIE, &sealed, expires, "/", secure, true, "Strict", auth::now()) else { return Step::Php };
                ctx.out.add_header("Set-Cookie", header);
            }
        }
        if let Value::Object(map) = &mut data {
            map.shift_remove("adminTicket");
        }
        return Step::Go(hcs::json_reply(std::mem::take(&mut ctx.out), &data, response.status));
    }

    let issue = action == Some(&json!("storage_issue"));
    if issue || action == Some(&json!("storage_inspect")) {
        if issue && php_index(&body, "confirmedPayment") != Some(&Value::Bool(true)) {
            return fail(ctx, "Confirma el pago recibido antes de emitir el token.", 400);
        }
        let ticket = step!(admin_ticket(ctx));
        if ticket.is_empty() {
            return fail(ctx, "Se requiere acceso administrativo.", 403);
        }
        let grant = php_index(&body, "grantMiB").and_then(Value::as_i64).unwrap_or(0);
        let reference = match php_index(&body, "reference") {
            Some(Value::String(r)) => r.clone(),
            _ => String::new(),
        };
        let mut forward = Map::new();
        forward.insert("token".into(), json!(token));
        forward.insert("adminTicket".into(), json!(ticket));
        forward.insert("reference".into(), json!(reference));
        forward.insert("grantMiB".into(), json!(grant));
        let edge_action = if issue { "storage.issue" } else { "storage.inspect" };
        let response = step!(hcs::call(&state.edge, ctx, &client_ip, edge_action, Some(&Value::Object(forward)), hcs::AccountPro::NoAccount).await);
        return hcs::forward(std::mem::take(&mut ctx.out), &response, hcs::Download::No);
    }
    fail(ctx, "Premium+ se asigna desde el panel de administración.", 410)
}

#[cfg(test)]
mod tests;
