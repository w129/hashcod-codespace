//! The account side of the USSD access (`platform-ussd-lib.php`, docs/USSD.md): the linked phone and PIN of an account,
//! as the «Acceso USSD» card reads and changes them.
//!
//! Without the shared PostgreSQL store, everything lives in one file, `data_storage/platform-ussd/ussd.json`
//! (`{"users": {uid: record}, "phones": {E.164: uid}}`), always opened with `fopen('c+')` and `flock(LOCK_EX)`, written
//! with `json_encode` and default flags, exactly as PHP does. With the shared store enabled, every function answers
//! `Step::Php`.
//!
//! The PIN is stored as PHP stores it: `password_hash(hash_hmac('sha256', $pin, $key), PASSWORD_ARGON2ID)` with
//! `$key = hash_hkdf('sha256', mldsaAccessSecret(), 32, 'hashcod-ussd-pin-v1')` and PHP's default Argon2id cost
//! (m=65536 KiB, t=4, p=1, 16-byte salt, 32-byte hash), so PHP's `password_verify` accepts a PIN set here and the reverse.

use std::path::{Path, PathBuf};

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use serde_json::{json, Map, Value};

use super::raas_php::{self as php, Locked};
use super::{auth, Ctx, Step};
use crate::step;

/// `USSD_MAX_FAILS`.
pub const MAX_FAILS: i64 = 5;

const WEAK_PINS: [&str; 14] = ["0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999", "1234", "4321", "0123", "9876"];

/// `ussdValidUid($uid)`.
pub fn valid_uid(uid: &str) -> bool {
    super::raas_ledger::debt_valid_uid(uid)
}

/// `ussdSessionUid()`: the signed-in account (never a guest), lower-cased, or `None`.
pub fn session_uid(ctx: &Ctx) -> Step<Option<String>> {
    let Some(s) = step!(auth::auth_session(ctx)) else { return Step::Go(None) };
    if s.guest_until > 0 {
        return Step::Go(None);
    }
    let uid = s.uid.to_ascii_lowercase();
    Step::Go(valid_uid(&uid).then_some(uid))
}

/// `ussdPhone($raw)` (the plus sign required): E.164 from what was typed, spaces, dots, dashes and brackets removed.
pub fn phone(raw: Option<&Value>) -> Option<String> {
    let Some(Value::String(raw)) = raw else { return None };
    let mut p: String = raw.chars().filter(|c| !matches!(c, ' ' | '\t' | '\n' | '\x0B' | '\x0C' | '\r' | '(' | ')' | '.' | '-')).collect();
    if let Some(rest) = p.strip_prefix("00") {
        p = format!("+{rest}");
    }
    let digits = p.strip_prefix('+')?;
    let ok = (8..=15).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit()) && !digits.starts_with('0');
    ok.then_some(p)
}

/// `ussdMask($phone)`: `+18095551234` → `+1809***1234` (byte-wise, as PHP's `substr`).
pub fn mask(phone: &str) -> Option<String> {
    if !phone.is_ascii() {
        return None; // substr could cut a character in two; PHP's json_encode would then fail
    }
    let head = &phone[..phone.len().min(5)];
    let tail = &phone[phone.len().saturating_sub(4)..];
    Some(format!("{head}***{tail}"))
}

/// `ussdPinKey()`.
fn pin_key(access_key: &[u8; 32]) -> [u8; 32] {
    php::hkdf32(access_key, "hashcod-ussd-pin-v1")
}

fn argon2() -> Argon2<'static> {
    Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::new(65536, 4, 1, Some(32)).expect("PHP's default Argon2id cost"))
}

/// `ussdPinHash($pin)`: a fresh salt from the system's random source; `None` if it cannot be read.
pub fn pin_hash(access_key: &[u8; 32], pin: &str) -> Option<String> {
    let pre = php::hex(&php::hmac_sha256(&pin_key(access_key), pin.as_bytes()));
    let mut salt = [0u8; 16];
    getrandom::getrandom(&mut salt).ok()?;
    let salt = SaltString::encode_b64(&salt).ok()?;
    argon2().hash_password(pre.as_bytes(), &salt).ok().map(|h| h.to_string())
}

/// `ussdPinOk($pin, $hash)` for Argon2id hashes (PHP's `password_verify` also reads bcrypt ones: `None` for those).
pub fn pin_ok(access_key: &[u8; 32], pin: &str, hash: &str) -> Option<bool> {
    if !(pin.len() == 4 && pin.bytes().all(|b| b.is_ascii_digit())) || hash.is_empty() {
        return Some(false);
    }
    let parsed = PasswordHash::new(hash).ok()?;
    if parsed.algorithm.as_str() != "argon2id" {
        return None;
    }
    let pre = php::hex(&php::hmac_sha256(&pin_key(access_key), pin.as_bytes()));
    let params = Params::try_from(&parsed).ok()?;
    let a = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    Some(a.verify_password(pre.as_bytes(), &parsed).is_ok())
}

