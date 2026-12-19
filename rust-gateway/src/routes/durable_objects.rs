//! `/api/do`, `/api/do/*` (durable-objects.php, `doHandleApi`, reached from api.php): the Durable Objects engine, kept
//! in `data_storage/durable_objects/<namespace>/<id>.json` with Supabase not configured. Rust answers the namespace list,
//! `id-from-name` (SHA-256 of `account:namespace:name`), `new-unique-id`, `fetch` (the generic key-value API: get,
//! list by prefix, put, delete, `/state`, and the "online" answer), `inspect`/`state`, `list`, `alarm/dispatch`, an RPC
//! to a method the actor's class does not have, and the 404 of any other path. Every save rewrites the record (pretty
//! JSON through a temporary file and a rename, `version` + 1) and logs `DO_STATE_SAVE` locally
//! (`core::supabase_local`). The account key (`supabaseCurrentAccountKey()`) is computed for every request.
//!
//! PHP answers: Supabase configured (records sync there), the shared store enabled (`l8usEnabled()`), a session token to
//! validate, a form or multipart POST (`$_POST`), an RPC to a method that exists (PHP calls it with the given
//! arguments), keys and values PHP would cast with warnings or type errors (arrays, floats), records PHP decodes or
//! counts in its own way, and array syntax in the query.

use std::collections::HashMap;

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{env, gates, phpjson, router_steps, supabase_cfg, supabase_local, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    self_prelude(path).then_some(Route { handler: handle, max_body: 2 << 20 })
}

/// router.php's steps are run by the handler itself (`routes::self_prelude`).
pub fn self_prelude(path: &str) -> bool {
    path == "/api/do" || path.starts_with("/api/do/")
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/// Anything PHP would compute differently: the request goes to PHP.
struct NeedsPhp;
type R<T> = Result<T, NeedsPhp>;

fn now_c() -> String {
    router_steps::gmdate_c(crate::core::auth::now()).unwrap_or_default()
}

/// `(string)$v` of a decoded value; arrays (a warning) and floats go to PHP.
fn str_of(v: &Value) -> R<String> {
    match v {
        Value::Array(_) | Value::Object(_) => Err(NeedsPhp),
        v => phpjson::strval(Some(v)).map_err(|_| NeedsPhp),
    }
}

/// `(string)($arr[$k] ?? $default)`.
fn str_or(arr: &Value, k: &str, default: &str) -> R<String> {
    match phpjson::get(arr, k) {
        Some(v) => str_of(v),
        None => Ok(default.to_string()),
    }
}

/// `preg_replace('/[^a-zA-Z0-9_\-]/', '', $ns) ?: 'default'`.
fn clean_ns(ns: &str) -> String {
    let c: String = ns.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
    if c.is_empty() || c == "0" { "default".into() } else { c }
}

/// The file name part of `doObjectPath`: the id's hex digits, or the SHA-256 of the id when it has none.
fn clean_id(id: &str) -> String {
    let c: String = id.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    if c.is_empty() { supabase_local::sha256_hex(id.as_bytes()) } else { c }
}

fn storage_dir(ctx: &Ctx) -> std::path::PathBuf {
    ctx.env.app_dir.join("data_storage/durable_objects")
}

fn object_path(ctx: &Ctx, ns: &str, id: &str) -> std::path::PathBuf {
    storage_dir(ctx).join(clean_ns(ns)).join(format!("{}.json", clean_id(id)))
}

fn id_from_name(acct: &str, ns: &str, name: &str) -> String {
    supabase_local::sha256_hex(format!("{acct}:{ns}:{name}").as_bytes())
}

/// `doResolveActorClass($namespace)`.
fn class_of(ns: &str) -> &'static str {
    let norm: String = ns.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_lowercase();
    match norm.as_str() {
        "room" | "collaboration" => "RoomActor",
        "terminal" | "session" => "TerminalSessionDO",
        "ratelimit" | "ratelimiter" => "RateLimiterDO",
        "counter" | "metrics" => "CounterDO",
        "ledger" | "lock" => "LedgerDO",
        _ => "BaseDurableObject",
    }
}

