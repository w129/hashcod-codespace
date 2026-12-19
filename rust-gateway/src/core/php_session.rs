//! PHP's native session (`session_start()` with the `files` handler, `session.use_strict_mode = 1`) as the coupon
//! route uses it, with the production image's settings (no php.ini: `session.save_path` empty, so the system temp
//! directory; `sid_length` 32 and 4 bits per character, i.e. 32 lower-case hex digits; GC 1 in 100 starts, 1440 s;
//! `lazy_write` on; cache limiter `nocache`). `HASHCOD_SESSION_SAVE_PATH` overrides the directory (tests).
//!
//! Only sessions this platform's `PHPSESSID` actually holds are read: empty, or the single `hashcod_coupon_v1` entry
//! whose value is a scalar or a flat array of scalars (no floats). Anything else is reported as `Unsupported`, and the
//! caller hands the request to PHP.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::PathBuf;

/// A scalar or flat-array value of the PHP serializer.
#[derive(Debug, Clone, PartialEq)]
pub enum PVal {
    Null,
    Bool(bool),
    Int(i64),
    Str(Vec<u8>),
    /// Keys are ints or strings, values scalars.
    Arr(Vec<(PKey, PVal)>),
}

#[derive(Debug, Clone, PartialEq)]
pub enum PKey {
    Int(i64),
    Str(Vec<u8>),
}

impl PVal {
    pub fn get(&self, key: &str) -> Option<&PVal> {
        match self {
            PVal::Arr(items) => items.iter().find(|(k, _)| matches!(k, PKey::Str(s) if s == key.as_bytes())).map(|(_, v)| v),
            _ => None,
        }
    }
}

/// `session.save_path` (empty in production: the system temp directory).
pub fn save_dir() -> PathBuf {
    if let Ok(v) = std::env::var("HASHCOD_SESSION_SAVE_PATH") {
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    match std::env::var("TMPDIR") {
        Ok(v) if !v.is_empty() => PathBuf::from(if v.trim_end_matches('/').is_empty() { "/" } else { v.trim_end_matches('/') }),
        _ => PathBuf::from("/tmp"),
    }
}

/// `ps_files_valid_key`: 1..=256 characters of `[A-Za-z0-9,-]`.
fn valid_key(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b',' || b == b'-')
}

/// The session data as read, decoded: `Ok(None)` empty, `Ok(Some(v))` the coupon entry, `Err(())` anything else.
pub fn decode(data: &[u8]) -> Result<Option<PVal>, ()> {
    if data.is_empty() {
        return Ok(None);
    }
    let name = b"hashcod_coupon_v1|";
    let rest = data.strip_prefix(name.as_slice()).ok_or(())?;
    let (value, used) = parse(rest, true)?;
    if used != rest.len() {
        return Err(());
    }
    Ok(Some(value))
}

fn parse(s: &[u8], allow_array: bool) -> Result<(PVal, usize), ()> {
    let num = |s: &[u8], start: usize, end: u8| -> Result<(i64, usize), ()> {
        let stop = s[start..].iter().position(|&b| b == end).ok_or(())? + start;
        let text = std::str::from_utf8(&s[start..stop]).map_err(|_| ())?;
        let digits = text.strip_prefix('-').unwrap_or(text);
        if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) || (digits.len() > 1 && digits.starts_with('0')) {
            return Err(());
        }
        Ok((text.parse::<i64>().map_err(|_| ())?, stop + 1))
    };
    match s.first() {
        Some(b'N') if s.get(1) == Some(&b';') => Ok((PVal::Null, 2)),
        Some(b'b') if s.len() >= 4 && s[1] == b':' && (s[2] == b'0' || s[2] == b'1') && s[3] == b';' => Ok((PVal::Bool(s[2] == b'1'), 4)),
        Some(b'i') if s.get(1) == Some(&b':') => {
            let (n, end) = num(s, 2, b';')?;
            Ok((PVal::Int(n), end))
        }
        Some(b's') if s.get(1) == Some(&b':') => {
            let (len, at) = num(s, 2, b':')?;
            let len = usize::try_from(len).map_err(|_| ())?;
            if s.get(at) != Some(&b'"') || s.len() < at + 1 + len + 2 || &s[at + 1 + len..at + 3 + len] != b"\";" {
                return Err(());
            }
            Ok((PVal::Str(s[at + 1..at + 1 + len].to_vec()), at + 3 + len))
        }
        Some(b'a') if allow_array && s.get(1) == Some(&b':') => {
            let (count, mut at) = num(s, 2, b':')?;
            if s.get(at) != Some(&b'{') {
                return Err(());
            }
            at += 1;
            let mut items = Vec::new();
            for _ in 0..count {
                let (key, used) = parse(&s[at..], false)?;
                let key = match key {
                    PVal::Int(i) => PKey::Int(i),
                    PVal::Str(b) => PKey::Str(b),
                    _ => return Err(()),
                };
                at += used;
                let (value, used) = parse(&s[at..], false)?;
                at += used;
                items.push((key, value));
            }
            if s.get(at) != Some(&b'}') {
                return Err(());
            }
            Ok((PVal::Arr(items), at + 1))
        }
        _ => Err(()),
    }
}