/// One account's settings (`ussdDecode`).
#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    pub phone: String,
    pub pin: String,
    pub enabled: bool,
    pub fails: i64,
    pub at: i64,
    pub used_at: Option<i64>,
}

/// `ussdDecode($raw)` of a stored record (an array, or a JSON string of one).
fn decode_record(raw: Option<&Value>) -> Step<Option<Config>> {
    let owned;
    let d = match raw {
        Some(Value::String(s)) => {
            owned = step!(php::decode(s.as_bytes()));
            owned.as_ref()
        }
        other => other,
    };
    if !php::is_array(d) {
        return Step::Go(None);
    }
    let (Some(Value::String(phone)), Some(Value::String(pin))) = (php::get(d, "phone"), php::get(d, "pin")) else { return Step::Go(None) };
    let used_at = match php::get(d, "usedAt") {
        None | Some(Value::Null) => None,
        Some(v) => Some(step!(php::int_cast(Some(v)))),
    };
    Step::Go(Some(Config {
        phone: phone.clone(),
        pin: pin.clone(),
        enabled: php::get(d, "enabled") == Some(&Value::Bool(true)),
        fails: step!(php::int_cast(php::get(d, "fails"))),
        at: step!(php::int_cast(php::get(d, "at"))),
        used_at,
    }))
}

fn record_json(c: &Config) -> Value {
    json!({"phone": c.phone, "pin": c.pin, "enabled": c.enabled, "fails": c.fails, "at": c.at, "usedAt": c.used_at})
}

/// `ussdDir() . '/ussd.json'` (creates the directory, 0700).
fn file(app: &Path) -> PathBuf {
    let dir = app.join("data_storage/platform-ussd");
    php::mkdir_0700(&dir);
    dir.join("ussd.json")
}

/// The storage failed (PHP's `RuntimeException`, answered 503).
#[derive(Debug, PartialEq)]
pub struct Unavailable;

/// The document as `ussdFileUpdate` hands it to its callback: the decoded file, with `users` and `phones` added when
/// missing (`$doc + ['users' => [], 'phones' => []]`).
struct Doc {
    map: Map<String, Value>,
}

impl Doc {
    fn parse(raw: &[u8]) -> Step<Doc> {
        let decoded = if raw.is_empty() { None } else { step!(php::decode(raw)) };
        let mut map = match decoded {
            Some(Value::Object(m)) => m,
            Some(Value::Array(a)) if a.is_empty() => Map::new(),
            Some(Value::Array(_)) => return Step::Php, // a list document: its integer keys are not reproduced
            _ => {
                let mut m = Map::new();
                m.insert("users".into(), Value::Array(Vec::new()));
                m.insert("phones".into(), Value::Array(Vec::new()));
                return Step::Go(Doc { map: m });
            }
        };
        for k in ["users", "phones"] {
            match map.get(k) {
                None => {
                    map.insert(k.into(), Value::Array(Vec::new()));
                }
                Some(Value::Object(_)) | Some(Value::Array(_)) | Some(Value::Null) => {}
                Some(_) => return Step::Php, // a scalar section: PHP's string offsets are not reproduced
            }
        }
        Step::Go(Doc { map })
    }
    /// `$doc[$section][$key] ?? null`.
    fn get(&self, section: &str, key: &str) -> Option<&Value> {
        php::get(self.map.get(section), key)
    }
    /// A section this code can change: an object (or an empty list). `Php` for any other value, which PHP would treat
    /// in ways not reproduced here (a string section, a list with entries).
    fn section_mut(&mut self, section: &str) -> Step<&mut Map<String, Value>> {
        let v = self.map.get_mut(section).expect("sections exist");
        match v {
            Value::Object(_) => {}
            Value::Array(a) if a.is_empty() => *v = Value::Object(Map::new()),
            _ => return Step::Php,
        }
        match v {
            Value::Object(m) => Step::Go(m),
            _ => unreachable!(),
        }
    }
    fn encode(self) -> Vec<u8> {
        php::encode(&Value::Object(self.map), php::DEFAULT).into_bytes()
    }
}

fn open(app: &Path) -> Step<Result<(Locked, Doc), Unavailable>> {
    if super::env::shared_kv_enabled() {
        return Step::Php;
    }
    let Ok(mut fh) = Locked::open(&file(app)) else { return Step::Go(Err(Unavailable)) };
    let raw = fh.read_all();
    let doc = step!(Doc::parse(&raw));
    Step::Go(Ok((fh, doc)))
}

