//! Hatch Command's shared tablets (hatch-share-lib.php, hatch-share-tust.php): slugs, the Tust file list checks, and the
//! local store PHP uses when the shared Redis state is not configured (`data_storage/hatch-share/<slug>.json`, created
//! exclusively with `fopen('x')`, never overwritten). Callers hand the request to PHP when Redis is configured.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;

use serde_json::{json, Map, Value};

use super::router_steps::pcre_dollar_body;
use super::{hcs, Ctx, Step};

/// `HATCH_SHARE_MAX_CODE_BYTES`.
pub const MAX_CODE_BYTES: usize = 80_000;
pub const MAX_FILENAME: usize = 120;
pub const MAX_LABEL: usize = 80;
pub const RESERVED_SLUGS: [&str; 1] = ["review-scientific-article"];
const TUST_MAX_FILES: usize = 58;

/// `hatchShareSlugValid($slug)`: `/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/` (no D: a final "\n" may follow).
pub fn slug_valid(slug: &str) -> bool {
    let b = pcre_dollar_body(slug).as_bytes();
    let alnum = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    match b.len() {
        1 => alnum(&b[0]),
        2..=40 => alnum(&b[0]) && alnum(&b[b.len() - 1]) && b[1..b.len() - 1].iter().all(|c| alnum(c) || *c == b'-'),
        _ => false,
    }
}

/// `hatchShareDir()`: made 0700 when missing, and chmod 0700 every time.
pub fn dir(ctx: &Ctx) -> PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/hatch-share");
    super::state_files::mkdir_0700(&dir);
    super::state_files::chmod(&dir, 0o700);
    dir
}

/// `hatchShareFile($slug)`.
pub fn file(ctx: &Ctx, slug: &str) -> PathBuf {
    dir(ctx).join(format!("{slug}.json"))
}

/// `hatchShareGet($slug) !== null` without Redis: the file holds JSON that decodes to an array.
pub fn exists(ctx: &Ctx, slug: &str) -> bool {
    if !slug_valid(slug) {
        return false;
    }
    let Ok(raw) = std::fs::read(file(ctx, slug)) else { return false };
    if raw.is_empty() {
        return false;
    }
    match hcs::decode_php(&raw) {
        Step::Go(v) => v.is_some(),
        Step::Halt(_) => false,
        // serde_json cannot read it (deep nesting, a number past float range): PHP's json_decode returns an array
        // exactly when the document is one, i.e. starts with a bracket.
        Step::Php => matches!(raw.iter().find(|b| !matches!(b, b' ' | b'\t' | b'\n' | b'\r')), Some(b'[') | Some(b'{')),
    }
}

/// `hatchTustTextValid($value, $maxBytes, $allowEmpty)` (a decoded JSON string is always valid UTF-8).
pub fn text_valid(value: Option<&Value>, max: usize, allow_empty: bool) -> bool {
    match value {
        Some(Value::String(s)) => (allow_empty || !s.is_empty()) && s.len() <= max && !s.bytes().any(|b| b < 0x20 || b == 0x7f),
        _ => false,
    }
}

/// The entries of a decoded PHP array when `array_is_list()` holds for it.
fn as_list(v: &Value) -> Option<Vec<&Value>> {
    match v {
        Value::Array(items) => Some(items.iter().collect()),
        Value::Object(map) => map.iter().enumerate().all(|(i, (k, _))| *k == i.to_string()).then(|| map.values().collect()),
        _ => None,
    }
}

/// `array_diff(array_keys($a), $allowed) === []` for a decoded PHP array.
pub fn keys_within(v: &Value, allowed: &[&str]) -> bool {
    match v {
        Value::Object(map) => map.keys().all(|k| allowed.contains(&k.as_str())),
        Value::Array(items) => items.iter().enumerate().all(|(i, _)| allowed.contains(&i.to_string().as_str())),
        _ => true,
    }
}

