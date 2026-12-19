//! Parity tests of api_leftovers.rs against the real PHP (`api_php_parity` harness: router.php → api.php, period guard
//! off on both sides), and checks of the literal scan that decides which paths reach api.php's final 404.

use std::path::{Path, PathBuf};

use std::sync::atomic::{AtomicUsize, Ordering};

use super::super::api_php_parity::{repo_root, same, warm};
use super::super::parity_r4::*;

fn repo() -> PathBuf {
    repo_root()
}

static N: AtomicUsize = AtomicUsize::new(0);

/// Both sides of one scratch app with a private client address per request pair (the gates run here, and the
/// VPN gate looks public addresses up; each address starts with empty rate buckets, shared by both sides).
struct Side {
    php: Php,
    st: crate::State,
}

impl Side {
    fn new(app: &App) -> Side {
        let php = app.php(&[]);
        let st = state(app.env(), None);
        warm(&php, "10.77.0.1");
        Side { php, st }
    }

    fn ip() -> String {
        let n = N.fetch_add(1, Ordering::SeqCst);
        format!("10.77.{}.{}", 1 + n / 200, 2 + n % 200)
    }

    fn same(&mut self, label: &str, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8]) {
        let ip = Side::ip();
        let mut h: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip)];
        for (k, v) in extra {
            h.retain(|(n, _)| !n.eq_ignore_ascii_case(k));
            h.push((k, v));
        }
        same(&self.php, &self.st, label, method, target, &h, body);
    }

    fn is_php(&mut self, method: &str, target: &str, extra: &[(&str, &str)], body: &[u8]) -> bool {
        let ip = Side::ip();
        let mut h: Vec<(&str, &str)> = vec![("Host", HOST), ("X-Forwarded-For", &ip)];
        h.extend_from_slice(extra);
        matches!(rust(&self.st, method, target, &h, body), Out::Php)
    }
}

#[test]
fn scan_reads_literals() {
    let mut out = Vec::new();
    assert!(super::scan(b"if ($uri === '/api/Foo/bar' || strpos($uri, '/api/do') === 0) x(\"/api/\"); y('/api/');", &mut out).is_ok());
    assert_eq!(out, vec!["/api/foo/bar", "/api/do"]);
    assert!(super::scan(b"if ($uri === '/api/' . $tool)", &mut Vec::new()).is_err());
    assert!(super::scan(b"preg_match('~^/api/(?:a|b)$~', $u)", &mut Vec::new()).is_err());
    assert!(super::scan(b"strpos($uri, '/api/') === 0", &mut Vec::new()).is_ok());
}

#[test]
fn which_paths_reach_the_final_404() {
    let app: &Path = &repo();
    assert!(super::literals(app).is_some(), "the scan must accept today's PHP files");
    for named in ["/api/auth/login", "/api/doodle", "/api/agents", "/api/honeypot/x", "/api/admin/x", "/api/stream", "/api/security/threat-intel", "/api/grid", "/api/prs/x", "/api/constancia/x"] {
        assert!(super::named_by_php(app, named), "{named}");
    }
    for unknown in ["/api/zzz-nothing", "/api/nope/nope", "/api/x"] {
        assert!(!super::named_by_php(app, unknown), "{unknown}");
    }
    // The method-bound routes are named only by api.php (no other literal starts them).
    let lits = super::literals(app).unwrap();
    for (route, _) in super::METHOD_ROUTES {
        let others: Vec<&String> = lits.iter().filter(|t| route.starts_with(t.as_str()) && t.as_str() != *route).collect();
        assert!(others.iter().all(|t| ["/api/security/", "/api/repo/"].contains(&t.as_str())), "{route}: {others:?}");
    }
    for p in ["/api/agentsx", "/api/platform/statex", "/api/file/upload", "/api/file/get", "/api/prs", "/api/forms-library", "/api/backend-runtime", "/api/drawdb-share/x", "/api/hashcod-craft/x", "/api/grid/x"] {
        assert!(super::named_by_php(app, p), "{p} stays with PHP");
    }
    assert!(super::self_prelude("/api/zzz-nothing"));
    assert!(super::self_prelude("/json"));
    assert!(!super::self_prelude("/api/agents")); // its own module answers it
    assert!(!super::self_prelude("/l8/api/zzz"));
}

#[test]
fn parity_api_leftovers() {
    if !php_available() {
        eprintln!("php not on PATH: parity test skipped");
        return;
    }
    let _g = guard();
    let app = App::new();
    let mut t = Side::new(&app);
    // Unknown API paths, /json, /cmd.
    for (method, target) in [
        ("GET", "/api/zzz-nothing"),
        ("POST", "/api/nope/nope?x=1"),
        ("DELETE", "/api/x"),
        ("GET", "/json"),
        ("PUT", "/json"),
        ("GET", "/cmd"),
        ("GET", "/api/command"),
        ("PUT", "/api/clone"),
        ("GET", "/api/repo/clone"),
        ("GET", "/api/security/audit-manifest"),
        ("DELETE", "/api/security/scan-workspace"),
        ("OPTIONS", "/api/zzz-nothing"),
        ("GET", "/api/repo"),
        ("HEAD", "/api/zzz-nothing"),
    ] {
        t.same(&format!("{method} {target}"), method, target, &[], b"");
    }
    for coding in ["gzip", "deflate"] {
        t.same(coding, "GET", "/api/zzz-nothing", &[("Accept-Encoding", coding)], b"");
    }
    // The administrator's host tools, refused to everyone else.
    for (method, target) in [
        ("GET", "/api/streamlit"),
        ("GET", "/api/streamlit/status"),
        ("POST", "/api/streamlit/run"),
        ("GET", "/api/agent-browser"),
        ("POST", "/api/agent-browser/ensure"),
        ("GET", "/api/ssh/key"),
        ("POST", "/api/cli/blackhole"),
        ("GET", "/api/cli/blackhole/source"),
        ("GET", "/api/originkit/blackhole"),
    ] {
        t.same(&format!("{method} {target}"), method, target, &[("Accept-Encoding", "gzip")], b"");
    }
    t.same("admin host other network", "GET", "/api/ssh/key", &[("Host", "hashcodcodespace.dev"), ("Sec-Fetch-Site", "same-origin")], b"");
    // Environment status without the diagnostics header, and with other methods.
    t.same("env status", "GET", "/api/env/status", &[], b"");
    t.same("envcheck", "GET", "/api/envcheck", &[("X-L8-Admin", "guess")], b"");
    t.same("env status POST", "POST", "/api/env/status", &[], b"");
    // The hosted workspace, switched off.
    for (method, target) in [("GET", "/api/hashcod-workspace/status"), ("POST", "/api/hashcod-workspace/run"), ("GET", "/api/hashcod-workspace/x")] {
        t.same(&format!("{method} {target}"), method, target, &[], b"");
    }
    // What stays with PHP.
    for (method, target) in [("POST", "/api/command"), ("POST", "/cmd"), ("GET", "/api/stream"), ("GET", "/api/grid/x"), ("POST", "/api/security/scan-file"), ("GET", "/api/security/scan-workspace")] {
        assert!(t.is_php(method, target, &[], b""), "{method} {target}");
    }
}
