//! The platform's ML-DSA-87 (FIPS 204) signing key and PHP's Python helper (pqc-actions-lib.php): `pqaActionKeypair()`
//! where the pair is already configured, `pqaRunCrypto()` (the same `scripts/mldsa87_access.py`, run the same way:
//! `/opt/l8-py/bin/python` when it is executable, else `python3`, from the app directory, the JSON payload on stdin) and
//! `pqaSignMessage()`.
//!
//! `action_keypair` answers `Php` for every case where PHP would do more than read the configured pair: a pair that is
//! missing or invalid (PHP then reads the shared store, or generates one under a lock file, self-tests it and saves it
//! to the vault or the shared store) and a pair kept only in the local vault while the shared store is on (PHP promotes
//! it there first).

use serde_json::{json, Value};

use super::{phpjson, Ctx, Step};

/// `pqaActionKeypair()`'s pair.
#[derive(Clone)]
pub struct ActionKeys {
    pub public_key_b64: String,
    pub secret_key_b64: String,
}

/// `preg_replace('/\s+/', '', trim($v))`.
fn squeeze(v: &str) -> String {
    super::env::php_trim(v).chars().filter(|c| !matches!(c, ' ' | '\t' | '\n' | '\x0B' | '\x0C' | '\r')).collect()
}

fn valid_b64(v: &str, text_len: usize, raw_len: usize) -> bool {
    v.len() == text_len
        && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
        && super::env::php_base64_decode_strict(v.as_bytes()).is_some_and(|r| r.len() == raw_len)
}

/// `pqaValidPublicKeyB64($v)`.
pub fn valid_public_key(v: &str) -> bool {
    valid_b64(v, 3456, 2592)
}

/// `pqaValidSecretKeyB64($v)`.
pub fn valid_secret_key(v: &str) -> bool {
    valid_b64(v, 6528, 4896)
}

/// `pqaActionKeypair()` when the pair is configured (environment or vault) and nothing would be promoted.
pub fn action_keypair(ctx: &Ctx) -> Step<ActionKeys> {
    let read = |name: &str| ctx.env.secret(name).map(|v| squeeze(&v));
    let (Ok(pk), Ok(sk)) = (read("HASHCOD_ACTION_MLDSA87_PUBLIC_KEY_B64"), read("HASHCOD_ACTION_MLDSA87_SECRET_KEY_B64")) else { return Step::Php };
    if !valid_public_key(&pk) || !valid_secret_key(&sk) {
        return Step::Php;
    }
    if super::env::shared_kv_enabled() && ctx.env.value("HASHCOD_ACTION_MLDSA87_SECRET_KEY_B64").is_empty() {
        return Step::Php;
    }
    Step::Go(ActionKeys { public_key_b64: pk, secret_key_b64: sk })
}

/// `pqaPython()`.
fn python() -> &'static str {
    use std::os::unix::fs::PermissionsExt;
    let p = std::path::Path::new("/opt/l8-py/bin/python");
    match std::fs::metadata(p) {
        Ok(m) if m.is_file() && m.permissions().mode() & 0o111 != 0 => "/opt/l8-py/bin/python",
        _ => "python3",
    }
}

/// `pqaRunCrypto($command, $payload)`: the decoded answer when the helper exits 0 with a JSON object whose `ok` is
/// truthy, else `None`.
pub async fn run_crypto(app_dir: &std::path::Path, command: &str, payload: Option<&Value>) -> Option<Value> {
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;
    let mut child = tokio::process::Command::new(python())
        .arg(app_dir.join("scripts/mldsa87_access.py"))
        .arg(command)
        .current_dir(app_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    if let Some(mut stdin) = child.stdin.take() {
        if let Some(p) = payload.filter(|p| !phpjson::empty(Some(p))) {
            let _ = stdin.write_all(&phpjson::encode(p, phpjson::SLASHES)).await;
        }
        drop(stdin);
    }
    let out = child.wait_with_output().await.ok()?;
    if out.status.code() != Some(0) {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let decoded = phpjson::decode(super::env::php_trim(&text).as_bytes()).ok().flatten()?;
    (phpjson::is_array(&decoded) && !phpjson::empty(phpjson::get(&decoded, "ok"))).then_some(decoded)
}

/// `pqaSignMessage($message)['signature_b64']` (a 4627-byte ML-DSA-87 signature, base64), or `None`.
pub async fn sign_message(app_dir: &std::path::Path, keys: &ActionKeys, message: &str) -> Option<String> {
    let signed = run_crypto(app_dir, "sign-json", Some(&json!({"secret_key_b64": keys.secret_key_b64, "message": message}))).await?;
    let sig = match phpjson::get(&signed, "signature_b64") {
        Some(Value::String(s)) => s.clone(),
        _ => return None,
    };
    let raw = super::env::php_base64_decode_strict(sig.as_bytes())?;
    (raw.len() == 4627).then_some(sig)
}

/// `pqaRunCrypto('verify-json', …)` succeeded.
pub async fn verify(app_dir: &std::path::Path, keys: &ActionKeys, challenge: &str, signature_b64: &str) -> bool {
    run_crypto(app_dir, "verify-json", Some(&json!({"public_key_b64": keys.public_key_b64, "challenge": challenge, "signature_b64": signature_b64})))
        .await
        .is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_shapes() {
        let pk = "A".repeat(3456);
        assert!(valid_public_key(&pk));
        assert!(!valid_public_key(&format!("{}=", &pk[..3455])));
        assert!(!valid_secret_key(&pk));
        assert!(valid_secret_key(&"/".repeat(6528)));
        assert_eq!(squeeze(" ab\ncd\t e \x0B"), "abcde");
    }
}
