//! GitDock, moved from `gitdock-lib.php` and `gitdock-engine.php` (docs/GITDOCK.md): the per-account vault of resources
//! (one JSON file per vault and per token under `data_storage/gitdock/`, read-modify-write under `flock`, as PHP does),
//! its tokens, events and audit log, and what gitdock computes over it: the LongMemory gates, BM25 search with facets,
//! skills and SKILL.md export, the token-bounded agent context, recall and the sync feed.
//!
//! Everything here mirrors PHP's own arithmetic, string functions and sorting (`trim`, `mb_*`, PHP 8's smart string
//! comparison, `(string)` of floats with `precision = 14`, `json_encode` of PHP arrays). Where PHP's result cannot be
//! reproduced with certainty (the shared PostgreSQL store, dates `strtotime` would read in its own way, letters outside
//! the scripts whose Unicode properties are checked here, numeric-string keys that PHP turns into integers), the caller
//! learns it as `Fail::Php` before anything is written, and the whole request goes to PHP.

use std::cmp::Ordering;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use super::phpjson::{self, NeedsPhp};
use super::state_files::{mkdir_0700, Locked};

pub const MAX_RESOURCES: usize = 300;
pub const MAX_BODY: usize = 256 * 1024;
pub const MAX_VAULT: usize = 6 * 1024 * 1024;
pub const MAX_TOKENS: usize = 5;
const MAX_EVENTS: usize = 500;
const MAX_AUDIT: usize = 300;
pub const REDACTED: &str = "[Encrypted Happier E2EE Payload]";
pub const MODES: [&str; 4] = ["strict", "historical", "associative", "world_grounded"];

/// `GdError`: a refusal with its code, message and status.
#[derive(Debug, Clone, PartialEq)]
pub struct GdError {
    pub code: String,
    pub msg: String,
    pub status: u16,
}

/// Why a step did not produce its value.
#[derive(Debug, Clone, PartialEq)]
pub enum Fail {
    /// PHP throws this `GdError`.
    Gd(GdError),
    /// PHP throws another exception (the store could not be opened): 503.
    Storage,
    /// The result may differ from PHP's: hand the request to PHP.
    Php,
}

impl From<NeedsPhp> for Fail {
    fn from(_: NeedsPhp) -> Fail {
        Fail::Php
    }
}

pub type R<T> = Result<T, Fail>;

pub fn gd<T>(code: &str, msg: impl Into<String>, status: u16) -> R<T> {
    Err(Fail::Gd(GdError { code: code.into(), msg: msg.into(), status }))
}

/* ================================================================ PHP functions ================================================================ */

/// `trim($s)` (space, tab, LF, CR, NUL, VT).
pub fn trim(s: &str) -> &str {
    s.trim_matches([' ', '\t', '\n', '\r', '\0', '\x0B'])
}

/// `mb_substr($s, 0, $n)`.
pub fn mb_substr(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// `mb_substr($s, $start, $len)` (non-negative arguments).
pub fn mb_slice(s: &str, start: usize, len: usize) -> String {
    s.chars().skip(start).take(len).collect()
}

pub fn mb_len(s: &str) -> usize {
    s.chars().count()
}

/// `(string)$float` in PHP 8 (`precision = 14`, `zend_gcvt`).
pub fn float_str(f: f64) -> String {
    if f == 0.0 {
        return if f.is_sign_negative() { "-0".into() } else { "0".into() };
    }
    if f.is_nan() {
        return "NAN".into();
    }
    if f.is_infinite() {
        return if f > 0.0 { "INF".into() } else { "-INF".into() };
    }
    let sci = format!("{:.13e}", f.abs());
    let (mantissa, exp) = sci.split_once('e').expect("LowerExp has an exponent");
    let exp: i32 = exp.parse().expect("exponent");
    let mut digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    while digits.len() > 1 && digits.ends_with('0') {
        digits.pop();
    }
    let sign = if f < 0.0 { "-" } else { "" };
    let decpt = exp + 1;
    if decpt < -3 || decpt > 14 {
        let rest = if digits.len() > 1 { &digits[1..] } else { "0" };
        return format!("{sign}{}.{rest}E{}{}", &digits[..1], if exp < 0 { '-' } else { '+' }, exp.abs());
    }
    let n = digits.len() as i32;
    if decpt <= 0 {
        format!("{sign}0.{}{digits}", "0".repeat((-decpt) as usize))
    } else if decpt >= n {
        format!("{sign}{digits}{}", "0".repeat((decpt - n) as usize))
    } else {
        format!("{sign}{}.{}", &digits[..decpt as usize], &digits[decpt as usize..])
    }
}

/// A PHP numeric string (`is_numeric`): its value, and whether it is an integer string that fits PHP's int.
pub fn numeric_str(s: &str) -> Option<(f64, Option<i64>)> {
    let ws = |c: char| matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0B' | '\x0C');
    let t = s.trim_start_matches(ws).trim_end_matches(ws);
    let b = t.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let int_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - int_start;
    let mut is_int = true;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        is_int = false;
        i += 1;
        let f = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        frac_digits = i - f;
    }
    if int_digits == 0 && frac_digits == 0 {
        return None;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let e = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j == e {
            return None;
        }
        is_int = false;
        i = j;
    }
    if i != b.len() {
        return None;
    }
    let f: f64 = t.parse().ok()?;
    let int = if is_int { t.parse::<i64>().ok() } else { None };
    Some((f, int))
}

/// PHP 8's `$a <=> $b` for two strings: numerically when both are numeric strings, else byte by byte.
pub fn smart_cmp(a: &str, b: &str) -> Ordering {
    if let (Some((fa, ia)), Some((fb, ib))) = (numeric_str(a), numeric_str(b)) {
        if let (Some(x), Some(y)) = (ia, ib) {
            return x.cmp(&y);
        }
        return fa.partial_cmp(&fb).unwrap_or(Ordering::Equal);
    }
    a.as_bytes().cmp(b.as_bytes())
}

/// Whether sorting these strings with PHP's smart comparison is a total order (so any stable sort gives PHP's result):
/// it is unless two or more are numeric and one is not.
pub fn smart_order_total<'a>(items: impl Iterator<Item = &'a str>) -> bool {
    let (mut numeric, mut other) = (0, 0);
    for s in items {
        if numeric_str(s).is_some() {
            numeric += 1;
        } else {
            other += 1;
        }
    }
    numeric < 2 || other == 0
}

/// A string PHP would turn into an integer array key (`"0"`, `"-12"`, …).
pub fn int_key(s: &str) -> bool {
    let digits = s.strip_prefix('-').unwrap_or(s);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) || (digits.len() > 1 && digits.starts_with('0')) || s == "-0" {
        return false;
    }
    s.parse::<i64>().is_ok()
}

/// `crc32($s)` (IEEE 802.3, as zlib).
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

pub fn sha256_hex(data: &[u8]) -> String {
    super::gates::sha256_hex(data)
}

/// `/\s+/u` (PCRE2 with UCP) is Unicode White_Space, as `char::is_whitespace`.
pub fn is_pcre_space(c: char) -> bool {
    c.is_whitespace()
}

/// `gmdate('Y-m-d\TH:i:s\Z', $t)`.
pub fn gmdate_iso(t: i64) -> String {
    match chrono::DateTime::from_timestamp(t, 0) {
        Some(d) => d.format("%Y-%m-%dT%H:%M:%SZ").to_string(),
        None => String::new(),
    }
}

pub fn now() -> i64 {
    super::auth::now()
}

/// `gdNow()`.
pub fn gd_now() -> String {
    gmdate_iso(now())
}

/* ================================================================ dates ================================================================ */

struct Parsed {
    ts: i64,
}

/// `YYYY-MM-DD[THH:MM[:SS[.f]]][Z|±HH:MM]` with every field in range; `Err` for a form that matched but whose values
/// PHP's date parser could read in its own way (out of range fields, long fractions, large offsets).
fn parse_iso(s: &str, need_time: bool, allow_date_only: bool) -> Result<Option<Parsed>, ()> {
    let b = s.as_bytes();
    let digits = |r: std::ops::Range<usize>| -> Option<i64> {
        let part = b.get(r)?;
        if part.iter().all(u8::is_ascii_digit) { std::str::from_utf8(part).ok()?.parse().ok() } else { None }
    };
    let (Some(y), Some(mo), Some(d)) = (digits(0..4), digits(5..7), digits(8..10)) else { return Ok(None) };
    if b.get(4) != Some(&b'-') || b.get(7) != Some(&b'-') {
        return Ok(None);
    }
    let mut i = 10;
    let (mut h, mut mi, mut sec) = (0, 0, 0);
    let mut has_time = false;
    if b.get(i) == Some(&b'T') {
        let (Some(hh), Some(mm)) = (digits(11..13), digits(14..16)) else { return Ok(None) };
        if b.get(13) != Some(&b':') {
            return Ok(None);
        }
        h = hh;
        mi = mm;
        i = 16;
        has_time = true;
        if b.get(i) == Some(&b':') {
            let Some(ss) = digits(17..19) else { return Ok(None) };
            sec = ss;
            i = 19;
            if b.get(i) == Some(&b'.') {
                let start = i + 1;
                let mut j = start;
                while j < b.len() && b[j].is_ascii_digit() {
                    j += 1;
                }
                if j == start {
                    return Ok(None);
                }
                if j - start > 6 {
                    return Err(());
                }
                i = j;
            }
        }
    }
    if need_time && !has_time {
        return Ok(None);
    }
    let mut offset = 0i64;
    match b.get(i) {
        None => {
            if !has_time && !allow_date_only {
                return Ok(None);
            }
        }
        Some(b'Z') if has_time && i + 1 == b.len() => {}
        Some(&c) if has_time && (c == b'+' || c == b'-') && b.len() == i + 6 && b[i + 3] == b':' => {
            let (Some(oh), Some(om)) = (digits(i + 1..i + 3), digits(i + 4..i + 6)) else { return Ok(None) };
            if oh > 14 || om > 59 {
                return Err(());
            }
            offset = (oh * 3600 + om * 60) * if c == b'-' { -1 } else { 1 };
        }
        _ => return Ok(None),
    }
    if !(1..=12).contains(&mo) || h > 23 || mi > 59 || sec > 59 {
        return Err(());
    }
    let Some(date) = chrono::NaiveDate::from_ymd_opt(y as i32, mo as u32, d as u32) else { return Err(()) };
    let Some(dt) = date.and_hms_opt(h as u32, mi as u32, sec as u32) else { return Err(()) };
    Ok(Some(Parsed { ts: dt.and_utc().timestamp() - offset }))
}

