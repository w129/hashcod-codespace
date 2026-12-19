//! `/api/hashcod-comments`, moved from hashcod-comments.php: the access gate's saved comments room, read (GET) and
//! written (POST) on Supabase PostgREST (`l8_chat_messages`, with the `l8_app_states` snapshot as fallback), merged with
//! the instance's local fallback file (`data_storage/chat_messages/hashcod-gate-comments.jsonl`) and its retry queue
//! (`data_storage/sync_queue/`), in PHP's formats.
//!
//! router.php runs its generic period guard and the permit check, then this controller (no `securityBootstrap`).
//!
//! `Step::Php` (before anything is counted or written): the shared Redis state configured (the Supabase breaker and the
//! rate counters live there), the shared PostgreSQL store standing in for the local file (`l8usEnabled()`), array
//! parameters in the query, an env file or a setting only PHP reads, an account session token of 16 characters or more
//! (`authValidateSession` reads the account store), and a body field that is a float where PHP would print it.

use serde_json::{json, Map, Value};

use crate::core::platform_access as pa;
use crate::core::router_steps::{php_index, php_intval_str, php_string};
use crate::core::supabase_rest::{self as sbr, Supabase};
use crate::core::{auth, env::shared_kv_enabled, gates, security, Ctx, Reply, Step};
use crate::{step, State};

use super::hashcod_sync::{session_token, token_needs_store};

pub const PATH: &str = "/api/hashcod-comments";
const TABLE: &str = "l8_chat_messages";
const ROOM: &str = "hashcod-gate-comments";
const LIMIT_MAX: i64 = 120;

pub fn route_for(path: &str) -> Option<super::Route> {
    (gates::sync_path(path) == PATH).then_some(super::Route { handler: handle, max_body: 1_048_576 })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(ctx))
}

/// `hccJson($payload, $status)`.
fn json_reply(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    r.body = crate::seal::php_json_unicode(payload);
    r
}

fn query_has_array(ctx: &Ctx) -> bool {
    ctx.query.split('&').any(|pair| crate::core::url_decode(pair.split_once('=').map_or(pair, |(k, _)| k)).contains('['))
}

/// `hccCleanClientId($clientId)`.
fn clean_client_id(raw: &str) -> String {
    let t = crate::core::env::php_trim(raw);
    let body = crate::core::router_steps::pcre_dollar_body(t);
    if (8..=96).contains(&body.len()) && body.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        t.to_string()
    } else {
        String::new()
    }
}

