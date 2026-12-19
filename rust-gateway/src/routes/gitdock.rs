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
