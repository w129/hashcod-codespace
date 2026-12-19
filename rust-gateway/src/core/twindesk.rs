//! TwinDesk pairing and WebRTC signaling relay, moved from `twindesk-lib.php`: a short-lived pairing code links a phone
//! to an account, then phone and browser exchange their offer/answer and ICE candidates through per-role queues. The
//! records live in the local-file fallback PHP uses when the shared Redis store is not configured (`data_storage/
//! security/twindesk-*`, each stamped with `_stored_at` and `_ttl`, expired files removed on read); with Redis
//! configured the route is PHP's.

use std::path::{Path, PathBuf};

use base64::Engine;
use serde_json::{json, Map, Value};

use super::gitdock::{mb_substr, sha256_hex, trim};
use super::phpjson;
use super::state_files::{mkdir_0700, Locked};

pub const PAIR_TTL: i64 = 1200;
pub const SESSION_TTL: i64 = 1800;
const QUEUE_MAX: usize = 200;

/// A record this module cannot read as PHP would (a nesting serde_json does not take, a value whose cast is not
/// reproduced): the request goes to PHP.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Php;

pub type R<T> = Result<T, Php>;

fn now() -> i64 {
    super::auth::now()
}

pub fn pair_file(app: &Path, code: &str) -> PathBuf {
    app.join("data_storage/security/twindesk-pairing").join(format!("{}.json", sha256_hex(code.as_bytes())))
}

pub fn signal_file(app: &Path, code: &str, role: &str) -> PathBuf {
    app.join("data_storage/security/twindesk-signal").join(format!("{role}-{}.json", sha256_hex(code.as_bytes())))
}

/// `twindeskStore($ns, $key, $record, $ttl, $fallbackPath)` (local file).
fn store(path: &Path, mut record: Map<String, Value>, ttl: i64) -> bool {
    record.insert("_stored_at".into(), Value::from(now()));
    record.insert("_ttl".into(), Value::from(ttl));
    let json = phpjson::encode(&Value::Object(record), phpjson::SLASHES);
    let Some(dir) = path.parent() else { return false };
    mkdir_0700(dir);
    if !dir.is_dir() {
        return false;
    }
    // file_put_contents($path, $json, LOCK_EX)
    match Locked::open(path) {
        Some(mut h) => {
            h.replace(&json);
            true
        }
        None => false,
    }
}

/// `twindeskRead($ns, $key, $fallbackPath)` (local file): `Ok(None)` for a missing, unreadable or expired record (an
/// expired or malformed one is deleted, as PHP does). `unlink: false` only looks.
fn read(path: &Path, unlink: bool) -> R<Option<Map<String, Value>>> {
    let Ok(raw) = std::fs::read(path) else { return Ok(None) };
    let d = match super::hcs::decode_php(&raw) {
        super::Step::Go(d) => d,
        _ => return Err(Php),
    };
    let fresh = match &d {
        Some(Value::Object(m)) => match (m.get("_stored_at").and_then(Value::as_i64), m.get("_ttl").and_then(Value::as_i64)) {
            (Some(at), Some(ttl)) if m["_stored_at"].is_i64() && m["_ttl"].is_i64() => now() - at <= ttl,
            _ => false,
        },
        _ => false,
    };
    if !fresh {
        if unlink {
            let _ = std::fs::remove_file(path);
        }
        return Ok(None);
    }
    match d {
        Some(Value::Object(m)) => Ok(Some(m)),
        _ => Ok(None),
    }
}

fn b64url(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

/// `twindeskIssuePairing($uid, $origin)`.
pub fn issue(app: &Path, uid: &str, origin: &str) -> Value {
    let code = b64url(16);
    let mut rec = Map::new();
    rec.insert("uid".into(), Value::from(uid));
    rec.insert("status".into(), Value::from("pending"));
    rec.insert("created_at".into(), Value::from(now()));
    store(&pair_file(app, &code), rec, PAIR_TTL);
    json!({"code": code, "pairUrl": format!("{}/twindesk/pair/{code}", origin.trim_end_matches('/')), "expiresIn": PAIR_TTL})
}

/// `(string)$v` for a stored value.
fn strval(v: Option<&Value>) -> R<String> {
    phpjson::strval(v).map_err(|_| Php)
}

fn status_of(record: Option<&Map<String, Value>>, uid: &str) -> R<&'static str> {
    let Some(r) = record else { return Ok("expired") };
    if strval(r.get("uid"))? != uid {
        return Ok("expired");
    }
    let st = match r.get("status") {
        None | Some(Value::Null) => "pending".to_string(),
        v => strval(v)?,
    };
    Ok(if st == "connected" { "connected" } else { "pending" })
}

/// `twindeskPairingStatus($code, $uid)`.
pub fn status(app: &Path, code: &str, uid: &str) -> R<&'static str> {
    let r = read(&pair_file(app, code), true)?;
    status_of(r.as_ref(), uid)
}

/// `twindeskClaimPairing($code, $deviceName)`: the device token, or the error code.
pub fn claim(app: &Path, code: &str, device_name: &str) -> R<Result<String, &'static str>> {
    let path = pair_file(app, code);
    let Some(mut rec) = read(&path, true)? else { return Ok(Err("not_found")) };
    if rec.get("status").and_then(Value::as_str) == Some("connected") {
        return Ok(Err("already_claimed"));
    }
    let token = b64url(24);
    rec.insert("status".into(), Value::from("connected"));
    rec.insert("device_token_hash".into(), Value::from(sha256_hex(token.as_bytes())));
    rec.insert("device_name".into(), Value::from(mb_substr(trim(device_name), 80)));
    rec.insert("claimed_at".into(), Value::from(now()));
    if !store(&path, rec, SESSION_TTL) {
        return Ok(Err("storage"));
    }
    Ok(Ok(token))
}

