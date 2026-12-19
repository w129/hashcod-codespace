//! `/api/hashcod-craft` (craft-api.php, reached through api.php): the WordCraft documents of a platform session, in
//! the instance-local files `data_storage/craft/<key>/` (`HASHCOD_CRAFT_DIR` overrides): `index.json`, `<id>.docx`, and
//! the recovery codes under `_codes/`, all written as PHP writes them (temporary file with `LOCK_EX`, `chmod 0600`,
//! `rename`).
//!
//! Guarded by the Hashcod Craft add-on (`accountAddonGuard('craft')`, `platform_access::Visitor::addons_active`). GET
//! lists the documents or answers one `.docx`; POST with JSON runs `delete`, `clear`, `recovery.create` and
//! `recovery.use`. Runs after `core::api_php::preamble` and answers through `ob_gzhandler` (`api_php::finish`; the
//! `.docx` carries its own `Content-Length`, so PHP does not compress it).
//!
//! PHP answers: the multipart save (uploaded files are PHP's), the shared PostgreSQL store (`sharedKvEnabled()`), the
//! add-on, period and session checks where they are PHP's (`Step::Php` from `platform_access`/`auth`), array syntax in
//! the query, a `code` that is a float, and an index whose entries do not have the shape this API writes
//! (`{name, size, updatedAt, autosave, state}` with string/int/int/bool/string): PHP's casts of other shapes are not
//! reproduced. These are decided before anything is counted or written.

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::router_steps::{pcre_dollar_body, php_string};
use crate::core::state_files::{chmod, mkdir_0700};
use crate::core::{auth, env, phpjson, platform_access, security, Ctx, Reply, Step};
use crate::{step, State};

const MAX_DOCS: usize = 25;
const MAX_TOTAL: i64 = 104_857_600;

