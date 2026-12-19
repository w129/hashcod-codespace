//! The account inbox (inbox-lib.php), the part `/api/inbox` reads and changes: the encrypted index of an account
//! (`data_storage/inbox/<uid>.json`, `secretsEncrypt` of `{"v":2,"items":[…]}`), its list view, and the atomic
//! read/read-all/delete changes under the same `flock` PHP takes.
//!
//! Left to PHP (callers check first): the shared PostgreSQL store (`sharedKvEnabled`), the legacy label inbox that is
//! migrated on first read (`data_storage/label_inbox/<uid>.json`), and deleting an item whose file is in Supabase
//! Storage (an HTTP call).

use std::path::PathBuf;

use serde_json::{json, Value};

use super::phpjson::{self, NeedsPhp};
use super::state_files::{self, Locked};
use super::{secrets_data, Ctx};

/// `inboxValidUid`.
pub fn valid_uid(uid: &str) -> bool {
    let b = uid.as_bytes();
    b.len() == 36 && b.iter().enumerate().all(|(i, &c)| if [8, 13, 18, 23].contains(&i) { c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(&c) })
}

/// `inboxValidId`: `/^(lbx|ibx)_[0-9a-f]{20}$/D`.
pub fn valid_id(id: &str) -> bool {
    let b = id.as_bytes();
    b.len() == 24 && (b.starts_with(b"lbx_") || b.starts_with(b"ibx_")) && b[4..].iter().all(|&c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

/// `inboxDir($uid)`: made 0700 when missing, as PHP does on every call.
fn dir(ctx: &Ctx, uid: &str) -> PathBuf {
    let mut d = ctx.env.app_dir.join("data_storage/inbox");
    if !uid.is_empty() {
        d = d.join(uid);
    }
    state_files::mkdir_0700(&d);
    d
}

/// The legacy label inbox of an account exists: PHP migrates it (writing chunks) on the first read.
pub fn has_legacy(ctx: &Ctx, uid: &str) -> bool {
    ctx.env.app_dir.join("data_storage/label_inbox").join(format!("{uid}.json")).is_file()
}

/// `inboxOpen($raw)`.
fn open(key: &[u8; 32], raw: &[u8]) -> Result<Option<Vec<u8>>, NeedsPhp> {
    if raw.is_empty() || !raw.starts_with(b"l8e") {
        return Ok(None);
    }
    secrets_data::decrypt(key, raw).map(Some).map_err(|_| NeedsPhp)
}

/// `inboxDecodeIndex($raw)`: the items that are arrays, in order. Items that are JSON lists are left to PHP (adding a
/// key to one changes its shape in ways not reproduced here).
fn decode_index(key: &[u8; 32], raw: &[u8]) -> Result<Vec<Value>, NeedsPhp> {
    let plain = open(key, raw)?.unwrap_or_default();
    let Some(data) = phpjson::decode(&plain)? else { return Ok(Vec::new()) };
    let Some(items) = phpjson::get(&data, "items").filter(|v| phpjson::is_array(v)) else { return Ok(Vec::new()) };
    let mut out = Vec::new();
    for it in phpjson::values(items) {
        match it {
            Value::Object(_) => out.push(it.clone()),
            Value::Array(_) => return Err(NeedsPhp),
            _ => {}
        }
    }
    Ok(out)
}

/// The list as `inboxLoad` would read it, without creating any directory (for checks made before PHP would read it).
pub fn peek(ctx: &Ctx, key: &[u8; 32], uid: &str) -> Result<Vec<Value>, NeedsPhp> {
    if !valid_uid(uid) {
        return Ok(Vec::new());
    }
    let path = ctx.env.app_dir.join("data_storage/inbox").join(format!("{uid}.json"));
    match std::fs::read(&path) {
        Ok(raw) if path.is_file() => decode_index(key, &raw),
        _ => Ok(Vec::new()),
    }
}

/// `inboxLoad($uid)` for the local files (the caller has ruled out the shared store and the legacy inbox).
pub fn load(ctx: &Ctx, key: &[u8; 32], uid: &str) -> Result<Vec<Value>, NeedsPhp> {
    if !valid_uid(uid) {
        return Ok(Vec::new());
    }
    let path = dir(ctx, "").join(format!("{uid}.json"));
    if !path.is_file() {
        return Ok(Vec::new());
    }
    decode_index(key, &std::fs::read(&path).unwrap_or_default())
}

fn str_of(it: &Value, k: &str, default: &str) -> Result<String, NeedsPhp> {
    match phpjson::get(it, k) {
        None => Ok(default.to_string()),
        v => phpjson::strval(v),
    }
}

/// `inboxView($it)`.
pub fn view(it: &Value) -> Result<Value, NeedsPhp> {
    Ok(json!({
        "id": str_of(it, "id", "")?, "kind": str_of(it, "kind", "file")?, "tool": str_of(it, "tool", "")?, "title": str_of(it, "title", "")?,
        "note": str_of(it, "note", "")?, "ref": str_of(it, "ref", "")?, "name": str_of(it, "name", "")?, "mime": str_of(it, "mime", "")?,
        "preview": str_of(it, "preview", "none")?, "size": phpjson::intval(phpjson::get(it, "size"))?, "sentAt": phpjson::intval(phpjson::get(it, "sentAt"))?,
        "read": phpjson::intval(phpjson::get(it, "readAt"))? > 0,
    }))
}

/// `$it['id'] ?? ''` compared strictly with a string id.
fn id_is(it: &Value, id: &str) -> bool {
    phpjson::get(it, "id").and_then(Value::as_str) == Some(id)
}

/// One change of the list: `Ok(None)` leaves it unwritten (PHP's `null`).
pub type Change<'a> = dyn Fn(&[Value]) -> Result<Option<Vec<Value>>, NeedsPhp> + 'a;

/// The outcome of `mutate`.
pub enum Mutated {
    /// The final list.
    Done(Vec<Value>),
    /// `fopen` failed: PHP's RuntimeException('inbox_unavailable').
    Unavailable,
}

/// `inboxMutate($uid, $fn)` on the local files: read, change and write the index under `flock`, then delete the files of
/// the items that left the list. `Err` (nothing written) where PHP would need a store Rust does not reach.
pub fn mutate(ctx: &Ctx, key: &[u8; 32], uid: &str, change: &Change) -> Result<Mutated, NeedsPhp> {
    if !valid_uid(uid) {
        return Err(NeedsPhp); // PHP throws InvalidArgumentException (an uncaught error page)
    }
    let path = dir(ctx, "").join(format!("{uid}.json"));
    let Some(mut h) = Locked::open(&path) else { return Ok(Mutated::Unavailable) };
    let items = decode_index(key, &h.read_all())?;
    let Some(next) = change(&items)? else { return Ok(Mutated::Done(items)) };
    // array_column($keep, 'id'), then in_array($it['id'] ?? '', $keepIds, true) for each item.
    let keep_ids: Vec<Value> = next.iter().filter_map(|it| it.as_object().and_then(|m| m.get("id")).cloned()).collect();
    let removed: Vec<Value> = items
        .iter()
        .filter(|it| !keep_ids.contains(&phpjson::get(it, "id").cloned().unwrap_or_else(|| json!(""))))
        .cloned()
        .collect();
    if removed.iter().any(|it| phpjson::get(it, "store").and_then(Value::as_str) == Some("supabase")) {
        return Err(NeedsPhp); // deleting its file is an HTTP call to Supabase Storage
    }
    let data = if next.is_empty() { Vec::new() } else {
        secrets_data::encrypt(key, &phpjson::encode(&json!({"v": 2, "items": next}), phpjson::UNICODE_SLASHES)).into_bytes()
    };
    h.replace(&data);
    state_files::chmod(&path, 0o600);
    drop(h);
    for it in &removed {
        delete_content(ctx, uid, it)?;
    }
    Ok(Mutated::Done(next))
}

/// `inboxDeleteContent($uid, $it)` for items whose file is in the local store.
fn delete_content(ctx: &Ctx, uid: &str, it: &Value) -> Result<(), NeedsPhp> {
    let id = phpjson::strval(phpjson::get(it, "id"))?;
    if !valid_id(&id) {
        return Ok(());
    }
    let chunks = match phpjson::get(it, "chunks") {
        None => -1,
        v => phpjson::intval(v)?,
    };
    let base = dir(ctx, uid);
    if chunks < 0 {
        let _ = std::fs::remove_file(base.join(format!("{id}.bin")));
        return Ok(());
    }
    let d = base.join(&id);
    for n in 0..chunks {
        let _ = std::fs::remove_file(d.join(format!("{n}.bin")));
    }
    let _ = std::fs::remove_file(d.join(".pending"));
    let _ = std::fs::remove_dir(&d);
    Ok(())
}

/// The read/read-all change of inbox-api.php.
pub fn mark_read(items: &[Value], all: bool, id: &str, now: i64) -> Result<Option<Vec<Value>>, NeedsPhp> {
    let mut changed = false;
    let mut out = items.to_vec();
    for it in out.iter_mut() {
        if phpjson::intval(phpjson::get(it, "readAt"))? == 0 && (all || id_is(it, id)) {
            if let Value::Object(m) = it {
                m.insert("readAt".into(), json!(now));
            }
            changed = true;
        }
    }
    Ok(changed.then_some(out))
}

/// The delete change of inbox-api.php.
pub fn delete(items: &[Value], id: &str) -> Option<Vec<Value>> {
    let next: Vec<Value> = items.iter().filter(|it| !id_is(it, id)).cloned().collect();
    (next.len() != items.len()).then_some(next)
}

/// Whether deleting `id` would touch an item stored in Supabase (checked before anything else runs).
pub fn delete_needs_storage(items: &[Value], id: &str) -> bool {
    items.iter().any(|it| id_is(it, id) && phpjson::get(it, "store").and_then(Value::as_str) == Some("supabase"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_changes() {
        assert!(valid_uid("0123abcd-0123-4567-89ab-0123456789ab"));
        assert!(!valid_uid("0123ABCD-0123-4567-89ab-0123456789ab"));
        assert!(valid_id("ibx_0123456789abcdef0123") && valid_id("lbx_0123456789abcdef0123"));
        assert!(!valid_id("ibx_0123456789abcdef012") && !valid_id("xbx_0123456789abcdef0123"));
        let items = vec![json!({"id": "ibx_0123456789abcdef0123", "readAt": 0}), json!({"id": "ibx_0123456789abcdef0124", "readAt": 5})];
        let r = mark_read(&items, false, "ibx_0123456789abcdef0123", 9).unwrap().unwrap();
        assert_eq!(r[0]["readAt"], 9);
        assert!(mark_read(&r, true, "", 10).unwrap().is_none());
        assert_eq!(delete(&items, "ibx_0123456789abcdef0124").unwrap().len(), 1);
        assert!(delete(&items, "ibx_ffffffffffffffffffff").is_none());
        let v = view(&json!({"id": "x", "size": "12", "readAt": 3})).unwrap();
        assert_eq!(v["kind"], "file");
        assert_eq!(v["preview"], "none");
        assert_eq!(v["read"], true);
        assert_eq!(v["size"], 12);
    }
}