/// `twindeskDeviceTokenValid($code, $deviceToken)`.
pub fn device_token_valid(app: &Path, code: &str, token: &str) -> R<bool> {
    let rec = read(&pair_file(app, code), true)?;
    let hash = rec.as_ref().and_then(|r| r.get("device_token_hash")).and_then(Value::as_str);
    Ok(hash.is_some_and(|h| !token.is_empty() && h == sha256_hex(token.as_bytes())))
}

/// `twindeskTouchSession($code)`.
pub fn touch(app: &Path, code: &str) -> R<()> {
    let path = pair_file(app, code);
    if let Some(rec) = read(&path, true)? {
        store(&path, rec, SESSION_TTL);
    }
    Ok(())
}

fn queue_items(q: Option<&Map<String, Value>>) -> R<Vec<Value>> {
    match q.and_then(|q| q.get("items")) {
        Some(Value::Array(a)) => Ok(a.clone()),
        Some(Value::Object(m)) if m.is_empty() => Ok(Vec::new()),
        Some(Value::Object(_)) => Err(Php),
        _ => Ok(Vec::new()),
    }
}

/// `twindeskSignalPush($code, $role, $message)`: the message's sequence number, `None` on a storage failure.
pub fn push(app: &Path, code: &str, role: &str, message: &Value) -> R<Option<i64>> {
    let path = signal_file(app, code, role);
    let q = read(&path, true)?;
    let mut items = queue_items(q.as_ref())?;
    let next = q.as_ref().and_then(|q| q.get("next_seq")).filter(|v| v.is_i64()).and_then(Value::as_i64).unwrap_or(0);
    let seq = next + 1;
    items.push(json!({"seq": seq, "at": now(), "message": message}));
    if items.len() > QUEUE_MAX {
        items.drain(..items.len() - QUEUE_MAX);
    }
    let mut rec = Map::new();
    rec.insert("items".into(), Value::Array(items));
    rec.insert("next_seq".into(), Value::from(seq));
    Ok(if store(&path, rec, SESSION_TTL) { Some(seq) } else { None })
}

/// `twindeskSignalPoll($code, $role, $since)`.
pub fn poll(app: &Path, code: &str, role: &str, since: i64) -> R<Vec<Value>> {
    let q = read(&signal_file(app, code, role), true)?;
    let mut out = Vec::new();
    for item in queue_items(q.as_ref())? {
        if !phpjson::is_array(&item) {
            continue;
        }
        let seq = phpjson::intval(phpjson::get(&item, "seq")).map_err(|_| Php)?;
        if seq > since {
            out.push(item);
        }
    }
    Ok(out)
}

/// `twindeskPairRead($code) !== null` (local file): whether a pairing record is there and fresh. `unlink: false` only
/// looks (an expired record is left for the call that counts); `Err` where PHP would read the record its own way.
pub fn pair_valid(app: &Path, code: &str, unlink: bool) -> R<bool> {
    read(&pair_file(app, code), unlink).map(|r| r.is_some())
}

/// Whether every record this request may read can be read here as PHP reads it (decided before anything is written).
pub fn readable(app: &Path, code: &str) -> bool {
    let pair = read(&pair_file(app, code), false);
    let pair_ok = match &pair {
        Ok(Some(r)) => strval(r.get("uid")).is_ok() && (r.get("status").is_none() || strval(r.get("status")).is_ok()),
        Ok(None) => true,
        Err(_) => false,
    };
    pair_ok
        && ["phone", "browser"].iter().all(|role| match read(&signal_file(app, code, role), false) {
            Ok(q) => queue_items(q.as_ref()).is_ok_and(|items| items.iter().all(|i| !phpjson::is_array(i) || phpjson::intval(phpjson::get(i, "seq")).is_ok())),
            Err(_) => false,
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairing_and_signals() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path();
        let issued = issue(app, "uid-1", "https://h.test/");
        let code = issued["code"].as_str().unwrap().to_string();
        assert_eq!(code.len(), 22);
        assert_eq!(issued["pairUrl"], json!(format!("https://h.test/twindesk/pair/{code}")));
        assert_eq!(status(app, &code, "uid-1").unwrap(), "pending");
        assert_eq!(status(app, &code, "uid-2").unwrap(), "expired");
        let token = claim(app, &code, "  Mi Pixel  ").unwrap().unwrap();
        assert_eq!(claim(app, &code, "x").unwrap(), Err("already_claimed"));
        assert_eq!(status(app, &code, "uid-1").unwrap(), "connected");
        assert!(device_token_valid(app, &code, &token).unwrap() && !device_token_valid(app, &code, "nope").unwrap());
        assert_eq!(push(app, &code, "phone", &json!({"type": "offer"})).unwrap(), Some(1));
        assert_eq!(push(app, &code, "phone", &json!([])).unwrap(), Some(2));
        assert_eq!(poll(app, &code, "phone", 1).unwrap().len(), 1);
        assert!(readable(app, &code));
        // an expired record is gone on read
        let path = pair_file(app, &code);
        std::fs::write(&path, r#"{"uid":"uid-1","_stored_at":1,"_ttl":5}"#).unwrap();
        assert_eq!(status(app, &code, "uid-1").unwrap(), "expired");
        assert!(!path.exists());
    }
}
