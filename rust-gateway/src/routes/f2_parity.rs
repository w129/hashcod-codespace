//! Parity of routes/{admin_device,ccs_ipv6,intake}.rs with the real PHP app: the same requests through router.php
//! (`php -S`) and through Rust's pipeline (the route's prelude, then its handler), over two copies of the app with the
//! same settings and the same starting files (`platform_period::harness::Pair`).
//!
//! The admin routes need the client inside the admin network, which PHP reads from `RAILWAY_ENVIRONMENT_ID` and the
//! hop header: `parity_f2_routes` runs the `f2parity_` tests in a child process of this test binary with that variable
//! set (other test modules change the shared process environment). ML-DSA-87 needs Python's `pqcrypto` (the package
//! scripts/mldsa87_access.py imports): the tests that sign or generate keys are skipped without it.
//!
//! Each side keeps its own cookies and tokens (session ids, nonces and signatures are random), so a flow is run on
//! each side and the answers compared step by step, with those random values masked.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde_json::{json, Value};

use super::platform_period::harness::{compare, Pair, Resp};
use super::Fut;
use crate::core::admin_auth as aa;
use crate::core::{gates, Ctx, Step};
use crate::seal::Secret;
use crate::State;

const ENV_VARS: &[&str] = &[
    "RAILWAY_ENVIRONMENT_ID", "L8_REDIS_URL", "REDIS_URL", "L8_ABUSE_GATE", "HASHCOD_SECURITY_DIR", "HASHCOD_CACHE_DIR", "HASHCOD_SHARED_CLOUD_URL",
    "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_PUBLISHABLE_KEY", "DESKCOMM_CRM_URL",
    "L8_CORS_ORIGINS", "L8_TRUST_PROXY", "CF_TURNSTILE_SITE_KEY", "CF_TURNSTILE_SECRET_KEY", "HASHCOD_DESKTOP", "HASHCOD_DESKTOP_ADMIN_TOKEN", "HASHCOD_STATE_DATABASE_URL",
    "HASHCOD_SEAL_DATABASE_URL", "L8_GATE_TRACE", "L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY", "HASHCOD_REQUIRE_LOGIN",
    "L8_DATA_ENCRYPTION_KEY", "HASHCOD_VPN_GATE", "APP_ENV", "HASHCOD_PQC_ACTION_ENFORCE", "HASHCOD_ADMIN_DUAL", "HASHCOD_ADMIN_PUBKEY_B64",
    "HASHCOD_INTAKE_DIR", "CCS_IPV6_ROOT", "RENDER", "HASHCOD_SHARED_KV_URL", "HASHCOD_SEAL_DATA_DIR", "HASHCOD_SEAL_DB",
];

const HOST: &str = "hashcodcodespace.dev";
const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef";
const PEPPER: &str = "f2-test-pepper-0123456789abcdef0123456789";
const DATA_KEY: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

fn php_available() -> bool {
    Command::new("php").arg("-v").output().is_ok_and(|o| o.status.success())
}

/// A `PATH` whose `python3` imports `pqcrypto`, if one can be found (`F2_PQ_PYTHON_DIR`, then /tmp/pqvenv/bin).
fn pq_path() -> Option<String> {
    let path = std::env::var("PATH").unwrap_or_default();
    let ok = |p: &str| Command::new("python3").args(["-c", "import pqcrypto.sign.ml_dsa_87"]).env("PATH", p).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success());
    if ok(&path) {
        return Some(path);
    }
    for dir in [std::env::var("F2_PQ_PYTHON_DIR").unwrap_or_default(), "/tmp/pqvenv/bin".into()] {
        if !dir.is_empty() && Path::new(&dir).join("python3").exists() {
            let p = format!("{dir}:{path}");
            if ok(&p) {
                return Some(p);
            }
        }
    }
    None
}

#[test]
fn parity_f2_routes() {
    if !php_available() {
        eprintln!("php not on PATH: the parity tests of the admin entry, CCS IPv6 and intake routes are skipped");
        return;
    }
    let mut cmd = Command::new(std::env::current_exe().unwrap());
    cmd.args(["f2parity_", "--ignored", "--test-threads=1"]).env("F2_PARITY_CHILD", "1").env("RAILWAY_ENVIRONMENT_ID", "f2-test");
    for v in ENV_VARS.iter().filter(|v| **v != "RAILWAY_ENVIRONMENT_ID") {
        cmd.env_remove(v);
    }
    match pq_path() {
        Some(p) => {
            cmd.env("PATH", p).env("F2_PQ", "1");
        }
        None => eprintln!("python3 without pqcrypto: the ML-DSA-87 parts of the f2 parity tests are skipped"),
    }
    let out = cmd.output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "f2 parity tests failed:\n{text}");
    assert!(text.contains("test result: ok"), "{text}");
    eprintln!("{}", text.lines().filter(|l| l.contains("f2parity_") || l.contains("test result") || l.contains("skipped")).collect::<Vec<_>>().join("\n"));
}

fn in_child() -> bool {
    std::env::var("F2_PARITY_CHILD").is_ok()
}

fn pq() -> bool {
    std::env::var("F2_PQ").is_ok()
}

/// What `routes::answer` does with a request once its body is read.
fn piped<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let Some(route) = super::route_for(&ctx.path) else { return Step::Php };
        let prelude = if super::self_prelude(&ctx.path) { Step::Go(()) } else { gates::router_prelude(state, ctx).await };
        match prelude {
            Step::Go(()) => (route.handler)(state, ctx).await,
            Step::Halt(r) => Step::Halt(r),
            Step::Php => Step::Php,
        }
    })
}

