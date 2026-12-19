//! `pqAccountsRunScript()` (pq-accounts-lib.php) and `adminKeyVerifySignature()` (admin-key-lib.php): one call into
//! the post-quantum CLIs under `scripts/` (`mldsa87_access.py`, `mlkem1024_access.py`), the same programs PHP runs, so
//! ML-DSA-87 and ML-KEM-1024 stay byte-compatible with what PHP signs and verifies (no second implementation).
//!
//! The interpreter is `/opt/l8-py/bin/python` when it is executable, otherwise `python3` from `PATH`, with the app
//! directory as working directory; the request is written to the script's standard input as JSON, its standard output
//! is read as JSON. A program that cannot start, or whose output is not JSON, gives what PHP gets: nothing.

use std::path::Path;
use std::process::Stdio;

use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::phpjson;

/// `pqAccountsPython()`.
pub fn python() -> String {
    let opt = "/opt/l8-py/bin/python";
    let c = std::ffi::CString::new(opt).expect("no NUL");
    // SAFETY: access(2) on a NUL-terminated path.
    if unsafe { libc::access(c.as_ptr(), libc::X_OK) } == 0 && Path::new(opt).is_file() {
        opt.to_string()
    } else {
        "python3".to_string()
    }
}

/// Runs `python <app>/scripts/<script> <cmd>` with `stdin` written to it; `(stdout, exit code)`, or `None` when the
/// program could not be started (PHP's `proc_open` then gives empty output).
pub async fn run_raw(app: &Path, script: &str, cmd: &str, stdin: &[u8]) -> Option<(Vec<u8>, i32)> {
    let mut child = tokio::process::Command::new(python())
        .arg(app.join("scripts").join(script))
        .arg(cmd)
        .current_dir(app)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .ok()?;
    let mut input = child.stdin.take()?;
    let mut out = child.stdout.take()?;
    let mut err = child.stderr.take()?;
    let payload = stdin.to_vec();
    let writer = tokio::spawn(async move {
        let _ = input.write_all(&payload).await;
        drop(input);
    });
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let _ = tokio::join!(out.read_to_end(&mut stdout), err.read_to_end(&mut stderr));
    let _ = writer.await;
    let status = child.wait().await.ok()?;
    Some((stdout, status.code().unwrap_or(-1)))
}

/// `json_decode(trim($out), true)`.
fn decode_out(out: &[u8]) -> Option<Value> {
    phpjson::decode(super::env::php_trim_bytes(out)).ok().flatten()
}

/// `pqAccountsRunScript($script, $cmd, $stdin)`: the decoded answer when it is an array with a non-empty `ok`.
pub async fn run_script(app: &Path, script: &str, cmd: &str, stdin: &Value) -> Option<Value> {
    let input = phpjson::encode(stdin, phpjson::SLASHES);
    let (out, _) = run_raw(app, script, cmd, &input).await.unwrap_or_default();
    let d = decode_out(&out)?;
    (phpjson::is_array(&d) && !phpjson::empty(phpjson::get(&d, "ok"))).then_some(d)
}

/// `pqAccountsRun($cmd, $stdin)`: ML-DSA-87.
pub async fn mldsa(app: &Path, cmd: &str, stdin: &Value) -> Option<Value> {
    run_script(app, "mldsa87_access.py", cmd, stdin).await
}

/// `adminKeyVerifySignature($publicKeyB64, $message, $signatureB64)`: `json_encode` with PHP's default flags, and the
/// exit code must be 0.
pub async fn admin_verify(app: &Path, public_key_b64: &str, message: &str, signature_b64: &str) -> bool {
    let input = phpjson::encode(
        &serde_json::json!({"public_key_b64": public_key_b64, "challenge": message, "signature_b64": signature_b64}),
        phpjson::DEFAULT,
    );
    let Some((out, code)) = run_raw(app, "mldsa87_access.py", "verify-json", &input).await else { return false };
    let Some(r) = decode_out(&out) else { return false };
    code == 0 && phpjson::is_array(&r) && phpjson::get(&r, "ok") == Some(&Value::Bool(true))
}
