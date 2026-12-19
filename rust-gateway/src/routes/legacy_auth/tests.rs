//! Parity of `/api/auth/*` and `/api/hashcod/keys` with the real api.php (harness of `parity_r4` / `api_php_parity`:
//! the period guard is off on both sides; everything else runs).

use hmac::{Hmac, Mac};
use serde_json::json;
use sha2::{Digest, Sha256, Sha512};

use super::super::api_php_parity::{fresh_ip, files_under, same, warm, Pair};
use super::super::parity_r4::{guard, php_available, App};
use super::*;

macro_rules! need_php {
    () => {
        if !php_available() {
            eprintln!("php not on PATH: parity test skipped");
            return;
        }
    };
}

const JSON: (&str, &str) = ("Content-Type", "application/json");

fn hmac_hex(key: &str, data: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes()).unwrap();
    mac.update(data.as_bytes());
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

#[test]
fn units() {
    assert_eq!(clean_key(" \u{a0}\"'L8ID-abc'\u{200b} \n"), "L8ID-abc");
    assert_eq!(clean_key("\"\0x"), "x");
    assert!(is_backup_code("abcd-0123-EF45") && !is_backup_code("abcd-0123-EF4"));
    assert_eq!(login_refusal("", ""), Some("Falta ingresar la Clave AES-256 y la Clave identificador (L8ID)."));
    assert_eq!(login_refusal("L8REC-x", ""), None);
    assert_eq!(login_refusal("abcd-0123-ef45", "L8REC-x"), None);
    assert_eq!(login_refusal("a", "a"), Some("Ambas casillas contienen la misma clave. Debes ingresar tu Clave AES-256 en la primera y tu L8ID en la segunda."));
    assert_eq!(login_refusal("a", "b"), None);
    assert!(int_like("12") && !int_like("012") && !int_like("acct_1"));
    assert_eq!(master_pepper(), hex(&Sha256::digest(b"l8_auth_master_pepper_pqc_HASHCOD_PQC_MASTER_PEPPER_V1_2026_STABLE_SUPABASE_PERSISTENCE")));
}

#[test]
fn parity_status_session_logout_keys() {
    need_php!();
    let _g = guard();
    let app = App::new();
    let mut t = Pair::new(&app, &[]);
    for gz in [&[][..], &[("Accept-Encoding", "gzip")][..]] {
        t.same("status", "GET", "/api/auth/status", gz, b"");
        t.same("status by POST", "POST", "/api/auth/status", gz, b"{}");
        t.same("bare /api/auth", "GET", "/api/auth", gz, b"");
        t.same("login by GET", "GET", "/api/auth/login", gz, b"");
        t.same("session, no token", "GET", "/api/auth/session", gz, b"");
    }
    t.same("session, short bearer", "GET", "/api/auth/session", &[("Authorization", "Bearer abc")], b"");
    t.same("session, empty cookie", "GET", "/api/auth/session?token=0", &[("Cookie", "l8_auth_session=0")], b"");
    assert!(t.is_php("GET", "/api/auth/session", &[("Authorization", "Bearer 0123456789abcdef0123")], b""));
    assert!(t.is_php("GET", "/api/auth/session?token=0123456789abcdef0123", &[], b""));
    t.same("logout, no token", "POST", "/api/auth/logout", &[], b"");
    t.same("logout, https", "POST", "/api/auth/logout", &[("X-Forwarded-Proto", "https"), ("Accept-Encoding", "deflate")], b"{}");
    t.same("logout, blank token", "POST", "/api/auth/logout?token=%20%20", &[], b"");
    assert!(t.is_php("POST", "/api/auth/logout", &[("Cookie", "l8_auth_session=abc")], b""));
    t.same("logout by GET", "GET", "/api/auth/logout", &[], b"");
    for (method, target) in [("GET", "/api/hashcod/keys"), ("POST", "/api/hashcod/keys"), ("DELETE", "/api/hashcod/keys/k_1"), ("PUT", "/api/hashcod/keys/x/y")] {
        t.same(target, method, target, &[("Accept-Encoding", "gzip")], b"{}");
    }
    t.same("keys, short bearer", "GET", "/api/hashcod/keys", &[("Authorization", "Bearer short")], b"");
    assert!(t.is_php("GET", "/api/hashcod/keys", &[("Authorization", "Bearer 0123456789abcdef0123")], b""));
    assert!(t.is_php("GET", "/api/auth/status?a[]=1", &[], b""));
    drop(t);

    let mut app = App::new();
    app.set("L8_DILITHIUM5_REGISTER_KEY", "  gate-key ");
    let mut t = Pair::new(&app, &[]);
    t.same("status, gate configured", "GET", "/api/auth/status", &[], b"");
}