/// `gdSince($s)`: the instant normalized as `Y-m-d\TH:i:s\Z`; `Ok(None)` where PHP returns null.
pub fn since(s: &str) -> R<Option<String>> {
    match parse_iso(s, true, false) {
        Ok(Some(p)) => Ok(Some(gmdate_iso(p.ts))),
        Ok(None) => Ok(None),
        Err(()) => Err(Fail::Php),
    }
}

/// `gdTime($s)` (`strtotime`, default time zone UTC) for the forms read the same here; `Ok(None)` for null or `''`.
pub fn time_of(s: Option<&str>) -> R<Option<i64>> {
    let Some(s) = s else { return Ok(None) };
    if s.is_empty() {
        return Ok(None);
    }
    match parse_iso(s, false, true) {
        Ok(Some(p)) => Ok(Some(p.ts)),
        _ => Err(Fail::Php),
    }
}

/// `gdAsOf($s)`.
pub fn as_of(s: &str) -> R<i64> {
    Ok(time_of(Some(s))?.unwrap_or_else(now))
}

/// `gdTime` of a value stored in a resource (`valid_from`, `valid_to`).
fn time_val(v: Option<&Value>) -> R<Option<i64>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => time_of(Some(s)),
        _ => Err(Fail::Php),
    }
}

/* ================================================================ store ================================================================ */

pub const NS_VAULT: &str = "gitdock-vault";
pub const NS_TOKEN: &str = "gitdock-token";

/// `gdFile($ns, $key)` (creates the directory, as PHP does on every call).
pub fn file(app: &Path, ns: &str, key: &str) -> PathBuf {
    let dir = app.join("data_storage/gitdock").join(ns);
    mkdir_0700(&dir);
    file_path(app, ns, key)
}

fn file_path(app: &Path, ns: &str, key: &str) -> PathBuf {
    app.join("data_storage/gitdock").join(ns).join(format!("{}.json", sha256_hex(key.as_bytes())))
}

/// How a read treats the directory: `Create` as PHP's `gdFile()`, `Peek` for checks made before PHP's code would run.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Io {
    Create,
    Peek,
}

/// `gdGet($ns, $key)` (files only: the shared store is PHP's).
pub fn get_io(app: &Path, ns: &str, key: &str, io: Io) -> Option<Vec<u8>> {
    let f = if io == Io::Create { file(app, ns, key) } else { file_path(app, ns, key) };
    if f.is_file() { Some(std::fs::read(&f).unwrap_or_default()) } else { None }
}

/// What a mutation decides.
pub enum Next {
    Write(Vec<u8>),
    Delete,
    Keep,
}

/// `gdMutate($ns, $key, $fn)`: `fopen('c+')`, `flock`, read, then write / truncate / leave; an empty file is removed
/// afterwards. Errors of `f` are returned after the same cleanup.
pub fn mutate<T>(app: &Path, ns: &str, key: &str, f: impl FnOnce(Option<&[u8]>) -> R<(Next, T)>) -> R<T> {
    let path = file(app, ns, key);
    let Some(mut h) = Locked::open(&path) else { return Err(Fail::Storage) };
    let cur = h.read_all();
    let out = f(if cur.is_empty() { None } else { Some(&cur) });
    let result = match out {
        Ok((Next::Keep, v)) => Ok(v),
        Ok((Next::Write(data), v)) => {
            h.replace(&data);
            Ok(v)
        }
        Ok((Next::Delete, v)) => {
            h.replace(b"");
            Ok(v)
        }
        Err(e) => Err(e),
    };
    drop(h);
    if std::fs::metadata(&path).is_ok_and(|m| m.is_file() && m.len() == 0) {
        let _ = std::fs::remove_file(&path);
    }
    result
}

/// `gdVaultDecode()`'s result.
#[derive(Debug, Clone, Default)]
pub struct Vault {
    pub resources: Map<String, Value>,
    pub events: Vec<Value>,
    pub seq: i64,
    pub tokens: Vec<Value>,
    pub audit: Vec<Value>,
}

/// `gdExtDefaults()`.
pub fn ext_defaults() -> Map<String, Value> {
    let v = json!({"grounded": false, "requires_grounding": false, "valid_from": null, "valid_to": null, "superseded_by": null,
        "confidence": 1.0, "name": "", "description": "", "metadata": []});
    match v {
        Value::Object(m) => m,
        _ => unreachable!(),
    }
}

/// A PHP list stored as JSON: a JSON list, or an empty object (an empty PHP array). Anything else is not reproduced.
fn as_list(v: Option<&Value>) -> R<Vec<Value>> {
    match v {
        None => Ok(Vec::new()),
        Some(Value::Array(a)) => Ok(a.clone()),
        Some(Value::Object(m)) if m.is_empty() => Ok(Vec::new()),
        Some(Value::Object(_)) => Err(Fail::Php),
        Some(_) => Ok(Vec::new()), // is_array false: []
    }
}

/// `gdVaultDecode($raw)`.
pub fn vault_decode(raw: Option<&[u8]>) -> R<Vault> {
    let d = match raw {
        Some(raw) => phpjson::decode(raw)?,
        None => None,
    };
    let Some(Value::Object(d)) = d else {
        // null, a scalar, or a JSON list: no resources (a list's keys are integers; only an empty one is read as such)
        if let Some(Value::Array(a)) = &d {
            if !a.is_empty() {
                return Err(Fail::Php);
            }
        }
        return Ok(Vault::default());
    };
    let mut res = Map::new();
    match d.get("resources") {
        Some(Value::Object(m)) => {
            for (id, r) in m {
                if let Value::Object(r) = r {
                    let mut r = r.clone();
                    for (k, v) in ext_defaults() {
                        r.entry(k).or_insert(v);
                    }
                    res.insert(id.clone(), Value::Object(r));
                } else if r.is_array() {
                    return Err(Fail::Php);
                }
            }
        }
        Some(Value::Array(a)) if !a.is_empty() => return Err(Fail::Php),
        _ => {}
    }
    let seq = match d.get("seq") {
        None | Some(Value::Null) => 0,
        Some(Value::Number(n)) if n.is_i64() => n.as_i64().unwrap_or(0),
        Some(v) => phpjson::intval(Some(v)).map_err(|_| Fail::Php)?,
    };
    Ok(Vault { resources: res, events: as_list(d.get("events"))?, seq, tokens: as_list(d.get("tokens"))?, audit: as_list(d.get("audit"))? })
}

/// `json_encode($vault, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)` of a decoded vault.
pub fn vault_encode(v: &Vault) -> Vec<u8> {
    let mut m = Map::new();
    m.insert("resources".into(), Value::Object(v.resources.clone()));
    m.insert("events".into(), Value::Array(v.events.clone()));
    m.insert("seq".into(), Value::from(v.seq));
    m.insert("tokens".into(), Value::Array(v.tokens.clone()));
    m.insert("audit".into(), Value::Array(v.audit.clone()));
    phpjson::encode(&Value::Object(m), phpjson::UNICODE_SLASHES)
}

/// `gdVault($owner)`.
pub fn vault(app: &Path, owner: &str) -> R<Vault> {
    vault_io(app, owner, Io::Create)
}

pub fn vault_io(app: &Path, owner: &str, io: Io) -> R<Vault> {
    vault_decode(get_io(app, NS_VAULT, owner, io).as_deref())
}

/// `gdVaultUpdate($owner, $fn)`.
pub fn vault_update<T>(app: &Path, owner: &str, f: impl FnOnce(Vault) -> R<(Vault, T)>) -> R<T> {
    mutate(app, NS_VAULT, owner, |raw| {
        let (next, result) = f(vault_decode(raw)?)?;
        let json = vault_encode(&next);
        if json.len() > MAX_VAULT {
            return gd("vault_full", "Tu bóveda de Dock llegó a su tamaño máximo (6 MiB): borra algún recurso.", 413);
        }
        Ok((Next::Write(json), result))
    })
}

/// `gdEvent($vault, $type, $id)`.
fn event(v: &mut Vault, kind: &str, id: &str) -> Value {
    v.seq += 1;
    let e = json!({"type": kind, "event_id": format!("evt-{}", v.seq), "seq": v.seq, "resource_id": id, "server_time": gd_now()});
    v.events.push(e.clone());
    if v.events.len() > MAX_EVENTS {
        v.events.drain(..v.events.len() - MAX_EVENTS);
    }
    e
}

/// `gdAudit($vault, $action, $id, $via, $sha)`.
fn audit(v: &mut Vault, action: &str, id: &str, via: &str, sha: &str) {
    v.audit.push(json!({"at": gd_now(), "action": action, "id": id, "via": via, "sha256": sha}));
    if v.audit.len() > MAX_AUDIT {
        v.audit.drain(..v.audit.len() - MAX_AUDIT);
    }
}

/// `gdLastEventId($vault)`.
pub fn last_event_id(v: &Vault) -> String {
    if v.seq > 0 { format!("evt-{}", v.seq) } else { "boot-0".into() }
}

/* ================================================================ what PHP's code may read ================================================================ */

fn s_of<'a>(r: &'a Value, k: &str) -> &'a str {
    r.get(k).and_then(Value::as_str).unwrap_or("")
}