fn link_scripts(pair: &Pair) {
    let scripts = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("scripts");
    for app in [&pair.php_app, &pair.rust_app] {
        let _ = std::os::unix::fs::symlink(&scripts, app.join("scripts"));
    }
}

async fn pair(extra: &[(&str, &str)]) -> Pair {
    let mut vars = vec![("RAILWAY_ENVIRONMENT_ID", "f2-test"), ("L8_AUTH_PEPPER", PEPPER), ("L8_DATA_ENCRYPTION_KEY", DATA_KEY)];
    vars.extend_from_slice(extra);
    let p = Pair::new(&vars).await;
    link_scripts(&p);
    for ip in [ADMIN_IP, "38.196.115.8", "8.8.4.4"] {
        seed_threat(&p, ip);
    }
    p
}

/// A cached reputation verdict for a public address (what PHP's threat lookup leaves), on both sides.
fn seed_threat(pair: &Pair, ip: &str) {
    let hash = aa::sha256_hex(format!("threat_ip_{ip}").as_bytes());
    let rel = format!("data_storage/security/threat_cache/{}/{}/ip_{}.json", &hash[0..2], &hash[2..4], &hash[4..32]);
    let body = json!({"ip": ip, "score": 0, "status": "ALLOW", "source": "f2-test", "expires_at": crate::core::auth::now() + 86400});
    pair.put(&rel, body.to_string().as_bytes());
}

/// The constancias database PHP creates (`constanciaDb()`), with one ledger row, copied to both sides.
fn constancia_db(pair: &Pair) {
    std::fs::write(
        pair.php_app.join("__f2_db.php"),
        "<?php require __DIR__ . '/constancia-lib.php'; $pdo = constanciaDb(); $pdo->exec(\"INSERT INTO ledger (entry_json, prev_hash, entry_hash, created_at) VALUES ('{}', '0', 'h', 1)\"); echo 'ok';",
    )
    .unwrap();
    let out = Command::new("php").arg("__f2_db.php").current_dir(&pair.php_app).env_clear().env("PATH", std::env::var("PATH").unwrap_or_default()).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&out.stdout), "ok", "{}", String::from_utf8_lossy(&out.stderr));
    copy_dir(&pair.php_app.join("data_storage/constancia"), &pair.rust_app.join("data_storage/constancia"));
}

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            copy_dir(&p, &to.join(e.file_name()));
        } else {
            std::fs::copy(&p, to.join(e.file_name())).unwrap();
        }
    }
}

/* ---------------------------------------------------------------- one side of a flow ---------------------------------------------------------------- */

#[derive(Clone, Copy, PartialEq)]
enum Side {
    Php,
    Rust,
}

struct Client<'a> {
    pair: &'a Pair,
    side: Side,
    cookies: Vec<(String, String)>,
    base: Vec<(String, String)>,
}

impl<'a> Client<'a> {
    fn new(pair: &'a Pair, side: Side, base: &[(&str, &str)]) -> Self {
        Client { pair, side, cookies: Vec::new(), base: base.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect() }
    }

    fn cookie_header(&self) -> Option<String> {
        (!self.cookies.is_empty()).then(|| self.cookies.iter().map(|(n, v)| format!("{n}={v}")).collect::<Vec<_>>().join("; "))
    }

    async fn send(&mut self, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8]) -> Resp {
        let mut headers: Vec<(String, String)> = self.base.clone();
        headers.extend(extra.iter().map(|(a, b)| (a.to_string(), b.to_string())));
        if let Some(c) = self.cookie_header() {
            headers.push(("Cookie".into(), c));
        }
        let refs: Vec<(&str, &str)> = headers.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let r = match self.side {
            Side::Php => self.pair.php(method, target, &refs, body).await,
            Side::Rust => match self.pair.rust(piped, method, target, &refs, body).await {
                Some(r) => r,
                None => Resp { status: 0, headers: vec![("x-f2".into(), "handed to PHP".into())], body: Vec::new() },
            },
        };
        for (n, v) in &r.headers {
            if n != "set-cookie" {
                continue;
            }
            let first = v.split(';').next().unwrap_or("");
            let Some((name, value)) = first.split_once('=') else { continue };
            self.cookies.retain(|(n, _)| n != name);
            if value != "deleted" {
                self.cookies.push((name.to_string(), value.to_string()));
            }
        }
        r
    }
}

/// Masks the random parts of an answer: values of the given JSON keys (anywhere), and the values of the admin cookies.
fn mask(r: &Resp, keys: &[&str]) -> Resp {
    fn walk(v: &mut Value, keys: &[&str]) {
        match v {
            Value::Object(m) => {
                for (k, x) in m.iter_mut() {
                    if keys.contains(&k.as_str()) && !x.is_null() {
                        *x = json!("<MASK>");
                    } else {
                        walk(x, keys);
                    }
                }
            }
            Value::Array(a) => a.iter_mut().for_each(|x| walk(x, keys)),
            _ => {}
        }
    }
    let body = match serde_json::from_slice::<Value>(&r.body) {
        Ok(mut v) => {
            walk(&mut v, keys);
            // compact like PHP (the shapes are compared by `compare`)
            crate::core::phpjson::encode(&v, crate::core::phpjson::UNICODE_SLASHES)
        }
        Err(_) => r.body.clone(),
    };
    let headers = r
        .headers
        .iter()
        .map(|(n, v)| {
            if n == "set-cookie" {
                let (first, rest) = v.split_once(';').map(|(a, b)| (a.to_string(), format!(";{b}"))).unwrap_or((v.clone(), String::new()));
                if let Some((name, value)) = first.split_once('=') {
                    if name.starts_with("__Host-hashcod_admin") && value != "deleted" {
                        return (n.clone(), format!("{name}=<MASK>{rest}"));
                    }
                }
            }
            (n.clone(), v.clone())
        })
        .collect();
    Resp { status: r.status, headers, body }
}

