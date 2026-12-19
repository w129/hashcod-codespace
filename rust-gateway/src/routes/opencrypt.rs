//! `/api/opencrypt*` (opencrypt-gen.php, `ocgHandleApi`, reached from api.php): the OpenCriptG uniqueness ledger.
//! `GET /api/opencrypt` and `/api/opencrypt/status` read `data_storage/opencrypt/unique_codes.json`; `POST
//! /api/opencrypt/claim` and `/register` record up to 40 codes by SHA-256 fingerprint, rejecting duplicates, and save
//! the ledger (temporary file, then rename); each accepted code is then synced through `supabaseSyncOpencryptCode`,
//! which with Supabase not configured only logs the activity locally (`core::supabase_local`). Anything else under the
//! prefix answers 404. Every answer is pretty JSON through `ob_gzhandler`, after `core::api_php::preamble`.
//!
//! PHP answers: the shared store (PostgreSQL) enabled, Supabase configured, an accepted code with a session token to
//! validate (the activity log's account key), a form or multipart body, values PHP would cast with warnings (arrays,
//! floats), a label cut inside a UTF-8 character, a ledger PHP decodes differently.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{env, gates, phpjson, router_steps, supabase_cfg, supabase_local, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    path.starts_with("/api/opencrypt").then_some(Route { handler: handle, max_body: 2 << 20 })
}

/// router.php's steps are run by the handler itself (`routes::self_prelude`).
pub fn self_prelude(path: &str) -> bool {
    path.starts_with("/api/opencrypt")
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn now_c() -> String {
    router_steps::gmdate_c(crate::core::auth::now()).unwrap_or_default()
}

fn ledger_path(ctx: &Ctx) -> std::path::PathBuf {
    ctx.env.app_dir.join("data_storage/opencrypt/unique_codes.json")
}

fn empty_ledger() -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("version".into(), json!(1));
    m.insert("count".into(), json!(0));
    m.insert("hashes".into(), json!([]));
    m.insert("updated_at".into(), json!(now_c()));
    m
}

/// `ocgLoadLedger()` (the directory is made by the caller first). `Err` where PHP's decoding may differ.
fn load_ledger(ctx: &Ctx) -> Result<Map<String, Value>, ()> {
    let path = ledger_path(ctx);
    if !path.is_file() {
        return Ok(empty_ledger());
    }
    let raw = std::fs::read(&path).unwrap_or_default();
    let mut data = match phpjson::decode(&raw).map_err(|_| ())? {
        Some(Value::Object(m)) => m,
        Some(Value::Array(a)) => a.into_iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        _ => return Ok(empty_ledger()),
    };
    if !data.get("hashes").is_some_and(phpjson::is_array) {
        data.insert("hashes".into(), json!([]));
    }
    Ok(data)
}

/// The ledger's `hashes` as a PHP array with string keys.
fn hashes_map(ledger: &Map<String, Value>) -> Map<String, Value> {
    match ledger.get("hashes") {
        Some(Value::Object(m)) => m.clone(),
        Some(Value::Array(a)) => a.iter().cloned().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        _ => Map::new(),
    }
}

/// `(string)$v` for the item fields; `Err` for arrays and floats (warnings or `precision` formatting).
fn str_of(v: &Value) -> Result<String, ()> {
    match v {
        Value::Array(_) | Value::Object(_) => Err(()),
        other => phpjson::strval(Some(other)).map_err(|_| ()),
    }
}

/// `isset($item[$k])`.
fn isset<'a>(item: &'a Value, k: &str) -> Option<&'a Value> {
    phpjson::get(item, k)
}

