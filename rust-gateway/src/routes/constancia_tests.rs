//! Parity of routes/constancia.rs with constancia.php: a real ledger is built by PHP itself (`constanciaSeal` against a
//! local RFC 3161 TSA over HTTPS, then owners, a project, a linked server, requests, OpenTimestamps rows and an HSC
//! wallet: constancia_fixture/fixture.php), then each request goes to `php -S … router.php` and to the Rust handler
//! over the same app directory and database. Skipped without php, openssl or python3.

use std::io::BufRead;
use std::path::Path;
use std::process::{Command, Stdio};

use serde_json::{json, Value};

use crate::routes::api_php_parity::{fresh_ip, warm, Pair};
use crate::routes::parity_r4::*;

const UID: &str = "11111111-2222-4333-8444-555555555555";

fn tools_available() -> bool {
    let ok = |c: &str, a: &str| Command::new(c).arg(a).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success());
    php_available() && ok("openssl", "version") && ok("python3", "--version")
}

fn sh(dir: &Path, cmd: &str) {
    let st = Command::new("bash").arg("-c").arg(cmd).current_dir(dir).stdout(Stdio::null()).stderr(Stdio::null()).status().unwrap();
    assert!(st.success(), "{cmd}");
}

/// The fixture: a scratch app with the ledger built, and the four constancia numbers.
struct Fixture {
    app: App,
    numbers: Vec<String>,
}

