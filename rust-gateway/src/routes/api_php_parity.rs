//! Parity tests of the routes ported out of api.php (batch 2) against the real PHP, with the harness of `parity_r4`:
//! the repository's PHP files run under `php -S … router.php` in a scratch app directory, and each request is sent to
//! PHP and to the Rust handler (with the router's period guard off on both sides). Compressed answers are compared
//! after decompression, with the same `Content-Encoding`.

use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::parity_r4::*;

static IPS: AtomicUsize = AtomicUsize::new(0);

/// A client address of its own for each scenario, so rate buckets start empty on both sides.
pub fn fresh_ip() -> String {
    let n = IPS.fetch_add(1, Ordering::SeqCst);
    format!("198.51.{}.{}", 100 + (std::process::id() as usize % 50), 10 + n % 240)
}

macro_rules! need_php {
    () => {
        if !php_available() {
            eprintln!("php not on PATH: parity test skipped");
            return;
        }
    };
}

pub fn repo_root() -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
}

/// Links a repository directory into the scratch app.
pub fn link(app: &App, name: &str) {
    let to = app.app.join(name);
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::os::unix::fs::symlink(repo_root().join(name), to).unwrap();
}

/// Lets PHP create its SQLite index (the Rust side hands the request to PHP until it exists).
pub fn warm(php: &Php, ip: &str) {
    let h: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", ip)];
    let r = php.send("GET", "/api/tokens/status", &h, b"");
    assert_eq!(r.status, 404);
}

/// Sends the request to both sides and compares them (bodies decompressed); returns PHP's answer, decompressed.
pub fn same(php: &Php, st: &crate::State, label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> Resp {
    let mut p = php.send(method, target, headers, body);
    let mut r = rust(st, method, target, headers, body).reply();
    assert_eq!(r.header("content-encoding"), p.header("content-encoding"), "{label}: content-encoding");
    p.body = crate::core::api_php::decoded(&p.headers, &p.body);
    r.body = crate::core::api_php::decoded(&r.headers, &r.body);
    assert_same(label, &p, &r);
    p
}

pub fn is_php(st: &crate::State, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8]) -> bool {
    matches!(rust(st, method, target, headers, body), Out::Php)
}

/// Both sides of one scratch app, with a client address that changes every few requests (each pair of requests counts
/// four times against the shared API budget of 40 per 10 s) and is first seen by PHP (the reputation check of a new
/// address is PHP's).
pub struct Pair {
    pub php: Php,
    pub st: crate::State,
    ip: String,
    uses: usize,
}

impl Pair {
    pub fn new(app: &App, extra: &[(&str, &str)]) -> Pair {
        let php = app.php(extra);
        let st = state(app.env(), None);
        let ip = fresh_ip();
        warm(&php, &ip);
        Pair { php, st, ip, uses: 0 }
    }

    /// The address for the next request (a new, warmed one when the budget is close).
    pub fn ip(&mut self) -> String {
        if self.uses >= 6 {
            self.ip = fresh_ip();
            warm(&self.php, &self.ip);
            self.uses = 0;
        }
        self.uses += 1;
        self.ip.clone()
    }

    pub fn headers<'a>(ip: &'a str, extra: &[(&'a str, &'a str)]) -> Vec<(&'a str, &'a str)> {
        let mut h = vec![("Host", HOST), ("X-Forwarded-For", ip)];
        h.extend_from_slice(extra);
        h
    }

    pub fn same(&mut self, label: &str, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8]) -> Resp {
        let ip = self.ip();
        let h = Pair::headers(&ip, extra);
        same(&self.php, &self.st, label, method, target, &h, body)
    }

    pub fn is_php(&mut self, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8]) -> bool {
        let ip = self.ip();
        let h = Pair::headers(&ip, extra);
        is_php(&self.st, method, target, &h, body)
    }
}

pub fn files_under(dir: &Path) -> Vec<(String, Vec<u8>)> {
    let mut out = Vec::new();
    fn walk(base: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(base, &p, out);
            } else {
                out.push((p.strip_prefix(base).unwrap().display().to_string(), std::fs::read(&p).unwrap_or_default()));
            }
        }
    }
    walk(dir, dir, &mut out);
    out.sort();
    out
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/agents

