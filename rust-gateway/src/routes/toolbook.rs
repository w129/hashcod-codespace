//! `/api/toolbook` (GET the dock; POST add-repo, refresh, add-code, update-code, remove, order) and
//! `/api/toolbook/avatar?id=N` (GET), moved from `toolbook-dock-api.php` (core/toolbook.rs, docs/TOOLDOCK.md).
//!
//! router.php runs the generic period guard for them without Premium+ and without the peak-hours pause (any active
//! session), then dispatches the controller, which checks the origin and runs `securityBootstrap('api')` itself.
//! With the shared PostgreSQL store configured the docks live there, so the route is PHP's.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::env::shared_kv_enabled;
use crate::core::router_steps::with_default_content_type;
use crate::core::toolbook::{self, Fail};
use crate::core::{auth, hcs, journal, phpjson, platform_access, security, Ctx, Reply, Step};
use crate::{step, State};

/// `TBD_CODE_BYTES * 2 + 4096`: what PHP reads of the body.
const MAX_INPUT: usize = toolbook::CODE_BYTES * 2 + 4096;

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/toolbook" || path == "/api/toolbook/avatar").then_some(Route { handler: handle, max_body: MAX_INPUT })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(ctx))
}

fn json_reply(ctx: &mut Ctx, payload: Value, status: u16) -> Step<Reply> {
    Step::Go(hcs::json_reply(std::mem::take(&mut ctx.out), &payload, status))
}

