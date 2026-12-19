//! The Files terminal command's store (hashcod-files-cli-lib.php): file ↔ account links, the `hcf_…` tokens and the
//! package served at `/npm/hashcod-files.tgz`.
//!
//! The store is PHP's local one (`data_storage/files-cli/<sha256(key)>.json`, read-modify-write under `flock`), used
//! when the shared KV (PostgreSQL) is not configured; callers hand the request to PHP when it is. Values are written as
//! PHP's `json_encode($v, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)`.

use std::path::PathBuf;

use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::state_files::{mkdir_0700, Locked};
use super::{hcs, secrets_data, Ctx, Step};
use crate::step;

/// `HFCLI_MAX_TOKENS`.
pub const MAX_TOKENS: usize = 5;
const MAX_LINKS: usize = 5000;
pub const PACKAGE: &str = "hashcod-files";
pub const VERSION: &str = "1.0.0";
/// `HFCLI_FILES`.
pub const PACKAGE_FILES: [&str; 4] = ["package.json", "bin/hashcod-files.js", "README.md", "LICENSE"];

/// The store could not be opened (`RuntimeException('files_cli_store')`).
#[derive(Debug)]
pub struct StoreError;

fn sha256_hex(s: &[u8]) -> String {
    Sha256::digest(s).iter().map(|b| format!("{b:02x}")).collect()
}

/// `hfcliFile($key)` (the directory is made 0700 when missing).
pub fn file(ctx: &Ctx, key: &str) -> PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/files-cli");
    mkdir_0700(&dir);
    dir.join(format!("{}.json", sha256_hex(key.as_bytes())))
}

/// `hfcliGet($key)`: the stored PHP array, `None` when missing or not an array. `Php` where serde_json cannot read it.
pub fn get(ctx: &Ctx, key: &str) -> Step<Option<Value>> {
    let path = file(ctx, key);
    if !path.is_file() {
        return Step::Go(None);
    }
    let raw = std::fs::read(&path).unwrap_or_default();
    hcs::decode_php(&raw)
}

/// `hfcliUpdate($key, $fn)`: `$fn` gets the current array (or `None`) and returns the new one (`None` deletes the file).
pub fn update(ctx: &Ctx, key: &str, f: impl FnOnce(Option<Value>) -> Option<Value>) -> Step<Result<Option<Value>, StoreError>> {
    let path = file(ctx, key);
    let Some(mut locked) = Locked::open(&path) else { return Step::Go(Err(StoreError)) };
    let raw = locked.read_all();
    let current = step!(hcs::decode_php(&raw));
    let result = f(current);
    match &result {
        Some(v) => locked.replace(&hcs::encode_php(v).unwrap_or_default()),
        None => locked.replace(b""),
    }
    drop(locked);
    if result.is_none() {
        let _ = std::fs::remove_file(&path);
    }
    Step::Go(Ok(result))
}

/* ---------- PHP arrays ---------- */

/// Whether a JSON object key is an integer key in PHP (`"5"`, `"-3"`, not `"05"` or `"-0"`).
fn int_key(k: &str) -> bool {
    let digits = k.strip_prefix('-').unwrap_or(k);
    !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit())
        && (digits == "0" && !k.starts_with('-') || !digits.starts_with('0'))
        && k.parse::<i64>().is_ok()
}

/// `(array)$v` as `(string key or None, value)` entries.
fn entries(v: Option<&Value>) -> Vec<(Option<String>, Value)> {
    match v {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(items)) => items.iter().map(|x| (None, x.clone())).collect(),
        Some(Value::Object(m)) => m.iter().map(|(k, x)| ((!int_key(k)).then(|| k.clone()), x.clone())).collect(),
        Some(other) => vec![(None, other.clone())],
    }
}

/// `array_merge($a, $b)`: integer keys renumbered and appended, string keys of `$b` replace those of `$a` in place.
fn merge(mut a: Vec<(Option<String>, Value)>, b: Vec<(Option<String>, Value)>) -> Vec<(Option<String>, Value)> {
    for (k, v) in b {
        match k.as_ref().and_then(|k| a.iter().position(|(x, _)| x.as_ref() == Some(k))) {
            Some(i) => a[i].1 = v,
            None => a.push((k, v)),
        }
    }
    a
}