/// Whether every value the routes read from this vault has the shape `gdUpsert` writes, so PHP's code takes no
/// branch (warnings, casts of unusual types) that is not reproduced here, and PHP's sorts of its ids and facet values
/// are total orders. (Integer-like ids and facet values are integer keys for PHP; that changes nothing here: PHP
/// compares them as their strings, and `phpjson` writes a list exactly when PHP would.)
pub fn vault_supported(v: &Vault) -> bool {
    let strings = ["id", "title", "category", "language", "source_repo", "source_url", "recall_mode", "privacy_level", "body", "sha256", "updated_at", "name", "description"];
    for (key, r) in &v.resources {
        let Value::Object(m) = r else { return false };
        if !strings.iter().all(|k| m.get(*k).is_some_and(Value::is_string)) {
            return false;
        }
        if s_of(r, "id") != key {
            return false;
        }
        if m.get("created_at").is_some_and(|c| !c.is_string()) {
            return false;
        }
        if !m.get("tags").is_some_and(|t| t.as_array().is_some_and(|a| a.iter().all(Value::is_string)) || t.as_object().is_some_and(Map::is_empty)) {
            return false;
        }
        if !matches!(m.get("grounded"), Some(Value::Bool(_))) || !matches!(m.get("requires_grounding"), Some(Value::Bool(_))) {
            return false;
        }
        for k in ["valid_from", "valid_to"] {
            if time_val(m.get(k)).is_err() {
                return false;
            }
        }
        if !matches!(m.get("superseded_by"), Some(Value::Null | Value::String(_))) || !matches!(m.get("confidence"), Some(Value::Number(_))) {
            return false;
        }
        match m.get("metadata") {
            Some(Value::Array(a)) if a.is_empty() => {}
            Some(Value::Object(meta)) => {
                for (k, x) in meta {
                    let ok = match k.as_str() {
                        "tags" => x.as_array().is_some_and(|a| a.iter().all(Value::is_string)),
                        _ => x.is_string() && !int_key(k),
                    };
                    if !ok {
                        return false;
                    }
                }
            }
            _ => return false,
        }
    }
    let ids_total = smart_order_total(v.resources.values().map(|r| s_of(r, "id")));
    let facets_total = ["category", "language", "source_repo"].iter().all(|k| {
        let mut seen: Vec<&str> = v.resources.values().map(|r| s_of(r, k)).collect();
        seen.sort();
        seen.dedup();
        smart_order_total(seen.into_iter())
    });
    let tokens_ok = v.tokens.iter().all(|t| {
        t.as_object().is_some_and(|m| {
            ["id", "hash", "label", "prefix"].iter().all(|k| m.get(*k).is_some_and(Value::is_string))
                && ["created", "lastUsed"].iter().all(|k| m.get(*k).is_some_and(Value::is_i64))
        })
    });
    let events_ok = v.events.iter().all(|e| e.get("seq").map_or(true, Value::is_i64));
    ids_total && facets_total && tokens_ok && events_ok
}

/// The vault as it would be with these payloads written (placeholders for what `gdUpsert` adds), for `vault_supported`.
pub fn with_payloads(v: &Vault, payloads: &[Map<String, Value>]) -> Vault {
    let mut next = v.clone();
    for p in payloads {
        let mut r = p.clone();
        for (k, val) in ext_defaults() {
            r.entry(k).or_insert(val);
        }
        for k in ["sha256", "crc32", "created_at", "updated_at"] {
            r.entry(k).or_insert(Value::from(""));
        }
        let id = s_of(&Value::Object(r.clone()), "id").to_string();
        next.resources.insert(id, Value::Object(r));
    }
    next
}

/// Letters and digits are found with Unicode properties PHP's PCRE2 and Rust agree on only for the scripts checked
/// here; text with other letters (or with letters whose lower case depends on context) is left to PHP.
pub fn token_safe(s: &str) -> bool {
    s.chars().all(|c| {
        let u = c as u32;
        if u < 0x250 {
            return u != 0x130;
        }
        if !c.is_alphanumeric() {
            return true;
        }
        (0x370..=0x3FF).contains(&u) && u != 0x3A3 && u != 0x345
            || (0x400..=0x481).contains(&u)
            || (0x48A..=0x4FF).contains(&u)
            || (0x3041..=0x3096).contains(&u)
            || (0x30A1..=0x30FA).contains(&u)
            || (0x4E00..=0x9FA5).contains(&u)
            || (0xAC00..=0xD7A3).contains(&u)
    })
}

/// Whether the search over these resources and this query is reproduced here (`token_safe` on every indexed text).
pub fn search_supported(v: &Vault, q: &str) -> bool {
    token_safe(q)
        && v.resources.values().all(|r| {
            ["title", "id", "category", "language", "source_repo", "body"].iter().all(|k| token_safe(s_of(r, k)))
                && r.get("tags").and_then(Value::as_array).is_none_or(|a| a.iter().all(|t| token_safe(t.as_str().unwrap_or(""))))
        })
}

/* ================================================================ tokens ================================================================ */

/// `gdTokenHash($token)`.
pub fn token_hash(token: &str) -> String {
    sha256_hex(format!("gitdock-token-v1|{token}").as_bytes())
}

fn token_shape(token: &str) -> bool {
    token.len() == 47 && token.starts_with("gdk_") && token[4..].bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `gdOwnerForToken($token)`: `(owner, token id)`.
pub fn owner_for_token(app: &Path, token: &str, io: Io) -> R<Option<(String, String)>> {
    if !token_shape(token) {
        return Ok(None);
    }
    let hash = token_hash(token);
    let Some(raw) = get_io(app, NS_TOKEN, &hash, io) else { return Ok(None) };
    let d = phpjson::decode(&raw)?;
    let (Some(owner), Some(id)) = (d.as_ref().and_then(|d| d.get("owner")).and_then(Value::as_str), d.as_ref().and_then(|d| d.get("id")).and_then(Value::as_str)) else {
        return Ok(None);
    };
    for t in vault_io(app, owner, io)?.tokens {
        if t.get("id").and_then(Value::as_str) == Some(id) && t.get("hash").and_then(Value::as_str).unwrap_or("") == hash {
            return Ok(Some((owner.to_string(), id.to_string())));
        }
    }
    Ok(None)
}

fn random_bytes(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `gdCreateToken($owner, $label)`.
pub fn create_token(app: &Path, owner: &str, label: &str) -> R<Value> {
    let cleaned: String = {
        let mut out = String::new();
        let mut in_run = false;
        for c in label.chars() {
            if (c as u32) < 0x20 || c == '\x7f' {
                if !in_run {
                    out.push(' ');
                }
                in_run = true;
            } else {
                out.push(c);
                in_run = false;
            }
        }
        out
    };
    let mut label = trim(&cleaned).to_string();
    if label.is_empty() {
        label = "gitdock".into();
    }
    let label = mb_substr(&label, 60);
    use base64::Engine;
    let token = format!("gdk_{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random_bytes(32)));
    let id = hex(&random_bytes(6));
    let hash = token_hash(&token);
    vault_update(app, owner, |mut v| {
        if v.tokens.len() >= MAX_TOKENS {
            return gd("too_many_tokens", "Ya tienes 5 tokens de Dock: revoca uno que no uses.", 409);
        }
        v.tokens.push(json!({"id": id, "hash": hash, "label": label, "prefix": &token[..9], "created": now(), "lastUsed": 0}));
        audit(&mut v, "token.create", &label, "web", "");
        Ok((v, ()))
    })?;
    let record = phpjson::encode(&json!({"owner": owner, "id": id}), phpjson::DEFAULT);
    mutate(app, NS_TOKEN, &hash, |_| Ok((Next::Write(record), ())))?;
    Ok(json!({"id": id, "token": token, "label": label}))
}

/// `gdRevokeToken($owner, $id)`.
pub fn revoke_token(app: &Path, owner: &str, id: &str) -> R<()> {
    let hash = vault_update(app, owner, |mut v| {
        let mut hash = None;
        v.tokens.retain(|t| {
            if t.get("id").and_then(Value::as_str).unwrap_or("") != id {
                return true;
            }
            hash = Some(t.get("hash").and_then(Value::as_str).unwrap_or("").to_string());
            false
        });
        let Some(hash) = hash else { return gd("not_found", "Ese token ya no existe.", 404) };
        audit(&mut v, "token.revoke", id, "web", "");
        Ok((v, hash))
    })?;
    if !hash.is_empty() {
        mutate(app, NS_TOKEN, &hash, |_| Ok((Next::Delete, ())))?;
    }
    Ok(())
}

/// `gdTouchToken($owner, $id)`.
pub fn touch_token(app: &Path, owner: &str, id: &str) -> R<()> {
    let t = now();
    mutate(app, NS_VAULT, owner, |raw| {
        let Some(raw) = raw else { return Ok((Next::Keep, ())) };
        let mut v = vault_decode(Some(raw))?;
        let mut changed = false;
        for tok in v.tokens.iter_mut() {
            let last = tok.get("lastUsed").and_then(Value::as_i64).unwrap_or(0);
            if tok.get("id").and_then(Value::as_str) == Some(id) && t - last > 600 {
                tok["lastUsed"] = Value::from(t);
                changed = true;
            }
        }
        Ok((if changed { Next::Write(vault_encode(&v)) } else { Next::Keep }, ()))
    })
}

/* ================================================================ resources ================================================================ */

/// `gdStr($v, $max, $default)`.
pub fn gd_str(v: Option<&Value>, max: usize, default: &str) -> String {
    let Some(Value::String(s)) = v else { return default.into() };
    let cleaned: String = s.chars().filter(|&c| !matches!(c as u32, 0x00..=0x08 | 0x0B | 0x0C | 0x0E..=0x1F | 0x7F)).collect();
    let t = trim(&cleaned);
    if t.is_empty() { default.into() } else { mb_substr(t, max) }
}

/// `preg_match(GD_SLUG, $id)`.
pub fn is_slug(id: &str) -> bool {
    let b = id.as_bytes();
    (2..=80).contains(&b.len()) && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit()) && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

fn values_of(v: Option<&Value>) -> Vec<&Value> {
    match v {
        Some(x) if phpjson::is_array(x) => phpjson::values(x),
        _ => Vec::new(),
    }
}

/// `array_values(array_unique($list))` (string comparison).
fn unique(list: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for s in list {
        if !out.contains(&s) {
            out.push(s);
        }
    }
    out
}

fn tag_list(v: Option<&Value>) -> Vec<String> {
    let mut tags = Vec::new();
    for t in values_of(v) {
        if let Value::String(_) = t {
            let s = gd_str(Some(t), 40, "");
            if !s.is_empty() && tags.len() < 20 {
                tags.push(s);
            }
        }
    }
    unique(tags)
}

fn in_get<'a>(m: &'a Value, k: &str) -> Option<&'a Value> {
    match m {
        Value::Object(o) => o.get(k),
        Value::Array(_) => phpjson::get(m, k),
        _ => None,
    }
}

/// `gdPayload($in, $pathId)`.
pub fn payload(input: &Value, path_id: Option<&str>) -> R<Map<String, Value>> {
    let id = match path_id {
        Some(p) => p.to_string(),
        None => match in_get(input, "id") {
            Some(Value::String(s)) => trim(s).to_string(),
            _ => String::new(),
        },
    };
    if path_id.is_none() && (id.len() < 2 || id.len() > 80) {
        return gd("validation_error", "id: entre 2 y 80 caracteres.", 422);
    }
    if !is_slug(&id) {
        return gd("invalid_id", "Resource id must match ^[a-z0-9][a-z0-9-]{1,79}$", 400);
    }
    let title = match in_get(input, "title") {
        Some(Value::String(s)) => trim(s).to_string(),
        _ => String::new(),
    };
    if title.is_empty() || mb_len(&title) > 200 {
        return gd("validation_error", "title: entre 1 y 200 caracteres.", 422);
    }
    let body = match in_get(input, "body") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(_) => return gd("validation_error", "body: tiene que ser texto.", 422),
    };
    let body = body.replace("\r\n", "\n");
    if body.len() > MAX_BODY {
        return gd("too_large", "body: máximo 256 KiB por recurso.", 413);
    }
    let tags = tag_list(in_get(input, "tags"));
    let mut url = gd_str(in_get(input, "source_url"), 500, "");
    if !url.is_empty() && !url.get(..8).is_some_and(|p| p.eq_ignore_ascii_case("https://")) {
        url.clear();
    }
    let mode = gd_str(in_get(input, "recall_mode"), 20, "strict");
    let privacy = gd_str(in_get(input, "privacy_level"), 20, "public");
    let mut out = Map::new();
    out.insert("id".into(), Value::from(id.clone()));
    out.insert("title".into(), Value::from(gd_str(Some(&Value::from(title)), 200, "")));
    out.insert("category".into(), Value::from(gd_str(in_get(input, "category"), 40, "engineering")));
    out.insert("language".into(), Value::from(gd_str(in_get(input, "language"), 40, "markdown")));
    out.insert("source_repo".into(), Value::from(gd_str(in_get(input, "source_repo"), 120, "user")));
    out.insert("source_url".into(), Value::from(url));
    out.insert("tags".into(), Value::from(tags));
    out.insert("recall_mode".into(), Value::from(if MODES.contains(&mode.as_str()) { mode } else { "strict".into() }));
    out.insert("privacy_level".into(), Value::from(if ["public", "private", "sensitive"].contains(&privacy.as_str()) { privacy } else { "private".into() }));
    out.insert("body".into(), Value::from(body));
    for (k, v) in ext_payload(input, &id)? {
        out.entry(k).or_insert(v);
    }
    Ok(out)
}

