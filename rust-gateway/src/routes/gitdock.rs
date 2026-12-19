//! GitDock, moved from `gitdock-api.php` (core/gitdock.rs, docs/GITDOCK.md):
//!
//! - `/api/gitdock` (GET; POST get, recall, search, skills, export-skill, context, audit, save, import-seed,
//!   create-token, revoke-token, push, pull, delete): the GitDock window of the MCSI skill-creation, for signed-in
//!   accounts (`gitdockAccountServe`). router.php dispatches it right after the generic period guard (no Premium+, no
//!   peak pause), so it runs behind `gates::router_prelude` like the other API routes.
//! - `/gitdock/*` (`gitdockProtocolServe`: health, resources, resources/{id}, sync/changes, events, search, stats,
//!   skills, skills/{id}/export, agent/context, audit): gitdock's own HTTPS protocol, with a Bearer token and no cookies.
//!   router.php answers these right after TRACE and the isolated project hosts, BEFORE the VPN gate, the RaaS debt gate
//!   and every other step: `protocol_route_for` gives their handler, which runs those first steps itself (`protocol`),
//!   so the pipeline must call it with no prelude at all. `/gitdock/api/ws` is Caddy's (the Go relay): never served here.
//!
//! With the shared PostgreSQL store configured the vaults live there, so both are PHP's. So is a request whose answer
//! depends on something core/gitdock.rs does not reproduce (it says so before anything is counted or written).

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::env::shared_kv_enabled;
use crate::core::gitdock::{self as gd, Fail, Filters, Io, Vault, R};
use crate::core::router_steps::with_default_content_type;
use crate::core::{auth, gates, hcs, phpjson, platform_access, security, Ctx, Reply, Step};
use crate::{step, State};

/// `GD_MAX_BODY * 2 + 8192`: what PHP reads of a body.
const MAX_INPUT: usize = gd::MAX_BODY * 2 + 8192;

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/gitdock").then_some(Route { handler: handle_account, max_body: MAX_INPUT })
}

/// `/gitdock/*` except `/gitdock/api/ws`: a handler that runs router.php's own first steps (to be called with no prelude).
pub fn protocol_route_for(path: &str) -> Option<Route> {
    let sync = gates::sync_path(path);
    (sync.starts_with("/gitdock/") && sync != "/gitdock/api/ws" && !path.starts_with("//")).then_some(Route { handler: handle_protocol, max_body: MAX_INPUT })
}

fn handle_account<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { account(ctx) })
}

fn handle_protocol<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { protocol(ctx) })
}

