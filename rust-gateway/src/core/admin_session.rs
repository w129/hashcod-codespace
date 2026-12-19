//! The administrative PHP session (`adminSession()` in admin-device.php): PHP's native `files` handler with
//! `session.save_path` = `data_storage/admin-sessions`, `use_strict_mode` and `use_only_cookies` on, `gc_maxlifetime`
//! 86 700 s (GC 1 start in 100), cookie `__Host-hashcod_admin` (`hashcod_desktop_admin` in the desktop app: not
//! Secure), lifetime 0, path `/`, HttpOnly, SameSite=Strict, the `nocache` cache limiter, `lazy_write` on, ids of 32
//! lower-case hex digits.
//!
//! Only sessions whose entries are scalars (what the admin code stores) are read; anything else is `Unsupported` and
//! the caller hands the request to PHP. With Redis configured (`sharedStateUseSessions`) the session lives in Redis:
//! the caller checks that first.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use super::php_session::{encode_value, PVal};
use super::Reply;

const GC_MAXLIFETIME: u64 = 86_400 + 300;

/// One `$_SESSION` entry's value (scalars only).
pub type Entries = Vec<(String, PVal)>;

/// `session.save_path`.
pub fn dir(app: &Path) -> PathBuf {
    app.join("data_storage/admin-sessions")
}

pub fn cookie_name(desktop: bool) -> &'static str {
    if desktop { "hashcod_desktop_admin" } else { "__Host-hashcod_admin" }
}

fn valid_key(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b',' || b == b'-')
}

/// The `php` serialize handler's data (`name|value…`) with scalar values; `Err` for anything else.
pub fn decode(data: &[u8]) -> Result<Entries, ()> {
    let mut out = Vec::new();
    let mut at = 0;
    while at < data.len() {
        let bar = data[at..].iter().position(|&b| b == b'|').ok_or(())? + at;
        let name = std::str::from_utf8(&data[at..bar]).map_err(|_| ())?.to_string();
        if name.is_empty() {
            return Err(());
        }
        let (value, used) = scalar(&data[bar + 1..])?;
        out.push((name, value));
        at = bar + 1 + used;
    }
    Ok(out)
}

fn scalar(s: &[u8]) -> Result<(PVal, usize), ()> {
    let num = |start: usize, end: u8| -> Result<(i64, usize), ()> {
        let stop = s.get(start..).ok_or(())?.iter().position(|&b| b == end).ok_or(())? + start;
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
            let (n, end) = num(2, b';')?;
            Ok((PVal::Int(n), end))
        }
        Some(b's') if s.get(1) == Some(&b':') => {
            let (len, at) = num(2, b':')?;
            let len = usize::try_from(len).map_err(|_| ())?;
            if s.get(at) != Some(&b'"') || s.len() < at + 1 + len + 2 || &s[at + 1 + len..at + 3 + len] != b"\";" {
                return Err(());
            }
            Ok((PVal::Str(s[at + 1..at + 1 + len].to_vec()), at + 3 + len))
        }
        _ => Err(()),
    }
}

pub fn encode(entries: &Entries) -> Vec<u8> {
    let mut out = Vec::new();
    for (k, v) in entries {
        out.extend_from_slice(k.as_bytes());
        out.push(b'|');
        encode_value(v, &mut out);
    }
    out
}

/// What `session_start()` would find for the request's cookie, read without locking or writing.
pub enum Probe {
    Existing(String),
    New,
    Unsupported,
}

pub fn probe(app: &Path, cookie: Option<&str>) -> Probe {
    let Some(id) = cookie else { return Probe::New };
    if id.is_empty() || id.contains(['\r', '\n', '\t', ' ', '<', '>', '\'', '"', '\\']) || !valid_key(id) {
        return Probe::New;
    }
    let path = dir(app).join(format!("sess_{id}"));
    match std::fs::symlink_metadata(&path) {
        Ok(m) if m.is_file() => match std::fs::read(&path) {
            Ok(raw) if decode(&raw).is_ok() => Probe::Existing(id.to_string()),
            _ => Probe::Unsupported,
        },
        Ok(_) => Probe::Unsupported,
        Err(_) => Probe::New,
    }
}

fn new_id(dir: &Path) -> String {
    loop {
        let mut buf = [0u8; 16];
        getrandom::getrandom(&mut buf).expect("system randomness");
        let id: String = buf.iter().map(|b| format!("{b:02x}")).collect();
        if !dir.join(format!("sess_{id}")).exists() {
            return id;
        }
    }
}

/// An open session: the locked file, the data read, `$_SESSION`.
pub struct Session {
    pub id: String,
    file: Option<File>,
    path: PathBuf,
    read: Vec<u8>,
    pub data: Entries,
    secure: bool,
    name: &'static str,
    app: PathBuf,
}

fn open_locked(path: &Path) -> Option<(File, Vec<u8>)> {
    let mut file = OpenOptions::new().read(true).write(true).create(true).mode(0o600).open(path).ok()?;
    file.lock().ok()?;
    let mut read = Vec::new();
    file.read_to_end(&mut read).ok()?;
    Some((file, read))
}