/// `gdExtPayload($in, $id)`.
fn ext_payload(input: &Value, id: &str) -> R<Map<String, Value>> {
    let mut out = Map::new();
    for k in ["grounded", "requires_grounding"] {
        if key_exists(input, k) {
            let v = in_get(input, k);
            let yes = matches!(v, Some(Value::Bool(true))) || matches!(v, Some(Value::String(s)) if s == "true") || matches!(v, Some(Value::Number(n)) if n.as_i64() == Some(1));
            out.insert(k.into(), Value::Bool(yes));
        }
    }
    for k in ["valid_from", "valid_to"] {
        if !key_exists(input, k) {
            continue;
        }
        let v = match in_get(input, k) {
            Some(Value::String(s)) => trim(s).to_string(),
            _ => String::new(),
        };
        if v.is_empty() {
            out.insert(k.into(), Value::Null);
            continue;
        }
        match since(&v)? {
            Some(n) => {
                out.insert(k.into(), Value::from(n));
            }
            None => return gd("validation_error", format!("{k}: fecha RFC 3339 no válida (ej. 2026-12-04T00:00:00Z)."), 422),
        }
    }
    if let (Some(Value::String(from)), Some(Value::String(to))) = (out.get("valid_from"), out.get("valid_to")) {
        if from.as_bytes() > to.as_bytes() {
            return gd("validation_error", "valid_to: tiene que ser después de valid_from.", 422);
        }
    }
    if key_exists(input, "superseded_by") {
        let v = match in_get(input, "superseded_by") {
            Some(Value::String(s)) => trim(s).to_string(),
            _ => String::new(),
        };
        if !v.is_empty() && !is_slug(&v) {
            return gd("validation_error", "superseded_by: id no válido.", 422);
        }
        if v == id {
            return gd("validation_error", "superseded_by: un recurso no se reemplaza a sí mismo.", 422);
        }
        out.insert("superseded_by".into(), if v.is_empty() { Value::Null } else { Value::from(v) });
    }
    if key_exists(input, "confidence") {
        let c = match in_get(input, "confidence") {
            Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
            Some(Value::String(s)) => match numeric_str(s) {
                Some((f, _)) => f,
                None => return gd("validation_error", "confidence: un número entre 0 y 1.", 422),
            },
            _ => return gd("validation_error", "confidence: un número entre 0 y 1.", 422),
        };
        if !(0.0..=1.0).contains(&c) {
            return gd("validation_error", "confidence: un número entre 0 y 1.", 422);
        }
        out.insert("confidence".into(), phpjson::num(phpjson::round(c, 3)));
    }
    if key_exists(input, "name") {
        out.insert("name".into(), Value::from(gd_str(in_get(input, "name"), 120, "")));
    }
    if key_exists(input, "description") {
        out.insert("description".into(), Value::from(gd_str(in_get(input, "description"), 500, "")));
    }
    if key_exists(input, "metadata") {
        let m = in_get(input, "metadata").filter(|m| phpjson::is_array(m)).cloned().unwrap_or(Value::Array(Vec::new()));
        let mut meta = Map::new();
        for (k, max) in [("author", 80), ("version", 40), ("category", 40)] {
            let v = gd_str(in_get(&m, k), max, "");
            if !v.is_empty() {
                meta.insert(k.into(), Value::from(v));
            }
        }
        if let Some(t) = in_get(&m, "tags").filter(|t| phpjson::is_array(t)) {
            let tags = tag_list(Some(t));
            if !tags.is_empty() {
                meta.insert("tags".into(), Value::from(tags));
            }
        }
        out.insert("metadata".into(), if meta.is_empty() { Value::Array(Vec::new()) } else { Value::Object(meta) });
    }
    Ok(out)
}

/// `array_key_exists($k, $in)`.
fn key_exists(input: &Value, k: &str) -> bool {
    match input {
        Value::Object(o) => o.contains_key(k),
        Value::Array(a) => k.parse::<usize>().ok().filter(|_| k == "0" || !k.starts_with('0')).is_some_and(|i| i < a.len()),
        _ => false,
    }
}

/// `gdIsSealed($body)`.
pub fn is_sealed(body: &str) -> bool {
    body.contains("```happier-e2ee")
}

/// `gdSafeBody($body)`: every ```happier-e2ee block (up to the next "\n```") replaced by the redaction marker.
pub fn safe_body(body: &str) -> String {
    let lf = body.replace("\r\n", "\n");
    if !is_sealed(&lf) {
        return lf;
    }
    let open = "```happier-e2ee";
    let mut out = String::new();
    let mut rest = lf.as_str();
    'scan: while let Some(i) = rest.find(open) {
        // `[ \t]*\n` right after the marker
        let after = &rest[i + open.len()..];
        let ws = after.len() - after.trim_start_matches([' ', '\t']).len();
        if after[ws..].starts_with('\n') {
            let content_start = i + open.len() + ws + 1;
            // `[\s\S]*?\n```` lazily: the first "\n```" at or after content_start - 1 (the newline may be the one just read)
            let mut search_from = content_start - 1;
            while let Some(j) = rest[search_from..].find("\n```") {
                let close = search_from + j;
                if close + 1 >= content_start {
                    out.push_str(&rest[..i]);
                    out.push_str(REDACTED);
                    rest = &rest[close + 4..];
                    continue 'scan;
                }
                search_from = close + 1;
            }
        }
        // no match starting here: keep one character and look again
        let step = i + rest[i..].chars().next().map_or(1, char::len_utf8);
        out.push_str(&rest[..step]);
        rest = &rest[step..];
    }
    out.push_str(rest);
    out
}

/// `gdIntegrity($body)`.
pub fn integrity(body: &str) -> Value {
    let lf = body.replace("\r\n", "\n");
    let words = trim(&lf).split(is_pcre_space).filter(|w| !w.is_empty()).count();
    let lines = lf.matches('\n').count() + usize::from(!lf.is_empty());
    json!({"sha256": sha256_hex(lf.as_bytes()), "crc32": format!("{:08x}", crc32(lf.as_bytes())), "lines": lines, "words": words})
}

fn conf_of(r: &Value) -> f64 {
    r.get("confidence").and_then(Value::as_f64).unwrap_or(1.0)
}

fn truthy(v: Option<&Value>) -> bool {
    !phpjson::empty(v)
}

/// `gdFront($r)`.
pub fn front(r: &Value) -> Map<String, Value> {
    let mut fm = Map::new();
    for k in ["id", "title", "category", "language", "source_repo"] {
        fm.insert(k.into(), r.get(k).cloned().unwrap_or(Value::Null));
    }
    let url = s_of(r, "source_url");
    fm.insert("source_url".into(), if url.is_empty() { Value::Null } else { Value::from(url) });
    for k in ["tags", "recall_mode", "privacy_level"] {
        fm.insert(k.into(), r.get(k).cloned().unwrap_or(Value::Null));
    }
    fm.insert("grounded".into(), Value::Bool(truthy(r.get("grounded"))));
    fm.insert("sealed".into(), Value::Bool(is_sealed(s_of(r, "body"))));
    fm.insert("valid_from".into(), r.get("valid_from").cloned().unwrap_or(Value::Null));
    fm.insert("valid_to".into(), r.get("valid_to").cloned().unwrap_or(Value::Null));
    fm.insert("requires_grounding".into(), Value::Bool(truthy(r.get("requires_grounding"))));
    fm.insert("superseded_by".into(), r.get("superseded_by").cloned().unwrap_or(Value::Null));
    fm.insert("confidence".into(), phpjson::num(conf_of(r)));
    let name = s_of(r, "name");
    if s_of(r, "category") == "agent-skill" || !name.is_empty() {
        fm.insert("name".into(), Value::from(if name.is_empty() { s_of(r, "id") } else { name }));
        let desc = s_of(r, "description");
        fm.insert("description".into(), Value::from(if desc.is_empty() { s_of(r, "title") } else { desc }));
    }
    if r.get("metadata").is_some_and(|m| truthy(Some(m))) {
        fm.insert("metadata".into(), r["metadata"].clone());
    }
    fm.insert("sha256".into(), r.get("sha256").cloned().unwrap_or(Value::Null));
    let updated = r.get("updated_at").cloned().unwrap_or(Value::Null);
    fm.insert("created_at".into(), r.get("created_at").filter(|v| !v.is_null()).cloned().unwrap_or_else(|| updated.clone()));
    fm.insert("updated_at".into(), updated);
    fm
}

