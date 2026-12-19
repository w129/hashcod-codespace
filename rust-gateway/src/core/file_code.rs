//! Platform-generated file codes (hashcod-file-code-lib.php): `hfcSecret`, `hfcKey`, `hfcNormalize`, `hfcDraw` and
//! `hfcIssue` over the local registry (`data_storage/security/file-codes/<kind>/<hmac>`, created with `fopen('x')`), the
//! one PHP uses when the shared Redis state is not configured. Callers hand the request to PHP when Redis is configured.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;

use hmac::{Hmac, Mac};
use sha2::Sha256;

use super::{auth, Ctx, Step};
use crate::step;

/// `HFC_ALPHABET`.
pub const ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const GROUPS: usize = 3;
const GROUP_LEN: usize = 5;

/// `hfcSecret()`: `mldsaAccessSecret()` (mldsa-access.php is always loaded with the lib).
pub fn secret(env: &super::env::Env) -> Step<[u8; 32]> {
    Step::Go(*step!(auth::access_secret(env)).key())
}

/// `hfcKey($code)`: `hash_hmac('sha256', 'hashcod-file-code-v1|' . $code, hfcSecret())`.
pub fn key(secret: &[u8; 32], code: &str) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret).expect("any key length");
    mac.update(b"hashcod-file-code-v1|");
    mac.update(code.as_bytes());
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

/// `hfcNormalize($raw)`: the canonical `HC-XXXXX-XXXXX-XXXXX`, or `''`.
/// (Used by the upload routes' `hfcConsume`, which stay in PHP for now.)
#[allow(dead_code)]
pub fn normalize(raw: &str) -> String {
    let chars: String = raw.bytes().filter(u8::is_ascii_alphanumeric).map(|b| b.to_ascii_uppercase() as char).collect();
    let Some(body) = chars.strip_prefix("HC") else { return String::new() };
    if body.len() != GROUPS * GROUP_LEN || !body.bytes().all(|b| ALPHABET.contains(&b)) {
        return String::new();
    }
    format_code(body.as_bytes())
}

fn format_code(body: &[u8]) -> String {
    let groups: Vec<&str> = body.chunks(GROUP_LEN).map(|c| std::str::from_utf8(c).unwrap_or("")).collect();
    format!("HC-{}", groups.join("-"))
}

/// `random_int(0, $max)`: uniform, by rejection.
fn random_index(max_inclusive: u32) -> u32 {
    let range = max_inclusive + 1;
    let limit = u32::MAX - (u32::MAX % range);
    loop {
        let mut b = [0u8; 4];
        getrandom::getrandom(&mut b).expect("the OS random source is available");
        let v = u32::from_le_bytes(b);
        if v < limit {
            return v % range;
        }
    }
}

/// `hfcDraw()`.
pub fn draw() -> String {
    let body: Vec<u8> = (0..GROUPS * GROUP_LEN).map(|_| ALPHABET[random_index(ALPHABET.len() as u32 - 1) as usize]).collect();
    format_code(&body)
}

/// `hfcDir($kind)`: created 0700 when missing.
pub fn dir(ctx: &Ctx, kind: &str) -> PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/security/file-codes").join(kind);
    super::state_files::mkdir_0700(&dir);
    dir
}

/// `hfcCreate($kind, $key, $value)` without Redis: `Some(true)` created now, `Some(false)` already there, `None` no storage.
pub fn create(ctx: &Ctx, kind: &str, key: &str, value: &str) -> Option<bool> {
    let file = dir(ctx, kind).join(key);
    match OpenOptions::new().write(true).create_new(true).open(&file) {
        Ok(mut fh) => {
            let _ = fh.write_all(value.as_bytes());
            Some(true)
        }
        Err(_) => file.is_file().then_some(false),
    }
}

/// `hfcIssue()` without Redis: a code this platform never issued before, `''` when the registry cannot be written.
pub fn issue(ctx: &Ctx) -> Step<String> {
    let secret = step!(secret(&ctx.env));
    for _ in 0..8 {
        let code = draw();
        match create(ctx, "issued", &key(&secret, &code), &auth::now().to_string()) {
            Some(true) => return Step::Go(code),
            None => return Step::Go(String::new()),
            Some(false) => {}
        }
    }
    Step::Go(String::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes() {
        for _ in 0..50 {
            let code = draw();
            assert_eq!(code.len(), 20);
            assert_eq!(normalize(&code), code);
            assert_eq!(normalize(&code.to_lowercase().replace('-', " ")), code);
        }
        assert_eq!(normalize("HC-0AAAA-AAAAA-AAAAA"), "");
        assert_eq!(normalize("XC-AAAAA-AAAAA-AAAAA"), "");
        assert_eq!(normalize("hc aaaaa bbbbb ccccc"), "HC-AAAAA-BBBBB-CCCCC");
        // hash_hmac('sha256', 'hashcod-file-code-v1|HC-AAAAA-BBBBB-CCCCC', str_repeat("\x01", 32))
        let k = key(&[1u8; 32], "HC-AAAAA-BBBBB-CCCCC");
        assert_eq!(k.len(), 64);
    }
}
