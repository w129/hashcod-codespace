//! `/api/hashcod/keys[/<id>]` (hashcod-keys.php, `hashcodKeysHandleApi`) for a session the account store holds, with
//! the keys in this instance's file (`data_storage/hashcod_keys/<account>.json`, Supabase and the shared user-state
//! store off): list (`GET`), save one or migrate many (`POST`), delete (`DELETE`), anything else 405.
//!
//! Everything the request will write and answer is worked out before anything is counted (`plan`), so a case PHP
//! would answer differently (a byte cut inside a UTF-8 character, a decrypted value that is not UTF-8, a value whose
//! `(string)` cast is not reproduced, a file or body serde cannot hold as PHP does) hands the request to PHP first.

use serde_json::{json, Value};

use super::accounts::{cut, date_c, hex, log_activity_row, random, Ctx2};
use super::*;

/// One normalized entry (`hashcodKeysNormalizeEntry`).
#[derive(Clone, Debug, PartialEq)]
struct Entry {
    id: String,
    account_key: String,
    name: String,
    secret: String,
    code: String,
    created_at: String,
    updated_at: String,
}

impl Entry {
    fn to_json(&self) -> Value {
        json!({"id": self.id, "account_key": self.account_key, "name": self.name, "secret": self.secret, "code": self.code, "created_at": self.created_at, "updated_at": self.updated_at})
    }
    fn public(&self) -> Value {
        json!({"id": self.id, "name": self.name, "secret": self.secret, "code": self.code, "created_at": self.created_at, "updated_at": self.updated_at})
    }
}

#[derive(Clone)]
struct Bundle {
    updated_at: String,
    entries: Vec<Entry>,
}

/// The fields of a row before normalization: `None` is missing or null (`??` takes the default).
#[derive(Default)]
struct Row {
    id: Option<String>,
    name: Option<String>,
    secret: Option<String>,
    code: Option<String>,
    created_at: Option<String>,
    updated_at: Option<String>,
}

fn strval(v: Option<&Value>) -> Step<Option<String>> {
    match v {
        None | Some(Value::Null) => Step::Go(None),
        v => php(phpjson::strval(v)).map_go(Some),
    }
}

trait MapGo<T> {
    fn map_go<U>(self, f: impl FnOnce(T) -> U) -> Step<U>;
}
impl<T> MapGo<T> for Step<T> {
    fn map_go<U>(self, f: impl FnOnce(T) -> U) -> Step<U> {
        match self {
            Step::Go(v) => Step::Go(f(v)),
            Step::Halt(r) => Step::Halt(r),
            Step::Php => Step::Php,
        }
    }
}

impl Row {
    /// A PHP array row; `None` for a value that is not an array.
    fn from_value(v: &Value) -> Step<Option<Row>> {
        if !phpjson::is_array(v) {
            return Step::Go(None);
        }
        let f = |k: &str| strval(phpjson::get(v, k));
        Step::Go(Some(Row {
            id: step!(f("id")),
            name: step!(f("name")),
            secret: step!(f("secret")),
            code: step!(f("code")),
            created_at: step!(f("created_at")),
            updated_at: step!(f("updated_at")),
        }))
    }

    fn from_entry(e: &Entry) -> Row {
        Row {
            id: Some(e.id.clone()),
            name: Some(e.name.clone()),
            secret: Some(e.secret.clone()),
            code: Some(e.code.clone()),
            created_at: Some(e.created_at.clone()),
            updated_at: Some(e.updated_at.clone()),
        }
    }
}

/// `preg_replace('/[^a-zA-Z0-9_-]/', '', $s)`.
fn sanitize(s: &[u8]) -> String {
    s.iter().filter(|b| b.is_ascii_alphanumeric() || **b == b'_' || **b == b'-').map(|b| *b as char).collect()
}

fn opt_cut(s: &str, n: usize) -> Step<String> {
    match cut(s, n) {
        Some(v) => Step::Go(v),
        None => Step::Php,
    }
}