fn obj(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

/// `ctype_digit($id) && strlen($id) <= 12`.
fn avatar_id(ctx: &Ctx) -> Option<i64> {
    let id = ctx.get("id").unwrap_or_default();
    (!id.is_empty() && id.len() <= 12 && id.bytes().all(|b| b.is_ascii_digit())).then(|| id.parse().unwrap_or(0))
}

pub(crate) async fn serve(ctx: &mut Ctx) -> Step<Reply> {
    let path = ctx.path.clone();
    let method = ctx.method.as_str().to_string();
    if shared_kv_enabled() || super::twindesk::query_has_array(ctx) {
        return Step::Php;
    }
    if !auth::origin_allowed(ctx) || platform_access::cross_site(ctx) {
        return json_reply(ctx, json!({"ok": false, "error": "Same-origin request required."}), 403);
    }
    let app = ctx.env.app_dir.clone();
    // Everything that could need PHP, decided before securityBootstrap counts the request.
    let owner = step!(journal::peek_owner(ctx));
    if toolbook::peek(&app, &owner).is_err() {
        return Step::Php;
    }
    let input = if path == "/api/toolbook" && method == "POST" {
        match phpjson::decode(&ctx.body) {
            Ok(v) => v.filter(phpjson::is_array),
            Err(_) => return Step::Php,
        }
    } else {
        None
    };
    if let Some(input) = &input {
        if toolbook::precheck(&app, &owner, input) == Err(Fail::Php) {
            return Step::Php;
        }
    }
    if path == "/api/toolbook/avatar" && method == "GET" {
        if let Some(id) = avatar_id(ctx) {
            if !matches!(toolbook::avatar_needs_php(&app, &owner, id), Ok(false)) {
                return Step::Php;
            }
        }
    }

    step!(security::bootstrap(ctx, "api"));
    let session = step!(auth::auth_session(ctx));
    let owner = step!(journal::owner(ctx, session.as_ref()));

    let outcome = run(ctx, &app, &owner, &path, &method, input.as_ref()).await;
    match outcome {
        Ok(reply) => reply,
        Err(Fail::Php) => Step::Php,
        Err(Fail::Tbd(e)) => {
            let mut m = Map::new();
            m.insert("ok".into(), Value::Bool(false));
            m.insert("code".into(), Value::from(e.code.clone()));
            m.insert("error".into(), Value::from(e.msg.clone()));
            if e.code == "stale" {
                match toolbook::read(&app, &owner) {
                    Ok(d) => m.extend(toolbook::public(&d)),
                    Err(_) => return Step::Php,
                }
            }
            json_reply(ctx, Value::Object(m), e.status)
        }
        Err(Fail::Storage) => json_reply(ctx, json!({"ok": false, "error": "Tu tooldock no está disponible ahora. Intenta de nuevo."}), 503),
    }
}

async fn run(ctx: &mut Ctx, app: &std::path::Path, owner: &str, path: &str, method: &str, input: Option<&Value>) -> toolbook::R<Step<Reply>> {
    if path == "/api/toolbook/avatar" {
        if method != "GET" {
            return Ok(json_reply(ctx, json!({"ok": false, "error": "Método no permitido"}), 405));
        }
        let rate = match security::rate_allow_sliding(ctx, "toolbook_avatar", 240, 60, None) {
            Step::Go(r) => r,
            Step::Halt(r) => return Ok(Step::Halt(r)),
            Step::Php => return Ok(Step::Php),
        };
        if !rate.allowed {
            return Ok(json_reply(ctx, json!({"ok": false, "error": "Demasiadas consultas."}), 429));
        }
        let img = match avatar_id(ctx) {
            Some(id) => toolbook::avatar(app, owner, id).await?,
            None => None,
        };
        let mut r = std::mem::take(&mut ctx.out);
        let Some((bytes, kind)) = img else {
            r.status = 404;
            r.header("Cache-Control", "no-store");
            return Ok(Step::Go(with_default_content_type(r)));
        };
        r.header("Content-Type", kind);
        r.header("X-Content-Type-Options", "nosniff");
        r.header("Content-Security-Policy", "default-src 'none'; sandbox");
        r.header("Cache-Control", "private, max-age=86400");
        r.header("Content-Length", bytes.len().to_string());
        r.body = bytes;
        return Ok(Step::Go(r));
    }
    if path != "/api/toolbook" {
        return Ok(json_reply(ctx, json!({"ok": false, "error": "No encontrado"}), 404));
    }
    if method == "GET" {
        let rate = match security::rate_allow_sliding(ctx, "toolbook_read", 60, 60, None) {
            Step::Go(r) => r,
            Step::Halt(r) => return Ok(Step::Halt(r)),
            Step::Php => return Ok(Step::Php),
        };
        if !rate.allowed {
            return Ok(json_reply(ctx, json!({"ok": false, "error": "Demasiadas consultas. Espera un minuto."}), 429));
        }
        let mut m = obj(json!({"ok": true}));
        m.extend(toolbook::public(&toolbook::read(app, owner)?));
        return Ok(json_reply(ctx, Value::Object(m), 200));
    }
    if method != "POST" {
        return Ok(json_reply(ctx, json!({"ok": false, "error": "Método no permitido"}), 405));
    }
    let Some(input) = input else {
        return Ok(json_reply(ctx, json!({"ok": false, "error": "Solicitud no válida."}), 400));
    };
    let action = phpjson::get(input, "action");
    let github = action == Some(&Value::from("add-repo")) || action == Some(&Value::from("refresh"));
    let bucket = if github { format!("toolbook_github_{}", &journal::sha256_hex(owner.as_bytes())[..16]) } else { "toolbook_write".into() };
    let rate = match security::rate_allow_sliding(ctx, &bucket, if github { 30 } else { 120 }, if github { 600 } else { 60 }, None) {
        Step::Go(r) => r,
        Step::Halt(r) => return Ok(Step::Halt(r)),
        Step::Php => return Ok(Step::Php),
    };
    if !rate.allowed {
        let error = if github { "Agregaste muchos repositorios seguidos. Espera unos minutos." } else { "Demasiados cambios seguidos. Espera un minuto." };
        return Ok(json_reply(ctx, json!({"ok": false, "code": "rate", "error": error}), 429));
    }
    let result = toolbook::action(app, owner, input).await?;
    let mut m = obj(json!({"ok": true}));
    for (k, v) in result {
        m.entry(k).or_insert(v);
    }
    for (k, v) in toolbook::public(&toolbook::read(app, owner)?) {
        m.entry(k).or_insert(v);
    }
    Ok(json_reply(ctx, Value::Object(m), 200))
}
