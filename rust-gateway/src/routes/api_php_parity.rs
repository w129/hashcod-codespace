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