/// `method_exists($actor, $name)` (case-insensitive, inherited methods included).
fn method_exists(class: &str, name: &str) -> bool {
    let base = ["__construct", "getstoragevalue", "putstoragevalue", "deletestoragevalue", "liststoragekeys", "setalarm", "getalarm", "deletealarm", "persist", "fetch", "alarm"];
    let own: &[&str] = match class {
        "RoomActor" => &["joinuser", "leaveuser", "broadcastmessage", "updatedocumentstate"],
        "TerminalSessionDO" => &["appendoutput", "setenv", "getenv"],
        "RateLimiterDO" => &["consume"],
        "CounterDO" => &["increment", "decrement", "get"],
        "LedgerDO" => &["appendtransaction", "verifychain"],
        _ => &[],
    };
    let n = name.to_ascii_lowercase();
    base.contains(&n.as_str()) || own.contains(&n.as_str())
}

/// A PHP array (decoded JSON object or list) as a map with string keys.
fn as_map(v: &Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m.clone(),
        Value::Array(a) => a.iter().cloned().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        _ => Map::new(),
    }
}

/// One actor: its record and storage, as `BaseDurableObject` holds them.
struct Actor {
    ns: String,
    id: String,
    acct: String,
    record: Map<String, Value>,
    storage: Map<String, Value>,
    class: &'static str,
}

/// `doLoadRecord` (Supabase not configured): the file when it decodes to an array, else a new record.
fn load(ctx: &Ctx, ns: &str, id: &str, acct: &str) -> R<Actor> {
    let path = object_path(ctx, ns, id);
    let mut record = None;
    if path.is_file() {
        let raw = std::fs::read(&path).unwrap_or_default();
        match phpjson::decode(&raw).map_err(|_| NeedsPhp)? {
            Some(v @ (Value::Object(_) | Value::Array(_))) => record = Some(as_map(&v)),
            _ => {}
        }
    }
    let record = record.unwrap_or_else(|| {
        let mut m = Map::new();
        for (k, v) in [("id", json!(id)), ("namespace", json!(ns)), ("name", json!("")), ("account_key", json!(acct)), ("storage", json!([])), ("alarm_at", Value::Null), ("version", json!(1)), ("created_at", json!(now_c())), ("updated_at", json!(now_c()))] {
            m.insert(k.into(), v);
        }
        m
    });
    let storage = match record.get("storage").filter(|v| !v.is_null()) {
        None => Map::new(),
        Some(v @ (Value::Object(_) | Value::Array(_))) => as_map(v),
        Some(_) => return Err(NeedsPhp),
    };
    Ok(Actor { ns: ns.into(), id: id.into(), acct: acct.into(), record, storage, class: class_of(ns) })
}

/// `doNamespaceDir()` / `doStorageDir()`: `mkdir(…, 0777, true)` when missing.
fn make_ns_dir(ctx: &Ctx, ns: &str) {
    api_php::ensure_dir(&storage_dir(ctx));
    api_php::ensure_dir(&storage_dir(ctx).join(clean_ns(ns)));
}

/// What a save needs before anything is written: `(int)$record['version']` must be a plain cast.
fn check_version(a: &Actor) -> R<()> {
    match a.record.get("version").filter(|v| !v.is_null()) {
        None => Ok(()),
        Some(Value::Array(_) | Value::Object(_)) => Err(NeedsPhp),
        Some(v) => phpjson::intval(Some(v)).map(|_| ()).map_err(|_| NeedsPhp),
    }
}