/// `hashcodKeysNormalizeEntry($row, $accountKey)`.
fn normalize_entry(row: &Row, account_key: &str, now: i64) -> Step<Option<Entry>> {
    let id = sanitize(row.id.as_deref().unwrap_or("").as_bytes());
    if id.is_empty() {
        return Step::Go(None);
    }
    let mut name = crate::core::env::php_trim(row.name.as_deref().unwrap_or("")).to_string();
    if name.is_empty() {
        name = "Sin nombre".into();
    }
    let code = crate::core::env::php_trim(row.code.as_deref().unwrap_or("")).to_string();
    Step::Go(Some(Entry {
        id: step!(opt_cut(&id, 80)),
        account_key: account_key.to_string(),
        name: step!(opt_cut(&name, 120)),
        secret: step!(opt_cut(row.secret.as_deref().unwrap_or(""), 4000)),
        code: step!(opt_cut(&code, 4000)),
        created_at: row.created_at.clone().unwrap_or_else(|| date_c(now)),
        updated_at: row.updated_at.clone().unwrap_or_else(|| date_c(now)),
    }))
}

/// `hashcodKeysNormalizeBundle($accountKey, ['entries' => $rows, 'updated_at' => $updated])`: deduplicated by id (a later
/// row replaces an earlier one in its place), newest `created_at` first (stable), at most 200.
fn normalize_rows(rows: Vec<Row>, updated_at: Option<String>, account_key: &str, now: i64) -> Step<Bundle> {
    let mut by_id: Vec<Entry> = Vec::new();
    for row in &rows {
        if let Some(n) = step!(normalize_entry(row, account_key, now)) {
            match by_id.iter_mut().find(|e| e.id == n.id) {
                Some(slot) => *slot = n,
                None => by_id.push(n),
            }
        }
    }
    by_id.sort_by(|a, b| b.created_at.as_bytes().cmp(a.created_at.as_bytes()));
    by_id.truncate(200);
    Step::Go(Bundle { updated_at: updated_at.unwrap_or_else(|| date_c(now)), entries: by_id })
}

fn renormalize(b: &Bundle, account_key: &str, now: i64) -> Step<Bundle> {
    normalize_rows(b.entries.iter().map(Row::from_entry).collect(), Some(b.updated_at.clone()), account_key, now)
}

/// `hashcodKeysNormalizeBundle($accountKey, $data)` for a decoded file.
fn normalize_value(data: &Value, account_key: &str, now: i64) -> Step<Bundle> {
    let rows = match phpjson::get(data, "entries").filter(|e| phpjson::is_array(e)) {
        Some(e) => {
            let mut out = Vec::new();
            for v in phpjson::values(e) {
                if let Some(r) = step!(Row::from_value(v)) {
                    out.push(r);
                }
            }
            out
        }
        None => Vec::new(),
    };
    let updated = step!(strval(phpjson::get(data, "updated_at")));
    normalize_rows(rows, updated, account_key, now)
}

/// `hashcodKeysOpenField($v)`; `Php` for what `secretsDecrypt` would read in a way not reproduced, or a plaintext that is
/// not UTF-8 (PHP's JSON encoder would then refuse the whole answer).
fn open_field(key: &[u8; 32], v: &str) -> Step<String> {
    let Ok(raw) = crate::core::secrets_data::decrypt(key, v.as_bytes()) else { return Step::Php };
    match String::from_utf8(raw) {
        Ok(s) => Step::Go(s),
        Err(_) => Step::Php,
    }
}

fn open_bundle(key: &[u8; 32], mut b: Bundle) -> Step<Bundle> {
    for e in &mut b.entries {
        e.secret = step!(open_field(key, &e.secret));
        e.code = step!(open_field(key, &e.code));
    }
    Step::Go(b)
}

/// `hashcodKeysSealField($v)`.
fn seal_field(key: &[u8; 32], v: &str) -> String {
    if v.is_empty() || v.starts_with("l8e1:") || v.starts_with("l8e0:") {
        return v.to_string();
    }
    crate::core::secrets_data::encrypt(key, v.as_bytes())
}

/// `json_encode(hashcodKeysSealBundle($bundle), JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE)`.
fn sealed_file(key: &[u8; 32], b: &Bundle, account_key: &str) -> Vec<u8> {
    let entries: Vec<Value> = b
        .entries
        .iter()
        .map(|e| {
            let mut v = e.to_json();
            v["secret"] = json!(seal_field(key, &e.secret));
            v["code"] = json!(seal_field(key, &e.code));
            v
        })
        .collect();
    let doc = json!({"version": 1, "account_key": account_key, "updated_at": b.updated_at, "entries": entries, "enc": "aes-256-gcm"});
    api_php::encode_pretty(&doc, phpjson::UNICODE)
}

fn public(b: &Bundle) -> Value {
    Value::Array(b.entries.iter().map(Entry::public).collect())
}

