//! The account QR (account-qr-lib.php, docs/ACCOUNT_QR.md), byte for byte: AES-256-GCM tokens and tickets keyed with
//! HKDF-SHA256 of the platform secret (`mldsaAccessSecret()`), associated data `<purpose>|<host>`, and the 8-character
//! Crockford Base32 code (HMAC-SHA256 of `uid|window`). A token or ticket made by either side opens on the other.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;

/// `ACCOUNT_QR_STEP`: the QR and its code change every 2 minutes.
pub const STEP: i64 = 120;
/// `ACCOUNT_QR_TICKET_TTL`.
pub const TICKET_TTL: i64 = 600;
const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

type HmacSha256 = Hmac<Sha256>;

fn hmac(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key).expect("any key length works");
    mac.update(data);
    mac.finalize().into_bytes().into()
}

/// `hash_hkdf('sha256', $ikm, 32, $info)` (no salt: a block of zeros).
pub fn hkdf32(ikm: &[u8], info: &[u8]) -> [u8; 32] {
    let prk = hmac(&[0u8; 32], ikm);
    let mut block = info.to_vec();
    block.push(1);
    hmac(&prk, &block)
}

/// What the QR code's server keeps: the platform secret and the request's host.
pub struct Qr<'a> {
    pub secret: &'a [u8; 32],
    pub host: &'a str,
}

/// An opened token (`w`) or ticket (`w`, `exp`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Opened {
    pub uid: String,
    pub w: u32,
    pub exp: Option<u32>,
}

/// `accountQrWindow($now)`.
pub fn window(now: i64) -> i64 {
    now.div_euclid(STEP)
}

fn b64(raw: &[u8]) -> String {
    STANDARD.encode(raw).replace('+', "-").replace('/', "_").trim_end_matches('=').to_string()
}

/// `accountQrB64d($text)`.
fn b64d(text: &str) -> Option<Vec<u8>> {
    if text.is_empty() || text.len() > 600 || !text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        return None;
    }
    let mut padded = text.replace('-', "+").replace('_', "/");
    padded.push_str(&"=".repeat((4 - text.len() % 4) % 4));
    super::env::php_base64_decode_strict(padded.as_bytes())
}

/// `accountQrUidBin($uid)`.
fn uid_bin(uid: &str) -> Option<[u8; 16]> {
    let hex: String = uid.to_ascii_lowercase().replace('-', "");
    if hex.len() != 32 || !hex.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return None;
    }
    let mut out = [0u8; 16];
    for (i, chunk) in hex.as_bytes().chunks(2).enumerate() {
        out[i] = u8::from_str_radix(std::str::from_utf8(chunk).ok()?, 16).ok()?;
    }
    Some(out)
}

fn uid_text(bin: &[u8]) -> String {
    let h: String = bin.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..])
}

/// `random_bytes(12)`.
fn nonce() -> Option<[u8; 12]> {
    let mut n = [0u8; 12];
    getrandom::getrandom(&mut n).ok()?;
    Some(n)
}