/// `serialize()` of the values above.
pub fn encode_value(v: &PVal, out: &mut Vec<u8>) {
    match v {
        PVal::Null => out.extend_from_slice(b"N;"),
        PVal::Bool(b) => out.extend_from_slice(if *b { b"b:1;" } else { b"b:0;" }),
        PVal::Int(i) => out.extend_from_slice(format!("i:{i};").as_bytes()),
        PVal::Str(s) => {
            out.extend_from_slice(format!("s:{}:\"", s.len()).as_bytes());
            out.extend_from_slice(s);
            out.extend_from_slice(b"\";");
        }
        PVal::Arr(items) => {
            out.extend_from_slice(format!("a:{}:{{", items.len()).as_bytes());
            for (k, v) in items {
                match k {
                    PKey::Int(i) => encode_value(&PVal::Int(*i), out),
                    PKey::Str(s) => encode_value(&PVal::Str(s.clone()), out),
                }
                encode_value(v, out);
            }
            out.push(b'}');
        }
    }
}

/// The session's encoded data for `$_SESSION` holding only the coupon entry (or nothing).
pub fn encode(coupon: Option<&PVal>) -> Vec<u8> {
    let mut out = Vec::new();
    if let Some(v) = coupon {
        out.extend_from_slice(b"hashcod_coupon_v1|");
        encode_value(v, &mut out);
    }
    out
}

/// What the request's session id resolves to before anything is touched.
pub enum Probe {
    /// An existing session to reuse (its data decodes).
    Existing { id: String },
    /// A new session will be created (no usable id, or strict mode rejects it).
    New,
    /// PHP would see something this module does not reproduce.
    Unsupported,
}

/// Reads (without locking or writing) what `session_start()` would find for this `PHPSESSID` cookie.
pub fn probe(cookie: Option<&str>) -> Probe {
    let Some(id) = cookie else { return Probe::New };
    if id.is_empty() || id.contains(['\r', '\n', '\t', ' ', '<', '>', '\'', '"', '\\']) {
        return Probe::New;
    }
    if !valid_key(id) {
        return Probe::New; // strict mode: ps_files_key_exists fails, a new id is made
    }
    let path = save_dir().join(format!("sess_{id}"));
    match std::fs::symlink_metadata(&path) {
        Ok(m) if m.is_file() => match std::fs::read(&path) {
            Ok(raw) => match decode(&raw) {
                Ok(_) => Probe::Existing { id: id.to_string() },
                Err(()) => Probe::Unsupported,
            },
            Err(_) => Probe::Unsupported,
        },
        Ok(_) => Probe::Unsupported,
        Err(_) => Probe::New,
    }
}

/// An open, locked session file (`ps_files_open` + `LOCK_EX`), the data read at start, and whether the id is new.
pub struct Session {
    pub id: String,
    pub is_new: bool,
    file: File,
    path: PathBuf,
    read: Vec<u8>,
    pub data: Option<PVal>,
}

