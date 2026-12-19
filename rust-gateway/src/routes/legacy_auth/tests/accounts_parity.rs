//! Parity of the account steps (register, login, recover, a session the store holds) with the real auth.php. Keys,
//! tokens and codes are random on both sides, so a success is compared after its random values are replaced by their
//! kind (`<H64>`, `acct_<ID>`, …), with the same starting files on each side; and each side's keys are used on the other
//! side, which shows both write the same store.

use serde_json::{json, Value};

use super::super::super::api_php_parity::{fresh_ip, same, warm, Pair};
use super::super::super::parity_r4::{guard, normalized, php_available, rust, App, Resp};
use super::super::master_pepper;
use super::{hex, hmac_hex, JSON};

macro_rules! need_php {
    () => {
        if !php_available() {
            eprintln!("php not on PATH: parity test skipped");
            return;
        }
    };
}

/// Text with its random parts replaced by their kind; other digits read `#` (dates, clock readings).
fn shape(text: &str) -> String {
    let is_word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    let hexs = |s: &str, n: usize| s.len() == n && s.bytes().all(|b| b.is_ascii_hexdigit());
    let mut out = String::new();
    let mut word = String::new();
    let flush = |word: &mut String, out: &mut String| {
        let w = word.as_str();
        let code = w.len() == 14 && w.bytes().enumerate().all(|(i, b)| if i == 4 || i == 9 { b == b'-' } else { b.is_ascii_hexdigit() && !b.is_ascii_lowercase() });
        let class = if w.starts_with("acct_") && hexs(&w[5..], 32) {
            "acct_<ID>".to_string()
        } else if hexs(w, 64) {
            "<H64>".into()
        } else if w.starts_with("L8ID-") && w.len() == 69 {
            "L8ID-<X>".into()
        } else if w.starts_with("L8REC-") && w.len() == 60 {
            "L8REC-<X>".into()
        } else if code {
            "<CODE>".into()
        } else if w.starts_with("act_") {
            "act_<X>".into()
        } else if w.starts_with("mut_") {
            "mut_<X>".into()
        } else if w.starts_with("k_") && hexs(&w[2..], 16) {
            "k_<X>".into()
        } else {
            w.chars().map(|c| if c.is_ascii_digit() { '#' } else { c }).collect()
        };
        out.push_str(&class);
        word.clear();
    };
    for c in text.chars() {
        if is_word(c) {
            word.push(c);
        } else {
            flush(&mut word, &mut out);
            out.push(c);
        }
    }
    flush(&mut word, &mut out);
    out
}

const WATCHED: [&str; 4] = ["data_storage/auth", "data_storage/activity_logs", "data_storage/sync_queue", "data_storage/hashcod_keys"];

/// The data key of the keys tests (`L8_DATA_ENCRYPTION_KEY`).
const DATA_KEY: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

/// A sealed keys file with its encrypted fields opened (their ciphertext is random).
fn opened(text: &str) -> String {
    let Ok(mut v) = serde_json::from_str::<Value>(text) else { return text.to_string() };
    let mut key = [0u8; 32];
    for (i, k) in key.iter_mut().enumerate() {
        *k = u8::from_str_radix(&DATA_KEY[i * 2..i * 2 + 2], 16).unwrap();
    }
    if let Some(entries) = v.get_mut("entries").and_then(Value::as_array_mut) {
        for e in entries {
            for f in ["secret", "code"] {
                if let Some(s) = e.get(f).and_then(Value::as_str).filter(|s| s.starts_with("l8e1:")) {
                    let plain = crate::core::secrets_data::decrypt(&key, s.as_bytes()).unwrap();
                    e[f] = json!(format!("sealed:{}", String::from_utf8(plain).unwrap()));
                }
            }
        }
    }
    serde_json::to_string_pretty(&v).unwrap()
}

/// The files an account step writes, path and contents, shaped.
fn written(app: &App) -> Vec<(String, String)> {
    let mut out = Vec::new();
    fn walk(base: &std::path::Path, dir: &std::path::Path, out: &mut Vec<(String, String)>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(base, &p, out);
            } else {
                let rel = p.strip_prefix(base).unwrap().to_string_lossy().into_owned();
                let mut text = String::from_utf8_lossy(&std::fs::read(&p).unwrap()).into_owned();
                if rel.contains("hashcod_keys") {
                    text = opened(&text);
                }
                out.push((shape(&rel), shape(&text)));
            }
        }
    }
    for d in WATCHED {
        walk(&app.app, &app.app.join(d), &mut out);
    }
    out.sort();
    out
}