/// `persist()` → `doSaveRecord()` → the file, then `supabaseLogActivity('DO_STATE_SAVE', …)`.
fn persist(ctx: &Ctx, a: &mut Actor) -> Step<()> {
    a.record.insert("storage".into(), Value::Object(a.storage.clone()));
    a.record.insert("id".into(), json!(a.id));
    a.record.insert("namespace".into(), json!(a.ns));
    a.record.insert("account_key".into(), json!(a.acct));
    let version = match a.record.get("version").filter(|v| !v.is_null()) {
        None => 0,
        Some(v) => phpjson::intval(Some(v)).unwrap_or(0),
    } + 1;
    a.record.insert("version".into(), json!(version));
    a.record.insert("updated_at".into(), json!(now_c()));
    let path = object_path(ctx, &a.ns, &a.id);
    let json = api_php::encode_pretty(&Value::Object(a.record.clone()), phpjson::UNICODE);
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(format!(".tmp.{}.{}", std::process::id(), crate::core::auth::now()));
    if std::fs::write(&tmp, json).is_err() {
        return Step::Go(());
    }
    let _ = std::fs::rename(&tmp, &path);
    let mut target_bytes = a.ns.as_bytes().to_vec();
    target_bytes.push(b':');
    target_bytes.extend_from_slice(&a.id.as_bytes()[..a.id.len().min(8)]);
    let payload = json!({"namespace": a.ns, "id": a.id, "version": version, "keys_count": a.storage.len()});
    supabase_local::log_activity(ctx, &a.acct, "DO_STATE_SAVE", &target_bytes, payload, "ok")
}

/// A storage key as PHP would use it as an array key: strings and integers as they are, `true`/`false` as 1/0.
fn array_key(v: &Value) -> R<String> {
    match v {
        Value::String(s) => Ok(s.clone()),
        Value::Bool(b) => Ok(if *b { "1" } else { "0" }.into()),
        Value::Number(n) => n.as_i64().map(|i| i.to_string()).ok_or(NeedsPhp),
        _ => Err(NeedsPhp),
    }
}

/// What `fetch()` will do, decided without side effects.
enum Op {
    RpcMissing(String),
    Get(Value),
    List(String),
    Put(Value, Value),
    Delete(Value),
    State,
    Online,
}

fn plan_fetch(method: &str, path: &str, body: &Value, query: &HashMap<String, Vec<u8>>, class: &str) -> R<Op> {
    let q = |k: &str| query.get(k).map(|v| String::from_utf8(v.clone()).map_err(|_| NeedsPhp));
    if path == "/rpc" && method == "POST" {
        let name = str_or(body, "method", "")?;
        if method_exists(class, &name) {
            return Err(NeedsPhp);
        }
        return Ok(Op::RpcMissing(name));
    }
    if path == "/storage/get" || (path == "/storage" && method == "GET") {
        let key = match q("key") {
            Some(k) => Some(Value::String(k?)),
            None => phpjson::get(body, "key").cloned(),
        };
        if let Some(k) = key {
            array_key(&k)?;
            return Ok(Op::Get(k));
        }
        return Ok(Op::List(q("prefix").transpose()?.unwrap_or_default()));
    }
    if path == "/storage/put" || (path == "/storage" && method == "POST") {
        let key = phpjson::get(body, "key").cloned().unwrap_or(json!(""));
        let val = phpjson::get(body, "value").cloned().unwrap_or(Value::Null);
        if key != json!("") {
            array_key(&key)?;
        }
        return Ok(Op::Put(key, val));
    }
    if path == "/storage/delete" || (path == "/storage" && method == "DELETE") {
        let key = match phpjson::get(body, "key") {
            Some(k) => k.clone(),
            None => match q("key") { Some(k) => Value::String(k?), None => json!("") },
        };
        if key != json!("") {
            array_key(&key)?;
        }
        return Ok(Op::Delete(key));
    }
    if path == "/state" {
        return Ok(Op::State);
    }
    Ok(Op::Online)
}

fn state_payload(a: &Actor) -> Value {
    json!({
        "ok": true, "id": a.id, "namespace": a.ns, "class": a.class,
        "version": a.record.get("version").filter(|v| !v.is_null()).cloned().unwrap_or(json!(1)),
        "alarm_at": a.record.get("alarm_at").cloned().unwrap_or(Value::Null),
        "keys_count": a.storage.len(),
        "storage": Value::Object(a.storage.clone()),
    })
}

