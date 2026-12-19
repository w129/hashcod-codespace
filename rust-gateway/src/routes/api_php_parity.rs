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
pub(crate) use need_php;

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
