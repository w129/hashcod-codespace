//! The File Vault's shared code: hashcod-file-vault-access-code.php (`hfvAccessCode*`), hashcod-file-vault-value.php
//! (`hfvUsdCents`), the TOTP pieces both vault controllers repeat (the sealed secret, the setup-key normalization and the
//! check that `hashcod-file-vault-totp` makes: pquerna/otp's TOTP, SHA-1, six digits, 30-second steps, one step of skew),
//! the names and object paths of stored files, and `hfcConsume` (hashcod-file-code-lib.php) with its `hucAttach`
//! (hashcod-uploader-contact-lib.php) over the local registries (callers hand Redis and the shared PostgreSQL store to
//! PHP before anything is written).

use std::path::{Path, PathBuf};

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::{auth, file_code, Ctx};

/// `HFV_TOTP_HELPER` on Linux: the program PHP runs to check a TOTP code. PHP refuses every code when it is missing.
pub const TOTP_HELPER: &str = "/usr/local/bin/hashcod-file-vault-totp";
/// `HFV_MAX_UPLOAD_BYTES` / `HFVU_MAX_UPLOAD_BYTES` (95 MiB).
pub const MAX_UPLOAD_BYTES: i64 = 99_614_720;

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn hmac_hex(key: &[u8], data: &[u8]) -> String {
    hex(&hmac_raw(key, data))
}

pub fn hmac_raw(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("any key length");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

/// `'hfv_' . substr(hash_hmac('sha256', 'hashcod-file-vault-global-v3', mldsaAccessSecret()), 0, 48)`.
pub fn account(secret: &[u8; 32]) -> String {
    format!("hfv_{}", &hmac_hex(secret, b"hashcod-file-vault-global-v3")[..48])
}

/// `preg_match('/^fv_[A-Za-z0-9_-]{8,64}$/', $id)` (`dollar_newline`: without the D modifier, a final "\n" is allowed).
pub fn id_valid(id: &str, dollar_newline: bool) -> bool {
    let body = if dollar_newline { super::router_steps::pcre_dollar_body(id) } else { id };
    body.strip_prefix("fv_").is_some_and(|r| (8..=64).contains(&r.len()) && r.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-'))
}

/// `hfvOriginalName($name)` / `hfvuOriginalName($name)`.
pub fn original_name(name: &str) -> String {
    let cleaned: String = name.chars().filter(|c| !matches!(c, '\0' | '\r' | '\n')).collect();
    let replaced = cleaned.replace('\\', "/");
    let base = super::php_text::basename(replaced.as_bytes());
    let base = String::from_utf8_lossy(super::php_text::trim(base)).into_owned();
    let base = if base.is_empty() { "file".to_string() } else { base };
    base.chars().take(220).collect()
}

/// `pathinfo($name, PATHINFO_EXTENSION)`: what follows the last dot of the base name, `''` without a dot.
fn extension(name: &str) -> &str {
    let base = std::str::from_utf8(super::php_text::basename(name.as_bytes())).unwrap_or("");
    base.rfind('.').map_or("", |i| &base[i + 1..])
}

/// `hfvObjectPath($account, $id, $name)`.
pub fn object_path(account: &str, id: &str, name: &str) -> String {
    let ext: String = extension(name).to_ascii_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit()).take(16).collect();
    format!("files/vault/{account}/{id}{}", if ext.is_empty() { String::new() } else { format!(".{ext}") })
}

/// `hfvMetaArray($meta)`: the meta as an array (a JSON string is decoded), else empty.
pub fn meta_array(meta: Option<&Value>) -> Value {
    match meta {
        Some(v @ Value::Object(_)) | Some(v @ Value::Array(_)) => v.clone(),
        Some(Value::String(s)) if !super::router_steps::php_trim(s).is_empty() => match super::phpjson::decode(s.as_bytes()) {
            Ok(Some(v @ Value::Object(_))) | Ok(Some(v @ Value::Array(_))) => v,
            _ => Value::Object(Default::default()),
        },
        _ => Value::Object(Default::default()),
    }
}

/// The message of `hfvUsdCents`' `InvalidArgumentException`.
pub const USD_ERROR: &str = "Enter a USD value from $0.00 to $9,999,999.99, with up to two decimals.";

/// `hfvUsdCents($value)`: `Err` where PHP throws.
pub fn usd_cents(v: Option<&Value>) -> Result<Option<i64>, ()> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.is_empty() => Ok(None),
        Some(Value::String(s)) => {
            let ok = s == "0" || (s.len() <= 9 && s.as_bytes()[0] != b'0' && s.bytes().all(|c| c.is_ascii_digit()));
            if ok { Ok(Some(s.parse().map_err(|_| ())?)) } else { Err(()) }
        }
        Some(Value::Number(n)) => match n.as_i64() {
            Some(i) if (0..=999_999_999).contains(&i) => Ok(Some(i)),
            _ => Err(()),
        },
        _ => Err(()),
    }
}