impl Qr<'_> {
    /// `accountQrKey($purpose)`.
    fn key(&self, purpose: &str) -> [u8; 32] {
        hkdf32(self.secret, format!("hashcod-account-qr-v1:{purpose}").as_bytes())
    }

    /// `accountQrSeal($data, $purpose)` with a given nonce. `None` where PHP throws (an invalid uid).
    pub fn seal_with(&self, uid: &str, w: i64, exp: Option<i64>, purpose: &str, nonce: [u8; 12]) -> Option<String> {
        let uid = uid_bin(uid)?;
        let mut plain = uid.to_vec();
        plain.extend_from_slice(&(w as u32).to_be_bytes()); // pack('N'): the low 32 bits
        if let Some(exp) = exp {
            plain.extend_from_slice(&(exp as u32).to_be_bytes());
        }
        let cipher = Aes256Gcm::new_from_slice(&self.key(purpose)).expect("32-byte key");
        let aad = format!("{purpose}|{}", self.host);
        let sealed = cipher.encrypt(Nonce::from_slice(&nonce), Payload { msg: &plain, aad: aad.as_bytes() }).ok()?;
        let mut out = nonce.to_vec();
        out.extend_from_slice(&sealed); // ciphertext ‖ tag, as PHP concatenates them
        Some(b64(&out))
    }

    pub fn seal(&self, uid: &str, w: i64, exp: Option<i64>, purpose: &str) -> Option<String> {
        self.seal_with(uid, w, exp, purpose, nonce()?)
    }

    /// `accountQrOpen($token, $purpose)`.
    pub fn open(&self, token: &str, purpose: &str) -> Option<Opened> {
        let raw = b64d(token)?;
        if raw.len() != 12 + 20 + 16 && raw.len() != 12 + 24 + 16 {
            return None;
        }
        let cipher = Aes256Gcm::new_from_slice(&self.key(purpose)).expect("32-byte key");
        let aad = format!("{purpose}|{}", self.host);
        let plain = cipher.decrypt(Nonce::from_slice(&raw[..12]), Payload { msg: &raw[12..], aad: aad.as_bytes() }).ok()?;
        let w = u32::from_be_bytes(plain[16..20].try_into().ok()?);
        let exp = (plain.len() == 24).then(|| u32::from_be_bytes(plain[20..24].try_into().unwrap_or_default()));
        Some(Opened { uid: uid_text(&plain[..16]), w, exp })
    }

    /// `accountQrCode($uid, $window)`.
    pub fn code(&self, uid: &str, window: i64) -> String {
        let mac = hmac(&self.key("code"), format!("{uid}|{window}").as_bytes());
        let bits: u64 = mac[..5].iter().fold(0u64, |acc, b| (acc << 8) | u64::from(*b));
        let code: String = (0..8).map(|i| CROCKFORD[((bits >> (35 - 5 * i)) & 31) as usize] as char).collect();
        format!("{}-{}", &code[..4], &code[4..])
    }

    /// `accountQrIssue($uid, $now)` with the origin `accountQrOrigin()` gave. `None` where PHP throws.
    pub fn issue(&self, uid: &str, now: i64, origin: &str) -> Option<Value> {
        let w = window(now);
        let token = self.seal(uid, w, None, "scan")?;
        Some(json!({"token": token, "url": format!("{origin}/validar#{token}"), "code": self.code(uid, w), "window": w, "expiresAt": (w + 1) * STEP, "step": STEP, "serverNow": now}))
    }

    /// `accountQrScan($token, $now)`: `None` invalid, `Some(Err(()))` expired, `Some(Ok(payload))`.
    pub fn scan(&self, token: &str, now: i64) -> Option<Result<Value, ()>> {
        let data = self.open(token, "scan")?;
        let current = window(now);
        let w = i64::from(data.w);
        if w > current {
            return None;
        }
        if w < current - 1 {
            return Some(Err(()));
        }
        let ticket = self.seal(&data.uid, w, Some(now + TICKET_TTL), "ticket")?;
        Some(Ok(json!({"ticket": ticket, "code": self.code(&data.uid, w), "expiresAt": now + TICKET_TTL})))
    }

    /// `accountQrTicket($ticket, $now)`: `None` invalid, `Some(Err(()))` expired.
    pub fn ticket(&self, ticket: &str, now: i64) -> Option<Result<Opened, ()>> {
        let data = self.open(ticket, "ticket")?;
        let exp = i64::from(data.exp?);
        Some(if exp > now { Ok(data) } else { Err(()) })
    }
}