fn run_fetch(ctx: &Ctx, a: &mut Actor, op: Op) -> Step<Value> {
    Step::Go(match op {
        Op::RpcMissing(name) => json!({"ok": false, "error": format!("RPC Method '{name}' not found on {}", a.class)}),
        Op::Get(k) => {
            let key = array_key(&k).unwrap_or_default();
            json!({"ok": true, "key": k, "value": a.storage.get(&key).cloned().unwrap_or(Value::Null)})
        }
        Op::List(prefix) => {
            let mut res = Map::new();
            for (k, v) in &a.storage {
                if prefix.is_empty() || k.as_bytes().starts_with(prefix.as_bytes()) {
                    res.insert(k.clone(), v.clone());
                    if res.len() >= 100 {
                        break;
                    }
                }
            }
            json!({"ok": true, "storage": Value::Object(res)})
        }
        Op::Put(k, v) => {
            if k == json!("") {
                json!({"ok": false, "error": "Storage key is required"})
            } else {
                a.storage.insert(array_key(&k).unwrap_or_default(), v);
                step!(persist(ctx, a));
                json!({"ok": true, "key": k, "saved": true})
            }
        }
        Op::Delete(k) => {
            if k == json!("") {
                json!({"ok": false, "error": "Storage key is required"})
            } else {
                let key = array_key(&k).unwrap_or_default();
                let deleted = a.storage.get(&key).is_some_and(|v| !v.is_null());
                if deleted {
                    a.storage.shift_remove(&key);
                    step!(persist(ctx, a));
                }
                json!({"ok": true, "key": k, "deleted": deleted})
            }
        }
        Op::State => state_payload(a),
        Op::Online => json!({"ok": true, "status": "online", "id": a.id, "class": a.class}),
    })
}

/// `glob($pattern)`'s view of a directory: entries not starting with a dot, in byte order.
fn listing(dir: &std::path::Path) -> Vec<(String, std::path::PathBuf)> {
    let mut v: Vec<(String, std::path::PathBuf)> = std::fs::read_dir(dir)
        .map(|rd| rd.flatten().filter_map(|e| e.file_name().into_string().ok().map(|n| (n, e.path()))).filter(|(n, _)| !n.starts_with('.')).collect())
        .unwrap_or_default();
    v.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    v
}

/// `doAllRecords()` from the files: `[namespace, id from the file name, record]`.
fn all_records(ctx: &Ctx) -> R<Vec<(String, String, Map<String, Value>)>> {
    let mut out = Vec::new();
    for (ns, ns_path) in listing(&storage_dir(ctx)) {
        if !ns_path.is_dir() {
            continue;
        }
        for (file, path) in listing(&ns_path) {
            let Some(fid) = file.strip_suffix(".json") else { continue };
            if path.is_dir() {
                continue;
            }
            let raw = std::fs::read(&path).unwrap_or_default();
            if let Some(v @ (Value::Object(_) | Value::Array(_))) = phpjson::decode(&raw).map_err(|_| NeedsPhp)? {
                out.push((ns.clone(), fid.to_string(), as_map(&v)));
            }
        }
    }
    Ok(out)
}

/// `count($rec['storage'] ?? [])`: arrays only (PHP 8 throws for anything else).
fn storage_count(rec: &Map<String, Value>) -> R<usize> {
    match rec.get("storage").filter(|v| !v.is_null()) {
        None => Ok(0),
        Some(v @ (Value::Object(_) | Value::Array(_))) => Ok(phpjson::count(v)),
        Some(_) => Err(NeedsPhp),
    }
}

enum Plan {
    Namespaces,
    IdFromName(String, String),
    NewId,
    MissingId,
    Fetch(Actor, Op),
    InspectMissing,
    Inspect(Actor),
    List(Vec<Value>),
    Dispatch(Vec<(Actor, Value, String)>),
    NotFound,
}