/// A store as PHP's registration writes it, with hashes made with the master pepper.
fn seed_store(app: &App) {
    let pepper = master_pepper();
    let store = json!({
        "version": 1,
        "users": {
            "acct_1": {"id": "acct_1", "created_at": "2026-01-01T00:00:00+00:00", "aes256_hash": hmac_hex(&pepper, "AESKEY1"), "identity_hash": hmac_hex(&pepper, "L8ID-one"),
                "recovery_hash": "", "backup_codes": {hmac_hex(&pepper, "ABCD-0123-EF45"): {"used": false}}},
            "acct_2": {"id": "acct_2", "aes256_hash": hex(&Sha256::digest(b"plain2")), "backup_codes": "{\"a\":1,\"b\":2}", "updated_at": 5},
            "acct_3": "x",
            "acct_4": {"id": "acct_4", "identity_hash": hex(&Sha512::digest(b"L8ID-four")), "backup_codes": "[]"}
        },
        "key_hashes": {hmac_hex(&pepper, "SHARED-KEY"): "acct_2", hmac_hex(&pepper, "GHOST"): "acct_9"},
        "recovery_hashes": {hmac_hex(&pepper, "L8REC-rec"): {"user_id": "acct_1", "type": "recovery_key"}, hmac_hex(&pepper, "odd-key"): {"user_id": "acct_4", "type": 7}},
        "sessions": {}
    });
    let dir = app.app.join("data_storage/auth");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("users.json"), serde_json::to_vec_pretty(&store).unwrap()).unwrap();
}