/// `bin2hex`-style id of 32 characters (`sid_length` 32, 4 bits per character).
fn new_id() -> String {
    let mut buf = [0u8; 16];
    getrandom::getrandom(&mut buf).expect("system randomness");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// `session_start()`: opens (creating with 0600) and locks the file of an existing or new id, and reads it. `None`
/// when the file cannot be opened or its contents changed into something unsupported since `probe`.
pub fn start(probe: &Probe) -> Option<Session> {
    let (id, is_new) = match probe {
        Probe::Existing { id } => (id.clone(), false),
        Probe::New => {
            let dir = save_dir();
            let mut id = new_id();
            while dir.join(format!("sess_{id}")).exists() {
                id = new_id();
            }
            (id, true)
        }
        Probe::Unsupported => return None,
    };
    let path = save_dir().join(format!("sess_{id}"));
    let mut file = OpenOptions::new().read(true).write(true).create(true).mode(0o600).open(&path).ok()?;
    file.lock().ok()?;
    let mut read = Vec::new();
    file.read_to_end(&mut read).ok()?;
    let data = decode(&read).ok()?;
    gc();
    Some(Session { id, is_new, file, path, read, data })
}

/// `php_session_gc()`: with probability 1/100, removes `sess_*` files not modified for 1440 s.
fn gc() {
    let mut r = [0u8; 4];
    if getrandom::getrandom(&mut r).is_err() || u32::from_le_bytes(r) % 100 != 0 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(save_dir()) else { return };
    let limit = std::time::SystemTime::now() - std::time::Duration::from_secs(1440);
    for entry in entries.flatten() {
        if !entry.file_name().to_string_lossy().starts_with("sess_") {
            continue;
        }
        if let Ok(m) = entry.metadata() {
            if m.is_file() && m.modified().is_ok_and(|t| t < limit) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

impl Session {
    /// The session cookie `session_start()` sends for a new id.
    pub fn cookie(&self, secure: bool) -> String {
        format!("PHPSESSID={}; path=/{}; HttpOnly; SameSite=Lax", self.id, if secure { "; secure" } else { "" })
    }

    /// The end of the request (`session_write_close`): writes the new data, or only touches the file when the data
    /// did not change (`lazy_write`); then unlocks.
    pub fn close(mut self, coupon: Option<&PVal>) {
        let data = encode(coupon);
        if data == self.read {
            let now = std::time::SystemTime::now();
            let _ = self.file.set_times(std::fs::FileTimes::new().set_accessed(now).set_modified(now));
        } else {
            if data.len() < self.read.len() {
                let _ = self.file.set_len(0);
            }
            let _ = self.file.seek(SeekFrom::Start(0));
            let _ = self.file.write_all(&data);
        }
        let _ = self.file.unlock();
        let _ = &self.path;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_and_encodes_like_php() {
        let raw = b"hashcod_coupon_v1|a:3:{s:4:\"code\";s:33:\"HC20-TRTB4H-YFVQX59L-1D02C97EA988\";s:9:\"issued_at\";i:1797644177;s:10:\"expires_ts\";i:1800236177;}";
        let v = decode(raw).unwrap().unwrap();
        assert_eq!(v.get("code"), Some(&PVal::Str(b"HC20-TRTB4H-YFVQX59L-1D02C97EA988".to_vec())));
        assert_eq!(encode(Some(&v)), raw.to_vec());
        assert_eq!(decode(b"").unwrap(), None);
        assert!(decode(b"other|i:1;").is_err());
        assert!(decode(b"hashcod_coupon_v1|d:1.5;").is_err());
        assert!(decode(b"hashcod_coupon_v1|i:1;x|i:2;").is_err());
        assert_eq!(decode(b"hashcod_coupon_v1|a:1:{i:0;b:1;}").unwrap(), Some(PVal::Arr(vec![(PKey::Int(0), PVal::Bool(true))])));
        assert!(decode(b"hashcod_coupon_v1|s:3:\"ab\";").is_err());
        assert!(valid_key("abc,-09") && !valid_key("a b") && !valid_key(""));
    }
}