/// `gdSummary($r, $mode, $asOf)`.
pub fn summary(r: &Value, mode: &str, as_of: i64) -> R<Value> {
    let safe = safe_body(s_of(r, "body"));
    let mut replaced = String::new();
    let mut in_run = false;
    for c in safe.chars() {
        if matches!(c, '#' | '*' | '`' | '>' | '-' | '\n') {
            if !in_run {
                replaced.push(' ');
            }
            in_run = true;
        } else {
            replaced.push(c);
            in_run = false;
        }
    }
    let excerpt = mb_substr(trim(&replaced), 180);
    let mut m = front(r);
    m.insert("excerpt".into(), Value::from(excerpt));
    m.insert("bytes".into(), Value::from(s_of(r, "body").len()));
    m.insert("gate_decision".into(), gate(r, mode, as_of)?);
    Ok(Value::Object(m))
}

/// `gdSorted($resources, $desc)`.
pub fn sorted(resources: &Map<String, Value>, desc: bool) -> Vec<&Value> {
    let mut list: Vec<&Value> = resources.values().collect();
    list.sort_by(|a, b| {
        let (ua, ub) = (s_of(a, "updated_at"), s_of(b, "updated_at"));
        let (ia, ib) = (s_of(a, "id"), s_of(b, "id"));
        if desc {
            smart_cmp(ub, ua).then_with(|| smart_cmp(ia, ib))
        } else {
            smart_cmp(ua, ub).then_with(|| smart_cmp(ia, ib))
        }
    });
    list
}

/// `gdUpsert($owner, $p, $create, $via, $baseSha)`.
pub fn upsert(app: &Path, owner: &str, p: Map<String, Value>, create: bool, via: &str, base_sha: Option<&str>) -> R<Value> {
    vault_update(app, owner, |mut v| {
        let id = p["id"].as_str().unwrap_or("").to_string();
        let old = v.resources.get(&id).cloned();
        if create && old.is_some() {
            return gd("conflict", format!("Resource '{id}' already exists"), 409);
        }
        if let Some(base) = base_sha {
            let cur = old.as_ref().and_then(|o| o.get("sha256")).and_then(Value::as_str).unwrap_or("");
            if cur != base {
                // PHP reads "$id»" as one variable name (bytes past 0x7f are identifier characters): it is undefined, so empty
                return gd("stale", "« cambió en la bóveda desde que lo abriste.", 409);
            }
        }
        let mut p = p;
        let defaults = ext_defaults();
        if let Some(Value::Object(o)) = &old {
            for (k, val) in o {
                if defaults.contains_key(k) && !p.contains_key(k) {
                    p.insert(k.clone(), val.clone());
                }
            }
        }
        for (k, val) in defaults {
            p.entry(k).or_insert(val);
        }
        if old.is_none() && v.resources.len() >= MAX_RESOURCES {
            return gd("vault_full", "Tu bóveda de Dock llegó a 300 recursos: borra alguno.", 413);
        }
        let integ = integrity(p["body"].as_str().unwrap_or(""));
        let sha = integ["sha256"].as_str().unwrap_or("").to_string();
        let now_s = gd_now();
        let created = old.as_ref().and_then(|o| o.get("created_at")).filter(|c| !c.is_null()).cloned().unwrap_or_else(|| Value::from(now_s.clone()));
        let category = p["category"].as_str().unwrap_or("").to_string();
        p.entry("sha256").or_insert(Value::from(sha.clone()));
        p.entry("crc32").or_insert(integ["crc32"].clone());
        p.entry("created_at").or_insert(created);
        p.entry("updated_at").or_insert(Value::from(now_s));
        v.resources.insert(id.clone(), Value::Object(p));
        let e = event(&mut v, "resource.upserted", &id);
        audit(&mut v, if old.is_none() { "create" } else { "update" }, &id, via, &sha);
        let res = if create {
            json!({"status": "created", "id": id, "path": format!("resources/{category}/{id}.md"), "sha256": sha, "updated_at": e["server_time"], "event_id": e["event_id"]})
        } else {
            json!({"status": "updated", "id": id, "sha256": sha, "updated_at": e["server_time"], "event_id": e["event_id"]})
        };
        Ok((v, res))
    })
}

/// `gdDelete($owner, $id, $via)`.
pub fn delete(app: &Path, owner: &str, id: &str, via: &str) -> R<Value> {
    vault_update(app, owner, |mut v| {
        let Some(old) = v.resources.get(id).cloned() else { return gd("not_found", "Resource not found", 404) };
        let sha = old.get("sha256").and_then(Value::as_str).unwrap_or("").to_string();
        v.resources.shift_remove(id);
        let e = event(&mut v, "resource.deleted", id);
        audit(&mut v, "delete", id, via, &sha);
        Ok((v, json!({"status": "deleted", "id": id, "event_id": e["event_id"]})))
    })
}

/// `gdYaml($v, $indent)`.
pub fn yaml(v: &Value, indent: usize) -> String {
    let pad = " ".repeat(indent);
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => if *b { "true" } else { "false" }.into(),
        Value::Number(n) => match n.as_i64() {
            Some(i) => i.to_string(),
            None => float_str(n.as_f64().unwrap_or(0.0)),
        },
        Value::String(_) => String::from_utf8_lossy(&phpjson::encode(v, phpjson::UNICODE_SLASHES)).into_owned(),
        Value::Array(_) | Value::Object(_) if is_php_list(v) => {
            let items: Vec<String> = phpjson::values(v)
                .into_iter()
                .map(|x| if phpjson::is_array(x) { yaml(&Value::from(String::from_utf8_lossy(&phpjson::encode(x, phpjson::DEFAULT)).into_owned()), 0) } else { yaml(x, 0) })
                .collect();
            format!("[{}]", items.join(", "))
        }
        Value::Object(m) => {
            let mut s = String::new();
            for (k, x) in m {
                s.push_str(&format!("\n{pad}{k}:"));
                if phpjson::is_array(x) && !is_php_list(x) {
                    s.push_str(&yaml(x, indent + 2));
                } else {
                    s.push(' ');
                    s.push_str(&yaml(x, indent + 2));
                }
            }
            s
        }
        Value::Array(_) => unreachable!("a JSON list is a PHP list"),
    }
}

/// `array_is_list($v)` for a decoded PHP array.
pub fn is_php_list(v: &Value) -> bool {
    match v {
        Value::Array(_) => true,
        Value::Object(m) => m.keys().enumerate().all(|(i, k)| *k == i.to_string()),
        _ => false,
    }
}

/// `gdResource($vault, $id, $mode, $asOf)`.
pub fn resource(v: &Vault, id: &str, mode: &str, as_of: i64) -> R<Option<Value>> {
    let Some(r) = v.resources.get(id) else { return Ok(None) };
    if !r.is_object() {
        return Ok(None);
    }
    let fm = front(r);
    let mut y = String::new();
    for (k, val) in &fm {
        y.push_str(&format!("{k}:"));
        if phpjson::is_array(val) && !is_php_list(val) {
            y.push_str(&yaml(val, 2));
        } else {
            y.push(' ');
            y.push_str(&yaml(val, 2));
        }
        y.push('\n');
    }
    let body = s_of(r, "body");
    let raw = format!("---\n{y}---\n{body}");
    Ok(Some(json!({"frontmatter": Value::Object(fm), "body": body, "raw_markdown": raw, "integrity": integrity(body),
        "gate_decision": gate(r, mode, as_of)?, "unsealed": false})))
}

/// `gdChanges($vault, $since)`.
pub fn changes(v: &Vault, since_param: &str) -> R<Value> {
    let from = if since_param.is_empty() {
        Some(String::new())
    } else {
        since(since_param)?
    };
    let Some(from) = from else { return gd("invalid_since", "Query parameter 'since' must be RFC3339 UTC", 400) };
    let t = now();
    let mut items = Vec::new();
    for r in sorted(&v.resources, false) {
        if from.is_empty() || s_of(r, "updated_at").as_bytes() >= from.as_bytes() {
            items.push(summary(r, "strict", t)?);
        }
    }
    let last = match items.last() {
        Some(i) => i["id"].clone(),
        None => Value::from(last_event_id(v)),
    };
    Ok(json!({"items": items, "total": items.len(), "since": since_param, "server_time": gd_now(), "last_event_id": last, "ws_clients": 0}))
}

/// `gdEventsAfter($vault, $after)`.
pub fn events_after(v: &Vault, after: i64) -> Value {
    let events: Vec<Value> = v.events.iter().filter(|e| e.get("seq").and_then(Value::as_i64).unwrap_or(0) > after).cloned().collect();
    json!({"last_event_id": last_event_id(v), "seq": v.seq, "events": events})
}

/// `gdSlug($name)` for names whose base is ASCII (`iconv`'s transliteration of other text is the system's; such names
/// are reported as `Err`).
pub fn slug(name: &str) -> Result<String, NeedsPhp> {
    let base = php_basename(name);
    let s = strip_md_ext(&base);
    if !s.is_ascii() {
        return Err(NeedsPhp);
    }
    let lower = s.to_ascii_lowercase();
    let mut out = String::new();
    let mut in_run = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            out.push(c);
            in_run = false;
        } else if !in_run {
            out.push('-');
            in_run = true;
        }
    }
    let mut s = out.trim_matches('-').to_string();
    if s.len() < 2 {
        s = format!("recurso-{}", if s.is_empty() { sha256_hex(name.as_bytes())[..6].to_string() } else { s });
    }
    if !s.as_bytes()[0].is_ascii_lowercase() && !s.as_bytes()[0].is_ascii_digit() {
        s = format!("r{s}");
    }
    let cut: String = s.chars().take(80).collect();
    Ok(cut.trim_end_matches('-').chars().take(80).collect())
}