fn obj(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

/// `rawurldecode($s)`, `None` when the result is not UTF-8 (PHP would carry the bytes; they match no slug and no id,
/// but they would appear in an error message that `json_encode` then refuses).
fn rawurldecode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(x), Some(y)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((x * 16 + y) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8(out).ok()
}

// ================================================================ /gitdock/… ================================================================

/// `gdSend($payload, $status)` on top of the headers sent so far.
fn gd_send(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    r
}

fn gd_error_payload(e: &gd::GdError) -> Value {
    if e.status == 422 {
        json!({"detail": [{"type": "value_error", "msg": e.msg}]})
    } else {
        json!({"error": e.code, "message": e.msg})
    }
}

/// The request's query as gitdock reads it: `is_string($_GET[$k]) ? trim($_GET[$k]) : ''`.
fn q(ctx: &Ctx, k: &str) -> String {
    ctx.get(k).map(|s| gd::trim(&s).to_string()).unwrap_or_default()
}

/// The `$body()` closure: the JSON object the request carries.
fn protocol_body(ctx: &Ctx) -> R<Value> {
    if ctx.body.len() > MAX_INPUT - 1 {
        return gd::gd("too_large", "Request body too large.", 413);
    }
    match phpjson::decode(&ctx.body)? {
        Some(v) if phpjson::is_array(&v) => Ok(v),
        _ => gd::gd("validation_error", "Body must be a JSON object.", 422),
    }
}

/// Merges `+ ['id' => $id]` into a body (only when it has no `id`).
fn with_id(mut body: Value, id: &str) -> Value {
    match &mut body {
        Value::Object(m) => {
            if m.get("id").is_none() {
                m.insert("id".into(), Value::from(id));
            }
        }
        Value::Array(a) => {
            // a list: its keys are integers, so `id` is added after them
            let mut m: Map<String, Value> = a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect();
            m.insert("id".into(), Value::from(id));
            return Value::Object(m);
        }
        _ => {}
    }
    body
}

/// The route's answer once the token is known (`io: Peek` computes it without writing, to learn whether PHP is needed).
fn protocol_answer(ctx: &Ctx, io: Io, owner: &str, token: &str, route: &str, method: &str) -> R<(u16, Value)> {
    let app = ctx.env.app_dir.clone();
    let filters = Filters {
        category: q(ctx, "category"),
        language: q(ctx, "language"),
        source_repo: if q(ctx, "source_repo").is_empty() { q(ctx, "repo") } else { q(ctx, "source_repo") },
    };
    let via = format!("gitdock:{}", &token[..token.len().min(9)]);
    let vault = |io: Io| -> R<Vault> {
        let v = gd::vault_io(&app, owner, io)?;
        if !gd::vault_supported(&v) {
            return Err(Fail::Php);
        }
        Ok(v)
    };
    let not_allowed = || Ok((405, json!({"error": "method_not_allowed", "message": "Method not allowed"})));
    if route == "/api/resources" {
        if method == "GET" {
            let v = vault(io)?;
            let res = gd::recall(&v.resources, &filters, &q(ctx, "mode"), gd::as_of(&q(ctx, "as_of"))?)?;
            return Ok((200, json!({"items": res["items"], "total": res["total"], "mode": res["mode"], "as_of": res["as_of"], "rejected": res["rejected"].as_array().map_or(0, Vec::len)})));
        }
        if method == "POST" {
            let p = gd::payload(&protocol_body(ctx)?, None)?;
            return Ok((201, write_upsert(&app, io, owner, p, true, &via, None)?));
        }
        return not_allowed();
    }
    if let Some(seg) = route.strip_prefix("/api/resources/").filter(|s| !s.is_empty() && !s.contains('/')) {
        let Some(id) = rawurldecode(seg) else { return Err(Fail::Php) };
        if method == "GET" {
            let v = vault(io)?;
            let m = gd::mode(&q(ctx, "mode"))?;
            let t = gd::as_of(&q(ctx, "as_of"))?;
            return match gd::resource(&v, &id, &m, t)? {
                Some(r) => Ok((200, r)),
                None => Ok((404, json!({"error": "not_found", "message": "Resource not found"}))),
            };
        }
        if method == "PUT" {
            if !gd::is_slug(&id) {
                return Ok((400, json!({"error": "invalid_id", "message": "Invalid slug"})));
            }
            let p = gd::payload(&with_id(protocol_body(ctx)?, &id), Some(&id))?;
            return Ok((200, write_upsert(&app, io, owner, p, false, &via, None)?));
        }
        if method == "DELETE" {
            let v = vault(io)?;
            if io == Io::Peek {
                return Ok((200, Value::Null));
            }
            let _ = v;
            return Ok((200, gd::delete(&app, owner, &id, &via)?));
        }
        return not_allowed();
    }
    if route == "/api/sync/changes" && method == "GET" {
        let v = vault(io)?;
        return Ok((200, gd::changes(&v, &q(ctx, "since"))?));
    }
    if route == "/api/events" && method == "GET" {
        let raw = ctx.get("after").unwrap_or_default();
        let after = if !raw.is_empty() && raw.bytes().all(|b| b.is_ascii_digit()) { raw.parse::<i64>().unwrap_or(i64::MAX) } else { 0 };
        let v = vault(io)?;
        let mut out = obj(gd::events_after(&v, after));
        out.entry("server_time").or_insert(Value::from(gd::gd_now()));
        return Ok((200, Value::Object(out)));
    }
    if method == "GET" {
        let v = vault(io)?;
        let mode_param = q(ctx, "mode");
        let mode_or_null = if mode_param.is_empty() { None } else { Some(gd::mode(&mode_param)?) };
        if route == "/api/search" {
            let query = q(ctx, "q");
            if !gd::search_supported(&v, &query) {
                return Err(Fail::Php);
            }
            let t = gd::as_of(&q(ctx, "as_of"))?;
            return Ok((200, gd::search(&v.resources, &query, &filters, mode_or_null.as_deref(), t)?));
        }
        if route == "/api/stats" {
            return Ok((200, gd::stats(&v.resources)));
        }
        if route == "/api/skills" {
            return Ok((200, gd::skills(&v.resources)));
        }
        if let Some(seg) = route.strip_prefix("/api/skills/").and_then(|s| s.strip_suffix("/export")).filter(|s| !s.is_empty() && !s.contains('/')) {
            let Some(id) = rawurldecode(seg) else { return Err(Fail::Php) };
            return Ok((200, gd::skill_export(&v.resources, &id)?));
        }
        if route == "/api/agent/context" {
            let raw = q(ctx, "max_tokens");
            let max = if !raw.is_empty() && raw.bytes().all(|b| b.is_ascii_digit()) { raw.parse::<i64>().unwrap_or(i64::MAX) } else { 2000 };
            let m = gd::mode(&mode_param)?;
            let t = gd::as_of(&q(ctx, "as_of"))?;
            return Ok((200, gd::context(&v.resources, &q(ctx, "q"), &m, max, t)?));
        }
        if route == "/api/audit" {
            let mut entries = v.audit.clone();
            entries.reverse();
            return Ok((200, json!({"entries": entries})));
        }
    }
    Ok((404, json!({"error": "not_found", "message": "Endpoint not found"})))
}

/// `gdUpsert` (or, with `Peek`, the checks that say whether the vault written would still be read here as PHP does).
fn write_upsert(app: &std::path::Path, io: Io, owner: &str, p: Map<String, Value>, create: bool, via: &str, base: Option<&str>) -> R<Value> {
    if io == Io::Peek {
        let v = gd::vault_io(app, owner, Io::Peek)?;
        if !gd::vault_supported(&gd::with_payloads(&v, std::slice::from_ref(&p))) {
            return Err(Fail::Php);
        }
        return Ok(Value::Null);
    }
    gd::upsert(app, owner, p, create, via, base)
}

/// `gitdockProtocolServe($path)`, with router.php's steps before it (TRACE, the isolated project hosts).
pub(crate) fn protocol(ctx: &mut Ctx) -> Step<Reply> {
    step!(gates::project_hosts(ctx));
    if ctx.path.starts_with("//") {
        return Step::Php;
    }
    if let Some(reply) = gates::trace(ctx) {
        return Step::Halt(reply);
    }
    let path = gates::sync_path(&ctx.path);
    if !path.starts_with("/gitdock/") || path == "/gitdock/api/ws" {
        return Step::Php;
    }
    let method = ctx.method.as_str().to_ascii_uppercase();
    ctx.out.header("Access-Control-Allow-Origin", "*");
    ctx.out.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    ctx.out.header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-API-Key");
    ctx.out.header("Access-Control-Max-Age", "600");
    ctx.out.header("Vary", "Authorization, X-API-Key");
    if method == "OPTIONS" {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 204;
        return Step::Go(with_default_content_type(r));
    }
    let route = path["/gitdock".len()..].to_string();
    let app = ctx.env.app_dir.clone();
    let auth_header = gates::server_var(ctx, "HTTP_AUTHORIZATION").unwrap_or_default();
    let token = if auth_header.len() >= 7 && auth_header.as_bytes()[..7].eq_ignore_ascii_case(b"bearer ") {
        gd::trim(&auth_header[7..]).to_string()
    } else {
        gd::trim(&gates::server_var(ctx, "HTTP_X_API_KEY").unwrap_or_default()).to_string()
    };

    // What only PHP can answer, decided before anything is counted or written.
    if shared_kv_enabled() || super::twindesk::query_has_array(ctx) {
        return Step::Php;
    }
    let who = if token.is_empty() { None } else {
        match gd::owner_for_token(&app, &token, Io::Peek) {
            Ok(w) => w,
            Err(_) => return Step::Php,
        }
    };
    if let Some((owner, _)) = &who {
        let ok = match gd::vault_io(&app, owner, Io::Peek) {
            Ok(v) => gd::vault_supported(&v),
            Err(_) => false,
        };
        if !ok || route != "/api/health" && matches!(protocol_answer(ctx, Io::Peek, owner, &token, &route, &method), Err(Fail::Php)) {
            return Step::Php;
        }
    }

    let rate = step!(security::rate_allow_sliding(ctx, "gitdock_ip", 300, 60, None));
    if !rate.allowed {
        return Step::Go(gd_send(ctx, &json!({"error": "rate_limited", "message": "Too many requests; wait a minute."}), 429));
    }
    let who = if token.is_empty() { None } else {
        match gd::owner_for_token(&app, &token, Io::Create) {
            Ok(w) => w,
            Err(Fail::Php) => return Step::Php,
            Err(_) => return Step::Go(unavailable(ctx)),
        }
    };
    if !token.is_empty() && who.is_none() {
        let bad = step!(security::rate_allow_sliding(ctx, "gitdock_badtoken", 30, 600, None));
        if !bad.allowed {
            return Step::Go(gd_send(ctx, &json!({"error": "rate_limited", "message": "Too many invalid tokens."}), 429));
        }
        return Step::Go(gd_send(ctx, &json!({"detail": {"error": "unauthorized", "message": "Invalid Bearer token"}}), 401));
    }
    if route == "/api/health" && method == "GET" {
        let count = match &who {
            Some((owner, _)) => match gd::vault(&app, owner) {
                Ok(v) => v.resources.len(),
                Err(Fail::Php) => return Step::Php,
                Err(_) => return Step::Go(unavailable(ctx)),
            },
            None => 0,
        };
        return Step::Go(gd_send(ctx, &json!({"status": "ok", "service": "hashcod-gitdock-https-platform", "tls": true, "resource_count": count, "ws_clients": 0, "server_time": gd::gd_now()}), 200));
    }
    let Some((owner, token_id)) = who else {
        return Step::Go(gd_send(ctx, &json!({"detail": {"error": "unauthorized", "message": "Valid Bearer token required"}}), 401));
    };
    let per_token = format!("t{}", &gd::token_hash(&token)[..24]);
    let rate = step!(security::rate_allow_sliding(ctx, "gitdock_token", 600, 60, Some(&per_token)));
    if !rate.allowed {
        return Step::Go(gd_send(ctx, &json!({"error": "rate_limited", "message": "Too many requests for this token; wait a minute."}), 429));
    }
    match gd::touch_token(&app, &owner, &token_id) {
        Ok(()) => {}
        Err(Fail::Php) => return Step::Php,
        Err(_) => return Step::Go(unavailable(ctx)),
    }
    match protocol_answer(ctx, Io::Create, &owner, &token, &route, &method) {
        Ok((status, payload)) => Step::Go(gd_send(ctx, &payload, status)),
        Err(Fail::Gd(e)) => {
            let payload = gd_error_payload(&e);
            Step::Go(gd_send(ctx, &payload, e.status))
        }
        Err(Fail::Storage) => Step::Go(unavailable(ctx)),
        Err(Fail::Php) => Step::Php,
    }
}

fn unavailable(ctx: &mut Ctx) -> Reply {
    gd_send(ctx, &json!({"error": "unavailable", "message": "GitDock storage is unavailable; try again."}), 503)
}

/* ================================================================ /api/gitdock ================================================================ */

/// `$str($k)`: `is_string($in[$k] ?? null) ? trim($in[$k]) : ''`.
fn in_str(input: &Value, k: &str) -> String {
    match phpjson::get(input, k) {
        Some(Value::String(s)) => gd::trim(s).to_string(),
        _ => String::new(),
    }
}

/// `(string)($in[$k] ?? '')`.
fn in_strval(input: &Value, k: &str) -> R<String> {
    phpjson::strval(phpjson::get(input, k)).map_err(|_| Fail::Php)
}

fn account_filters(input: &Value) -> Filters {
    let f = phpjson::get(input, "filters").filter(|f| phpjson::is_array(f));
    let get = |k: &str| match f.and_then(|f| phpjson::get(f, k)) {
        Some(Value::String(s)) => s.clone(),
        _ => String::new(),
    };
    Filters { category: get("category"), language: get("language"), source_repo: get("source_repo") }
}

const READ_ACTIONS: [&str; 7] = ["get", "recall", "search", "skills", "export-skill", "context", "audit"];

/// A read action's answer (without the window's view).
fn account_read(app: &std::path::Path, io: Io, owner: &str, action: &str, input: &Value) -> R<Value> {
    let v = gd::vault_io(app, owner, io)?;
    if !gd::vault_supported(&v) {
        return Err(Fail::Php);
    }
    let t = gd::as_of(&in_str(input, "as_of"))?;
    let filters = account_filters(input);
    Ok(match action {
        "get" => {
            let m = gd::mode(&in_str(input, "mode"))?;
            match gd::resource(&v, &in_str(input, "id"), &m, t)? {
                Some(r) => json!({"ok": true, "resource": r}),
                None => return gd::gd("not_found", "Ese recurso ya no está en tu bóveda de Dock.", 404),
            }
        }
        "recall" => json!({"ok": true, "recall": gd::recall(&v.resources, &filters, &in_str(input, "mode"), t)?}),
        "search" => {
            let query = gd::mb_substr(&in_str(input, "q"), 300);
            let mode_param = in_str(input, "mode");
            let m = if mode_param.is_empty() { None } else { Some(gd::mode(&mode_param)?) };
            if !gd::search_supported(&v, &query) {
                return Err(Fail::Php);
            }
            json!({"ok": true, "search": gd::search(&v.resources, &query, &filters, m.as_deref(), t)?})
        }
        "skills" => json!({"ok": true, "skills": gd::skills(&v.resources)}),
        "export-skill" => {
            let mut out = obj(json!({"ok": true}));
            for (k, val) in obj(gd::skill_export(&v.resources, &in_str(input, "id"))?) {
                out.entry(k).or_insert(val);
            }
            Value::Object(out)
        }
        "context" => {
            let max = match phpjson::get(input, "max_tokens") {
                Some(Value::Number(n)) if n.is_i64() => n.as_i64().unwrap_or(2000),
                _ => 2000,
            };
            let query = gd::mb_substr(&in_str(input, "q"), 300);
            let m = gd::mode(&in_str(input, "mode"))?;
            json!({"ok": true, "context": gd::context(&v.resources, &query, &m, max, t)?})
        }
        _ => {
            let mut a = v.audit.clone();
            a.reverse();
            json!({"ok": true, "audit": a})
        }
    })
}

/// The seed library's resources (`gitdock-seed.json`), as `json_decode` reads it.
fn seed(app: &std::path::Path) -> R<Vec<Value>> {
    let raw = std::fs::read(app.join("gitdock-seed.json")).unwrap_or_default();
    let d = phpjson::decode(&raw)?;
    Ok(d.as_ref().and_then(|d| phpjson::get(d, "resources")).filter(|r| phpjson::is_array(r)).map(|r| phpjson::values(r).into_iter().cloned().collect()).unwrap_or_default())
}

/// A write action's extra fields (`io: Peek` only checks that it, and the window shown after it, are reproduced here).
fn account_write(app: &std::path::Path, io: Io, owner: &str, action: &str, input: &Value) -> R<Option<Map<String, Value>>> {
    let peek = io == Io::Peek;
    let mut extra = Map::new();
    match action {
        "save" => {
            let r = phpjson::get(input, "resource").filter(|r| phpjson::is_array(r)).cloned().unwrap_or(Value::Array(Vec::new()));
            let p = gd::payload(&r, None)?;
            let base = in_str(input, "base_sha256");
            let create = !phpjson::empty(phpjson::get(input, "create"));
            extra.insert("saved".into(), write_upsert(app, io, owner, p, create, "web", (!base.is_empty()).then_some(base.as_str()))?);
        }
        "import-seed" => {
            let have = gd::vault_io(app, owner, io)?.resources;
            let mut added = Vec::new();
            let mut payloads = Vec::new();
            for r in seed(app)? {
                if !phpjson::is_array(&r) {
                    continue;
                }
                let id = match phpjson::get(&r, "id") {
                    None => String::new(),
                    Some(Value::String(s)) => s.clone(),
                    Some(_) => return Err(Fail::Php),
                };
                if have.contains_key(&id) {
                    continue;
                }
                let p = gd::payload(&r, None)?;
                if peek {
                    payloads.push(p);
                } else {
                    gd::upsert(app, owner, p, true, "web:biblioteca-inicial", None)?;
                }
                added.push(Value::from(id));
            }
            if peek && !gd::vault_supported(&gd::with_payloads(&gd::vault_io(app, owner, io)?, &payloads)) {
                return Err(Fail::Php);
            }
            extra.insert("imported".into(), Value::Array(added));
        }
        "create-token" => {
            let label = match phpjson::get(input, "label") {
                Some(Value::String(s)) => s.clone(),
                _ => "gitdock".into(),
            };
            if !peek {
                extra.insert("created".into(), gd::create_token(app, owner, &label)?);
            }
        }
        "revoke-token" => {
            let id = in_strval(input, "id")?;
            if !peek {
                gd::revoke_token(app, owner, &id)?;
            }
        }
        "push" => {
            let name = match phpjson::get(input, "name") {
                Some(Value::String(s)) => s.clone(),
                _ => String::new(),
            };
            let id = match phpjson::get(input, "id") {
                Some(Value::String(s)) if gd::is_slug(s) => s.clone(),
                _ => gd::slug(&name)?,
            };
            let title = match phpjson::get(input, "title") {
                Some(Value::String(s)) if !gd::trim(s).is_empty() => s.clone(),
                _ => id.clone(),
            };
            let or = |k: &str, d: Value| phpjson::get(input, k).cloned().unwrap_or(d);
            let mut m = Map::new();
            m.insert("id".into(), Value::from(id.clone()));
            m.insert("title".into(), Value::from(title));
            m.insert("body".into(), or("body", Value::from("")));
            m.insert("category".into(), or("category", Value::from("engineering")));
            m.insert("language".into(), Value::from("markdown"));
            m.insert("source_repo".into(), Value::from("hashcod-mcsi"));
            m.insert("tags".into(), or("tags", Value::Array(Vec::new())));
            m.insert("privacy_level".into(), or("privacy_level", Value::from("private")));
            let p = gd::payload(&Value::Object(m), Some(&id))?;
            extra.insert("pushed".into(), write_upsert(app, io, owner, p, false, "web", None)?);
        }
        "pull" => {
            let id = in_strval(input, "id")?;
            let v = gd::vault_io(app, owner, io)?;
            let Some(res) = gd::resource(&v, &id, "strict", gd::now())? else {
                return gd::gd("not_found", "Ese recurso ya no está en tu bóveda de Dock.", 404);
            };
            let fm = &res["frontmatter"];
            extra.insert("resource".into(), json!({"id": fm["id"], "title": fm["title"], "body": res["body"], "sha256": fm["sha256"]}));
        }
        "delete" => {
            let id = in_strval(input, "id")?;
            if !peek {
                gd::delete(app, owner, &id, "web")?;
            }
        }
        _ => return Ok(None),
    }
    Ok(Some(extra))
}

/// The window's view (`$view()`).
fn account_view(app: &std::path::Path, io: Io, owner: &str, host: &str) -> R<Map<String, Value>> {
    let v = gd::vault_io(app, owner, io)?;
    if !gd::vault_supported(&v) {
        return Err(Fail::Php);
    }
    let t = gd::now();
    let mut resources = Vec::new();
    for r in gd::sorted(&v.resources, true) {
        resources.push(gd::summary(r, "strict", t)?);
    }
    let tokens: Vec<Value> = v.tokens.iter().map(|t| json!({"id": t["id"], "label": t["label"], "prefix": t["prefix"], "created": t["created"], "lastUsed": t["lastUsed"]})).collect();
    Ok(obj(json!({"url": format!("https://{host}/gitdock"), "tokens": tokens, "resources": resources, "last_event_id": gd::last_event_id(&v),
        "stats": gd::stats(&v.resources), "owner_tag": &gd::sha256_hex(format!("gitdock-outbox|{owner}").as_bytes())[..16],
        "limits": {"resources": gd::MAX_RESOURCES, "bytes": gd::MAX_BODY, "tokens": gd::MAX_TOKENS}})))
}

/// The address gitdock.exe uses: this host (with its port unless 443).
fn account_host(ctx: &Ctx) -> String {
    let host = gates::server_var(ctx, "HTTP_HOST").unwrap_or_default().to_ascii_lowercase();
    let (name, port) = match host.rfind(':') {
        Some(i) if host[i + 1..].len() <= 5 && !host[i + 1..].is_empty() && host[i + 1..].bytes().all(|b| b.is_ascii_digit()) => (&host[..i], Some(&host[i + 1..])),
        _ => (host.as_str(), None),
    };
    let ok = (1..=253).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-');
    let host = if ok && (port.is_some() || !host.contains(':')) { host.clone() } else { "hashcodcodespace.dev".into() };
    host.strip_suffix(":443").map(String::from).unwrap_or(host)
}

fn account_reply(ctx: &mut Ctx, payload: &Value, status: u16) -> Step<Reply> {
    Step::Go(hcs::json_reply(std::mem::take(&mut ctx.out), payload, status))
}

/// `gitdockAccountServe()`.
pub(crate) fn account(ctx: &mut Ctx) -> Step<Reply> {
    if shared_kv_enabled() {
        return Step::Php;
    }
    if !auth::origin_allowed(ctx) || platform_access::cross_site(ctx) {
        return account_reply(ctx, &json!({"ok": false, "error": "Petición de otro sitio."}), 403);
    }
    let app = ctx.env.app_dir.clone();
    let method = ctx.method.as_str().to_string();
    let input = if method == "POST" {
        match phpjson::decode(&ctx.body) {
            Ok(v) => v.filter(phpjson::is_array),
            Err(_) => return Step::Php,
        }
    } else {
        None
    };
    let host = account_host(ctx);
    // What only PHP can answer, decided before securityBootstrap counts the request.
    let session = step!(auth::auth_session(ctx));
    if let Some(s) = session.as_ref().filter(|s| s.guest_until == 0) {
        let owner = format!("u:{}", s.uid.to_ascii_lowercase());
        let needs_php = match &input {
            None => matches!(account_view(&app, Io::Peek, &owner, &host), Err(Fail::Php)),
            Some(input) => match in_strval(input, "action") {
                Err(_) => true,
                Ok(action) if READ_ACTIONS.contains(&action.as_str()) => matches!(account_read(&app, Io::Peek, &owner, &action, input), Err(Fail::Php)),
                Ok(action) => {
                    matches!(account_write(&app, Io::Peek, &owner, &action, input), Err(Fail::Php)) || matches!(account_view(&app, Io::Peek, &owner, &host), Err(Fail::Php))
                }
            },
        };
        if needs_php {
            return Step::Php;
        }
    }

    step!(security::bootstrap(ctx, "api"));
    let session = step!(auth::auth_session(ctx));
    let Some(session) = session.filter(|s| s.guest_until == 0) else {
        return account_reply(ctx, &json!({"ok": false, "code": "login", "error": "Inicia sesión en tu cuenta de Hashcod para conectar Dock."}), 401);
    };
    let owner = format!("u:{}", session.uid.to_ascii_lowercase());
    let outcome = account_run(ctx, &app, &owner, &host, &method, input.as_ref());
    match outcome {
        Ok(step) => step,
        Err(Fail::Php) => Step::Php,
        Err(Fail::Gd(e)) => account_reply(ctx, &json!({"ok": false, "code": e.code, "error": e.msg}), if e.status == 422 { 400 } else { e.status }),
        Err(Fail::Storage) => account_reply(ctx, &json!({"ok": false, "error": "Dock no está disponible ahora. Intenta de nuevo."}), 503),
    }
}

fn rate(ctx: &mut Ctx, bucket: &str, limit: u32) -> R<Step<bool>> {
    Ok(match security::rate_allow_sliding(ctx, bucket, limit, 60, None) {
        Step::Go(r) => Step::Go(r.allowed),
        Step::Halt(r) => Step::Halt(r),
        Step::Php => Step::Php,
    })
}

fn account_run(ctx: &mut Ctx, app: &std::path::Path, owner: &str, host: &str, method: &str, input: Option<&Value>) -> R<Step<Reply>> {
    if method == "GET" {
        if !step_ok(rate(ctx, "gitdock_account_read", 90)?)? {
            return Ok(account_reply(ctx, &json!({"ok": false, "error": "Demasiadas consultas. Espera un minuto."}), 429));
        }
        let mut m = obj(json!({"ok": true}));
        m.extend(account_view(app, Io::Create, owner, host)?);
        return Ok(account_reply(ctx, &Value::Object(m), 200));
    }
    if method != "POST" {
        return Ok(account_reply(ctx, &json!({"ok": false, "error": "Método no permitido"}), 405));
    }
    let Some(input) = input else {
        return Ok(account_reply(ctx, &json!({"ok": false, "error": "Solicitud no válida."}), 400));
    };
    let action = in_strval(input, "action")?;
    if READ_ACTIONS.contains(&action.as_str()) {
        if !step_ok(rate(ctx, "gitdock_account_read", 120)?)? {
            return Ok(account_reply(ctx, &json!({"ok": false, "error": "Demasiadas consultas. Espera un minuto."}), 429));
        }
        let payload = account_read(app, Io::Create, owner, &action, input)?;
        return Ok(account_reply(ctx, &payload, 200));
    }
    if !step_ok(rate(ctx, "gitdock_account_write", 60)?)? {
        return Ok(account_reply(ctx, &json!({"ok": false, "error": "Demasiados cambios seguidos. Espera un minuto."}), 429));
    }
    let Some(extra) = account_write(app, Io::Create, owner, &action, input)? else {
        return Ok(account_reply(ctx, &json!({"ok": false, "error": "Acción no válida."}), 400));
    };
    let mut m = obj(json!({"ok": true}));
    for (k, v) in extra {
        m.entry(k).or_insert(v);
    }
    for (k, v) in account_view(app, Io::Create, owner, host)? {
        m.entry(k).or_insert(v);
    }
    Ok(account_reply(ctx, &Value::Object(m), 200))
}

/// A rate-limit step inside `account_run`: its halts and PHP hand-offs come back as errors the caller maps.
fn step_ok(s: Step<bool>) -> R<bool> {
    match s {
        Step::Go(b) => Ok(b),
        // securityRateAllowSliding never halts; a hand-off to PHP after a write is not possible here (no write yet)
        Step::Halt(_) | Step::Php => Err(Fail::Php),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::b2_harness::{app, assert_same, both, in_child, mask, session, App, HOST};

    const UID: &str = "0123abcd-0123-4567-89ab-0123456789ab";
    const TOKEN: &str = "gdk_abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123456";
    const SUBS: &[&str] = &["gitdock"];

    fn vault_file(app: &App, owner: &str) -> std::path::PathBuf {
        app.app.join("data_storage/gitdock/gitdock-vault").join(format!("{}.json", gd::sha256_hex(owner.as_bytes())))
    }

    fn vault_json(app: &App, owner: &str) -> Value {
        serde_json::from_slice(&std::fs::read(vault_file(app, owner)).unwrap()).unwrap()
    }

    /// Adds a known token to the vault of `owner` (and its token record).
    fn seed_token(app: &App, owner: &str) {
        let mut v = vault_json(app, owner);
        v["tokens"].as_array_mut().unwrap().push(json!({"id": "0a0a0a0a0a0a", "hash": gd::token_hash(TOKEN), "label": "cli", "prefix": &TOKEN[..9], "created": 1, "lastUsed": 0}));
        std::fs::write(vault_file(app, owner), phpjson::encode(&v, phpjson::UNICODE_SLASHES)).unwrap();
        let dir = app.app.join("data_storage/gitdock/gitdock-token");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{}.json", gd::sha256_hex(gd::token_hash(TOKEN).as_bytes()))), phpjson::encode(&json!({"owner": owner, "id": "0a0a0a0a0a0a"}), phpjson::DEFAULT)).unwrap();
    }

    #[test]
    #[ignore]
    fn b2parity_gitdock() {
        if !in_child() {
            return;
        }
        let app = app();
        let owner = format!("u:{UID}");
        let php = app.serve("__b2.php");
        let cookie = session(UID, 0);
        let guest = session(UID, crate::core::auth::now() + 1000);
        let signed = [("Host", HOST), ("X-Forwarded-For", "10.4.0.1"), ("Origin", "http://example.test"), ("Cookie", cookie.as_str())];
        let run = |label: &str, method: &str, headers: &[(&str, &str)], body: &[u8]| both(&app, &php, SUBS, true, label, method, "/api/gitdock", headers, body, account);
        // a new client address for each request, so securityBootstrap's own per-address limit is never reached
        let n = std::cell::Cell::new(0u32);
        let post = |label: &str, body: &str| {
            n.set(n.get() + 1);
            let ip = format!("10.5.{}.{}", n.get() / 200, n.get() % 200 + 1);
            let h = [("Host", HOST), ("X-Forwarded-For", ip.as_str()), ("Origin", "http://example.test"), ("Cookie", cookie.as_str())];
            run(label, "POST", &h, body.as_bytes())
        };

        run("foreign origin", "GET", &[("Host", HOST), ("Origin", "http://evil.test"), ("Cookie", cookie.as_str())], b"");
        run("signed out", "GET", &[("Host", HOST), ("X-Forwarded-For", "10.4.0.1"), ("Sec-Fetch-Site", "same-origin")], b"");
        run("guest", "GET", &[("Host", HOST), ("X-Forwarded-For", "10.4.0.1"), ("Sec-Fetch-Site", "same-origin"), ("Cookie", guest.as_str())], b"");
        run("empty vault", "GET", &signed, b"");
        run("other host", "GET", &[("Host", "Example.Test:443"), ("X-Forwarded-For", "10.4.0.1"), ("Sec-Fetch-Site", "same-origin"), ("Cookie", cookie.as_str())], b"");
        run("PUT", "PUT", &signed, b"");
        post("bad json", "{");
        post("unknown action", r#"{"action":"rename"}"#);
        let full = r##"{"action":"save","create":true,"resource":{"id":"mi-skill","title":"  Mi skill: memoria ñ ","category":"agent-skill","language":"rust","source_repo":"hashcod",
            "source_url":"HTTPS://example.com/x","tags":["memoria","agentes","memoria","",5],"recall_mode":"historical","privacy_level":"weird","grounded":"true",
            "requires_grounding":1,"valid_from":"2026-01-01T10:00:00+02:00","valid_to":"2030-01-01T00:00Z","superseded_by":"","confidence":"0.8555",
            "name":"mi-skill","description":"Hace cosas","metadata":{"author":"emil","version":"2.0","tags":["x","x"],"other":1},
            "body":"# Título\r\nUn agente con memoria larga y contexto acotado.\n\n```happier-e2ee\nsecreto\n```\nMás texto: uno dos tres."}}"##;
        let r = post("save create", full);
        assert!(r.status == 200 && r.text().contains(r#""saved":{"status":"created","id":"mi-skill""#), "{}", r.text());
        post("save conflict", full);
        post("save stale", r#"{"action":"save","base_sha256":"abc","resource":{"id":"mi-skill","title":"t"}}"#);
        post("save short id", r#"{"action":"save","resource":{"id":"a","title":"t"}}"#);
        post("save no title", r#"{"action":"save","resource":{"id":"ab"}}"#);
        post("save bad date", r#"{"action":"save","resource":{"id":"ab","title":"t","valid_from":"ayer"}}"#);
        post("save dates reversed", r#"{"action":"save","resource":{"id":"ab","title":"t","valid_from":"2026-01-02T00:00Z","valid_to":"2026-01-01T00:00Z"}}"#);
        post("save supersedes itself", r#"{"action":"save","resource":{"id":"ab","title":"t","superseded_by":"ab"}}"#);
        post("save bad confidence", r#"{"action":"save","resource":{"id":"ab","title":"t","confidence":"x"}}"#);
        post("save body not text", r#"{"action":"save","resource":{"id":"ab","title":"t","body":[1]}}"#);
        post("save body too large", &format!(r#"{{"action":"save","resource":{{"id":"ab","title":"t","body":"{}"}}}}"#, "x".repeat(262145)));
        post("save no resource", r#"{"action":"save"}"#);
        let r = post("import-seed", r#"{"action":"import-seed"}"#);
        assert!(r.text().contains(r#""imported":["mercury-ai-agent-design-skill""#), "{}", r.text());
        post("import-seed again", r#"{"action":"import-seed"}"#);
        post("save update", r#"{"action":"save","resource":{"id":"mi-skill","title":"Mi skill 2","confidence":0.5,"body":"nuevo"}}"#);
        let r = post("get", r#"{"action":"get","id":"mi-skill"}"#);
        assert!(r.text().contains(r#"metadata:\n  author: \"emil\""#) && r.text().contains("confidence: 0.5"), "{}", r.text());
        post("get historical", r#"{"action":"get","id":"mi-skill","mode":"historical","as_of":"2025-06-01"}"#);
        post("get bad mode", r#"{"action":"get","id":"mi-skill","mode":"loose"}"#);
        post("get missing", r#"{"action":"get","id":"nope-nope"}"#);
        post("recall", r#"{"action":"recall"}"#);
        post("recall strict", r#"{"action":"recall","mode":"strict","filters":{"category":"AGENT-SKILL"}}"#);
        post("recall world", r#"{"action":"recall","mode":"world_grounded","filters":{"language":"markdown"}}"#);
        post("recall associative past", r#"{"action":"recall","mode":"associative","as_of":"2031-01-01T00:00:00Z"}"#);
        let r = post("search", r#"{"action":"search","q":"Agent memory context"}"#);
        assert!(r.text().contains(r#""hits":[{"#) && r.text().contains(r#""score":"#) && r.text().contains(r#""facets":{"categories":{"#), "{}", r.text());
        post("search strict", r#"{"action":"search","q":"rust skill","mode":"strict","filters":{"category":"agent-skill"}}"#);
        post("search empty", r#"{"action":"search","q":"  "}"#);
        post("search none", r#"{"action":"search","q":"zzzqqq"}"#);
        post("skills", r#"{"action":"skills"}"#);
        let r = post("export-skill", r#"{"action":"export-skill","id":"mercury-ai-agent-design-skill"}"#);
        assert!(r.text().contains(r#""skill_markdown":"---\nname: \"mercury-ai-agent-design\""#), "{}", r.text());
        post("export-skill bad", r#"{"action":"export-skill","id":"Bad Id"}"#);
        post("export-skill not a skill", r#"{"action":"export-skill","id":"nope-nope"}"#);
        let r = post("context", r#"{"action":"context","q":"agent memory rust","max_tokens":300}"#);
        assert!(r.text().contains("\"packed_markdown\":\"## ") && r.text().contains(r#""truncated":true"#), "{}", r.text());
        post("context no query", r#"{"action":"context","max_tokens":120,"mode":"associative"}"#);
        post("context big", r#"{"action":"context","q":"build your own","max_tokens":99999999}"#);
        post("audit", r#"{"action":"audit"}"#);
        post("push", r#"{"action":"push","name":"notas/Mi Nota Larga.md","body":"hola\r\nmundo","tags":["a"],"privacy_level":"public"}"#);
        post("push with id", r#"{"action":"push","id":"mi-nota-larga","title":"  ","body":"otra"}"#);
        post("push short name", r#"{"action":"push","name":"x","body":""}"#);
        post("pull", r#"{"action":"pull","id":"mi-nota-larga"}"#);
        post("pull missing", r#"{"action":"pull","id":"zz-zz"}"#);
        let r = post("create-token", r#"{"action":"create-token","label":"  mi\u0007 pc\n "}"#);
        assert_eq!(r.status, 200, "{}", r.text());
        for n in 0..4 {
            post(&format!("create-token {n}"), r#"{"action":"create-token","label":5}"#);
        }
        post("create-token too many", r#"{"action":"create-token"}"#);
        let tid = vault_json(&app, &owner)["tokens"][0]["id"].as_str().unwrap().to_string();
        post("revoke-token", &format!(r#"{{"action":"revoke-token","id":"{tid}"}}"#));
        post("revoke-token missing", &format!(r#"{{"action":"revoke-token","id":"{tid}"}}"#));
        post("delete", r#"{"action":"delete","id":"mi-nota-larga"}"#);
        post("delete missing", r#"{"action":"delete","id":"mi-nota-larga"}"#);
        assert!(app.rust("POST", "/api/gitdock", &signed, "{\"action\":\"search\",\"q\":\"Ⓐ\"}".as_bytes(), account).is_none(), "letters not checked here");
        assert!(app.rust("POST", "/api/gitdock", &signed, br#"{"action":"save","resource":{"id":"ab","title":"t","valid_from":"2026-02-30T00:00Z"}}"#, account).is_none(), "a date PHP reads its own way");
        drop(php);

        // The protocol, through router.php (it answers /gitdock/* before every gate).
        seed_token(&app, &owner);
        let php = app.serve("router.php");
        let bearer = format!("Bearer {TOKEN}");
        let auth_h = [("Host", HOST), ("X-Forwarded-For", "10.4.0.2"), ("Authorization", bearer.as_str())];
        let anon = [("Host", HOST), ("X-Forwarded-For", "10.4.0.2")];
        let proto = |label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]| both(&app, &php, SUBS, true, label, method, target, headers, body, protocol);
        let get = |label: &str, target: &str| proto(label, "GET", target, &auth_h, b"");
        proto("OPTIONS", "OPTIONS", "/gitdock/api/resources", &anon, b"");
        proto("TRACE", "TRACE", "/gitdock/api/health", &anon, b"");
        proto("health anonymous", "GET", "/gitdock/api/health", &anon, b"");
        proto("bad token", "GET", "/gitdock/api/health", &[("Host", HOST), ("X-Forwarded-For", "10.4.0.2"), ("Authorization", "Bearer gdk_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx")], b"");
        proto("malformed token", "GET", "/gitdock/api/stats", &[("Host", HOST), ("X-Forwarded-For", "10.4.0.2"), ("X-API-Key", "nope")], b"");
        proto("no token", "GET", "/gitdock/api/resources", &anon, b"");
        let h = get("health", "/gitdock/api/health");
        assert!(h.text().contains(r#""resource_count":19"#), "{}", h.text());
        proto("api key", "GET", "/gitdock/api/stats", &[("Host", HOST), ("X-Forwarded-For", "10.4.0.2"), ("X-API-Key", TOKEN)], b"");
        proto("l8 prefix", "GET", "/l8/gitdock/api/skills", &auth_h, b"");
        get("resources", "/gitdock/api/resources");
        get("resources strict", "/gitdock/api/resources?mode=strict&category=agent-skill");
        get("resources repo", "/gitdock/api/resources?repo=mercury-agent-skills&mode=historical&as_of=2026-12-05T00:00:00Z");
        get("resources bad mode", "/gitdock/api/resources?mode=x");
        proto("create", "POST", "/gitdock/api/resources", &auth_h, br#"{"id":"desde-cli","title":"Desde la CLI","body":"cuerpo\nlinea dos","tags":["cli"],"source_url":"https://x.dev/a"}"#);
        proto("create again", "POST", "/gitdock/api/resources", &auth_h, br#"{"id":"desde-cli","title":"Desde la CLI"}"#);
        proto("create invalid", "POST", "/gitdock/api/resources", &auth_h, br#"{"id":"x","title":"t"}"#);
        proto("create bad slug", "POST", "/gitdock/api/resources", &auth_h, br#"{"id":"Desde CLI","title":"t"}"#);
        proto("create not object", "POST", "/gitdock/api/resources", &auth_h, b"5");
        proto("create list", "POST", "/gitdock/api/resources", &auth_h, b"[1,2]");
        proto("create too large", "POST", "/gitdock/api/resources", &auth_h, format!(r#"{{"id":"ab","title":"t","body":"{}"}}"#, "y".repeat(262145)).as_bytes());
        proto("PATCH list", "PATCH", "/gitdock/api/resources", &auth_h, b"");
        get("resource", "/gitdock/api/resources/desde-cli");
        get("resource encoded", "/gitdock/api/resources/desde%2Dcli?mode=world_grounded");
        get("resource missing", "/gitdock/api/resources/nada-nada");
        get("resource bad mode", "/gitdock/api/resources/desde-cli?mode=x");
        proto("replace", "PUT", "/gitdock/api/resources/desde-cli", &auth_h, br#"{"title":"Reemplazado","body":"nuevo","confidence":0.6}"#);
        proto("put new", "PUT", "/gitdock/api/resources/nuevo-put", &auth_h, br#"{"id":"otro-id","title":"Nuevo"}"#);
        proto("put bad slug", "PUT", "/gitdock/api/resources/Mal_Id", &auth_h, br#"{"title":"x"}"#);
        proto("put bad body", "PUT", "/gitdock/api/resources/nuevo-put", &auth_h, b"{");
        proto("POST one", "POST", "/gitdock/api/resources/nuevo-put", &auth_h, b"{}");
        proto("delete", "DELETE", "/gitdock/api/resources/nuevo-put", &auth_h, b"");
        proto("delete missing", "DELETE", "/gitdock/api/resources/nuevo-put", &auth_h, b"");
        get("changes", "/gitdock/api/sync/changes?since=2020-01-01T00:00:00Z");
        get("changes all", "/gitdock/api/sync/changes");
        get("changes bad", "/gitdock/api/sync/changes?since=ayer");
        get("events", "/gitdock/api/events?after=0");
        get("events after", "/gitdock/api/events?after=20");
        get("events bad", "/gitdock/api/events?after=-1");
        get("search", "/gitdock/api/search?q=build+your+own&language=markdown");
        get("search mode", "/gitdock/api/search?q=agent&mode=strict&as_of=2026-12-10T00:00:00Z");
        get("stats", "/gitdock/api/stats");
        get("stats bad mode", "/gitdock/api/stats?mode=x");
        get("skills", "/gitdock/api/skills");
        get("export", "/gitdock/api/skills/mi-skill/export");
        get("export bad", "/gitdock/api/skills/Bad%20Id/export");
        get("context", "/gitdock/api/agent/context?q=memory+agent&max_tokens=200");
        get("context default", "/gitdock/api/agent/context?mode=associative&max_tokens=x");
        get("audit", "/gitdock/api/audit");
        get("unknown", "/gitdock/api/nope");
        get("root", "/gitdock/");
        proto("POST stats", "POST", "/gitdock/api/stats", &auth_h, b"{}");
        assert!(app.rust("GET", "/gitdock/api/resources/%FF", &auth_h, b"", protocol).is_none(), "bytes that are not UTF-8");
        assert!(app.rust("GET", "/gitdock/api/search?q=%E2%92%B6", &auth_h, b"", protocol).is_none(), "letters not checked here");
        assert!(app.rust("GET", "/gitdock/api/resources?as_of=now", &auth_h, b"", protocol).is_none(), "strtotime");
        assert!(protocol_route_for("/gitdock/api/ws").is_none() && protocol_route_for("/gitdock/api/health").is_some());

        // Invalid tokens are slowed down: 30 in 10 minutes.
        let bad = [("Host", HOST), ("X-Forwarded-For", "10.4.0.9"), ("Authorization", "Bearer x")];
        let mut limited = false;
        for n in 0..35 {
            let p = php.req("GET", "/gitdock/api/health", &bad, b"");
            let r = app.rust("GET", "/gitdock/api/health", &bad, b"", protocol).unwrap();
            assert_eq!(p.status, r.status, "request {n}: {}", p.text());
            if p.status == 429 {
                assert_same("rate limited", &p, &r, mask);
                limited = true;
                break;
            }
        }
        assert!(limited);
    }
}
