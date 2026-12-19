//! The platform's signed cookies (`mldsaSeal` / `mldsaOpen` in mldsa-access.php): `base64url(json).base64url(hmac)`,
//! HMAC-SHA256 with a key derived from the first configured secret. Rust reads and writes them byte for byte like PHP,
//! so a cookie set by either side opens on the other.
//!
//! Only secrets that the container's environment (or /etc/secrets) provides are used. When PHP generated its own secret
//! at runtime instead, `Secret::from_env` returns `None` and every route that needs a signed cookie stays in PHP.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::{Digest, Sha256};

type HmacSha256 = Hmac<Sha256>;

#[derive(Clone)]
pub struct Secret([u8; 32]);

impl Secret {
    /// `mldsaAccessSecret()`: the first of these names with at least 32 characters, as `sha256("hc|mldsa87|v2|" + value)`.
    pub fn from_env() -> Option<Self> {
        ["L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY"].iter().find_map(|name| {
            let value = std::env::var(name)
                .ok()
                .or_else(|| std::fs::read_to_string(format!("/etc/secrets/{name}")).ok())
                .map(|v| v.trim().to_string())
                .filter(|v| v.len() >= 32)?;
            Some(Self::from_value(&value))
        })
    }

    pub fn from_value(value: &str) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(b"hc|mldsa87|v2|");
        hasher.update(value.as_bytes());
        Secret(hasher.finalize().into())
    }

    /// The derived key itself: what `mldsaAccessSecret()` returns (raw bytes), for keys PHP derives from it (`hash_hkdf`).
    pub fn key(&self) -> &[u8; 32] {
        &self.0
    }

    /// Same as `key`.
    pub fn key_bytes(&self) -> &[u8; 32] {
        &self.0
    }

    fn mac(&self, data: &[u8]) -> [u8; 32] {
        let mut mac = HmacSha256::new_from_slice(&self.0).expect("any key length works");
        mac.update(data);
        mac.finalize().into_bytes().into()
    }

    pub fn seal(&self, value: &Value) -> String {
        let body = URL_SAFE_NO_PAD.encode(php_json(value));
        let mac = URL_SAFE_NO_PAD.encode(self.mac(body.as_bytes()));
        format!("{body}.{mac}")
    }

    /// `mldsaSeal` over JSON PHP already encoded (for payloads `php_json` cannot write exactly, like PHP floats).
    pub fn seal_json(&self, json: &[u8]) -> String {
        let body = URL_SAFE_NO_PAD.encode(json);
        let mac = URL_SAFE_NO_PAD.encode(self.mac(body.as_bytes()));
        format!("{body}.{mac}")
    }

    /// The raw 32-byte key (`mldsaAccessSecret()`), for other derivations PHP makes from it (HMAC, HKDF).
    pub fn key_bytes(&self) -> &[u8; 32] {
        &self.0
    }

    pub fn open(&self, token: &str) -> Option<Value> {
        let (body, mac) = token.trim().split_once('.')?;
        let mac = decode_b64u(mac)?;
        if mac.len() != 32 || !constant_time_eq(&mac, &self.mac(body.as_bytes())) {
            return None;
        }
        let value: Value = serde_json::from_slice(&decode_b64u(body)?).ok()?;
        (value.is_object() || value.is_array()).then_some(value)
    }
}

/// PHP's `base64_decode(strtr($v, '-_', '+/'))` after padding: tolerant of missing `=`.
fn decode_b64u(value: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(value.trim().trim_end_matches('=')).ok()
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// `json_encode($v, JSON_UNESCAPED_SLASHES)`: keys in order, non-ASCII as `\uXXXX`, `/` left as is.
pub fn php_json(value: &Value) -> Vec<u8> {
    let mut out = String::new();
    write_json(value, &mut out, false);
    out.into_bytes()
}

/// `json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)`, the flags of `hcsJson`.
pub fn php_json_unicode(value: &Value) -> Vec<u8> {
    let mut out = String::new();
    write_json(value, &mut out, true);
    out.into_bytes()
}

fn write_json(value: &Value, out: &mut String, unicode: bool) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => out.push_str(&n.to_string()),
        Value::String(s) => write_str(s, out, unicode),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 { out.push(','); }
                write_json(item, out, unicode);
            }
            out.push(']');
        }
        Value::Object(map) => {
            out.push('{');
            for (i, (key, item)) in map.iter().enumerate() {
                if i > 0 { out.push(','); }
                write_str(key, out, unicode);
                out.push(':');
                write_json(item, out, unicode);
            }
            out.push('}');
        }
    }
}

fn write_str(s: &str, out: &mut String, unicode: bool) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 || (!unicode && (c as u32) > 0x7f) || c == '\u{2028}' || c == '\u{2029}' => {
                let mut buf = [0u16; 2];
                for unit in c.encode_utf16(&mut buf) {
                    out.push_str(&format!("\\u{:04x}", unit));
                }
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef";
    // Produced by PHP: L8_ACCESS_GATE_COOKIE_SECRET=KEY php -r 'require "mldsa-access.php"; echo mldsaSeal([...]);'
    const PHP_PERIOD: &str = "eyJraW5kIjoicGxhdGZvcm0tcGVyaW9kLXYxIiwiaG9zdCI6Imhhc2hjb2Rjb2Rlc3BhY2UuZGV2Iiwic3RhdGUiOiJhY3RpdmUiLCJkYXlzIjoxMCwiZXhwaXJlc0F0IjoxNzk3NzAwMDAwLCJ0b2tlbiI6ImFiYy9kZWYifQ.W57NHGJkYlp1Mdc1k3-ZHPxBMrFTooOaeP4p755BRgA";
    const PHP_CONSENT: &str = "eyJraW5kIjoicG9saWN5LWNvbnNlbnQtdjEiLCJ2ZXJzaW9uIjoiMjAyNi4xMi4wMy0xIiwibm90YSI6ImNhXHUwMGYxXHUwMGYzbiBcdTAwZjEgXHUyMGFjIn0.omnIiudSRaRwZUYJGk_Z7QVjy0MKd-3w1IvR3qA1Oec";

    #[test]
    fn seals_exactly_like_php() {
        let secret = Secret::from_value(KEY);
        let period = json!({"kind":"platform-period-v1","host":"hashcodcodespace.dev","state":"active","days":10,"expiresAt":1797700000u64,"token":"abc/def"});
        assert_eq!(secret.seal(&period), PHP_PERIOD);
        let consent = json!({"kind":"policy-consent-v1","version":"2026.12.03-1","nota":"cañón ñ €"});
        assert_eq!(secret.seal(&consent), PHP_CONSENT);
    }

    #[test]
    fn opens_php_tokens_and_rejects_tampering() {
        let secret = Secret::from_value(KEY);
        assert_eq!(secret.open(PHP_PERIOD).unwrap()["days"], 10);
        assert_eq!(secret.open(PHP_CONSENT).unwrap()["nota"], "cañón ñ €");
        let mut forged = PHP_PERIOD.to_string();
        forged.replace_range(10..11, "A");
        assert!(secret.open(&forged).is_none());
        assert!(Secret::from_value("another-secret-another-secret-another").open(PHP_PERIOD).is_none());
        assert!(secret.open("not-a-token").is_none());
    }
}