/// The strings among an array's values, in order (`array_values(array_filter(…, 'is_string'))`).
fn strings(e: Vec<(Option<String>, Value)>) -> Vec<String> {
    e.into_iter().filter_map(|(_, v)| v.as_str().map(str::to_string)).collect()
}

/// `$data['ids'] ?? []` (and the like) of a stored array.
fn field<'a>(data: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    data.and_then(|d| super::router_steps::php_index(d, key))
}

/* ---------- links ---------- */

/// `hfcliValidFileId($id)`: `/^[A-Za-z0-9_-]{8,80}$/D`.
pub fn valid_file_id(id: &str) -> bool {
    (8..=80).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `hfcliPeriodId($periodToken)`.
pub fn period_id(token: &str) -> Option<String> {
    let id = token.split('.').next().unwrap_or("");
    (id.len() == 36 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-')).then(|| id.to_string())
}

/// `hfcliAddLink($ownerKey, $fileId)`.
pub fn add_link(ctx: &Ctx, owner_key: &str, file_id: &str) -> Step<Result<(), StoreError>> {
    let r = step!(update(ctx, owner_key, |data| {
        let mut ids = strings(entries(field(data.as_ref(), "ids")));
        if !ids.iter().any(|x| x == file_id) {
            ids.push(file_id.to_string());
        }
        let skip = ids.len().saturating_sub(MAX_LINKS);
        Some(json!({"ids": ids[skip..]}))
    }));
    Step::Go(r.map(|_| ()))
}

/// `hfcliOwnedIds($uid, $periodToken)`.
pub fn owned_ids(ctx: &Ctx, uid: &str, period_token: Option<&str>) -> Step<Vec<String>> {
    let own = step!(get(ctx, &format!("owner:u:{uid}")));
    let mut ids = entries(field(own.as_ref(), "ids"));
    if let Some(period) = period_token.and_then(period_id) {
        let by_period = step!(get(ctx, &format!("owner:p:{period}")));
        ids = merge(ids, entries(field(by_period.as_ref(), "ids")));
    }
    let mut out: Vec<String> = Vec::new();
    for id in strings(ids) {
        if !out.contains(&id) {
            out.push(id);
        }
    }
    Step::Go(out)
}

/// `hfcliLink($uid, $fileId)`.
pub fn link(ctx: &Ctx, uid: &str, file_id: &str) -> Step<Result<(), StoreError>> {
    if !valid_file_id(file_id) {
        return Step::Go(Ok(()));
    }
    add_link(ctx, &format!("owner:u:{uid}"), file_id)
}

/* ---------- tokens ---------- */

/// `hfcliTokenHash($token)`.
pub fn token_hash(token: &str) -> String {
    sha256_hex(format!("hashcod-files-cli|{token}").as_bytes())
}

/// `hfcliB64($raw)`.
fn b64(raw: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw)
}

/// What `hfcliCreateToken` ended in.
pub enum CreateResult {
    Created { token: String, id: String },
    /// `LengthException`: the account already has `MAX_TOKENS`.
    Full,
    Store,
}

/// `hfcliCreateToken($uid, $dni, $periodToken, $label)`. `key`: `secretsDataKey()`, needed when the period is not empty.
pub fn create_token(ctx: &Ctx, uid: &str, dni: &str, period_token: &str, label: &str, key: Option<&[u8; 32]>, now: i64) -> Step<CreateResult> {
    let mut raw = [0u8; 24];
    getrandom::getrandom(&mut raw).expect("the OS random source is available");
    let token = format!("hcf_{}", b64(&raw));
    let hash = token_hash(&token);
    let id = hash[..12].to_string();
    let period = if period_token.is_empty() {
        String::new()
    } else {
        let Some(key) = key else { return Step::Php };
        secrets_data::encrypt(key, period_token.as_bytes())
    };
    let last4 = token[token.len() - 4..].to_string();
    let mut record = Map::new();
    record.insert("uid".into(), json!(uid));
    record.insert("dni".into(), json!(dni));
    record.insert("period".into(), json!(period));
    record.insert("label".into(), json!(label));
    record.insert("created".into(), json!(now));
    record.insert("lastUsed".into(), json!(0));
    record.insert("last4".into(), json!(last4));
    record.insert("id".into(), json!(id));
    let mut added = false;
    let item = json!({"id": id, "label": label, "created": now, "last4": last4});
    let r = step!(update(ctx, &format!("tokens:{uid}"), |data| {
        let mut list: Vec<Value> = entries(field(data.as_ref(), "list")).into_iter().map(|(_, v)| v).filter(|v| v.is_object() || v.is_array()).collect();
        if list.len() >= MAX_TOKENS {
            return data;
        }
        list.push(item);
        added = true;
        Some(json!({"list": list}))
    }));
    if r.is_err() {
        return Step::Go(CreateResult::Store);
    }
    if !added {
        return Step::Go(CreateResult::Full);
    }
    if step!(update(ctx, &format!("token:{hash}"), |_| Some(Value::Object(record)))).is_err() {
        return Step::Go(CreateResult::Store);
    }
    Step::Go(CreateResult::Created { token, id })
}

/// `hfcliTokens($uid)`.
pub fn tokens(ctx: &Ctx, uid: &str) -> Step<Vec<Value>> {
    let data = step!(get(ctx, &format!("tokens:{uid}")));
    let mut out = Vec::new();
    for (_, item) in entries(field(data.as_ref(), "list")) {
        if !(item.is_object() || item.is_array()) {
            continue;
        }
        let f = |k: &str| super::router_steps::php_index(&item, k);
        out.push(json!({
            "id": php_strval(f("id")),
            "label": php_strval(f("label")),
            "created": super::router_steps::php_intval(f("created").unwrap_or(&Value::Null)),
            "last4": php_strval(f("last4")),
        }));
    }
    Step::Go(out)
}

/// `hfcliRevoke($uid, $id)`.
pub fn revoke(ctx: &Ctx, uid: &str, id: &str, now: i64) -> Step<Result<bool, StoreError>> {
    let mut found = false;
    let r = step!(update(ctx, &format!("tokens:{uid}"), |data| {
        let mut list = Vec::new();
        for (_, item) in entries(field(data.as_ref(), "list")) {
            if !(item.is_object() || item.is_array()) {
                continue;
            }
            if super::router_steps::php_index(&item, "id") == Some(&json!(id)) {
                found = true;
                continue;
            }
            list.push(item);
        }
        Some(json!({"list": list}))
    }));
    if r.is_err() {
        return Step::Go(Err(StoreError));
    }
    if found && step!(update(ctx, &format!("revoked:{id}"), |_| Some(json!({"at": now})))).is_err() {
        return Step::Go(Err(StoreError));
    }
    Step::Go(Ok(found))
}

/// `/^hcf_[A-Za-z0-9_-]{32}$/D`.
pub fn token_shape(token: &str) -> bool {
    token.len() == 36 && token.starts_with("hcf_") && token.bytes().skip(4).all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A token's record as `hfcliAuth` reads it, before it touches anything: the record (with `periodToken`) or `None`.
/// `key`: `secretsDataKey()`; `Php` when the record's period needs it and it is not available.
pub fn auth_peek(ctx: &Ctx, token: &str, key: Option<&[u8; 32]>) -> Step<Option<Map<String, Value>>> {
    if !token_shape(token) {
        return Step::Go(None);
    }
    let hash = token_hash(token);
    let Some(Value::Object(mut record)) = step!(get(ctx, &format!("token:{hash}"))) else {
        // A list never has a string `uid`.
        return Step::Go(None);
    };
    if !record.get("uid").is_some_and(Value::is_string) {
        return Step::Go(None);
    }
    let rid = php_strval(record.get("id").filter(|v| !v.is_null()));
    if step!(get(ctx, &format!("revoked:{rid}"))).is_some() {
        return Step::Go(None);
    }
    let period = record.get("period").filter(|v| !v.is_null()).cloned().unwrap_or(json!(""));
    let period_token = if period == json!("") {
        String::new()
    } else {
        let Some(key) = key else { return Step::Php };
        let plain = secrets_data::decrypt(key, php_strval(Some(&period)).as_bytes());
        match plain.ok().map(String::from_utf8) {
            Some(Ok(s)) => s,
            _ => return Step::Php, // bytes a Rust string cannot carry, or lengths OpenSSL reads differently
        }
    };
    record.insert("periodToken".into(), json!(period_token));
    Step::Go(Some(record))
}

/// `hfcliAuth($token)`: `auth_peek`, then the `lastUsed` update (at most every 5 minutes).
pub fn auth(ctx: &Ctx, token: &str, key: Option<&[u8; 32]>, now: i64) -> Step<Result<Option<Map<String, Value>>, StoreError>> {
    let Some(record) = step!(auth_peek(ctx, token, key)) else { return Step::Go(Ok(None)) };
    let last = super::router_steps::php_intval(record.get("lastUsed").unwrap_or(&Value::Null));
    if now - last > 300 {
        let hash = token_hash(token);
        let r = step!(update(ctx, &format!("token:{hash}"), |data| {
            let mut data = data?;
            match &mut data {
                Value::Object(m) => {
                    m.insert("lastUsed".into(), json!(now));
                }
                Value::Array(items) => {
                    let mut m: Map<String, Value> = std::mem::take(items).into_iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect();
                    m.insert("lastUsed".into(), json!(now));
                    data = Value::Object(m);
                }
                _ => {}
            }
            Some(data)
        }));
        if r.is_err() {
            return Step::Go(Err(StoreError));
        }
    }
    Step::Go(Ok(Some(record)))
}

/* ---------- PHP's string forms ---------- */

/// `(string)$v` for a decoded value, floats as PHP 8 writes them (`precision = 14`).
pub fn php_strval(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => String::new(),
        Some(Value::Bool(true)) => "1".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) => i.to_string(),
            None => php_float_str(n.as_f64().unwrap_or(0.0)),
        },
        Some(Value::Array(_)) | Some(Value::Object(_)) => "Array".into(),
    }
}

