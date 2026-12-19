//! The share gateway of api.php: `POST /api/gateway/send` and `/api/gateway/share` (a repository or platform content
//! packed as a zip under an `ABCD-EFGH` code), `GET|POST /api/gateway/claim` (redeem a code) and
//! `GET /api/gateway/download/<code or transfer id>` (the zip). With Supabase not configured the codes live in
//! `data_storage/gateway/codes.json` and `transfers.json` (pretty JSON under `LOCK_EX`) and the zips in
//! `data_storage/gateway/packs/`. Through `ob_gzhandler`, after `core::api_php::preamble`.
//!
//! - send/share: Rust answers the rate-limit refusal (`gateway_send`, 20 a minute) and the 401 of a request without an
//!   account session to validate (`upload::refuse_unsigned`); packing needs an account, so PHP answers the rest.
//! - claim: the invalid-code and not-found 404s, and a found code (marked claimed, `claim_count` + 1, written to both
//!   indexes, the claim logged locally with `core::supabase_local`).
//! - download: the 404s, and the zip itself (`Content-Length` set, so never compressed) after the activity log and
//!   `raasDebtNoDownload()`.
//!
//! PHP answers: Supabase configured (codes and zips come from Storage), a session token to validate (the activity log's
//! account key), a form or multipart claim (`$_POST`), codes or stored entries PHP would cast with warnings or type
//! errors (arrays, floats, non-array entries, a message without a repository name), numeric ids PHP would renumber, a
//! file name not safe for a header, zips over 64 MiB, and array syntax in the query.

use std::collections::HashMap;
use std::path::PathBuf;

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{gates, phpjson, raas_debt, router_steps, supabase_cfg, supabase_local, Ctx, Reply, Step};
use crate::{step, State};

const DOWNLOAD: &str = "/api/gateway/download/";

fn ours(path: &str) -> bool {
    matches!(path, "/api/gateway/send" | "/api/gateway/share" | "/api/gateway/claim") || (path.starts_with(DOWNLOAD) && path.len() > DOWNLOAD.len())
}

pub fn route_for(path: &str) -> Option<Route> {
    ours(path).then_some(Route { handler: handle, max_body: 1 << 20 })
}

