//! Where the platform's settings and secrets come from: `envValue` (supabase.php) and `secretGet` (secrets.php).
//!
//! `envValue`: the process environment, then `/etc/secrets/<KEY>` (as typed, lower case, upper case), each value trimmed
//! and stripped of one pair of wrapping quotes; the first non-empty one wins.
//! `secretGet`: `envValue`, then secrets the platform generated itself: the shared store (PostgreSQL, shared-kv.php) for
//! three names when it is enabled, and the encrypted local vault `data_storage/security/vault.enc` (AES-256-GCM,
//! `l8v1:iv:tag:ct`, read here exactly like PHP reads it). The shared store is not read here: when PHP would read it,
//! `secret` answers `Unavailable` and the route hands the request to PHP. So does any case where PHP would write a file
//! or fail (a vault without a stable master key).

use std::path::{Path, PathBuf};

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use serde_json::Value;
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unavailable;

pub struct Env {
    /// PHP's `__DIR__` (the app directory), for `data_storage/`.
    pub app_dir: PathBuf,
    /// Directory of Render/Railway secret files (`/etc/secrets`); a field so tests can point it elsewhere.
    pub secrets_dir: PathBuf,
}

/// The names `secretsSharedName` keeps in the shared store when it is enabled.
const SHARED_NAMES: [&str; 3] = ["HASHCOD_PQC_ACTION_HMAC_SECRET", "L8_ACCESS_GATE_COOKIE_SECRET", "PQC_ACTION_KEYPAIR"];

impl Env {
    pub fn from_process() -> Env {
        Env { app_dir: super::app_dir(), secrets_dir: PathBuf::from("/etc/secrets") }
    }

    /// `envValue($key, '')`.
    pub fn value(&self, key: &str) -> String {
        if let Ok(v) = std::env::var(key) {
            let v = sanitize(&v);
            if !v.is_empty() {
                return v;
            }
        }
        for name in [key.to_string(), key.to_lowercase(), key.to_uppercase()] {
            if let Ok(raw) = std::fs::read(self.secrets_dir.join(&name)) {
                let v = sanitize(&String::from_utf8_lossy(&raw));
                if !v.is_empty() {
                    return v;
                }
            }
        }
        String::new()
    }

    /// `secretGet($name, '')`. `Ok("")` only when no source holds the secret.
    pub fn secret(&self, name: &str) -> Result<String, Unavailable> {
        let name: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
        if name.is_empty() {
            return Ok(String::new());
        }
        let v = self.value(&name);
        if !v.is_empty() {
            return Ok(v);
        }
        // secretsSharedGet: PostgreSQL, which only PHP reads (PHP may also promote the local value there).
        if SHARED_NAMES.contains(&name.as_str()) && shared_kv_enabled() {
            return Err(Unavailable);
        }
        match self.vault()?.get(&name) {
            Some(Value::String(s)) if !s.is_empty() => Ok(s.clone()),
            _ => Ok(String::new()),
        }
    }

    fn vault_dir(&self) -> PathBuf {
        self.app_dir.join("data_storage/security")
    }

    /// `secretsVaultLoad()`: the decrypted vault (a JSON object or list), or `Null` when it is missing or unreadable.
    pub fn vault(&self) -> Result<Value, Unavailable> {
        let Ok(raw) = std::fs::read(self.vault_dir().join("vault.enc")) else { return Ok(Value::Null) };
        self.vault_decrypt(&raw)
    }

