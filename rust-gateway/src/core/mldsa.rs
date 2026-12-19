//! ML-DSA-87 (NIST FIPS 204, security category 5), as the platform's Python helper `scripts/mldsa87_access.py` does it
//! for PHP (`verify-json`, `sign-json`, `keygen-json`). That script runs pqcrypto 1.x, which is a binding of RustCrypto's
//! `ml-dsa` crate: the same engine is used here directly, with the same key and signature encodings (public key 2592
//! bytes, expanded secret key 4896 bytes, signature 4627 bytes), pure mode with an empty context, and hedged
//! (randomized) signing. Signatures made on either side verify on the other (tests below, against the real script).
//!
//! The functions take and return what the script reads and prints: Base64 strings checked the way Python checks them
//! (`str.strip()`, then `base64.b64decode(validate=True)` and the exact length), and `None` where the script answers
//! `{"ok": false}`.

use base64::alphabet::STANDARD as STD_ALPHABET;
use base64::engine::general_purpose::STANDARD;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use base64::Engine;
use ml_dsa::common::getrandom::SysRng;
use ml_dsa::signature::Keypair;
use ml_dsa::{EncodedSignature, EncodedVerifyingKey, ExpandedSigningKey, ExpandedSigningKeyBytes, Generate, MlDsa87, Signature, SigningKey, VerifyingKey};

pub const PUBLIC_KEY_SIZE: usize = 2592;
pub const SECRET_KEY_SIZE: usize = 4896;
pub const SIGNATURE_SIZE: usize = 4627;

/// Python's `base64.b64decode(s, validate=True)`: only the alphabet and canonical `=` padding; the unused low bits of
/// the last character are not checked.
const PY_B64: GeneralPurpose = GeneralPurpose::new(
    &STD_ALPHABET,
    GeneralPurposeConfig::new().with_decode_allow_trailing_bits(true).with_decode_padding_mode(DecodePaddingMode::RequireCanonical),
);

/// Python's `str.strip()` with no argument (Unicode whitespace, which is not PHP's `trim` set).
fn py_strip(s: &str) -> &str {
    let ws = |c: char| {
        matches!(c, '\t' | '\n' | '\x0B' | '\x0C' | '\r' | '\x1C'..='\x1F' | ' ' | '\u{85}' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}')
    };
    s.trim_matches(ws)
}

/// `b64d(s, n)` of the script.
fn b64d(s: &str, n: usize) -> Option<Vec<u8>> {
    let raw = PY_B64.decode(py_strip(s)).ok()?;
    (raw.len() == n).then_some(raw)
}

/// The script's `verify-json`: `true` exactly where it prints `{"ok": true, ...}`.
pub fn verify_b64(public_key_b64: &str, message: &str, signature_b64: &str) -> bool {
    let (Some(pk), Some(sig)) = (b64d(public_key_b64, PUBLIC_KEY_SIZE), b64d(signature_b64, SIGNATURE_SIZE)) else { return false };
    if message.is_empty() {
        return false;
    }
    verify(&pk, message.as_bytes(), &sig)
}

/// ML-DSA-87 verification (pure mode, empty context) over raw encodings.
pub fn verify(public_key: &[u8], message: &[u8], signature: &[u8]) -> bool {
    let (Ok(pk), Ok(sig)) = (EncodedVerifyingKey::<MlDsa87>::try_from(public_key), EncodedSignature::<MlDsa87>::try_from(signature)) else { return false };
    let Some(sig) = Signature::<MlDsa87>::decode(&sig) else { return false };
    VerifyingKey::<MlDsa87>::decode(&pk).verify_with_context(message, &[], &sig)
}

/// The script's `sign-json`: the Base64 signature, or `None` where it answers `{"ok": false}`.
pub fn sign_b64(secret_key_b64: &str, message: &str) -> Option<String> {
    let sk = b64d(secret_key_b64, SECRET_KEY_SIZE)?;
    if message.is_empty() {
        return None;
    }
    sign(&sk, message.as_bytes()).map(|sig| STANDARD.encode(sig))
}

/// `skDecode` refuses nothing in FIPS 204, but the crate asserts that every packed s1/s2 coefficient is in range (and
/// would abort the process). A secret key this platform generated always passes; anything else fails to sign, as the
/// script fails on it.
fn secret_key_well_formed(sk: &[u8]) -> bool {
    // rho(32) K(32) tr(64), then s1 (7 polynomials) and s2 (8), 256 coefficients of 3 bits each (eta = 2, at most 4).
    let packed = &sk[128..128 + 15 * 96];
    (0..packed.len() * 8 / 3).all(|i| {
        let bit = i * 3;
        let (byte, shift) = (bit / 8, bit % 8);
        let word = packed[byte] as u16 | (packed.get(byte + 1).copied().unwrap_or(0) as u16) << 8;
        (word >> shift) & 0b111 <= 4
    })
}

/// Hedged ML-DSA-87 signing (pure mode, empty context) with an expanded secret key.
pub fn sign(secret_key: &[u8], message: &[u8]) -> Option<Vec<u8>> {
    if secret_key.len() != SECRET_KEY_SIZE || !secret_key_well_formed(secret_key) {
        return None;
    }
    let enc = ExpandedSigningKeyBytes::<MlDsa87>::try_from(secret_key).ok()?;
    #[allow(deprecated)] // the expanded encoding is what the platform stores (pqcrypto's secret key format)
    let key = ExpandedSigningKey::<MlDsa87>::from_expanded(&enc);
    let sig = key.sign_randomized(message, &[], &mut SysRng).ok()?;
    Some(sig.encode().to_vec())
}