enum Claim {
    Error(&'static str),
    Done { accepted: Vec<Value>, rejected: Vec<Value>, ledger: Map<String, Value>, hashes: Map<String, Value> },
}

/// `ocgClaimCodes($items)` up to saving: the outcome, computed without side effects. `Err` hands the request to PHP.
fn claim(ctx: &Ctx, items: &Value) -> Result<Claim, ()> {
    if !phpjson::is_array(items) || phpjson::count(items) == 0 {
        return Ok(Claim::Error("Lista de códigos vacía"));
    }
    if phpjson::count(items) > 40 {
        return Ok(Claim::Error("Máximo 40 códigos por solicitud"));
    }
    let ledger = load_ledger(ctx)?;
    let mut hashes = hashes_map(&ledger);
    let (mut accepted, mut rejected) = (Vec::new(), Vec::new());
    let mut seen = std::collections::HashSet::new();
    for item in phpjson::values(items) {
        if !phpjson::is_array(item) {
            continue;
        }
        let code = match isset(item, "code") { Some(v) => str_of(v)?, None => String::new() };
        let type_id: String = match isset(item, "type_id") {
            Some(v) => str_of(v)?.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect(),
            None => String::new(),
        };
        let label = match isset(item, "label") {
            Some(v) => {
                let s = str_of(v)?;
                let cut = &s.as_bytes()[..s.len().min(200)];
                String::from_utf8(cut.to_vec()).map_err(|_| ())?
            }
            None => String::new(),
        };
        if code.is_empty() || code.len() > 20000 {
            rejected.push(json!({"type_id": type_id, "reason": "invalid_code"}));
            continue;
        }
        let fp = supabase_local::sha256_hex(code.as_bytes());
        if seen.contains(&fp) || hashes.get(&fp).is_some_and(|v| !v.is_null()) {
            rejected.push(json!({"type_id": type_id, "fingerprint": fp, "reason": "duplicate"}));
            continue;
        }
        seen.insert(fp.clone());
        hashes.insert(fp.clone(), json!({"type_id": type_id, "label": label, "at": now_c(), "len": code.len()}));
        accepted.push(json!({"type_id": type_id, "label": label, "code": code, "fingerprint": fp}));
    }
    Ok(Claim::Done { accepted, rejected, ledger, hashes })
}

/// `ocgSaveLedger($data)`.
fn save_ledger(ctx: &Ctx, mut ledger: Map<String, Value>, hashes: Map<String, Value>) -> bool {
    let count = hashes.len();
    ledger.insert("hashes".into(), Value::Object(hashes));
    ledger.insert("version".into(), json!(1));
    ledger.insert("count".into(), json!(count));
    ledger.insert("updated_at".into(), json!(now_c()));
    let path = ledger_path(ctx);
    let tmp = path.with_file_name(format!("unique_codes.json.tmp.{}", std::process::id()));
    let json = phpjson::encode(&Value::Object(ledger), phpjson::UNICODE);
    std::fs::write(&tmp, json).is_ok() && std::fs::rename(&tmp, &path).is_ok()
}

fn content_type(ctx: &Ctx) -> String {
    ctx.header("content-type").unwrap_or_default().to_ascii_lowercase()
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method == hyper::Method::HEAD {
        return Step::Php; // PHP's built-in server answers HEAD itself (headers, no body)
    }
    step!(gates::router_prelude_gates_only(state, ctx).await);
    if api_php::needs_php(ctx) || env::shared_kv_enabled() {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    let path = ctx.path.clone();
    let method = ctx.method.as_str().to_string();
    let status_route = (path == "/api/opencrypt" || path == "/api/opencrypt/status") && method == "GET";
    let claim_route = (path == "/api/opencrypt/claim" || path == "/api/opencrypt/register") && method == "POST";

    // Everything decided before the preamble counts anything.
    let mut status_payload = None;
    let mut outcome = None;
    if status_route {
        let ledger = match load_ledger(ctx) { Ok(l) => l, Err(()) => return Step::Php };
        let count = match ledger.get("count").filter(|v| !v.is_null()) {
            Some(v) => match v {
                Value::Array(_) | Value::Object(_) => phpjson::count(v).min(1) as i64,
                _ => match phpjson::intval(Some(v)) { Ok(n) => n, Err(_) => return Step::Php },
            },
            None => hashes_map(&ledger).len() as i64,
        };
        let updated = ledger.get("updated_at").cloned().unwrap_or(Value::Null);
        status_payload = Some(json!({
            "ok": true, "inventory_types": 10100, "ledger_count": count, "updated_at": updated,
            "catalog_url": "/opencryptg/data/catalog.js", "generators_url": "/opencryptg/data/generators.js",
        }));
    } else if claim_route {
        let ct = content_type(ctx);
        if ct.starts_with("multipart/form-data") || ct.starts_with("application/x-www-form-urlencoded") {
            return Step::Php;
        }
        let raw = match phpjson::decode(&ctx.body) { Ok(v) => v, Err(_) => return Step::Php };
        let raw = raw.filter(|v| !phpjson::empty(Some(v))).unwrap_or_else(|| json!([]));
        let items = phpjson::get(&raw, "codes").or_else(|| phpjson::get(&raw, "items")).cloned().unwrap_or_else(|| json!([]));
        let c = match claim(ctx, &items) { Ok(c) => c, Err(()) => return Step::Php };
        if let Claim::Done { accepted, .. } = &c {
            if !accepted.is_empty() {
                if step!(supabase_cfg::configured(&ctx.env)) || api_php::session_lookup_needed(&api_php::session_token(ctx, &get)) {
                    return Step::Php;
                }
            }
        }
        outcome = Some(c);
    }
    let acct = match &outcome {
        Some(Claim::Done { accepted, .. }) if !accepted.is_empty() => Some(step!(supabase_local::current_account_key(ctx, &get, None))),
        _ => None,
    };

    step!(api_php::preamble(state, ctx).await);
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    let (status, payload) = if let Some(p) = status_payload {
        make_dir(ctx);
        (200, p)
    } else if let Some(c) = outcome {
        match c {
            Claim::Error(e) => (400, json!({"ok": false, "error": e})),
            Claim::Done { accepted, rejected, ledger, hashes } => {
                make_dir(ctx);
                let count = hashes.len();
                if !accepted.is_empty() && !save_ledger(ctx, ledger, hashes) {
                    (400, json!({"ok": false, "error": "No se pudo persistir el ledger de unicidad"}))
                } else {
                    if let Some(acct) = &acct {
                        for acc in &accepted {
                            let code = acc["code"].as_str().unwrap_or("");
                            let code = env::php_trim(code).to_ascii_uppercase();
                            if code.is_empty() {
                                continue;
                            }
                            step!(supabase_local::log_activity(ctx, acct, "OPENCRYPT_CODE_SYNC", code.as_bytes(), acc.clone(), "ok"));
                        }
                    }
                    (200, json!({"ok": true, "accepted": accepted, "rejected": rejected, "ledger_count": count}))
                }
            }
        }
    } else {
        (404, json!({"ok": false, "error": "Unknown OpenCriptG endpoint"}))
    };
    let body = api_php::encode_pretty(&payload, phpjson::UNICODE);
    let reply = api_php::json_reply(ctx, status, body);
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}

/// `ocgStorageDir()`: `mkdir(…, 0777, true)` when missing.
fn make_dir(ctx: &Ctx) {
    api_php::ensure_dir(&ctx.env.app_dir.join("data_storage/opencrypt"));
}