    /// `secretsVaultDecryptBlob($blob)`.
    pub fn vault_decrypt(&self, blob: &[u8]) -> Result<Value, Unavailable> {
        let Some(rest) = blob.strip_prefix(b"l8v1:") else { return Ok(Value::Null) };
        let parts: Vec<&[u8]> = rest.splitn(3, |b| *b == b':').collect();
        if parts.len() != 3 {
            return Ok(Value::Null);
        }
        let (Some(iv), Some(tag), Some(ct)) =
            (php_base64_decode_strict(parts[0]), php_base64_decode_strict(parts[1]), php_base64_decode_strict(parts[2]))
        else {
            return Ok(Value::Null);
        };
        let key = self.vault_master_key()?;
        // PHP always writes a 12-byte IV and a 16-byte tag; OpenSSL would also take other lengths, which this does not.
        if iv.len() != 12 || tag.len() != 16 {
            return Err(Unavailable);
        }
        let mut sealed = ct;
        sealed.extend_from_slice(&tag);
        let cipher = Aes256Gcm::new_from_slice(&key).expect("32-byte key");
        let Ok(pt) = cipher.decrypt(Nonce::from_slice(&iv), Payload { msg: &sealed, aad: b"" }) else { return Ok(Value::Null) };
        match serde_json::from_slice::<Value>(&pt) {
            Ok(v) if v.is_object() || v.is_array() => Ok(v),
            _ => Ok(Value::Null),
        }
    }

    /// `secretsVaultMasterKey()`. `Unavailable` where PHP would throw (production without a key), generate and write a
    /// new key file (local, no usable key yet), or end up with no key at all.
    pub fn vault_master_key(&self) -> Result<[u8; 32], Unavailable> {
        let mut from_env = self.value("L8_VAULT_MASTER_KEY");
        if from_env.is_empty() {
            if let Ok(g) = std::env::var("L8_VAULT_MASTER_KEY") {
                from_env = g;
            }
        }
        for name in ["L8_VAULT_MASTER_KEY", "l8_vault_master_key"] {
            if from_env.is_empty() {
                if let Ok(raw) = std::fs::read(self.secrets_dir.join(name)) {
                    from_env = php_trim(&String::from_utf8_lossy(&raw)).to_string();
                }
            }
        }
        if !from_env.is_empty() {
            if let Some(key) = hex32(from_env.as_bytes()) {
                return Ok(key);
            }
            if from_env.strip_suffix('\n').is_some_and(|v| hex32(v.as_bytes()).is_some()) {
                return Err(Unavailable); // preg_match's `$` accepts it, then hex2bin fails and PHP has no key
            }
            if let Some(decoded) = php_base64_decode_strict(from_env.as_bytes()) {
                if let Ok(key) = <[u8; 32]>::try_from(decoded.as_slice()) {
                    return Ok(key);
                }
            }
            return Ok(Sha256::digest(from_env.as_bytes()).into());
        }
        vault_master_key_local(&self.vault_dir(), on_railway())
    }
}

/// The part of `secretsVaultMasterKey()` after the environment: production requires a key; locally the key file.
fn vault_master_key_local(vault_dir: &Path, railway: bool) -> Result<[u8; 32], Unavailable> {
    if railway {
        return Err(Unavailable); // PHP: RuntimeException('Stable production vault key is required')
    }
    if let Ok(raw) = std::fs::read(vault_dir.join(".vault_master")) {
        if let Ok(key) = <[u8; 32]>::try_from(raw.as_slice()) {
            return Ok(key);
        }
        if let Some(key) = hex32(php_trim_bytes(&raw)) {
            return Ok(key);
        }
    }
    Err(Unavailable) // PHP generates a new key here and writes it to .vault_master
}

/// `trim((string)getenv('RAILWAY_ENVIRONMENT_ID')) !== ''`.
pub fn on_railway() -> bool {
    std::env::var("RAILWAY_ENVIRONMENT_ID").map(|v| !php_trim(&v).is_empty()).unwrap_or(false)
}

/// `preg_match('/^[a-f0-9]{64}$/i', $v)` then `hex2bin` (the trailing-newline case of `$` is handled by the caller).
fn hex32(v: &[u8]) -> Option<[u8; 32]> {
    if v.len() != 64 || !v.iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, pair) in v.chunks(2).enumerate() {
        out[i] = u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok()?;
    }
    Some(out)
}

/// `envSanitize`: trim, then drop one pair of wrapping `"` or `'` and trim again.
pub fn sanitize(raw: &str) -> String {
    let v = php_trim(raw);
    let b = v.as_bytes();
    if b.len() >= 2 && ((b[0] == b'"' && b[b.len() - 1] == b'"') || (b[0] == b'\'' && b[b.len() - 1] == b'\'')) {
        return php_trim(&v[1..v.len() - 1]).to_string();
    }
    v.to_string()
}