/// `(string)$float` with PHP's default `precision = 14` (`%.14G`, `E+N` exponents, `-0` for negative zero).
pub fn php_float_str(f: f64) -> String {
    if f.is_nan() {
        return "NAN".into();
    }
    if f.is_infinite() {
        return if f > 0.0 { "INF".into() } else { "-INF".into() };
    }
    if f == 0.0 {
        return if f.is_sign_negative() { "-0".into() } else { "0".into() };
    }
    let sci = format!("{:.13e}", f); // d.ddddddddddddde±x: 14 significant digits
    let (mantissa, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let negative = mantissa.starts_with('-');
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let digits = digits.trim_end_matches('0');
    let digits = if digits.is_empty() { "0" } else { digits };
    let sign = if negative { "-" } else { "" };
    if exp < -4 || exp >= 14 {
        let (first, rest) = digits.split_at(1);
        let rest = if rest.is_empty() { "0" } else { rest };
        let esign = if exp < 0 { "-" } else { "+" };
        return format!("{sign}{first}.{rest}E{esign}{}", exp.abs());
    }
    if exp < 0 {
        return format!("{sign}0.{}{digits}", "0".repeat((-exp - 1) as usize));
    }
    let int_len = exp as usize + 1;
    if digits.len() <= int_len {
        format!("{sign}{digits}{}", "0".repeat(int_len - digits.len()))
    } else {
        format!("{sign}{}.{}", &digits[..int_len], &digits[int_len..])
    }
}

/* ---------- the npm package ---------- */

/// `hfcliOrigin()`: `HASHCOD_PUBLIC_ORIGIN` (process environment, as `getenv`) when it is an https origin, else the
/// request's Host when it looks like one, else the platform's domain.
pub fn origin(ctx: &Ctx) -> String {
    let env = std::env::var("HASHCOD_PUBLIC_ORIGIN").unwrap_or_default();
    let origin = super::router_steps::php_trim(&env).trim_end_matches('/');
    if origin_valid(origin) {
        return origin.to_string();
    }
    let host = super::router_steps::server_var(ctx, "HTTP_HOST").unwrap_or_default().to_ascii_lowercase();
    let host = if host_valid(&host) { host } else { "hashcodcodespace.dev".to_string() };
    format!("https://{host}")
}

/// `[a-z0-9.-]{1,120}(:\d{1,5})?` with PCRE's `$` (a final "\n" may follow); `ci`: also upper case.
fn host_port_valid(s: &str, ci: bool) -> bool {
    let s = super::router_steps::pcre_dollar_body(s);
    let ok_host = |h: &str| {
        (1..=120).contains(&h.len()) && h.bytes().all(|b| b.is_ascii_digit() || b == b'.' || b == b'-' || b.is_ascii_lowercase() || (ci && b.is_ascii_uppercase()))
    };
    if ok_host(s) {
        return true;
    }
    match s.rsplit_once(':') {
        Some((h, p)) => ok_host(h) && (1..=5).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()),
        None => false,
    }
}

