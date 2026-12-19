//! `/api/platform-raas` (platform-raas-api.php) and `/api/raas-debt` (`raasDebtApi` in raas-debt-lib.php).
//!
//! router.php rewrites `REQUEST_URI` to `/api/admin-device/status` before either runs (`raasDebtApi` does it itself),
//! so `securityBootstrap('api')` puts them in the background-query bucket (`admin_device_status`, 180 per minute) and
//! skips the generic API limits: `ctx.path` is rewritten the same way before the bootstrap.
//!
//! `/api/raas-debt` is answered in router.php right after the VPN gate, before the debt gate and everything after it.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::raas::{self, Catalog, Limit};
use crate::core::raas_ledger::{self as ledger, JournalSlot};
use crate::core::raas_php as php;
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    match path {
        "/api/platform-raas" => Some(Route { handler: platform_raas, max_body: hcs::MAX_BODY }),
        "/api/raas-debt" => Some(Route { handler: raas_debt, max_body: hcs::MAX_BODY }),
        _ => None,
    }
}

/// `hcsJson($payload, $status)` on top of the headers sent so far, with PHP's encoding of floats and empty arrays.
fn hcs_json(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    let mut r = std::mem::take(&mut ctx.out).hcs_json(&Value::Null, status);
    r.body = php::encode(payload, php::UNICODE_SLASHES).into_bytes();
    r
}

fn error(ctx: &mut Ctx, message: &str, status: u16) -> Reply {
    hcs_json(ctx, &json!({"ok": false, "error": message}), status)
}

/// `$a + $b` of PHP arrays: `b`'s keys that `a` lacks are appended.
fn union(mut a: Map<String, Value>, b: Map<String, Value>) -> Map<String, Value> {
    for (k, v) in b {
        a.entry(k).or_insert(v);
    }
    a
}

fn ok_map() -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("ok".into(), json!(true));
    m
}

/* ------------------------------------------------------------ /api/platform-raas ------------------------------------------------------------ */

fn platform_raas<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { platform_raas_run(ctx) })
}

fn platform_raas_run(ctx: &mut Ctx) -> Step<Reply> {
    if !raas::stores_reachable() {
        return Step::Php;
    }
    ctx.path = "/api/admin-device/status".into();
    let method = ctx.method.as_str().to_string();
    if method != "GET" && method != "POST" {
        return Step::Go(error(ctx, "Method not allowed.", 405));
    }
    if !auth::origin_allowed(ctx) || php::cross_site(ctx) {
        return Step::Go(error(ctx, "Same-origin request required.", 403));
    }
    step!(security::bootstrap(ctx, "api"));
    let post = method == "POST";
    let rate = step!(security::rate_allow_sliding(ctx, &format!("platform_raas_{}", method.to_ascii_lowercase()), if post { 60 } else { 30 }, 60, None));
    if !rate.allowed {
        return Step::Go(error(ctx, "Demasiados intentos. Espera un minuto.", 429));
    }

    let app = ctx.env.app_dir.clone();
    let visitor = step!(auth::visitor_id(ctx));
    let session_buckets = step!(raas::session_buckets(ctx));
    let mut buckets = vec![visitor.clone()];
    buckets.extend(session_buckets.iter().cloned());
    // raasBudgetOwner(): the account's first bucket, or this browser (a second platformVisitorId() call).
    let owner = match session_buckets.first() {
        Some(b) => b.clone(),
        None => step!(auth::visitor_id(ctx)),
    };
    let catalog = step!(Catalog::load(&app));

    let answer = |ctx: &mut Ctx, catalog: &Catalog| -> Step<Reply> {
        let summary = step!(raas::read_many(&app, catalog, &buckets));
        let view = step!(raas::budget_view(&app, &owner, &summary));
        let mut tail = Map::new();
        tail.insert("budget".into(), view);
        let payload = union(union(ok_map(), summary), tail);
        Step::Go(hcs_json(ctx, &Value::Object(payload), 200))
    };

    if !post {
        return answer(ctx, &catalog);
    }

    let body = step!(hcs::body(ctx));
    let budget_given = php::get(Some(&body), "budget");
    let avatar_given = php::get(Some(&body), "avatar");
    if budget_given.is_some() || avatar_given.is_some() {
        let limit = match budget_given {
            None | Some(Value::Bool(false)) => Limit::Keep,
            Some(Value::Null) => Limit::Remove,
            Some(Value::Number(n)) => Limit::Usd(n.as_f64().unwrap_or(0.0)),
            Some(_) => return Step::Go(error(ctx, "Escribe una cantidad.", 400)),
        };
        let avatar = match avatar_given {
            None | Some(Value::Null) => None,
            Some(Value::String(a)) => Some(a.clone()),
            Some(_) => return Step::Go(error(ctx, "Esa cara no existe.", 400)),
        };
        // read what the answer needs first: nothing below may hand the request to PHP once the limit is saved
        step!(raas::read_many(&app, &catalog, &buckets));
        step!(raas::budget_get(&app, &owner));
        match step!(raas::budget_set(&app, &owner, limit, avatar.as_deref())) {
            Ok(()) => {}
            Err(raas::BudgetError::Invalid(msg)) => return Step::Go(error(ctx, &msg, 400)),
            Err(raas::BudgetError::Storage) => return Step::Go(error(ctx, "No se pudo guardar. Inténtalo de nuevo.", 503)),
        }
        return answer(ctx, &catalog);
    }

    let button = match php::get(Some(&body), "button") {
        Some(Value::String(b)) => b.clone(),
        _ => String::new(),
    };
    if !catalog.billable(&button) {
        return Step::Go(error(ctx, "Botón no facturable.", 400));
    }
    if step!(raas::peak_paused()) {
        return Step::Go(hcs_json(ctx, &json!({"ok": false, "code": "peak_pause", "error": "Hora pico (TBU): las herramientas están en pausa."}), 403));
    }
    if !step!(raas::budget_allows(&app, &catalog, &buckets, &owner, &button)) {
        let summary = step!(raas::read_many(&app, &catalog, &buckets));
        let view = step!(raas::budget_view(&app, &owner, &summary));
        let limit = view.get("limit").and_then(Value::as_f64).unwrap_or(0.0);
        let mut head = Map::new();
        head.insert("ok".into(), json!(false));
        head.insert("code".into(), json!("raas_budget"));
        head.insert(
            "error".into(),
            json!(format!("Llegaste a tu límite de gasto del mes (US${}). Súbelo en «Tu límite» para seguir.", php::number_format(limit, 2, ".", ","))),
        );
        head.insert("budget".into(), view);
        return Step::Go(hcs_json(ctx, &Value::Object(union(head, summary)), 402));
    }

    // Everything that could still hand the request to PHP is settled before the charge is written.
    step!(raas::read_many(&app, &catalog, &buckets));
    step!(raas::budget_get(&app, &owner));
    let access_key = step!(php::access_key(&ctx.env));
    let journal_owner = step!(ledger::journal_owner(ctx));
    let slot = step!(JournalSlot::prepare(&app, &access_key, &journal_owner));
    // the label as PHP reads it after recording (raasButtons()[$button]) and the price (raasPrice)
    let label = format!("{}{}", if button == "m-skills" { "Usó " } else { "Abrió " }, catalog.label(&button).unwrap_or(""));
    let price = catalog.price(&button);

    step!(raas::record_click(&app, &catalog, &visitor, &button));
    if let Some(slot) = slot {
        slot.append("raas", &label, price);
    }
    answer(ctx, &catalog)
}