fn valid_nonce(s: &str) -> bool {
    let body = crate::core::router_steps::pcre_dollar_body(s);
    (8..=96).contains(&body.len()) && body.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `hccRows($body)`.
fn rows(body: &Value) -> Vec<Value> {
    match body {
        Value::Array(a) if !a.is_empty() => a.clone(),
        Value::Object(m) if !m.is_empty() => {
            if crate::core::phpjson::encode(body, crate::core::phpjson::DEFAULT).first() == Some(&b'[') {
                m.values().cloned().collect()
            } else if php_index(body, "id").is_some_and(|v| !v.is_null()) {
                vec![body.clone()]
            } else {
                Vec::new()
            }
        }
        _ => Vec::new(),
    }
}

fn str_of(row: &Value, key: &str) -> String {
    php_index(row, key).filter(|v| !v.is_null()).map(gates::php_str).unwrap_or_default()
}

fn is_php_array(v: &Value) -> bool {
    v.is_object() || v.is_array()
}

const FALLBACK_ID: &str = "shared_hashcod_chat_hashcod-gate-comments";

/// `hccStateFallbackLoad()`: `None` when the read failed.
async fn fallback_load(sb: &Supabase) -> Option<Vec<Value>> {
    let res = sb.db_select("l8_app_states", &format!("select=state&id=eq.{}&limit=1", gates::rawurlencode(FALLBACK_ID))).await;
    if !res.ok {
        return None;
    }
    let found = rows(&res.body);
    let Some(first) = found.first() else { return Some(Vec::new()) };
    let mut state = php_index(first, "state").filter(|v| !v.is_null()).cloned().unwrap_or(json!([]));
    if let Value::String(s) = &state {
        state = crate::core::phpjson::decode(s.as_bytes()).ok().flatten().unwrap_or(Value::Null);
    }
    let messages = if is_php_array(&state) { php_index(&state, "messages").filter(|m| is_php_array(m)).cloned() } else { None };
    Some(match messages {
        Some(Value::Array(a)) => a,
        Some(Value::Object(m)) => m.into_iter().map(|(_, v)| v).collect(),
        _ => Vec::new(),
    })
}

fn by_created(a: &Value, b: &Value) -> std::cmp::Ordering {
    str_of(a, "created_at").as_bytes().cmp(str_of(b, "created_at").as_bytes())
}

/// `hccStateFallbackSave($message)`.
async fn fallback_save(sb: &Supabase, message: &Value) -> bool {
    let messages = fallback_load(sb).await.unwrap_or_default();
    let mut by_id: Map<String, Value> = Map::new();
    for row in messages {
        if is_php_array(&row) && !crate::core::router_steps::php_empty(php_index(&row, "id")) {
            by_id.insert(str_of(&row, "id"), row);
        }
    }
    by_id.insert(str_of(message, "id"), message.clone());
    let mut list: Vec<Value> = by_id.into_iter().map(|(_, v)| v).collect();
    list.sort_by(by_created);
    if list.len() as i64 > LIMIT_MAX {
        list = list.split_off(list.len() - LIMIT_MAX as usize);
    }
    let now = gmdate_c();
    let row = json!([{
        "id": FALLBACK_ID, "account_key": "shared_hashcod_chat", "app_id": ROOM,
        "state": {"room_id": ROOM, "messages": list, "updated_at": now}, "updated_at": now,
    }]);
    sb.db_upsert("l8_app_states", row, "id").await.ok
}

fn gmdate_c() -> String {
    crate::core::router_steps::gmdate_c(auth::now()).unwrap_or_default()
}

fn local_path(ctx: &Ctx) -> std::path::PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/chat_messages");
    crate::core::state_files::mkdir_0700(&dir);
    dir.join(format!("{ROOM}.jsonl"))
}

/// `hccLocalAppend($row)` (instance file, `flock`).
fn local_append(ctx: &Ctx, row: &Value) -> bool {
    use std::io::Write;
    let path = local_path(ctx);
    let mut line = crate::seal::php_json_unicode(row);
    line.push(b'\n');
    let Ok(mut f) = std::fs::OpenOptions::new().append(true).create(true).open(&path) else { return false };
    if f.lock().is_err() {
        return false;
    }
    let ok = f.write_all(&line).is_ok();
    let _ = f.flush();
    let _ = f.unlock();
    ok
}

/// `hccLocalRows($limit)`.
fn local_rows(ctx: &Ctx, limit: i64) -> Vec<Value> {
    let path = local_path(ctx);
    let Ok(raw) = std::fs::read(&path) else { return Vec::new() };
    // file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES)
    let mut lines: Vec<&[u8]> = Vec::new();
    for mut l in raw.split(|b| *b == b'\n') {
        if l.ends_with(b"\r") {
            l = &l[..l.len() - 1];
        }
        if !l.is_empty() {
            lines.push(l);
        }
    }
    let keep = (limit * 2).max(40) as usize;
    let from = lines.len().saturating_sub(keep);
    let mut out = Vec::new();
    for l in &lines[from..] {
        let Some(row) = crate::core::phpjson::decode(l).ok().flatten() else { continue };
        if !is_php_array(&row) || str_of(&row, "room_id") != ROOM || crate::core::router_steps::php_empty(php_index(&row, "id")) {
            continue;
        }
        if php_index(&row, "room_id").is_some_and(|v| !v.is_string()) {
            continue; // ($row['room_id'] ?? '') !== HCC_ROOM is strict
        }
        out.push(row);
    }
    out
}