/// `preg_replace('/\.(md|markdown)$/i', '', $s)` (`$` also before a final newline).
fn strip_md_ext(s: &str) -> String {
    let (body, nl) = match s.strip_suffix('\n') {
        Some(b) => (b, "\n"),
        None => (s, ""),
    };
    for ext in [".markdown", ".md"] {
        if body.len() >= ext.len() && body.is_char_boundary(body.len() - ext.len()) && body[body.len() - ext.len()..].eq_ignore_ascii_case(ext) {
            return format!("{}{nl}", &body[..body.len() - ext.len()]);
        }
    }
    // `$` at the very end: ".md\n" handled above; a name ending in ".md" without newline too
    s.to_string()
}

/// PHP's `basename($path)` on Linux (no suffix): the last `/`-separated component, trailing slashes ignored.
pub fn php_basename(path: &str) -> String {
    let t = path.trim_end_matches('/');
    match t.rfind('/') {
        Some(i) => t[i + 1..].to_string(),
        None => t.to_string(),
    }
}

/* ================================================================ engine ================================================================ */

fn mode_error<T>(m: &str) -> R<T> {
    gd("invalid_mode", format!("Unsupported recall mode '{m}' (expected one of strict, historical, associative, world_grounded)"), 400)
}

/// `gdMode($m)`.
pub fn mode(m: &str) -> R<String> {
    if m.is_empty() {
        return Ok("strict".into());
    }
    if !MODES.contains(&m) {
        return mode_error(m);
    }
    Ok(m.into())
}

/// `gdGate($r, $mode, $asOf)` (include_private = true).
pub fn gate(r: &Value, mode: &str, as_of: i64) -> R<Value> {
    let from = time_val(r.get("valid_from"))?;
    let to = time_val(r.get("valid_to"))?;
    let not_yet = from.is_some_and(|f| as_of < f);
    let expired = to.is_some_and(|t| as_of > t);
    let sup = match r.get("superseded_by") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(_) => return Err(Fail::Php),
    };
    let conf = conf_of(r);
    let url = s_of(r, "source_url");
    let external = url.get(..7).is_some_and(|p| p.eq_ignore_ascii_case("http://")) || url.get(..8).is_some_and(|p| p.eq_ignore_ascii_case("https://"));
    let grounded = truthy(r.get("grounded"));
    let requires = truthy(r.get("requires_grounding"));
    let vf = s_of(r, "valid_from");
    let vt = s_of(r, "valid_to");
    let decision = |allowed: bool, label: &str, reasons: Vec<String>| json!({"allowed": allowed, "label": label, "reasons": reasons});
    Ok(match mode {
        "strict" => {
            let mut f = Vec::new();
            if !sup.is_empty() {
                f.push(format!("superseded_by '{sup}'"));
            }
            if conf < 0.7 {
                f.push(format!("confidence {} < 0.7", float_str(conf)));
            }
            if requires && !grounded && url.is_empty() {
                f.push("requires_grounding=true without grounded=true or source_url".into());
            }
            if not_yet {
                f.push(format!("valid_from '{vf}' is after as_of"));
            }
            if expired {
                f.push(format!("expired at valid_to '{vt}' before as_of"));
            }
            if !f.is_empty() {
                return Ok(decision(false, "strict-rejected", f));
            }
            let mut ok = vec!["confidence>=0.7".to_string(), "not-superseded".into()];
            if requires {
                ok.push("grounding-satisfied".into());
            }
            if to.is_some() {
                ok.push("within-validity-window".into());
            }
            decision(true, "strict-verified", ok)
        }
        "historical" => {
            let mut f = Vec::new();
            if not_yet {
                f.push(format!("valid_from '{vf}' is after as_of"));
            }
            if expired {
                f.push(format!("valid_to '{vt}' is before as_of"));
            }
            if !f.is_empty() {
                return Ok(decision(false, "historical-rejected", f));
            }
            if !sup.is_empty() {
                decision(true, "superseded", vec!["valid-at-as-of".into(), format!("superseded_by '{sup}'")])
            } else {
                decision(true, "historical", vec!["valid-at-as-of".into()])
            }
        }
        "associative" => {
            let mut ok = vec!["associative-recall".to_string()];
            if !sup.is_empty() {
                ok.push("includes-superseded".into());
            }
            if conf < 0.7 {
                ok.push("includes-low-confidence".into());
            }
            if expired {
                ok.push("includes-expired".into());
            }
            decision(true, "associative", ok)
        }
        "world_grounded" => {
            if grounded || external {
                let mut ok = Vec::new();
                if grounded {
                    ok.push("grounded=true".to_string());
                }
                if external {
                    ok.push("external-source-url".into());
                }
                decision(true, "world-grounded", ok)
            } else {
                decision(false, "ungrounded-rejected", vec!["world_grounded requires non-empty http(s):// source_url or grounded=true".into()])
            }
        }
        other => return mode_error(other),
    })
}

/// Filters as `gdMatches` reads them (`trim((string)($f[$k] ?? ''))`).
#[derive(Debug, Clone, Default)]
pub struct Filters {
    pub category: String,
    pub language: String,
    pub source_repo: String,
}

/// `gdMatches($r, $f)`.
pub fn matches(r: &Value, f: &Filters) -> bool {
    for (want, field) in [(&f.category, "category"), (&f.language, "language"), (&f.source_repo, "source_repo")] {
        let want = trim(want);
        if !want.is_empty() && !s_of(r, field).eq_ignore_ascii_case(want) {
            return false;
        }
    }
    true
}

/// `gdTokens($text)`: runs of letters and digits of `mb_strtolower($text)` (for `token_safe` text).
pub fn tokens(text: &str) -> Vec<String> {
    let lower = text.to_lowercase();
    let mut out = Vec::new();
    let mut cur = String::new();
    for c in lower.chars() {
        if c.is_alphanumeric() {
            cur.push(c);
        } else if !cur.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn doc_tokens(r: &Value) -> Vec<String> {
    let title = tokens(s_of(r, "title"));
    let mut t = title.clone();
    t.extend(title);
    t.extend(tokens(s_of(r, "id")));
    for tag in r.get("tags").map(phpjson::values).unwrap_or_default() {
        t.extend(tokens(tag.as_str().unwrap_or("")));
    }
    t.extend(tokens(s_of(r, "category")));
    t.extend(tokens(s_of(r, "language")));
    t.extend(tokens(s_of(r, "source_repo")));
    for line in safe_body(s_of(r, "body")).split('\n') {
        if trim(line) != REDACTED {
            t.extend(tokens(line));
        }
    }
    t
}

fn collapse_ws(s: &str) -> String {
    let mut out = String::new();
    let mut in_run = false;
    for c in s.chars() {
        if is_pcre_space(c) {
            if !in_run {
                out.push(' ');
            }
            in_run = true;
        } else {
            out.push(c);
            in_run = false;
        }
    }
    out
}

/// `mb_strpos($hay, $needle)` in characters.
fn mb_strpos(hay: &str, needle: &str) -> Option<usize> {
    hay.find(needle).map(|b| hay[..b].chars().count())
}

/// `gdSnippet($r, $terms)`.
fn snippet(r: &Value, terms: &[String]) -> String {
    let safe = safe_body(s_of(r, "body"));
    let body = trim(&safe);
    if body.is_empty() {
        return s_of(r, "title").to_string();
    }
    if body == REDACTED {
        return REDACTED.into();
    }
    let c = trim(&collapse_ws(body)).to_string();
    let len = mb_len(&c);
    if len <= 200 {
        return c;
    }
    let lower = c.to_lowercase();
    let mut pos: Option<usize> = None;
    for term in terms {
        if let Some(p) = mb_strpos(&lower, term) {
            pos = Some(pos.map_or(p, |q| q.min(p)));
        }
    }
    let mut start = pos.map_or(0, |p| p.saturating_sub(60));
    let end = (start + 200).min(len);
    if end == len {
        start = end.saturating_sub(200);
    }
    format!("{}{}{}", if start > 0 { "..." } else { "" }, mb_slice(&c, start, end - start), if end < len { "..." } else { "" })
}

/// `round($score, $places)`.
fn round(x: f64, places: i32) -> f64 {
    phpjson::round(x, places)
}

/// `gdSearch($resources, $q, $filters, $mode, $asOf)`.
pub fn search(resources: &Map<String, Value>, q: &str, filters: &Filters, mode: Option<&str>, as_of: i64) -> R<Value> {
    let terms = unique(tokens(q));
    let docs: Vec<&Value> = resources.values().collect();
    let mut lens = Vec::new();
    let mut post: Vec<(String, Vec<(usize, i64)>)> = Vec::new();
    for (i, r) in docs.iter().enumerate() {
        let toks = doc_tokens(r);
        lens.push(toks.len() as i64);
        let mut counts: Vec<(String, i64)> = Vec::new();
        for t in toks {
            match counts.iter_mut().find(|(k, _)| *k == t) {
                Some(e) => e.1 += 1,
                None => counts.push((t, 1)),
            }
        }
        for (tok, tf) in counts {
            match post.iter_mut().find(|(k, _)| *k == tok) {
                Some(e) => e.1.push((i, tf)),
                None => post.push((tok, vec![(i, tf)])),
            }
        }
    }
    let n = docs.len();
    let avg = if n > 0 { (lens.iter().sum::<i64>() as f64 / n as f64).max(1.0) } else { 1.0 };
    let mut ok_cache: Vec<Option<bool>> = vec![None; n];
    let mut ok = |i: usize| -> R<bool> {
        if let Some(v) = ok_cache[i] {
            return Ok(v);
        }
        let v = matches(docs[i], filters) && match mode {
            None => true,
            Some(m) => gate(docs[i], m, as_of)?["allowed"] == Value::Bool(true),
        };
        ok_cache[i] = Some(v);
        Ok(v)
    };
    let mut scored: Vec<(usize, f64)> = Vec::new();
    if terms.is_empty() {
        for i in 0..n {
            if ok(i)? {
                scored.push((i, 0.0));
            }
        }
        scored.sort_by(|a, b| s_of(docs[a.0], "id").as_bytes().cmp(s_of(docs[b.0], "id").as_bytes()));
    } else {
        for term in &terms {
            let Some((_, list)) = post.iter().find(|(k, _)| k == term) else { continue };
            if list.is_empty() {
                continue;
            }
            let df = list.len() as f64;
            let idf = ((n as f64 - df + 0.5) / (df + 0.5) + 1.0).ln();
            for &(i, tf) in list {
                if !ok(i)? {
                    continue;
                }
                let tf = tf as f64;
                let den = tf + 1.5 * (1.0 - 0.75 + 0.75 * (lens[i] as f64 / avg));
                let add = idf * ((tf * 2.5) / den);
                match scored.iter_mut().find(|(k, _)| *k == i) {
                    Some(e) => e.1 += add,
                    None => scored.push((i, 0.0 + add)),
                }
            }
        }
        scored.retain(|(_, s)| *s > 0.0);
        scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal).then_with(|| smart_cmp(s_of(docs[a.0], "id"), s_of(docs[b.0], "id"))));
    }
    let mut facets: [(&str, &str, Vec<(String, i64)>); 3] = [("categories", "category", Vec::new()), ("languages", "language", Vec::new()), ("source_repos", "source_repo", Vec::new())];
    let mut hits = Vec::new();
    let summary_time = if as_of != 0 { as_of } else { now() };
    for &(i, score) in &scored {
        let r = docs[i];
        for (_, field, counts) in facets.iter_mut() {
            let k = s_of(r, field).to_string();
            match counts.iter_mut().find(|(x, _)| *x == k) {
                Some(e) => e.1 += 1,
                None => counts.push((k, 1)),
            }
        }
        let mut h = match summary(r, mode.unwrap_or("strict"), summary_time)? {
            Value::Object(m) => m,
            _ => unreachable!(),
        };
        h.entry("score").or_insert(phpjson::num(round(score, 6)));
        h.entry("snippet").or_insert(Value::from(snippet(r, &terms)));
        hits.push(Value::Object(h));
    }
    let mut fm = Map::new();
    for (name, _, mut counts) in facets {
        counts.sort_by(|a, b| smart_cmp(&a.0, &b.0));
        let mut m = Map::new();
        for (k, c) in counts {
            m.insert(k, Value::from(c));
        }
        fm.insert(name.into(), Value::Object(m));
    }
    Ok(json!({"query": q, "terms": terms, "total": hits.len(), "hits": hits, "facets": Value::Object(fm)}))
}

