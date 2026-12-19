//! The file helpers of the browser apps PHP serves itself (drawdb-app.php and the *-app.php files built on it,
//! jupyter-app.php): `realpath`, `pathinfo`/`basename`, `rawurldecode`, the "inside the app's folder" test, and
//! drawDB's headers and file sender (`drawdbHeaders`, `drawdbSendFile`), which every app but Jupyter shares.
//!
//! `realpath()` on Linux is the C library's `realpath(3)` here (`std::fs::canonicalize`): PHP's own resolver gives the
//! same answers for existing files (symlinks resolved before `..`, a trailing `/` after a file fails, missing parts fail),
//! which the tests check against PHP.

use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};

use super::Reply;

/// The largest file a reply reads into memory; a larger one is left to PHP (decided before anything else runs).
pub const MAX_FILE: u64 = 64 * 1024 * 1024;

/// `realpath($path)` for a path given as bytes (`None` where PHP returns false; a NUL byte, which PHP refuses with an
/// error, also gives `None`: callers hand such paths to PHP first).
pub fn realpath(path: &[u8]) -> Option<PathBuf> {
    if path.contains(&0) {
        return None;
    }
    std::fs::canonicalize(Path::new(std::ffi::OsStr::from_bytes(path))).ok()
}

/// `$dir . '/' . $rel` as bytes.
pub fn join(dir: &Path, rel: &[u8]) -> Vec<u8> {
    let mut p = dir.as_os_str().as_bytes().to_vec();
    p.push(b'/');
    p.extend_from_slice(rel);
    p
}

/// `strpos($file, $root . DIRECTORY_SEPARATOR) === 0`.
pub fn inside(file: &Path, root: &Path) -> bool {
    let mut prefix = root.as_os_str().as_bytes().to_vec();
    prefix.push(b'/');
    file.as_os_str().as_bytes().starts_with(&prefix)
}

/// `basename($path)` (POSIX: trailing slashes dropped, the last component).
pub fn basename(path: &[u8]) -> &[u8] {
    let mut end = path.len();
    while end > 0 && path[end - 1] == b'/' {
        end -= 1;
    }
    let trimmed = &path[..end];
    match trimmed.iter().rposition(|&b| b == b'/') {
        Some(i) => &trimmed[i + 1..],
        None => trimmed,
    }
}

/// `pathinfo($path, PATHINFO_EXTENSION)`: what follows the last `.` of the basename, empty without one.
pub fn extension(path: &[u8]) -> &[u8] {
    let base = basename(path);
    match base.iter().rposition(|&b| b == b'.') {
        Some(i) => &base[i + 1..],
        None => b"",
    }
}

/// `strtolower(pathinfo($path, PATHINFO_EXTENSION))` as text (non-UTF-8 extensions never match a known type).
pub fn ext_lower(path: &Path) -> String {
    String::from_utf8_lossy(extension(path.as_os_str().as_bytes())).to_ascii_lowercase()
}

pub fn file_basename(path: &Path) -> &[u8] {
    basename(path.as_os_str().as_bytes())
}

/// `rawurldecode($s)`: `%XX` sequences decoded (no `+`), malformed ones kept.
pub fn rawurldecode(s: &[u8]) -> Vec<u8> {
    let hex = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == b'%' && i + 2 < s.len() {
            if let (Some(a), Some(b)) = (hex(s[i + 1]), hex(s[i + 2])) {
                out.push(a * 16 + b);
                i += 3;
                continue;
            }
        }
        out.push(s[i]);
        i += 1;
    }
    out
}

/// `filesize($p)` (0 when it cannot be read, as `(int)false`).
pub fn filesize(p: &Path) -> u64 {
    std::fs::metadata(p).map(|m| m.len()).unwrap_or(0)
}

/// `readfile($p)` / `file_get_contents($p)` (empty when unreadable).
pub fn read(p: &Path) -> Vec<u8> {
    std::fs::read(p).unwrap_or_default()
}

/// drawDB's MIME table (`drawdbSendFile`).
pub fn drawdb_mime(ext: &str) -> &'static str {
    match ext {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "txt" => "text/plain; charset=utf-8",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

/// The CSP options of one app (`drawdbHeaders`' optional arguments).
#[derive(Clone, Copy)]
pub struct Csp<'a> {
    pub img_src: &'a str,
    pub script_extra: &'a str,
    pub frame_src: &'a str,
    pub connect_extra: &'a str,
}