/// What a keys request writes and answers, decided before anything is counted.
pub(super) struct KeysPlan {
    account_key: String,
    /// The local file's contents, in the order PHP writes them (the load's rewrite, then the saved bundle).
    writes: Vec<Vec<u8>>,
    /// `supabaseLogActivity` after the save: action, target, payload.
    activity: Option<(&'static str, String, Value)>,
    status: u16,
    payload: Value,
    c: Box<Ctx2>,
}

/// The id of `DELETE /api/hashcod/keys/<id>`: `rawurldecode` of the path segment.
fn raw_url_decode(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = ((b[i + 1] as char).to_digit(16), (b[i + 2] as char).to_digit(16)) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    out
}

/// `hashcodKeysHandleApi` once the session resolved to `account_key`.
pub(super) fn plan(ctx: &Ctx, c: Ctx2, account_key: String, get: &std::collections::HashMap<String, Vec<u8>>) -> Step<KeysPlan> {
    if crate::core::env::shared_kv_enabled() {
        return Step::Php; // l8usEnabled(): the keys live in the shared store
    }
    let key = step!(crate::core::secrets_data::data_key(&ctx.env));
    let now = auth::now();
    let path = ctx.path.as_str();
    let method = ctx.method.as_str();
    let supabase = json!({"storage": false, "storage_error": "Supabase no configurado", "db": false, "db_error": "Supabase no configurado"});
    let mut out = KeysPlan { account_key: account_key.clone(), writes: Vec::new(), activity: None, status: 200, payload: Value::Null, c: Box::new(c) };

    let exact = path == "/api/hashcod/keys";
    let delete = method == "DELETE" && (exact || path.starts_with("/api/hashcod/keys/"));
    if !(exact && (method == "GET" || method == "POST")) && !delete {
        out.status = 405;
        out.payload = json!({"ok": false, "error": "Método no soportado"});
        return Step::Go(out);
    }
    let input = if method == "GET" {
        json!([])
    } else {
        let (multipart, _) = form_body(ctx);
        let raw = if multipart { Vec::new() } else { ctx.body.clone() };
        match php(phpjson::decode(&raw)) {
            Step::Go(Some(v)) if phpjson::is_array(&v) => v,
            Step::Go(_) => json!([]),
            _ => return Step::Php,
        }
    };

    // hashcodKeysLoadForAccount: the local file (normalized, opened), merged, written back.
    let file = step!(read_json_file(&ctx.env.app_dir.join("data_storage/hashcod_keys").join(format!("{}.json", sanitize(account_key.as_bytes())))));
    let local = match file {
        None => Bundle { updated_at: date_c(now), entries: Vec::new() },
        Some(data) => {
            let data = if phpjson::is_array(&data) { data } else { json!([]) };
            step!(open_bundle(&key, step!(normalize_value(&data, &account_key, now))))
        }
    };
    let merged = step!(normalize_rows(local.entries.iter().map(Row::from_entry).collect(), Some(date_c(now)), &account_key, now));
    let write_local = |b: &Bundle, out: &mut KeysPlan| -> Step<Bundle> {
        let mut n = step!(renormalize(b, &account_key, now));
        n.updated_at = date_c(now);
        out.writes.push(sealed_file(&key, &n, &account_key));
        Step::Go(n)
    };
    step!(write_local(&merged, &mut out));
    let bundle = merged;

    if method == "GET" {
        out.payload = json!({"ok": true, "account_key": account_key, "entries": public(&bundle), "updated_at": bundle.updated_at});
        return Step::Go(out);
    }
    let persist = |b: Bundle, out: &mut KeysPlan| -> Step<Bundle> {
        let n = step!(renormalize(&b, &account_key, now));
        write_local(&n, out)
    };
    let mut map: Vec<Entry> = bundle.entries.clone();
    let put = |map: &mut Vec<Entry>, n: Entry| -> bool {
        match map.iter_mut().find(|e| e.id == n.id) {
            Some(slot) => {
                *slot = n;
                false
            }
            None => {
                map.push(n);
                true
            }
        }
    };

    if method == "POST" {
        if let Some(rows) = phpjson::get(&input, "entries").filter(|e| phpjson::is_array(e)) {
            let mut added = 0;
            for row in phpjson::values(rows) {
                let Some(mut r) = step!(Row::from_value(row)) else { continue };
                let mut id = sanitize(r.id.as_deref().unwrap_or("").as_bytes());
                if id.is_empty() {
                    id = format!("k_{}", hex(&random(8)));
                }
                r.id = Some(id);
                let Some(n) = step!(normalize_entry(&r, &account_key, now)) else { continue };
                if put(&mut map, n) {
                    added += 1;
                }
            }
            let written = step!(persist(Bundle { updated_at: bundle.updated_at.clone(), entries: map }, &mut out));
            out.payload = json!({"ok": true, "migrated": added, "account_key": account_key, "entries": public(&written), "supabase": supabase});
            return Step::Go(out);
        }
        let name = crate::core::env::php_trim(&step!(strval(phpjson::get(&input, "name"))).unwrap_or_default()).to_string();
        let secret = step!(strval(phpjson::get(&input, "secret"))).unwrap_or_default();
        let code = crate::core::env::php_trim(&step!(strval(phpjson::get(&input, "code"))).unwrap_or_default()).to_string();
        // The answers before the load are given before anything is written: undo the load's write.
        if name.is_empty() {
            out.writes.clear();
            out.status = 400;
            out.payload = json!({"ok": false, "error": "Escribe un nombre para la clave."});
            return Step::Go(out);
        }
        if secret.is_empty() && code.is_empty() {
            out.writes.clear();
            out.status = 400;
            out.payload = json!({"ok": false, "error": "Introduce una contraseña/clave o un código criptográfico."});
            return Step::Go(out);
        }
        let mut id = sanitize(step!(strval(phpjson::get(&input, "id"))).unwrap_or_default().as_bytes());
        if id.is_empty() {
            id = format!("k_{}", hex(&random(8)));
        }
        let row = Row { id: Some(id.clone()), name: Some(name.clone()), secret: Some(secret), code: Some(code), created_at: Some(date_c(now)), updated_at: Some(date_c(now)) };
        let entry = step!(normalize_entry(&row, &account_key, now)).expect("a non-empty id");
        put(&mut map, entry.clone());
        let written = step!(persist(Bundle { updated_at: bundle.updated_at.clone(), entries: map }, &mut out));
        let target = step!(opt_cut(&name, 255));
        out.activity = Some(("KEY_SAVE", target, json!({"id": entry.id, "name": name})));
        out.payload = json!({"ok": true, "entry": entry.to_json(), "account_key": account_key, "entries": public(&written), "supabase": supabase});
        return Step::Go(out);
    }

    // DELETE
    let mut id: Vec<u8> = Vec::new();
    if let Some(rest) = path.strip_prefix("/api/hashcod/keys/") {
        let seg = rest.split('/').next().unwrap_or("");
        if !seg.is_empty() {
            id = raw_url_decode(seg);
        }
    }
    if id.is_empty() {
        if let Some(v) = get.get("id") {
            id = v.clone();
        }
    }
    if id.is_empty() && !phpjson::empty(phpjson::get(&input, "id")) {
        id = step!(strval(phpjson::get(&input, "id"))).unwrap_or_default().into_bytes();
    }
    let id = sanitize(&id);
    if id.is_empty() {
        out.writes.clear();
        out.status = 400;
        out.payload = json!({"ok": false, "error": "Falta id de la clave."});
        return Step::Go(out);
    }
    map.retain(|e| e.id != id);
    let written = step!(persist(Bundle { updated_at: bundle.updated_at.clone(), entries: map }, &mut out));
    out.activity = Some(("KEY_DELETE", step!(opt_cut(&id, 255)), json!({"id": id})));
    out.payload = json!({"ok": true, "deleted": id, "account_key": account_key, "entries": public(&written), "supabase": supabase});
    Step::Go(out)
}

/// Writes what the plan decided and answers.
pub(super) fn run(ctx: &mut Ctx, p: KeysPlan) -> Reply {
    let now = auth::now();
    let dir = ctx.env.app_dir.join("data_storage/hashcod_keys");
    let path = dir.join(format!("{}.json", sanitize(p.account_key.as_bytes())));
    for body in &p.writes {
        crate::core::state_files::mkdir_0700(&dir);
        crate::core::state_files::chmod(&dir, 0o700);
        if crate::core::gotrue::put_locked(&path, body).is_ok() {
            crate::core::state_files::chmod(&path, 0o600);
        }
    }
    if let Some((action, target, payload)) = p.activity {
        log_activity_row(ctx, &p.c, action, &target, payload, &p.account_key, now);
    }
    json(ctx, p.status, &p.payload)
}
