//! The daily journal (platform-journal-lib.php, docs/JOURNAL.md): one signed, append-only JSONL file per owner under
//! `data_storage/platform-journal/<sha256(owner)>.jsonl`, each record chained to the previous one by its hash and signed
//! with HMAC-SHA256 under a key derived (HKDF) from the platform secret.
//!
//! The file is shared with PHP, which keeps appending to it (Toolbook tools, Files uploads): appends take the same
//! exclusive `flock` PHP takes on the same file, and records are written byte for byte as PHP's `json_encode` writes them.
//!
//! Only the file store is reproduced. With the shared PostgreSQL store on (`sharedKvEnabled()`), callers hand the request
//! to PHP. Reads are strict: a file holding anything PHP did not write itself (a broken line, a value of another type)
//! answers `None`, so the caller can hand the request to PHP before any side effect.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};

use chrono::DateTime;
use chrono_tz::Tz;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::auth::{self, Session};
use super::{Ctx, Step};
use crate::seal::Secret;
use crate::step;

type HmacSha256 = Hmac<Sha256>;

const ZERO_HASH: &str = "0000000000000000000000000000000000000000000000000000000000000000";
/// The largest instant (9999-12-31 23:59:59 UTC) whose dates read the same in PHP and chrono.
pub const MAX_T: i64 = 253_402_300_799;

// ---------------------------------------------------------------------------------------------------------------------
// PHP number helpers shared by the journal, the peak card and the habit planner

/// PHP 8.3's `round($value, $places)` (`_php_math_round`, PHP_ROUND_HALF_UP, with its pre-rounding).
pub fn php_round(value: f64, places: i32) -> f64 {
    if !value.is_finite() || value == 0.0 {
        return value;
    }
    let helper = |v: f64| if v >= 0.0 { (v + 0.5).floor() } else { (v - 0.5).ceil() };
    let intpow10 = |p: i32| if !(0..=22).contains(&p) { 10f64.powi(p) } else { [1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22][p as usize] };
    let precision_places = 14 - value.abs().log10().floor() as i32;
    let f1 = intpow10(places.abs());
    let mut tmp;
    if precision_places > places && precision_places - 15 < places {
        let use_precision = precision_places.max(-(4 * 15));
        let basic = if use_precision >= 0 { value * intpow10(use_precision) } else { value / intpow10(-use_precision) };
        tmp = helper(basic);
        let use_precision = (places - use_precision).max(-(4 * 15));
        tmp /= intpow10(use_precision.abs());
    } else {
        tmp = if places >= 0 { value * f1 } else { value / f1 };
        if tmp.abs() >= 1e15 {
            return value;
        }
    }
    tmp = helper(tmp);
    if places > 0 {
        tmp / f1
    } else {
        tmp * f1
    }
}

/// A PHP float as `json_encode` writes it without JSON_PRESERVE_ZERO_FRACTION (`5.0` is `5`), for the values whose text
/// is the same in PHP and serde_json. `None` for the others (-0, magnitudes from 1e15 or below 1e-4, NaN, INF).
pub fn php_float(f: f64) -> Option<Value> {
    if !f.is_finite() || f.abs() >= 1e15 || (f == 0.0 && f.is_sign_negative()) || (f != 0.0 && f.abs() < 1e-4) {
        return None;
    }
    if f.fract() == 0.0 {
        Some(json!(f as i64))
    } else {
        serde_json::Number::from_f64(f).map(Value::Number)
    }
}

/// Opens (creating it) and exclusively locks a data file the way PHP's `fopen($f, 'c+')` + `flock(LOCK_EX)` does.
pub fn open_locked(path: &Path) -> std::io::Result<File> {
    let file = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(path)?;
    file.lock()?;
    Ok(file)
}

/// `if (!is_dir($dir)) @mkdir($dir, 0700, true);`
pub fn ensure_dir(dir: &Path) {
    if !dir.is_dir() {
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir);
    }
}