fn plan(ctx: &Ctx, acct: &str, get: &HashMap<String, Vec<u8>>) -> R<Plan> {
    let path = ctx.path.as_str();
    let method = ctx.method.as_str();
    let body = || -> R<Value> {
        let v = phpjson::decode(&ctx.body).map_err(|_| NeedsPhp)?;
        Ok(v.filter(|v| !phpjson::empty(Some(v))).unwrap_or_else(|| json!([])))
    };
    let qs = |k: &str| -> R<Option<String>> { get.get(k).map(|v| String::from_utf8(v.clone()).map_err(|_| NeedsPhp)).transpose() };
    Ok(match path {
        "/api/do/namespaces" | "/api/do/classes" => Plan::Namespaces,
        "/api/do/id-from-name" if method == "POST" => {
            let b = body()?;
            Plan::IdFromName(str_or(&b, "namespace", "default")?, str_or(&b, "name", "main")?)
        }
        "/api/do/new-unique-id" => Plan::NewId,
        "/api/do/fetch" | "/api/do/rpc" => {
            let b = body()?;
            let ns = str_or(&b, "namespace", "default")?;
            let mut id = str_or(&b, "id", "")?;
            if id.is_empty() && !phpjson::empty(phpjson::get(&b, "name")) {
                id = id_from_name(acct, &ns, &str_of(phpjson::get(&b, "name").unwrap())?);
            }
            if id.is_empty() {
                Plan::MissingId
            } else {
                let actor = load(ctx, &ns, &id, acct)?;
                let fpath = if path == "/api/do/rpc" { "/rpc".to_string() } else { str_or(&b, "path", "/")? };
                let m = method.to_ascii_uppercase();
                let op = plan_fetch(&m, &fpath, &b, get, actor.class)?;
                if matches!(op, Op::Put(..) | Op::Delete(..)) {
                    check_version(&actor)?;
                }
                Plan::Fetch(actor, op)
            }
        }
        "/api/do/inspect" | "/api/do/state" => {
            let ns = qs("namespace")?.unwrap_or_else(|| "default".into());
            let mut id = qs("id")?.unwrap_or_default();
            if id.is_empty() {
                if let Some(name) = qs("name")?.filter(|n| !n.is_empty() && n != "0") {
                    id = id_from_name(acct, &ns, &name);
                }
            }
            if id.is_empty() { Plan::InspectMissing } else { Plan::Inspect(load(ctx, &ns, &id, acct)?) }
        }
        "/api/do/list" => {
            let mut list = Vec::new();
            for (ns, fid, rec) in all_records(ctx)? {
                let or = |k: &str, d: Value| rec.get(k).filter(|v| !v.is_null()).cloned().unwrap_or(d);
                list.push(json!({
                    "namespace": ns, "id": or("id", json!(fid)), "name": or("name", json!("")), "version": or("version", json!(1)),
                    "keys_count": storage_count(&rec)?, "alarm_at": or("alarm_at", Value::Null), "updated_at": or("updated_at", Value::Null),
                }));
            }
            Plan::List(list)
        }
        "/api/do/alarm/dispatch" => {
            let now_ms = (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0) * 1000.0) as i64;
            let mut due = Vec::new();
            for (ns, fid, rec) in all_records(ctx)? {
                let alarm = rec.get("alarm_at").cloned().unwrap_or(Value::Null);
                if phpjson::empty(Some(&alarm)) {
                    continue;
                }
                let at = match &alarm {
                    Value::Array(_) | Value::Object(_) => return Err(NeedsPhp),
                    v => phpjson::intval(Some(v)).map_err(|_| NeedsPhp)?,
                };
                if at > now_ms {
                    continue;
                }
                let id = match rec.get("id").filter(|v| !v.is_null()) { Some(v) => str_of(v)?, None => fid.clone() };
                let owner = match rec.get("account_key").filter(|v| !v.is_null()) {
                    Some(Value::String(s)) if !s.is_empty() && s != "0" => s.clone(),
                    Some(Value::String(_)) | None => acct.to_string(),
                    Some(_) => return Err(NeedsPhp),
                };
                let actor = load(ctx, &ns, &id, &owner)?;
                check_version(&actor)?;
                due.push((actor, alarm, ns));
            }
            Plan::Dispatch(due)
        }
        _ => Plan::NotFound,
    })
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
    if step!(supabase_cfg::configured(&ctx.env)) || api_php::session_lookup_needed(&api_php::session_token(ctx, &get)) {
        return Step::Php;
    }
    let ct = ctx.header("content-type").unwrap_or_default().to_ascii_lowercase();
    if ctx.method == hyper::Method::POST && (ct.starts_with("multipart/form-data") || ct.starts_with("application/x-www-form-urlencoded")) {
        return Step::Php;
    }
    let acct = step!(supabase_local::current_account_key(ctx, &get, None));
    let Ok(plan) = plan(ctx, &acct, &get) else { return Step::Php };

    step!(api_php::preamble(state, ctx).await);
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    let pretty = |v: &Value| api_php::encode_pretty(v, phpjson::UNICODE);
    let (status, body) = match plan {
        Plan::Namespaces => (200, pretty(&json!({
            "ok": true,
            "namespaces": [
                {"name": "room", "class": "RoomActor", "desc": "Colaboración en tiempo real, chat y presencia multiusuario."},
                {"name": "terminal", "class": "TerminalSessionDO", "desc": "Sesiones de terminal con estado, logs y variables de entorno."},
                {"name": "ratelimit", "class": "RateLimiterDO", "desc": "Limitador de tasa distribuido con algoritmo token-bucket y alarmas."},
                {"name": "counter", "class": "CounterDO", "desc": "Contador atómico concurrente y métricas numéricas."},
                {"name": "ledger", "class": "LedgerDO", "desc": "Libro mayor inmutable con hash-chaining criptográfico y locks."},
                {"name": "generic", "class": "BaseDurableObject", "desc": "Actor persistente de propósito general con almacenamiento clave-valor."},
            ],
            "account_key": acct,
        }))),
        Plan::IdFromName(ns, name) => {
            let id = id_from_name(&acct, &ns, &name);
            (200, pretty(&json!({"ok": true, "namespace": ns, "name": name, "id": id, "account_key": acct})))
        }
        Plan::NewId => (200, pretty(&json!({"ok": true, "id": supabase_local::random_hex(32), "account_key": acct}))),
        Plan::MissingId => (400, phpjson::encode(&json!({"ok": false, "error": "Falta parámetro id o name del Durable Object"}), phpjson::DEFAULT)),
        Plan::Fetch(mut actor, op) => {
            make_ns_dir(ctx, &actor.ns.clone());
            let res = step!(run_fetch(ctx, &mut actor, op));
            (200, pretty(&res))
        }
        Plan::InspectMissing => (400, phpjson::encode(&json!({"ok": false, "error": "Indica namespace e id o name"}), phpjson::DEFAULT)),
        Plan::Inspect(actor) => {
            make_ns_dir(ctx, &actor.ns);
            (200, pretty(&state_payload(&actor)))
        }
        Plan::List(list) => {
            api_php::ensure_dir(&storage_dir(ctx));
            let total = list.len();
            (200, pretty(&json!({"ok": true, "account_key": acct, "objects": list, "total": total})))
        }
        Plan::Dispatch(due) => {
            api_php::ensure_dir(&storage_dir(ctx));
            let mut dispatched = Vec::new();
            for (mut actor, alarm, ns) in due {
                make_ns_dir(ctx, &actor.ns.clone());
                actor.record.insert("alarm_at".into(), Value::Null);
                step!(persist(ctx, &mut actor));
                dispatched.push(json!({"namespace": ns, "id": actor.id, "alarm_at": alarm}));
            }
            let count = dispatched.len();
            (200, pretty(&json!({"ok": true, "dispatched": dispatched, "count": count})))
        }
        Plan::NotFound => (404, phpjson::encode(&json!({"ok": false, "error": "Endpoint de Durable Objects no encontrado"}), phpjson::UNICODE)),
    };
    let mut reply = std::mem::take(&mut ctx.out);
    reply.status = status;
    reply.body = body;
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