/* ---------------------------------------------------------------- access codes */

/// `hfvAccessCodeInputValid($code)`.
pub fn access_code_input_valid(code: &str) -> bool {
    let n = code.chars().count();
    !super::router_steps::php_trim(code).is_empty() && code.len() <= 512 && !code.contains('\0') && (1..=128).contains(&n)
}

/// `hfvAccessCodeDigest($code, $id, $pepper)`.
fn access_code_digest(code: &str, id: &str, pepper: &[u8]) -> String {
    hmac_hex(pepper, format!("hashcod-file-vault-access-code-v1|{id}|{code}").as_bytes())
}

/// `hfvAccessCodeHash($code, $id, $pepper)`: `password_hash(…, PASSWORD_BCRYPT, ['cost' => 12])`, `''` when refused.
pub fn access_code_hash(code: &str, id: &str, pepper: &[u8]) -> String {
    if !access_code_input_valid(code) || id.is_empty() || pepper.is_empty() {
        return String::new();
    }
    match bcrypt::hash_with_result(access_code_digest(code, id, pepper), 12) {
        Ok(parts) => parts.format_for_version(bcrypt::Version::TwoY),
        Err(_) => String::new(),
    }
}

/// `hfvAccessCodeVerify($code, $id, $hash, $pepper)`.
pub fn access_code_verify(code: &str, id: &str, hash: &str, pepper: &[u8]) -> bool {
    if !access_code_input_valid(code) || id.is_empty() || hash.is_empty() || pepper.is_empty() {
        return false;
    }
    bcrypt::verify(access_code_digest(code, id, pepper), hash).unwrap_or(false)
}

/* ---------------------------------------------------------------- TOTP */

/// `hfvB64uEncode($raw)`.
pub fn b64u_encode(raw: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw)
}

/// `hfvB64uDecode($raw)`: `''` where `base64_decode(…, true)` fails.
pub fn b64u_decode(raw: &str) -> Vec<u8> {
    let mut s = super::router_steps::php_trim(raw).replace('-', "+").replace('_', "/");
    let pad = s.len() % 4;
    if pad != 0 {
        s.push_str(&"=".repeat(4 - pad));
    }
    super::env::php_base64_decode_strict(s.as_bytes()).unwrap_or_default()
}

/// `hfvTotpCryptoKey()`.
fn totp_key(secret: &[u8; 32]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"hashcod-file-vault-totp-v1|");
    h.update(secret);
    h.finalize().into()
}

/// `hfvTotpOpenSecret($sealed)`: the setup key, empty when it does not open.
pub fn totp_open_secret(secret: &[u8; 32], sealed: &str) -> Vec<u8> {
    let raw = b64u_decode(sealed);
    if raw.len() < 29 {
        return Vec::new();
    }
    let (iv, tag, cipher) = (&raw[..12], &raw[12..28], &raw[28..]);
    let mut msg = cipher.to_vec();
    msg.extend_from_slice(tag);
    let aead = Aes256Gcm::new_from_slice(&totp_key(secret)).expect("32-byte key");
    aead.decrypt(Nonce::from_slice(iv), Payload { msg: &msg, aad: b"hashcod-file-vault-totp-v1" }).unwrap_or_default()
}