pub fn sha256_hex(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

// ---------------------------------------------------------------------------------------------------------------------
// Keys, owners, signatures

/// `pjMacKey()`: `hash_hkdf('sha256', mldsaAccessSecret(), 32, 'hashcod-journal-v1')` (empty salt).
pub fn mac_key(secret: &Secret) -> [u8; 32] {
    let mut extract = HmacSha256::new_from_slice(&[0u8; 32]).expect("any key length works");
    extract.update(secret.key_bytes());
    let prk = extract.finalize().into_bytes();
    let mut expand = HmacSha256::new_from_slice(&prk).expect("any key length works");
    expand.update(b"hashcod-journal-v1");
    expand.update(&[1u8]);
    expand.finalize().into_bytes().into()
}

/// `pjValidOwner()`: `u:<uuid-ish>` or `v:<32 hex>`.
pub fn valid_owner(owner: &str) -> bool {
    if let Some(rest) = owner.strip_prefix("u:") {
        return rest.len() == 36 && rest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-');
    }
    if let Some(rest) = owner.strip_prefix("v:") {
        return rest.len() == 32 && rest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    }
    false
}

/// `pjOwner()` given the request's `hashcodAuthSession()`: the account (`u:`), or else this browser's visitor id (`v:`),
/// which may issue a new visitor cookie into `ctx.out` exactly as `platformVisitorId()` does.
pub fn owner(ctx: &mut Ctx, session: Option<&Session>) -> Step<String> {
    if let Some(s) = session.filter(|s| s.guest_until == 0) {
        return Step::Go(format!("u:{}", s.uid.to_lowercase()));
    }
    Step::Go(format!("v:{}", step!(auth::visitor_id(ctx))))
}

/// The owner `pjOwner()` will find for this request, without touching `ctx` (no cookie is issued): `Php` exactly where
/// `pjOwner()` would. For a browser without a valid visitor cookie the id is a fresh random one (it owns no file).
pub fn peek_owner(ctx: &Ctx) -> Step<String> {
    let session = step!(auth::auth_session(ctx));
    let mut scratch = scratch(ctx);
    owner(&mut scratch, session.as_ref())
}

/// A copy of the request whose writes (headers, cookies) go nowhere.
pub fn scratch(ctx: &Ctx) -> Ctx {
    Ctx {
        method: ctx.method.clone(),
        path: ctx.path.clone(),
        query: ctx.query.clone(),
        headers: ctx.headers.clone(),
        remote_addr: ctx.remote_addr,
        cookies: ctx.cookies.clone(),
        body: Vec::new(),
        out: super::Reply::new(),
        env: ctx.env.clone(),
    }
}

/// `number_format((float)$usd, 2, '.', '')`.
fn money(usd: f64) -> String {
    let r = php_round(usd, 2);
    let s = format!("{r:.2}");
    if s.starts_with('-') && s[1..].bytes().all(|b| b == b'0' || b == b'.') {
        s[1..].to_string()
    } else {
        s
    }
}

/// `pjSign()`: HMAC over seq, t, kind, label, usd (2 decimals) and the previous hash, joined by U+001F.
pub fn sign(key: &[u8; 32], seq: i64, t: i64, kind: &str, label: &str, usd: f64, prev: &str) -> String {
    let joined = [seq.to_string(), t.to_string(), kind.to_string(), label.to_string(), money(usd), prev.to_string()].join("\x1f");
    let mut mac = HmacSha256::new_from_slice(key).expect("any key length works");
    mac.update(joined.as_bytes());
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn file(app_dir: &Path, owner: &str) -> PathBuf {
    app_dir.join("data_storage/platform-journal").join(format!("{}.jsonl", sha256_hex(owner.as_bytes())))
}

// ---------------------------------------------------------------------------------------------------------------------
// Records

/// One record as `pjEntries()` returns it from the file store.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub seq: i64,
    pub t: i64,
    pub kind: String,
    pub label: String,
    pub usd: f64,
    pub prev: String,
    pub hash: String,
}

/// The lines PHP keeps: `array_filter(explode("\n", $raw))` drops "" and "0".
fn php_lines(raw: &str) -> impl Iterator<Item = &str> {
    raw.split('\n').filter(|l| !l.is_empty() && *l != "0")
}

/// A record exactly of the shape PHP writes; `None` for anything else.
fn strict_entry(v: &Map<String, Value>) -> Option<Entry> {
    let seq = v.get("seq")?.as_i64()?;
    let t = v.get("t")?.as_i64().filter(|t| (0..=MAX_T).contains(t))?;
    let kind = v.get("kind")?.as_str()?.to_string();
    let label = v.get("label")?.as_str()?.to_string();
    let usd = match v.get("usd")? {
        Value::Number(n) => n.as_i64().map(|i| i as f64).or_else(|| if n.is_f64() { n.as_f64() } else { None })?,
        _ => return None,
    };
    // Prices are never negative, tiny or huge: such values would print differently (or as -0) on the two sides.
    if !(usd == 0.0 && usd.is_sign_positive() || (1e-4..1e12).contains(&usd)) {
        return None;
    }
    let prev = v.get("prev")?.as_str().filter(|s| s.is_ascii())?.to_string();
    let hash = v.get("hash")?.as_str().filter(|s| s.is_ascii())?.to_string();
    Some(Entry { seq, t, kind, label, usd, prev, hash })
}

/// `pjFile()` creates the directory whenever it names a file: callers standing for a PHP read call this first.
pub fn ensure_store(app_dir: &Path) {
    ensure_dir(&app_dir.join("data_storage/platform-journal"));
}

/// `pjEntries($owner)` for the file store: the records in order and the head (the last record's seq and hash).
/// `None` when the file holds anything PHP would read differently than this port (see `strict_entry`). Creates nothing.
pub fn entries(app_dir: &Path, owner: &str) -> Option<(Vec<Entry>, Option<(i64, String)>)> {
    if !valid_owner(owner) {
        return Some((Vec::new(), None));
    }
    let path = file(app_dir, owner);
    let raw = if path.is_file() {
        match std::fs::read(&path) {
            Ok(b) => String::from_utf8(b).ok()?,
            Err(_) => String::new(),
        }
    } else {
        String::new()
    };
    let mut out = Vec::new();
    for line in php_lines(&raw) {
        match serde_json::from_str::<Value>(line).ok()? {
            Value::Object(map) => out.push(strict_entry(&map)?),
            Value::Array(_) => return None,
            _ => {} // a scalar is not an array: PHP drops it
        }
    }
    let head = out.last().map(|e| (e.seq, e.hash.clone()));
    Some((out, head))
}

/// `pjVerify()`.
pub fn verify(key: &[u8; 32], entries: &[Entry], head: Option<&(i64, String)>) -> bool {
    let mut prev = ZERO_HASH.to_string();
    let mut seq = 0i64;
    for e in entries {
        if e.seq != seq + 1 || e.prev != prev || sign(key, e.seq, e.t, &e.kind, &e.label, e.usd, &prev) != e.hash {
            return false;
        }
        prev = e.hash.clone();
        seq += 1;
    }
    match head {
        None => seq == 0,
        Some((hs, hh)) => *hs == seq && *hh == prev,
    }
}

fn day_in(tz: &Tz, t: i64) -> String {
    DateTime::from_timestamp(t, 0).map(|d| d.with_timezone(tz).format("%Y-%m-%d").to_string()).unwrap_or_default()
}

/// `pjSummary($owner)` (30 days) over records already read, at instant `now` and in the visitor's time zone.
/// `None` only where a value would print differently in PHP (never for records `entries` accepted).
pub fn summary(key: &[u8; 32], owner: &str, entries: &[Entry], head: Option<&(i64, String)>, tz: &Tz, now: i64) -> Option<Map<String, Value>> {
    let mut by_day: Vec<(String, Vec<Value>, f64, i64)> = Vec::new();
    for e in entries {
        let day = day_in(tz, e.t);
        let idx = match by_day.iter().position(|(d, ..)| *d == day) {
            Some(i) => i,
            None => {
                by_day.push((day.clone(), Vec::new(), 0.0, 0));
                by_day.len() - 1
            }
        };
        let slot = &mut by_day[idx];
        slot.1.push(json!({"t": e.t, "kind": e.kind, "label": e.label, "usd": php_float(e.usd)?}));
        slot.2 = php_round(slot.2 + e.usd, 2);
        slot.3 += 1;
    }
    // krsort: day strings are never numeric, so this is a plain byte comparison, newest first (keys are unique).
    by_day.sort_by(|a, b| b.0.as_bytes().cmp(a.0.as_bytes()));
    let month = DateTime::from_timestamp(now, 0)?.format("%Y-%m").to_string();
    let month_sum: f64 = entries.iter().filter(|e| day_in(tz, e.t).starts_with(&month)).fold(0.0, |acc, e| acc + e.usd); // array_sum starts at int 0, not -0.0
    let mut days = Vec::new();
    for (day, list, usd, actions) in by_day.into_iter().take(30) {
        days.push(json!({"day": day, "entries": list, "usd": php_float(usd)?, "actions": actions}));
    }
    let mut out = Map::new();
    out.insert("owner".into(), json!(if owner.starts_with("u:") { "account" } else { "browser" }));
    out.insert("verified".into(), json!(verify(key, entries, head)));
    out.insert("count".into(), json!(entries.len()));
    out.insert("head".into(), head.map(|(_, h)| json!(&h[..h.len().min(12)])).unwrap_or(Value::Null));
    out.insert("today".into(), json!(day_in(tz, now)));
    out.insert("timeZone".into(), json!(tz.name()));
    out.insert("month".into(), json!(month));
    out.insert("monthUsd".into(), php_float(php_round(month_sum, 2))?);
    out.insert("days".into(), Value::Array(days));
    Some(out)
}

// ---------------------------------------------------------------------------------------------------------------------
// Appending

/// What the append found while holding the lock.
#[derive(Debug, PartialEq)]
pub enum Appended {
    /// The new record, as stored (with `once` when given).
    Added(Value),
    /// `$once` was already on file: nothing written.
    AlreadyThere,
    /// The owner or kind is not one PHP accepts, or the file could not be opened: nothing written (PHP returns null).
    Refused,
}

/// `(int)$v` for a decoded JSON value, for the cases a journal file can hold.
fn php_int(v: &Value) -> i64 {
    match v {
        Value::Number(n) => n.as_i64().unwrap_or_else(|| {
            let f = n.as_f64().unwrap_or(0.0);
            if f.is_finite() && f.abs() < 9.2e18 { f.trunc() as i64 } else { 0 }
        }),
        Value::Bool(b) => *b as i64,
        Value::String(s) => {
            let s = s.trim_start_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']);
            let (neg, digits) = match s.as_bytes().first() {
                Some(b'-') => (true, &s[1..]),
                Some(b'+') => (false, &s[1..]),
                _ => (false, s),
            };
            let n: i64 = digits.bytes().take_while(u8::is_ascii_digit).fold(0i64, |a, d| a.saturating_mul(10).saturating_add((d - b'0') as i64));
            if neg { -n } else { n }
        }
        Value::Array(a) => !a.is_empty() as i64,
        Value::Object(o) => !o.is_empty() as i64,
        Value::Null => 0,
    }
}

/// `(string)$v` of a decoded value, for the hash PHP chains onto.
fn php_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.as_i64().map(|i| i.to_string()).unwrap_or_else(|| n.to_string()),
        Value::Bool(true) => "1".into(),
        Value::Bool(false) | Value::Null => String::new(),
        Value::Array(_) | Value::Object(_) => "Array".into(),
    }
}