fn origin_valid(origin: &str) -> bool {
    origin.len() >= 8 && origin.as_bytes()[..8].eq_ignore_ascii_case(b"https://") && host_port_valid(&origin[8..], true)
}

fn host_valid(host: &str) -> bool {
    host_port_valid(host, false)
}

/// `constanciaSdkTarHeader($name, $size, $mode)` (constancia-sdk.php): a ustar header with npm's fixed mtime.
pub fn tar_header(name: &str, size: usize, mode: u32) -> Vec<u8> {
    let mut h = name.as_bytes().to_vec();
    while h.len() < 100 {
        h.push(0);
    }
    h.extend_from_slice(format!("{mode:07o}\0{:07o}\0{:07o}\0{size:011o}\0{:011o}\0", 0, 0, 499_162_500).as_bytes());
    h.extend_from_slice(b"        0");
    h.extend_from_slice(&[0u8; 100]);
    h.extend_from_slice(b"ustar\x0000");
    h.extend_from_slice(&[0u8; 32 + 32 + 8 + 8 + 155]);
    while h.len() < 512 {
        h.push(0);
    }
    let sum: u64 = h.iter().map(|&b| b as u64).sum();
    let check = format!("{sum:06o}\0 ");
    h.splice(148..156, check.into_bytes());
    h
}