fn fixture() -> Fixture {
    let mut app = App::new();
    let root = app.app.parent().unwrap().to_path_buf();
    let tsa = root.join("tsa");
    let tls = root.join("tls");
    std::fs::create_dir_all(&tsa).unwrap();
    std::fs::create_dir_all(&tls).unwrap();
    sh(
        &tsa,
        "openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 \
         && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' \
         && printf 'extendedKeyUsage=critical,timeStamping\\n' > ext.cnf \
         && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf && echo 01 > tsaserial",
    );
    let d = tsa.display();
    std::fs::write(
        tsa.join("tsa.cnf"),
        format!("[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = {d}\nserial = $dir/tsaserial\ncrypto_device = builtin\nsigner_cert = $dir/tsa.crt\ncerts = $dir/cacert.pem\nsigner_key = $dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n"),
    )
    .unwrap();
    sh(&tls, "openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 2 -subj /CN=127.0.0.1 -addext 'subjectAltName=IP:127.0.0.1'");
    std::fs::write(root.join("tsa_server.py"), include_str!("constancia_fixture/tsa_server.py")).unwrap();
    let mut server = Command::new("python3").arg(root.join("tsa_server.py")).arg(&tsa).arg(&tls).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
    let mut port = String::new();
    std::io::BufReader::new(server.stdout.take().unwrap()).read_line(&mut port).unwrap();
    let port = port.trim().to_string();
    std::fs::write(app.app.join("__fixture.php"), include_str!("constancia_fixture/fixture.php")).unwrap();
    let ca = tsa.join("cacert.pem").display().to_string();
    app.set("HASHCOD_SEAL_DOMAIN", "hashcodcodespace.dev");
    app.set("HASHCOD_TSA_CA_FILE", &ca);
    let out = Command::new("php")
        .arg("-d")
        .arg(format!("curl.cainfo={}", tls.join("cert.pem").display()))
        .arg("__fixture.php")
        .arg(UID)
        .current_dir(&app.app)
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .env("HASHCOD_TSA_URL", format!("https://127.0.0.1:{port}/"))
        .env("HASHCOD_TSA2_URL", "off")
        .env("HASHCOD_OTS_CALENDARS", "off")
        .env("HASHCOD_SEAL_DOMAIN", "hashcodcodespace.dev")
        .env("HASHCOD_TSA_CA_FILE", &ca)
        .env("L8_ACCESS_GATE_COOKIE_SECRET", SECRET)
        .output()
        .unwrap();
    let _ = server.kill();
    let _ = server.wait();
    let numbers: Vec<String> = serde_json::from_slice(&out.stdout).unwrap_or_else(|_| panic!("fixture: {}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)));
    std::fs::remove_file(app.app.join("__fixture.php")).unwrap();
    Fixture { app, numbers }
}

fn pair(f: &Fixture) -> Pair {
    Pair::new(&f.app, &[("HASHCOD_OTS_CALENDARS", "off"), ("HASHCOD_TSA2_URL", "off")])
}

fn db(f: &Fixture) -> rusqlite::Connection {
    rusqlite::Connection::open(f.app.app.join("data_storage/constancia/constancias.sqlite")).unwrap()
}

fn auth_cookie() -> String {
    let exp = crate::core::auth::now() + 3600;
    format!("hashcod_auth_v1={}", sealed(json!({"kind": "auth-v1", "host": HOST, "exp": exp, "uid": UID, "email": "Ana@Example.com"})))
}

macro_rules! need_tools {
    () => {
        if !tools_available() {
            eprintln!("php, openssl or python3 missing: constancia parity test skipped");
            return;
        }
    };
}

#[test]
fn parity_constancia_public() {
    need_tools!();
    let _g = guard();
    let f = fixture();
    let mut p = pair(&f);
    let [n1, n2, n3, n4] = [&f.numbers[0], &f.numbers[1], &f.numbers[2], &f.numbers[3]];

    let head = p.same("ledger-head", "GET", "/api/constancia/ledger-head", &[], b"");
    assert_eq!(head.status, 200);
    assert_eq!(head.json()["head"]["type"][0], "HashcodLedgerHead");
    p.same("ledger-head POST", "POST", "/api/constancia/ledger-head", &[("Origin", "https://app.test")], b"");

    let view = p.same("public view", "GET", &format!("/api/constancia/public/{n1}"), &[], b"");
    let v = view.json();
    assert_eq!(v["verify"]["ok"], Value::Bool(true), "{v}");
    assert_eq!(v["verify"]["chain"], Value::Bool(true), "{v}");
    assert_eq!(v["project"]["slug"], "modelo-x");
    assert_eq!(v["ledgerIntact"], Value::Bool(true));
    let h = &v["fingerprint"].as_str().unwrap()[..32];
    p.same("public view ?h", "GET", &format!("/api/constancia/public/{n1}?h={}", h.to_uppercase()), &[], b"");
    p.same("public view bad h", "GET", &format!("/api/constancia/public/{n1}?h=zz"), &[], b"");
    p.same("public view gzip", "GET", &format!("/api/constancia/public/{n2}"), &[("Accept-Encoding", "gzip, deflate")], b"");
    p.same("public view revoked", "GET", &format!("/api/constancia/public/{n4}"), &[], b"");
    p.same("public view private", "GET", &format!("/api/constancia/public/{}", f.numbers[4]), &[], b"");
    p.same("public view unknown", "GET", "/api/constancia/public/HC-2026-999999", &[], b"");
    p.same("public view POST", "POST", &format!("/api/constancia/public/{n1}"), &[], b"");
    assert!(p.is_php("GET", &format!("/api/constancia/public/{n3}"), &[], b""), "a linked server is PHP's");

    for ext in [".cod", ".jsonld", ".ots", ".content-credential.json"] {
        let r = p.same(&format!("download {ext}"), "GET", &format!("/api/constancia/public/{n1}{ext}"), &[], b"");
        assert_eq!(r.status, 200, "{ext}");
        p.same(&format!("download {ext} batch"), "GET", &format!("/api/constancia/public/{n2}{ext}"), &[("Accept-Encoding", "gzip")], b"");
        p.same(&format!("private {ext}"), "GET", &format!("/api/constancia/public/{n3}{ext}"), &[], b"");
    }
    p.same("no ots yet", "GET", &format!("/api/constancia/public/{n4}.ots"), &[], b"");

    let hsc = p.same("hsc", "GET", &format!("/api/constancia/public/hsc/{n1}"), &[], b"");
    assert_eq!(hsc.json()["hsc"]["ownership"]["address"], format!("hsc1-{}", "ab".repeat(32)));
    p.same("hsc no owner", "GET", &format!("/api/constancia/public/hsc/{n2}"), &[], b"");
    p.same("hsc private", "GET", &format!("/api/constancia/public/hsc/{n3}"), &[], b"");
    p.same("hsc DELETE", "DELETE", &format!("/api/constancia/public/hsc/{n1}"), &[], b"");

    let t = p.same("transparency", "GET", "/api/constancia/public/transparency", &[("Origin", "https://app.test")], b"");
    let tj = t.json();
    assert_eq!(tj["headValid"], Value::Bool(true), "{tj}");
    assert_eq!(tj["constancias"]["revoked"], 1);
}

#[test]
fn parity_constancia_verify_batch() {
    need_tools!();
    let _g = guard();
    let f = fixture();
    let mut p = pair(&f);
    let [n1, n2, n3, n5] = [&f.numbers[0], &f.numbers[1], &f.numbers[2], &f.numbers[4]];
    let sha_a = crate::core::constancia::sha512_hex(b"a2");
    let body = json!({"items": [n1, {"number": n2, "sha512": sha_a}, {"number": n2, "sha512": "00".repeat(64)}, {"number": n5, "sha512": "AB".repeat(64)},
        "HC-2026-999999", "not-a-number-with-a-long-text-ñññññññññññññññññ", {"number": n1, "sha512": "xyz"}, 5]})
    .to_string();
    let ct = [("Content-Type", "application/json")];
    let hits = |f: &Fixture| -> i64 { db(f).query_row("SELECT COALESCE(SUM(count), 0) FROM public_hits", [], |r| r.get(0)).unwrap() };
    let before = hits(&f);
    // PHP and Rust each count the 8 items once
    let r = p.same("batch", "POST", "/api/constancia/public/verify-batch", &ct, body.as_bytes());
    assert_eq!(r.json()["count"], 8, "{}", String::from_utf8_lossy(&r.body));
    assert_eq!(hits(&f) - before, 16);
    p.same("batch empty", "POST", "/api/constancia/public/verify-batch", &ct, br#"{"items": []}"#);
    p.same("batch not json", "POST", "/api/constancia/public/verify-batch", &[("Content-Type", "text/plain")], body.as_bytes());
    p.same("batch GET", "GET", "/api/constancia/public/verify-batch", &[("Origin", "https://app.test")], b"");
    p.same("batch OPTIONS", "OPTIONS", "/api/constancia/public/verify-batch", &[("Origin", "https://elsewhere.example")], b"");
    p.same("other OPTIONS", "OPTIONS", "/api/constancia/ledger-head", &[("Origin", "https://app.test")], b"");
    assert_eq!(hits(&f) - before, 16, "no other request counted");
    assert!(p.is_php("POST", "/api/constancia/public/verify-batch", &[("Content-Type", "application/json"), ("Authorization", "Bearer x")], body.as_bytes()));
    let linked = json!({"items": [n3]}).to_string();
    assert!(p.is_php("POST", "/api/constancia/public/verify-batch", &ct, linked.as_bytes()), "a linked server is PHP's");
    // the anonymous quota (10 a minute per address): both sides count the same address in the same buckets
    let ip = fresh_ip();
    let php = &p.php;
    warm(php, &ip);
    let h: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", ip.as_str()), ("Content-Type", "application/json")];
    for _ in 0..5 {
        crate::routes::api_php_parity::same(php, &p.st, "batch quota", "POST", "/api/constancia/public/verify-batch", &h, br#"{"items": ["HC-2026-999999"]}"#);
    }
    crate::routes::api_php_parity::same(php, &p.st, "batch quota last", "POST", "/api/constancia/public/verify-batch", &h, br#"{"items": ["HC-2026-999999"]}"#);
}

#[test]
fn parity_constancia_mine() {
    need_tools!();
    let _g = guard();
    let f = fixture();
    let mut p = pair(&f);
    let [n1, n2, n3, n4] = [&f.numbers[0], &f.numbers[1], &f.numbers[2], &f.numbers[3]];
    let cookie = auth_cookie();
    let auth = [("Cookie", cookie.as_str())];

    p.same("mine signed out", "GET", "/api/constancia/mine", &[], b"");
    p.same("mine PUT", "PUT", "/api/constancia/mine", &auth, b"");
    let mine = p.same("mine", "GET", "/api/constancia/mine", &auth, b"");
    let items = mine.json()["items"].as_array().unwrap().len();
    assert_eq!(items, 3, "the revoked one is not listed");
    p.same("mine requests", "GET", "/api/constancia/mine/requests", &auth, b"");
    p.same("mine unseen", "GET", "/api/constancia/mine/requests/unseen", &auth, b"");
    p.same("mine projects", "GET", "/api/constancia/mine/projects", &auth, b"");
    p.same("mine projects/file GET", "GET", "/api/constancia/mine/projects/file", &auth, b"");
    p.same("seen GET", "GET", "/api/constancia/mine/requests/seen", &auth, b"");
    p.same("seen cross-site", "POST", "/api/constancia/mine/requests/seen", &[("Cookie", cookie.as_str()), ("Sec-Fetch-Site", "cross-site")], b"");
    p.same("seen bad origin", "POST", "/api/constancia/mine/requests/seen", &[("Cookie", cookie.as_str()), ("Origin", "https://evil.example")], b"");
    // the upsert: PHP first, then Rust, each leaves one row with the time it answered
    let seen = |f: &Fixture| -> Vec<(String, i64)> {
        let c = db(f);
        let mut st = c.prepare("SELECT owner_uid, seen_at FROM seal_request_seen").unwrap();
        st.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(Result::unwrap).collect()
    };
    let ip = p.ip();
    let h = Pair::headers(&ip, &[("Cookie", cookie.as_str()), ("Origin", "http://app.test")]);
    let php_seen = p.php.send("POST", "/api/constancia/mine/requests/seen", &h, b"");
    assert_eq!(php_seen.status, 200, "{}", String::from_utf8_lossy(&php_seen.body));
    let after_php = seen(&f);
    let rust_seen = rust(&p.st, "POST", "/api/constancia/mine/requests/seen", &h, b"").reply();
    let after_rust = seen(&f);
    assert_eq!(rust_seen.status, 200);
    assert_eq!(after_php.len(), 1);
    assert_eq!(after_rust.len(), 1);
    assert_eq!(after_rust[0].0, UID);
    assert!(after_rust[0].1 >= after_php[0].1);
    assert_eq!(rust_seen.json()["seenAt"], after_rust[0].1);
    p.same("unseen after seen", "GET", "/api/constancia/mine/requests/unseen", &auth, b"");
    p.same("requests after seen", "GET", "/api/constancia/mine/requests", &auth, b"");

    for ext in [".pdf", ".cod", ".jsonld", ".ots", ".content-credential.json"] {
        p.same(&format!("mine file {ext}"), "GET", &format!("/api/constancia/mine/file/{n1}{ext}"), &auth, b"");
        p.same(&format!("mine file revoked {ext}"), "GET", &format!("/api/constancia/mine/file/{n4}{ext}"), &auth, b"");
    }
    p.same("mine file inline", "GET", &format!("/api/constancia/mine/file/{n1}.pdf?inline=1"), &auth, b"");
    p.same("mine file pending ots", "GET", &format!("/api/constancia/mine/file/{n2}.ots"), &auth, b"");
    p.same("mine file private", "GET", &format!("/api/constancia/mine/file/{n3}.jsonld"), &auth, b"");
    p.same("mine file other", "GET", "/api/constancia/mine/file/x.zip", &auth, b"");
    p.same("mine file signed out", "GET", &format!("/api/constancia/mine/file/{n1}.cod"), &[], b"");
    assert!(p.is_php("GET", &format!("/api/constancia/mine/file/{n2}.pdf"), &auth, b""), "a PDF not rendered yet is PHP's");
    assert!(p.is_php("POST", "/api/constancia/mine/requests", &auth, b"{}"));

    // a pending Bitcoin anchor that is due: PHP bumps it and checks the calendars after the response
    db(&f).execute("UPDATE ots_proofs SET updated_at = updated_at - 7200 WHERE status = 'pending'", []).unwrap();
    assert!(p.is_php("GET", "/api/constancia/mine", &auth, b""));
}

#[test]
fn constancia_hands_to_php_when_php_would_write() {
    need_tools!();
    let _g = guard();
    let f = fixture();
    let mut p = pair(&f);
    let n1 = f.numbers[0].clone();
    let target = format!("/api/constancia/public/{n1}");
    assert!(!p.is_php("GET", &target, &[], b""));
    let dir = f.app.app.join("data_storage/constancia");
    // the hourly maintenance slot is due
    db(&f).execute("UPDATE maintenance_runs SET at = at - 4000", []).unwrap();
    assert!(p.is_php("GET", &target, &[], b""));
    db(&f).execute("UPDATE maintenance_runs SET at = strftime('%s','now')", []).unwrap();
    assert!(!p.is_php("GET", &target, &[], b""));
    // queued mirror writes
    std::fs::write(dir.join("mirror-pending.json"), format!("[\"{n1}\"]")).unwrap();
    assert!(p.is_php("GET", &target, &[], b""));
    std::fs::write(dir.join("mirror-pending.json"), "[]").unwrap();
    // the key list is missing (PHP regenerates it)
    let keys = std::fs::read(dir.join("keys.json")).unwrap();
    std::fs::remove_file(dir.join("keys.json")).unwrap();
    assert!(p.is_php("GET", &target, &[], b""));
    std::fs::write(dir.join("keys.json"), keys).unwrap();
    // a table PHP creates on first use
    db(&f).execute("DROP TABLE public_hits", []).unwrap();
    assert!(p.is_php("POST", "/api/constancia/public/verify-batch", &[("Content-Type", "application/json")], br#"{"items":["HC-2026-000001"]}"#));
    assert!(!p.is_php("GET", &target, &[], b""));
}

#[test]
fn parity_constancia_domain_pin() {
    need_tools!();
    let _g = guard();
    let f = fixture();
    // no configured domain: the first HTTPS host seen is pinned in domain.txt (by whichever side answers first)
    std::fs::remove_file(f.app.secrets.join("HASHCOD_SEAL_DOMAIN")).unwrap();
    let mut p = Pair::new(&f.app, &[("HASHCOD_OTS_CALENDARS", "off"), ("HASHCOD_SEAL_DOMAIN", "")]);
    let pin = f.app.app.join("data_storage/constancia/domain.txt");
    let n1 = f.numbers[0].clone();
    let https = [("X-Forwarded-Proto", "https")];
    // answers that never read the domain pin nothing
    p.same("405 without pin", "POST", "/api/constancia/ledger-head", &https, b"");
    assert!(!pin.exists());
    let ip = p.ip();
    let h = Pair::headers(&ip, &https);
    let target = format!("/api/constancia/public/{n1}");
    let r = rust(&p.st, "GET", &target, &h, b"").reply();
    assert_eq!(std::fs::read_to_string(&pin).unwrap(), format!("{HOST}\n"));
    std::fs::remove_file(&pin).unwrap();
    let php = p.php.send("GET", &target, &h, b"");
    assert_eq!(std::fs::read_to_string(&pin).unwrap(), format!("{HOST}\n"));
    assert_same("pinned view", &php, &r);
    assert_eq!(php.json()["issuer"], format!("did:web:{HOST}"));
    p.same("pinned view again", "GET", &target, &https, b"");
}
