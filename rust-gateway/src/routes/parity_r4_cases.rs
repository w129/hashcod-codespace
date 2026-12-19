use std::sync::atomic::{AtomicUsize, Ordering};

use serde_json::{json, Value};

use super::*;

static IPS: AtomicUsize = AtomicUsize::new(0);

/// A client address of its own for each scenario, so rate buckets start empty on both sides.
fn fresh_ip() -> String {
    let n = IPS.fetch_add(1, Ordering::SeqCst);
    format!("203.0.113.{}", 10 + (std::process::id() as usize + n * 7) % 240)
}

macro_rules! need_php {
    () => {
        if !php_available() {
            eprintln!("php not on PATH: parity test skipped");
            return;
        }
    };
}

fn both(php: &Php, st: &crate::State, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> (Resp, Resp) {
    let p = php.send(method, target, headers, body);
    let r = rust(st, method, target, headers, body).reply();
    (p, r)
}

// ---------------------------------------------------------------------------------------------------------------------
// Shared cloud

#[test]
fn parity_shared_cloud() {
    need_php!();
    let _g = guard();
    let app = App::new();
    let edge = FakeEdge::start();
    let php = app.php(&[("HASHCOD_SHARED_CLOUD_URL", &edge.url)]);
    let st = state(app.env(), Some(&edge.url));
    let ip = fresh_ip();
    let cookie = period_cookie("tok-r4");
    let get: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip), ("Cookie", &cookie)];
    let mut post = get.clone();
    post.extend([("X-Requested-With", "XMLHttpRequest"), ("Sec-Fetch-Site", "same-origin"), ("Origin", "http://app.test"), ("Content-Type", "application/json")]);

    let check = |label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8], edge_calls: usize| {
        let (p, r) = both(&php, &st, method, target, headers, body);
        let seen = edge.take();
        assert_same(label, &p, &r);
        assert_eq!(seen.len(), edge_calls * 2, "{label}: edge calls {seen:?}");
        if edge_calls == 1 {
            let (mut a, mut b) = (edge_view(&seen[0]), edge_view(&seen[1]));
            // The text editor stamps its draft with the current millisecond.
            for v in [&mut a.3, &mut b.3] {
                if let Some(e) = v.pointer_mut("/entries/hashcod:text-editor:draft:v1/updatedAt") {
                    assert!(e.as_i64().unwrap() > 1_700_000_000_000);
                    *e = json!(0);
                }
            }
            assert_eq!(b, a, "{label}: what the edge received");
        }
        (p, r)
    };

    // State.
    edge.answer("state.read", http_answer(200, "application/json", r#"{"ok":true,"entries":{"a":{"value":"x/é","updatedAt":5}},"n":1.0,"big":12345678901234567890}"#.as_bytes()));
    check("state GET", "GET", "/api/hashcod-shared-state", &get, b"", 1);
    check("state POST", "POST", "/api/hashcod-shared-state", &post, br#"{"entries":{"k":{"value":"v"}},"token":"client","accountPro":{"x":1},"f":1.50}"#, 1);
    check("state POST list", "POST", "/api/hashcod-shared-state", &post, br#"["a","b"]"#, 1);
    check("state POST empty", "POST", "/api/hashcod-shared-state", &post, b"  ", 1);
    check("state POST invalid", "POST", "/api/hashcod-shared-state", &post, b"{nope", 0);
    check("state POST scalar", "POST", "/api/hashcod-shared-state", &post, b"12", 0);
    check("state PUT", "PUT", "/api/hashcod-shared-state", &post, b"{}", 0);
    let mut no_xhr = get.clone();
    no_xhr.push(("Content-Type", "application/json"));
    check("POST without XHR", "POST", "/api/hashcod-shared-state", &no_xhr, b"{}", 0);
    let mut cross = post.clone();
    cross.retain(|(n, _)| *n != "Sec-Fetch-Site");
    cross.push(("Sec-Fetch-Site", " Cross-Site "));
    check("POST cross-site", "POST", "/api/hashcod-shared-state", &cross, b"{}", 0);
    for origin in ["https://app.test", "http://evil.test", "http://app.test:8080", "not a url", "http://APP.test"] {
        let mut h = post.clone();
        h.retain(|(n, _)| *n != "Origin");
        h.push(("Origin", origin));
        check(&format!("origin {origin}"), "POST", "/api/hashcod-shared-state", &h, b"{}", if origin == "http://APP.test" { 1 } else { 0 });
    }
    let mut no_origin = post.clone();
    no_origin.retain(|(n, _)| *n != "Origin");
    check("POST without Origin", "POST", "/api/hashcod-shared-state", &no_origin, b"{}", 1);

    // Text editor.
    edge.answer("state.read", http_answer(200, "application/json", r#"{"ok":true,"entries":{"hashcod:text-editor:draft:v1":{"value":"hola é","updatedAt":1797700000123,"deleted":false}}}"#.as_bytes()));
    check("text GET", "GET", "/api/hashcod-shared-text-editor", &get, b"", 1);
    edge.answer("state.read", http_answer(200, "application/json", br#"{"ok":true,"entries":{"hashcod:text-editor:draft:v1":{"value":"x","updatedAt":"1.7e12","deleted":1}}}"#));
    check("text GET deleted", "GET", "/api/hashcod-shared-text-editor", &get, b"", 1);
    edge.answer("state.read", http_answer(200, "application/json", br#"{"ok":true,"entries":[]}"#));
    check("text GET empty", "GET", "/api/hashcod-shared-text-editor", &get, b"", 1);
    edge.answer("state.read", http_answer(403, "application/json", br#"{"ok":false,"error":"Pro"}"#));
    check("text GET refused", "GET", "/api/hashcod-shared-text-editor", &get, b"", 1);
    edge.answer("state", http_answer(200, "application/json", br#"{"ok":true,"entries":{"hashcod:text-editor:draft:v1":{"value":"nuevo","updatedAt":1797700000999}}}"#));
    check("text POST", "POST", "/api/hashcod-shared-text-editor", &post, r#"{"content":"nuevo ñ"}"#.as_bytes(), 1);
    check("text POST int", "POST", "/api/hashcod-shared-text-editor", &post, br#"{"content":42}"#, 1);
    let big = format!(r#"{{"content":"{}"}}"#, "a".repeat(524_289));
    check("text POST too large", "POST", "/api/hashcod-shared-text-editor", &post, big.as_bytes(), 0);
    assert!(matches!(rust(&st, "POST", "/api/hashcod-shared-text-editor", &post, br#"{"content":1.5}"#), Out::Php));

    // Builder review.
    check("review GET", "GET", "/api/hashcod-builder-review", &get, b"", 0);
    check("review bad action", "POST", "/api/hashcod-builder-review", &post, br#"{"action":"edit"}"#, 0);
    let review = "A".repeat(43);
    check("review bad link", "POST", "/api/hashcod-builder-review", &post, br#"{"action":"view","review":"short"}"#, 0);
    check("review link with newline", "POST", "/api/hashcod-builder-review", &post, format!(r#"{{"action":" VIEW ","review":"{review}\n"}}"#).as_bytes(), 1);
    check("review view", "POST", "/api/hashcod-builder-review", &post, format!(r#"{{"action":"view","review":"{review}","author":"x"}}"#).as_bytes(), 1);
    check("review comment", "POST", "/api/hashcod-builder-review", &post, format!(r#"{{"action":"comment","review":"{review}","author":"Ana","node":"n1","page":null,"body":"hola"}}"#).as_bytes(), 1);
    check("review comment long", "POST", "/api/hashcod-builder-review", &post, format!(r#"{{"action":"comment","review":"{review}","page":"{}"}}"#, "p".repeat(21)).as_bytes(), 0);
    check("review comment number", "POST", "/api/hashcod-builder-review", &post, format!(r#"{{"action":"comment","review":"{review}","author":5}}"#).as_bytes(), 0);

    // Builder.
    let id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    check("builder GET", "GET", "/api/hashcod-builder", &get, b"", 0);
    check("builder bad action", "POST", "/api/hashcod-builder", &post, br#"{"action":["list"]}"#, 0);
    check("builder list", "POST", "/api/hashcod-builder", &post, br#"{"action":"LIST","junk":1}"#, 1);
    check("builder bad id", "POST", "/api/hashcod-builder", &post, br#"{"action":"get","id":"0F8FAD5B-D9CB-469F-A165-70867728950E"}"#, 0);
    check("builder bad sid", "POST", "/api/hashcod-builder", &post, br#"{"action":"get","sid":7}"#, 0);
    for (field, value) in [("revision", "0"), ("revision", "1.0"), ("version", "10"), ("version", "\"x\""), ("data", "\"s\""), ("label", &format!("\"{}\"", "l".repeat(201))), ("days", "61"), ("canComment", "\"yes\"")] {
        check(&format!("builder bad {field}"), "POST", "/api/hashcod-builder", &post, format!(r#"{{"action":"save","{field}":{value}}}"#).as_bytes(), 0);
    }
    let full = format!(
        r#"{{"action":"save","done":false,"canComment":true,"days":60,"label":"v1","body":"b","page":"p","node":"n","data":{{"pages":[1,2.5,{{"0":"a"}}]}},"version":"published","revision":3,"parent":"{id}","sid":"{id}","cid":"{id}","id":"{id}\n","extra":1}}"#
    );
    check("builder save", "POST", "/api/hashcod-builder", &post, full.as_bytes(), 1);
    check("builder version 0", "POST", "/api/hashcod-builder", &post, br#"{"action":"version","version":0}"#, 1);

    // Storage.
    check("storage GET", "GET", "/api/hashcod-shared-storage", &get, b"", 1);
    check("storage bad action", "POST", "/api/hashcod-shared-storage", &post, br#"{"action":"lock"}"#, 0);
    check("storage short biscuit", "POST", "/api/hashcod-shared-storage", &post, br#"{"action":"unlock","biscuit":"abc"}"#, 0);
    check("storage bad chars", "POST", "/api/hashcod-shared-storage", &post, format!(r#"{{"action":"unlock","biscuit":"{}!"}}"#, "a".repeat(45)).as_bytes(), 0);
    check("storage unlock", "POST", "/api/hashcod-shared-storage", &post, format!(r#"{{"action":"unlock","biscuit":"  biscuit:{}=  "}}"#, "Ab_-+/".repeat(8)).as_bytes(), 1);

    // Files.
    edge.answer("files.list", http_answer(200, "application/json; charset=utf-8", r#"{"ok":true,"files":[{"id":"1","name":"a/b é"}]}"#.as_bytes()));
    check("files list", "GET", "/api/hashcod-shared-files", &get, b"", 1);
    check("files list by query", "GET", "/api/hashcod-shared-files?action=%20LIST%20", &get, b"", 1);
    check("files GET delete", "GET", "/api/hashcod-shared-files?action=delete", &get, b"", 0);
    check("files unknown", "GET", "/api/hashcod-shared-files?action=wipe", &get, b"", 0);
    check("files empty action", "POST", "/api/hashcod-shared-files?action=", &post, b"{}", 0);
    check("files delete", "POST", "/api/hashcod-shared-files?action=delete", &post, br#"{"id":"f1"}"#, 1);
    edge.answer("files.download", http_answer(200, "text/plain", br#"{"looks":"like json"}"#));
    check("files download", "POST", "/api/hashcod-shared-files?action=download", &post, br#"{"id":"f1"}"#, 1);
    edge.answer("files.download", http_answer(200, "", b"\x00\x01binary"));
    check("files download binary", "POST", "/api/hashcod-shared-files?action=download", &post, br#"{"id":"f1"}"#, 1);
    edge.answer("files.download", http_answer(404, "application/json", br#"{"ok":false,"error":"No existe"}"#));
    check("files download missing", "POST", "/api/hashcod-shared-files?action=download", &post, br#"{"id":"f1"}"#, 1);
    edge.answer("files.complete", http_answer(200, "application/json", b"not json"));
    check("files invalid answer", "POST", "/api/hashcod-shared-files?action=complete", &post, br#"{"id":"f1"}"#, 1);
    edge.answer("files.complete", http_answer(500, "application/json", br#"{"ok":false,"error":"boom"}"#));
    check("files edge error", "POST", "/api/hashcod-shared-files?action=complete", &post, br#"{"id":"f1"}"#, 1);
    assert!(matches!(rust(&st, "POST", "/api/hashcod-shared-files?action=prepare", &post, br#"{"id":"f1"}"#), Out::Php));
    assert!(matches!(rust(&st, "GET", "/api/hashcod-shared-files?action[]=list", &get, b""), Out::Php));
    check("files GET prepare", "GET", "/api/hashcod-shared-files?action=prepare", &get, b"", 0);

    // Without a period cookie the token is empty.
    let bare: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip)];
    check("storage GET without period", "GET", "/api/hashcod-shared-storage", &bare, b"", 1);

    // The edge expired the technical period: PHP renews it, which needs its session.
    edge.answer("storage.status", http_answer(403, "application/json", r#"{"ok":false,"error":"Tu plazo ha terminado. Renueva el acceso."}"#.as_bytes()));
    assert!(matches!(rust(&st, "GET", "/api/hashcod-shared-storage", &get, b""), Out::Php));
    edge.take();

    // The facade's own rate limit (120 POST a minute per address), after the edge call of each allowed one.
    let ip2 = fresh_ip();
    let mut limited: Vec<(&str, &str)> = post.iter().filter(|(n, _)| *n != "X-Forwarded-For").copied().collect();
    limited.push(("X-Forwarded-For", &ip2));
    for i in 0..120 {
        let (p, r) = both(&php, &st, "POST", "/api/hashcod-shared-storage", &limited, br#"{"action":"lock"}"#);
        assert_eq!((p.status, r.status), (400, 400), "request {i}");
    }
    check("rate limited", "POST", "/api/hashcod-shared-storage", &limited, br#"{"action":"lock"}"#, 0);
}

#[test]
fn shared_cloud_hands_account_cases_to_php() {
    let _g = guard();
    let mut app = App::new();
    let st = state(app.env(), Some("http://127.0.0.1:9/fn"));
    let ip = fresh_ip();
    let auth = format!(
        "hashcod_auth_v1={}; {}",
        sealed(json!({"kind": "auth-v1", "host": HOST, "exp": 4_000_000_000i64, "uid": "0f8fad5b-d9cb-469f-a165-70867728950e"})),
        period_cookie("tok")
    );
    let post: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip), ("Cookie", &auth), ("X-Requested-With", "XMLHttpRequest")];
    // A signed-in account downloading: the RaaS debt check is PHP's.
    assert!(matches!(rust(&st, "POST", "/api/hashcod-shared-files?action=download", &post, br#"{"id":"f"}"#), Out::Php));
    // With an admin key, the account's Pro assertion needs PHP's lookup.
    app.set("SUPABASE_SECRET_KEY", "service");
    let st = state(app.env(), Some("http://127.0.0.1:9/fn"));
    assert!(matches!(rust(&st, "GET", "/api/hashcod-shared-state", &post, b""), Out::Php));
}

// ---------------------------------------------------------------------------------------------------------------------
// Entry product editor

#[test]
fn parity_entry_product_editor() {
    need_php!();
    let _g = guard();
    let mut app = App::new();
    app.set("HASHCOD_ENTRY_PRODUCT_EDIT_CODE", " 246810 ");
    let php = app.php(&[]);
    let st = state(app.env(), None);
    let ua = format!("r4-ua-{}-{}", std::process::id(), fresh_ip());
    let h: Vec<(&str, &str)> = vec![("Host", HOST), ("User-Agent", &ua), ("Origin", "http://app.test")];
    let ip = "127.0.0.1";
    let key: String = {
        use sha2::{Digest, Sha256};
        Sha256::digest(format!("{ip}|{ua}").as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
    };
    let file = std::env::temp_dir().join("hashcod-entry-product-2fa").join(format!("{key}.json"));
    let now = crate::core::auth::now();

    // Each case starts from the same rate file on both sides; the file each leaves behind is compared too.
    let case = |label: &str, pre: Option<String>, method: &str, headers: &[(&str, &str)], body: &[u8]| {
        let set = |pre: &Option<String>| match pre {
            Some(c) => {
                std::fs::create_dir_all(file.parent().unwrap()).unwrap();
                std::fs::write(&file, c).unwrap();
            }
            None => {
                let _ = std::fs::remove_file(&file);
            }
        };
        set(&pre);
        let p = php.send(method, "/api/entry-product-editor", headers, body);
        let after_php = std::fs::read_to_string(&file).ok();
        set(&pre);
        let r = rust(&st, method, "/api/entry-product-editor", headers, body).reply();
        let after_rust = std::fs::read_to_string(&file).ok();
        let _ = std::fs::remove_file(&file);
        assert_eq!(after_rust, after_php, "{label}: rate file");
        assert_same(label, &p, &r);
    };
    let tries = |n: i64| Some(format!(r#"{{"window":{},"attempts":{n}}}"#, now - 10));

    case("GET", None, "GET", &h, b"");
    case("bad origin", None, "POST", &[("Host", HOST), ("User-Agent", &ua), ("Origin", "http://other.test")], br#"{"code":"246810"}"#);
    case("cross-site without origin", None, "POST", &[("Host", HOST), ("User-Agent", &ua), ("Sec-Fetch-Site", "cross-site")], br#"{"code":"246810"}"#);
    case("site none", tries(0), "POST", &[("Host", HOST), ("User-Agent", &ua), ("Sec-Fetch-Site", "none")], br#"{"code":"12"}"#);
    case("bad format", tries(1), "POST", &h, br#"{"code":"12-34"}"#);
    case("not json", tries(1), "POST", &h, b"code=246810");
    case("array code", tries(1), "POST", &h, br#"{"code":[1]}"#);
    case("wrong code", tries(2), "POST", &h, br#"{"code":"111-111"}"#);
    case("wrong int code", tries(5), "POST", &h, br#"{"code":111111}"#);
    case("too many", tries(6), "POST", &h, br#"{"code":"246810"}"#);
    case("old window", Some(format!(r#"{{"window":{},"attempts":9}}"#, now - 400)), "POST", &h, br#"{"code":"999999"}"#);
    case("right code", tries(3), "POST", &h, br#"{"code":" 24 68 10 "}"#);
    case("odd file", Some("[1]".into()), "POST", &h, br#"{"code":"246810"}"#);
    assert!(matches!(rust(&st, "POST", "/api/entry-product-editor", &h, br#"{"code":246810.0}"#), Out::Php));
}

// ---------------------------------------------------------------------------------------------------------------------
// Coupon

#[test]
fn parity_coupon() {
    need_php!();
    let _g = guard();
    let mut app = App::new();
    app.set("L8_COUPON_SIGNING_KEY", "r4-coupon-key");
    let php = app.php(&[]);
    let st = state(app.env(), None);
    std::env::set_var("HASHCOD_SESSION_SAVE_PATH", &app.sessions);
    let ip = fresh_ip();
    let base: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip)];
    let sessions = || -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(&app.sessions).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    };
    let clear = || {
        for e in std::fs::read_dir(&app.sessions).unwrap().flatten() {
            std::fs::remove_file(e.path()).unwrap();
        }
    };
    // Coupon codes, dates and session ids are random or time-based: compare the rest.
    let shape = |r: &Resp| -> (u16, Vec<String>, Value) {
        let mut body = r.json();
        if let Some(c) = body.get_mut("coupon").and_then(Value::as_object_mut) {
            for k in ["code", "expires_at"] {
                if let Some(v) = c.get_mut(k) {
                    *v = json!(v.is_string());
                }
            }
        }
        (r.status, normalized(r), body)
    };

    // A new visitor: a new session and coupon each side.
    clear();
    let p = php.send("GET", "/api/hashcod-coupon", &base, b"");
    let php_files = sessions();
    clear();
    let r = rust(&st, "GET", "/api/hashcod-coupon", &base, b"").reply();
    let rust_files = sessions();
    assert_eq!(shape(&r), shape(&p), "new coupon");
    assert_eq!((php_files.len(), rust_files.len()), (1, 1));
    let data = std::fs::read_to_string(app.sessions.join(&rust_files[0])).unwrap();
    let code = r.json()["coupon"]["code"].as_str().unwrap().to_string();
    assert!(data.starts_with(&format!("hashcod_coupon_v1|a:3:{{s:4:\"code\";s:{}:\"{code}\";s:9:\"issued_at\";i:", code.len())), "{data}");
    let sid = rust_files[0].trim_start_matches("sess_").to_string();
    assert_eq!(r.header("Set-Cookie").unwrap(), format!("PHPSESSID={sid}; path=/; HttpOnly; SameSite=Lax"));
    // PHP validates the code Rust issued, and Rust reuses it from the session.
    let validate = format!(r#"{{"code":"{code}"}}"#);
    let mut post = base.clone();
    post.push(("Sec-Fetch-Site", "same-origin"));
    let cookie = format!("PHPSESSID={sid}");
    let mut with_session = base.clone();
    with_session.push(("Cookie", &cookie));
    let session_before = std::fs::read(app.sessions.join(&rust_files[0])).unwrap();
    let (p, r) = both(&php, &st, "GET", "/api/hashcod-coupon?action=issue", &with_session, b"");
    assert_same("reused", &p, &r);
    assert_eq!(r.json()["reused"], json!(true));
    assert_eq!(std::fs::read(app.sessions.join(&rust_files[0])).unwrap(), session_before, "a reused coupon leaves the session as it was");
    let mut post_session = post.clone();
    post_session.push(("Cookie", &cookie));
    let (p, r) = both(&php, &st, "POST", "/api/hashcod-coupon", &post_session, validate.as_bytes());
    assert_same("validate issued", &p, &r);

    // A session of another (unknown) id: strict mode makes a new one on both sides.
    clear();
    let mut stale = base.clone();
    stale.push(("Cookie", "PHPSESSID=0123456789abcdef0123456789abcdef"));
    let p = php.send("POST", "/api/hashcod-coupon", &stale, br#"{"code":"x"}"#);
    clear();
    let r = rust(&st, "POST", "/api/hashcod-coupon", &stale, br#"{"code":"x"}"#).reply();
    assert_eq!(shape(&r), shape(&p), "stale session");
    assert_eq!(sessions().len(), 1);
    assert!(!app.sessions.join("sess_0123456789abcdef0123456789abcdef").exists());

    // Validation and errors (each with a fresh session file per side, compared by shape).
    let cases: Vec<(&str, &str, &str, Vec<u8>)> = vec![
        ("expired", "POST", "/api/hashcod-coupon", br#"{"code":"HC20-000001-AAAAAAAA-000000000000"}"#.to_vec()),
        ("bad format", "POST", "/api/hashcod-coupon", br#"{"code":"nope","action":" validate "}"#.to_vec()),
        ("bad signature", "POST", "/api/hashcod-coupon", br#"{"code":"hc20-tqb8qh-aaaaaaaa-000000000000"}"#.to_vec()),
        ("other action", "POST", "/api/hashcod-coupon", br#"{"action":"issue"}"#.to_vec()),
        ("action not string", "POST", "/api/hashcod-coupon", br#"{"action":5,"code":"x"}"#.to_vec()),
        ("code not string", "POST", "/api/hashcod-coupon", br#"{"code":5}"#.to_vec()),
        ("code too long", "POST", "/api/hashcod-coupon", format!(r#"{{"code":"{}"}}"#, "A".repeat(101)).into_bytes()),
        ("not json", "POST", "/api/hashcod-coupon", b"x".to_vec()),
        ("too large", "POST", "/api/hashcod-coupon", format!(r#"{{"code":"{}"}}"#, "A".repeat(2100)).into_bytes()),
        ("PUT", "PUT", "/api/hashcod-coupon", b"{}".to_vec()),
        ("GET other action", "GET", "/api/hashcod-coupon?action=list", Vec::new()),
    ];
    for (label, method, target, body) in cases {
        clear();
        let p = php.send(method, target, &post, &body);
        clear();
        let r = rust(&st, method, target, &post, &body).reply();
        assert_eq!(shape(&r), shape(&p), "{label}");
    }

    // Origin checks (no session is opened).
    for (label, extra) in [("cross-site", ("Sec-Fetch-Site", "cross-site")), ("bad origin", ("Origin", "http://evil.test"))] {
        let mut h = base.clone();
        h.push(extra);
        clear();
        let (p, r) = both(&php, &st, "GET", "/api/hashcod-coupon", &h, b"");
        assert_same(label, &p, &r);
        assert!(sessions().is_empty());
    }

    // An unexpected session file is PHP's to read.
    std::fs::write(app.sessions.join("sess_abc"), "other|i:1;").unwrap();
    let mut odd = base.clone();
    odd.push(("Cookie", "PHPSESSID=abc"));
    assert!(matches!(rust(&st, "GET", "/api/hashcod-coupon", &odd, b""), Out::Php));

    // The rate limit (60 a minute per address).
    clear();
    let ip2 = fresh_ip();
    let limited: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip2), ("Sec-Fetch-Site", "cross-site")];
    let _ = limited;
    let ok: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip2), ("Cookie", "PHPSESSID=0123456789abcdef0123456789abcdef")];
    for i in 0..60 {
        let (p, r) = both(&php, &st, "PUT", "/api/hashcod-coupon", &ok, b"");
        assert_eq!((p.status, r.status), (405, 405), "request {i}");
    }
    clear();
    let (p, r) = both(&php, &st, "GET", "/api/hashcod-coupon", &ok, b"");
    assert_same("rate limited", &p, &r);
    assert!(sessions().is_empty());
    std::env::remove_var("HASHCOD_SESSION_SAVE_PATH");
}

// ---------------------------------------------------------------------------------------------------------------------
// Health and tokens

#[test]
fn parity_health_live() {
    need_php!();
    let _g = guard();
    let app = App::new();
    let php = app.php(&[]);
    let st = state(app.env(), None);
    let ip = fresh_ip();
    let h: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip)];
    for method in ["GET", "HEAD", "POST", "DELETE", "OPTIONS"] {
        let (p, r) = both(&php, &st, method, "/health/live", &h, b"");
        assert_same(method, &p, &r);
    }
    assert!(crate::routes::route_for("/health/ready").is_some() && crate::routes::route_for("/health/startup").is_some()); // ported in routes/health.rs (b4_parity)
}

#[test]
fn parity_tokens() {
    need_php!();
    let _g = guard();
    let app = App::new();
    let php = app.php(&[]);
    let st = state(app.env(), None);
    let ip = fresh_ip();
    let h: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip)];
    // Before PHP made its SQLite index, PHP has to answer.
    assert!(matches!(rust(&st, "GET", "/api/tokens/status", &h, b""), Out::Php));
    let first = php.send("GET", "/api/tokens/status", &h, b"");
    assert_eq!(first.status, 404);
    assert!(app.app.join("data_storage/super_database.sqlite").is_file());
    std::fs::remove_dir_all(app.app.join("uploads")).unwrap();
    std::fs::remove_dir_all(app.app.join("data_storage/repos")).unwrap();
    let r = rust(&st, "GET", "/api/tokens/status", &h, b"").reply();
    assert!(app.app.join("uploads").is_dir() && app.app.join("data_storage/repos").is_dir(), "the directories api.php makes");
    let p = php.send("GET", "/api/tokens/status", &h, b"");
    assert_same("status", &p, &r);
    for (method, path) in [("POST", "/api/tokens/consume"), ("POST", "/api/tokens/unlock"), ("GET", "/api/tokens/unlock?x=1"), ("OPTIONS", "/api/tokens/status"), ("DELETE", "/api/tokens/consume")] {
        let (p, r) = both(&php, &st, method, path, &h, b"{}");
        assert_same(&format!("{method} {path}"), &p, &r);
    }
    let mut cors = h.clone();
    cors.push(("Origin", "https://allowed.test"));
    let mut app2 = App::new();
    app2.set("L8_CORS_ORIGINS", "https://allowed.test");
    std::fs::create_dir_all(app2.app.join("data_storage")).unwrap();
    std::fs::copy(app.app.join("data_storage/super_database.sqlite"), app2.app.join("data_storage/super_database.sqlite")).unwrap();
    let php2 = app2.php(&[]);
    let st2 = state(app2.env(), None);
    let (p, r) = both(&php2, &st2, "GET", "/api/tokens/status", &cors, b"");
    assert_same("CORS origin (two Vary headers)", &p, &r);
    // What only PHP answers.
    // Compressed by ob_gzhandler: the same coding and headers, and a body that decompresses to the same bytes.
    for coding in ["gzip, br", "br, deflate"] {
        let mut gz = h.clone();
        gz.push(("Accept-Encoding", coding));
        let (mut p, mut r) = both(&php, &st, "GET", "/api/tokens/status", &gz, b"");
        assert_eq!(p.header("content-encoding"), r.header("content-encoding"));
        p.body = crate::core::api_php::decoded(&p.headers, &p.body);
        r.body = crate::core::api_php::decoded(&r.headers, &r.body);
        assert_same(coding, &p, &r);
    }
    std::fs::write(app.app.join(".env"), "X=1\n").unwrap();
    assert!(matches!(rust(&st, "GET", "/api/tokens/status", &h, b""), Out::Php));
}

#[test]
fn parity_permit_required() {
    need_php!();
    let _g = guard();
    let mut app = App::new();
    app.set("HASHCOD_PQC_ACTION_ENFORCE", " Yes ");
    app.set("HASHCOD_ENTRY_PRODUCT_EDIT_CODE", "246810");
    app.set("L8_COUPON_SIGNING_KEY", "k");
    let php = app.php(&[]);
    let st = state(app.env(), None);
    std::fs::create_dir_all(app.app.join("data_storage")).unwrap();
    let ip = fresh_ip();
    let h: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip)];
    // Tokens first create PHP's SQLite index.
    let _ = php.send("GET", "/api/tokens/status", &h, b"");
    for path in ["/api/tokens/consume", "/api/entry-product-editor", "/health/live", "/api/hashcod-coupon"] {
        let (p, r) = both(&php, &st, "POST", path, &h, br#"{"code":"246810"}"#);
        assert_same(&format!("POST {path}"), &p, &r);
        assert_eq!(p.status, 428, "{path}");
    }
    let mut permit = h.clone();
    permit.push(("X-Hashcod-Pqc-Permit", "x.y"));
    assert!(matches!(rust(&st, "POST", "/api/entry-product-editor", &permit, b"{}"), Out::Php));
    let (p, r) = both(&php, &st, "GET", "/api/tokens/status", &h, b"");
    assert_same("GET is not a mutation", &p, &r);
}