/// `ussdGet($uid)`.
pub fn get(app: &Path, uid: &str) -> Step<Result<Option<Config>, Unavailable>> {
    if !valid_uid(uid) {
        return Step::Go(Ok(None));
    }
    let (_fh, doc) = match step!(open(app)) {
        Ok(v) => v,
        Err(e) => return Step::Go(Err(e)),
    };
    Step::Go(Ok(step!(decode_record(doc.get("users", uid)))))
}

/// Why `ussdLink` refused: its `UssdInvalid` message (answered 400).
#[derive(Debug, PartialEq)]
pub enum LinkError {
    Invalid(&'static str),
    Unavailable,
}

/// The checks `ussdLink` makes before it hashes the PIN or touches the store: the E.164 phone and the PIN.
pub fn link_check(uid: &str, phone_raw: Option<&Value>, pin: Option<&Value>) -> Result<(String, String), LinkError> {
    if !valid_uid(uid) {
        return Err(LinkError::Invalid("Entra a tu cuenta para vincular tu teléfono."));
    }
    let Some(phone) = phone(phone_raw) else { return Err(LinkError::Invalid("Escribe el número en formato internacional, por ejemplo +18095551234.")) };
    let pin = match pin {
        Some(Value::String(p)) if p.len() == 4 && p.bytes().all(|b| b.is_ascii_digit()) => p.clone(),
        _ => return Err(LinkError::Invalid("El PIN son exactamente 4 dígitos.")),
    };
    if WEAK_PINS.contains(&pin.as_str()) {
        return Err(LinkError::Invalid("Ese PIN es muy fácil de adivinar. Elige otro."));
    }
    Ok((phone, pin))
}

/// The store part of `ussdLink` (file store): links `phone` (already checked) with the hashed PIN `pin_hash`.
pub fn link_store(app: &Path, uid: &str, phone: &str, pin_hash: &str, now: i64) -> Step<Result<(), LinkError>> {
    let (mut fh, mut doc) = match step!(open(app)) {
        Ok(v) => v,
        Err(_) => return Step::Go(Err(LinkError::Unavailable)),
    };
    if let Some(Value::String(owner)) = doc.get("phones", phone) {
        if owner != uid {
            return Step::Go(Err(LinkError::Invalid("Ese número ya está vinculado a otra cuenta.")));
        }
    }
    let old = step!(decode_record(doc.get("users", uid)));
    let mut rec = Config { phone: phone.to_string(), pin: pin_hash.to_string(), enabled: true, fails: 0, at: now, used_at: None };
    if let Some(old) = &old {
        if old.phone != phone {
            step!(doc.section_mut("phones")).shift_remove(&old.phone);
        } else {
            rec.used_at = old.used_at;
        }
    }
    step!(doc.section_mut("users")).insert(uid.to_string(), record_json(&rec));
    step!(doc.section_mut("phones")).insert(phone.to_string(), json!(uid));
    fh.replace(&doc.encode());
    Step::Go(Ok(()))
}

/// `ussdUnlink($uid)` (file store).
pub fn unlink(app: &Path, uid: &str) -> Step<Result<bool, Unavailable>> {
    if !valid_uid(uid) {
        return Step::Go(Ok(false));
    }
    let (mut fh, mut doc) = match step!(open(app)) {
        Ok(v) => v,
        Err(e) => return Step::Go(Err(e)),
    };
    let Some(cfg) = step!(decode_record(doc.get("users", uid))) else { return Step::Go(Ok(false)) };
    step!(doc.section_mut("users")).shift_remove(uid);
    if doc.get("phones", &cfg.phone).and_then(Value::as_str) == Some(uid) {
        step!(doc.section_mut("phones")).shift_remove(&cfg.phone);
    }
    fh.replace(&doc.encode());
    Step::Go(Ok(true))
}

/// `ussdFindByPhone($phone)` (file store): the account linked to `phone` with USSD on, `(uid, config)`.
pub fn find_by_phone(app: &Path, phone: &str) -> Step<Result<Option<(String, Config)>, Unavailable>> {
    let (_fh, doc) = match step!(open(app)) {
        Ok(v) => v,
        Err(e) => return Step::Go(Err(e)),
    };
    let Some(Value::String(uid)) = doc.get("phones", phone).cloned() else { return Step::Go(Ok(None)) };
    let cfg = step!(decode_record(doc.get("users", &uid)));
    Step::Go(Ok(cfg.filter(|c| c.enabled && c.phone == phone).map(|c| (uid, c))))
}

/// What `ussdEdit` writes: `['fails' => n] + $c` (`used_at: None`) or `['fails' => n, 'usedAt' => t] + $c`.
pub fn edit(app: &Path, uid: &str, fails: impl FnOnce(&Config) -> i64, used_at: Option<i64>) -> Step<Result<(), Unavailable>> {
    let (mut fh, mut doc) = match step!(open(app)) {
        Ok(v) => v,
        Err(e) => return Step::Go(Err(e)),
    };
    let Some(cfg) = step!(decode_record(doc.get("users", uid))) else { return Step::Go(Ok(())) };
    let mut rec = Map::new();
    rec.insert("fails".into(), json!(fails(&cfg)));
    if let Some(t) = used_at {
        rec.insert("usedAt".into(), json!(t));
    }
    for (k, v) in [("phone", json!(cfg.phone)), ("pin", json!(cfg.pin)), ("enabled", json!(cfg.enabled)), ("fails", json!(cfg.fails)), ("at", json!(cfg.at)), ("usedAt", json!(cfg.used_at))] {
        rec.entry(k).or_insert(v);
    }
    step!(doc.section_mut("users")).insert(uid.to_string(), Value::Object(rec));
    fh.replace(&doc.encode());
    Step::Go(Ok(()))
}

/// `ussdShortcode()`.
pub fn shortcode() -> Option<String> {
    let c = super::env::php_trim(&php::getenv("USSD_SHORTCODE")).to_string();
    (!c.is_empty() && (2..=20).contains(&c.len()) && c.bytes().all(|b| matches!(b, b'*' | b'#' | b'0'..=b'9'))).then_some(c)
}

/// `ussdSmsNumber()`.
pub fn sms_number() -> Option<String> {
    let v = super::env::php_trim(&php::getenv("SMS_NUMBER")).to_string();
    let b = v.as_bytes();
    let rest = b.strip_prefix(b"+").unwrap_or(b);
    let ok = !rest.is_empty()
        && rest[0].is_ascii_digit()
        && (6..=22).contains(&(rest.len() - 1))
        && rest[1..].iter().all(|c| c.is_ascii_digit() || matches!(c, b' ' | b'(' | b')' | b'-'));
    ok.then_some(v)
}

/// `ussdPublic($cfg)`: what the card sees (never the whole number nor the PIN). `Php` for a stored number that is not
/// plain ASCII.
pub fn public(cfg: Option<&Config>) -> Step<Map<String, Value>> {
    let phone = match cfg {
        Some(c) => match mask(&c.phone) {
            Some(m) => Value::String(m),
            None => return Step::Php,
        },
        None => Value::Null,
    };
    let mut out = Map::new();
    out.insert("linked".into(), json!(cfg.is_some_and(|c| c.enabled)));
    out.insert("phone".into(), phone);
    out.insert("locked".into(), json!(cfg.is_some_and(|c| c.fails >= MAX_FAILS)));
    out.insert("updatedAt".into(), json!(cfg.map(|c| c.at)));
    out.insert("usedAt".into(), json!(cfg.and_then(|c| c.used_at)));
    out.insert("shortcode".into(), json!(shortcode()));
    out.insert("sms".into(), json!(sms_number()));
    Step::Go(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phones_like_php() {
        let p = |s: &str| phone(Some(&json!(s)));
        assert_eq!(p("+1 (809) 555-1234").as_deref(), Some("+18095551234"));
        assert_eq!(p("0018095551234").as_deref(), Some("+18095551234"));
        assert_eq!(p("18095551234"), None);
        assert_eq!(p("+0809555123"), None);
        assert_eq!(p("+1234567"), None);
        assert_eq!(p("+1234567890123456"), None);
        assert_eq!(p("+1.809.555.1234").as_deref(), Some("+18095551234"));
        assert_eq!(phone(Some(&json!(18095551234u64))), None);
        assert_eq!(mask("+18095551234").as_deref(), Some("+1809***1234"));
        assert_eq!(mask("+12").as_deref(), Some("+12***+12"));
    }

    #[test]
    fn pins_hash_and_verify() {
        let key = [7u8; 32];
        let h = pin_hash(&key, "4826").unwrap();
        assert!(h.starts_with("$argon2id$v=19$m=65536,t=4,p=1$"));
        assert_eq!(pin_ok(&key, "4826", &h), Some(true));
        assert_eq!(pin_ok(&key, "4827", &h), Some(false));
        assert_eq!(pin_ok(&key, "48a6", &h), Some(false));
        assert_eq!(link_check("x", None, None), Err(LinkError::Invalid("Entra a tu cuenta para vincular tu teléfono.")));
    }
}