#[test]
fn parity_agents() {
    need_php!();
    let _g = guard();
    let app = App::new();
    // The catalogue: the repository's files plus a few that exercise the edges.
    let dir = app.app.join("toolkit/agency-agents/engineering");
    std::fs::create_dir_all(&dir).unwrap();
    for e in std::fs::read_dir(repo_root().join("toolkit/agency-agents/engineering")).unwrap().flatten() {
        std::fs::copy(e.path(), dir.join(e.file_name())).unwrap();
    }
    std::fs::write(dir.join("engineering-zz-edge-case.md"), "intro\n#   \n<p>Rol:\n\n  Probador <b>de</b> casos</p>\n<?php echo 1; ?>").unwrap();
    std::fs::create_dir_all(dir.join("folder.md")).unwrap();
    std::fs::write(dir.join("notes.txt"), "x").unwrap();
    let mut t = Pair::new(&app, &[]);
    for target in [
        "/api/agents", "/api/agents?q=DATA", "/api/agents?q=", "/api/agents?query=review&q=", "/api/agents?search=nothing-matches", "/api/agents?q=+probador+",
        "/api/agents/get?file=engineering-ai-engineer.md", "/api/agents/get?file=nope.md", "/api/agents/get?file=../../../api.php", "/api/agents/get?file=0",
        "/api/agents/get", "/api/agents/get?file=folder.md", "/api/agents/other?q=edge", "/api/agents/get?file=..",
    ] {
        t.same(target, "GET", target, &[], b"");
    }
    t.same("POST", "POST", "/api/agents?q=edge", &[], b"{}");
    for coding in ["gzip, deflate, br", "deflate"] {
        t.same(coding, "GET", "/api/agents?q=engineer", &[("Accept-Encoding", coding)], b"");
    }
    t.same("OPTIONS", "OPTIONS", "/api/agents", &[], b"");
    // A preview cut inside a character: PHP's json_encode fails and the body is empty.
    std::fs::write(dir.join("engineering-zzz-cut.md"), format!("{}ñ tail", "a".repeat(239))).unwrap();
    let p = t.same("invalid UTF-8", "GET", "/api/agents", &[], b"");
    assert!(p.body.is_empty());
    t.same("filtered out", "GET", "/api/agents?q=probador", &[], b"");
    // Array syntax in the query stays with PHP.
    assert!(t.is_php("GET", "/api/agents/get?file[]=x", &[], b""));
}


// ---------------------------------------------------------------------------------------------------------------------
// /api/forms-library/*