/// PHP's `trim()`: strips `" \t\n\r\0\x0B"` (not other Unicode spaces) from both ends.
pub fn php_trim(s: &str) -> &str {
    s.trim_matches([' ', '\t', '\n', '\r', '\0', '\x0B'])
}

pub fn php_trim_bytes(s: &[u8]) -> &[u8] {
    let ws = |b: &u8| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'\0' | b'\x0B');
    let start = s.iter().position(|b| !ws(b)).unwrap_or(s.len());
    let end = s.iter().rposition(|b| !ws(b)).map_or(start, |i| i + 1);
    &s[start..end]
}

/// PHP's `base64_decode($v, true)`: standard alphabet, `\t \n \r` and space skipped, `=` padding optional but never
/// followed by data or longer than needed, a lone final character rejected. Unused trailing bits are not checked.
pub fn php_base64_decode_strict(input: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let (mut acc, mut i, mut padding) = (0u32, 0usize, 0usize);
    for &ch in input {
        if ch == b'=' {
            padding += 1;
            continue;
        }
        let v = match ch {
            b'A'..=b'Z' => ch - b'A',
            b'a'..=b'z' => ch - b'a' + 26,
            b'0'..=b'9' => ch - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'\t' | b'\n' | b'\r' | b' ' => continue,
            _ => return None,
        };
        if padding > 0 {
            return None;
        }
        acc = (acc << 6) | v as u32;
        i += 1;
        if i % 4 == 0 {
            out.extend_from_slice(&[(acc >> 16) as u8, (acc >> 8) as u8, acc as u8]);
            acc = 0;
        }
    }
    match i % 4 {
        1 => return None,
        2 => out.push((acc >> 4) as u8),
        3 => out.extend_from_slice(&[(acc >> 10) as u8, (acc >> 2) as u8]),
        _ => {}
    }
    if padding > 0 && (padding > 2 || (i + padding) % 4 != 0) {
        return None;
    }
    Some(out)
}

