//! The same-origin facade of the shared workspace (`hashcod-shared-cloud.php`, `hashcodSharedCloudHandle`):
//! `/api/hashcod-shared-state`, `/api/hashcod-shared-files`, `/api/hashcod-shared-text-editor`,
//! `/api/hashcod-shared-storage`, `/api/hashcod-builder` and `/api/hashcod-builder-review`.
//! (`/api/hashcod-shared-upload`, the large upload relay, stays in PHP.)
//!
//! After `gates::router_prelude`, router.php runs, for these paths: the platform period guard (`platformPeriodGuard`,
//! Pro required except for the builder and the storage quota; none for the builder's review link), then rewrites
//! `REQUEST_URI` to `/api/admin-device/status` (the query kept) and loads the facade, which runs the guard once more,
//! `securityBootstrap('api')` (whose rate buckets therefore are the admin-device status ones), the same-origin checks,
//! `hcsBody`, `hcsAction`, its own rate limit and the edge call (`core::hcs`).
//!
//! Handed to PHP before anything is counted or written (`Step::Php`): a Files upload `prepare` (it consumes a
//! platform file code and records the upload in PHP's stores), a Files download for a signed-in account (the RaaS debt
//! check reads PHP's cache), a call that needs the account's Pro assertion while an admin key is configured (the Pro
//! end date comes from the account service through PHP's cache), query strings with array parameters, a text-editor
//! save whose content is a float, and JSON bodies serde_json cannot read as PHP does. After the edge call: the renewal
//! of an expired edge period (`core::hcs::call`) and a text-editor draft whose stored value is a float.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::router_steps::{
    gmdate_c, pcre_dollar_body, php_empty, php_index, php_intval, php_isset, php_lower, php_string, php_trim, secret_get, server_var,
};
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

const STATE: &str = "/api/hashcod-shared-state";
const FILES: &str = "/api/hashcod-shared-files";
const TEXT: &str = "/api/hashcod-shared-text-editor";
const STORAGE: &str = "/api/hashcod-shared-storage";
const BUILDER: &str = "/api/hashcod-builder";
const REVIEW: &str = "/api/hashcod-builder-review";
const TEXT_KEY: &str = "hashcod:text-editor:draft:v1";

pub fn route_for(path: &str) -> Option<Route> {
    matches!(path, STATE | FILES | TEXT | STORAGE | BUILDER | REVIEW).then_some(Route { handler: handle, max_body: hcs::MAX_BODY })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn fail<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    Step::Halt(ctx.out.clone().hcs_json(&json!({"ok": false, "error": error}), status))
}

/// `$_GET['action']` as the Files route reads it; `Php` for array parameters.
fn query_action(ctx: &Ctx) -> Step<Option<String>> {
    for pair in ctx.query.split('&').filter(|p| !p.is_empty()) {
        let key = pair.split_once('=').map_or(pair, |(k, _)| k);
        if crate::core::url_decode(key).contains('[') {
            return Step::Php;
        }
    }
    Step::Go(ctx.get("action"))
}

/// `hashcodAuthAdminKey()`.
fn admin_key(ctx: &Ctx) -> Step<String> {
    for name in ["HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"] {
        let value = step!(secret_get(ctx, name, ""));
        if !php_trim(&value).is_empty() {
            return Step::Go(php_trim(&value).to_string());
        }
    }
    Step::Go(String::new())
}

/// `(string)(platformPeriodData()['token'] ?? '')`; `Php` for a float token.
fn period_token(ctx: &Ctx) -> Step<String> {
    let data = step!(auth::period_data(ctx));
    match php_string(data.as_ref().and_then(|d| php_index(d, "token"))) {
        Some(token) => Step::Go(token),
        None => Step::Php,
    }
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let route = ctx.path.clone();
    facade(state, ctx, &route, true).await
}