/// `gdStats($resources)`.
pub fn stats(resources: &Map<String, Value>) -> Value {
    let mut sealed = 0;
    let mut bytes = 0usize;
    let mut words = 0i64;
    let fields = [("categories", "category"), ("languages", "language"), ("source_repos", "source_repo"), ("privacy", "privacy_level"), ("recall_modes", "recall_mode")];
    let mut counts: Vec<Vec<(String, i64)>> = vec![Vec::new(); 5];
    for r in resources.values() {
        let body = s_of(r, "body");
        if is_sealed(body) {
            sealed += 1;
        }
        bytes += body.len();
        words += integrity(&safe_body(body))["words"].as_i64().unwrap_or(0);
        for (n, (_, f)) in fields.iter().enumerate() {
            let k = s_of(r, f).to_string();
            match counts[n].iter_mut().find(|(x, _)| *x == k) {
                Some(e) => e.1 += 1,
                None => counts[n].push((k, 1)),
            }
        }
    }
    let mut out = Map::new();
    out.insert("total".into(), Value::from(resources.len()));
    out.insert("sealed".into(), Value::from(sealed));
    out.insert("bytes".into(), Value::from(bytes));
    out.insert("words".into(), Value::from(words));
    for (n, (name, _)) in fields.iter().enumerate() {
        let mut c = counts[n].clone();
        c.sort_by(|a, b| b.1.cmp(&a.1));
        let mut m = Map::new();
        for (k, v) in c {
            m.insert(k, Value::from(v));
        }
        out.insert((*name).into(), Value::Object(m));
    }
    Value::Object(out)
}

/// `gdSkillMeta($r)`.
fn skill_meta(r: &Value) -> Value {
    let mut m = match r.get("metadata") {
        Some(Value::Object(o)) => o.clone(),
        _ => Map::new(),
    };
    m.entry("author").or_insert(r.get("source_repo").cloned().unwrap_or(Value::Null));
    m.entry("version").or_insert(Value::from("1.0.0"));
    m.entry("category").or_insert(r.get("category").cloned().unwrap_or(Value::Null));
    if !m.get("tags").is_some_and(phpjson::is_array) {
        m.insert("tags".into(), r.get("tags").cloned().unwrap_or(Value::Null));
    }
    Value::Object(m)
}

fn name_or_id(r: &Value) -> &str {
    let n = s_of(r, "name");
    if n.is_empty() { s_of(r, "id") } else { n }
}

fn desc_or_title(r: &Value) -> &str {
    let d = s_of(r, "description");
    if d.is_empty() { s_of(r, "title") } else { d }
}

/// `gdSkills($resources)`.
pub fn skills(resources: &Map<String, Value>) -> Value {
    let mut out = Vec::new();
    for r in sorted(resources, true) {
        if s_of(r, "category") != "agent-skill" {
            continue;
        }
        out.push(json!({"id": r["id"], "name": name_or_id(r), "title": r["title"], "description": desc_or_title(r), "language": r["language"],
            "source_repo": r["source_repo"], "source_url": r["source_url"], "tags": r["tags"], "metadata": skill_meta(r), "privacy_level": r["privacy_level"],
            "recall_mode": r["recall_mode"], "sealed": is_sealed(s_of(r, "body")), "sha256": r["sha256"], "updated_at": r["updated_at"]}));
    }
    json!({"protocol": "mercury-agent-skills/v1", "include_private": true, "total": out.len(), "skills": out})
}

/// `gdSkillExport($resources, $id)`.
pub fn skill_export(resources: &Map<String, Value>, id: &str) -> R<Value> {
    if !is_slug(id) {
        return gd("invalid_id", format!("Invalid skill slug '{id}'"), 400);
    }
    let r = match resources.get(id) {
        Some(r) if r.is_object() && s_of(r, "category") == "agent-skill" => r,
        _ => return gd("not_found", format!("Agent skill '{id}' not found"), 404),
    };
    let name = name_or_id(r);
    let desc = desc_or_title(r);
    let meta = skill_meta(r);
    let mut lines = vec!["---".to_string(), format!("name: {}", yaml(&Value::from(name), 0)), format!("description: {}", yaml(&Value::from(desc), 0)), "metadata:".into()];
    if let Value::Object(m) = &meta {
        for (k, v) in m {
            if phpjson::is_array(v) && !is_php_list(v) {
                lines.push(format!("  {k}:{}", yaml(v, 4)));
            } else {
                lines.push(format!("  {k}: {}", yaml(v, 4)));
            }
        }
    }
    lines.push("---".into());
    lines.push(String::new());
    let safe = safe_body(s_of(r, "body"));
    let body = php_rtrim(safe.trim_start_matches('\n'));
    if !body.is_empty() {
        lines.push(body.to_string());
        lines.push(String::new());
    }
    Ok(json!({"ok": true, "bundle": {"id": r["id"], "name": name, "description": desc, "metadata": meta, "tags": r["tags"],
        "privacy_level": r["privacy_level"], "sealed": is_sealed(s_of(r, "body")), "skill_markdown": lines.join("\n")}}))
}

fn php_rtrim(s: &str) -> &str {
    s.trim_end_matches([' ', '\t', '\n', '\r', '\0', '\x0B'])
}

/// `gdCtxScore($r, $terms, $body)`.
fn ctx_score(r: &Value, terms: &[String], body: &str) -> R<f64> {
    let conf = conf_of(r);
    if terms.is_empty() {
        return Ok(round(conf * 10.0 + if s_of(r, "category") == "agent-skill" { 1.5 } else { 1.0 } + if truthy(r.get("grounded")) { 0.5 } else { 0.0 }, 4));
    }
    let tags: Vec<&str> = r.get("tags").map(phpjson::values).unwrap_or_default().into_iter().map(|t| t.as_str().unwrap_or("")).collect();
    // PHP builds an array keyed by these strings: a repeated key keeps its first position and its last weight
    let raw: Vec<(String, f64)> = vec![
        (s_of(r, "id").to_ascii_lowercase(), 6.0),
        (s_of(r, "title").to_ascii_lowercase(), 5.0),
        (tags.join(" ").to_ascii_lowercase(), 4.0),
        (s_of(r, "description").to_ascii_lowercase(), 3.0),
        (format!("{} {} {}", s_of(r, "category"), s_of(r, "language"), s_of(r, "source_repo")).to_ascii_lowercase(), 2.5),
    ];
    let mut fields: Vec<(String, f64)> = Vec::new();
    for (k, w) in raw {
        // an integer-like key is an int for PHP, and str_contains(int, …) throws under strict_types
        if int_key(&k) {
            return Err(Fail::Php);
        }
        match fields.iter_mut().find(|(x, _)| *x == k) {
            Some(e) => e.1 = w,
            None => fields.push((k, w)),
        }
    }
    let lower = body.to_ascii_lowercase();
    let mut score = 0.0;
    let mut matched = 0;
    for term in terms {
        let mut ts = 0.0;
        for (hay, w) in &fields {
            if !hay.is_empty() && hay.contains(term.as_str()) {
                ts += w;
            }
        }
        let hits = lower.matches(term.as_str()).count().min(8);
        if hits > 0 {
            ts += 1.0 + hits as f64 * 0.6;
        }
        if ts > 0.0 {
            matched += 1;
            score += ts;
        }
    }
    if score == 0.0 {
        return Ok(0.0);
    }
    Ok(round(score + (matched as f64 / terms.len() as f64) * 3.0 + conf * 0.5, 4))
}

/// `mb_strrpos($c, $needle)` in characters, `0` when absent (`(int)false`).
fn mb_strrpos0(hay: &str, needle: char) -> usize {
    hay.rfind(needle).map_or(0, |b| hay[..b].chars().count())
}