/// `hccNormalizeForClient($row, $owner)`.
fn for_client(row: &Value, owner: &str) -> Value {
    let updated = match php_index(row, "updated_at").filter(|v| !v.is_null()) {
        Some(v) => gates::php_str(v),
        None => str_of(row, "created_at"),
    };
    json!({
        "id": str_of(row, "id"), "room_id": ROOM, "content": str_of(row, "content"), "client_nonce": str_of(row, "client_nonce"),
        "created_at": str_of(row, "created_at"), "updated_at": updated, "mine": owner == str_of(row, "owner_key"),
        "pending": !crate::core::router_steps::php_empty(php_index(row, "_deferred")),
    })
}

/// `hccListMessages($owner, $limit)`.
async fn list_messages(ctx: &Ctx, sb: &Supabase, owner: &str, limit: i64) -> Value {
    let limit = limit.clamp(1, LIMIT_MAX);
    let query = format!("select=id,room_id,owner_key,content,created_at,updated_at&room_id=eq.{}&order=created_at.asc&limit={limit}", gates::rawurlencode(ROOM));
    let remote = sb.db_select(TABLE, &query).await;
    let mut all = if remote.ok { rows(&remote.body) } else { Vec::new() };
    if let Some(messages) = fallback_load(sb).await {
        all.extend(messages.into_iter().filter(is_php_array));
    }
    all.extend(local_rows(ctx, limit));
    let mut by_id: Map<String, Value> = Map::new();
    for row in all {
        let id = str_of(&row, "id");
        if id.is_empty() {
            continue;
        }
        by_id.insert(id, row);
    }
    let mut list: Vec<Value> = by_id.into_iter().map(|(_, v)| v).collect();
    list.sort_by(by_created);
    if list.len() as i64 > limit {
        list = list.split_off(list.len() - limit as usize);
    }
    json!({
        "ok": true, "room_id": ROOM, "messages": list.iter().map(|r| for_client(r, owner)).collect::<Vec<_>>(),
        "degraded": !remote.ok, "remote_error": if remote.ok { Value::Null } else { json!("remote_unavailable") },
    })
}

/// `json_encode($v, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT)`.
fn pretty(v: &Value) -> String {
    fn write(v: &Value, depth: usize, out: &mut String) {
        let pad = |d: usize| "    ".repeat(d);
        match v {
            Value::Object(m) if !m.is_empty() && crate::core::phpjson::encode(v, crate::core::phpjson::DEFAULT).first() != Some(&b'[') => {
                out.push('{');
                for (i, (k, item)) in m.iter().enumerate() {
                    out.push_str(if i > 0 { ",\n" } else { "\n" });
                    out.push_str(&pad(depth + 1));
                    out.push_str(&String::from_utf8_lossy(&crate::core::phpjson::encode(&json!(k), crate::core::phpjson::UNICODE)));
                    out.push_str(": ");
                    write(item, depth + 1, out);
                }
                out.push('\n');
                out.push_str(&pad(depth));
                out.push('}');
            }
            Value::Object(m) if !m.is_empty() => write(&Value::Array(m.values().cloned().collect()), depth, out),
            Value::Array(a) if !a.is_empty() => {
                out.push('[');
                for (i, item) in a.iter().enumerate() {
                    out.push_str(if i > 0 { ",\n" } else { "\n" });
                    out.push_str(&pad(depth + 1));
                    write(item, depth + 1, out);
                }
                out.push('\n');
                out.push_str(&pad(depth));
                out.push(']');
            }
            Value::Object(_) | Value::Array(_) => out.push_str("[]"),
            other => out.push_str(&String::from_utf8_lossy(&crate::core::phpjson::encode(other, crate::core::phpjson::UNICODE))),
        }
    }
    let mut out = String::new();
    write(v, 0, &mut out);
    out
}