fn snapshot(app: &App) -> Vec<(std::path::PathBuf, Vec<u8>)> {
    let mut out = Vec::new();
    fn walk(dir: &std::path::Path, out: &mut Vec<(std::path::PathBuf, Vec<u8>)>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(&p, out);
            } else {
                out.push((p.clone(), std::fs::read(&p).unwrap()));
            }
        }
    }
    for d in WATCHED {
        walk(&app.app.join(d), &mut out);
    }
    out
}

fn restore(app: &App, snap: &[(std::path::PathBuf, Vec<u8>)]) {
    for d in WATCHED {
        let _ = std::fs::remove_dir_all(app.app.join(d));
    }
    std::fs::create_dir_all(app.app.join("data_storage/auth")).unwrap();
    for (p, b) in snap {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, b).unwrap();
    }
}

fn decoded(mut r: Resp) -> Resp {
    r.body = crate::core::api_php::decoded(&r.headers, &r.body);
    r
}

/// The same request on each side from the same files; answers and written files compared once shaped. Returns both
/// answers (PHP's files are the ones left in place when `keep_php`, else Rust's).
fn same_shape(t: &mut Pair, app: &App, label: &str, target: &str, body: &str, keep_php: bool) -> (Resp, Resp) {
    same_shape_as(t, app, label, "POST", target, &[], body, keep_php)
}

#[allow(clippy::too_many_arguments)]
fn same_shape_as(t: &mut Pair, app: &App, label: &str, method: &str, target: &str, extra: &[(&str, &str)], body: &str, keep_php: bool) -> (Resp, Resp) {
    let snap = snapshot(app);
    let ip = fresh_ip();
    warm(&t.php, &ip);
    let mut base = vec![JSON, ("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) Parity/1.0")];
    base.extend_from_slice(extra);
    let h = Pair::headers(&ip, &base);
    let php = decoded(t.php.send(method, target, &h, body.as_bytes()));
    let php_files = written(app);
    let php_snap = snapshot(app);
    restore(app, &snap);
    let h = Pair::headers(&ip, &base);
    let r = decoded(rust(&t.st, method, target, &h, body.as_bytes()).reply());
    let rust_files = written(app);
    assert_eq!(r.status, php.status, "{label}: status (PHP {} / Rust {})", String::from_utf8_lossy(&php.body), String::from_utf8_lossy(&r.body));
    let hs = |x: &Resp| normalized(x).iter().map(|l| shape(l)).collect::<Vec<_>>();
    assert_eq!(hs(&r), hs(&php), "{label}: headers");
    assert_eq!(shape(&String::from_utf8_lossy(&r.body)), shape(&String::from_utf8_lossy(&php.body)), "{label}: body");
    assert_eq!(rust_files.len(), php_files.len(), "{label}: files\nPHP  {:?}\nRust {:?}", php_files.iter().map(|f| &f.0).collect::<Vec<_>>(), rust_files.iter().map(|f| &f.0).collect::<Vec<_>>());
    for (p, r) in php_files.iter().zip(&rust_files) {
        assert_eq!(r, p, "{label}: file");
    }
    if keep_php {
        restore(app, &php_snap);
    }
    (php, r)
}

fn keys(r: &Resp) -> Value {
    r.json()["keys"].clone()
}