/// `php_session_gc()`: 1 start in 100 removes the `sess_*` files older than `gc_maxlifetime`.
fn gc(dir: &Path) {
    let mut r = [0u8; 4];
    if getrandom::getrandom(&mut r).is_err() || u32::from_le_bytes(r) % 100 != 0 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let limit = std::time::SystemTime::now() - std::time::Duration::from_secs(GC_MAXLIFETIME);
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
    fn cookie(&self) -> String {
        format!("{}={}; path=/{}; HttpOnly; SameSite=Strict", self.name, self.id, if self.secure { "; secure" } else { "" })
    }

    /// `php_session_remove_cookie()` + `php_session_send_cookie()`.
    fn send_cookie(&self, out: &mut Reply) {
        let prefix = format!("{}=", self.name);
        out.headers.retain(|(n, v)| !(n.eq_ignore_ascii_case("set-cookie") && v.starts_with(&prefix)));
        out.add_header("Set-Cookie", self.cookie());
    }

    /// `session_start()` after `adminSession()`'s settings: the directory (0700), the cookie of a new id, the cache
    /// limiter headers. `None` when the file cannot be opened or turned unsupported since `probe`.
    pub fn start(app: &Path, probe: &Probe, desktop: bool, out: &mut Reply) -> Option<Session> {
        let d = dir(app);
        if !d.is_dir() {
            use std::os::unix::fs::DirBuilderExt;
            let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&d);
        }
        let (id, is_new) = match probe {
            Probe::Existing(id) => (id.clone(), false),
            Probe::New => (new_id(&d), true),
            Probe::Unsupported => return None,
        };
        let path = d.join(format!("sess_{id}"));
        let (file, read) = open_locked(&path)?;
        let data = decode(&read).ok()?;
        let s = Session { id, file: Some(file), path, read, data, secure: !desktop, name: cookie_name(desktop), app: app.to_path_buf() };
        if is_new {
            s.send_cookie(out);
        }
        out.header("Expires", "Thu, 19 Nov 1981 08:52:00 GMT");
        out.header("Cache-Control", "no-store, no-cache, must-revalidate");
        out.header("Pragma", "no-cache");
        gc(&d);
        Some(s)
    }

    pub fn get(&self, key: &str) -> Option<&PVal> {
        self.data.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    /// `$_SESSION[$key] = $v` (an existing key keeps its place).
    pub fn set(&mut self, key: &str, v: PVal) {
        match self.data.iter_mut().find(|(k, _)| k == key) {
            Some(slot) => slot.1 = v,
            None => self.data.push((key.to_string(), v)),
        }
    }

    pub fn unset(&mut self, key: &str) {
        self.data.retain(|(k, _)| k != key);
    }

    /// `session_regenerate_id(true)`: the old file goes, a new id (and cookie) keeps the data.
    pub fn regenerate(&mut self, out: &mut Reply) -> bool {
        if let Some(f) = self.file.take() {
            let _ = f.unlock();
        }
        let _ = std::fs::remove_file(&self.path);
        let d = dir(&self.app);
        let id = new_id(&d);
        let path = d.join(format!("sess_{id}"));
        let Some((file, read)) = open_locked(&path) else { return false };
        self.id = id;
        self.path = path;
        self.file = Some(file);
        self.read = read;
        self.send_cookie(out);
        true
    }

    /// `session_write_close()`: writes the data, or only touches the file when it did not change (`lazy_write`).
    pub fn close(mut self) {
        let Some(mut file) = self.file.take() else { return };
        let data = encode(&self.data);
        if data == self.read {
            let now = std::time::SystemTime::now();
            let _ = file.set_times(std::fs::FileTimes::new().set_accessed(now).set_modified(now));
        } else {
            let _ = file.set_len(0);
            let _ = file.seek(SeekFrom::Start(0));
            let _ = file.write_all(&data);
        }
        let _ = file.unlock();
    }

    /// `session_destroy()`: the file goes; nothing is written.
    pub fn destroy(mut self) {
        if let Some(f) = self.file.take() {
            let _ = f.unlock();
        }
        let _ = std::fs::remove_file(&self.path);
    }

    pub fn int(&self, key: &str) -> i64 {
        match self.get(key) {
            Some(PVal::Int(i)) => *i,
            Some(PVal::Bool(b)) => *b as i64,
            Some(PVal::Str(s)) => super::router_steps::php_intval_str(&String::from_utf8_lossy(s)),
            _ => 0,
        }
    }

    /// `(string)($_SESSION[$key] ?? $default)`.
    pub fn string(&self, key: &str, default: &str) -> String {
        match self.get(key) {
            None | Some(PVal::Null) => default.to_string(),
            Some(PVal::Bool(true)) => "1".into(),
            Some(PVal::Bool(false)) => String::new(),
            Some(PVal::Int(i)) => i.to_string(),
            Some(PVal::Str(s)) => String::from_utf8_lossy(s).into_owned(),
            Some(PVal::Arr(_)) => "Array".into(),
        }
    }

    /// `$_SESSION[$key] ?? null` is present (not null).
    pub fn isset(&self, key: &str) -> bool {
        !matches!(self.get(key), None | Some(PVal::Null))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_scalars() {
        let raw = b"admin_until|i:1800000000;admin_via|s:4:\"dual\";x|N;y|b:1;";
        let d = decode(raw).unwrap();
        assert_eq!(d.len(), 4);
        assert_eq!(encode(&d), raw.to_vec());
        assert!(decode(b"a|a:0:{}").is_err());
        assert!(decode(b"a|d:1.5;").is_err());
        assert!(decode(b"").unwrap().is_empty());
    }
}
