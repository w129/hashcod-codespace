//! Parity of the actions that use the platform's ML-DSA-87 key (a login with a service key, `recover`): both sides run
//! the same Python helper and talk to the same fake GoTrue. The signatures are random (a fresh nonce each time), so
//! the codes are checked by verifying them, and compared with their random parts replaced.

use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::super::super::platform_period::harness::*;
use super::super::fake::{shape, Call, Fake};
use super::super::{handle, PATH};
use crate::seal::Secret;

const SCRIPT: &str = "scripts/mldsa87_access.py";

fn python(cmd: &str, payload: &Value) -> Option<Value> {
    use std::io::Write;
    let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(SCRIPT);
    let mut child = std::process::Command::new("python3")
        .arg(script)
        .arg(cmd)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .ok()?;
    child.stdin.take()?.write_all(payload.to_string().as_bytes()).ok()?;
    let out = child.wait_with_output().ok()?;
    let v: Value = serde_json::from_slice(&out.stdout).ok()?;
    (v["ok"] == json!(true)).then_some(v)
}

/// A fresh key pair from the helper, or `None` when Python or its ML-DSA module is missing (the tests are skipped).
fn keypair() -> Option<(String, String)> {
    let v = python("keygen-json", &json!({}))?;
    Some((v["public_key_b64"].as_str()?.to_string(), v["secret_key_b64"].as_str()?.to_string()))
}

fn post(ip: &str, cookie: &str) -> Vec<(String, String)> {
    let mut v = browser(ip);
    v.push(("Origin".into(), format!("http://{HOST}")));
    v.push(("Content-Type".into(), "application/json".into()));
    v.push(("Cookie".into(), cookie.into()));
    v
}

/// The answer with its random parts replaced: the recovery code in the body, and in sealed cookies the clock readings
/// and the pending record's nonce, time and signature hash.
fn steady(r: &Resp, secret: &Secret) -> Resp {
    let mut r = masked(r, &["recoveryCode"]);
    r.headers = r
        .headers
        .iter()
        .map(|(n, v)| {
            if n != "set-cookie" {
                return (n.clone(), v.clone());
            }
            let (first, rest) = v.split_once("; ").map(|(a, b)| (a, format!("; {b}"))).unwrap_or((v.as_str(), String::new()));
            let Some((name, raw)) = first.split_once('=') else { return (n.clone(), v.clone()) };
            let Some(mut payload) = secret.open(&crate::core::url_decode(raw)) else { return (n.clone(), v.clone()) };
            for k in ["exp", "guestUntil", "until", "ca"] {
                if payload.get(k).is_some_and(Value::is_i64) {
                    payload[k] = json!(0);
                }
            }
            if payload.get("record").is_some() {
                for k in ["nonce", "sig_sha256"] {
                    payload["record"][k] = json!("<R>");
                }
                payload["record"]["issued"] = json!(0);
            }
            (n.clone(), format!("{name}={}{rest}", crate::core::auth::raw_url_encode(&secret.seal(&payload))))
        })
        .collect();
    r
}

#[allow(clippy::too_many_arguments)]
async fn both(pair: &Pair, fake: &Fake, case: &str, headers: &[(String, String)], body: &str, out: &mut Vec<String>, reset: &(dyn Fn() + Sync)) -> (Resp, Resp, Vec<Call>, Vec<Call>) {
    fake.take();
    reset();
    let php = pair.php("POST", PATH, &refs(headers), body.as_bytes()).await;
    let php_calls = fake.take();
    reset();
    let Some(rust) = pair.rust(handle, "POST", PATH, &refs(headers), body.as_bytes()).await else {
        out.push(format!("[{case}] Rust handed the request to PHP (PHP answered {} {})", php.status, String::from_utf8_lossy(&php.body)));
        return (php, Resp { status: 0, headers: vec![], body: vec![] }, php_calls, vec![]);
    };
    let rust_calls = fake.take();
    let masks = ["password"];
    let (p, r): (Vec<String>, Vec<String>) = (php_calls.iter().map(|c| shape(c, &masks)).collect(), rust_calls.iter().map(|c| shape(c, &masks)).collect());
    if p != r {
        out.push(format!("[{case}] service calls differ:\nPHP  {p:#?}\nRust {r:#?}"));
    }
    let secret = pair.secret();
    if let Err(e) = compare(&steady(&php, &secret), &steady(&rust, &secret), &secret) {
        out.push(format!("[{case}] {e}"));
    }
    (php, rust, php_calls, rust_calls)
}