/// `hfvTotpNormalizeSecret($secret)` / `hfvuNormalizeTotpSecret($secret)`.
pub fn totp_normalize_secret(secret: &str) -> String {
    let t = super::router_steps::php_trim(secret);
    let mut out = String::new();
    for c in t.chars() {
        if matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0B' | '\x0C' | '-') {
            continue;
        }
        out.push(c);
    }
    let out = out.to_ascii_uppercase();
    let out = out.trim_end_matches('=').to_string();
    if (16..=128).contains(&out.len()) && out.bytes().all(|c| c.is_ascii_uppercase() || (b'2'..=b'7').contains(&c)) { out } else { String::new() }
}

/// Whether PHP's `is_executable(HFV_TOTP_HELPER)` holds.
pub fn totp_helper_present() -> bool {
    use std::os::unix::fs::PermissionsExt;
    let p = Path::new(TOTP_HELPER);
    std::fs::metadata(p).is_ok_and(|m| !m.is_dir() && m.permissions().mode() & 0o111 != 0)
}

/// Go's `base32.StdEncoding.DecodeString` after pquerna pads the key to a multiple of eight: `None` for an
/// impossible final group (1, 3 or 6 characters) or a character outside the alphabet.
fn base32_decode(secret: &str) -> Option<Vec<u8>> {
    let s = secret.trim_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']).to_ascii_uppercase();
    let s = s.trim_end_matches('=');
    if matches!(s.len() % 8, 1 | 3 | 6) {
        return None;
    }
    let mut out = Vec::new();
    let (mut acc, mut bits) = (0u64, 0u32);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'2'..=b'7' => c - b'2' + 26,
            _ => return None,
        };
        acc = (acc << 5) | u64::from(v);
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

fn hotp(key: &[u8], counter: u64) -> String {
    // HMAC-SHA-1 (RFC 4226), ring's legacy SHA-1 key.
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, key);
    let tag = ring::hmac::sign(&key, &counter.to_be_bytes());
    let sum = tag.as_ref();
    let offset = (sum[sum.len() - 1] & 0xf) as usize;
    let value = (u32::from(sum[offset] & 0x7f) << 24) | (u32::from(sum[offset + 1]) << 16) | (u32::from(sum[offset + 2]) << 8) | u32::from(sum[offset + 3]);
    format!("{:06}", value % 1_000_000)
}

/// What `hashcod-file-vault-totp validate` answers for this key and code at `now` (Unix seconds).
pub fn totp_valid(secret: &[u8], code: &str, now: i64) -> bool {
    let Ok(secret) = std::str::from_utf8(secret) else { return false };
    // The helper's own cleaning (pquerna then trims and pads).
    let cleaned = secret.trim().to_uppercase().replace([' ', '-'], "");
    let cleaned = cleaned.trim_end_matches('=');
    let code = code.trim();
    if code.len() != 6 {
        return false;
    }
    let Some(key) = base32_decode(cleaned) else { return false };
    let counter = now.div_euclid(30);
    [counter, counter + 1, counter - 1].iter().any(|&c| {
        let otp = hotp(&key, c as u64);
        otp.as_bytes().len() == code.len() && otp.bytes().zip(code.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
    })
}

/* ---------------------------------------------------------------- file codes and uploader contacts */

/// `hfcRead($kind, $key)` without Redis.
fn hfc_read(ctx: &Ctx, kind: &str, key: &str) -> Option<String> {
    let file = file_code::dir(ctx, kind).join(key);
    file.is_file().then(|| String::from_utf8_lossy(&std::fs::read(&file).unwrap_or_default()).into_owned())
}

/// `hfcBind($code, $fileId)` without Redis.
fn hfc_bind(ctx: &Ctx, secret: &[u8; 32], code: &str, file_id: &str) -> &'static str {
    let code = file_code::normalize(code);
    if code.is_empty() || file_id.is_empty() {
        return "not_issued";
    }
    let key = file_code::key(secret, &code);
    let Some(issued_at) = hfc_read(ctx, "issued", &key) else { return "not_issued" };
    if let Some(bound) = hfc_read(ctx, "used", &key) {
        return if bound == file_id { "ok" } else { "taken" };
    }
    if !issued_at.is_empty() && super::router_steps::php_intval_str(&issued_at) < auth::now() - 172_800 {
        return "not_issued";
    }
    match file_code::create(ctx, "used", &key, file_id) {
        None => "storage",
        Some(false) => {
            if hfc_read(ctx, "used", &key).unwrap_or_default() == file_id { "ok" } else { "taken" }
        }
        Some(true) => "ok",
    }
}