#[test]
fn parity_forms_library() {
    need_php!();
    let _g = guard();
    let app = App::new();
    link(&app, "assets");
    let mut t = Pair::new(&app, &[]);
    for target in [
        "/api/forms-library/A01", "/api/forms-library/A01?download=1", "/api/forms-library/A01?download=yes", "/api/forms-library/U01",
        "/api/forms-library/Z01", "/api/forms-library/A1", "/api/forms-library/A0001", "/api/forms-library/", "/api/forms-library/a01",
        "/api/forms-library/H100", "/api/forms-library/A01/x",
    ] {
        let p = t.same(target, "GET", target, &[("Accept-Encoding", "gzip")], b"");
        if target == "/api/forms-library/A01" {
            assert_eq!((p.status, p.header("content-type")), (200, Some("application/pdf")));
        }
    }
    for method in ["POST", "DELETE", "OPTIONS"] {
        t.same(method, method, "/api/forms-library/A01", &[("Accept-Encoding", "deflate")], b"");
    }
    t.same("plain", "GET", "/api/forms-library/Q99", &[], b"");
    assert!(t.is_php("GET", "/api/forms-library/A01?download[]=1", &[], b""));
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/drawdb-share/gists

/// A gist file with the random parts (ids, versions, times) masked.
fn masked_gist(raw: &[u8]) -> String {
    let mut s = String::from_utf8(raw.to_vec()).unwrap();
    for key in ["\"version\":\"", "\"committed_at\":\"", "\"created\":\"", "\"id\":\""] {
        let mut from = 0;
        while let Some(i) = s[from..].find(key) {
            let start = from + i + key.len();
            let end = start + s[start..].find('"').unwrap();
            s.replace_range(start..end, "<X>");
            from = start + 3;
        }
    }
    s
}

#[test]
fn parity_drawdb_share() {
    need_php!();
    let _g = guard();
    let app = App::new();
    let mut t = Pair::new(&app, &[]);
    let dir = app.app.join("data_storage/drawdb-share");
    let o: &[(&str, &str)] = &[("Origin", "http://app.test")];
    let oc: &[(&str, &str)] = &[("Origin", "http://app.test"), ("Content-Type", "application/json")];
    // Errors before anything is stored.
    t.same("GET no id", "GET", "/api/drawdb-share/gists", &[], b"");
    t.same("GET bad id", "GET", "/api/drawdb-share/gists/xyz", &[], b"");
    assert!(!dir.exists());
    t.same("cross-site", "POST", "/api/drawdb-share/gists", &[("Origin", "https://evil.test")], b"{}");
    t.same("invalid JSON", "POST", "/api/drawdb-share/gists", oc, b"{");
    t.same("scalar JSON", "POST", "/api/drawdb-share/gists", oc, b"12");
    t.same("bad filename", "POST", "/api/drawdb-share/gists", oc, br#"{"filename":"x.json","content":"a"}"#);
    t.same("empty content", "POST", "/api/drawdb-share/gists", oc, br#"{"filename":"share.json","content":""}"#);
    t.same("PUT", "PUT", "/api/drawdb-share/gists", o, b"");
    let nothing = "/api/drawdb-share/gists/0123456789abcdef0123456789abcdef";
    t.same("GET missing", "GET", nothing, &[("Accept-Encoding", "gzip")], b"");
    assert!(dir.is_dir(), "the directory is made for a valid id");
    // A new gist on each side: same answer but the id, same file shape and mode.
    let create = r#"{"filename":"share.json","content":"{\"tables\":[\"a/b\",\"ñ\"]}"}"#.as_bytes();
    let ip = t.ip();
    let h = Pair::headers(&ip, oc);
    let p = t.php.send("POST", "/api/drawdb-share/gists", &h, create);
    let r = rust(&t.st, "POST", "/api/drawdb-share/gists", &h, create).reply();
    let pid = p.json()["data"]["id"].as_str().unwrap().to_string();
    let rid = r.json()["data"]["id"].as_str().unwrap().to_string();
    assert_eq!((p.status, normalized(&p)), (r.status, normalized(&r)));
    assert_eq!(String::from_utf8_lossy(&p.body).replace(&pid, "<ID>"), String::from_utf8_lossy(&r.body).replace(&rid, "<ID>"));
    let pfile = dir.join(format!("{pid}.json"));
    let rfile = dir.join(format!("{rid}.json"));
    assert_eq!(masked_gist(&std::fs::read(&pfile).unwrap()), masked_gist(&std::fs::read(&rfile).unwrap()));
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(std::fs::metadata(&rfile).unwrap().permissions().mode() & 0o777, 0o600);
    // Each side reads the other's gist.
    for id in [&pid, &rid] {
        t.same("GET gist", "GET", &format!("/api/drawdb-share/gists/{id}"), &[], b"");
    }
    // A gist with history, copied so that each side changes its own copy.
    let mut versions = Vec::new();
    for i in 0..100 {
        versions.push(serde_json::json!({"version": format!("{:020x}", i), "committed_at": format!("2026-12-01T00:00:{:02}Z", i % 60), "content": format!("v{i}")}));
    }
    let doc = serde_json::json!({"created": "2026-12-01T00:00:00Z", "files": {"versionned.json": versions, "share.json": [{"version": "ffffffffffffffffffff", "committed_at": "2026-12-02T00:00:00Z", "content": "s"}]}});
    let base = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    std::fs::write(dir.join(format!("{base}.json")), crate::core::phpjson::encode(&doc, crate::core::phpjson::UNICODE_SLASHES)).unwrap();
    let g = |s: &str| format!("/api/drawdb-share/gists/{base}{s}");
    for (label, target) in [
        ("latest", g("")),
        ("one version", g("/00000000000000000005")),
        ("other file version", g("/ffffffffffffffffffff")),
        ("missing version", g("/0000000000000000000z")),
        ("missing version hex", g("/aaaaaaaaaaaaaaaaaaaa")),
        ("versions", g("/file-versions/versionned.json")),
        ("versions page", g("/file-versions/versionned.json?limit=7&cursor=90")),
        ("versions end", g("/file-versions/versionned.json?limit=500&cursor=60")),
        ("versions odd", g("/file-versions/versionned.json?limit=abc&cursor=-4")),
        ("versions exp", g("/file-versions/versionned.json?limit=1e1&cursor=2.9")),
        ("versions bad file", g("/file-versions/x.json")),
        ("compare", g("/file/versionned.json/compare/00000000000000000001/00000000000000000002")),
        ("compare null", g("/file/versionned.json/compare/00000000000000000001/null")),
        ("compare b missing", g("/file/versionned.json/compare/00000000000000000001/zz")),
        ("compare a missing", g("/file/versionned.json/compare/zz/null")),
        ("unknown", g("/what/ever")),
        ("trailing slash", g("/")),
    ] {
        t.same(label, "GET", &target, &[], b"");
    }
    let patches: Vec<(&str, &[u8])> = vec![
        ("add version (drops the oldest)", r#"{"filename":"versionned.json","content":"new / ñ"}"#.as_bytes()),
        ("add empty", br#"{"filename":"share.json","content":""}"#),
        ("content not a string", br#"{"filename":"share.json","content":5}"#),
        ("bad file", br#"{"filename":"nope","content":"x"}"#),
        ("remove one file", br#"{"filename":"share.json"}"#),
        ("remove the last file", br#"{"filename":"versionned.json","content":null}"#),
        ("list body", br#"["share.json"]"#),
    ];
    let source = std::fs::read(dir.join(format!("{base}.json"))).unwrap();
    let (pa, ra) = ("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "cccccccccccccccccccccccccccccccc");
    std::fs::write(dir.join(format!("{pa}.json")), &source).unwrap();
    std::fs::write(dir.join(format!("{ra}.json")), &source).unwrap();
    for (label, body) in patches {
        let ip = t.ip();
        let h = Pair::headers(&ip, oc);
        let mut p = t.php.send("PATCH", &format!("/api/drawdb-share/gists/{pa}"), &h, body);
        let mut r = rust(&t.st, "PATCH", &format!("/api/drawdb-share/gists/{ra}"), &h, body).reply();
        p.body = crate::core::api_php::decoded(&p.headers, &p.body);
        r.body = crate::core::api_php::decoded(&r.headers, &r.body);
        assert_same(label, &p, &r);
        let (pf, rf) = (std::fs::read(dir.join(format!("{pa}.json"))), std::fs::read(dir.join(format!("{ra}.json"))));
        assert_eq!(pf.is_ok(), rf.is_ok(), "{label}: file kept or deleted");
        if let (Ok(pf), Ok(rf)) = (pf, rf) {
            assert_eq!(masked_gist(&pf), masked_gist(&rf), "{label}: file");
        }
    }
    // Other methods.
    std::fs::write(dir.join(format!("{pa}.json")), &source).unwrap();
    std::fs::write(dir.join(format!("{ra}.json")), &source).unwrap();
    t.same("POST with id", "POST", &format!("/api/drawdb-share/gists/{pa}"), oc, b"{}");
    t.same("PATCH two parts", "PATCH", &format!("/api/drawdb-share/gists/{pa}/x"), oc, b"{}");
    t.same("PUT id", "PUT", &format!("/api/drawdb-share/gists/{pa}"), o, b"");
    t.same("PATCH missing", "PATCH", nothing, oc, br#"{"filename":"share.json"}"#);
    t.same("DELETE", "DELETE", &format!("/api/drawdb-share/gists/{pa}"), o, b"");
    assert!(!dir.join(format!("{pa}.json")).exists());
    t.same("DELETE again", "DELETE", &format!("/api/drawdb-share/gists/{pa}"), &[("Origin", "http://app.test"), ("Accept-Encoding", "deflate")], b"");
    // What stays with PHP.
    std::fs::write(dir.join(format!("{pa}.json")), br#"{"files":{"share.json":"not a list"}}"#).unwrap();
    assert!(t.is_php("GET", &format!("/api/drawdb-share/gists/{pa}"), &[], b""));
    assert!(t.is_php("GET", &g("/file-versions/versionned.json?limit=1e30"), &[], b""));
    assert!(t.is_php("GET", &g("?limit[]=1"), &[], b""));
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/hashcod-craft

fn craft_key(token: &str) -> String {
    use sha2::Digest;
    let h: String = sha2::Sha256::digest(format!("hashcod-craft:v1:{token}").as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    h[..40].to_string()
}

/// The cookies of a signed-in account with an active period (`pro`: a paid Pro period, which brings Hashcod Craft).
fn craft_cookies(token: &str, pro: bool, session: bool) -> String {
    let now = crate::core::auth::now();
    let mut period = serde_json::json!({"kind": "platform-period-v1", "host": HOST, "state": "active", "days": 30, "expiresAt": now + 86400, "token": token});
    if pro {
        period["proExpiresAt"] = serde_json::json!(now + 86400);
    }
    let mut c = format!("hashcod_platform_period_v1={}", sealed(period));
    if session {
        let auth = serde_json::json!({"kind": "auth-v1", "host": HOST, "exp": now + 3600, "uid": "0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b", "email": "a@b.test"});
        c.push_str(&format!("; hashcod_auth_v1={}", sealed(auth)));
    }
    c
}

fn seed_craft(dir: &Path) {
    std::fs::create_dir_all(dir).unwrap();
    let idx = serde_json::json!({"docs": {
        "0123456789abcdef": {"name": "Uno.docx", "size": 6, "updatedAt": 1797000000, "autosave": true, "state": "{\"p\":1}"},
        "fedcba9876543210": {"name": "Dos / ñ.docx", "size": 4, "updatedAt": 1797000500, "autosave": false, "state": ""},
        "1234567890123456": {"name": "Tres.docx", "size": 5, "updatedAt": 1797000500, "autosave": true, "state": ""}
    }});
    std::fs::write(dir.join("index.json"), crate::core::phpjson::encode(&idx, crate::core::phpjson::UNICODE_SLASHES)).unwrap();
    std::fs::write(dir.join("0123456789abcdef.docx"), b"PK\x03\x04ab").unwrap();
    std::fs::write(dir.join("fedcba9876543210.docx"), b"PKzz").unwrap();
}

#[test]
fn parity_hashcod_craft() {
    need_php!();
    let _g = guard();
    let app = App::new();
    let mut t = Pair::new(&app, &[]);
    let root = app.app.join("data_storage/craft");
    let anon = craft_cookies("tok-anon", true, false);
    let free = craft_cookies("tok-free", false, true);
    t.same("no account: add-on required", "GET", "/api/hashcod-craft", &[("Cookie", &anon)], b"");
    t.same("not Pro: add-on required", "GET", "/api/hashcod-craft", &[("Cookie", &free), ("Accept-Encoding", "gzip")], b"");
    let (ta, tb) = ("token-php-side", "token-rust-side");
    let (ka, kb) = (craft_key(ta), craft_key(tb));
    let (ca, cb) = (craft_cookies(ta, true, true), craft_cookies(tb, true, true));
    t.same("PUT", "PUT", "/api/hashcod-craft", &[("Cookie", &ca)], b"");
    let p = t.same("empty list", "GET", "/api/hashcod-craft", &[("Cookie", &ca)], b"");
    assert_eq!(p.status, 200);
    assert!(root.join(&ka).is_dir());
    seed_craft(&root.join(&ka));
    seed_craft(&root.join(&kb));
    for target in [
        "/api/hashcod-craft", "/api/hashcod-craft?id=0123456789abcdef", "/api/hashcod-craft?id=1234567890123456", "/api/hashcod-craft?id=zz",
        "/api/hashcod-craft?id=", "/api/hashcod-craft?id=0123456789abcdef%0A", "/api/hashcod-craft?x=1",
    ] {
        for coding in ["", "gzip"] {
            let mut h = vec![("Cookie", ca.as_str())];
            if !coding.is_empty() {
                h.push(("Accept-Encoding", coding));
            }
            t.same(target, "GET", target, &h, b"");
        }
    }
    // Writes: PHP changes session A, Rust session B, both seeded alike; answers and files must match.
    let o = "http://app.test";
    let write = |t: &mut Pair, label: &str, ctype: &str, origin: &str, body: &[u8]| {
        let ip = t.ip();
        let ha = Pair::headers(&ip, &[("Cookie", ca.as_str()), ("Content-Type", ctype), ("Origin", origin)]);
        let hb = Pair::headers(&ip, &[("Cookie", cb.as_str()), ("Content-Type", ctype), ("Origin", origin)]);
        let mut p = t.php.send("POST", "/api/hashcod-craft", &ha, body);
        let mut r = rust(&t.st, "POST", "/api/hashcod-craft", &hb, body).reply();
        p.body = crate::core::api_php::decoded(&p.headers, &p.body);
        r.body = crate::core::api_php::decoded(&r.headers, &r.body);
        assert_same(label, &p, &r);
        assert_eq!(files_under(&root.join(&ka)), files_under(&root.join(&kb)), "{label}: files");
        p
    };
    write(&mut t, "cross-site", "application/json", "https://evil.test", br#"{"action":"clear"}"#);
    write(&mut t, "form", "text/plain", o, br#"{"action":"clear"}"#);
    write(&mut t, "invalid JSON", "application/json", o, b"{");
    write(&mut t, "unknown action", "application/json; charset=utf-8", o, br#"{"action":"nope"}"#);
    write(&mut t, "delete bad id", "application/json", o, br#"{"action":"delete","id":"x"}"#);
    write(&mut t, "delete", "application/json", o, br#"{"action":"delete","id":"0123456789abcdef"}"#);
    write(&mut t, "delete missing", "application/json", o, br#"{"action":"delete","id":"0000000000000000"}"#);
    write(&mut t, "recovery short code", "application/json", o, br#"{"action":"recovery.use","code":"abc"}"#);
    write(&mut t, "recovery unknown code", "application/json", o, br#"{"action":"recovery.use","code":"AAAAA-BBBBB-CCCCC-DDDDD"}"#);
    // A recovery code pointing at a third session with documents.
    let src = craft_key("token-source");
    seed_craft(&root.join(&src));
    std::fs::write(root.join(&src).join("aaaaaaaaaaaaaaaa.docx"), b"PK-new").unwrap();
    let mut idx: serde_json::Value = serde_json::from_slice(&std::fs::read(root.join(&src).join("index.json")).unwrap()).unwrap();
    idx["docs"]["aaaaaaaaaaaaaaaa"] = serde_json::json!({"name": "Nuevo.docx", "size": 6, "updatedAt": 1797001000, "autosave": false, "state": ""});
    std::fs::write(root.join(&src).join("index.json"), idx.to_string()).unwrap();
    let code = "QRSTU23456VWXYZ78ABC";
    use sha2::Digest;
    let h: String = sha2::Sha256::digest(code.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    std::fs::create_dir_all(root.join("_codes")).unwrap();
    std::fs::write(root.join("_codes").join(format!("{h}.json")), format!("{{\"key\":\"{src}\",\"created\":1797000000}}")).unwrap();
    let p = write(&mut t, "recovery use", "application/json", o, br#"{"action":"recovery.use","code":"qrstu-23456-vwxyz-78abc"}"#);
    assert_eq!(p.json()["copied"], serde_json::json!(2));
    write(&mut t, "clear", "application/json", o, br#"{"action":"clear"}"#);
    // recovery.create: a random code, the same shape on both sides.
    let codes_before = files_under(&root.join("_codes")).len();
    let ip = t.ip();
    let ha = Pair::headers(&ip, &[("Cookie", ca.as_str()), ("Content-Type", "application/json"), ("Origin", o)]);
    let p = t.php.send("POST", "/api/hashcod-craft", &ha, br#"{"action":"recovery.create"}"#);
    let r = rust(&t.st, "POST", "/api/hashcod-craft", &ha, br#"{"action":"recovery.create"}"#).reply();
    assert_eq!((p.status, normalized(&p)), (r.status, normalized(&r)));
    let (pc, rc) = (p.json()["code"].as_str().unwrap().to_string(), r.json()["code"].as_str().unwrap().to_string());
    assert!(pc.len() == 23 && rc.len() == 23 && rc.split('-').all(|g| g.len() == 5 && g.bytes().all(|b| b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789".contains(&b))));
    let codes = files_under(&root.join("_codes"));
    assert_eq!(codes.len(), codes_before + 2);
    let hr: String = sha2::Sha256::digest(rc.replace('-', "").as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    let stored: serde_json::Value = serde_json::from_slice(&codes.iter().find(|(n, _)| n == &format!("{hr}.json")).unwrap().1).unwrap();
    assert_eq!(stored["key"], serde_json::json!(ka));
    // What stays with PHP.
    assert!(t.is_php("POST", "/api/hashcod-craft", &[("Cookie", &ca), ("Content-Type", "multipart/form-data; boundary=x"), ("Origin", o)], b""));
    std::fs::write(root.join(&ka).join("index.json"), br#"{"docs":{"0123456789abcdef":{"name":5}}}"#).unwrap();
    assert!(t.is_php("GET", "/api/hashcod-craft", &[("Cookie", &ca)], b""));
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/prs/*, /api/backend-runtime/*, /api/platform/state, /api/file/get/*

#[test]
fn parity_prs_backend_runtime() {
    need_php!();
    let _g = guard();
    let app = App::new();
    let mut t = Pair::new(&app, &[]);
    for (method, target) in [("POST", "/api/prs/session"), ("POST", "/api/prs/share"), ("GET", "/api/prs/paste/PRS-AAAA-BBBB"), ("GET", "/api/prs/session"), ("POST", "/api/prs/lint?token=short")] {
        t.same(target, method, target, &[("Accept-Encoding", "gzip")], b"{}");
    }
    t.same("short bearer", "POST", "/api/prs/analyze", &[("Authorization", "Bearer abc"), ("Cookie", "l8_auth_session=0")], b"{}");
    assert!(t.is_php("POST", "/api/prs/session", &[("Authorization", "Bearer 0123456789abcdef0123")], b"{}"));
    assert!(t.is_php("POST", "/api/prs/session", &[("Authorization", "Basic x, bearer\t0123456789abcdef0123")], b"{}"));
    assert!(t.is_php("POST", "/api/prs/session", &[("Cookie", "l8_auth_session=0123456789abcdef0123")], b"{}"));
    assert!(t.is_php("GET", "/api/prs/paste/x?token=0123456789abcdef0123", &[], b""));
    // backend-runtime
    let xhr: &[(&str, &str)] = &[("Origin", "http://app.test"), ("X-Requested-With", "xmlhttprequest")];
    for (label, method, target, extra, body) in [
        ("other path", "GET", "/api/backend-runtime/nope", &[][..], &b""[..]),
        ("status by POST", "POST", "/api/backend-runtime/status", &[][..], &b"{}"[..]),
        ("run by GET", "GET", "/api/backend-runtime/run", &[][..], &b""[..]),
        ("run without XHR", "POST", "/api/backend-runtime/run", &[("Origin", "http://app.test")][..], &br#"{"task":"diagram-cleanup"}"#[..]),
        ("run cross-site", "POST", "/api/backend-runtime/run", &[("Origin", "https://evil.test"), ("X-Requested-With", "XMLHttpRequest")][..], &b"{}"[..]),
        ("unknown task", "POST", "/api/backend-runtime/run", xhr, &br#"{"task":"rm -rf"}"#[..]),
        ("no task", "POST", "/api/backend-runtime/run", xhr, &b"[1]"[..]),
        ("bad JSON", "POST", "/api/backend-runtime/run", xhr, &b"{"[..]),
    ] {
        t.same(label, method, target, extra, body);
        let mut gz = extra.to_vec();
        gz.push(("Accept-Encoding", "gzip, deflate"));
        t.same(label, method, target, &gz, body);
    }
    assert!(t.is_php("GET", "/api/backend-runtime/status", &[], b""));
    assert!(t.is_php("POST", "/api/backend-runtime/run", xhr, br#"{"task":"diagram-cleanup"}"#));
}

#[test]
fn parity_platform_state_file_get() {
    need_php!();
    let _g = guard();
    let app = App::new();
    let mut t = Pair::new(&app, &[]);
    for (label, method, target, extra) in [
        ("anonymous", "GET", "/api/platform/state", &[][..]),
        ("account key", "GET", "/api/session/state?account_key=team_01", &[][..]),
        ("bad account key", "GET", "/api/platform/state?account_key=a", &[("X-L8-Account", " acct-9 ")][..]),
        ("header key", "GET", "/api/platform/state", &[("X-Account-Key", "abc"), ("Accept-Encoding", "gzip")][..]),
        ("short token", "GET", "/api/platform/state", &[("Authorization", "Bearer short")][..]),
        ("POST", "POST", "/api/platform/state", &[("Content-Type", "application/json")][..]),
        ("PUT", "PUT", "/api/platform/state", &[][..]),
    ] {
        t.same(label, method, target, extra, br#"{"data":{"last_command":"ls"}}"#);
    }
    // The write rate limit (30 a minute, counted per process like PHP's APCu), then the session check; spaced to stay
    // within the API burst budget (40 per 10 s).
    let ip = fresh_ip();
    warm(&t.php, &ip);
    let h = Pair::headers(&ip, &[]);
    let mut statuses = Vec::new();
    // Up to 60 tries: under a loaded machine the sliding window can straddle a minute boundary and need a few more.
    for i in 0..60 {
        let label = format!("POST {i}");
        let status = same(&t.php, &t.st, &label, "POST", "/api/platform/state", &h, b"{}").status;
        statuses.push(status);
        if status == 429 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(550));
    }
    assert!(statuses.contains(&401) && statuses.contains(&429), "{statuses:?}");
    assert!(t.is_php("GET", "/api/platform/state", &[("Cookie", "l8_auth_session=0123456789abcdef0123")], b""));
    assert!(t.is_php("POST", "/api/platform/state", &[("Content-Type", "application/x-www-form-urlencoded")], b"account_key=abc"));
    // /api/file/get/*
    let stored = app.app.join("data_storage/f1.bin");
    std::fs::write(&stored, b"hello file").unwrap();
    let index = serde_json::json!({
        "f1": {"id": "f1", "filename": "uno.txt", "mime_type": "text/plain", "size_bytes": 10, "storage_path": stored.display().to_string()},
        "f2": {"id": "f2", "filename": "dos.txt", "mime_type": "text/plain", "size_bytes": 3, "storage_path": app.app.join("data_storage/missing.bin").display().to_string()}
    });
    for target in ["/api/file/get/f1", "/api/file/get/f2", "/api/file/get/nope", "/api/file/get/x/f1", "/api/file/get/"] {
        t.same(&format!("{target} (no index)"), "GET", target, &[], b"");
    }
    std::fs::write(app.app.join("data_storage/global_database_index.json"), index.to_string()).unwrap();
    for target in ["/api/file/get/f1", "/api/file/get/f2", "/api/file/get/nope", "/api/file/get/x/f1"] {
        for coding in ["", "gzip"] {
            let extra: Vec<(&str, &str)> = if coding.is_empty() { vec![] } else { vec![("Accept-Encoding", coding)] };
            t.same(target, "GET", target, &extra, b"");
        }
    }
    t.same("POST", "POST", "/api/file/get/f1", &[], b"");
    std::fs::write(app.app.join("data_storage/global_database_index.json"), r#"{"f3":{"id":"f3","filename":"ñ.txt","mime_type":"text/plain","storage_path":"/etc/hostname"}}"#).unwrap();
    assert!(t.is_php("GET", "/api/file/get/f3", &[], b""));
}

// ---------------------------------------------------------------------------------------------------------------------
// /api/repo/tree, /api/repo/file

#[test]
fn parity_repo_tree_file() {
    need_php!();
    let _g = guard();
    let app = App::new();
    let repos = app.app.join("data_storage/repos");
    // A plain folder.
    let plain = repos.join("plain");
    for (p, c) in [
        ("README.md", &b"# hola\n"[..]), ("src/file2.rs", b"fn a() {}"), ("src/file10.rs", b"x"), ("src/File1.rs", b"y"), ("src/deep/a b.txt", b"z"),
        ("node_modules/x.js", b"skip"), ("dist/y.js", b"skip"), ("docs/ñandú.md", "ñ".as_bytes()), ("big.bin", &[0u8; 1600][..]), ("img 007.png", b"p"),
        ("img 7.png", b"q"), ("x0.5", b"r"), ("x0.25", b"s"),
    ] {
        let f = plain.join(p);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, c).unwrap();
    }
    std::os::unix::fs::symlink(plain.join("README.md"), plain.join("link.md")).unwrap();
    std::fs::write(plain.join("large.bin"), vec![1u8; 1_600_000]).unwrap();
    // A git repository.
    let gitrepo = repos.join("withgit");
    std::fs::create_dir_all(gitrepo.join("lib")).unwrap();
    std::fs::write(gitrepo.join("lib/main.py"), b"print(1)\n").unwrap();
    std::fs::write(gitrepo.join("App.vue"), b"<template/>").unwrap();
    std::fs::write(gitrepo.join("untracked.txt"), b"u").unwrap();
    let git = |args: &[&str]| {
        let ok = std::process::Command::new("git").args(args).current_dir(&gitrepo).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
        ok.is_ok_and(|s| s.success())
    };
    let have_git = git(&["init", "-q"]) && git(&["add", "lib/main.py", "App.vue"]);
    // A folder with a name that is not UTF-8.
    let bad = repos.join("badname");
    std::fs::create_dir_all(&bad).unwrap();
    std::fs::write(bad.join(std::ffi::OsStr::from_bytes(b"x\xff.txt")), b"b").unwrap();
    use std::os::unix::ffi::OsStrExt;
    let mut t = Pair::new(&app, &[]);
    let cache = app.app.join("data_storage/repo_tree_cache");
    for repo in ["plain", "withgit", "badname"] {
        if repo == "withgit" && !have_git {
            continue;
        }
        let target = format!("/api/repo/tree?repo={repo}");
        let _ = std::fs::remove_dir_all(&cache);
        // PHP scans and writes the cache; Rust reads it.
        let ip = t.ip();
        let p = t.php.send("GET", &target, &Pair::headers(&ip, &[("Accept-Encoding", "gzip")]), b"");
        let p = Resp { body: crate::core::api_php::decoded(&p.headers, &p.body), ..p };
        let php_cache = files_under(&cache);
        t.same(&format!("{repo}: cached"), "GET", &target, &[], b"");
        // Rust scans and writes the same cache file; PHP reads it.
        std::fs::remove_dir_all(&cache).unwrap();
        let ip = t.ip();
        let r = rust(&t.st, "GET", &target, &Pair::headers(&ip, &[("Accept-Encoding", "gzip")]), b"").reply();
        let r = Resp { body: crate::core::api_php::decoded(&r.headers, &r.body), ..r };
        assert_eq!(String::from_utf8_lossy(&r.body), String::from_utf8_lossy(&p.body), "{repo}: Rust's scan");
        assert_eq!(files_under(&cache), php_cache, "{repo}: cache file");
        t.same(&format!("{repo}: cached by Rust"), "GET", &target, &[], b"");
    }
    // The cache of "plain" exists, so both sides answer from it below.
    let ip = t.ip();
    let _ = t.php.send("GET", "/api/repo/tree?repo=plain", &Pair::headers(&ip, &[]), b"");
    for target in [
        "/api/repo/tree", "/api/repo/tree?repo=..", "/api/repo/tree?repo=.", "/api/repo/tree?repo=nope", "/api/repo/tree?repo=a/../plain", "/api/repo/tree?repo=%C3%B1o",
        "/api/repo/tree?repo=no%FFpe", "/api/repo/file?repo=plain&path=README.md", "/api/repo/file?repo=plain&path=/src/../src/deep/a%20b.txt",
        "/api/repo/file?repo=plain&path=..%5C..%5Capi.php", "/api/repo/file?repo=plain&path=missing", "/api/repo/file?repo=plain&path=large.bin",
        "/api/repo/file?repo=plain&path=big.bin", "/api/repo/file?repo=plain&path=docs/%C3%B1and%C3%BA.md", "/api/repo/file?repo=x&path=y",
        "/api/repo/file?repo=&path=plain/README.md", "/api/repo/file?repo=plain&path=link.md", "/api/repo/file?repo=plain&path=no%FF",
    ] {
        t.same(target, "GET", target, &[], b"");
    }
    t.same("POST tree", "POST", "/api/repo/tree?repo=plain", &[], b"");
    t.same("DELETE file", "DELETE", "/api/repo/file?repo=plain&path=README.md", &[], b"");
    // Changing the folder's mtime invalidates the cache.
    std::thread::sleep(std::time::Duration::from_millis(1100));
    std::fs::write(plain.join("new.txt"), b"n").unwrap();
    let ip = t.ip();
    let r = rust(&t.st, "GET", "/api/repo/tree?repo=plain", &Pair::headers(&ip, &[]), b"").reply();
    assert_eq!(r.json()["cached"], serde_json::json!(false), "rescanned after the folder changed");
    assert!(String::from_utf8_lossy(&r.body).contains("new.txt"));
    t.same("cached again", "GET", "/api/repo/tree?repo=plain", &[], b"");
    assert!(t.is_php("GET", "/api/repo/tree?repo=missing&clone=owner/missing", &[], b""));
    assert!(t.is_php("GET", "/api/repo/file?repo=plain&path=a%00b", &[], b""));
}

/// Every path these routes take runs only the gates in the pipeline (their handlers run router.php's later steps), and
/// the neighbouring api.php paths stay with PHP.
#[test]
fn routes_and_router_steps_agree() {
    use crate::core::api_php::runs_router_steps;
    let taken = [
        "/api/agents", "/api/agents/get", "/api/agents/x/y", "/api/platform/state", "/api/session/state", "/api/repo/tree", "/api/repo/file", "/api/file/get/abc",
        "/api/prs/session", "/api/prs/paste/PRS-1", "/api/forms-library/A01", "/api/backend-runtime/status", "/api/backend-runtime/run",
        "/api/drawdb-share/gists", "/api/drawdb-share/gists/abc/def", "/api/hashcod-craft", "/api/tokens/status",
    ];
    for p in taken {
        assert!(super::route_for(p).is_some(), "{p} is ported");
        assert!(runs_router_steps(p), "{p} runs the router steps itself");
    }
    let left = [
        "/api/agentsx", "/api/agent-browser/status", "/api/platform/statex", "/api/repo/clone", "/api/repo", "/api/file/upload", "/api/file/get", "/api/prs",
        "/api/forms-library", "/api/backend-runtime", "/api/drawdb-share/x", "/api/hashcod-craft/x", "/api/grid/x", "/api/command", "/l8/api/agents",
    ];
    for p in left {
        // api_leftovers.rs takes every other /api/ path and hands to PHP those any PHP code names (its own tests).
        assert!(super::route_for(p).is_none() || super::api_leftovers::self_prelude(p), "{p} stays with PHP");
        assert!(!runs_router_steps(p), "{p}");
    }
}