/// `pjAppend($owner, $kind, $label, $usd, $once)` for the file store, at instant `now`. The new record is chained to the
/// last line on file under PHP's exclusive lock, and written as PHP writes it (`JSON_UNESCAPED_UNICODE |
/// JSON_UNESCAPED_SLASHES`, then "\n").
pub fn append(app_dir: &Path, key: &[u8; 32], owner: &str, kind: &str, label: &str, usd: f64, once: Option<&str>, now: i64) -> Appended {
    if !valid_owner(owner) || !["visit", "raas", "upload"].contains(&kind) {
        return Appended::Refused;
    }
    ensure_store(app_dir);
    let Ok(mut fh) = open_locked(&file(app_dir, owner)) else { return Appended::Refused };
    let mut raw = Vec::new();
    let _ = fh.read_to_end(&mut raw);
    let raw = String::from_utf8_lossy(&raw).into_owned();
    let lines: Vec<&str> = php_lines(&raw).collect();
    let decode = |line: &str| serde_json::from_str::<Value>(line).ok();
    let last = lines.last().and_then(|l| decode(l));
    if let Some(once) = once {
        for line in &lines {
            if decode(line).and_then(|e| e.get("once").cloned()) == Some(Value::String(once.to_string())) {
                return Appended::AlreadyThere;
            }
        }
    }
    let field = |name: &str| last.as_ref().and_then(|l| l.get(name)).filter(|v| !v.is_null());
    let seq = field("seq").map(php_int).unwrap_or(0) + 1;
    let prev = field("hash").map(php_string).unwrap_or_else(|| ZERO_HASH.to_string());
    let label: String = label.chars().take(160).collect();
    let usd = php_round(usd, 2);
    let hash = sign(key, seq, now, kind, &label, usd, &prev);
    let mut stored = json!({"seq": seq, "t": now, "kind": kind, "label": label, "usd": php_float(usd).unwrap_or(json!(0)), "prev": prev, "hash": hash});
    if let Some(once) = once {
        stored["once"] = json!(once);
    }
    let mut line = crate::seal::php_json_unicode(&stored);
    line.push(b'\n');
    let _ = fh.seek(SeekFrom::End(0));
    let _ = fh.write_all(&line);
    let _ = fh.flush();
    Appended::Added(stored)
}