/// `hatchShareTustFiles($incoming)`.
pub fn tust_files(incoming: Option<&Value>) -> Option<Vec<Value>> {
    let list = as_list(incoming?)?;
    if list.is_empty() || list.len() > TUST_MAX_FILES {
        return None;
    }
    let mut files = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let mut total = 0usize;
    for file in list {
        if !(file.is_object() || file.is_array()) || !keys_within(file, &["id", "filename", "label", "lang", "code"]) {
            return None;
        }
        let get = |k: &str| super::router_steps::php_index(file, k);
        if !text_valid(get("id"), 40, false) {
            return None;
        }
        let id = get("id")?.as_str()?.to_string();
        let ib = id.as_bytes();
        if !(ib[0].is_ascii_alphanumeric() && ib.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'-')) {
            return None;
        }
        if seen.contains(&id) {
            return None;
        }
        if !text_valid(get("filename"), 120, false) {
            return None;
        }
        let filename = get("filename")?.as_str()?.to_string();
        if filename.contains(['/', '\\']) || filename == "." || filename == ".." {
            return None;
        }
        if !text_valid(get("label"), 80, true) || !text_valid(get("lang"), 40, true) {
            return None;
        }
        let code = match get("code") {
            Some(Value::String(c)) => c.clone(),
            _ => return None,
        };
        total += code.len();
        if total > MAX_CODE_BYTES {
            return None;
        }
        seen.push(id.clone());
        files.push(json!({"id": id, "filename": filename, "label": get("label")?, "lang": get("lang")?, "code": code}));
    }
    Some(files)
}

/// What `hatchShareCreate()` returned.
#[derive(Debug, PartialEq, Eq)]
pub enum Created {
    Created,
    Taken,
    Error,
}

/// `hatchShareCreate($slug, $payload)` without Redis, for a payload the route has already built and checked (the
/// lib's own checks pass for it). `json` is `json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)`,
/// `None` where it returned false.
pub fn create(ctx: &Ctx, slug: &str, json: Option<Vec<u8>>) -> Created {
    if RESERVED_SLUGS.contains(&slug) {
        return Created::Taken;
    }
    let Some(json) = json else { return Created::Error };
    let path = file(ctx, slug);
    let Ok(mut fh) = OpenOptions::new().write(true).create_new(true).open(&path) else {
        return if file(ctx, slug).is_file() { Created::Taken } else { Created::Error };
    };
    let complete = fh.write_all(&json).is_ok() && fh.flush().is_ok();
    drop(fh);
    if complete {
        Created::Created
    } else {
        let _ = std::fs::remove_file(file(ctx, slug));
        Created::Error
    }
}

/// `hatchShareTustPayload()`'s order for a Tust payload: version, kind, files, label, ownerUid, createdAt.
pub fn tust_payload(files: Vec<Value>, label: &Value, owner: &Value, created_at: &str) -> Value {
    let mut m = Map::new();
    m.insert("version".into(), json!(1));
    m.insert("kind".into(), json!("tust"));
    m.insert("files".into(), Value::Array(files));
    m.insert("label".into(), label.clone());
    m.insert("ownerUid".into(), owner.clone());
    m.insert("createdAt".into(), json!(created_at));
    Value::Object(m)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs() {
        for ok in ["a", "ab", "a-b", "0", "abc\n", &"a".repeat(40)] {
            assert!(slug_valid(ok), "{ok:?}");
        }
        for bad in ["", "-a", "a-", "A", "a_b", &"a".repeat(41), "a\n\n", "\na"] {
            assert!(!slug_valid(bad), "{bad:?}");
        }
    }

    #[test]
    fn tust() {
        let one = json!([{"id": "a1", "filename": "x.rs", "label": "", "lang": "rust", "code": "fn main(){}"}]);
        assert_eq!(tust_files(Some(&one)).unwrap().len(), 1);
        assert!(tust_files(Some(&json!([]))).is_none());
        assert!(tust_files(Some(&json!([{"id": "a1", "filename": "a/b", "label": "", "lang": "", "code": ""}]))).is_none());
        assert!(tust_files(Some(&json!([{"id": "_a", "filename": "b", "label": "", "lang": "", "code": ""}]))).is_none());
        assert!(tust_files(Some(&json!([{"id": "a", "filename": "b", "label": "", "lang": "", "code": "", "x": 1}]))).is_none());
        let dup = json!([{"id": "a", "filename": "b", "label": "", "lang": "", "code": ""}, {"id": "a", "filename": "c", "label": "", "lang": "", "code": ""}]);
        assert!(tust_files(Some(&dup)).is_none());
        let keyed = json!({"0": {"id": "a", "filename": "b", "label": "", "lang": "", "code": ""}});
        assert!(tust_files(Some(&keyed)).is_some());
    }
}