/// Runs `flow` on both sides and compares each step's answers (masked).
async fn both_flows<F>(pair: &Pair, name: &str, base: &[(&str, &str)], keys: &[&str], out: &mut Vec<String>, flow: F)
where
    F: for<'c> Fn(&'c mut Client<'_>) -> std::pin::Pin<Box<dyn std::future::Future<Output = Vec<(String, Resp)>> + 'c>>,
{
    let mut php = Client::new(pair, Side::Php, base);
    let p = flow(&mut php).await;
    let mut rust = Client::new(pair, Side::Rust, base);
    let r = flow(&mut rust).await;
    assert_eq!(p.len(), r.len());
    for ((label, a), (_, b)) in p.iter().zip(r.iter()) {
        if b.status == 0 {
            out.push(format!("[{name} / {label}] Rust handed the request to PHP (PHP answered {} {})", a.status, a.text_lossy()));
            continue;
        }
        if let Err(e) = compare(&mask(a, keys), &mask(b, keys), &Secret::from_value(KEY)) {
            out.push(format!("[{name} / {label}] {e}"));
        }
    }
}

trait Lossy {
    fn text_lossy(&self) -> String;
}
impl Lossy for Resp {
    fn text_lossy(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}

fn finish(out: Vec<String>) {
    assert!(out.is_empty(), "PHP and Rust differ:\n{}", out.join("\n\n"));
}

/* ---------------------------------------------------------------- helpers: keys, tickets, cookies ---------------------------------------------------------------- */

fn mldsa(cmd: &str, input: &Value) -> Value {
    use std::io::Write;
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("scripts/mldsa87_access.py");
    let mut child = Command::new("python3").arg(script).arg(cmd).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    child.stdin.take().unwrap().write_all(input.to_string().as_bytes()).unwrap();
    let out = child.wait_with_output().unwrap();
    serde_json::from_slice(&out.stdout).unwrap()
}

/// A ticket exactly as `adminIssueTicket` writes one (the test plays the server that issued it).
fn ticket(ip: &str, via: &str, exp: i64) -> String {
    let key = aa::hmac_raw(PEPPER.as_bytes(), b"hashcod|admin-codekey-ticket|v1");
    let payload = json!({"v": 1, "ip": ip, "net": aa::NETWORK, "cred": aa::credential_digest(), "via": via, "exp": exp, "nonce": "000000000000000000000000"});
    let encoded = aa::b64url(aa::json_slashes(&payload).as_bytes());
    format!("{encoded}.{}", aa::hmac_hex(&key, encoded.as_bytes()))
}

const ADMIN_IP: &str = "38.196.115.7";

fn admin_base() -> Vec<(&'static str, &'static str)> {
    vec![("Host", HOST), ("Origin", "https://hashcodcodespace.dev"), ("X-L8-Railway-Real-IP", ADMIN_IP), ("Content-Type", "application/json")]
}

/// A P-256 passkey the tests hold: registration and assertions as a browser's authenticator builds them.
struct Authenticator {
    key: ring::signature::EcdsaKeyPair,
    id: Vec<u8>,
    counter: u32,
}

impl Authenticator {
    fn new() -> Self {
        let rng = ring::rand::SystemRandom::new();
        let pkcs8 = ring::signature::EcdsaKeyPair::generate_pkcs8(&ring::signature::ECDSA_P256_SHA256_ASN1_SIGNING, &rng).unwrap();
        let key = ring::signature::EcdsaKeyPair::from_pkcs8(&ring::signature::ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8.as_ref(), &rng).unwrap();
        Authenticator { key, id: (0u8..20).collect(), counter: 0 }
    }

    fn rp_hash() -> Vec<u8> {
        use sha2::Digest;
        sha2::Sha256::digest(HOST.as_bytes()).to_vec()
    }