/// router.php's steps are run by the handler itself (`routes::self_prelude`).
pub fn self_prelude(path: &str) -> bool {
    ours(path)
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

struct NeedsPhp;
type R<T> = Result<T, NeedsPhp>;

fn now_c() -> String {
    router_steps::gmdate_c(crate::core::auth::now()).unwrap_or_default()
}

fn base(ctx: &Ctx) -> PathBuf {
    ctx.env.app_dir.join("data_storage/gateway")
}

/// `gatewayDirs()`: makes `gateway/` and `gateway/packs/` (0777) when missing.
fn make_dirs(ctx: &Ctx) {
    api_php::ensure_dir(&base(ctx));
    api_php::ensure_dir(&base(ctx).join("packs"));
}

/// `gatewayReadJson($path)`: the decoded array, or an empty one.
fn read_json(path: &std::path::Path) -> R<Map<String, Value>> {
    let Ok(raw) = std::fs::read(path) else { return Ok(Map::new()) };
    if raw.is_empty() {
        return Ok(Map::new());
    }
    Ok(match phpjson::decode(&raw).map_err(|_| NeedsPhp)? {
        Some(Value::Object(m)) => m,
        Some(Value::Array(a)) => a.into_iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        _ => Map::new(),
    })
}

/// `gatewayWriteJson($path, $data)`.
fn write_json(path: &std::path::Path, data: &Map<String, Value>) {
    supabase_local::put_locked(path, &api_php::encode_pretty(&Value::Object(data.clone()), phpjson::UNICODE));
}

/// `gatewayNormalizeCode((string)$code)`: the letters, upper-cased, as `XXXX-XXXX` when there are exactly eight.
fn normalize(code: &[u8]) -> String {
    let letters: Vec<u8> = code.iter().filter(|b| b.is_ascii_alphabetic()).map(|b| b.to_ascii_uppercase()).collect();
    if letters.len() != 8 {
        return String::new();
    }
    let s = String::from_utf8(letters).unwrap_or_default();
    format!("{}-{}", &s[..4], &s[4..])
}

/// `(string)$v` of a decoded value; arrays (a warning) and floats go to PHP.
fn str_of(v: &Value) -> R<String> {
    match v {
        Value::Array(_) | Value::Object(_) => Err(NeedsPhp),
        v => phpjson::strval(Some(v)).map_err(|_| NeedsPhp),
    }
}

/// A PHP array key PHP would turn into an integer (stored maps would be renumbered or merged in ways not reproduced).
fn int_like(k: &str) -> bool {
    k == "0" || (!k.is_empty() && !k.starts_with('0') && k.len() < 19 && k.bytes().all(|b| b.is_ascii_digit()))
}

/// A value used as an array key in `isset($arr[$v])`: strings and integers.
fn key_of(v: &Value) -> R<String> {
    match v {
        Value::String(s) => Ok(s.clone()),
        Value::Number(n) => n.as_i64().map(|i| i.to_string()).ok_or(NeedsPhp),
        Value::Bool(b) => Ok(if *b { "1" } else { "0" }.into()),
        _ => Err(NeedsPhp),
    }
}

/// `gatewayFindByCode($code)` with Supabase not configured (the directories are made by the caller).
fn find_by_code(ctx: &Ctx, raw: &[u8]) -> R<Option<Value>> {
    let code = normalize(raw);
    if code.is_empty() {
        return Ok(None);
    }
    let codes = read_json(&base(ctx).join("codes.json"))?;
    let transfers = read_json(&base(ctx).join("transfers.json"))?;
    let transfer_id = codes.get(&code).and_then(|c| match c {
        Value::Object(_) | Value::Array(_) => phpjson::get(c, "transfer_id").cloned(),
        _ => None,
    });
    if let Some(tid) = transfer_id.filter(|t| !phpjson::empty(Some(t))) {
        if let Some(item) = transfers.get(&key_of(&tid)?).filter(|v| !v.is_null()) {
            return Ok(Some(item.clone()));
        }
    }
    for item in transfers.values() {
        let c = match item {
            Value::Object(_) | Value::Array(_) => phpjson::get(item, "code").cloned(),
            _ => None,
        };
        if c == Some(Value::String(code.clone())) {
            return Ok(Some(item.clone()));
        }
    }
    Ok(None)
}

/// `gatewayCacheShareLocal($item)` up to the write: `None` when PHP writes nothing.
fn cache_plan(item: &Map<String, Value>) -> R<Option<(String, String, Value)>> {
    let code = match item.get("code").filter(|v| !v.is_null()) { None => String::new(), Some(Value::String(s)) => s.clone(), Some(_) => return Err(NeedsPhp) };
    let id = match item.get("id").filter(|v| !v.is_null()) { None => String::new(), Some(Value::String(s)) => s.clone(), Some(_) => return Err(NeedsPhp) };
    if code.is_empty() || id.is_empty() {
        return Ok(None);
    }
    if int_like(&code) || int_like(&id) {
        return Err(NeedsPhp);
    }
    let or = |k: &str, d: Value| item.get(k).filter(|v| !v.is_null()).cloned().unwrap_or(d);
    let entry = json!({"code": code, "transfer_id": id, "status": or("status", json!("ready")), "created_at": or("created_at", json!(now_c()))});
    Ok(Some((code, id, entry)))
}

fn cache_write(ctx: &Ctx, item: &Map<String, Value>, plan: (String, String, Value)) -> R<()> {
    let (code, id, entry) = plan;
    let mut transfers = read_json(&base(ctx).join("transfers.json"))?;
    let mut codes = read_json(&base(ctx).join("codes.json"))?;
    transfers.insert(id, Value::Object(item.clone()));
    codes.insert(code, entry);
    write_json(&base(ctx).join("transfers.json"), &transfers);
    write_json(&base(ctx).join("codes.json"), &codes);
    Ok(())
}

/// The code a claim names: `$inputData['code'] ?? $_POST['code'] ?? $_GET['code'] ?? ''`, kept as PHP holds it.
fn claim_input(ctx: &Ctx, get: &HashMap<String, Vec<u8>>) -> R<Value> {
    if ctx.method == hyper::Method::POST {
        let data = phpjson::decode(&ctx.body).map_err(|_| NeedsPhp)?;
        let data = data.filter(|v| !phpjson::empty(Some(v))).unwrap_or_else(|| json!([]));
        if let Some(c) = phpjson::get(&data, "code") {
            return Ok(c.clone());
        }
    }
    Ok(match get.get("code") {
        Some(c) => Value::String(String::from_utf8(c.clone()).map_err(|_| NeedsPhp)?),
        None => json!(""),
    })
}

enum Claim {
    Invalid,
    Missing,
    Found { code: String, item: Map<String, Value>, cache: Option<(String, String, Value)>, message: String },
}

fn plan_claim(ctx: &Ctx, raw: &Value) -> R<Claim> {
    let raw_s = str_of(raw)?;
    let code = normalize(raw_s.as_bytes());
    if code.is_empty() {
        return Ok(Claim::Invalid);
    }
    let Some(item) = find_by_code(ctx, code.as_bytes())? else { return Ok(Claim::Missing) };
    let Value::Object(mut item) = item else { return Err(NeedsPhp) };
    item.insert("claimed_at".into(), json!(now_c()));
    let count = match item.get("claim_count").filter(|v| !v.is_null()) {
        None => 0,
        Some(Value::Array(_) | Value::Object(_)) => return Err(NeedsPhp),
        Some(v) => phpjson::intval(Some(v)).map_err(|_| NeedsPhp)?,
    };
    item.insert("claim_count".into(), json!(count + 1));
    item.insert("status".into(), json!("claimed"));
    let cache = cache_plan(&item)?;
    let name = match item.get("user_repo").filter(|v| !v.is_null()).or_else(|| item.get("repo_name").filter(|v| !v.is_null())) {
        Some(v) => str_of(v)?,
        None => return Err(NeedsPhp), // "Undefined array key" warning
    };
    let message = format!("Código válido. Descarga el paquete de {name}.");
    Ok(Claim::Found { code, item, cache, message })
}

/// `rawurldecode()` on bytes.
fn raw_url_decode(s: &str) -> Vec<u8> {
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
    out
}

fn header_safe(v: &str) -> bool {
    v.bytes().all(|b| (0x20..0x7f).contains(&b))
}

enum Download {
    Missing,
    NoZip,
    Send { key: Vec<u8>, path: PathBuf, filename: String, size: u64 },
}

fn plan_download(ctx: &Ctx) -> R<Download> {
    let key = raw_url_decode(&ctx.path[DOWNLOAD.len()..]);
    let transfers = read_json(&base(ctx).join("transfers.json"))?;
    let mut item = std::str::from_utf8(&key).ok().and_then(|k| transfers.get(k)).filter(|v| !v.is_null()).cloned();
    if item.is_none() {
        item = find_by_code(ctx, &key)?;
    }
    let Some(item) = item.filter(|v| !phpjson::empty(Some(v))) else { return Ok(Download::Missing) };
    let Value::Object(item) = item else { return Err(NeedsPhp) };
    let zip_name = match item.get("zip_name").filter(|v| !v.is_null()) { None => String::new(), Some(Value::String(s)) => s.clone(), Some(_) => return Err(NeedsPhp) };
    if zip_name.contains('\0') {
        return Err(NeedsPhp);
    }
    let path = base(ctx).join("packs").join(&zip_name);
    let path = if zip_name.is_empty() { base(ctx).join("packs/") } else { path };
    if !path.is_file() {
        return Ok(Download::NoZip);
    }
    let filename = match item.get("repo_name").filter(|v| !v.is_null()) { None => "repo".to_string(), Some(Value::String(s)) => s.clone(), Some(_) => return Err(NeedsPhp) };
    let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    if !header_safe(&filename) || size > 64 << 20 {
        return Err(NeedsPhp);
    }
    Ok(Download::Send { key, path, filename, size })
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method == hyper::Method::HEAD {
        return Step::Php; // PHP's built-in server answers HEAD itself (headers, no body)
    }
    let path = ctx.path.clone();
    let method = ctx.method.clone();
    if path == "/api/gateway/send" || path == "/api/gateway/share" {
        if method != hyper::Method::POST {
            return Step::Php;
        }
        return super::upload::refuse_unsigned(state, ctx, "gateway_send", 20).await;
    }
    let claim = path == "/api/gateway/claim";
    if (claim && method != hyper::Method::POST && method != hyper::Method::GET) || (!claim && method != hyper::Method::GET) {
        return Step::Php;
    }
    step!(gates::router_prelude_gates_only(state, ctx).await);
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    if step!(supabase_cfg::configured(&ctx.env)) || api_php::session_lookup_needed(&api_php::session_token(ctx, &get)) {
        return Step::Php;
    }
    let ct = ctx.header("content-type").unwrap_or_default().to_ascii_lowercase();
    if method == hyper::Method::POST && (ct.starts_with("multipart/form-data") || ct.starts_with("application/x-www-form-urlencoded")) {
        return Step::Php;
    }

    if claim {
        let Ok(raw) = claim_input(ctx, &get) else { return Step::Php };
        let Ok(plan) = plan_claim(ctx, &raw) else { return Step::Php };
        let acct = match &plan {
            Claim::Found { .. } => Some(step!(supabase_local::current_account_key(ctx, &get, None))),
            _ => None,
        };
        step!(api_php::preamble(state, ctx).await);
        ctx.out.header("Content-Type", "application/json; charset=utf-8");
        let (status, payload) = match plan {
            Claim::Invalid => (404, json!({"ok": false, "error": "Código inválido. Usa el formato ABCD-EFGH."})),
            Claim::Missing => {
                make_dirs(ctx);
                (404, json!({"ok": false, "error": "Código no encontrado o expirado."}))
            }
            Claim::Found { code, item, cache, message } => {
                make_dirs(ctx);
                if let Some(c) = cache {
                    if cache_write(ctx, &item, c).is_err() {
                        return Step::Php; // not reached: the files were read the same way when planning
                    }
                }
                let download = item.get("download_url").filter(|v| !v.is_null()).cloned().unwrap_or_else(|| json!(format!("/api/gateway/download/{}", crate::core::auth::raw_url_encode(&code))));
                let target = phpjson::strval(Some(&raw)).unwrap_or_default();
                step!(supabase_local::log_activity(ctx, acct.as_deref().unwrap_or(""), "GATEWAY_CLAIM", target.as_bytes(), json!({"code": raw}), "ok"));
                (200, json!({
                    "ok": true, "type": "GATEWAY_CLAIM_RESULT", "code": code, "transfer": Value::Object(item),
                    "platform": {"name": "l8 codespace", "icon": "/favicon.svg?v=3"}, "download_url": download, "message": message,
                }))
            }
        };
        let mut reply = std::mem::take(&mut ctx.out);
        reply.status = status;
        reply.body = api_php::encode_pretty(&payload, phpjson::UNICODE);
        return Step::Go(api_php::finish(ctx, reply, Output::Buffered));
    }

    // Download.
    let Ok(plan) = plan_download(ctx) else { return Step::Php };
    let acct = match &plan {
        Download::Send { .. } => {
            // raasDebtNoDownload() decides after the log is written: make sure it can decide here.
            let mut probe = crate::core::platform_access::probe_copy(ctx);
            if matches!(raas_debt::no_download(&mut probe, None), Step::Php) {
                return Step::Php;
            }
            Some(step!(supabase_local::current_account_key(ctx, &get, None)))
        }
        _ => None,
    };
    step!(api_php::preamble(state, ctx).await);
    make_dirs(ctx);
    let json_404 = |ctx: &mut Ctx, msg: &str| {
        let mut r = std::mem::take(&mut ctx.out);
        r.header("Content-Type", "application/json; charset=utf-8");
        r.status = 404;
        r.body = phpjson::encode(&json!({"ok": false, "error": msg}), phpjson::DEFAULT);
        r
    };
    let reply = match plan {
        Download::Missing => json_404(ctx, "Código o transferencia no encontrada"),
        Download::NoZip => json_404(ctx, "Archivo zip no disponible en Supabase/local"),
        Download::Send { key, path, filename, size } => {
            let key_text = String::from_utf8_lossy(&key).into_owned();
            step!(supabase_local::log_activity(ctx, acct.as_deref().unwrap_or(""), "GATEWAY_DOWNLOAD", &key, json!({"code": key_text, "filename": filename, "size": size}), "ok"));
            match raas_debt::no_download(ctx, None) {
                Step::Go(()) => {}
                Step::Halt(r) => return Step::Go(api_php::finish(ctx, r, Output::Buffered)),
                Step::Php => return Step::Php,
            }
            let body = std::fs::read(&path).unwrap_or_default();
            let mut r = std::mem::take(&mut ctx.out);
            r.header("Content-Type", "application/zip");
            r.header("Content-Disposition", format!("attachment; filename=\"{filename}.zip\""));
            r.header("Content-Length", size.to_string());
            r.body = body;
            r
        }
    };
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