/// `hashcodSharedCloudHandle()` for `route` (`$_SERVER['HASHCOD_SHARED_ROUTE']`). `from_router`: router.php dispatched
/// the facade itself (its period guard, then `REQUEST_URI` rewritten to the status path); otherwise another controller
/// loaded the file without `HCS_LIBRARY_ONLY` after router.php's generic guard, with `REQUEST_URI` left as it was
/// (routes/markdown_tools.rs).
pub(super) async fn facade(state: &State, ctx: &mut Ctx, route: &str, from_router: bool) -> Step<Reply> {
    let route = route.to_string();
    let method = ctx.method.as_str().to_ascii_uppercase();
    let review = route == REVIEW;

    // ---- What would end in PHP, decided before anything is counted or written.
    let body_peek = if method == "POST" && !trim_bytes(&ctx.body).is_empty() {
        step!(hcs::php_json_decode(&ctx.body))
    } else {
        None
    };
    let files_action = if route == FILES { step!(query_action(ctx)) } else { None };
    let files_action_name = php_lower(php_trim(files_action.as_deref().unwrap_or("list")));
    if route == FILES && method == "POST" && files_action_name == "prepare" {
        return Step::Php;
    }
    if route == TEXT && method == "POST" {
        if let Some(Value::Number(n)) = body_peek.as_ref().and_then(|b| php_index(b, "content")) {
            if n.as_i64().is_none() {
                return Step::Php;
            }
        }
    }
    let token = if review { String::new() } else { step!(period_token(ctx)) };
    let session = if matches!(route.as_str(), STATE | TEXT | FILES) { step!(auth::auth_session(ctx)) } else { None };
    let account = match &session {
        None => hcs::AccountPro::NoAccount,
        Some(s) => {
            if !token.is_empty() && !step!(admin_key(ctx)).is_empty() {
                return Step::Php;
            }
            hcs::AccountPro::Account { uid: &s.uid, pro_until: None }
        }
    };
    let download = route == FILES && method == "POST" && files_action_name == "download";
    if download && session.as_ref().is_some_and(|s| s.guest_until == 0) {
        return Step::Php;
    }

    // ---- router.php: the period guard, the REQUEST_URI rewrite; then the facade's own guard and bootstrap.
    let require_pro = !matches!(route.as_str(), BUILDER | STORAGE);
    if from_router {
        if !review {
            step!(crate::core::router_steps::period_guard(state, ctx, require_pro, true).await);
        }
        ctx.path = "/api/admin-device/status".to_string();
    }
    if !review {
        step!(crate::core::router_steps::period_guard(state, ctx, require_pro, true).await);
    }
    step!(security::bootstrap(ctx, "api"));

    if method == "POST" {
        let site = php_lower(php_trim(&server_var(ctx, "HTTP_SEC_FETCH_SITE").unwrap_or_default()));
        let xrw = server_var(ctx, "HTTP_X_REQUESTED_WITH").unwrap_or_default();
        if site == "cross-site" || !xrw.eq_ignore_ascii_case("XMLHttpRequest") {
            return fail(ctx, "Same-origin request required.", 403);
        }
        if !same_origin(ctx) {
            return fail(ctx, "Same-origin request required.", 403);
        }
    }

    let body = if method == "POST" { step!(hcs::body(ctx)) } else { Value::Object(Map::new()) };
    let (action, forward, text_key) = step!(hcs_action(ctx, &route, &method, &body, files_action.as_deref()));
    if method == "POST" {
        let rate = step!(security::rate_allow_sliding(ctx, "hashcod_shared_cloud", 120, 60, None));
        if !rate.allowed {
            return fail(ctx, "Too many requests.", 429);
        }
    }
    let mut forward = match forward {
        Some(Value::Object(m)) => m,
        // A PHP list keeps its integer keys when a string key is added.
        Some(Value::Array(items)) => items.into_iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        _ => Map::new(),
    };
    forward.insert("token".into(), Value::String(token));
    let action = if action == "state" && method == "GET" { "state.read".to_string() } else { action };
    let forward = Value::Object(forward);
    let client_ip = step!(security::client_ip(ctx));
    let response = step!(hcs::call(&state.edge, ctx, &client_ip, &action, Some(&forward), account).await);
    let base = ctx.out.clone();
    if text_key.is_some() {
        return text_response(base, &response);
    }
    let mode = if action == "files.download" { hcs::Download::DebtCleared } else { hcs::Download::No };
    hcs::forward(base, &response, mode)
}

/// The Origin check of a POST: when sent, it must be this scheme and exactly this Host.
fn same_origin(ctx: &Ctx) -> bool {
    let raw = ctx.headers.get("origin").map(|v| v.as_bytes().to_vec());
    let origin = raw.as_deref().map(trim_bytes).unwrap_or(b"");
    if origin.is_empty() {
        return true;
    }
    let Some((scheme, host, port)) = auth::parse_url_scheme_host_port(origin) else { return false };
    let host = host.unwrap_or_default().to_ascii_lowercase();
    let mut expected = host.clone();
    if let Some(port) = port {
        expected.extend_from_slice(format!(":{port}").as_bytes());
    }
    let want_scheme: &[u8] = if auth::is_https(ctx) { b"https" } else { b"http" };
    let http_host = ctx.headers.get("host").map(|v| v.as_bytes().to_ascii_lowercase()).unwrap_or_default();
    scheme.unwrap_or_default().to_ascii_lowercase() == want_scheme && !host.is_empty() && http_host == expected
}

