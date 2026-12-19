//! Parity tests of the api.php routes of batch 4 (opencrypt, cloudflare, threat intelligence, durable objects, gateway,
//! uploads, PDF extraction) against the real PHP, with the harness of `parity_r4` / `api_php_parity`: the same request
//! goes to `php -S … router.php` in a scratch app and to the Rust handler, and status, headers, body and the files left
//! behind are compared (times and random identifiers masked).

use std::path::Path;

use super::api_php_parity::{files_under, Pair};
use super::parity_r4::*;

macro_rules! need_php {
    () => {
        if !php_available() {
            eprintln!("php not on PATH: parity test skipped");
            return;
        }
    };
}

/// Masks `date('c')` times (`2026-12-19T10:11:12+00:00`), Unix times near now and the given random tokens.
pub fn mask(s: &str) -> String {
    let b = s.as_bytes();
    let is_d = |c: u8| c.is_ascii_digit();
    let mut res = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < b.len() {
        if i + 25 <= b.len() && {
            let w = &b[i..i + 25];
            w.iter().enumerate().all(|(k, &c)| match k {
                4 | 7 => c == b'-',
                10 => c == b'T',
                13 | 16 | 22 => c == b':',
                19 => c == b'+' || c == b'-',
                _ => is_d(c),
            })
        } {
            res.extend_from_slice(b"<T>");
            i += 25;
            continue;
        }
        if i + 10 <= b.len() && b[i] == b'1' && (b[i + 1] == b'7' || b[i + 1] == b'8') && b[i..i + 10].iter().all(|&c| is_d(c)) {
            let before = i > 0 && b[i - 1].is_ascii_alphanumeric();
            let after = i + 10 < b.len() && b[i + 10].is_ascii_alphanumeric();
            if !before && !after {
                res.extend_from_slice(b"<U>");
                i += 10;
                continue;
            }
        }
        res.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&res).into_owned()
}

/// Masks every run of `len` lowercase hex digits that follows `prefix`.
pub fn mask_hex_after(s: &str, prefix: &str, len: usize) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find(prefix) {
        let start = i + prefix.len();
        out.push_str(&rest[..start]);
        let tail = &rest[start..];
        let n = tail.bytes().take_while(|c| c.is_ascii_hexdigit()).count();
        if n >= len {
            out.push_str("<H>");
            rest = &tail[len..];
        } else {
            rest = tail;
        }
    }
    out.push_str(rest);
    out
}

/// Both answers, decompressed, compared after `f` masks their bodies and headers.
pub fn same_with(t: &mut Pair, label: &str, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8], f: &dyn Fn(&str) -> String) -> (Resp, Resp) {
    let ip = t.ip();
    let h = Pair::headers(&ip, extra);
    let mut p = t.php.send(method, target, &h, body);
    let mut r = match rust(&t.st, method, target, &h, body) {
        Out::Reply(r) => r,
        Out::Php => panic!("{label}: Rust handed the request to PHP"),
    };
    assert_eq!(r.header("content-encoding"), p.header("content-encoding"), "{label}: content-encoding");
    p.body = crate::core::api_php::decoded(&p.headers, &p.body);
    r.body = crate::core::api_php::decoded(&r.headers, &r.body);
    assert_eq!(r.status, p.status, "{label}: status (PHP body {})", String::from_utf8_lossy(&p.body));
    let hm = |x: &Resp| normalized(x).into_iter().filter(|l| !l.starts_with("content-length:")).map(|l| f(&l)).collect::<Vec<_>>();
    assert_eq!(hm(&r), hm(&p), "{label}: headers");
    assert_eq!(f(&String::from_utf8_lossy(&r.body)), f(&String::from_utf8_lossy(&p.body)), "{label}: body");
    (p, r)
}

/// The files under `dir`, as text with `f` applied (for comparing what each side left behind).
pub fn tree(dir: &Path, f: &dyn Fn(&str) -> String) -> Vec<(String, String)> {
    files_under(dir).into_iter().map(|(n, b)| (f(&n), f(&String::from_utf8_lossy(&b)))).collect()
}

/// A scratch app with the VPN gate off (its verdicts come from the network; `vpn_gate` tests it).
pub fn app() -> App {
    let mut app = App::new();
    app.set("HASHCOD_VPN_GATE", "off");
    app
}

/// The contents of files whose names are random, sorted.
pub fn contents(files: &[(String, String)]) -> Vec<String> {
    let mut v: Vec<String> = files.iter().map(|x| x.1.clone()).collect();
    v.sort();
    v
}

