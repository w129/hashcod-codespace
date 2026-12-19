//! `/api/ussd/config` and `/api/ussd/vincular` (platform-ussd-api.php): the «Acceso USSD» card of a signed-in account.
//!
//! router.php sets `HASHCOD_USSD_PATH` to the path and rewrites `REQUEST_URI` to `/api/admin-device/status` before
//! requiring the API file: the path picks the allowed methods, and the rewrite puts the request in the bootstrap's
//! `admin_device_status` bucket (`ctx.path` is rewritten the same way).

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::raas_php as php;
use crate::core::ussd::{self, LinkError};
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    match path {
        "/api/ussd/config" | "/api/ussd/vincular" => Some(Route { handler, max_body: hcs::MAX_BODY }),
        _ => None,
    }
}

fn hcs_json(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    let mut r = std::mem::take(&mut ctx.out).hcs_json(&Value::Null, status);
    r.body = php::encode(payload, php::UNICODE_SLASHES).into_bytes();
    r
}

fn error(ctx: &mut Ctx, message: &str, status: u16) -> Reply {
    hcs_json(ctx, &json!({"ok": false, "error": message}), status)
}

const UNAVAILABLE: &str = "El acceso USSD no está disponible ahora. Intenta de nuevo.";

fn with(head: Map<String, Value>, public: Map<String, Value>) -> Value {
    let mut out = head;
    for (k, v) in public {
        out.entry(k).or_insert(v);
    }
    Value::Object(out)
}

fn handler<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { run(ctx).await })
}

async fn run(ctx: &mut Ctx) -> Step<Reply> {
    if !crate::core::raas::stores_reachable() {
        return Step::Php;
    }
    let path = std::mem::replace(&mut ctx.path, "/api/admin-device/status".into());
    let method = ctx.method.as_str().to_string();
    let allowed: &[&str] = if path == "/api/ussd/config" { &["GET"] } else { &["POST", "DELETE"] };
    if !allowed.contains(&method.as_str()) {
        ctx.out.header("Allow", allowed.join(", "));
        return Step::Go(error(ctx, "Method not allowed.", 405));
    }
    if !auth::origin_allowed(ctx) || php::cross_site(ctx) {
        return Step::Go(error(ctx, "Same-origin request required.", 403));
    }
    step!(security::bootstrap(ctx, "api"));
    let rate = step!(security::rate_allow_sliding(ctx, &format!("ussd_account_{}", method.to_ascii_lowercase()), if method == "GET" { 30 } else { 10 }, 60, None));
    if !rate.allowed {
        return Step::Go(error(ctx, "Demasiados intentos. Espera un minuto.", 429));
    }
    let Some(uid) = step!(ussd::session_uid(ctx)) else {
        let payload = json!({"ok": false, "code": "session", "error": "Entra a tu cuenta para usar el acceso USSD.", "shortcode": ussd::shortcode(), "sms": ussd::sms_number()});
        return Step::Go(hcs_json(ctx, &payload, 401));
    };
    let app = ctx.env.app_dir.clone();
    let mut ok = Map::new();
    ok.insert("ok".into(), json!(true));

    if method == "GET" {
        let cfg = match step!(ussd::get(&app, &uid)) {
            Ok(c) => c,
            Err(_) => return Step::Go(error(ctx, UNAVAILABLE, 503)),
        };
        let public = step!(ussd::public(cfg.as_ref()));
        return Step::Go(hcs_json(ctx, &with(ok, public), 200));
    }
    if method == "DELETE" {
        if step!(ussd::unlink(&app, &uid)).is_err() {
            return Step::Go(error(ctx, UNAVAILABLE, 503));
        }
        let public = step!(ussd::public(None));
        return Step::Go(hcs_json(ctx, &with(ok, public), 200));
    }

    let body = step!(hcs::body(ctx));
    // the PIN's key comes from the platform secret: settled before anything is written
    let access_key = step!(php::access_key(&ctx.env));
    // changing only the PIN: without «phone», the number already linked stays
    let mut phone = php::get(Some(&body), "phone").filter(|v| !v.is_null()).cloned();
    if phone.is_none() || phone.as_ref().is_some_and(|p| p.as_str() == Some("")) {
        match step!(ussd::get(&app, &uid)) {
            Ok(Some(cur)) => phone = Some(Value::String(cur.phone)),
            Ok(None) => {}
            Err(_) => return Step::Go(error(ctx, UNAVAILABLE, 503)),
        }
    }
    let pin = php::get(Some(&body), "pin").filter(|v| !v.is_null()).cloned();
    let (phone, pin) = match ussd::link_check(&uid, phone.as_ref(), pin.as_ref()) {
        Ok(v) => v,
        Err(LinkError::Invalid(msg)) => return Step::Go(error(ctx, msg, 400)),
        Err(LinkError::Unavailable) => return Step::Go(error(ctx, UNAVAILABLE, 503)),
    };
    let hash = match tokio::task::spawn_blocking(move || ussd::pin_hash(&access_key, &pin)).await {
        Ok(Some(h)) => h,
        _ => return Step::Go(error(ctx, UNAVAILABLE, 503)),
    };
    match step!(ussd::link_store(&app, &uid, &phone, &hash, auth::now())) {
        Ok(()) => {}
        Err(LinkError::Invalid(msg)) => return Step::Go(error(ctx, msg, 400)),
        Err(LinkError::Unavailable) => return Step::Go(error(ctx, UNAVAILABLE, 503)),
    }
    let cfg = match step!(ussd::get(&app, &uid)) {
        Ok(c) => c,
        Err(_) => return Step::Go(error(ctx, UNAVAILABLE, 503)),
    };
    let public = step!(ussd::public(cfg.as_ref()));
    let mut head = ok;
    head.insert("saved".into(), json!(true));
    Step::Go(hcs_json(ctx, &with(head, public), 200))
}