fn trim_bytes(b: &[u8]) -> &[u8] {
    let ws = |c: &u8| matches!(c, b' ' | b'\t' | b'\n' | b'\r' | b'\0' | b'\x0B');
    let start = b.iter().position(|c| !ws(c)).unwrap_or(b.len());
    let end = b.iter().rposition(|c| !ws(c)).map_or(start, |i| i + 1);
    &b[start..end]
}

fn is_uuid(v: &str) -> bool {
    let b = pcre_dollar_body(v).as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, &c)| if [8, 13, 18, 23].contains(&i) { c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(&c) })
}

fn is_review_id(v: &str) -> bool {
    let b = pcre_dollar_body(v).as_bytes();
    b.len() == 43 && b.iter().all(|&c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

/// `/^(?:biscuit:)?[A-Za-z0-9_=+\/-]+$/` (the class has no colon, so the prefix is either there or not at all).
fn is_biscuit(v: &str) -> bool {
    let b = pcre_dollar_body(v);
    is_biscuit_chars(b) || b.strip_prefix("biscuit:").is_some_and(is_biscuit_chars)
}

fn is_biscuit_chars(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'=' | b'+' | b'/' | b'-'))
}

fn is_int(v: &Value) -> Option<i64> {
    v.as_i64()
}

fn action_of(body: &Value) -> String {
    php_lower(php_trim(&php_string(php_index(body, "action")).unwrap_or_default()))
}