/// `accountQrOrigin()` (`HASHCOD_PUBLIC_ORIGIN` from `getenv`, else the request's Host).
pub fn origin(public_origin: Option<&str>, host_header: &str) -> String {
    let configured = super::env::php_trim(public_origin.unwrap_or("")).trim_end_matches('/').to_string();
    if let Some(rest) = configured.get(..8).filter(|p| p.eq_ignore_ascii_case("https://")).map(|_| &configured[8..]) {
        if host_port_ok(rest, 120, true) {
            return configured;
        }
    }
    let host = host_header.to_ascii_lowercase();
    let host = if host_port_ok(&host, 120, false) { host } else { "hashcodcodespace.dev".into() };
    format!("https://{host}")
}

/// `[a-z0-9.-]{1,120}(:\d{1,5})?$` (case-insensitive when `ci`); PCRE's `$` also accepts one final "\n".
fn host_port_ok(s: &str, max: usize, ci: bool) -> bool {
    let s = s.strip_suffix('\n').unwrap_or(s);
    let (name, port) = match s.split_once(':') {
        Some((n, p)) => (n, Some(p)),
        None => (s, None),
    };
    let name_ok = !name.is_empty()
        && name.len() <= max
        && name.bytes().all(|b| (if ci { b.to_ascii_lowercase() } else { b }).is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-');
    let port_ok = port.map_or(true, |p| (1..=5).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()));
    name_ok && port_ok
}

/// `accountQrMask($id)`.
pub fn mask(id: &str) -> String {
    let id = super::env::php_trim(id);
    if id.is_empty() {
        return String::new();
    }
    if let Some((user, domain)) = id.split_once('@') {
        let n = user.chars().count() as i64;
        let first: String = user.chars().take(1).collect();
        return format!("{first}{}@{domain}", "•".repeat((n - 1).clamp(2, 6) as usize));
    }
    let len = id.chars().count();
    if len <= 6 {
        return "•".repeat(len);
    }
    let chars: Vec<char> = id.chars().collect();
    format!("{}{}{}", chars[..3].iter().collect::<String>(), "•".repeat((len - 6).min(8)), chars[len - 3..].iter().collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;

    const UID: &str = "0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";

    #[test]
    fn seal_open_roundtrip_and_tamper() {
        let secret = [7u8; 32];
        let qr = Qr { secret: &secret, host: "example.com" };
        let token = qr.seal_with(UID, 15_000_000, None, "scan", [1u8; 12]).unwrap();
        assert_eq!(token.len(), 64);
        assert_eq!(qr.open(&token, "scan").unwrap(), Opened { uid: UID.into(), w: 15_000_000, exp: None });
        assert!(qr.open(&token, "ticket").is_none(), "purpose is authenticated");
        assert!(Qr { secret: &secret, host: "other.com" }.open(&token, "scan").is_none(), "host is authenticated");
        let ticket = qr.seal_with(UID, 5, Some(1_800_000_600), "ticket", [2u8; 12]).unwrap();
        assert_eq!(qr.open(&ticket, "ticket").unwrap().exp, Some(1_800_000_600));
        assert!(qr.seal_with("not-a-uid", 1, None, "scan", [0u8; 12]).is_none());
        assert!(qr.open("", "scan").is_none());
        assert!(qr.open("5", "scan").is_none());
        assert!(qr.open(&format!("{token}="), "scan").is_none());
    }

    #[test]
    fn masks_like_php() {
        assert_eq!(mask("ana@x.com"), "a••@x.com");
        assert_eq!(mask("a@x.com"), "a••@x.com");
        assert_eq!(mask("alexandrina@x.com"), "a••••••@x.com");
        assert_eq!(mask("123456"), "••••••");
        assert_eq!(mask("1234567890123456789"), "123••••••••789");
        assert_eq!(mask("  "), "");
    }

    #[test]
    fn origins() {
        assert_eq!(origin(Some(" https://Example.com:8443/ "), "x"), "https://Example.com:8443");
        assert_eq!(origin(Some("http://example.com"), "Host.COM"), "https://host.com");
        assert_eq!(origin(None, "bad host"), "https://hashcodcodespace.dev");
        assert_eq!(origin(None, "h.com:123456"), "https://hashcodcodespace.dev");
    }
}