/// `supabaseQueueSyncMutation($table, 'upsert', $payload)`.
fn queue_mutation(ctx: &Ctx, payload: &Value) {
    let dir = ctx.env.app_dir.join("data_storage/sync_queue");
    crate::core::state_files::mkdir_0700(&dir);
    let mut rnd = [0u8; 6];
    getrandom::getrandom(&mut rnd).expect("the OS random source is available");
    let id = format!("mut_{}_{}", auth::now(), rnd.iter().map(|b| format!("{b:02x}")).collect::<String>());
    let item = json!({"id": id, "table": TABLE, "action": "upsert", "payload": payload, "queued_at": gmdate_c()});
    let path = dir.join(format!("{id}.json"));
    if let Ok(mut f) = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(&path) {
        use std::io::Write;
        if f.lock().is_ok() {
            let _ = f.set_len(0);
            let _ = f.write_all(pretty(&item).as_bytes());
            let _ = f.unlock();
        }
    }
}

/// `hccCreateMessage($body, $owner)`: the answer and its status.
async fn create_message(ctx: &mut Ctx, sb: &Supabase, body: &Value, owner: &str) -> Step<(Value, u16)> {
    let raw = php_string(php_index(body, "content")).unwrap_or_default();
    let content: String = crate::core::env::php_trim(&raw).chars().filter(|&c| !matches!(c as u32, 0x00..=0x08 | 0x0B | 0x0C | 0x0E..=0x1F | 0x7F)).collect();
    if content.is_empty() {
        return Step::Go((json!({"ok": false, "status": 422, "error": "Escribe un comentario"}), 422));
    }
    if content.chars().count() > 1200 {
        return Step::Go((json!({"ok": false, "status": 422, "error": "El comentario supera 1200 caracteres"}), 422));
    }
    let nonce_raw = php_string(php_index(body, "client_nonce")).unwrap_or_default();
    let mut nonce = crate::core::env::php_trim(&nonce_raw).to_string();
    if !valid_nonce(&nonce) {
        let mut b = [0u8; 16];
        getrandom::getrandom(&mut b).expect("the OS random source is available");
        nonce = b.iter().map(|x| format!("{x:02x}")).collect();
    }
    let rate = step!(security::rate_allow_sliding(ctx, "hashcod_saved_comments", 24, 60, None));
    if !rate.allowed {
        return Step::Go((json!({"ok": false, "status": 429, "error": "Demasiados comentarios seguidos. Intenta de nuevo en unos segundos.", "retry_after": rate.retry_after}), 429));
    }
    let now = gmdate_c();
    let id = format!("msg_{}", &gates::sha256_hex(format!("{ROOM}|{owner}|{nonce}").as_bytes())[..36]);
    let mut row = json!({
        "id": id, "room_id": ROOM, "owner_key": owner, "content": content, "client_nonce": nonce,
        "metadata": {"source": "access-gate-saved-chat", "version": 1}, "created_at": now, "updated_at": now,
    });
    let remote = sb.db_upsert(TABLE, json!([row.clone()]), "id").await;
    if remote.ok {
        fallback_save(sb, &row).await;
        return Step::Go((json!({"ok": true, "message": for_client(&row, owner), "deferred": false}), 200));
    }
    if fallback_save(sb, &row).await {
        return Step::Go((json!({"ok": true, "message": for_client(&row, owner), "deferred": false, "fallback_store": "l8_app_states"}), 200));
    }
    row["_deferred"] = json!(true);
    let saved = local_append(ctx, &row);
    queue_mutation(ctx, &row);
    if saved {
        return Step::Go((json!({"ok": true, "message": for_client(&row, owner), "deferred": true}), 200));
    }
    Step::Go((json!({"ok": false, "status": 503, "error": "No se pudo guardar el comentario"}), 503))
}

/// `hccReadJson()`: `Err((payload, status))` for its 413 / 400.
fn read_json(body: &[u8]) -> Result<Value, (Value, u16)> {
    let raw = &body[..body.len().min(65537)];
    if crate::core::env::php_trim_bytes(raw).is_empty() {
        return Ok(json!({}));
    }
    if raw.len() > 65536 {
        return Err((json!({"ok": false, "error": "Payload demasiado grande"}), 413));
    }
    match crate::core::phpjson::decode(raw) {
        Ok(Some(v)) if is_php_array(&v) => Ok(v),
        Ok(_) => Err((json!({"ok": false, "error": "JSON inválido"}), 400)),
        Err(_) => Err((Value::Null, 0)),
    }
}