/// `hfcConsume($code, $fileId)` with the local registries: binds the code, then moves the uploader's pending contact
/// details to the file (`hucAttach`).
pub fn hfc_consume(ctx: &Ctx, secret: &[u8; 32], code: &str, file_id: &str) -> &'static str {
    let result = hfc_bind(ctx, secret, code, file_id);
    let normalized = file_code::normalize(code);
    if result == "ok" && !normalized.is_empty() {
        huc_attach(ctx, &file_code::key(secret, &normalized), file_id);
    }
    result
}

/// `hfcRefusal($result)`.
pub fn hfc_refusal(result: &str) -> &'static str {
    match result {
        "taken" => "Ese código ya protege otro archivo. Cada archivo recibe un código nuevo generado por la plataforma.",
        "storage" => "No se pudo registrar el código del archivo. Intenta de nuevo.",
        _ => "Usa el código que genera la plataforma para este archivo.",
    }
}

/// `hucLocalFile($kind, $key)`.
fn huc_file(ctx: &Ctx, kind: &str, key: &str) -> PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/security/uploader-contacts").join(kind);
    super::state_files::mkdir_0700(&dir);
    dir.join(hex(&Sha256::digest(key.as_bytes())))
}

/// `hucGet($kind, $key)` with local files.
fn huc_get(ctx: &Ctx, kind: &str, key: &str) -> Option<Vec<u8>> {
    let file = huc_file(ctx, kind, key);
    if !file.is_file() {
        return None;
    }
    if kind == "pending" {
        let mtime = std::fs::metadata(&file).ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64);
        if mtime.is_some_and(|m| m < auth::now() - 172_800) {
            let _ = std::fs::remove_file(&file);
            return None;
        }
    }
    std::fs::read(&file).ok().filter(|v| !v.is_empty())
}

/// `hucPut($kind, $key, $value)` with local files (`file_put_contents(…, LOCK_EX)`).
fn huc_put(ctx: &Ctx, kind: &str, key: &str, value: &[u8]) -> bool {
    use std::io::Write;
    let Ok(mut f) = std::fs::OpenOptions::new().create(true).write(true).truncate(false).open(huc_file(ctx, kind, key)) else { return false };
    if f.lock().is_err() {
        return false;
    }
    let ok = f.set_len(0).is_ok() && f.write_all(value).is_ok();
    let _ = f.unlock();
    ok
}

