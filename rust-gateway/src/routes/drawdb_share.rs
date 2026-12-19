//! `/api/drawdb-share/gists…` (drawdb-share.php, reached through api.php): the share / version-history backend of the
//! embedded drawDB, with its instance-local files `data_storage/drawdb-share/<id>.json` (`HASHCOD_DRAWDB_SHARE_DIR`
//! overrides), read and written under `flock` exactly as PHP does (`fopen('r+')` + `LOCK_SH`/`LOCK_EX`; a new gist with
//! `file_put_contents(…, LOCK_EX)` and `chmod 0600`).
//!
//! Runs after `core::api_php::preamble` and answers through `ob_gzhandler` (`api_php::finish`). PHP answers when the
//! shared PostgreSQL store is enabled (`sharedKvEnabled()`), when the query uses array syntax, when a `limit`/`cursor`
//! would overflow PHP's integers, and when the stored gist does not have the shape this backend writes (versions that
//! are lists of `{version, committed_at, content}` strings): PHP's warnings and conversions on other shapes are not
//! reproduced. That check reads the file before anything is counted.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::PathBuf;

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::router_steps::php_intval;
use crate::core::state_files::{chmod, mkdir_0700};
use crate::core::{auth, env, phpjson, security, Ctx, Reply, Step};
use crate::{step, State};

const PREFIX: &str = "/api/drawdb-share/gists";
const MAX_CONTENT: usize = 2_097_152;
const MAX_VERSIONS: usize = 100;
const FILES: [&str; 2] = ["share.json", "versionned.json"];

pub fn route_for(path: &str) -> Option<Route> {
    path.starts_with(PREFIX).then_some(Route { handler: handle, max_body: MAX_CONTENT + 4096 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn share_dir(ctx: &Ctx) -> PathBuf {
    std::env::var("HASHCOD_DRAWDB_SHARE_DIR").ok().filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| ctx.env.app_dir.join("data_storage/drawdb-share"))
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `drawdbSharePath($id)` (which makes the directory when the id is valid).
fn share_path(ctx: &Ctx, id: &str) -> Option<PathBuf> {
    if !valid_id(id) {
        return None;
    }
    let dir = share_dir(ctx);
    mkdir_0700(&dir);
    Some(dir.join(format!("{id}.json")))
}

/// The path without making the directory (for the checks made before anything is written).
fn peek_path(ctx: &Ctx, id: &str) -> Option<PathBuf> {
    valid_id(id).then(|| share_dir(ctx).join(format!("{id}.json")))
}

fn json(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    let mut reply = std::mem::take(&mut ctx.out);
    reply.status = status;
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header("Cache-Control", "no-store");
    reply.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    reply
}

fn file_name(v: Option<&Value>) -> Option<&'static str> {
    let s = v?.as_str()?;
    FILES.iter().copied().find(|f| *f == s)
}

/// What a stored gist decodes to: `Ok(None)` where PHP sees no gist (not an array, or no `files` array), `Err` where
/// PHP's handling is not reproduced (see the module notes).
fn parse_doc(raw: &[u8]) -> Result<Option<Value>, ()> {
    let doc = phpjson::decode(raw).map_err(|_| ())?;
    let Some(doc) = doc else { return Ok(None) };
    let Some(files) = doc.as_object().and_then(|o| o.get("files")) else {
        return if doc.is_object() || doc.is_array() { Ok(None) } else { Ok(None) };
    };
    let Some(files) = files.as_object() else {
        // An array decoded from a JSON list is a PHP array too.
        return match files {
            Value::Array(a) if a.is_empty() => Ok(Some(doc)),
            Value::Array(_) => Err(()),
            _ => Ok(None),
        };
    };
    for (name, versions) in files {
        if name.parse::<i64>().is_ok() {
            return Err(());
        }
        let Value::Array(list) = versions else { return Err(()) };
        for v in list {
            let ok = v.as_object().is_some_and(|o| ["version", "committed_at", "content"].iter().all(|k| o.get(*k).is_some_and(Value::is_string)));
            if !ok {
                return Err(());
            }
        }
    }
    Ok(Some(doc))
}

/// A gist file opened and locked (`fopen('r+')` + `flock`), with its decoded content.
struct Locked {
    file: File,
    doc: Option<Value>,
}

fn open_locked(path: &PathBuf, exclusive: bool) -> Result<Option<Locked>, ()> {
    if !path.is_file() {
        return Ok(None);
    }
    let Ok(mut file) = OpenOptions::new().read(true).write(true).open(path) else { return Ok(None) };
    let _ = if exclusive { file.lock() } else { file.lock_shared() };
    let mut raw = Vec::new();
    let _ = file.read_to_end(&mut raw);
    match parse_doc(&raw) {
        Ok(doc) => Ok(Some(Locked { file, doc })),
        Err(()) => {
            let _ = file.unlock();
            Err(())
        }
    }
}

/// `drawdbShareSave($h, $doc)`.
fn save(mut locked: Locked, doc: &Value) {
    let _ = locked.file.set_len(0);
    let _ = locked.file.seek(SeekFrom::Start(0));
    let _ = locked.file.write_all(&phpjson::encode(doc, phpjson::UNICODE_SLASHES));
    let _ = locked.file.flush();
    let _ = locked.file.unlock();
}

fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `(int)$_GET[$name]` with its default; `None` where PHP's integer arithmetic on it is not reproduced.
fn int_param(get: &std::collections::HashMap<String, Vec<u8>>, name: &str, default: i64) -> Option<i64> {
    let Some(raw) = get.get(name) else { return Some(default) };
    let s = String::from_utf8_lossy(raw).into_owned();
    let n = php_intval(&Value::String(s));
    (n.abs() < 1_000_000_000_000_000).then_some(n)
}

/// `trim(substr($uri, strlen(PREFIX)), '/')`, exploded on `/`.
fn parts(path: &str) -> Vec<String> {
    let rest = path[PREFIX.len()..].trim_matches('/');
    if rest.is_empty() { Vec::new() } else { rest.split('/').map(str::to_string).collect() }
}

fn versions_of<'a>(doc: &'a Value, file: &str) -> Vec<&'a Value> {
    doc["files"].get(file).and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default()
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) || env::shared_kv_enabled() {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    let parts = parts(&ctx.path);
    let method = ctx.method.as_str().to_string();
    // What only PHP answers, decided before anything is counted or written.
    if let Some(path) = parts.first().and_then(|id| peek_path(ctx, id)) {
        if path.is_file() {
            let raw = std::fs::read(&path).unwrap_or_default();
            if parse_doc(&raw).is_err() {
                return Step::Php;
            }
        }
    }
    if method == "GET" && parts.len() == 3 && (int_param(&get, "limit", 10).is_none() || int_param(&get, "cursor", 0).is_none()) {
        return Step::Php;
    }
    let body: Option<Value> = if method == "POST" || method == "PATCH" {
        match phpjson::decode(&ctx.body) {
            Ok(v) => v.filter(|v| v.is_object() || v.is_array()),
            Err(_) => return Step::Php,
        }
    } else {
        Some(json!({}))
    };
    step!(api_php::preamble(state, ctx).await);
    let reply = answer(ctx, &method, &parts, body, &get);
    let reply = step!(reply);
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}