type Action = (String, Option<Value>, Option<&'static str>);

/// `hcsAction($route, $method, $body, $query)`.
fn hcs_action(ctx: &Ctx, route: &str, method: &str, body: &Value, query_action: Option<&str>) -> Step<Action> {
    if method != "GET" && method != "POST" {
        return fail(ctx, "Method not allowed.", 405);
    }
    if route == STATE {
        return Step::Go(("state".into(), (method == "POST").then(|| body.clone()), None));
    }
    if route == TEXT {
        if method == "GET" {
            return Step::Go(("state".into(), None, Some(TEXT_KEY)));
        }
        let Some(content) = php_string(php_index(body, "content")) else { return Step::Php };
        if content.len() > 524_288 {
            return fail(ctx, "Text is too large.", 413);
        }
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
        let mut entries = Map::new();
        entries.insert(TEXT_KEY.into(), json!({"value": content, "updatedAt": now, "deleted": false}));
        return Step::Go(("state".into(), Some(json!({"entries": entries})), Some(TEXT_KEY)));
    }
    if route == REVIEW {
        if method != "POST" {
            return fail(ctx, "Method not allowed.", 405);
        }
        let review_action = action_of(body);
        if review_action != "view" && review_action != "comment" {
            return fail(ctx, "Unsupported review action.", 400);
        }
        let Some(Value::String(review)) = php_index(body, "review") else { return fail(ctx, "Enlace no válido o caducado.", 404) };
        if !is_review_id(review) {
            return fail(ctx, "Enlace no válido o caducado.", 404);
        }
        let mut forward = Map::new();
        forward.insert("review".into(), Value::String(review.clone()));
        if review_action == "comment" {
            for (field, max) in [("author", 120), ("node", 40), ("page", 20), ("parent", 40), ("body", 4000)] {
                if php_isset(body, field) {
                    match php_index(body, field) {
                        Some(Value::String(s)) if s.len() <= max => {
                            forward.insert(field.into(), Value::String(s.clone()));
                        }
                        _ => return fail(ctx, "Datos no válidos.", 400),
                    }
                }
            }
        }
        return Step::Go((format!("review.{review_action}"), Some(Value::Object(forward)), None));
    }
    if route == BUILDER {
        if method != "POST" {
            return fail(ctx, "Method not allowed.", 405);
        }
        let builder_action = action_of(body);
        const ACTIONS: [&str; 14] = [
            "list", "create", "get", "save", "publish", "restore", "version", "delete", "comments", "comment", "comment.done", "comment.delete",
            "share.create", "share.revoke",
        ];
        if !ACTIONS.contains(&builder_action.as_str()) {
            return fail(ctx, "Unsupported builder action.", 400);
        }
        let mut forward = Map::new();
        for (field, message) in [("id", "Sitio no válido."), ("cid", "Comentario no válido."), ("sid", "Enlace no válido."), ("parent", "Comentario no válido.")] {
            if php_isset(body, field) {
                match php_index(body, field) {
                    Some(Value::String(s)) if is_uuid(s) => {
                        forward.insert(field.into(), Value::String(s.clone()));
                    }
                    _ => return fail(ctx, message, 400),
                }
            }
        }
        if php_isset(body, "revision") {
            let v = php_index(body, "revision").expect("isset");
            if !is_int(v).is_some_and(|r| r >= 1) {
                return fail(ctx, "Revisión no válida.", 400);
            }
            forward.insert("revision".into(), v.clone());
        }
        if php_isset(body, "version") {
            let v = php_index(body, "version").expect("isset");
            if !is_int(v).is_some_and(|r| (0..10).contains(&r)) && v != &json!("published") {
                return fail(ctx, "Versión no válida.", 400);
            }
            forward.insert("version".into(), v.clone());
        }
        if php_isset(body, "data") {
            let v = php_index(body, "data").expect("isset");
            if !(v.is_object() || v.is_array()) {
                return fail(ctx, "El sitio no es válido.", 400);
            }
            forward.insert("data".into(), v.clone());
        }
        for (field, max) in [("node", 40), ("page", 20), ("body", 4000), ("label", 200)] {
            if php_isset(body, field) {
                match php_index(body, field) {
                    Some(Value::String(s)) if s.len() <= max => {
                        forward.insert(field.into(), Value::String(s.clone()));
                    }
                    _ => return fail(ctx, "Datos no válidos.", 400),
                }
            }
        }
        if php_isset(body, "days") {
            let v = php_index(body, "days").expect("isset");
            if !is_int(v).is_some_and(|d| (1..=60).contains(&d)) {
                return fail(ctx, "Duración no válida.", 400);
            }
            forward.insert("days".into(), v.clone());
        }
        for flag in ["canComment", "done"] {
            if php_isset(body, flag) {
                let v = php_index(body, flag).expect("isset");
                if !v.is_boolean() {
                    return fail(ctx, "Datos no válidos.", 400);
                }
                forward.insert(flag.into(), v.clone());
            }
        }
        return Step::Go((format!("builder.{builder_action}"), Some(Value::Object(forward)), None));
    }
    if route == STORAGE {
        if method == "GET" {
            return Step::Go(("storage.status".into(), None, None));
        }
        if action_of(body) != "unlock" {
            return fail(ctx, "Unsupported storage action.", 400);
        }
        let biscuit = match php_index(body, "biscuit") {
            Some(Value::String(s)) if (40..=4096).contains(&s.len()) && is_biscuit(php_trim(s)) => php_trim(s).to_string(),
            _ => return fail(ctx, "Pega el token Biscuit completo.", 400),
        };
        return Step::Go(("storage.unlock".into(), Some(json!({"biscuit": biscuit})), None));
    }
    // Files.
    let action = php_lower(php_trim(query_action.unwrap_or("list")));
    if !["list", "prepare", "complete", "download", "delete"].contains(&action.as_str()) {
        return fail(ctx, "Unsupported action.", 400);
    }
    if method == "GET" && action != "list" {
        return fail(ctx, "Method not allowed.", 405);
    }
    if action == "prepare" {
        return Step::Php; // decided before any side effect in `serve`; kept here for safety
    }
    Step::Go((format!("files.{action}"), (method == "POST").then(|| body.clone()), None))
}

/// `hcsTextResponse($response, $key)`.
fn text_response(base: Reply, response: &hcs::EdgeResponse) -> Step<Reply> {
    let decoded = step!(hcs::php_json_decode(&response.raw));
    let Some(decoded) = decoded.filter(|d| !php_empty(php_index(d, "ok"))) else {
        return hcs::forward(base, response, hcs::Download::No);
    };
    let entry = php_index(&decoded, "entries").and_then(|e| php_index(e, TEXT_KEY)).filter(|e| e.is_object() || e.is_array()).cloned().unwrap_or(json!([]));
    let updated = php_index(&entry, "updatedAt").map(php_intval).unwrap_or(0);
    let content = if php_empty(php_index(&entry, "deleted")) {
        match php_string(php_index(&entry, "value")) {
            Some(s) => s,
            None => return Step::Php,
        }
    } else {
        String::new()
    };
    let updated_at = if updated > 0 {
        match gmdate_c(updated / 1000) {
            Some(s) => Value::String(s),
            None => return Step::Php,
        }
    } else {
        Value::Null
    };
    hcs_json_reply(base, json!({"ok": true, "content": content, "updated_at": updated_at, "saved": "cloud", "cloud_available": true}))
}

fn hcs_json_reply(base: Reply, payload: Value) -> Step<Reply> {
    Step::Go(base.hcs_json(&payload, 200))
}