pub fn route_for(path: &str) -> Option<Route> {
    (path == "/api/hashcod-craft").then_some(Route { handler: handle, max_body: 8193 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn sha256_hex(data: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn craft_root() -> Option<PathBuf> {
    std::env::var("HASHCOD_CRAFT_DIR").ok().filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// `craftDir($key)` (made with 0700 when missing).
fn craft_dir(ctx: &Ctx, key: &str) -> PathBuf {
    let dir = peek_dir(ctx, key);
    mkdir_0700(&dir);
    dir
}

/// The directory without making it (checks made before anything is written).
fn peek_dir(ctx: &Ctx, key: &str) -> PathBuf {
    let root = craft_root().unwrap_or_else(|| ctx.env.app_dir.join("data_storage/craft"));
    let mut p = root.into_os_string();
    p.push("/");
    p.push(key);
    PathBuf::from(p)
}

fn join(dir: &Path, name: &str) -> PathBuf {
    let mut p = dir.as_os_str().to_owned();
    p.push("/");
    p.push(name);
    PathBuf::from(p)
}

/// `craftAtomicWrite($path, $bytes)`.
fn atomic_write(path: &Path, bytes: &[u8]) {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(format!(".{}.tmp", random_hex(4)));
    let tmp = PathBuf::from(tmp);
    if let Ok(mut f) = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(&tmp) {
        let _ = f.lock();
        let _ = f.set_len(0);
        let _ = f.write_all(bytes);
        let _ = f.unlock();
    }
    chmod(&tmp, 0o600);
    let _ = std::fs::rename(&tmp, path);
}

/// `craftValidId($id)`: `^[a-f0-9]{16,32}$` (PCRE's `$` also before one final newline).
fn valid_id(id: &[u8]) -> bool {
    let body = id.strip_suffix(b"\n").unwrap_or(id);
    (16..=32).contains(&body.len()) && body.iter().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
}

/// A decoded index entry has the shape this API writes.
fn entry_ok(d: &Value) -> bool {
    let Some(o) = d.as_object() else { return false };
    o.get("name").is_some_and(Value::is_string)
        && o.get("size").is_some_and(|v| v.as_i64().is_some())
        && o.get("updatedAt").is_some_and(|v| v.as_i64().is_some())
        && o.get("autosave").is_some_and(Value::is_boolean)
        && o.get("state").map_or(true, Value::is_string)
}

/// `craftIndex($key)` as read from `raw`: `Err` where PHP's handling is not reproduced.
fn parse_index(raw: Option<Vec<u8>>) -> Result<Value, ()> {
    let empty = json!({"docs": {}});
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return Ok(empty) };
    let Some(idx) = phpjson::decode(&raw).map_err(|_| ())? else { return Ok(empty) };
    let Some(obj) = idx.as_object() else { return Ok(empty) };
    match obj.get("docs") {
        Some(Value::Object(docs)) => {
            if docs.values().all(entry_ok) {
                Ok(idx)
            } else {
                Err(())
            }
        }
        Some(Value::Array(a)) if a.is_empty() => {
            let mut idx = idx.clone();
            idx["docs"] = json!({});
            Ok(idx)
        }
        Some(Value::Array(_)) => Err(()),
        _ => Ok(empty),
    }
}

fn read_index(ctx: &Ctx, key: &str, make_dir: bool) -> Result<Value, ()> {
    let dir = if make_dir { craft_dir(ctx, key) } else { peek_dir(ctx, key) };
    let f = join(&dir, "index.json");
    parse_index(if f.is_file() { Some(std::fs::read(&f).unwrap_or_default()) } else { None })
}

fn save_index(ctx: &Ctx, key: &str, idx: &Value) {
    let dir = craft_dir(ctx, key);
    atomic_write(&join(&dir, "index.json"), &phpjson::encode(idx, phpjson::UNICODE_SLASHES));
}

fn docs_of(idx: &Value) -> &Map<String, Value> {
    static EMPTY: std::sync::OnceLock<Map<String, Value>> = std::sync::OnceLock::new();
    idx["docs"].as_object().unwrap_or_else(|| EMPTY.get_or_init(Map::new))
}

fn docs_mut(idx: &mut Value) -> &mut Map<String, Value> {
    if !idx["docs"].is_object() {
        idx["docs"] = json!({});
    }
    idx["docs"].as_object_mut().expect("just set")
}

fn used(idx: &Value) -> i64 {
    docs_of(idx).values().map(|d| d["size"].as_i64().unwrap_or(0)).sum()
}

/// `craftDocs($key)`.
fn docs_payload(ctx: &Ctx, key: &str) -> Value {
    let idx = read_index(ctx, key, true).unwrap_or_else(|_| json!({"docs": {}}));
    let mut docs: Vec<Value> = docs_of(&idx)
        .iter()
        .map(|(id, d)| json!({"id": id, "name": d["name"], "size": d["size"], "updatedAt": d["updatedAt"], "autosave": d["autosave"].as_bool().unwrap_or(false)}))
        .collect();
    docs.sort_by(|a, b| b["updatedAt"].as_i64().cmp(&a["updatedAt"].as_i64()));
    let latest = docs.first().map(|d| {
        let id = d["id"].as_str().unwrap_or("");
        let state = docs_of(&idx).get(id).and_then(|e| e.get("state")).and_then(Value::as_str).unwrap_or("");
        json!({"id": d["id"], "name": d["name"], "autosave": d["autosave"], "updatedAt": d["updatedAt"], "state": state})
    });
    json!({"ok": true, "docs": docs, "latest": latest, "usedBytes": used(&idx), "maxBytes": MAX_TOTAL})
}

fn blob_path(ctx: &Ctx, key: &str, id: &str) -> PathBuf {
    join(&craft_dir(ctx, key), &format!("{id}.docx"))
}

/// `craftJson($payload, $code)`.
fn reply(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = phpjson::encode(payload, phpjson::UNICODE_SLASHES);
    r
}

fn err(ctx: &mut Ctx, message: &str, status: u16) -> Reply {
    reply(ctx, &json!({"ok": false, "error": message}), status)
}

/// The JSON action of a POST, as PHP reads it (`file_get_contents(…, 8193)`): `Ok(None)` for "JSON no válido".
fn json_body(ctx: &Ctx) -> Result<Option<Value>, ()> {
    if ctx.body.len() > 8192 {
        return Ok(None);
    }
    Ok(phpjson::decode(&ctx.body).map_err(|_| ())?.filter(|v| v.is_object() || v.is_array()))
}

fn field<'a>(body: &'a Value, k: &str) -> Option<&'a Value> {
    match body {
        Value::Object(m) => m.get(k),
        Value::Array(a) => k.parse::<usize>().ok().and_then(|i| a.get(i)),
        _ => None,
    }
}

/// `strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string)($body['code'] ?? '')))`; `None` for a float.
fn recovery_code(body: &Value) -> Option<String> {
    let raw = php_string(field(body, "code"))?;
    Some(raw.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_ascii_uppercase())
}

/// The key a recovery code points to, as `recovery.use` validates it (`^[a-f0-9]{40}$`); `Err` where PHP's decoding
/// is not reproduced.
fn code_key(ctx: &Ctx, code: &str, make_dir: bool) -> Result<Option<String>, ()> {
    let dir = if make_dir { craft_dir(ctx, "_codes") } else { peek_dir(ctx, "_codes") };
    let f = join(&dir, &format!("{}.json", sha256_hex(code.as_bytes())));
    if !f.is_file() {
        return Ok(None);
    }
    let raw = std::fs::read(&f).unwrap_or_default();
    let Some(info) = phpjson::decode(&raw).map_err(|_| ())? else { return Ok(None) };
    let Some(key) = info.as_object().and_then(|o| o.get("key")).and_then(Value::as_str) else { return Ok(None) };
    let body = pcre_dollar_body(key);
    Ok((body.len() == 40 && body.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))).then(|| key.to_string()))
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) || env::shared_kv_enabled() {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    let method = ctx.method.as_str().to_string();
    let content_type = ctx.header("content-type").unwrap_or_default().to_ascii_lowercase();
    if method == "POST" && content_type.starts_with("multipart/form-data") {
        return Step::Php;
    }
    // accountAddonGuard('craft') and craftKey(), read before anything is counted.
    let visitor = step!(platform_access::Visitor::read(ctx));
    let craft = step!(visitor.addons_active(ctx, auth::now())).contains(&"craft");
    let token = visitor.period.as_ref().and_then(|d| d.get("token")).map(Some).unwrap_or(None);
    let Some(token) = php_string(token) else { return Step::Php };
    let key = (!token.is_empty()).then(|| sha256_hex(format!("hashcod-craft:v1:{token}").as_bytes())[..40].to_string());
    // Shapes PHP's casts would meet (see the module notes).
    let body = if method == "POST" && content_type.starts_with("application/json") {
        match json_body(ctx) {
            Ok(b) => b,
            Err(()) => return Step::Php,
        }
    } else {
        None
    };
    if let Some(key) = &key {
        if read_index(ctx, key, false).is_err() {
            return Step::Php;
        }
        if let Some(b) = &body {
            if field(b, "action").and_then(Value::as_str) == Some("recovery.use") {
                let Some(code) = recovery_code(b) else { return Step::Php };
                if code.len() == 20 {
                    match code_key(ctx, &code, false) {
                        Err(()) => return Step::Php,
                        Ok(Some(src)) if read_index(ctx, &src, false).is_err() => return Step::Php,
                        Ok(_) => {}
                    }
                }
            }
        }
    }
    step!(api_php::preamble(state, ctx).await);
    if !craft {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 403;
        r.header("Content-Type", "application/json; charset=utf-8");
        r.header("Cache-Control", "no-store");
        r.body = crate::seal::php_json_unicode(&json!({"ok": false, "code": "addon_required", "addon": "craft",
            "error": "Hashcod Craft se contrata aparte y aún no está asignado a tu cuenta. Pídelo al asesor por WhatsApp."}));
        return Step::Go(api_php::finish(ctx, r, Output::Buffered));
    }
    let r = step!(answer(ctx, &method, &content_type, key, body, &get));
    Step::Go(api_php::finish(ctx, r, Output::Buffered))
}