fn answer(ctx: &mut Ctx, method: &str, parts: &[String], body: Option<Value>, get: &std::collections::HashMap<String, Vec<u8>>) -> Step<Reply> {
    if method != "GET" {
        if !auth::origin_allowed(ctx) {
            return Step::Go(json(ctx, &json!({"ok": false, "error": "Se requiere una solicitud del mismo origen."}), 403));
        }
        let limit = step!(security::rate_allow_sliding(ctx, "drawdb_share_write", 60, 60, None));
        if !limit.allowed {
            return Step::Go(json(ctx, &json!({"ok": false, "error": "Demasiadas operaciones seguidas. Espera un minuto."}), 429));
        }
    }
    let Some(body) = body else {
        return Step::Go(json(ctx, &json!({"ok": false, "error": "JSON no válido"}), 400));
    };
    let field = |k: &str| match &body {
        Value::Object(m) => m.get(k),
        Value::Array(a) => k.parse::<usize>().ok().and_then(|i| a.get(i)),
        _ => None,
    };
    let now = auth::now();
    let stamp = chrono::DateTime::from_timestamp(now, 0).map(|d| d.format("%Y-%m-%dT%H:%M:%SZ").to_string()).unwrap_or_default();

    if method == "POST" && parts.is_empty() {
        let file = file_name(field("filename"));
        let content = field("content").and_then(Value::as_str);
        let (Some(file), Some(content)) = (file, content.filter(|c| !c.is_empty() && c.len() <= MAX_CONTENT)) else {
            return Step::Go(json(ctx, &json!({"ok": false, "error": "Contenido no válido"}), 422));
        };
        let id = random_hex(16);
        let doc = json!({"created": stamp, "files": {file: [{"version": random_hex(10), "committed_at": stamp, "content": content}]}});
        let path = share_path(ctx, &id).expect("a valid id");
        if let Ok(mut f) = OpenOptions::new().write(true).create(true).truncate(false).open(&path) {
            let _ = f.lock();
            let _ = f.set_len(0);
            let _ = f.write_all(&phpjson::encode(&doc, phpjson::UNICODE_SLASHES));
            let _ = f.unlock();
        }
        chmod(&path, 0o600);
        return Step::Go(json(ctx, &json!({"data": {"id": id}}), 201));
    }
    let id = parts.first().cloned().unwrap_or_default();
    let Some(path) = share_path(ctx, &id) else {
        return Step::Go(json(ctx, &json!({"ok": false, "error": "No encontrado"}), 404));
    };

    if method == "PATCH" && parts.len() == 1 {
        let locked = open_locked(&path, true).ok().flatten();
        let Some(mut locked) = locked.filter(|l| l.doc.is_some()) else {
            return Step::Go(json(ctx, &json!({"ok": false, "error": "No encontrado"}), 404));
        };
        let mut doc = locked.doc.take().expect("checked");
        let Some(file) = file_name(field("filename")) else {
            let _ = locked.file.unlock();
            return Step::Go(json(ctx, &json!({"ok": false, "error": "Archivo no válido"}), 422));
        };
        if let Some(content) = field("content").filter(|c| !c.is_null()) {
            let Some(content) = content.as_str().filter(|c| c.len() <= MAX_CONTENT) else {
                let _ = locked.file.unlock();
                return Step::Go(json(ctx, &json!({"ok": false, "error": "Contenido no válido"}), 422));
            };
            let files = files_object(&mut doc);
            let entry = files.entry(file.to_string()).or_insert_with(|| Value::Array(Vec::new()));
            let list = entry.as_array_mut().expect("checked shape");
            list.push(json!({"version": random_hex(10), "committed_at": stamp, "content": content}));
            if list.len() > MAX_VERSIONS {
                let cut = list.len() - MAX_VERSIONS;
                list.drain(..cut);
            }
            save(locked, &doc);
            return Step::Go(json(ctx, &json!({"deleted": false}), 200));
        }
        let files = files_object(&mut doc);
        files.shift_remove(file);
        if files.is_empty() {
            let _ = locked.file.unlock();
            drop(locked);
            let _ = std::fs::remove_file(&path);
            return Step::Go(json(ctx, &json!({"deleted": true}), 200));
        }
        save(locked, &doc);
        return Step::Go(json(ctx, &json!({"deleted": false}), 200));
    }
    if method == "DELETE" && parts.len() == 1 {
        let _ = std::fs::remove_file(&path);
        return Step::Go(json(ctx, &json!({"ok": true}), 200));
    }
    if method != "GET" {
        ctx.out.header("Allow", "GET, POST, PATCH, DELETE");
        return Step::Go(json(ctx, &json!({"ok": false, "error": "Método no permitido"}), 405));
    }

    let doc = open_locked(&path, false).ok().flatten().and_then(|l| {
        let _ = l.file.unlock();
        l.doc
    });
    let Some(doc) = doc else {
        return Step::Go(json(ctx, &json!({"ok": false, "error": "No encontrado"}), 404));
    };
    let files: Vec<(String, Vec<Value>)> = doc["files"].as_object().map(|m| m.iter().map(|(k, v)| (k.clone(), v.as_array().cloned().unwrap_or_default())).collect()).unwrap_or_default();
    if parts.len() == 1 {
        let mut out = Map::new();
        for (name, versions) in &files {
            if let Some(last) = versions.last() {
                out.insert(name.clone(), json!({"content": last["content"]}));
            }
        }
        return Step::Go(json(ctx, &json!({"data": {"id": id, "files": out}}), 200));
    }
    if parts.len() == 2 && parts[1].len() == 20 && parts[1].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        for (name, versions) in &files {
            if let Some(v) = versions.iter().find(|v| v["version"].as_str() == Some(parts[1].as_str())) {
                return Step::Go(json(ctx, &json!({"data": {"files": {name.clone(): {"content": v["content"]}}}}), 200));
            }
        }
        return Step::Go(json(ctx, &json!({"ok": false, "error": "Versión no encontrada"}), 404));
    }
    if parts.len() == 3 && parts[1] == "file-versions" {
        if let Some(file) = file_name(Some(&Value::String(parts[2].clone()))) {
            let all: Vec<&Value> = versions_of(&doc, file).into_iter().rev().collect();
            let limit = int_param(get, "limit", 10).unwrap_or(10).clamp(1, 50);
            let offset = int_param(get, "cursor", 0).unwrap_or(0).max(0);
            let page: Vec<Value> = all.iter().skip(offset as usize).take(limit as usize).map(|v| json!({"version": v["version"], "committed_at": v["committed_at"]})).collect();
            let has = offset + limit < all.len() as i64;
            let cursor = if has { Value::String((offset + limit).to_string()) } else { Value::Null };
            return Step::Go(json(ctx, &json!({"data": page, "pagination": {"hasMore": has, "cursor": cursor}}), 200));
        }
    }
    if parts.len() == 6 && parts[1] == "file" && parts[3] == "compare" {
        if let Some(file) = file_name(Some(&Value::String(parts[2].clone()))) {
            let versions = versions_of(&doc, file);
            let find = |version: &str| versions.iter().find(|v| v["version"].as_str() == Some(version)).map(|v| v["content"].clone());
            let a = find(&parts[4]);
            let b = if parts[5] == "null" { None } else { find(&parts[5]) };
            let Some(a) = a else {
                return Step::Go(json(ctx, &json!({"ok": false, "error": "Versión no encontrada"}), 404));
            };
            return Step::Go(json(ctx, &json!({"data": {"contentA": a, "contentB": b}}), 200));
        }
    }
    Step::Go(json(ctx, &json!({"ok": false, "error": "Ruta no encontrada"}), 404))
}

/// `$doc['files']` as a map (an empty list decoded from `[]` becomes an empty map, as PHP has one array type).
fn files_object(doc: &mut Value) -> &mut Map<String, Value> {
    if !doc["files"].is_object() {
        doc["files"] = Value::Object(Map::new());
    }
    doc["files"].as_object_mut().expect("just set")
}