#[cfg_attr(not(test), allow(dead_code))] // the platform's keypairs are generated once, by PHP, which stores them
/// The script's `keygen-json`: `(public_key_b64, secret_key_b64)`.
pub fn keygen_b64() -> Option<(String, String)> {
    let key = SigningKey::<MlDsa87>::try_generate().ok()?;
    #[allow(deprecated)]
    let sk = key.expanded_key().to_expanded();
    let pk = key.verifying_key().encode();
    Some((STANDARD.encode(pk), STANDARD.encode(sk)))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::io::Write;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};

    /// The interpreter PHP would run the script with (`/opt/l8-py/bin/python`, else `python3`), when it has pqcrypto.
    pub fn python() -> Option<PathBuf> {
        let candidate = if std::path::Path::new("/opt/l8-py/bin/python").exists() { PathBuf::from("/opt/l8-py/bin/python") } else { PathBuf::from("python3") };
        let ok = Command::new(&candidate)
            .args(["-c", "from pqcrypto.sign import ml_dsa_87"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success());
        ok.then_some(candidate)
    }

    fn script() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../scripts/mldsa87_access.py")
    }

    fn run(py: &PathBuf, cmd: &str, stdin: &serde_json::Value) -> serde_json::Value {
        let mut child = Command::new(py).arg(script()).arg(cmd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
        child.stdin.take().unwrap().write_all(stdin.to_string().as_bytes()).unwrap();
        let out = child.wait_with_output().unwrap();
        serde_json::from_slice(String::from_utf8_lossy(&out.stdout).trim().as_bytes()).unwrap()
    }

    #[test]
    fn sign_and_verify_round_trip() {
        let (pk, sk) = keygen_b64().unwrap();
        let sig = sign_b64(&sk, "HC-PQC-ACTION-KEY-SELFTEST.x").unwrap();
        assert!(verify_b64(&pk, "HC-PQC-ACTION-KEY-SELFTEST.x", &sig));
        assert!(!verify_b64(&pk, "HC-PQC-ACTION-KEY-SELFTEST.y", &sig));
        assert!(!verify_b64(&pk, "", &sig));
        assert_ne!(sig, sign_b64(&sk, "HC-PQC-ACTION-KEY-SELFTEST.x").unwrap(), "hedged signing, like pqcrypto");
        assert!(verify_b64(&format!(" {pk}\n"), "HC-PQC-ACTION-KEY-SELFTEST.x", &format!("\t{sig}\u{a0}")), "Python strips Unicode whitespace");
        assert!(!verify_b64(&pk, "HC-PQC-ACTION-KEY-SELFTEST.x", sig.trim_end_matches('=')), "padding is required");
        assert!(sign_b64("AAAA", "m").is_none());
        let mut bad = STANDARD.decode(&sk).unwrap();
        bad[200] = 0xff; // an s1 coefficient out of range
        assert!(sign(&bad, b"m").is_none());
    }

    /// Cross-verification with the platform's own script (pqcrypto): its keys and signatures work here, and ours there.
    #[test]
    fn interoperates_with_the_python_script() {
        let Some(py) = python() else {
            eprintln!("python3 with pqcrypto not found: ML-DSA cross-verification with scripts/mldsa87_access.py skipped");
            return;
        };
        for _ in 0..3 {
            // Python's keypair: Python signs, Rust verifies; Rust signs with Python's secret key, Python verifies.
            let kp = run(&py, "keygen-json", &serde_json::json!({}));
            let (ppk, psk) = (kp["public_key_b64"].as_str().unwrap(), kp["secret_key_b64"].as_str().unwrap());
            let msg = "HC-MLDSA87-V2.P1.eyJ2IjoyfQ é ✓";
            let psig = run(&py, "sign-json", &serde_json::json!({"secret_key_b64": psk, "message": msg}));
            assert!(verify_b64(ppk, msg, psig["signature_b64"].as_str().unwrap()), "Python's signature verifies in Rust");
            assert!(!verify_b64(ppk, "other", psig["signature_b64"].as_str().unwrap()));
            let rsig = sign_b64(psk, msg).unwrap();
            let v = run(&py, "verify-json", &serde_json::json!({"public_key_b64": ppk, "challenge": msg, "signature_b64": rsig}));
            assert_eq!(v["ok"], true, "Rust's signature with Python's key verifies in Python");
            // Rust's keypair, used by Python.
            let (rpk, rsk) = keygen_b64().unwrap();
            let psig = run(&py, "sign-json", &serde_json::json!({"secret_key_b64": rsk, "message": msg}));
            assert_eq!(psig["ok"], true);
            assert!(verify_b64(&rpk, msg, psig["signature_b64"].as_str().unwrap()), "Python signs with Rust's secret key");
            let rsig = sign_b64(&rsk, msg).unwrap();
            let v = run(&py, "verify-json", &serde_json::json!({"public_key_b64": rpk, "challenge": msg, "signature_b64": rsig}));
            assert_eq!(v["ok"], true, "Python verifies Rust's keypair and signature");
            let v = run(&py, "verify-json", &serde_json::json!({"public_key_b64": ppk, "challenge": msg, "signature_b64": rsig}));
            assert_eq!(v["ok"], false, "and refuses it under another key");
        }
    }
}