fn reset(dir: &Path) {
    let _ = std::fs::remove_dir_all(dir);
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/opencrypt*

#[test]
fn parity_opencrypt() {
    need_php!();
    let _g = guard();
    let app = app();
    let mut t = Pair::new(&app, &[]);
    let dir = app.app.join("data_storage/opencrypt");
    let logs = app.app.join("data_storage/activity_logs");
    let queue = app.app.join("data_storage/sync_queue");
    let m = |s: &str| mask_hex_after(&mask_hex_after(&mask(s), "act_", 16), "mut_<U>_", 12);
    let json: &[(&str, &str)] = &[("Content-Type", "application/json")];

    // Status with no ledger (the directory is made), then the other routes' errors.
    same_with(&mut t, "status empty", "GET", "/api/opencrypt", &[], b"", &m);
    assert!(dir.is_dir());
    reset(&dir);
    same_with(&mut t, "status path", "GET", "/api/opencrypt/status", &[("Accept-Encoding", "gzip")], b"", &m);
    for (label, target, method) in [("POST status", "/api/opencrypt/status", "POST"), ("GET claim", "/api/opencrypt/claim", "GET"), ("other", "/api/opencryptx", "GET"), ("deep", "/api/opencrypt/a/b", "DELETE")] {
        reset(&dir);
        same_with(&mut t, label, method, target, json, b"", &m);
        assert_eq!(dir.exists(), false, "{label}: nothing made");
    }
    t.same("OPTIONS", "OPTIONS", "/api/opencrypt", &[], b"");
    // Empty and oversized lists: refused before the ledger is read.
    for (label, body) in [("empty body", &b""[..]), ("invalid", b"{"), ("zero", b"0"), ("scalar", b"\"abc\""), ("empty list", br#"{"codes":[]}"#), ("not list", br#"{"codes":"x"}"#)] {
        same_with(&mut t, label, "POST", "/api/opencrypt/claim", json, body, &m);
        assert!(!dir.exists(), "{label}");
    }
    let many: Vec<String> = (0..41).map(|i| format!(r#"{{"code":"c{i}"}}"#)).collect();
    let body = format!(r#"{{"items":[{}]}}"#, many.join(","));
    same_with(&mut t, "41 codes", "POST", "/api/opencrypt/register", json, body.as_bytes(), &m);

    // A claim on each side from the same starting ledger, then the files compared.
    let seed = r#"{"version":1,"count":1,"hashes":{"5bfb9e8f0c7bfb4dd0d6ff1b9ef3b40d63e6e52c0c27a2a3e8c09ff0a6d32e32":{"type_id":"x"}},"updated_at":"2026-01-01T00:00:00+00:00","extra":[1,2.5,"ñ"]}"#.as_bytes();
    let claim = r#"{"codes":[{"type_id":"aes/256 ñ","code":"ABC-1","label":"Clave ñ"},{"code":"ABC-1"},{"code":""},{"type_id":7},"x",{"code":"  low  ","label":true},{"code":12345}]}"#;
    let mut runs = Vec::new();
    for side in ["php", "rust"] {
        reset(&dir);
        reset(&logs);
        reset(&queue);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("unique_codes.json"), seed).unwrap();
        let ip = t.ip();
        let h = Pair::headers(&ip, json);
        let resp = if side == "php" { t.php.send("POST", "/api/opencrypt/claim", &h, claim.as_bytes()) } else { rust(&t.st, "POST", "/api/opencrypt/claim", &h, claim.as_bytes()).reply() };
        runs.push((resp.status, normalized(&resp).iter().map(|l| m(l)).collect::<Vec<_>>(), m(&String::from_utf8_lossy(&resp.body)), tree(&dir, &m), tree(&logs, &m), tree(&queue, &m)));
    }
    assert_eq!(runs[0].0, runs[1].0);
    assert_eq!(runs[0].1, runs[1].1);
    assert_eq!(runs[0].2, runs[1].2);
    assert_eq!(runs[0].3, runs[1].3, "ledger");
    assert_eq!(runs[0].4, runs[1].4, "activity log");
    assert_eq!(runs[0].5.len(), runs[1].5.len(), "sync queue");
    assert_eq!(contents(&runs[0].5), contents(&runs[1].5), "sync queue");
    assert!(runs[0].4.len() == 1 && runs[0].5.len() == 3);
    // Now both read the same ledger: status and a duplicate claim (nothing accepted: no log).
    same_with(&mut t, "status after", "GET", "/api/opencrypt", &[], b"", &m);
    same_with(&mut t, "all duplicates", "POST", "/api/opencrypt/claim", json, br#"{"codes":[{"code":"ABC-1"}]}"#, &m);
    // Ledgers PHP reads in its own way.
    for (label, ledger) in [("not json", &b"nope"[..]), ("list hashes", br#"{"hashes":["a"],"count":"3"}"#), ("count array", br#"{"count":[0],"hashes":{}}"#)] {
        std::fs::write(dir.join("unique_codes.json"), ledger).unwrap();
        same_with(&mut t, label, "GET", "/api/opencrypt/status", &[], b"", &m);
    }
    // PHP's cases.
    assert!(t.is_php("POST", "/api/opencrypt/claim", &[("Content-Type", "application/x-www-form-urlencoded")], b"codes=1"));
    assert!(t.is_php("POST", "/api/opencrypt/claim", json, br#"{"codes":[{"code":["a"]}]}"#));
    assert!(t.is_php("POST", "/api/opencrypt/claim", json, br#"{"codes":[{"code":1.5}]}"#));
    let cut = format!(r#"{{"codes":[{{"code":"zz","label":"{}ñ"}}]}}"#, "a".repeat(199));
    assert!(t.is_php("POST", "/api/opencrypt/claim", json, cut.as_bytes()));
    assert!(t.is_php("POST", "/api/opencrypt/claim", &[("Content-Type", "application/json"), ("Authorization", "Bearer 0123456789abcdef0123")], br#"{"codes":[{"code":"new-one"}]}"#));
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/cloudflare*

/// Masks the random clearance token (cookie and body).
fn mask_clearance(s: &str) -> String {
    let mut out = mask(s);
    for key in ["cf_clearance=", "\"clearance_token\": \""] {
        if let Some(i) = out.find(key) {
            let start = i + key.len();
            let end = start + out[start..].find([';', '"']).unwrap_or(out.len() - start);
            out.replace_range(start..end, "<C>");
        }
    }
    out
}

#[test]
fn parity_cloudflare() {
    need_php!();
    let _g = guard();
    for keys in [false, true] {
        let mut app = app();
        if keys {
            app.set("CF_TURNSTILE_SITE_KEY", "0x4AAAAAAA/site");
            app.set("CF_TURNSTILE_SECRET_KEY", "\"0x4AAAAAAAsecret\"");
        }
        let mut t = Pair::new(&app, &[]);
        let m = |s: &str| mask_clearance(s);
        let json: &[(&str, &str)] = &[("Content-Type", "application/json")];
        same_with(&mut t, "config", "GET", "/api/cloudflare/config", &[], b"", &m);
        same_with(&mut t, "config gzip", "GET", "/api/cloudflare/config", &[("Accept-Encoding", "gzip")], b"", &m);
        let dobj = app.app.join("data_storage/durable_objects");
        assert!(!dobj.exists());
        same_with(&mut t, "status", "GET", "/api/cloudflare/status", &[], b"", &m);
        assert!(dobj.is_dir());
        same_with(&mut t, "root", "POST", "/api/cloudflare", &[("Accept-Encoding", "deflate")], b"", &m);
        t.same("OPTIONS", "OPTIONS", "/api/cloudflare/config", &[], b"");
        for (label, body) in [
            ("no body", &b""[..]), ("empty token", br#"{"token":"  "}"#), ("pass", br#"{"token":"1x00000000000000000000AA"}"#),
            ("pass alt key", br#"{"cf-turnstile-response":"cf_test_pass_token"}"#), ("fail", br#"{"cf_turnstile_response":"2x00000000000000000000AB"}"#),
            ("timeout", br#"{"token":"3x00000000000000000000FF"}"#), ("list", b"[1]"), ("false", br#"{"token":false}"#),
        ] {
            if keys || label == "no body" || label == "pass" {
                let (p, r) = same_with(&mut t, label, "POST", "/api/cloudflare/turnstile/verify", json, body, &m);
                if let Some(c) = r.header("set-cookie") {
                    // The token is signed with the master pepper and names the client address.
                    let tok = &c["cf_clearance=".len()..c.find(';').unwrap()];
                    let (enc, sig) = tok.split_once('.').unwrap();
                    let pepper = crate::core::supabase_local::sha256_hex(b"l8_auth_master_pepper_pqc_HASHCOD_PQC_MASTER_PEPPER_V1_2026_STABLE_SUPABASE_PERSISTENCE");
                    assert_eq!(sig, crate::core::supabase_local::hmac_sha256_hex(pepper.as_bytes(), enc.as_bytes()));
                    use base64::Engine;
                    let payload: serde_json::Value = serde_json::from_slice(&base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(enc).unwrap()).unwrap();
                    let ptok = p.header("set-cookie").unwrap();
                    let penc = &ptok["cf_clearance=".len()..ptok.find('.').unwrap()];
                    let pp: serde_json::Value = serde_json::from_slice(&base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(penc).unwrap()).unwrap();
                    assert_eq!(payload["ip"], pp["ip"]);
                }
            }
        }
        // Cloudflare's own check, odd tokens, and paths api.php hands to later handlers stay in PHP.
        if keys {
            assert!(t.is_php("POST", "/api/cloudflare/turnstile/verify", json, br#"{"token":"real-token"}"#));
            assert!(t.is_php("POST", "/api/cloudflare/turnstile/verify", json, br#"{"token":["x"]}"#));
        }
        assert!(t.is_php("GET", "/api/cloudflare/turnstile/verify", &[], b""));
        assert!(super::route_for("/api/cloudflare/other").is_none());
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// threat-intel.php routes

#[test]
fn parity_threat_intel() {
    need_php!();
    let _g = guard();
    let app = app();
    let mut t = Pair::new(&app, &[]);
    let m = |s: &str| mask(s);
    let json: &[(&str, &str)] = &[("Content-Type", "application/json")];
    let dir = app.app.join("data_storage/security/telemetry");
    for target in ["/api/security/threat-telemetry", "/api/threat/telemetry", "/api/security/threat-intel", "/api/threat/status"] {
        same_with(&mut t, target, "GET", target, &[("Accept-Encoding", "gzip")], b"", &m);
    }
    assert!(dir.is_dir());
    // Files written by PHP's checks, plus edge values.
    let events: Vec<String> = (0..60).map(|i| format!(r#"{{"id":"e{i}","score":{i},"ip":"203.0.113.{i}","ratio":0.5,"ua":"ñ/x"}}"#)).collect();
    std::fs::write(dir.join("threat_events.json"), format!("[{}]", events.join(","))).unwrap();
    std::fs::write(dir.join("threat_stats.json"), r#"{"total_checks":9,"cache_hits":2,"cache_misses":1,"blocked":3,"extra":{"a":1.25}}"#).unwrap();
    std::fs::write(dir.join("honeypot_bans.json"), r#"{"1.2.3.4":{"ip":"1.2.3.4","ban_expires":1}}"#).unwrap();
    for target in ["/api/threat/telemetry", "/api/threat/status"] {
        same_with(&mut t, target, "POST", target, &[], b"", &m);
    }
    std::fs::write(dir.join("threat_stats.json"), r#"{"cache_hits":0,"cache_misses":0}"#).unwrap();
    std::fs::write(dir.join("threat_events.json"), "[]").unwrap();
    std::fs::write(dir.join("honeypot_bans.json"), "0").unwrap();
    same_with(&mut t, "zero stats", "GET", "/api/threat/telemetry", &[], b"", &m);
    std::fs::write(dir.join("threat_stats.json"), "[]").unwrap();
    same_with(&mut t, "list stats", "GET", "/api/threat/telemetry", &[], b"", &m);
    // Merges and casts PHP does its own way.
    for (file, raw) in [("threat_stats.json", r#"{"cache_hits":"2","cache_misses":1}"#), ("threat_stats.json", r#"[1]"#), ("threat_events.json", r#"{"a":1}"#)] {
        std::fs::write(dir.join(file), raw).unwrap();
        assert!(t.is_php("GET", "/api/threat/telemetry", &[], b""), "{raw}");
        std::fs::write(dir.join(file), "[]").unwrap();
    }
    // The reputation check.
    same_with(&mut t, "GET check", "GET", "/api/threat/check-ip", &[], b"", &m);
    for (label, body) in [("private", &br#"{"ip":"10.1.2.3"}"#[..]), ("loopback", br#"{"ip":" ::1 "}"#), ("invalid", br#"{"ip":"not-an-ip"}"#), ("doc range", br#"{"ip":"203.0.113.9","force_refresh":true}"#), ("number", br#"{"ip":5}"#)] {
        same_with(&mut t, label, "POST", "/api/security/reputation-check", json, body, &m);
    }
    // The client's own address, whose record PHP's entry check stored on first sight.
    same_with(&mut t, "own address", "POST", "/api/threat/check-ip", json, b"{}", &m);
    same_with(&mut t, "own address (bad JSON)", "POST", "/api/threat/check-ip", json, b"{", &m);
    assert!(t.is_php("POST", "/api/threat/check-ip", json, br#"{"bypass_cache":1}"#));
    assert!(t.is_php("POST", "/api/threat/check-ip", json, br#"{"ip":"8.8.8.8"}"#));
    assert!(t.is_php("POST", "/api/threat/check-ip", json, br#"{"ip":["8.8.8.8"]}"#));
    assert!(super::route_for("/api/honeypot/debug").is_none());
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/do/*

/// Runs the same requests on one side from the same starting files; returns the masked answers and what was left in
/// `dirs` (contents sorted, since some names are random).
pub fn run_side(t: &mut Pair, rust_side: bool, steps: &[(&str, &str, &[(&str, &str)], &[u8])], app: &App, dirs: &[&str], f: &dyn Fn(&str) -> String) -> (Vec<(u16, Vec<String>, String)>, Vec<Vec<String>>) {
    for d in dirs {
        reset(&app.app.join(d));
    }
    let mut answers = Vec::new();
    for (method, target, extra, body) in steps {
        let ip = t.ip();
        let h = Pair::headers(&ip, extra);
        let mut resp = if rust_side {
            match rust(&t.st, method, target, &h, body) {
                Out::Reply(r) => r,
                Out::Php => panic!("{method} {target}: Rust handed the request to PHP"),
            }
        } else {
            t.php.send(method, target, &h, body)
        };
        resp.body = crate::core::api_php::decoded(&resp.headers, &resp.body);
        let heads = normalized(&resp).into_iter().filter(|l| !l.starts_with("content-length:")).map(|l| f(&l)).collect();
        answers.push((resp.status, heads, f(&String::from_utf8_lossy(&resp.body))));
    }
    let files = dirs.iter().map(|d| {
        let mut v: Vec<String> = files_under(&app.app.join(d)).into_iter().map(|(n, b)| format!("{}\n{}", f(&n), f(&String::from_utf8_lossy(&b)))).collect();
        v.sort();
        v
    }).collect();
    (answers, files)
}

pub fn compare_sides(t: &mut Pair, steps: &[(&str, &str, &[(&str, &str)], &[u8])], app: &App, dirs: &[&str], f: &dyn Fn(&str) -> String) {
    let (pa, pf) = run_side(t, false, steps, app, dirs, f);
    let (ra, rf) = run_side(t, true, steps, app, dirs, f);
    for (i, (p, r)) in pa.iter().zip(ra.iter()).enumerate() {
        let (m, target, ..) = steps[i];
        assert_eq!(r.0, p.0, "{m} {target}: status (PHP {})", p.2);
        assert_eq!(r.1, p.1, "{m} {target}: headers");
        assert_eq!(r.2, p.2, "{m} {target}: body");
    }
    eprintln!("compared {} answers, files {:?}", pa.len(), pf.iter().map(Vec::len).collect::<Vec<_>>());
    for (i, (p, r)) in pf.iter().zip(rf.iter()).enumerate() {
        assert_eq!(r, p, "files under {}", dirs[i]);
    }
}

#[test]
fn parity_durable_objects() {
    need_php!();
    let _g = guard();
    let app = app();
    let mut t = Pair::new(&app, &[]);
    let m = |s: &str| {
        let s = mask_hex_after(&mask_hex_after(&mask(s), "act_", 16), "mut_<U>_", 12);
        mask_hex_after(&s, "\"id\": \"", 64)
    };
    let j: &[(&str, &str)] = &[("Content-Type", "application/json")];
    let jk: &[(&str, &str)] = &[("Content-Type", "application/json"), ("X-Account-Key", "team_alpha")];
    let room = r#"{"namespace":"room","name":"lobby","path":"/storage/put","key":"title","value":{"a":[1,2.5,"ñ/"],"b":{}}}"#;
    let steps: Vec<(&str, &str, &[(&str, &str)], &[u8])> = vec![
        ("GET", "/api/do/namespaces", &[], b""),
        ("POST", "/api/do/classes", jk, b""),
        ("POST", "/api/do/id-from-name", j, br#"{"namespace":"counter","name":"hits"}"#),
        ("POST", "/api/do/id-from-name", jk, b"5"),
        ("GET", "/api/do/id-from-name", j, b""),
        ("POST", "/api/do/fetch", j, br#"{"namespace":"room"}"#),
        ("POST", "/api/do/fetch", j, room.as_bytes()),
        ("POST", "/api/do/fetch", j, br#"{"namespace":"room","name":"lobby","path":"/storage/put","key":7,"value":"seven"}"#),
        ("POST", "/api/do/fetch", j, br#"{"namespace":"room","name":"lobby","path":"/storage/put","key":"","value":1}"#),
        ("POST", "/api/do/fetch", j, br#"{"namespace":"room","name":"lobby","path":"/storage/get","key":"title"}"#),
        ("GET", "/api/do/fetch?key=7", j, br#"{"namespace":"room","name":"lobby","path":"/storage"}"#),
        ("POST", "/api/do/fetch?prefix=ti", j, br#"{"namespace":"room","name":"lobby","path":"/storage/get"}"#),
        ("POST", "/api/do/fetch", j, br#"{"namespace":"room","name":"lobby","path":"/state"}"#),
        ("POST", "/api/do/fetch", j, br#"{"namespace":"room","name":"lobby","path":"/storage/delete","key":"missing"}"#),
        ("DELETE", "/api/do/fetch?key=7", j, br#"{"namespace":"room","name":"lobby","path":"/storage"}"#),
        ("POST", "/api/do/rpc", j, br#"{"namespace":"counter","id":"ABCDEF0123","method":"nope"}"#),
        ("PUT", "/api/do/rpc", j, br#"{"namespace":"counter","id":"ABCDEF0123","method":"increment"}"#),
        ("POST", "/api/do/fetch", j, br#"{"namespace":"weird ns!","id":"zz-not-hex","path":"/x"}"#),
        ("GET", "/api/do/inspect?namespace=room&name=lobby", &[], b""),
        ("GET", "/api/do/state?id=0011", &[("Accept-Encoding", "gzip")], b""),
        ("GET", "/api/do/state?name=0", &[], b""),
        ("GET", "/api/do/list", &[], b""),
        ("POST", "/api/do/alarm/dispatch", &[], b""),
        ("GET", "/api/do", &[], b""),
        ("GET", "/api/do/nothing", &[("Accept-Encoding", "deflate")], b""),
    ];
    compare_sides(&mut t, &steps, &app, &["data_storage/durable_objects", "data_storage/activity_logs", "data_storage/sync_queue"], &m);
    // Alarms due: records written directly, one whose id names another file.
    let seed = |app: &App| {
        let d = app.app.join("data_storage/durable_objects/counter");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("aa.json"), r#"{"id":"aa","namespace":"counter","storage":{"count":3},"alarm_at":1000,"version":4,"account_key":"owner_1"}"#).unwrap();
        std::fs::write(d.join("bb.json"), r#"{"id":"cc","storage":[],"alarm_at":99999999999999}"#).unwrap();
        std::fs::write(d.join("dd.json"), r#"{"storage":[1,2],"alarm_at":"5"}"#).unwrap();
        std::fs::write(d.join(".hidden.json"), r#"{"alarm_at":1}"#).unwrap();
    };
    let steps: Vec<(&str, &str, &[(&str, &str)], &[u8])> = vec![("GET", "/api/do/list", &[], b""), ("GET", "/api/do/alarm/dispatch", &[], b""), ("GET", "/api/do/list", &[], b"")];
    let dirs = ["data_storage/activity_logs", "data_storage/sync_queue"];
    let ddir = app.app.join("data_storage/durable_objects");
    reset(&ddir);
    seed(&app);
    let (pa, pf) = run_side(&mut t, false, &steps, &app, &dirs, &m);
    let pfiles = tree(&ddir, &m);
    reset(&ddir);
    seed(&app);
    let (ra, rf) = run_side(&mut t, true, &steps, &app, &dirs, &m);
    assert_eq!(ra, pa);
    assert_eq!(rf, pf);
    assert_eq!(tree(&ddir, &m), pfiles);
    // PHP's cases.
    assert!(t.is_php("POST", "/api/do/rpc", j, br#"{"namespace":"counter","id":"ab","method":"Increment","params":[2]}"#));
    assert!(t.is_php("POST", "/api/do/fetch", j, br#"{"namespace":["x"],"id":"ab"}"#));
    assert!(t.is_php("POST", "/api/do/fetch", j, br#"{"id":"ab","path":"/storage/put","key":1.5}"#));
    assert!(t.is_php("POST", "/api/do/fetch", &[("Content-Type", "application/x-www-form-urlencoded")], b"id=ab"));
    assert!(t.is_php("GET", "/api/do/list", &[("Authorization", "Bearer 0123456789abcdef0123")], b""));
    assert!(t.is_php("GET", "/api/do/state?id[]=1", &[], b""));
    assert!(super::route_for("/api/download").is_none());
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/upload, /api/file/upload, /api/gateway/*

#[test]
fn parity_upload_gateway_unsigned() {
    need_php!();
    let _g = guard();
    let app = app();
    let mut t = Pair::new(&app, &[]);
    let m = |s: &str| mask(s);
    let multipart = "--XyZ\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.txt\"\r\nContent-Type: text/plain\r\n\r\nhola\r\n--XyZ--\r\n";
    for target in ["/api/upload", "/api/file/upload", "/api/gateway/send", "/api/gateway/share"] {
        same_with(&mut t, target, "POST", target, &[("Content-Type", "application/json")], br#"{"kind":"platform","content":"x"}"#, &m);
        same_with(&mut t, target, "POST", target, &[("Content-Type", "multipart/form-data; boundary=XyZ"), ("Accept-Encoding", "gzip")], multipart.as_bytes(), &m);
        same_with(&mut t, target, "POST", target, &[("Authorization", "Bearer short")], b"", &m);
        assert!(t.is_php("POST", target, &[("Authorization", "Bearer 0123456789abcdef0123")], b"{}"));
        assert!(t.is_php("GET", target, &[], b""));
    }
    assert!(!app.app.join("data_storage/gateway").exists());
}

#[test]
fn parity_gateway_claim_download() {
    need_php!();
    let _g = guard();
    let app = app();
    let mut t = Pair::new(&app, &[]);
    let m = |s: &str| mask_hex_after(&mask_hex_after(&mask(s), "act_", 16), "mut_<U>_", 12);
    let j: &[(&str, &str)] = &[("Content-Type", "application/json")];
    // Before anything is stored.
    same_with(&mut t, "no code", "GET", "/api/gateway/claim", &[], b"", &m);
    same_with(&mut t, "bad code", "POST", "/api/gateway/claim", j, br#"{"code":12345678}"#, &m);
    assert!(!app.app.join("data_storage/gateway").exists());
    same_with(&mut t, "unknown code", "GET", "/api/gateway/claim?code=abcd-efgh", &[("Accept-Encoding", "gzip")], b"", &m);
    assert!(app.app.join("data_storage/gateway/packs").is_dir());
    same_with(&mut t, "unknown download", "GET", "/api/gateway/download/ZZZZ-ZZZZ", &[], b"", &m);

    let seed = |app: &App| {
        let g = app.app.join("data_storage/gateway");
        std::fs::create_dir_all(g.join("packs")).unwrap();
        std::fs::write(g.join("codes.json"), r#"{"QWER-TYUP":{"code":"QWER-TYUP","transfer_id":"t1","status":"ready"},"ASDF-GHJK":"odd"}"#).unwrap();
        std::fs::write(g.join("transfers.json"), r#"{"t1":{"id":"t1","code":"QWER-TYUP","repo_name":"demo","user_repo":"owner/demo ñ","zip_name":"demo-QWERTYUP.zip","claim_count":2,"status":"ready","created_at":"2026-01-01T00:00:00+00:00"},"t2":{"id":"t2","code":"ASDF-GHJK","repo_name":"bundle","zip_name":"missing.zip"},"t3":{"code":"ZXCV-BNMM","repo_name":"noid"}}"#).unwrap();
        std::fs::write(g.join("packs/demo-QWERTYUP.zip"), b"PK\x05\x06zip-bytes\x00\x01").unwrap();
    };
    let steps: Vec<(&str, &str, &[(&str, &str)], &[u8])> = vec![
        ("GET", "/api/gateway/claim?code=qwer+tyup", &[], b""),
        ("POST", "/api/gateway/claim", j, br#"{"code":"asdf-ghjk"}"#),
        ("POST", "/api/gateway/claim?code=ZXCVBNMM", j, b"[]"),
        ("GET", "/api/gateway/download/QWER-TYUP", &[], b""),
        ("GET", "/api/gateway/download/t1", &[("Accept-Encoding", "gzip")], b""),
        ("GET", "/api/gateway/download/%51WER%2DTYUP", &[], b""),
        ("GET", "/api/gateway/download/t2", &[], b""),
        ("GET", "/api/gateway/download/nothing/here", &[], b""),
    ];
    let dirs = ["data_storage/activity_logs", "data_storage/sync_queue"];
    let gdir = app.app.join("data_storage/gateway");
    reset(&gdir);
    seed(&app);
    let (pa, pf) = run_side(&mut t, false, &steps, &app, &dirs, &m);
    let pg = tree(&gdir, &m);
    reset(&gdir);
    seed(&app);
    let (ra, rf) = run_side(&mut t, true, &steps, &app, &dirs, &m);
    for (i, (p, r)) in pa.iter().zip(ra.iter()).enumerate() {
        assert_eq!(r, p, "{} {}", steps[i].0, steps[i].1);
    }
    assert_eq!(rf, pf);
    assert_eq!(tree(&gdir, &m), pg);
    assert!(pf[0].len() == 1 && pf[1].len() == 6, "{:?}", pf.iter().map(Vec::len).collect::<Vec<_>>());
    // PHP's cases.
    assert!(t.is_php("GET", "/api/gateway/claim?code[]=x", &[], b""));
    assert!(t.is_php("POST", "/api/gateway/claim", &[("Content-Type", "application/x-www-form-urlencoded")], b"code=QWERTYUP"));
    assert!(t.is_php("POST", "/api/gateway/claim", j, br#"{"code":["QWERTYUP"]}"#));
    assert!(t.is_php("GET", "/api/gateway/claim?code=QWERTYUP", &[("Authorization", "Bearer 0123456789abcdef0123")], b""));
    assert!(t.is_php("HEAD", "/api/gateway/download/t1", &[], b""));
    assert!(t.is_php("PUT", "/api/gateway/claim", &[], b""));
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/pdf-extract*

fn mp(parts: &[(&str, Option<&str>, &[u8])]) -> Vec<u8> {
    let mut b = Vec::new();
    for (name, filename, data) in parts {
        b.extend_from_slice(b"--BnD\r\n");
        match filename {
            Some(f) => b.extend_from_slice(format!("Content-Disposition: form-data; name=\"{name}\"; filename=\"{f}\"\r\nContent-Type: application/pdf\r\n\r\n").as_bytes()),
            None => b.extend_from_slice(format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes()),
        }
        b.extend_from_slice(data);
        b.extend_from_slice(b"\r\n");
    }
    b.extend_from_slice(b"--BnD--\r\n");
    b
}

#[test]
fn parity_pdf_extract() {
    need_php!();
    let _g = guard();
    let app = app();
    // The extractor's programs: a jar file and a "java" that exits with 0 (process environment, read by both sides).
    let jar = app.app.join("odl.jar");
    std::fs::write(&jar, b"jar").unwrap();
    let jar_s = jar.display().to_string();
    for (java, want) in [("/bin/true", true), ("/bin/false", false), ("/nonexistent/java", false)] {
        std::env::set_var("OPENDATALOADER_JAR", &jar_s);
        std::env::set_var("JAVA_BIN", java);
        let mut t = Pair::new(&app, &[("OPENDATALOADER_JAR", &jar_s), ("JAVA_BIN", java)]);
        let (p, _) = same_with(&mut t, java, "GET", "/api/pdf-extract/status", &[], b"", &|s: &str| s.to_string());
        assert_eq!(p.json()["available"], serde_json::json!(want));
    }
    std::env::set_var("OPENDATALOADER_JAR", "/nonexistent.jar");
    let mut t = Pair::new(&app, &[("OPENDATALOADER_JAR", "/nonexistent.jar"), ("JAVA_BIN", "/bin/true")]);
    let m = |s: &str| s.to_string();
    same_with(&mut t, "no jar", "GET", "/api/pdf-extract/status", &[("Accept-Encoding", "gzip")], b"", &m);
    for (label, method, target) in [("POST status", "POST", "/api/pdf-extract/status"), ("GET root", "GET", "/api/pdf-extract"), ("other", "GET", "/api/pdf-extract/x")] {
        same_with(&mut t, label, method, target, &[], b"", &m);
    }
    let ct: &[(&str, &str)] = &[("Content-Type", "multipart/form-data; boundary=BnD")];
    let pdf: &[u8] = b"%PDF-1.7 tiny";
    let cases: Vec<(&str, &[(&str, &str)], Vec<u8>)> = vec![
        ("no body", &[], Vec::new()),
        ("json", &[("Content-Type", "application/json")], b"{\"file\":1}".to_vec()),
        ("form", &[("Content-Type", "application/x-www-form-urlencoded")], b"file=x&pages=1".to_vec()),
        ("no file part", ct, mp(&[("pages", None, b"1")])),
        ("file as field", ct, mp(&[("file", None, pdf)])),
        ("empty filename", ct, mp(&[("file", Some(""), pdf)])),
        ("not a pdf", ct, mp(&[("file", Some("a.pdf"), b"PK\x03\x04zip")])),
        ("bad pages", ct, mp(&[("file", Some("a.pdf"), pdf), ("pages", None, b"1,,2")])),
        ("too many pages", ct, mp(&[("file", Some("a.pdf"), pdf), ("pages", None, "1,".repeat(20).trim_end_matches(',').to_string().add(",9").as_bytes())])),
        ("pages last wins", ct, mp(&[("pages", None, b"1"), ("file", Some("a.pdf"), pdf), ("pages", None, b" 123456 ")])),
    ];
    for (label, h, body) in &cases {
        same_with(&mut t, label, "POST", "/api/pdf-extract", h, body, &m);
    }
    // Valid uploads (rate limit in APCu, then the extractor) and bodies read only by PHP's parser.
    assert!(t.is_php("POST", "/api/pdf-extract", ct, &mp(&[("file", Some("a.pdf"), pdf), ("pages", None, b"1-3,5")])));
    same_with(&mut t, "empty file", "POST", "/api/pdf-extract", ct, &mp(&[("file", Some("a.pdf"), b"")]), &m);
    assert!(t.is_php("POST", "/api/pdf-extract", ct, &mp(&[("file[]", Some("a.pdf"), pdf)])));
    assert!(t.is_php("POST", "/api/pdf-extract", &[("Content-Type", "Multipart/Form-Data; boundary=BnD")], &mp(&[("file", Some("a.pdf"), b"x")])));
    std::env::remove_var("OPENDATALOADER_JAR");
    std::env::remove_var("JAVA_BIN");
}

use std::ops::Add;