/// The visit record `platform-visits-api.php` adds once a day (errors are ignored there, as in PHP's try/catch).
pub fn append_visit(app_dir: &Path, key: &[u8; 32], owner: &str, day: &str, now: i64) -> Appended {
    append(app_dir, key, owner, "visit", "Entró a Hashcod Codespace", 0.0, Some(&format!("visit|{day}")), now)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounding_matches_php() {
        // php -r 'foreach ([...] as $v) echo json_encode(round($v, 2)), " ";'
        for (v, places, want) in [(1.005, 2, 1.01), (0.285, 2, 0.29), (1.955, 2, 1.96), (0.1 + 0.2, 2, 0.3), (2.5, 0, 3.0), (-2.5, 0, -3.0), (5.055, 2, 5.06), (52.25, 1, 52.3), (0.0, 2, 0.0)] {
            assert_eq!(php_round(v, places), want, "{v} {places}");
        }
    }

    #[test]
    fn floats_print_like_php() {
        assert_eq!(php_float(0.0), Some(json!(0)));
        assert_eq!(php_float(5.0), Some(json!(5)));
        assert_eq!(serde_json::to_string(&php_float(0.15).unwrap()).unwrap(), "0.15");
        assert_eq!(php_float(-0.0), None);
        assert_eq!(php_float(1e15), None);
        assert_eq!(php_float(1e-5), None);
    }

    #[test]
    fn owners_and_money() {
        assert!(valid_owner("v:0123456789abcdef0123456789abcdef"));
        assert!(valid_owner("u:0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b"));
        assert!(!valid_owner("v:0123456789ABCDEF0123456789abcdef"));
        assert!(!valid_owner("x:1"));
        assert_eq!(money(0.0), "0.00");
        assert_eq!(money(1.005), "1.01");
        assert_eq!(money(12345.6), "12345.60");
    }

    #[test]
    fn chain_appends_and_verifies() {
        let dir = tempfile::tempdir().unwrap();
        let key = mac_key(&Secret::from_value("0123456789abcdef0123456789abcdef0123456789abcdef"));
        let owner = "v:0123456789abcdef0123456789abcdef";
        assert!(matches!(append_visit(dir.path(), &key, owner, "2026-12-19", 1_797_700_000), Appended::Added(_)));
        assert_eq!(append_visit(dir.path(), &key, owner, "2026-12-19", 1_797_700_001), Appended::AlreadyThere);
        assert!(matches!(append(dir.path(), &key, owner, "raas", "Tool", 0.05, None, 1_797_700_002), Appended::Added(_)));
        assert_eq!(append(dir.path(), &key, "bad", "visit", "x", 0.0, None, 1), Appended::Refused);
        assert_eq!(append(dir.path(), &key, owner, "other", "x", 0.0, None, 1), Appended::Refused);
        let (list, head) = entries(dir.path(), owner).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[1].seq, 2);
        assert!(verify(&key, &list, head.as_ref()));
        let mut tampered = list.clone();
        tampered[0].label = "x".into();
        assert!(!verify(&key, &tampered, head.as_ref()));
        let raw = std::fs::read_to_string(file(dir.path(), owner)).unwrap();
        assert!(raw.lines().next().unwrap().contains(r#""usd":0,"prev":"000"#), "{raw}");
        assert!(raw.contains("Entró"));
        // a broken line makes the strict read hand over to PHP
        std::fs::write(file(dir.path(), owner), format!("{raw}{{broken\n")).unwrap();
        assert!(entries(dir.path(), owner).is_none());
    }
}