/// `hfcliTarball($origin)`: the package's files under `package/`, plus `origin.json`, gzip-compressed as PHP's
/// `gzencode($tar, 9)`. `None` where the archive is too large for `zlib_gzip`.
pub fn tarball(app_dir: &std::path::Path, origin: &str) -> Option<Vec<u8>> {
    let mut files: Vec<(String, Vec<u8>)> = PACKAGE_FILES
        .iter()
        .map(|f| (f.to_string(), std::fs::read(app_dir.join("cli/hashcod-files").join(f)).unwrap_or_default()))
        .collect();
    let mut origin_json = crate::seal::php_json(&json!({"origin": origin}));
    origin_json.push(b'\n');
    files.push(("origin.json".into(), origin_json));
    let mut tar = Vec::new();
    for (name, data) in &files {
        let mode = if name.starts_with("bin/") { 0o755 } else { 0o644 };
        tar.extend_from_slice(&tar_header(&format!("package/{name}"), data.len(), mode));
        tar.extend_from_slice(data);
        tar.extend(std::iter::repeat_n(0u8, (512 - data.len() % 512) % 512));
    }
    tar.extend_from_slice(&[0u8; 1024]);
    super::zlib_gzip::gzencode9(&tar)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn floats_as_php_strings() {
        for (f, s) in [
            (1.5, "1.5"),
            (0.1 + 0.2, "0.3"),
            (1e20, "1.0E+20"),
            (1.5e-7, "1.5E-7"),
            (123456789012345.0, "1.2345678901234E+14"),
            (12345678901234.0, "12345678901234"),
            (0.0001, "0.0001"),
            (0.00001, "1.0E-5"),
            (-2.5, "-2.5"),
            (100.0, "100"),
        ] {
            assert_eq!(php_float_str(f), s, "{f}");
        }
    }

    #[test]
    fn keys_and_merge() {
        assert!(int_key("0") && int_key("12") && int_key("-3"));
        assert!(!int_key("05") && !int_key("-0") && !int_key("a") && !int_key(""));
        let a = entries(Some(&json!({"x": "1", "0": "2"})));
        let b = entries(Some(&json!({"x": "3", "1": "4"})));
        assert_eq!(strings(merge(a, b)), vec!["3", "2", "4"]);
        assert_eq!(strings(entries(Some(&json!("solo")))), vec!["solo"]);
    }

    #[test]
    fn shapes() {
        assert!(token_shape(&format!("hcf_{}", "a".repeat(32))));
        assert!(!token_shape(&format!("hcf_{}", "a".repeat(31))));
        assert!(valid_file_id("abcdefgh") && !valid_file_id("abc"));
        assert_eq!(period_id("0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b.xyz").as_deref(), Some("0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b"));
        assert!(origin_valid("https://Example.com:8443") && !origin_valid("http://example.com"));
        assert!(host_valid("example.com") && !host_valid("Example.com") && !host_valid("a b"));
    }
}