/// GoTrue with one account: the password grant (any password but "bad-pass-1") and the admin API.
fn gotrue(fake: &Fake, user: Arc<Mutex<Value>>, fail: Arc<Mutex<Option<(String, u16)>>>) {
    fake.on(move |c| {
        if let Some((what, status)) = fail.lock().unwrap().clone() {
            if c.method == what {
                return (status, r#"{"msg":"failed"}"#.into());
            }
        }
        let account = format!("/auth/v1/admin/users/{UID}");
        match (c.method.as_str(), c.target.as_str()) {
            ("POST", "/auth/v1/token?grant_type=password") => match c.json()["password"].as_str() {
                Some("bad-pass-1") => (400, r#"{"error_code":"invalid_credentials"}"#.into()),
                _ => (200, json!({"access_token": "at", "user": user.lock().unwrap().clone()}).to_string()),
            },
            ("GET", p) if p == account => (200, user.lock().unwrap().to_string()),
            ("PUT", p) if p == account => {
                let mut u = user.lock().unwrap();
                u["app_metadata"] = c.json()["app_metadata"].clone();
                (200, u.to_string())
            }
            _ => (404, r#"{"msg":"not found"}"#.into()),
        }
    });
}

fn account(meta: Value) -> Value {
    let mut m = json!({"provider": "email", "providers": ["email"]});
    m.as_object_mut().unwrap().extend(meta.as_object().unwrap().clone());
    json!({"id": UID, "email": "ana@example.com", "created_at": "2026-01-02T03:04:05Z", "app_metadata": m})
}

fn code_verifies(pk: &str, code: &str, nonce: &str, issued: i64) -> bool {
    let sig = code.rsplit('.').next().unwrap_or("");
    python("verify-json", &json!({"public_key_b64": pk, "challenge": format!("hashcod|account-recovery|v1|{UID}|{nonce}|{issued}"), "signature_b64": sig})).is_some()
}

async fn pair_with_keys(pk: &str, sk: &str, admin: bool, fake: &Fake) -> Pair {
    let mut vars = vec![("HASHCOD_AUTH_SUPABASE_URL", fake.url.as_str()), ("HASHCOD_AUTH_SUPABASE_KEY", "anon-key"), ("HASHCOD_ACTION_MLDSA87_PUBLIC_KEY_B64", pk), ("HASHCOD_ACTION_MLDSA87_SECRET_KEY_B64", sk)];
    if admin {
        vars.push(("HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "service-key"));
    }
    let pair = Pair::new(&vars).await;
    let script = std::fs::read(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(SCRIPT)).unwrap();
    pair.put(SCRIPT, &script);
    pair
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_login_with_service_key() {
    let Some((pk, sk)) = keypair() else { eprintln!("ML-DSA-87 helper unavailable (python3 + pqcrypto): parity test skipped"); return };
    let Some(guard) = quiet_env().await else { return };
    let fake = Fake::start().await;
    let user = Arc::new(Mutex::new(account(json!({}))));
    let fail = Arc::new(Mutex::new(None));
    gotrue(&fake, user.clone(), fail.clone());
    let pair = pair_with_keys(&pk, &sk, true, &fake).await;
    let secret = pair.secret();
    let consent = consent_cookie(&secret, &policy_version());
    let mut out = Vec::new();
    let body = r#"{"action":"login","email":"ana@example.com","password":"good-pass-1"}"#;

    // An account without a recovery signature: the code is shown, the session waits for the confirmation.
    let u = user.clone();
    let reset_new = move || *u.lock().unwrap() = account(json!({}));
    let (php, rust, pc, rc) = both(&pair, &fake, "needs recovery", &post("10.35.0.1", &consent), body, &mut out, &reset_new).await;
    assert_eq!(rc.len(), 1, "only the password grant");
    assert_eq!(pc.len(), 1);
    for r in [&php, &rust] {
        let code = r.json()["recoveryCode"].as_str().unwrap().to_string();
        let pending = secret.open(&r.cookie("hashcod_auth_pending_v1").unwrap()).unwrap();
        let rec = &pending["record"];
        assert!(code_verifies(&pk, &code, rec["nonce"].as_str().unwrap(), rec["issued"].as_i64().unwrap()), "the code verifies");
        assert_eq!(pending["mode"], "session");
        assert!(r.cookie("hashcod_auth_v1").is_none());
    }

    // An account that kept its signature: the session starts, the policy acceptance and the sign-in are recorded.
    let u = user.clone();
    let kept = json!({"hashcod_recovery": {"v": 1, "nonce": "n", "issued": 1, "sig_sha256": "ab"}});
    let k2 = kept.clone();
    let reset_kept = move || *u.lock().unwrap() = account(k2.clone());
    let (_, rust, _, rc) = both(&pair, &fake, "kept", &post("10.35.0.2", &consent), body, &mut out, &reset_kept).await;
    assert_eq!(rc.iter().map(|c| c.method.as_str()).collect::<Vec<_>>(), ["POST", "GET", "PUT", "GET", "PUT"]);
    assert!(rust.cookie("hashcod_auth_v1").is_some());

    // Wrong password, and a key pair that would have to be generated (PHP's).
    both(&pair, &fake, "bad password", &post("10.35.0.3", &consent), r#"{"action":"login","email":"ana@example.com","password":"bad-pass-1"}"#, &mut out, &reset_kept).await;
    let (pc, rc) = pair.files("platform-session-alert");
    assert_eq!(pc.len(), rc.len());
    guard.finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_recover() {
    let Some((pk, sk)) = keypair() else { eprintln!("ML-DSA-87 helper unavailable (python3 + pqcrypto): parity test skipped"); return };
    let Some(guard) = quiet_env().await else { return };
    let fake = Fake::start().await;
    let (nonce, issued) = ("bm9uY2Vub25jZQ", 1_797_000_000i64);
    let sig = python("sign-json", &json!({"secret_key_b64": sk, "message": format!("hashcod|account-recovery|v1|{UID}|{nonce}|{issued}")})).unwrap()["signature_b64"].as_str().unwrap().to_string();
    let raw = crate::core::env::php_base64_decode_strict(sig.as_bytes()).unwrap();
    let sha: String = <sha2::Sha256 as sha2::Digest>::digest(&raw).iter().map(|b| format!("{b:02x}")).collect();
    let initial = account(json!({"hashcod_recovery": {"v": 1, "nonce": nonce, "issued": issued, "sig_sha256": sha}, "hashcod_epoch": 2}));
    let user = Arc::new(Mutex::new(initial.clone()));
    let fail = Arc::new(Mutex::new(None));
    gotrue(&fake, user.clone(), fail.clone());
    let pair = pair_with_keys(&pk, &sk, true, &fake).await;
    let secret = pair.secret();
    let consent = consent_cookie(&secret, &policy_version());
    let mut out = Vec::new();
    let u = user.clone();
    let init = initial.clone();
    let reset = move || *u.lock().unwrap() = init.clone();
    // The code as a person may paste it: wrapped, with spaces.
    let code = format!("HC-REC1.{UID}.{}\n {}", &sig[..100], &sig[100..]);
    let body = |code: &str, pw: &str| json!({"action": "recover", "code": code, "password": pw}).to_string();

    let (php, rust, _, rc) = both(&pair, &fake, "valid", &post("10.35.1.1", &consent), &body(&code, "new-pass-12"), &mut out, &reset).await;
    assert_eq!(rc.iter().map(|c| c.method.as_str()).collect::<Vec<_>>(), ["GET", "GET", "PUT"]);
    assert_eq!(rc[2].json()["password"], "new-pass-12");
    for r in [&php, &rust] {
        let pending = secret.open(&r.cookie("hashcod_auth_pending_v1").unwrap()).unwrap();
        assert_eq!((pending["mode"].as_str(), pending["email"].as_str()), (Some("rotate"), Some("")));
        let rec = &pending["record"];
        assert!(code_verifies(&pk, r.json()["recoveryCode"].as_str().unwrap(), rec["nonce"].as_str().unwrap(), rec["issued"].as_i64().unwrap()));
    }

    // A signature of another message (same length, so it parses), a code that does not parse, a short password.
    let other = python("sign-json", &json!({"secret_key_b64": sk, "message": "other"})).unwrap()["signature_b64"].as_str().unwrap().to_string();
    both(&pair, &fake, "other signature", &post("10.35.1.2", &consent), &body(&format!("HC-REC1.{UID}.{other}"), "new-pass-12"), &mut out, &reset).await;
    let u = user.clone();
    let wrong_sha = other_sha(&other);
    let reset_sha = move || {
        *u.lock().unwrap() = initial.clone();
        u.lock().unwrap()["app_metadata"]["hashcod_recovery"]["sig_sha256"] = json!(wrong_sha);
    };
    fn other_sha(sig: &str) -> String {
        let raw = crate::core::env::php_base64_decode_strict(sig.as_bytes()).unwrap();
        <sha2::Sha256 as sha2::Digest>::digest(&raw).iter().map(|b| format!("{b:02x}")).collect()
    }
    both(&pair, &fake, "hash matches, signature does not", &post("10.35.1.3", &consent), &body(&code, "new-pass-12"), &mut out, &reset_sha).await;
    both(&pair, &fake, "no code", &post("10.35.1.4", &consent), &body("HC-REC1.nope", "new-pass-12"), &mut out, &reset).await;
    both(&pair, &fake, "short password", &post("10.35.1.4", &consent), &body(&code, "short"), &mut out, &reset).await;
    *fail.lock().unwrap() = Some(("PUT".into(), 500));
    both(&pair, &fake, "write fails", &post("10.35.1.5", &consent), &body(&code, "new-pass-12"), &mut out, &reset).await;
    *fail.lock().unwrap() = Some(("GET".into(), 404));
    both(&pair, &fake, "account gone", &post("10.35.1.5", &consent), &body(&code, "new-pass-12"), &mut out, &reset).await;
    *fail.lock().unwrap() = None;
    // Five tries per account an hour (the 6-per-10-minutes limit per network comes first here).
    for n in 0..6 {
        both(&pair, &fake, &format!("account limit {n}"), &post(&format!("10.35.2.{n}"), &consent), &body(&code, "short"), &mut out, &reset).await;
    }
    for n in 0..6 {
        both(&pair, &fake, &format!("account limit b{n}"), &post(&format!("10.35.3.{n}"), &consent), &body(&format!("HC-REC1.{UID}.{other}"), "new-pass-12"), &mut out, &reset).await;
    }
    // Without the consent cookie.
    both(&pair, &fake, "no consent", &post("10.35.1.9", "x=1"), &body(&code, "new-pass-12"), &mut out, &reset).await;
    guard.finish(out);

    // Without a service key: recovery is not available.
    let Some(guard) = quiet_env().await else { return };
    let pair = pair_with_keys(&pk, &sk, false, &fake).await;
    let consent = consent_cookie(&pair.secret(), &policy_version());
    let mut out = Vec::new();
    both(&pair, &fake, "no service key", &post("10.35.4.1", &consent), &body(&code, "new-pass-12"), &mut out, &|| {}).await;
    guard.finish(out);
}