pub const DEFAULT_IMG: &str = "'self' data: blob:";

impl Default for Csp<'_> {
    fn default() -> Self {
        Csp { img_src: DEFAULT_IMG, script_extra: "", frame_src: "", connect_extra: "" }
    }
}

/// `drawdbHeaders($type, $html, ...)`.
pub fn drawdb_headers(r: &mut Reply, mime: &str, html: bool, csp: Csp) {
    r.header("Content-Type", mime);
    r.header("X-Content-Type-Options", "nosniff");
    r.header("Referrer-Policy", "no-referrer");
    r.header("X-Frame-Options", "SAMEORIGIN");
    let connect = if csp.connect_extra.is_empty() { String::new() } else { format!(" {}", csp.connect_extra) };
    let frame = if csp.frame_src.is_empty() { String::new() } else { format!("; frame-src {}", csp.frame_src) };
    r.header(
        "Content-Security-Policy",
        format!(
            "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'{}; style-src 'self' 'unsafe-inline'; img-src {}; font-src 'self' data:; connect-src 'self'{connect}; worker-src 'self' blob:; manifest-src 'self'; base-uri 'self'; form-action 'none'; object-src 'none'; frame-ancestors 'self'{frame}",
            csp.script_extra, csp.img_src
        ),
    );
    r.header("Cache-Control", if html { "no-cache" } else { "private, max-age=31536000, immutable" });
}

/// `drawdbSendFile($path, $uri, ...)` on top of the headers sent so far; the body is left out for HEAD.
pub fn drawdb_send_file(mut r: Reply, path: &Path, uri: &str, csp: Csp, head: bool) -> Reply {
    let ext = ext_lower(path);
    let html = ext == "html";
    drawdb_headers(&mut r, drawdb_mime(&ext), html || !uri.contains("/assets/") && !uri.contains("/monaco/"), csp);
    send_file(r, path, head)
}

/// `header('Content-Length: ' . (int)filesize($p)); ... readfile($p)`.
pub fn send_file(mut r: Reply, path: &Path, head: bool) -> Reply {
    r.status = 200;
    r.header("Content-Length", filesize(path).to_string());
    if !head {
        r.body = read(path);
    }
    r
}

/// A plain-text answer (`http_response_code($status); header('Content-Type: text/plain; charset=utf-8'); echo ...`),
/// optionally with `Cache-Control: no-store`.
pub fn text(mut r: Reply, status: u16, no_store: bool, body: &str) -> Reply {
    r.status = status;
    r.header("Content-Type", "text/plain; charset=utf-8");
    if no_store {
        r.header("Cache-Control", "no-store");
    }
    r.body = body.as_bytes().to_vec();
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_like_php() {
        assert_eq!(basename(b"/a/b.txt"), b"b.txt");
        assert_eq!(basename(b"/a/b/"), b"b");
        assert_eq!(basename(b"b"), b"b");
        assert_eq!(basename(b"/"), b"");
        assert_eq!(extension(b"a/b.tar.gz"), b"gz");
        assert_eq!(extension(b"a.b/c"), b"");
        assert_eq!(extension(b"x/.htaccess"), b"htaccess");
        assert_eq!(extension(b"editor/"), b"");
        assert_eq!(extension(b"a.js/"), b"js");
        assert_eq!(extension(b"a."), b"");
        assert_eq!(rawurldecode(b"a%20b+c%zz%4"), b"a b+c%zz%4".to_vec());
        assert_eq!(rawurldecode(b"%41%"), b"A%".to_vec());
        assert!(inside(Path::new("/r/a/x"), Path::new("/r/a")));
        assert!(!inside(Path::new("/r/ab/x"), Path::new("/r/a")));
        assert!(!inside(Path::new("/r/a"), Path::new("/r/a")));
    }

    #[test]
    fn realpath_like_php() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("a/b")).unwrap();
        std::fs::write(root.join("a/f.txt"), "x").unwrap();
        let r = |s: &str| realpath(&join(&root, s.as_bytes()));
        assert_eq!(r("a/f.txt"), Some(root.join("a/f.txt")));
        assert_eq!(r("a/./b/../f.txt"), Some(root.join("a/f.txt")));
        assert_eq!(r("a/f.txt/"), None);
        assert_eq!(r("a/nope/../f.txt"), None);
        assert_eq!(r("a/b/"), Some(root.join("a/b")));
        assert_eq!(realpath(b"/x\0y"), None);
    }
}