#[test]
fn parity_validate_key() {
    need_php!();
    let _g = guard();
    let app = App::new();
    let mut t = Pair::new(&app, &[]);
    t.same("no key", "GET", "/api/auth/check-key", &[], b"");
    t.same("no key, POST", "POST", "/api/auth/validate-key", &[JSON], b"");
    t.same("unknown account", "GET", "/api/auth/check-key?key=acct_nope", &[], b"");
    assert!(app.app.join("data_storage/auth").is_dir());
    seed_store(&app);
    let before = files_under(&app.app.join("data_storage/auth"));
    for (label, target) in [
        ("account id", "/api/auth/check-key?key=acct_1"),
        ("account id, other case", "/api/auth/validate-key?account_id=ACCT_1"),
        ("aes key", "/api/auth/check-key?aes256=%22AESKEY1%22"),
        ("identity", "/api/auth/check-key?identity=L8ID-one"),
        ("backup code", "/api/auth/check-key?key=ABCD-0123-EF45"),
        ("sha256 match", "/api/auth/check-key?key=plain2"),
        ("sha512 match", "/api/auth/check-key?key=L8ID-four"),
        ("key hash", "/api/auth/check-key?key=SHARED-KEY"),
        ("key hash of a missing account", "/api/auth/check-key?key=GHOST"),
        ("recovery hash", "/api/auth/check-key?recovery=L8REC-rec"),
        ("recovery hash, odd type", "/api/auth/check-key?key=odd-key"),
        ("string user", "/api/auth/check-key?key=acct_3"),
        ("preview by id", "/api/auth/preview?id=acct_2"),
        ("preview by key", "/api/auth/preview?key=%E2%80%8Bacct_4%C2%A0"),
        ("generic", "/api/auth/check-key?key=hello%20world"),
        ("hex64", "/api/auth/check-key?key=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
    ] {
        t.same(label, "GET", target, &[("Accept-Encoding", "gzip")], b"");
    }
    for (label, target, body) in [
        ("POST key", "/api/auth/validate-key", r#"{"key":"acct_1"}"#),
        ("POST aes", "/api/auth/validate-key", r#"{"aes256":" AESKEY1 "}"#),
        ("POST number", "/api/auth/check-key", r#"{"key":0}"#),
        ("POST array", "/api/auth/check-key", r#"{"key":["acct_1"]}"#),
        ("POST bad json", "/api/auth/check-key", "{nope"),
        ("POST list", "/api/auth/check-key", r#"["acct_1"]"#),
        ("POST preview", "/api/auth/preview", r#"{"account_id":null,"key":"acct_2"}"#),
    ] {
        t.same(label, "POST", target, &[JSON], body.as_bytes());
    }
    t.same("other method", "DELETE", "/api/auth/check-key", &[], b"");
    assert!(t.is_php("POST", "/api/auth/check-key", &[("Content-Type", "application/x-www-form-urlencoded")], b"key=acct_1"));
    assert!(t.is_php("GET", "/api/auth/check-key?key=%FF", &[], b""));
    // Looking keys up writes nothing (PHP's own cache files aside).
    assert_eq!(files_under(&app.app.join("data_storage/auth")), before);
    drop(t);

    let mut app = App::new();
    app.set("SUPABASE_URL", "https://x.supabase.co");
    app.set("SUPABASE_ANON_KEY", "anon");
    let mut t = Pair::new(&app, &[]);
    assert!(t.is_php("GET", "/api/auth/check-key?key=acct_1", &[], b""), "Supabase configured: PHP");
}

#[test]
fn parity_register_login_recover() {
    need_php!();
    let _g = guard();
    let mut app = App::new();
    app.set("L8_DILITHIUM5_REGISTER_KEY", "gate-key");
    let mut t = Pair::new(&app, &[]);
    let ok_boxes = r#""privacy_accepted":true,"checkout_accepted":1"#;
    for (label, body) in [
        ("bad json", "{nope".to_string()),
        ("a string", r#""x""#.to_string()),
        ("no privacy", r#"{"dilithium5":"gate-key"}"#.to_string()),
        ("no checkout", r#"{"privacy":"1","dilithium5":"gate-key"}"#.to_string()),
        ("wrong key", format!(r#"{{{ok_boxes},"dilithium5":"nope"}}"#)),
        ("empty key", format!(r#"{{{ok_boxes}}}"#)),
        ("prefix only", format!(r#"{{{ok_boxes},"d5":"L8_DILITHIUM5_REGISTER_KEY="}}"#)),
        ("empty body", String::new()),
        ("too large", format!(r#"{{"privacy":1,"x":"{}"}}"#, "a".repeat(70_000))),
    ] {
        t.same(label, "POST", "/api/auth/register", &[JSON], body.as_bytes());
    }
    assert!(app.app.join("data_storage/auth").is_dir());
    assert!(t.is_php("POST", "/api/auth/register", &[JSON], format!(r#"{{{ok_boxes},"dilithium5":" gate-key "}}"#).as_bytes()), "a key that verifies: PHP");
    assert!(t.is_php("POST", "/api/auth/register", &[JSON], format!(r#"{{{ok_boxes},"dilithium_5":"DILITHIUM5_ADMIN_SIGNATURE=gate-key"}}"#).as_bytes()));
    t.same("verifying key, no privacy", "POST", "/api/auth/register", &[JSON], br#"{"checkout_accepted":true,"dilithium5":"gate-key"}"#);
    // The active key and the consumed list (written by PHP's generator).
    let dir = app.app.join("data_storage/auth");
    std::fs::write(dir.join("consumed_dilithium5_keys.json"), serde_json::to_vec(&json!([hex(&Sha256::digest(b"old-key"))])).unwrap()).unwrap();
    std::fs::write(dir.join("active_dilithium5_epoch.json"), serde_json::to_vec(&json!({"active_key_exact": " live-key ", "epoch": 1})).unwrap()).unwrap();
    t.same("consumed key", "POST", "/api/auth/register", &[JSON], format!(r#"{{{ok_boxes},"dilithium5":"old-key"}}"#).as_bytes());
    t.same("revoked env key", "POST", "/api/auth/register", &[JSON], format!(r#"{{{ok_boxes},"dilithium5":"gate-key"}}"#).as_bytes());
    assert!(t.is_php("POST", "/api/auth/register", &[JSON], format!(r#"{{{ok_boxes},"dilithium5":"live-key"}}"#).as_bytes()));
    // Login refusals that need no account.
    for (label, body) in [
        ("login, nothing", r#"{}"#),
        ("login, aes only", r#"{"aes256":"AAA"}"#),
        ("login, identity only", r#"{"identity_key":"L8ID-x"}"#),
        ("login, same key", r#"{"key_aes":" \"K\" ","identity":"K"}"#),
        ("login, bad json", "{"),
        ("login, two backup codes", r#"{"aes256":"abcd-0123-ef45","identity":"abcd-0123-ef45 "}"#),
    ] {
        t.same(label, "POST", "/api/auth/login", &[JSON], body.as_bytes());
    }
    assert!(t.is_php("POST", "/api/auth/login", &[JSON], br#"{"aes256":"L8REC-abc"}"#), "recovery: PHP");
    assert!(t.is_php("POST", "/api/auth/login", &[JSON], br#"{"aes256":"AAA","identity":"L8ID-x"}"#), "keys: PHP");
    for (label, body) in [("recover, nothing", r#"{}"#), ("recover, blank", r#"{"code":"  "}"#), ("recover, bad json", "[")] {
        t.same(label, "POST", "/api/auth/recover", &[JSON], body.as_bytes());
    }
    assert!(t.is_php("POST", "/api/auth/recover", &[JSON], br#"{"backup_code":"ABCD-0123-EF45"}"#));
    assert!(t.is_php("POST", "/api/auth/recover", &[("Content-Type", "application/x-www-form-urlencoded")], b"code="));
    assert!(t.is_php("POST", "/api/auth/register", &[("Content-Type", "multipart/form-data; boundary=x")], b""));
    t.same("register by GET", "GET", "/api/auth/register", &[], b"");

    // The login limit (15 a minute), counted before the body; failures strike the address.
    let ip = fresh_ip();
    warm(&t.php, &ip);
    for n in 0..16 {
        let h = Pair::headers(&ip, &[JSON]);
        same(&t.php, &t.st, &format!("login limit {n}"), "POST", "/api/auth/login", &h, br#"{"aes256":"AAA"}"#);
    }
}

#[test]
fn parity_turnstile_refusals() {
    need_php!();
    let _g = guard();
    let mut app = App::new();
    app.set("CF_TURNSTILE_SITE_KEY", "site");
    app.set("CF_TURNSTILE_SECRET_KEY", "secret");
    let mut t = Pair::new(&app, &[]);
    let boxes = r#""privacy":true,"accept_checkout":true,"dilithium5":"x""#;
    for (label, extra) in [
        ("no token", ""),
        ("empty token", r#","cf_turnstile_response":"""#),
        ("invalid token", r#","cf-turnstile-response":"2x00000000000000000000AB""#),
        ("expired token", r#","turnstile_token":"3x00000000000000000000FF""#),
        ("false token", r#","turnstile_token":false"#),
        ("passing token", r#","cf_turnstile_response":"1x00000000000000000000AA""#),
    ] {
        t.same(&format!("register, {label}"), "POST", "/api/auth/register", &[JSON], format!("{{{boxes}{extra}}}").as_bytes());
        t.same(&format!("login, {label}"), "POST", "/api/auth/login", &[JSON], format!(r#"{{"aes256":"A"{extra}}}"#).as_bytes());
        t.same(&format!("recover, {label}"), "POST", "/api/auth/recover", &[JSON], format!(r#"{{"x":1{extra}}}"#).as_bytes());
    }
}