/// `hucAttach($codeKey, $fileId)`.
fn huc_attach(ctx: &Ctx, code_key: &str, file_id: &str) {
    let Some(blob) = huc_get(ctx, "pending", code_key) else { return };
    if huc_get(ctx, "file", file_id).is_some() {
        return;
    }
    if huc_put(ctx, "file", file_id, &blob) {
        let _ = std::fs::remove_file(huc_file(ctx, "pending", code_key));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totp_vectors() {
        // RFC 6238 appendix B (SHA-1, key "12345678901234567890"), truncated to six digits.
        let key = b"12345678901234567890";
        for (t, code) in [(59, "287082"), (1111111109, "081804"), (1111111111, "050471"), (1234567890, "005924"), (2000000000, "279037"), (20000000000, "353130")] {
            assert_eq!(hotp(key, t / 30), code, "t={t}");
        }
        // The same key in base32, through the helper's path, with one step of skew either way.
        let b32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
        assert!(totp_valid(b32.as_bytes(), "287082", 59));
        assert!(totp_valid(b32.as_bytes(), "287082", 59 + 30));
        assert!(totp_valid(b32.as_bytes(), "287082", 59 - 30));
        assert!(!totp_valid(b32.as_bytes(), "287082", 59 + 60));
        assert!(totp_valid(b"gezd gnbv-gy3tqojqgezdgnbvgy3tqojq==", "287082", 59));
        assert!(!totp_valid(b"GEZDGNBVGY3TQOJQG", "287082", 59), "17 characters: an impossible final group");
        assert!(!totp_valid(b32.as_bytes(), "28708", 59));
    }

    #[test]
    fn values_and_names() {
        assert_eq!(usd_cents(None), Ok(None));
        assert_eq!(usd_cents(Some(&Value::from(""))), Ok(None));
        assert_eq!(usd_cents(Some(&Value::from("0"))), Ok(Some(0)));
        assert_eq!(usd_cents(Some(&Value::from("150"))), Ok(Some(150)));
        assert_eq!(usd_cents(Some(&Value::from("0150"))), Err(()));
        assert_eq!(usd_cents(Some(&Value::from("1234567890"))), Err(()));
        assert_eq!(usd_cents(Some(&Value::from(999_999_999))), Ok(Some(999_999_999)));
        assert_eq!(usd_cents(Some(&Value::from(-1))), Err(()));
        assert_eq!(usd_cents(Some(&serde_json::json!(1.5))), Err(()));
        assert_eq!(usd_cents(Some(&Value::from(true))), Err(()));
        assert_eq!(original_name("C:\\x\\a\r\nb.TXT"), "ab.TXT");
        assert_eq!(original_name(" / "), "file");
        assert_eq!(object_path("hfv_a", "fv_12345678", "x.Tar.GZ"), "files/vault/hfv_a/fv_12345678.gz");
        assert_eq!(object_path("hfv_a", "fv_12345678", "noext"), "files/vault/hfv_a/fv_12345678");
        assert_eq!(object_path("hfv_a", "fv_12345678", "a.é1"), "files/vault/hfv_a/fv_12345678.1");
        assert!(id_valid("fv_abcdEFGH", false));
        assert!(!id_valid("fv_abcdEFG", false));
        assert!(id_valid("fv_abcdEFGH\n", true));
        assert!(!id_valid("fv_abcdEFGH\n", false));
        assert_eq!(totp_normalize_secret(" jbsw y3dp-ehpk3pxp== "), "JBSWY3DPEHPK3PXP");
        assert_eq!(totp_normalize_secret("JBSWY3DPEHPK3PX"), "");
        assert!(access_code_input_valid("HC-AAAAA-BBBBB-CCCCC"));
        assert!(!access_code_input_valid("  "));
        assert!(!access_code_input_valid(&"é".repeat(129)));
    }

    #[test]
    fn access_code_round_trip() {
        let pepper = [7u8; 32];
        let h = access_code_hash("HC-AAAAA-BBBBB-CCCCC", "fv_12345678", &pepper);
        assert!(h.starts_with("$2y$12$"), "{h}");
        assert!(access_code_verify("HC-AAAAA-BBBBB-CCCCC", "fv_12345678", &h, &pepper));
        assert!(!access_code_verify("HC-AAAAA-BBBBB-CCCCD", "fv_12345678", &h, &pepper));
        assert!(!access_code_verify("HC-AAAAA-BBBBB-CCCCC", "fv_12345679", &h, &pepper));
        assert!(!access_code_verify("HC-AAAAA-BBBBB-CCCCC", "fv_12345678", "garbage", &pepper));
    }
}
