//! Where the platform's settings and secrets come from: `envValue` (supabase.php) and `secretGet` (secrets.php).
//!
//! `envValue`: the process environment, then `/etc/secrets/<KEY>` (as typed, lower case, upper case), each value trimmed
//! and stripped of one pair of wrapping quotes; the first non-empty one wins.
//! `secretGet`: `envValue`, then secrets the platform generated itself (shared store or the encrypted local vault
//! `data_storage/security/vault.enc`). Those last two are not read here yet: when a secret is not in the environment
//! and either of them could hold it, `secret` answers `Unavailable` and the route hands the request to PHP.

use std::path::PathBuf;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unavailable;

pub struct Env {
    /// PHP's `__DIR__` (the app directory), for `data_storage/`.
    pub app_dir: PathBuf,
    /// Directory of Render/Railway secret files (`/etc/secrets`); a field so tests can point it elsewhere.
    pub secrets_dir: PathBuf,
}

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

    /// `secretGet($name, '')`. `Ok("")` only when no other source could hold the secret.
    pub fn secret(&self, name: &str) -> Result<String, Unavailable> {
        let name: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
        if name.is_empty() {
            return Ok(String::new());
        }
        let v = self.value(&name);
        if !v.is_empty() {
            return Ok(v);
        }
        let shared_name = ["HASHCOD_PQC_ACTION_HMAC_SECRET", "L8_ACCESS_GATE_COOKIE_SECRET", "PQC_ACTION_KEYPAIR"].contains(&name.as_str());
        if (shared_name && shared_kv_enabled()) || self.app_dir.join("data_storage/security/vault.enc").exists() {
            return Err(Unavailable);
        }
        Ok(String::new())
    }
}

/// `envSanitize`: trim, then drop one pair of wrapping `"` or `'` and trim again.
pub fn sanitize(raw: &str) -> String {
    let v = raw.trim();
    let b = v.as_bytes();
    if b.len() >= 2 && ((b[0] == b'"' && b[b.len() - 1] == b'"') || (b[0] == b'\'' && b[b.len() - 1] == b'\'')) {
        return v[1..v.len() - 1].trim().to_string();
    }
    v.to_string()
}

/// `sharedKvEnabled()` (shared-kv.php): the first set of the two database URLs, unless it says `off`.
pub fn shared_kv_enabled() -> bool {
    for name in ["HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL"] {
        if let Ok(v) = std::env::var(name) {
            let v = v.trim();
            if !v.is_empty() {
                return !v.eq_ignore_ascii_case("off");
            }
        }
    }
    false
}