    fn client_data(kind: &str, challenge: &str) -> Vec<u8> {
        format!(r#"{{"type":"{kind}","challenge":"{challenge}","origin":"https://hashcodcodespace.dev","crossOrigin":false}}"#).into_bytes()
    }

    fn register(&self, challenge: &str) -> (String, String) {
        use ring::signature::KeyPair;
        let public = self.key.public_key().as_ref();
        let (x, y) = (&public[1..33], &public[33..65]);
        let mut cose = vec![0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];
        cose.extend_from_slice(x);
        cose.extend_from_slice(&[0x22, 0x58, 0x20]);
        cose.extend_from_slice(y);
        let mut auth = Self::rp_hash();
        auth.push(0x45);
        auth.extend_from_slice(&0u32.to_be_bytes());
        auth.extend_from_slice(&[0u8; 16]);
        auth.extend_from_slice(&(self.id.len() as u16).to_be_bytes());
        auth.extend_from_slice(&self.id);
        auth.extend_from_slice(&cose);
        let mut att = vec![0xa3, 0x63, b'f', b'm', b't', 0x64, b'n', b'o', b'n', b'e', 0x67];
        att.extend_from_slice(b"attStmt");
        att.push(0xa0);
        att.extend_from_slice(&[0x68]);
        att.extend_from_slice(b"authData");
        att.push(0x59);
        att.extend_from_slice(&(auth.len() as u16).to_be_bytes());
        att.extend_from_slice(&auth);
        (aa::b64url(&Self::client_data("webauthn.create", challenge)), aa::b64url(&att))
    }

    fn assert(&mut self, challenge: &str) -> Value {
        use sha2::Digest;
        self.counter += 1;
        let mut auth = Self::rp_hash();
        auth.push(0x05);
        auth.extend_from_slice(&self.counter.to_be_bytes());
        let cd = Self::client_data("webauthn.get", challenge);
        let mut signed = auth.clone();
        signed.extend_from_slice(&sha2::Sha256::digest(&cd));
        let sig = self.key.sign(&ring::rand::SystemRandom::new(), &signed).unwrap();
        json!({"id": aa::b64url(&self.id), "clientDataJSON": aa::b64url(&cd), "authenticatorData": aa::b64url(&auth), "signature": aa::b64url(sig.as_ref())})
    }
}

fn body_json(r: &Resp) -> Value {
    serde_json::from_slice(&r.body).unwrap_or(Value::Null)
}

/* ---------------------------------------------------------------- the tests ---------------------------------------------------------------- */

const MASKED: &[&str] = &["token", "challenge", "message", "actionToken", "hash", "head", "seq", "at", "createdAt", "lastUsedAt", "grantedUntil", "admin", "brokenAt"];

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn f2parity_admin_device_gates() {
    assert!(in_child());
    let pair = pair(&[]).await;
    constancia_db(&pair);
    let mut out = Vec::new();
    let outside = [("Host", HOST), ("Origin", "https://hashcodcodespace.dev"), ("X-L8-Railway-Real-IP", "8.8.4.4"), ("Content-Type", "application/json")];
    for path in ["key-challenge", "passkeys", "audit", "verify", "authorize", "logout", "challenge", "action"] {
        let target = format!("/api/admin-device/{path}");
        pair.both(piped, &format!("outside {path}"), "POST", &target, &outside, b"{}", &mut out).await;
        pair.both(piped, &format!("other origin {path}"), "POST", &target, &[("Host", HOST), ("Origin", "https://evil.example"), ("X-L8-Railway-Real-IP", ADMIN_IP)], b"{}", &mut out).await;
        pair.both(piped, &format!("GET {path}"), "GET", &target, &admin_base(), b"", &mut out).await;
        pair.both(piped, &format!("OPTIONS {path}"), "OPTIONS", &target, &admin_base(), b"", &mut out).await;
        pair.both(piped, &format!("no host {path}"), "POST", &target, &[("Origin", "https://hashcodcodespace.dev")], b"{}", &mut out).await;
    }
    finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn f2parity_admin_device_key_and_passkeys() {
    assert!(in_child());
    if !pq() {
        eprintln!("skipped: no pqcrypto");
        return;
    }
    let keys = mldsa("keygen-json", &json!({}));
    let pk = keys["public_key_b64"].as_str().unwrap().to_string();
    let sk = keys["secret_key_b64"].as_str().unwrap().to_string();
    let pair = pair(&[("HASHCOD_ADMIN_PUBKEY_B64", &pk)]).await;
    constancia_db(&pair);
    let mut out = Vec::new();
    let base = admin_base();
    let sk2 = sk.clone();
    both_flows(&pair, "key entry, then passkeys", &base, MASKED, &mut out, move |c| {
        let sk = sk2.clone();
        Box::pin(async move {
            let mut steps = Vec::new();
            let mut auth = Authenticator::new();
            steps.push(("passkeys without a session".to_string(), c.send("POST", "/api/admin-device/passkeys", &[], b"{}").await));
            steps.push(("passkey-challenge before the key".to_string(), c.send("POST", "/api/admin-device/passkey-challenge", &[], b"{}").await));
            steps.push(("key with a bad token".to_string(), c.send("POST", "/api/admin-device/key", &[], br#"{"token":"x.y","signature":"AAAA"}"#).await));
            // the key entry needs one second between attempts in a session
            tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
            let ch = c.send("POST", "/api/admin-device/key-challenge", &[], b"{}").await;
            let chj = body_json(&ch);
            steps.push(("key-challenge".to_string(), ch));
            let sig = mldsa("sign-json", &json!({"secret_key_b64": sk, "message": chj["message"]}));
            let body = json!({"token": chj["token"], "signature": sig["signature_b64"]}).to_string();
            steps.push(("key".to_string(), c.send("POST", "/api/admin-device/key", &[], body.as_bytes()).await));
            steps.push(("key replayed".to_string(), c.send("POST", "/api/admin-device/key", &[], body.as_bytes()).await));
            steps.push(("authorize".to_string(), c.send("POST", "/api/admin-device/authorize", &[], b"{}").await));
            steps.push(("passkeys".to_string(), c.send("POST", "/api/admin-device/passkeys", &[], b"{}").await));
            steps.push(("audit".to_string(), c.send("POST", "/api/admin-device/audit", &[], b"{}").await));
            steps.push(("action-challenge, not armed".to_string(), c.send("POST", "/api/admin-device/action-challenge", &[], b"{}").await));
            let opts = c.send("POST", "/api/admin-device/passkey-register-options", &[], b"{}").await;
            let oj = body_json(&opts);
            steps.push(("register options".to_string(), opts));
            let (cd, att) = auth.register(oj["challenge"].as_str().unwrap_or(""));
            let reg = json!({"token": oj["token"], "clientDataJSON": cd, "attestationObject": att, "label": "Llave «uno» ñ"}).to_string();
            steps.push(("register".to_string(), c.send("POST", "/api/admin-device/passkey-register", &[], reg.as_bytes()).await));
            steps.push(("register replayed".to_string(), c.send("POST", "/api/admin-device/passkey-register", &[], reg.as_bytes()).await));
            steps.push(("passkeys after reenter".to_string(), c.send("POST", "/api/admin-device/passkeys", &[], b"{}").await));
            // dual entry: key, then the passkey
            tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
            let ch = c.send("POST", "/api/admin-device/key-challenge", &[], b"{}").await;
            let chj = body_json(&ch);
            let sig = mldsa("sign-json", &json!({"secret_key_b64": sk, "message": chj["message"]}));
            steps.push(("key, armed".to_string(), c.send("POST", "/api/admin-device/key", &[], json!({"token": chj["token"], "signature": sig["signature_b64"]}).to_string().as_bytes()).await));
            let pc = c.send("POST", "/api/admin-device/passkey-challenge", &[], b"{}").await;
            let pcj = body_json(&pc);
            steps.push(("passkey-challenge".to_string(), pc));
            let mut a = auth.assert(pcj["challenge"].as_str().unwrap_or(""));
            a["token"] = pcj["token"].clone();
            steps.push(("passkey".to_string(), c.send("POST", "/api/admin-device/passkey", &[], a.to_string().as_bytes()).await));
            steps.push(("passkey replayed".to_string(), c.send("POST", "/api/admin-device/passkey", &[], a.to_string().as_bytes()).await));
            steps.push(("passkeys, dual".to_string(), c.send("POST", "/api/admin-device/passkeys", &[], b"{}").await));
            let ac = c.send("POST", "/api/admin-device/action-challenge", &[], br#"{"action":"passkey-remove","target":"AAECAwQFBgcICQoLDA0ODxAREhM"}"#).await;
            let acj = body_json(&ac);
            steps.push(("action-challenge".to_string(), ac));
            steps.push(("action-challenge invalid".to_string(), c.send("POST", "/api/admin-device/action-challenge", &[], br#"{"action":"nope","target":"x"}"#).await));
            let mut a = auth.assert(acj["challenge"].as_str().unwrap_or(""));
            a["token"] = acj["token"].clone();
            let act = c.send("POST", "/api/admin-device/action", &[], a.to_string().as_bytes()).await;
            let token = body_json(&act)["actionToken"].as_str().unwrap_or("").to_string();
            steps.push(("action".to_string(), act));
            steps.push(("passkey-remove without proof".to_string(), c.send("POST", "/api/admin-device/passkey-remove", &[], br#"{"id":"AAECAwQFBgcICQoLDA0ODxAREhM"}"#).await));
            steps.push(("audit after".to_string(), c.send("POST", "/api/admin-device/audit", &[], b"{}").await));
            steps.push(("passkey-remove".to_string(), c.send("POST", "/api/admin-device/passkey-remove", &[("X-Hashcod-Admin-Action", &token)], br#"{"id":"AAECAwQFBgcICQoLDA0ODxAREhM"}"#).await));
            steps.push(("logout (period guard)".to_string(), c.send("POST", "/api/admin-device/logout", &[], b"{}").await));
            steps.push(("challenge (period guard)".to_string(), c.send("POST", "/api/admin-device/challenge", &[], b"{}").await));
            steps
        })
    })
    .await;
    // The stores both sides left behind: same passkeys and the same chain of events.
    let dump = |app: &PathBuf| {
        let c = rusqlite::Connection::open(app.join("data_storage/constancia/constancias.sqlite")).unwrap();
        let mut st = c.prepare("SELECT seq, event, data FROM admin_audit ORDER BY seq").unwrap();
        let rows: Vec<(i64, String, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().flatten().collect();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM admin_passkeys", [], |r| r.get(0)).unwrap();
        (rows, n)
    };
    assert_eq!(dump(&pair.php_app), dump(&pair.rust_app), "audit chain and passkeys");
    let dual = |app: &PathBuf| std::fs::read_to_string(app.join("data_storage/security/admin-dual.json")).unwrap_or_default().split(',').next().unwrap_or("").to_string();
    assert_eq!(dual(&pair.php_app), dual(&pair.rust_app));
    finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn f2parity_admin_device_codekey_and_session() {
    assert!(in_child());
    let pair = pair(&[]).await;
    constancia_db(&pair);
    let mut out = Vec::new();
    let base = admin_base();
    // A session whose entries are what an earlier CodeKey entry left: still authorized (no passkey enrolled).
    let until = crate::core::auth::now() + 3600;
    let sess = format!("admin_until|i:{until};admin_via|s:7:\"codekey\";admin_ip|s:12:\"{ADMIN_IP}\";admin_network|s:15:\"{}\";admin_credential|s:64:\"{}\";", aa::NETWORK, aa::credential_digest());
    pair.put("data_storage/admin-sessions/sess_0123456789abcdef0123456789abcdef", sess.as_bytes());
    both_flows(&pair, "session", &base, MASKED, &mut out, |c| {
        Box::pin(async move {
            let mut steps = Vec::new();
            c.cookies.push(("__Host-hashcod_admin".into(), "0123456789abcdef0123456789abcdef".into()));
            steps.push(("passkeys via session".to_string(), c.send("POST", "/api/admin-device/passkeys", &[], b"{}").await));
            steps.push(("register options via codekey session".to_string(), c.send("POST", "/api/admin-device/passkey-register-options", &[], b"{}").await));
            steps.push(("key without a configured key".to_string(), c.send("POST", "/api/admin-device/key", &[], b"{}").await));
            steps.push(("verify (period guard)".to_string(), c.send("POST", "/api/admin-device/verify", &[], br#"{"filename":"x.ipynb","notebook":"{}"}"#).await));
            c.cookies.clear();
            c.cookies.push(("__Host-hashcod_admin".into(), "unknown-id".into()));
            steps.push(("passkeys, unknown session id".to_string(), c.send("POST", "/api/admin-device/passkeys", &[], b"{}").await));
            steps.push(("audit, new session".to_string(), c.send("POST", "/api/admin-device/audit", &[], b"{}").await));
            c.cookies.clear();
            c.cookies.push(("__Host-hashcod_admin_ticket".into(), ticket(ADMIN_IP, "key", crate::core::auth::now() + 600)));
            steps.push(("passkeys via ticket".to_string(), c.send("POST", "/api/admin-device/passkeys", &[], b"{}").await));
            c.cookies.clear();
            c.cookies.push(("__Host-hashcod_admin_ticket".into(), ticket("38.196.115.8", "key", crate::core::auth::now() + 600)));
            steps.push(("ticket of another address".to_string(), c.send("POST", "/api/admin-device/passkeys", &[], b"{}").await));
            steps
        })
    })
    .await;
    finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn f2parity_ccs_ipv6() {
    assert!(in_child());
    let pair = pair(&[]).await;
    constancia_db(&pair);
    let index = json!([
        {"ipv6": "2001:db8::10", "dir": "2001_db8__10", "hash": "abc123", "repo": "w129/demo", "subject": "Primer <commit> & \"todo\""},
        {"ipv6": "2001:DB8:0:0::20", "dir": "2001_db8__20", "repo": "", "subject": "otro"},
        {"ipv6": "nope", "dir": "x"},
        {"dir": "missing-ip"}
    ]);
    pair.put("data_storage/ccs-ipv6/pages/index.json", index.to_string().as_bytes());
    pair.put("data_storage/ccs-ipv6/pages/2001_db8__10/page.html", b"<html>commit</html>");
    pair.put("data_storage/ccs-ipv6/pages/2001_db8__10/commit.json", br#"{"a":1}"#);
    pair.put("data_storage/ccs-ipv6/pages/2001_db8__10/commit.coffee", b"x = 1\n");
    std::fs::create_dir_all(pair.php_app.join("data_storage/ccs-ipv6/pages/2001_db8__20")).unwrap();
    std::fs::create_dir_all(pair.rust_app.join("data_storage/ccs-ipv6/pages/2001_db8__20")).unwrap();
    let mut out = Vec::new();
    let t = ticket(ADMIN_IP, "codekey", crate::core::auth::now() + 600);
    let cookie = format!("__Host-hashcod_admin_ticket={t}");
    let admin: Vec<(&str, &str)> = vec![("Host", HOST), ("X-L8-Railway-Real-IP", ADMIN_IP), ("Cookie", &cookie)];
    let outside_html = [("Host", HOST), ("X-L8-Railway-Real-IP", "8.8.4.4"), ("Accept", "text/html")];
    let outside_json = [("Host", HOST), ("X-L8-Railway-Real-IP", "8.8.4.4"), ("Accept", "application/json")];
    for target in ["/ipv6", "/ipv6/", "/ipv6/2001:db8::10", "/ipv6/2001:db8::10/commit.json"] {
        pair.both(piped, &format!("outside html {target}"), "GET", target, &outside_html, b"", &mut out).await;
        pair.both(piped, &format!("outside json {target}"), "GET", target, &outside_json, b"", &mut out).await;
        pair.both(piped, &format!("no accept {target}"), "GET", target, &[("Host", HOST)], b"", &mut out).await;
    }
    pair.both(piped, "OPTIONS", "OPTIONS", "/ipv6/x", &outside_json, b"", &mut out).await;
    for target in [
        "/ipv6", "/ipv6/", "/ipv6/2001:db8::10", "/ipv6/2001:DB8:0::10/index.html", "/ipv6/2001:db8::10/commit.json", "/ipv6/2001:db8::10/api/commit",
        "/ipv6/2001:db8::10/commit.coffee", "/ipv6/2001:db8::10/commit.yaml", "/ipv6/2001:db8::10/favicon.svg", "/ipv6/2001:db8::10/other", "/ipv6/2001:db8::20",
        "/ipv6/2001:db8::99", "/ipv6/not-an-address", "/ipv6/2001:db8::10/api/transfers",
    ] {
        pair.both(piped, &format!("admin {target}"), "GET", target, &admin, b"", &mut out).await;
    }
    pair.both(piped, "HEAD page", "HEAD", "/ipv6/2001:db8::10", &admin, b"", &mut out).await;
    let post = [("Host", HOST), ("X-L8-Railway-Real-IP", ADMIN_IP), ("Cookie", cookie.as_str()), ("Content-Type", "application/json")];
    for (case, body) in [
        ("bad block", &br#"{"block_id":"x","card":{}}"#[..]),
        ("no card", br#"{"block_id":"coffee"}"#),
        ("not json", b"nope"),
        ("coffee", br#"{"block_id":"coffee","card":{"t":"caf\u00e9 / 1","n":1.5,"l":[1,2]}}"#),
        ("mcsi", br#"{"block_id":"mcsi","card":{"0":"a","1":"b"}}"#),
    ] {
        pair.both(piped, &format!("transfers {case}"), "POST", "/ipv6/2001:db8::10/api/transfers", &post, body, &mut out).await;
    }
    pair.both(piped, "transfers after", "GET", "/ipv6/2001:db8::10/api/transfers", &admin, b"", &mut out).await;
    pair.both(piped, "transfers PUT", "PUT", "/ipv6/2001:db8::10/api/transfers", &post, b"{}", &mut out).await;
    let (p, r) = (std::fs::read(pair.php_app.join("data_storage/ccs-ipv6/pages/2001_db8__10/transfers.json")).unwrap(), std::fs::read(pair.rust_app.join("data_storage/ccs-ipv6/pages/2001_db8__10/transfers.json")).unwrap());
    assert_eq!(String::from_utf8_lossy(&p), String::from_utf8_lossy(&r), "transfers.json");
    // inside the network without a ticket: the admin session is started and the visitor sent to the admin page
    both_flows(&pair, "no ticket", &[("Host", HOST), ("X-L8-Railway-Real-IP", ADMIN_IP)], MASKED, &mut out, |c| {
        Box::pin(async move { vec![("index".to_string(), c.send("GET", "/ipv6", &[], b"").await), ("json".to_string(), c.send("GET", "/ipv6/2001:db8::10", &[("Accept", "application/json")], b"").await)] })
    })
    .await;
    finish(out);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn f2parity_ipv6_normal_forms() {
    assert!(in_child());
    // ccsNormalizeIpv6 in PHP against the Rust normal form, for the addresses Rust answers.
    let cases = ["2001:db8::1", "2001:DB8:0:0:0:0:0:1", "::1", "::", "1:2:3:4:5:6:7::", "::2:3:4:5:6:7:8", "fe80::1:0:0:1", "1:0:0:2:0:0:0:3", "0:0:1::", "1::", "abcd:ef01::ffff:0:1", "::ffff:102:304", "1:2:3:4:5:6:7:8:9", "1::2::3", ":1::2", "12345::"];
    let php = cases.iter().map(|c| format!("'{c}'")).collect::<Vec<_>>().join(",");
    let code = format!("foreach ([{php}] as $a) {{ $a = strtolower(trim($a)); $ok = filter_var($a, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false; echo $ok ? strtolower(inet_ntop(inet_pton($a))) : '-', \"\\n\"; }}");
    let out = Command::new("php").args(["-r", &code]).output().unwrap();
    let lines: Vec<String> = String::from_utf8_lossy(&out.stdout).lines().map(str::to_string).collect();
    for (c, expect) in cases.iter().zip(lines) {
        if let Ok(v) = super::ccs_ipv6::normalize_for_tests(c) {
            assert_eq!(v.unwrap_or_else(|| "-".into()), expect, "{c}");
        }
    }
}

/* ---------------------------------------------------------------- intake ---------------------------------------------------------------- */

fn multipart(envelope: &str, files: &[&[u8]]) -> (String, Vec<u8>) {
    let b = "----f2boundary7MA4YWxkTrZu0gW";
    let mut body = format!("--{b}\r\nContent-Disposition: form-data; name=\"envelope\"\r\n\r\n{envelope}\r\n").into_bytes();
    for (i, f) in files.iter().enumerate() {
        body.extend_from_slice(format!("--{b}\r\nContent-Disposition: form-data; name=\"files[]\"; filename=\"f{i}.bin\"\r\nContent-Type: application/octet-stream\r\n\r\n").as_bytes());
        body.extend_from_slice(f);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{b}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={b}"), body)
}

fn b64(raw: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(raw)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn f2parity_intake() {
    assert!(in_child());
    if !pq() {
        eprintln!("skipped: no pqcrypto");
        return;
    }
    let pair = pair(&[("CF_TURNSTILE_SITE_KEY", "site-key"), ("CF_TURNSTILE_SECRET_KEY", "secret-key")]).await;
    let mut out = Vec::new();
    let h = [("Host", "example.com"), ("X-Forwarded-For", "10.9.0.1"), ("Sec-Fetch-Site", "same-origin")];
    // The first GET generates the signing key on each side: compare the shape, then give both sides the same keys.
    let p = pair.php("GET", "/api/intake", &h, b"").await;
    let r = pair.rust(piped, "GET", "/api/intake", &h, b"").await.expect("Rust answers GET /api/intake");
    if let Err(e) = compare(&mask(&p, &["publicKey", "fingerprint"]), &mask(&r, &["publicKey", "fingerprint"]), &Secret::from_value(KEY)) {
        out.push(format!("[first GET] {e}"));
    }
    let keys = std::fs::read(pair.php_app.join("data_storage/intake/keys")).unwrap();
    pair.put("data_storage/intake/keys", &keys);
    pair.both(piped, "GET, closed", "GET", "/api/intake", &h, b"", &mut out).await;
    pair.both(piped, "PUT", "PUT", "/api/intake", &h, b"", &mut out).await;
    pair.both(piped, "HEAD", "HEAD", "/api/intake", &h, b"", &mut out).await;
    let admin_pk = b64(&[7u8; 1568]);
    let admin_fp = crate::core::intake::fp(&[7u8; 1568]);
    pair.put("data_storage/intake/adminkey", json!({"publicKey": admin_pk, "fingerprint": admin_fp, "createdAt": "2026-12-01T00:00:00+00:00", "previous": []}).to_string().as_bytes());
    pair.both(piped, "GET, open", "GET", "/api/intake", &h, b"", &mut out).await;

    let env = |extra: Value| {
        let mut e = json!({"v": 2, "eid": "abcdefghijklmnopqrstuv", "avatar": "gafas", "adminKeySha3": admin_fp, "kemCiphertext": b64(&[1u8; 1568]),
            "personal": {"nonce": b64(&[2u8; 12]), "ct": b64(&[3u8; 40])}, "files": [{"nonce": b64(&[4u8; 12])}], "turnstileToken": "1x00000000000000000000AA"});
        if let (Value::Object(m), Value::Object(x)) = (&mut e, extra) {
            for (k, v) in x {
                m.insert(k, v);
            }
        }
        e.to_string()
    };
    let file = vec![9u8; 64];
    let cases: Vec<(&str, String, Vec<&[u8]>)> = vec![
        ("no envelope v", json!({"v": 1}).to_string(), vec![&file[..]]),
        ("turnstile refused", env(json!({"turnstileToken": "2x00000000000000000000AB"})), vec![&file]),
        ("turnstile missing", env(json!({"turnstileToken": ""})), vec![&file]),
        ("admin key changed", env(json!({"adminKeySha3": "x"})), vec![&file]),
        ("bad eid", env(json!({"eid": "short"})), vec![&file]),
    ];
    for (i, (case, e, files)) in cases.iter().enumerate() {
        let ip = format!("10.9.1.{i}");
        let hh = [("Host", "example.com"), ("X-Forwarded-For", ip.as_str()), ("Sec-Fetch-Site", "same-origin")];
        let (ct, body) = multipart(e, files);
        let mut hh = hh.to_vec();
        hh.push(("Content-Type", &ct));
        pair.both(piped, case, "POST", "/api/intake", &hh, &body, &mut out).await;
    }
    let cases2: Vec<(&str, String, Vec<&[u8]>)> = vec![
        ("no files", env(json!({})), vec![]),
        ("file too small", env(json!({})), vec![&b"short"[..]]),
        ("bad kem", env(json!({"kemCiphertext": "AAAA"})), vec![&file]),
        ("personal not an object", env(json!({"personal": "x"})), vec![&file]),
        ("two files, one nonce", env(json!({})), vec![&file, &file]),
    ];
    for (i, (case, e, files)) in cases2.iter().enumerate() {
        let ip = format!("10.9.2.{i}");
        let (ct, body) = multipart(e, files);
        let hh = [("Host", "example.com"), ("X-Forwarded-For", ip.as_str()), ("Sec-Fetch-Site", "same-origin"), ("Content-Type", ct.as_str())];
        pair.both(piped, case, "POST", "/api/intake", &hh, &body, &mut out).await;
    }
    // json body (no post handler): the envelope is missing
    pair.both(piped, "json body", "POST", "/api/intake", &[("Host", "example.com"), ("X-Forwarded-For", "10.9.3.1"), ("Content-Type", "application/json")], b"{}", &mut out).await;
    // a valid envelope: stored and signed on each side
    let (ct, body) = multipart(&env(json!({})), &[&file]);
    let hh = [("Host", "example.com"), ("X-Forwarded-For", "10.9.4.1"), ("Sec-Fetch-Site", "same-origin"), ("Content-Type", ct.as_str())];
    let p = pair.php("POST", "/api/intake", &hh, &body).await;
    let r = pair.rust(piped, "POST", "/api/intake", &hh, &body).await.expect("Rust stores the envelope");
    let keys = &["id", "receivedAt", "signedMessage", "signature", "signatureSha3"];
    if let Err(e) = compare(&mask(&p, keys), &mask(&r, keys), &Secret::from_value(KEY)) {
        out.push(format!("[valid] {e}"));
    }
    // Both signatures verify over the message each side signed, with the shared key.
    for resp in [&p, &r] {
        let rec = &body_json(resp)["receipt"];
        let ok = mldsa("verify-json", &json!({"public_key_b64": rec["publicKey"], "challenge": rec["signedMessage"], "signature_b64": rec["signature"]}));
        assert_eq!(ok["ok"], json!(true), "receipt signature verifies: {ok} {}", resp.text_lossy());
        let msg = rec["signedMessage"].as_str().unwrap();
        assert!(msg.starts_with("hashcod-intake-v1\n{\"avatar\":\"gafas\",\"eid\":\"abcdefghijklmnopqrstuv\""), "{msg}");
    }
    let shape = |app: &PathBuf| {
        let mut names = Vec::new();
        for e in walkdir(&app.join("data_storage/intake")) {
            let rel = e.strip_prefix(app.join("data_storage/intake")).unwrap().display().to_string();
            names.push(rel.split('/').map(|p| if p.starts_with("D5-") { "<ID>" } else { p }).collect::<Vec<_>>().join("/"));
        }
        names.sort();
        names
    };
    assert_eq!(shape(&pair.php_app), shape(&pair.rust_app), "intake files");
    finish(out);
}

fn walkdir(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                out.push(p.clone());
                out.extend(walkdir(&p));
            } else {
                out.push(p);
            }
        }
    }
    out
}
