//! Data at rest (secrets.php): `secretsDataKey()`, `secretsEncrypt()` and `secretsDecrypt()` with the platform's data
//! key, in PHP's `l8e1:iv:tag:ct` format (AES-256-GCM, 12-byte IV, 16-byte tag, standard base64).

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};

use super::env::{php_base64_decode_strict, Env};
use super::Step;

/// `secretsDataKey()`: `L8_DATA_ENCRYPTION_KEY` (64 hex digits as bytes, anything else hashed), else derived from the
/// vault master key. `Php` where PHP reads a store only it has, or would throw or write a key file.
pub fn data_key(env: &Env) -> Step<[u8; 32]> {
    let Ok(raw) = env.secret("L8_DATA_ENCRYPTION_KEY") else { return Step::Php };
    if !raw.is_empty() {
        let b = raw.as_bytes();
        if b.len() == 64 && b.iter().all(u8::is_ascii_hexdigit) {
            let mut key = [0u8; 32];
            for (i, pair) in b.chunks(2).enumerate() {
                key[i] = u8::from_str_radix(std::str::from_utf8(pair).unwrap_or("00"), 16).unwrap_or(0);
            }
            return Step::Go(key);
        }
        return Step::Go(Sha256::digest(b).into());
    }
    let Ok(master) = env.vault_master_key() else { return Step::Php };
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(&master).expect("any key length");
    mac.update(b"l8|data-at-rest|v1");
    Step::Go(mac.finalize().into_bytes().into())
}

/// `secretsEncrypt($plaintext)` with a fresh random IV ('' for an empty plaintext).
pub fn encrypt(key: &[u8; 32], plaintext: &[u8]) -> String {
    if plaintext.is_empty() {
        return String::new();
    }
    let mut iv = [0u8; 12];
    getrandom::getrandom(&mut iv).expect("the OS random source is available");
    let cipher = Aes256Gcm::new_from_slice(key).expect("32-byte key");
    let mut sealed = cipher.encrypt(Nonce::from_slice(&iv), Payload { msg: plaintext, aad: b"" }).expect("AES-GCM encryption");
    let tag = sealed.split_off(sealed.len() - 16);
    format!("l8e1:{}:{}:{}", STANDARD.encode(iv), STANDARD.encode(tag), STANDARD.encode(sealed))
}

/// What `secretsDecrypt($blob)` returns, or `Err(())` where OpenSSL would accept lengths this does not (an IV other than
/// 12 bytes or a tag other than 16: PHP never writes those).
pub fn decrypt(key: &[u8; 32], blob: &[u8]) -> Result<Vec<u8>, ()> {
    if blob.is_empty() {
        return Ok(Vec::new());
    }
    if let Some(rest) = blob.strip_prefix(b"l8e0:") {
        return Ok(php_base64_decode_strict(rest).unwrap_or_default());
    }
    let Some(rest) = blob.strip_prefix(b"l8e1:") else { return Ok(blob.to_vec()) };
    let parts: Vec<&[u8]> = rest.splitn(3, |b| *b == b':').collect();
    if parts.len() != 3 {
        return Ok(Vec::new());
    }
    let (Some(iv), Some(tag), Some(ct)) = (php_base64_decode_strict(parts[0]), php_base64_decode_strict(parts[1]), php_base64_decode_strict(parts[2])) else {
        return Ok(Vec::new());
    };
    if iv.len() != 12 || tag.len() != 16 {
        return Err(());
    }
    let mut sealed = ct;
    sealed.extend_from_slice(&tag);
    let cipher = Aes256Gcm::new_from_slice(key).expect("32-byte key");
    Ok(cipher.decrypt(Nonce::from_slice(&iv), Payload { msg: &sealed, aad: b"" }).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_legacy_forms() {
        let key = [3u8; 32];
        let blob = encrypt(&key, b"hola \xc3\xb1");
        assert!(blob.starts_with("l8e1:"));
        assert_eq!(decrypt(&key, blob.as_bytes()).unwrap(), b"hola \xc3\xb1");
        assert_eq!(decrypt(&[4u8; 32], blob.as_bytes()).unwrap(), b"");
        assert_eq!(decrypt(&key, b"l8e0:aG9sYQ==").unwrap(), b"hola");
        assert_eq!(decrypt(&key, b"plain").unwrap(), b"plain");
        assert_eq!(decrypt(&key, b"l8e1:a:b").unwrap(), b"");
        assert_eq!(encrypt(&key, b""), "");
    }
}