/* ------------------------------------------------------------ /api/raas-debt ------------------------------------------------------------ */

fn raas_debt<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { raas_debt_run(ctx) })
}

/// `echo json_encode($payload, $flags)` with the status and the headers sent so far.
fn echo(ctx: &mut Ctx, payload: &Value, flags: php::Flags, status: u16) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.body = php::encode(payload, flags).into_bytes();
    r
}

fn raas_debt_run(ctx: &mut Ctx) -> Step<Reply> {
    if !raas::stores_reachable() {
        return Step::Php;
    }
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    ctx.out.header("Cache-Control", "no-store, private");
    if ctx.method.as_str() != "GET" {
        return Step::Go(echo(ctx, &json!({"ok": false, "error": "Método no permitido"}), php::DEFAULT, 405));
    }
    if !auth::origin_allowed(ctx) || php::cross_site(ctx) {
        return Step::Go(echo(ctx, &json!({"ok": false, "error": "Same-origin request required."}), php::DEFAULT, 403));
    }
    ctx.path = "/api/admin-device/status".into();
    step!(security::bootstrap(ctx, "api"));
    let rate = step!(security::rate_allow_sliding(ctx, "raas_debt", 60, 60, None));
    if !rate.allowed {
        return Step::Go(echo(ctx, &json!({"ok": false, "error": "Demasiadas consultas. Espera un minuto."}), php::UNICODE, 429));
    }
    let Some(uid) = step!(ledger::debt_session_uid(ctx)) else {
        return Step::Go(echo(ctx, &ledger::debt_public(None), php::DEFAULT, 200));
    };
    let access_key = step!(php::access_key(&ctx.env));
    let app = ctx.env.app_dir.clone();
    match step!(ledger::debt_status(&app, &access_key, &uid)) {
        None => Step::Go(echo(ctx, &json!({"ok": false, "error": "No se pudo leer tu saldo. Inténtalo en un momento."}), php::UNICODE, 503)),
        Some(status) => Step::Go(echo(ctx, &ledger::debt_public(Some(&status)), php::UNICODE_SLASHES, 200)),
    }
}

#[cfg(test)]
#[path = "raas_tests.rs"]
mod tests;
