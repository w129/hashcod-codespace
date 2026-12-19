use serde_json::{json, Value};

use super::super::platform_period::harness::*;
use super::*;

const DATA_KEY: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

#[test]
fn masks_and_bearer() {
    assert_eq!(mask("ana@example.com"), "ana@••••••com");
    assert_eq!(mask("abcdefg"), "abcdefg".chars().take(4).collect::<String>() + "efg");
    assert_eq!(mask("short"), "short");
    assert_eq!(mask("ñañañañañ"), "ñaña••ñañ");
}

fn file_key(key: &str) -> String {
    use sha2::{Digest, Sha256};
    let h: String = Sha256::digest(key.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    format!("data_storage/files-cli/{h}.json")
}

/// The JSON body with random and clock values replaced, so both sides can be compared.
fn scrub(r: &Resp) -> Resp {
    fn walk(v: &mut Value) {
        match v {
            Value::Object(m) => {
                for (k, x) in m.iter_mut() {
                    match k.as_str() {
                        "token" | "id" | "login" | "last4" if x.is_string() => *x = json!("<M>"),
                        "created" => *x = json!(0),
                        _ => walk(x),
                    }
                }
            }
            Value::Array(a) => a.iter_mut().for_each(walk),
            _ => {}
        }
    }
    let mut v = r.json();
    walk(&mut v);
    Resp { status: r.status, headers: r.headers.clone(), body: crate::seal::php_json_unicode(&v) }
}

/// The store's files with clock values masked.
fn store(pair: &Pair) -> (Vec<(String, String)>, Vec<(String, String)>) {
    let fix = |files: Vec<(String, Vec<u8>)>| {
        files
            .into_iter()
            .map(|(n, raw)| {
                let text = String::from_utf8_lossy(&raw).into_owned();
                let v: Value = serde_json::from_str(&text).unwrap_or(json!(text));
                let mut v = v;
                for k in ["lastUsed", "created", "at"] {
                    if let Some(x) = v.get_mut(k) {
                        *x = json!(x.as_i64().map(|n| n > 0));
                    }
                }
                (n, v.to_string())
            })
            .collect::<Vec<_>>()
    };
    let (p, r) = pair.files("files-cli");
    (fix(p), fix(r))
}

fn copy_store(from: &std::path::Path, to: &std::path::Path) {
    let (from, to) = (from.join("data_storage/files-cli"), to.join("data_storage/files-cli"));
    let _ = std::fs::remove_dir_all(&to);
    std::fs::create_dir_all(&to).unwrap();
    for e in std::fs::read_dir(&from).unwrap().flatten() {
        std::fs::copy(e.path(), to.join(e.file_name())).unwrap();
    }
}

async fn scrubbed(pair: &Pair, case: &str, method: &str, target: &str, h: &[(&str, &str)], body: &[u8], out: &mut Vec<String>) -> (Resp, Resp) {
    let php = pair.php(method, target, h, body).await;
    let rust = pair.rust(handle, method, target, h, body).await.expect("Rust answers");
    if let Err(e) = compare(&scrub(&php), &scrub(&rust), &pair.secret()) {
        out.push(format!("[{case}] {e}"));
    }
    (php, rust)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_files_cli() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("L8_DATA_ENCRYPTION_KEY", DATA_KEY)]).await;
    let secret = pair.secret();
    let mut out = Vec::new();
    let now = crate::core::auth::now();
    let auth = auth_cookie(&secret, &[]);
    let period = period_cookie(&secret, &[]);
    let guest = auth_cookie(&secret, &[("guestUntil", json!(now + 7200))]);
    let origin = format!("http://{HOST}");
    let web = |ip: &str, cookie: &str| {
        vec![
            ("Host".to_string(), HOST.to_string()),
            ("X-Forwarded-For".to_string(), ip.to_string()),
            ("Origin".to_string(), origin.clone()),
            ("X-Requested-With".to_string(), "XMLHttpRequest".to_string()),
            ("Cookie".to_string(), cookie.to_string()),
        ]
    };
    let signed = web("10.45.0.1", &format!("{auth}; {period}"));
    let status = format!("{PATH}?action=status");

    // ——— platform ———
    pair.both(handle, "no xhr", "GET", &status, &refs(&signed)[..3], b"", &mut out).await;
    let evil: Vec<(String, String)> = signed.iter().map(|(k, v)| if k == "Origin" { (k.clone(), "http://evil.example".into()) } else { (k.clone(), v.clone()) }).collect();
    pair.both(handle, "foreign origin GET", "GET", &status, &refs(&evil), b"", &mut out).await;
    pair.both(handle, "foreign origin POST", "POST", PATH, &refs(&evil), br#"{"action":"token.create"}"#, &mut out).await;
    pair.both(handle, "signed out", "GET", &status, &refs(&web("10.45.0.2", "")), b"", &mut out).await;
    pair.both(handle, "guest", "GET", &status, &refs(&web("10.45.0.3", &guest)), b"", &mut out).await;
    pair.both(handle, "status", "GET", &status, &refs(&signed), b"", &mut out).await;
    pair.both(handle, "unknown action", "GET", &format!("{PATH}?action=nope"), &refs(&signed), b"", &mut out).await;
    pair.both(handle, "too large", "POST", PATH, &refs(&signed), &[b' '; 4097], &mut out).await;
    pair.both(handle, "bad json", "POST", PATH, &refs(&signed), b"{", &mut out).await;
    pair.both(handle, "scalar json", "POST", PATH, &refs(&signed), b"3", &mut out).await;
    pair.both(handle, "method", "PUT", PATH, &refs(&signed), b"", &mut out).await;
    assert!(pair.rust(handle, "GET", &format!("{PATH}?action[]=status"), &refs(&signed), b"").await.is_none());
    assert!(pair.rust(handle, "POST", PATH, &refs(&signed), br#"{"action":"token.create","label":1.5}"#).await.is_none());

    // Tokens: each side creates its own; the store files match apart from the random parts.
    let labels = [json!("  Mi\u{0}portátil\t de casa  "), json!(""), json!(["x"]), json!(true), json!("x".repeat(60))];
    let mut ids = (Vec::new(), Vec::new());
    for (i, label) in labels.iter().enumerate() {
        let body = serde_json::to_vec(&json!({"action": "token.create", "label": label})).unwrap();
        let (p, r) = scrubbed(&pair, &format!("create #{i}"), "POST", PATH, &refs(&signed), &body, &mut out).await;
        ids.0.push(p.json()["id"].as_str().unwrap_or("").to_string());
        ids.1.push(r.json()["id"].as_str().unwrap_or("").to_string());
    }
    scrubbed(&pair, "create over the limit", "POST", PATH, &refs(&signed), br#"{"action":"token.create"}"#, &mut out).await;
    scrubbed(&pair, "status with tokens", "GET", &status, &refs(&signed), b"", &mut out).await;
    pair.both(handle, "revoke bad id", "POST", PATH, &refs(&signed), br#"{"action":"token.revoke","id":"zz"}"#, &mut out).await;
    pair.both(handle, "revoke unknown", "POST", PATH, &refs(&signed), br#"{"action":"token.revoke","id":"0123456789ab"}"#, &mut out).await;
    {
        let (p, r) = (ids.0[4].clone(), ids.1[4].clone());
        let php = pair.php("POST", PATH, &refs(&signed), format!(r#"{{"action":"token.revoke","id":"{p}"}}"#).as_bytes()).await;
        let rust = pair.rust(handle, "POST", PATH, &refs(&signed), format!(r#"{{"action":"token.revoke","id":"{r}"}}"#).as_bytes()).await.unwrap();
        if let Err(e) = compare(&scrub(&php), &scrub(&rust), &secret) {
            out.push(format!("[revoke] {e}"));
        }
    }
    // Same files (names are hashes of the random tokens: compare the contents' shapes, sorted).
    let (p, r) = store(&pair);
    let shape = |v: &[(String, String)]| {
        let mut s: Vec<String> = v.iter().map(|(_, c)| mask_random(c)).collect();
        s.sort();
        s
    };
    assert_eq!(shape(&p), shape(&r), "token store");

    // ——— terminal ———
    // A token made by PHP, used on both sides (same store), then one made by Rust.
    let php_created = pair.php("POST", PATH, &refs(&signed), br#"{"action":"token.revoke","id":"x"}"#).await;
    let _ = php_created;
    let created = pair.php("POST", PATH, &refs(&web("10.45.0.9", &format!("{}; {period}", auth_cookie(&secret, &[("uid", json!(UID2))])))), br#"{"action":"token.create","label":"cli"}"#).await;
    let token = created.json()["token"].as_str().expect("PHP made a token").to_string();
    pair.put(&file_key(&format!("owner:u:{UID2}")), br#"{"ids":["file-own-1","file-own-2"]}"#);
    pair.put(&file_key("owner:p:0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b"), br#"{"ids":["file-own-2","file-per-3",5]}"#);
    copy_store(&pair.php_app, &pair.rust_app);
    let term = |ip: &str, t: &str| vec![("Host".to_string(), HOST.to_string()), ("X-Forwarded-For".to_string(), ip.to_string()), ("Authorization".to_string(), format!("Bearer {t}"))];
    let t = term("10.45.1.1", &token);
    pair.both(handle, "bad token", "GET", &format!("{PATH}?action=whoami"), &refs(&term("10.45.1.2", "hcf_nope")), b"", &mut out).await;
    pair.both(handle, "unknown token", "GET", &format!("{PATH}?action=whoami"), &refs(&term("10.45.1.2", &format!("hcf_{}", "A".repeat(32)))), b"", &mut out).await;
    pair.both(handle, "whoami", "GET", &format!("{PATH}?action=whoami"), &refs(&t), b"", &mut out).await;
    let x_token = vec![("Host".to_string(), HOST.to_string()), ("X-Forwarded-For".to_string(), "10.45.1.3".to_string()), ("X-Hashcod-Token".to_string(), format!(" {token} "))];
    pair.both(handle, "whoami by X-Hashcod-Token", "GET", &format!("{PATH}?action=whoami"), &refs(&x_token), b"", &mut out).await;
    let files = r#"{"ok":true,"files":[{"id":"file-own-1","name":"a.txt","size":"12","type":"text/plain","uploadedAt":"2026-12-01"},{"id":"file-per-3","name":"b.bin","size":3.9,"type":null,"uploadedAt":1.5},{"id":"file-free-4","name":"c.txt","size":1},{"id":"file-free-5","name":"c.txt","size":2},"junk",{"id":7,"name":"c.txt"}]}"#;
    pair.edge.answer("files.list", 200, files);
    pair.both(handle, "files", "GET", &format!("{PATH}?action=files"), &refs(&t), b"", &mut out).await;
    pair.both(handle, "terminal unknown action", "GET", &format!("{PATH}?action=status"), &refs(&t), b"", &mut out).await;
    pair.both(handle, "download not owned", "POST", PATH, &refs(&t), br#"{"action":"download","id":"file-free-4","code":"c"}"#, &mut out).await;
    pair.both(handle, "download bad id", "POST", PATH, &refs(&t), br#"{"action":"download","id":"x","code":"c"}"#, &mut out).await;
    for (case, status, answer) in [
        ("download ok", 200, r#"{"bytes":"of the file"}"#),
        ("download wrong code", 401, r#"{"ok":false,"error":"x"}"#),
        ("download refused", 409, r#"{"ok":false,"error":"Bloqueado."}"#),
        ("download odd answer", 500, "oops"),
        ("download odd success", 204, ""),
        ("download period ended", 403, r#"{"ok":false,"error":"Tu plazo ha terminado. Renueva el acceso."}"#),
    ] {
        pair.edge.answer("files.download", status, answer);
        pair.edge.answer("period.free", 200, &format!(r#"{{"ok":true,"token":"{PERIOD_TOKEN}"}}"#));
        pair.both(handle, case, "POST", PATH, &refs(&t), br#"{"action":"download","id":"file-per-3","code":"c0d3"}"#, &mut out).await;
    }
    pair.edge.answer("period.free", 403, r#"{"ok":false}"#);
    pair.both(handle, "download renewal refused", "POST", PATH, &refs(&t), br#"{"action":"download","id":"file-own-1","code":"c"}"#, &mut out).await;

    pair.both(handle, "link without name", "POST", PATH, &refs(&t), br#"{"action":"link","code":"c"}"#, &mut out).await;
    pair.both(handle, "link unknown name", "POST", PATH, &refs(&t), br#"{"action":"link","name":"zzz","code":"c"}"#, &mut out).await;
    pair.edge.answer("files.download", 401, r#"{"ok":false}"#);
    pair.both(handle, "link wrong code", "POST", PATH, &refs(&t), br#"{"action":"link","name":" c.txt ","code":"c"}"#, &mut out).await;
    pair.edge.answer("files.download", 200, "bytes");
    pair.both(handle, "link", "POST", PATH, &refs(&t), br#"{"action":"link","name":"c.txt","code":"c"}"#, &mut out).await;
    let (p, r) = store(&pair);
    assert_eq!(p, r, "store after link");
    pair.edge.answer("files.list", 200, r#"{"ok":false}"#);
    pair.both(handle, "files list refused", "GET", &format!("{PATH}?action=files"), &refs(&t), b"", &mut out).await;
    pair.edge.answer("files.list", 600, "{}");
    pair.both(handle, "files edge down", "GET", &format!("{PATH}?action=files"), &refs(&t), b"", &mut out).await;
    for i in 0..21 {
        pair.both(handle, &format!("link flood #{i}"), "POST", PATH, &refs(&t), br#"{"action":"link"}"#, &mut out).await;
    }

    // A token made by Rust works on PHP's side.
    let rust_made = pair.rust(handle, "POST", PATH, &refs(&web("10.45.2.1", &format!("{}; {period}", auth_cookie(&secret, &[("uid", json!(UID3))])))), br#"{"action":"token.create"}"#).await.unwrap();
    let rust_token = rust_made.json()["token"].as_str().expect("Rust made a token").to_string();
    copy_store(&pair.rust_app, &pair.php_app);
    pair.both(handle, "whoami with Rust's token", "GET", &format!("{PATH}?action=whoami"), &refs(&term("10.45.2.2", &rust_token)), b"", &mut out).await;
    let (p, r) = store(&pair);
    assert_eq!(p, r, "store after Rust's token was used");
    guard.finish(out);
}

const UID2: &str = "1b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
const UID3: &str = "2b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";

/// Masks hex runs of 12+ characters, base64url tokens and sealed periods in a stored record.
fn mask_random(s: &str) -> String {
    let v: Value = serde_json::from_str(s).unwrap_or(json!(s));
    fn walk(v: &mut Value) {
        match v {
            Value::Object(m) => {
                for (k, x) in m.iter_mut() {
                    if ["id", "last4", "period"].contains(&k.as_str()) && x.is_string() {
                        *x = json!("<M>");
                    } else {
                        walk(x);
                    }
                }
            }
            Value::Array(a) => a.iter_mut().for_each(walk),
            _ => {}
        }
    }
    let mut v = v;
    walk(&mut v);
    v.to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parity_npm_tarball() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[]).await;
    let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    for f in crate::core::files_cli::PACKAGE_FILES {
        let data = std::fs::read(repo.join("cli/hashcod-files").join(f)).unwrap();
        pair.put(&format!("cli/hashcod-files/{f}"), &data);
    }
    let mut out = Vec::new();
    for (case, method, path, host) in [
        ("tgz", "GET", NPM_PATHS[0], "example.com"),
        ("versioned tgz", "GET", NPM_PATHS[1], "example.com"),
        ("POST", "POST", NPM_PATHS[0], "example.com"),
        ("host with port", "GET", NPM_PATHS[0], "localhost:8443"),
        ("upper-case host", "GET", NPM_PATHS[0], "Example.COM"),
        ("odd host", "GET", NPM_PATHS[0], "a_b.example"),
    ] {
        let h = [("Host", host), ("X-Forwarded-For", "10.46.0.1")];
        let (php, rust) = pair.both(handle_npm, case, method, path, &h, b"", &mut out).await;
        assert_eq!(php.status, 200, "{case}: {}", String::from_utf8_lossy(&php.body));
        assert_eq!(&php.body[..2], b"\x1f\x8b");
        let _ = rust;
    }
    guard.finish(out);
}

#[test]
fn tar_header_matches_php() {
    if !php_available() {
        return;
    }
    let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let script = "require $argv[1]; echo bin2hex(constanciaSdkTarHeader('package/bin/hashcod-files.js', 10582, 0755));";
    let out = std::process::Command::new("php").args(["-r", script]).arg(repo.join("constancia-sdk.php")).output().unwrap();
    let ours: String = crate::core::files_cli::tar_header("package/bin/hashcod-files.js", 10582, 0o755).iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(String::from_utf8_lossy(&out.stdout), ours);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn downloads_with_a_service_key_go_to_php() {
    let Some(guard) = quiet_env().await else { return };
    let pair = Pair::new(&[("L8_DATA_ENCRYPTION_KEY", DATA_KEY), ("HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "service")]).await;
    let secret = pair.secret();
    let cookie = format!("{}; {}", auth_cookie(&secret, &[]), period_cookie(&secret, &[]));
    let web = [("Host", HOST), ("X-Forwarded-For", "10.47.0.1"), ("Origin", "http://example.com"), ("X-Requested-With", "XMLHttpRequest"), ("Cookie", cookie.as_str())];
    let created = pair.php("POST", PATH, &web, br#"{"action":"token.create"}"#).await;
    let token = created.json()["token"].as_str().expect("a token").to_string();
    copy_store(&pair.php_app, &pair.rust_app);
    let bearer = format!("Bearer {token}");
    let term = [("Host", HOST), ("X-Forwarded-For", "10.47.0.2"), ("Authorization", bearer.as_str())];
    for action in ["download", "link"] {
        let body = format!(r#"{{"action":"{action}","id":"file-own-1","name":"a","code":"c"}}"#);
        assert!(pair.rust(handle, "POST", PATH, &term, body.as_bytes()).await.is_none(), "{action} goes to PHP");
    }
    let mut out = Vec::new();
    pair.both(handle, "whoami stays in Rust", "GET", &format!("{PATH}?action=whoami"), &term, b"", &mut out).await;
    guard.finish(out);
}