fn answer(ctx: &mut Ctx, method: &str, content_type: &str, key: Option<String>, body: Option<Value>, get: &HashMap<String, Vec<u8>>) -> Step<Reply> {
    if method != "GET" && method != "POST" {
        ctx.out.header("Allow", "GET, POST");
        return Step::Go(err(ctx, "Método no permitido.", 405));
    }
    let Some(key) = key else {
        return Step::Go(err(ctx, "Inicia la sesión en la plataforma para guardar en la nube.", 403));
    };
    if method == "GET" {
        let limit = step!(security::rate_allow_sliding(ctx, "craft_read", 240, 60, None));
        if !limit.allowed {
            return Step::Go(err(ctx, "Demasiadas consultas seguidas. Espera un momento.", 429));
        }
        let Some(id) = get.get("id") else {
            let payload = docs_payload(ctx, &key);
            return Step::Go(reply(ctx, &payload, 200));
        };
        if !valid_id(id) {
            return Step::Go(err(ctx, "Documento no válido.", 400));
        }
        let id = String::from_utf8_lossy(id).into_owned();
        let path = blob_path(ctx, &key, &id);
        let Ok(bytes) = std::fs::read(&path).map_err(|_| ()).and_then(|b| if path.is_file() { Ok(b) } else { Err(()) }) else {
            return Step::Go(err(ctx, "No encontrado.", 404));
        };
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 200;
        r.header("Content-Type", "application/octet-stream");
        r.header("Cache-Control", "no-store");
        r.header("X-Content-Type-Options", "nosniff");
        r.header("Content-Length", bytes.len().to_string());
        r.body = bytes;
        return Step::Go(r);
    }
    if !auth::origin_allowed(ctx) {
        return Step::Go(err(ctx, "Se requiere una solicitud del mismo origen.", 403));
    }
    let limit = step!(security::rate_allow_sliding(ctx, "craft_write", 240, 60, None));
    if !limit.allowed {
        return Step::Go(err(ctx, "Demasiados guardados seguidos. Espera un momento.", 429));
    }
    if !content_type.starts_with("application/json") {
        return Step::Go(err(ctx, "Formato no válido.", 415));
    }
    let Some(body) = body else { return Step::Go(err(ctx, "JSON no válido.", 400)) };
    let action = php_string(field(&body, "action")).unwrap_or_default();
    match action.as_str() {
        "delete" => {
            let id = field(&body, "id").and_then(Value::as_str).filter(|i| valid_id(i.as_bytes()));
            let Some(id) = id.map(str::to_string) else { return Step::Go(err(ctx, "Documento no válido.", 422)) };
            let mut idx = read_index(ctx, &key, true).unwrap_or_else(|_| json!({"docs": {}}));
            if docs_of(&idx).contains_key(&id) {
                docs_mut(&mut idx).shift_remove(&id);
                save_index(ctx, &key, &idx);
            }
            let _ = std::fs::remove_file(blob_path(ctx, &key, &id));
            let payload = docs_payload(ctx, &key);
            Step::Go(reply(ctx, &payload, 200))
        }
        "clear" => {
            let idx = read_index(ctx, &key, true).unwrap_or_else(|_| json!({"docs": {}}));
            for id in docs_of(&idx).keys() {
                let _ = std::fs::remove_file(blob_path(ctx, &key, id));
            }
            save_index(ctx, &key, &json!({"docs": []}));
            let payload = docs_payload(ctx, &key);
            Step::Go(reply(ctx, &payload, 200))
        }
        "recovery.create" => {
            const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
            let mut bytes = [0u8; 20];
            getrandom::getrandom(&mut bytes).expect("the OS random source is available");
            let code: String = bytes.iter().map(|b| ALPHABET[(*b & 31) as usize] as char).collect();
            let stored = phpjson::encode(&json!({"key": key, "created": auth::now()}), phpjson::DEFAULT);
            let dir = craft_dir(ctx, "_codes");
            atomic_write(&join(&dir, &format!("{}.json", sha256_hex(code.as_bytes()))), &stored);
            let shown = code.as_bytes().chunks(5).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join("-");
            Step::Go(reply(ctx, &json!({"ok": true, "code": shown}), 200))
        }
        "recovery.use" => {
            let limit = step!(security::rate_allow_sliding(ctx, "craft_recovery", 10, 600, None));
            if !limit.allowed {
                return Step::Go(err(ctx, "Demasiados intentos. Espera unos minutos.", 429));
            }
            let code = recovery_code(&body).unwrap_or_default();
            if code.len() != 20 {
                return Step::Go(err(ctx, "Código no válido.", 422));
            }
            let Ok(Some(src_key)) = code_key(ctx, &code, true) else { return Step::Go(err(ctx, "Código no válido o caducado.", 404)) };
            let src = read_index(ctx, &src_key, true).unwrap_or_else(|_| json!({"docs": {}}));
            let mut dst = read_index(ctx, &key, true).unwrap_or_else(|_| json!({"docs": {}}));
            let mut copied = 0;
            for (id, d) in docs_of(&src).clone() {
                let size = d["size"].as_i64().unwrap_or(0);
                if docs_of(&dst).contains_key(&id) || docs_of(&dst).len() >= MAX_DOCS || used(&dst) + size > MAX_TOTAL {
                    continue;
                }
                let from = blob_path(ctx, &src_key, &id);
                let Ok(bytes) = std::fs::read(&from) else { continue };
                if !from.is_file() {
                    continue;
                }
                let dir = craft_dir(ctx, &key);
                atomic_write(&join(&dir, &format!("{id}.docx")), &bytes);
                docs_mut(&mut dst).insert(id.clone(), d.clone());
                copied += 1;
            }
            save_index(ctx, &key, &dst);
            let mut payload = json!({"ok": true, "copied": copied});
            if let (Some(p), Value::Object(docs)) = (payload.as_object_mut(), docs_payload(ctx, &key)) {
                for (k, v) in docs {
                    p.entry(k).or_insert(v);
                }
            }
            Step::Go(reply(ctx, &payload, 200))
        }
        _ => Step::Go(err(ctx, "Acción no válida.", 400)),
    }
}