/// `gdCut($text, $max, $suffix)`.
fn cut(text: &str, max: usize, suffix: &str) -> String {
    if max == 0 {
        return String::new();
    }
    if mb_len(text) <= max {
        return text.into();
    }
    let lim = max.saturating_sub(mb_len(suffix));
    if lim == 0 {
        return mb_substr(text, max);
    }
    let mut c = mb_substr(text, lim);
    let br = mb_strrpos0(&c, '\n').max(mb_strrpos0(&c, ' '));
    if br >= lim / 2 {
        c = mb_substr(&c, br);
    }
    format!("{}{suffix}", php_rtrim(&c))
}

/// `gdContext($resources, $q, $mode, $maxTokens, $asOf)`.
pub fn context(resources: &Map<String, Value>, q: &str, mode: &str, max_tokens: i64, as_of: i64) -> R<Value> {
    let max_tokens = max_tokens.clamp(1, 32000);
    let max_chars = (max_tokens * 4) as usize;
    let lowered = trim(q).to_ascii_lowercase();
    let terms: Vec<String> = lowered
        .split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-'))
        .filter(|t| !t.is_empty())
        .map(String::from)
        .collect();
    let mut cands: Vec<(&Value, Value, String, f64)> = Vec::new();
    for r in resources.values() {
        let g = gate(r, mode, as_of)?;
        if g["allowed"] != Value::Bool(true) {
            continue;
        }
        let body = trim(&safe_body(s_of(r, "body"))).to_string();
        let score = ctx_score(r, &terms, &body)?;
        if !terms.is_empty() && score <= 0.0 {
            continue;
        }
        cands.push((r, g, body, score));
    }
    cands.sort_by(|a, b| b.3.partial_cmp(&a.3).unwrap_or(Ordering::Equal).then_with(|| smart_cmp(s_of(a.0, "id"), s_of(b.0, "id"))));
    let mut sections: Vec<String> = Vec::new();
    let mut items = Vec::new();
    let mut used: i64 = 0;
    for (r, g, body, score) in &cands {
        let sep: i64 = if sections.is_empty() { 0 } else { 2 };
        let left = max_chars as i64 - used - sep;
        if left <= 0 {
            break;
        }
        let head = format!("## {} ({} | {} | {})\n", s_of(r, "title"), s_of(r, "id"), s_of(r, "category"), g["label"].as_str().unwrap_or(""));
        let item = |tokens: usize, truncated: bool| {
            json!({"id": r["id"], "title": r["title"], "category": r["category"], "language": r["language"], "source_repo": r["source_repo"],
                "privacy_level": r["privacy_level"], "sealed": is_sealed(s_of(r, "body")), "score": phpjson::num(*score), "gate_decision": g,
                "tokens": tokens, "truncated": truncated})
        };
        let full_len = mb_len(&head) + mb_len(body);
        if full_len as i64 <= left {
            sections.push(format!("{head}{body}"));
            used += sep + full_len as i64;
            items.push(item(full_len.div_ceil(4), false));
            continue;
        }
        let budget = left - mb_len(&head) as i64;
        if budget >= 24 {
            let ex = if budget > 23 { cut(body, budget as usize, "\n...[truncated]") } else { mb_substr(body, budget as usize) };
            let len = mb_len(&head) + mb_len(&ex);
            if !ex.is_empty() && len as i64 <= left {
                sections.push(format!("{head}{ex}"));
                items.push(item(len.div_ceil(4), true));
            }
        }
        break;
    }
    let md = sections.join("\n\n");
    Ok(json!({"query": trim(q), "mode": mode, "as_of": gmdate_iso(as_of), "max_tokens": max_tokens, "used_tokens": mb_len(&md).div_ceil(4),
        "include_private": true, "total_candidates": cands.len(), "items": items, "packed_markdown": md}))
}

/// `gdRecall($resources, $filters, $modeParam, $asOf)`.
pub fn recall(resources: &Map<String, Value>, filters: &Filters, mode_param: &str, as_of: i64) -> R<Value> {
    let m = if mode_param.is_empty() { None } else { Some(mode(mode_param)?) };
    let mut items = Vec::new();
    let mut rejected = Vec::new();
    for r in sorted(resources, true) {
        if !matches(r, filters) {
            continue;
        }
        let s = summary(r, m.as_deref().unwrap_or("strict"), as_of)?;
        if m.is_some() && s["gate_decision"]["allowed"] != Value::Bool(true) {
            rejected.push(s);
            continue;
        }
        items.push(s);
    }
    Ok(json!({"items": items, "total": items.len(), "mode": m.as_deref().unwrap_or("strict"), "as_of": gmdate_iso(as_of), "rejected": rejected}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn php_scalars() {
        assert_eq!(float_str(1.0), "1");
        assert_eq!(float_str(0.857), "0.857");
        assert_eq!(float_str(0.1 + 0.2), "0.3");
        assert_eq!(float_str(0.00001), "1.0E-5");
        assert_eq!(float_str(1e20), "1.0E+20");
        assert_eq!(float_str(123456.5), "123456.5");
        assert_eq!(smart_cmp("100", "99"), Ordering::Greater);
        assert_eq!(smart_cmp("1e3", "999"), Ordering::Greater);
        assert_eq!(smart_cmp("abc", "abd"), Ordering::Less);
        assert_eq!(smart_cmp("ab", "abc"), Ordering::Less);
        assert!(int_key("10") && int_key("-3") && !int_key("010") && !int_key("1e3") && !int_key("-0"));
        assert_eq!(format!("{:08x}", crc32(b"hello")), "3610a686");
        assert!(numeric_str(" 0.5").is_some() && numeric_str("0.5 ").is_some() && numeric_str(".5").is_some() && numeric_str("5.").is_some());
        assert!(numeric_str("0x1A").is_none() && numeric_str("").is_none() && numeric_str("1e").is_none());
        assert!(!smart_order_total(["100", "5a", "99"].into_iter()));
        assert!(smart_order_total(["100", "99"].into_iter()) && smart_order_total(["a", "100", "b"].into_iter()));
    }

    #[test]
    fn dates() {
        assert_eq!(since("2026-12-04T00:00:00Z").unwrap().as_deref(), Some("2026-12-04T00:00:00Z"));
        assert_eq!(since("2026-12-04T01:30+01:30").unwrap().as_deref(), Some("2026-12-04T00:00:00Z"));
        assert_eq!(since("2026-12-04T00:00:59.999").unwrap().as_deref(), Some("2026-12-04T00:00:59Z"));
        assert_eq!(since("2026-12-04").unwrap(), None);
        assert_eq!(since("ayer").unwrap(), None);
        assert_eq!(since("2026-13-04T00:00Z"), Err(Fail::Php));
        assert_eq!(since("2026-02-30T00:00Z"), Err(Fail::Php));
        assert_eq!(time_of(Some("2026-12-04")).unwrap(), Some(1796342400));
        assert_eq!(time_of(Some("now")), Err(Fail::Php));
        assert_eq!(time_of(Some("")).unwrap(), None);
        assert_eq!(gmdate_iso(1796342400), "2026-12-04T00:00:00Z");
    }

    #[test]
    fn slugs_and_bodies() {
        assert_eq!(slug("Mi Nota.md").unwrap(), "mi-nota");
        assert_eq!(slug("a").unwrap(), "recurso-a");
        assert_eq!(slug("dir/--x--y--.MARKDOWN").unwrap(), "x-y");
        assert!(slug("ñandú.md").is_err());
        assert!(is_slug("ab") && !is_slug("a") && !is_slug("-ab") && !is_slug("Ab"));
        assert_eq!(safe_body("a\n```happier-e2ee\nsecret\n```\nb"), format!("a\n{REDACTED}\nb"));
        assert_eq!(safe_body("```happier-e2ee  \n\n```x"), format!("{REDACTED}x"));
        assert_eq!(safe_body("```happier-e2ee no newline"), "```happier-e2ee no newline");
        let i = integrity("uno dos\r\ntres\u{a0}cuatro");
        assert_eq!(i["words"], json!(4));
        assert_eq!(i["lines"], json!(2));
        assert_eq!(tokens("Hola, Mundo-2 ñandú"), vec!["hola", "mundo", "2", "ñandú"]);
        assert!(token_safe("Ünïcödé ñ Привет 漢字") && !token_safe("Ⓐ") && !token_safe("ΣΑΣ") && !token_safe("İ"));
    }

    #[test]
    fn yaml_frontmatter() {
        assert_eq!(yaml(&json!(["a", "b/c"]), 2), r#"["a", "b/c"]"#);
        assert_eq!(yaml(&json!({"author": "x", "tags": ["t"]}), 2), "\n  author: \"x\"\n  tags: [\"t\"]");
        assert_eq!(yaml(&json!(0.98), 0), "0.98");
        assert_eq!(yaml(&json!(1.0), 0), "1");
        assert_eq!(yaml(&json!([]), 0), "[]");
    }

    #[test]
    fn payload_rules() {
        let p = payload(&json!({"id": "ab", "title": " T ", "tags": ["x", "x", "", 3], "confidence": "0.8555", "valid_from": "2026-12-04T00:00Z", "grounded": 1}), None).unwrap();
        assert_eq!(p["title"], json!("T"));
        assert_eq!(p["tags"], json!(["x"]));
        assert_eq!(p["confidence"], json!(0.856));
        assert_eq!(p["valid_from"], json!("2026-12-04T00:00:00Z"));
        assert_eq!(p["grounded"], json!(true));
        assert_eq!(p.keys().cloned().collect::<Vec<_>>()[10..], ["grounded".to_string(), "valid_from".into(), "confidence".into()]);
        assert!(matches!(payload(&json!({"id": "a", "title": "t"}), None), Err(Fail::Gd(GdError { status: 422, .. }))));
        assert!(matches!(payload(&json!({"id": "A1", "title": "t"}), None), Err(Fail::Gd(GdError { status: 400, .. }))));
        assert!(matches!(payload(&json!({"id": "ab", "title": "t", "confidence": 2}), None), Err(Fail::Gd(_))));
        assert!(matches!(payload(&json!({"id": "ab", "title": "t", "valid_from": "2026-02-31T00:00Z"}), None), Err(Fail::Php)));
    }
}
