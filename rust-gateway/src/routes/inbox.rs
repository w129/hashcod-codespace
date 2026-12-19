//! `/api/inbox` (GET list; POST read, read-all, delete), moved from `inbox-api.php` (docs/INBOX.md): the inbox of the
//! signed-in account, polled every 120 s by every signed-in browser.
//!
//! router.php dispatches it as a background controller: no period guard, `REQUEST_URI` rewritten to
//! `/api/admin-device/status` (plus the query) so `securityBootstrap('api')` uses the non-interactive status bucket.
//! Downloads and previews (`?file=`) stream an item's chunks (and check the RaaS debt): PHP answers them. So it does
//! with the shared store, a legacy label inbox still to migrate, or a delete of an item stored in Supabase.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::env::shared_kv_enabled;
use crate::core::inbox::{self, Mutated};
use crate::core::phpjson::{self, NeedsPhp};
use crate::core::{auth, same_origin, secrets_data, security, Ctx, Reply, Step};
use crate::{step, State};

const PATH: &str = "/api/inbox";

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve(ctx, auth::now()) })
}

/// `ibxJson($payload, $status)` on top of the headers sent so far.
fn json_reply(ctx: &mut Ctx, status: u16, payload: &Value) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    r
}

/// `ibxList($items)`.
fn list(ctx: &mut Ctx, items: &[Value]) -> Step<Reply> {
    let mut views = Vec::new();
    for it in items {
        match inbox::view(it) {
            Ok(v) => views.push(v),
            Err(NeedsPhp) => return Step::Php,
        }
    }
    let unread = views.iter().filter(|v| v["read"] == json!(false)).count();
    Step::Go(json_reply(ctx, 200, &json!({"ok": true, "items": views, "unread": unread})))
}

/// `$_GET['file']` is set to something other than '' (or is an array): a download, left to PHP.
fn wants_file(ctx: &Ctx) -> bool {
    let array = ctx.query.split('&').any(|p| crate::core::url_decode(p.split('=').next().unwrap_or("")).trim_start().starts_with("file["));
    array || ctx.get("file").is_some_and(|f| !f.is_empty())
}

/// The POST body as PHP reads it: at most 4097 bytes, decoded only when 4096 or fewer.
fn post_input(ctx: &Ctx) -> Result<Option<Value>, NeedsPhp> {
    let raw = &ctx.body[..ctx.body.len().min(4097)];
    if raw.len() > 4096 {
        return Ok(None);
    }
    Ok(phpjson::decode(raw)?.filter(phpjson::is_array))
}

fn action_and_id(input: &Value) -> (String, String) {
    let action = phpjson::strval(phpjson::get(input, "action")).unwrap_or_else(|_| "?".into());
    let id = phpjson::strval(phpjson::get(input, "id")).unwrap_or_default();
    (action, id)
}

/// The controller itself (what PHP runs once router.php dispatches it).
pub(crate) fn serve(ctx: &mut Ctx, now: i64) -> Step<Reply> {
    let method = ctx.method.as_str().to_ascii_uppercase();
    // Stores and paths only PHP handles, decided before anything runs.
    if shared_kv_enabled() || (method == "GET" && wants_file(ctx)) {
        return Step::Php;
    }
    let key = step!(secrets_data::data_key(&ctx.env));
    // router.php: $_SERVER['REQUEST_URI'] = '/api/admin-device/status' (+ query) before the controller.
    ctx.path = "/api/admin-device/status".to_string();
    let session = step!(auth::auth_session(ctx));
    if let Some(s) = &session {
        // Everything that could need PHP for this account is checked now, before securityBootstrap counts the request.
        if inbox::has_legacy(ctx, &s.uid) {
            return Step::Php;
        }
        let items = match inbox::peek(ctx, &key, &s.uid) {
            Ok(items) => items,
            Err(NeedsPhp) => return Step::Php,
        };
        if items.iter().any(|it| inbox::view(it).is_err()) {
            return Step::Php;
        }
        if method == "POST" {
            if let Ok(Some(input)) = post_input(ctx) {
                let (action, id) = action_and_id(&input);
                if action == "delete" && inbox::delete_needs_storage(&items, &id) {
                    return Step::Php;
                }
            }
        }
    }
    step!(security::bootstrap(ctx, "api"));
    let Some(session) = session else {
        return Step::Go(json_reply(ctx, 401, &json!({"ok": false, "code": "signin_required", "error": "Inicia sesión para ver tu buzón."})));
    };
    let uid = session.uid;

    if method == "GET" {
        return match inbox::load(ctx, &key, &uid) {
            Ok(items) => list(ctx, &items),
            Err(NeedsPhp) => Step::Php,
        };
    }
    if method != "POST" {
        return Step::Go(json_reply(ctx, 405, &json!({"ok": false, "error": "Método no permitido."})));
    }
    let xhr = match same_origin::server_var(ctx, "HTTP_X_REQUESTED_WITH") {
        Ok(v) => v.unwrap_or_default(),
        Err(()) => return Step::Php,
    };
    if !auth::origin_allowed(ctx) || !xhr.eq_ignore_ascii_case("XMLHttpRequest") {
        return Step::Go(json_reply(ctx, 403, &json!({"ok": false, "error": "Same-origin request required."})));
    }
    let rate = step!(security::rate_allow_sliding(ctx, "inbox", 120, 60, Some(&uid)));
    if !rate.allowed {
        return Step::Go(json_reply(ctx, 429, &json!({"ok": false, "error": "Demasiadas acciones seguidas. Espera un momento."})));
    }
    let input = match post_input(ctx) {
        Ok(Some(v)) => v,
        Ok(None) => return Step::Go(json_reply(ctx, 400, &json!({"ok": false, "error": "Solicitud no válida."}))),
        Err(NeedsPhp) => return Step::Php,
    };
    let (action, id) = action_and_id(&input);
    if (action == "read" || action == "delete") && !inbox::valid_id(&id) {
        return Step::Go(json_reply(ctx, 400, &json!({"ok": false, "error": "Envío no válido."})));
    }
    let outcome = match action.as_str() {
        "read" | "read-all" => {
            let all = action == "read-all";
            inbox::mutate(ctx, &key, &uid, &|items| inbox::mark_read(items, all, &id, now))
        }
        "delete" => inbox::mutate(ctx, &key, &uid, &|items| Ok(inbox::delete(items, &id))),
        _ => return Step::Go(json_reply(ctx, 400, &json!({"ok": false, "error": "Acción no válida."}))),
    };
    match outcome {
        Ok(Mutated::Done(items)) => list(ctx, &items),
        Ok(Mutated::Unavailable) => Step::Go(json_reply(ctx, 503, &json!({"ok": false, "error": "El buzón no está disponible ahora. Intenta de nuevo."}))),
        Err(NeedsPhp) => Step::Php,
    }
}