async fn run(ctx: &mut Ctx) -> Step<Reply> {
    if security::shared_state_configured() || query_has_array(ctx) {
        return Step::Php;
    }
    let cfg = step!(sbr::ready(&ctx.env));
    if shared_kv_enabled() && !cfg.configured {
        return Step::Php; // l8usEnabled(): the room's fallback lines live in the shared store
    }
    if token_needs_store(&session_token(ctx)) {
        return Step::Php;
    }
    let method = ctx.method.as_str().to_ascii_uppercase();
    let ajax = pa::server_var(ctx, "HTTP_X_REQUESTED_WITH").is_some_and(|x| x.eq_ignore_ascii_case("XMLHttpRequest"));
    let mut body = json!({});
    if method == "POST" && ajax {
        match read_json(&ctx.body) {
            Ok(b) => {
                for key in ["client_id", "content", "client_nonce"] {
                    if php_string(php_index(&b, key)).is_none() {
                        return Step::Php;
                    }
                }
                body = b;
            }
            Err((_, 0)) => return Step::Php,
            Err(_) => {}
        }
    }

    let mut client = match ctx.get("client_id") {
        Some(v) => v,
        None => pa::server_var(ctx, "HTTP_X_HASHCOD_CHAT_CLIENT").unwrap_or_default(),
    };
    client = clean_client_id(&client);
    if method == "POST" {
        if !ajax {
            return Step::Halt(json_reply(ctx, &json!({"ok": false, "error": "Solicitud no autorizada"}), 403));
        }
        if let Err((payload, status)) = read_json(&ctx.body) {
            return Step::Halt(json_reply(ctx, &payload, status));
        }
        let fallback = client.clone();
        client = clean_client_id(&match php_index(&body, "client_id").filter(|v| !v.is_null()) {
            Some(v) => php_string(Some(v)).unwrap_or_default(),
            None => fallback,
        });
    }
    if client.is_empty() {
        return Step::Halt(json_reply(ctx, &json!({"ok": false, "error": "Identificador de cliente inválido"}), 400));
    }
    let mut sb = Supabase::new(&ctx.env, cfg);
    let pepper = step!(sb.auth_pepper(&ctx.env).await);
    let owner = format!("visitor_{}", &hmac_hex(pepper.as_bytes(), client.as_bytes())[..32]);

    if method == "GET" {
        let limit = ctx.get("limit").map(|l| php_intval_str(&l)).unwrap_or(80);
        let payload = list_messages(ctx, &sb, &owner, limit).await;
        return Step::Halt(json_reply(ctx, &payload, 200));
    }
    if method == "POST" {
        let (payload, status) = step!(create_message(ctx, &sb, &body, &owner).await);
        return Step::Halt(json_reply(ctx, &payload, status));
    }
    Step::Halt(json_reply(ctx, &json!({"ok": false, "error": "Método no permitido"}), 405))
}

fn hmac_hex(key: &[u8], data: &[u8]) -> String {
    use hmac::{Hmac, Mac};
    let mut m = <Hmac<sha2::Sha256> as Mac>::new_from_slice(key).expect("any key length");
    m.update(data);
    m.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_ids_and_pretty_json() {
        assert_eq!(clean_client_id(" abcdefgh "), "abcdefgh");
        assert_eq!(clean_client_id("short"), "");
        assert_eq!(clean_client_id("abc defgh"), "");
        assert_eq!(pretty(&json!({"a": 1, "b": {"c": "x/ñ"}, "d": []})), "{\n    \"a\": 1,\n    \"b\": {\n        \"c\": \"x\\/ñ\"\n    },\n    \"d\": []\n}");
        assert!(route_for(PATH).is_some());
    }
}