/// `sharedKvEnabled()` (shared-kv.php): the first set of the two database URLs, unless it says `off`.
pub fn shared_kv_enabled() -> bool {
    for name in ["HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL"] {
        if let Ok(v) = std::env::var(name) {
            let v = php_trim(&v);
            if !v.is_empty() {
                return !v.eq_ignore_ascii_case("off");
            }
        }
    }
    false
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;

    /// `secretsVaultEncryptMap` with a given key and IV (for tests).
    pub(crate) fn encrypt_vault(key: &[u8; 32], iv: &[u8; 12], map: &Value) -> String {
        let cipher = Aes256Gcm::new_from_slice(key).unwrap();
        let mut sealed = cipher.encrypt(Nonce::from_slice(iv), serde_json::to_vec(map).unwrap().as_slice()).unwrap();
        let tag = sealed.split_off(sealed.len() - 16);
        format!("l8v1:{}:{}:{}", STANDARD.encode(iv), STANDARD.encode(tag), STANDARD.encode(sealed))
    }

    fn env_in(dir: &Path) -> Env {
        std::fs::create_dir_all(dir.join("app/data_storage/security")).unwrap();
        std::fs::create_dir_all(dir.join("secrets")).unwrap();
        Env { app_dir: dir.join("app"), secrets_dir: dir.join("secrets") }
    }

    #[test]
    fn trim_and_sanitize_like_php() {
        assert_eq!(php_trim("\0 \x0Bab c\t\n"), "ab c");
        assert_eq!(php_trim("\u{a0}x\x0c"), "\u{a0}x\x0c");
        assert_eq!(php_trim_bytes(b" \0ab \n"), b"ab");
        assert_eq!(php_trim_bytes(b" \n"), b"");
        assert_eq!(sanitize("  \"  quoted \" "), "quoted");
        assert_eq!(sanitize("'a'"), "a");
        assert_eq!(sanitize("\""), "\"");
    }

    #[test]
    fn base64_strict_like_php() {
        assert_eq!(php_base64_decode_strict(b"aGVsbG8=").unwrap(), b"hello");
        assert_eq!(php_base64_decode_strict(b"aGVsbG8").unwrap(), b"hello");
        assert_eq!(php_base64_decode_strict(b"aGVs\nbG8=").unwrap(), b"hello");
        assert!(php_base64_decode_strict(b"aGVsbG8==").is_none());
        assert!(php_base64_decode_strict(b"aGVsbG8=x").is_none());
        assert!(php_base64_decode_strict(b"a").is_none());
        assert!(php_base64_decode_strict(b"aG-s").is_none());
        assert_eq!(php_base64_decode_strict(b"").unwrap(), b"");
    }

    #[test]
    fn hex_key_like_preg_match() {
        let hex = "00".repeat(32);
        assert!(hex32(hex.as_bytes()).is_some());
        assert!(hex32(format!("{hex}\n").as_bytes()).is_none());
        assert!(hex32(&hex.as_bytes()[2..]).is_none());
    }

    #[test]
    fn reads_the_vault_with_a_key_file() {
        if std::env::var("L8_VAULT_MASTER_KEY").is_ok() || shared_kv_enabled() {
            return; // the process environment would win over the test's key file
        }
        let tmp = tempfile::tempdir().unwrap();
        let env = env_in(tmp.path());
        let key_text = "a-master-key-that-is-not-hex-or-base64";
        std::fs::write(env.secrets_dir.join("L8_VAULT_MASTER_KEY"), format!("  {key_text}\n")).unwrap();
        let key: [u8; 32] = Sha256::digest(key_text.as_bytes()).into();
        assert_eq!(env.vault_master_key().unwrap(), key);
        let map = serde_json::json!({"RUST_TEST_VAULT_ONLY_X": "valor ñ", "EMPTY": "", "NUM": 5});
        std::fs::write(env.vault_dir().join("vault.enc"), encrypt_vault(&key, &[7u8; 12], &map)).unwrap();
        assert_eq!(env.secret("RUST_TEST_VAULT_ONLY_X").unwrap(), "valor ñ");
        assert_eq!(env.secret("RUST_TEST_VAULT_ONLY_X!?").unwrap(), "valor ñ");
        assert_eq!(env.secret("EMPTY").unwrap(), "");
        assert_eq!(env.secret("NUM").unwrap(), "");
        assert_eq!(env.secret("MISSING_RUST_TEST").unwrap(), "");
        // A vault encrypted with another key reads as empty, like PHP's failed openssl_decrypt.
        std::fs::write(env.vault_dir().join("vault.enc"), encrypt_vault(&[1u8; 32], &[7u8; 12], &map)).unwrap();
        assert_eq!(env.secret("RUST_TEST_VAULT_ONLY_X").unwrap(), "");
        // Corrupt blobs read as empty.
        std::fs::write(env.vault_dir().join("vault.enc"), "l8v1:###:a:b").unwrap();
        assert_eq!(env.secret("RUST_TEST_VAULT_ONLY_X").unwrap(), "");
        std::fs::write(env.vault_dir().join("vault.enc"), "plain").unwrap();
        assert_eq!(env.secret("RUST_TEST_VAULT_ONLY_X").unwrap(), "");
    }

    #[test]
    fn local_key_file_fallback() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        assert_eq!(vault_master_key_local(dir, false), Err(Unavailable), "PHP would generate a key here");
        std::fs::write(dir.join(".vault_master"), [9u8; 32]).unwrap();
        assert_eq!(vault_master_key_local(dir, false).unwrap(), [9u8; 32]);
        assert_eq!(vault_master_key_local(dir, true), Err(Unavailable), "production requires a key");
        std::fs::write(dir.join(".vault_master"), format!(" {}\n", "ab".repeat(32))).unwrap();
        assert_eq!(vault_master_key_local(dir, false).unwrap(), [0xab; 32]);
        std::fs::write(dir.join(".vault_master"), "short").unwrap();
        assert_eq!(vault_master_key_local(dir, false), Err(Unavailable));
    }
}