#[test]
fn parity_accounts() {
    need_php!();
    let _g = guard();
    let mut app = App::new();
    app.set("L8_DILITHIUM5_REGISTER_KEY", "gate-key");
    let mut t = Pair::new(&app, &[]);
    let reg = r#"{"privacy_accepted":true,"checkout_accepted":1,"dilithium5":" gate-key "}"#;

    // The first account (no store yet); PHP's store is kept, so Rust's next steps read what PHP wrote.
    let (php1, rust1) = same_shape(&mut t, &app, "register, no store", "/api/auth/register", reg, true);
    let consumed = std::fs::read_to_string(app.app.join("data_storage/auth/consumed_dilithium5_keys.json")).unwrap();
    assert!(consumed.contains(&hex(&<sha2::Sha256 as sha2::Digest>::digest(b"gate-key"))));
    // The key is consumed: a second registration with it is refused (both sides).
    t.same("register, consumed key", "POST", "/api/auth/register", &[JSON], reg.as_bytes());
    std::fs::remove_file(app.app.join("data_storage/auth/consumed_dilithium5_keys.json")).unwrap();
    // A second account next to PHP's first; Rust's store is kept this time.
    let (_, rust2) = same_shape(&mut t, &app, "register, second account", "/api/auth/register", reg, false);
    std::fs::remove_file(app.app.join("data_storage/auth/consumed_dilithium5_keys.json")).unwrap();

    // Each side signs in with keys the other side issued (the store holds PHP's first account and Rust's second).
    let k1 = keys(&php1);
    let login1 = json!({"aes256": k1["aes256"], "identity": k1["identity"]}).to_string();
    let (_, r) = same_shape(&mut t, &app, "login with PHP's keys", "/api/auth/login", &login1, false);
    assert_eq!(r.json()["account_id"], php1.json()["account_id"]);
    let k2 = keys(&rust2);
    let login2 = json!({"identity": k2["aes256"], "aes256": k2["identity"]}).to_string(); // swapped fields
    let (p, _) = same_shape(&mut t, &app, "login with Rust's keys, swapped", "/api/auth/login", &login2, true);
    assert_eq!(p.json()["account_id"], rust2.json()["account_id"]);
    // AES-256 + account id.
    let by_id = json!({"aes256": k2["aes256"], "identity": rust2.json()["account_id"]}).to_string();
    same_shape(&mut t, &app, "login with account id", "/api/auth/login", &by_id, false);
    // Refusals against this store (the same on both sides, byte for byte).
    for (label, body) in [
        ("unknown keys", json!({"aes256": "A".repeat(64), "identity": "L8ID-nope"})),
        ("aes of one, identity of the other", json!({"aes256": k1["aes256"], "identity": k2["identity"]})),
        ("aes only matches", json!({"aes256": k1["aes256"], "identity": "L8ID-nope"})),
        ("identity only matches", json!({"aes256": "B".repeat(64), "identity": k1["identity"]})),
        ("account id, wrong aes", json!({"aes256": "C".repeat(64), "identity": rust2.json()["account_id"]})),
        ("unknown account id", json!({"aes256": "C".repeat(64), "identity": "acct_ffffffffffffffffffffffffffffffff"})),
        ("unknown recovery key", json!({"recovery": "L8REC-nope"})),
    ] {
        let target = if label.contains("recovery") { "/api/auth/recover" } else { "/api/auth/login" };
        t.same(label, "POST", target, &[JSON], body.to_string().as_bytes());
    }

    // Recovery with Rust's recovery key on PHP, and with a PHP backup code on Rust (via the login form).
    let rec = json!({"recovery_key": k2["recovery"]}).to_string();
    let (p, _) = same_shape(&mut t, &app, "recover with Rust's key", "/api/auth/recover", &rec, true);
    let code = k1["backup_codes"][3].as_str().unwrap().to_string();
    let via_login = json!({"aes256": code.to_lowercase()}).to_string();
    same_shape(&mut t, &app, "recover with a PHP backup code, via login", "/api/auth/login", &via_login, false);
    // The old keys of the recovered account no longer work; the new ones do.
    t.same("old keys after recovery", "POST", "/api/auth/login", &[JSON], login2.as_bytes());
    let k3 = keys(&p);
    let fresh = json!({"aes256": k3["aes256"], "identity": k3["identity"]}).to_string();
    same_shape(&mut t, &app, "new keys after recovery", "/api/auth/login", &fresh, false);
    t.same("used recovery key", "POST", "/api/auth/recover", &[JSON], rec.as_bytes());
    drop(rust1);

    // A session the store holds: answered from the store; any other token is PHP's (its cache may hold it).
    let token = p.json()["session_token"].as_str().unwrap().to_string();
    let bearer = format!("Bearer {token}");
    t.same("session from the store", "GET", "/api/auth/session", &[("Authorization", &bearer)], b"");
    t.same("session from the cookie", "GET", "/api/auth/session", &[("Cookie", &format!("l8_auth_session={token}"))], b"");
    assert!(t.is_php("GET", "/api/auth/session", &[("Authorization", "Bearer 0123456789abcdef0123456789")], b""));
    drop(t);

    // A store PHP would read in ways not reproduced here: PHP answers.
    let mut t = Pair::new(&app, &[]);
    let pepper = master_pepper();
    std::fs::write(app.app.join("data_storage/auth/users.json"), json!({"users": {"0": {"id": "0"}}, "key_hashes": {}}).to_string()).unwrap();
    assert!(t.is_php("POST", "/api/auth/login", &[JSON], br#"{"aes256":"AAA","identity":"L8ID-x"}"#));
    std::fs::write(app.app.join("data_storage/auth/users.json"), json!({"users": {"acct_1": {"id": "acct_1", "aes256_hash": 5}}, "key_hashes": {hmac_hex(&pepper, "x"): "acct_1"}}).to_string()).unwrap();
    assert!(t.is_php("POST", "/api/auth/recover", &[JSON], br#"{"code":"L8REC-x"}"#));
    // An odd but readable store: extra keys kept in place, an empty list section, expired sessions dropped.
    let odd = json!({"note": "kept", "users": [], "sessions": {"h1": {"user_id": "x", "expires_at": 5}, "h2": "junk", "h3": {"expires_at": 9_999_999_999i64}}, "version": 7});
    std::fs::write(app.app.join("data_storage/auth/users.json"), serde_json::to_vec_pretty(&odd).unwrap()).unwrap();
    same_shape(&mut t, &app, "register into an odd store", "/api/auth/register", reg, false);
    let stored: Value = serde_json::from_slice(&std::fs::read(app.app.join("data_storage/auth/users.json")).unwrap()).unwrap();
    assert_eq!(stored.as_object().unwrap().keys().take(3).collect::<Vec<_>>(), ["note", "users", "sessions"]);
    drop(t);

    // Supabase configured: the store lives there (PHP's).
    let mut app = App::new();
    app.set("L8_DILITHIUM5_REGISTER_KEY", "gate-key");
    app.set("SUPABASE_URL", "https://x.supabase.co");
    app.set("SUPABASE_ANON_KEY", "anon");
    let mut t = Pair::new(&app, &[]);
    assert!(t.is_php("POST", "/api/auth/register", &[JSON], reg.as_bytes()));
    assert!(t.is_php("POST", "/api/auth/login", &[JSON], br#"{"aes256":"AAA","identity":"L8ID-x"}"#));
    let _ = same;
}

#[test]
fn shapes() {
    assert_eq!(shape("acct_0123456789abcdef0123456789abcdef x"), "acct_<ID> x");
    assert_eq!(shape("\"ABCD-0123-EF45\",\"2026-12-19T04:06:29+00:00\""), "\"<CODE>\",\"####-##-##T##:##:##+##:##\"");
}

#[test]
fn parity_keys() {
    need_php!();
    let _g = guard();
    let mut app = App::new();
    app.set("L8_DILITHIUM5_REGISTER_KEY", "gate-key");
    app.set("L8_DATA_ENCRYPTION_KEY", DATA_KEY);
    let mut t = Pair::new(&app, &[]);
    let reg = r#"{"privacy_accepted":true,"checkout_accepted":1,"dilithium5":"gate-key"}"#;
    let (_, r) = same_shape(&mut t, &app, "register", "/api/auth/register", reg, false);
    let token = r.json()["session_token"].as_str().unwrap().to_string();
    let bearer = format!("Bearer {token}");
    let auth = [("Authorization", bearer.as_str())];
    let k = "/api/hashcod/keys";
    same_shape_as(&mut t, &app, "list, nothing yet", "GET", k, &auth, "", false);
    same_shape_as(&mut t, &app, "save one", "POST", k, &auth, r#"{"name":"  GitHub  ","secret":"s3cr3t ñ","code":" c0de ","id":"gh/1"}"#, false);
    same_shape_as(&mut t, &app, "save one, generated id", "POST", k, &auth, r#"{"name":"Otra","code":"x"}"#, true);
    let (_, list) = same_shape_as(&mut t, &app, "list", "GET", k, &[("Cookie", &format!("l8_auth_session={token}"))], "", false);
    assert_eq!(list.json()["entries"].as_array().map(Vec::len), Some(2));
    let long = "n".repeat(130);
    same_shape_as(&mut t, &app, "save, long name", "POST", k, &auth, &json!({"name": long, "secret": 5, "id": "long"}).to_string(), false);
    same_shape_as(&mut t, &app, "migrate", "POST", k, &auth, &json!({"entries": [{"id": "gh1", "name": "renamed"}, {"name": "no id", "created_at": "2099-01-01"}, "junk", {"id": "!!!"}, {"id": "m2", "secret": "l8e0:aG9sYQ=="}]}).to_string(), false);
    for (label, body) in [("no name", r#"{"secret":"x"}"#), ("no secret", r#"{"name":"x"}"#), ("not json", "{"), ("list body", "[1,2]")] {
        same_shape_as(&mut t, &app, label, "POST", k, &auth, body, false);
    }
    same_shape_as(&mut t, &app, "delete by path", "DELETE", "/api/hashcod/keys/gh1", &auth, "", false);
    same_shape_as(&mut t, &app, "delete by query", "DELETE", "/api/hashcod/keys?id=long", &auth, "", false);
    same_shape_as(&mut t, &app, "delete by body", "DELETE", k, &auth, r#"{"id":"m2"}"#, false);
    same_shape_as(&mut t, &app, "delete, no id", "DELETE", "/api/hashcod/keys/", &auth, "{}", false);
    same_shape_as(&mut t, &app, "put", "PUT", k, &auth, "{}", false);
    same_shape_as(&mut t, &app, "get one", "GET", "/api/hashcod/keys/gh1", &auth, "", false);
    // A token the store does not hold: PHP's (its cache may still hold it).
    assert!(t.is_php("GET", k, &[("Authorization", "Bearer 0123456789abcdef0123456789")], b""));
    // A name cut inside a character by PHP's byte limits: PHP's.
    let cut = format!("{}ñ", "a".repeat(119));
    assert!(t.is_php("POST", k, &[("Authorization", bearer.as_str()), JSON], json!({"name": cut, "secret": "x"}).to_string().as_bytes()));
}
