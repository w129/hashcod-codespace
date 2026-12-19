//! `GET /api/repo/tree`, `GET /api/repo/file` (api.php): the folder tree and the files of the repositories cloned under
//! `data_storage/repos/`, read only. The tree comes from `git ls-files` when the repository has `.git`, else from a
//! walk of the folders (skipping `node_modules`, `vendor`… and files over 5 MB, at most 6000 entries), sorted with
//! `strnatcasecmp`, and cached in `data_storage/repo_tree_cache/<md5>.json` (same file format as PHP: written with
//! `json_encode`'s default flags, reused while the repository folder's mtime is the same). Other methods fall through
//! api.php to its unknown-route 404. Runs after `core::api_php::preamble`, through `ob_gzhandler`.
//!
//! As in PHP, an answer that would hold invalid UTF-8 is empty (`json_encode` fails), and so is the cache file then.
//! PHP answers: a tree request with `clone`/`user_repo` for a repository that is not on disk (it clones it), array
//! syntax in the query, and NUL bytes in a path (PHP throws).

use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::php_text::{basename, str_replace, strnatcasecmp, trim};
use crate::core::router_steps::php_intval;
use crate::core::{phpjson, Ctx, Reply, Step};
use crate::{step, State};

const SKIP: &[&str] = &[
    ".git", "node_modules", "vendor", ".next", "dist", "build", "coverage", ".turbo", ".cache", "__pycache__", ".venv", "venv", "target", ".idea", ".vscode",
    ".yarn", ".pnpm-store", "Pods",
];
const MAX_ENTRIES: usize = 6000;
const MAX_SIZE: u64 = 5_000_000;

pub fn route_for(path: &str) -> Option<Route> {
    matches!(path, "/api/repo/tree" | "/api/repo/file").then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn skip_name(name: &[u8]) -> bool {
    SKIP.iter().any(|s| s.as_bytes() == name)
}

fn path_of(bytes: &[u8]) -> PathBuf {
    PathBuf::from(std::ffi::OsStr::from_bytes(bytes))
}

fn realpath(p: &Path) -> Option<Vec<u8>> {
    std::fs::canonicalize(p).ok().map(|c| c.as_os_str().as_bytes().to_vec())
}

fn concat(a: &[u8], b: &[u8]) -> Vec<u8> {
    [a, b].concat()
}

/// A float as PHP 8 turns it into a string (`precision` = 14), for the values these sizes take (fixed notation).
fn float_str(f: f64) -> String {
    if f == 0.0 {
        return "0".into();
    }
    let s = format!("{:.13e}", f);
    let (mantissa, exp) = s.split_once('e').expect("exponent");
    let exp: i32 = exp.parse().expect("exponent");
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let digits = digits.trim_end_matches('0');
    let digits = if digits.is_empty() { "0" } else { digits };
    let n = digits.len() as i32;
    let decpt = exp + 1;
    if decpt <= 0 {
        format!("0.{}{digits}", "0".repeat((-decpt) as usize))
    } else if decpt >= n {
        format!("{digits}{}", "0".repeat((decpt - n) as usize))
    } else {
        format!("{}.{}", &digits[..decpt as usize], &digits[decpt as usize..])
    }
}

/// `repoFormatSize($bytes)`.
fn repo_format_size(bytes: u64) -> String {
    let units = ["B", "KB", "MB", "GB"];
    let b = bytes as f64;
    let pow = if bytes == 0 { 0 } else { ((b.ln() / 1024f64.ln()).floor() as i64).max(0) as usize };
    let pow = pow.min(units.len() - 1);
    format!("{} {}", float_str(phpjson::round(b / 1024f64.powi(pow as i32), 2)), units[pow])
}

/// `formatBytes($bytes)` (api.php).
fn format_bytes(bytes: u64) -> String {
    let units = ["B", "KB", "MB", "GB", "TB"];
    let b = bytes as f64;
    let pow = if bytes == 0 { 0.0 } else { (b.ln() / 1024f64.ln()).floor() };
    let pow = pow.min((units.len() - 1) as f64);
    format!("{} {}", float_str(phpjson::round(b / 1024f64.powf(pow), 2)), units[pow as usize])
}

fn text(b: &[u8]) -> Option<Value> {
    std::str::from_utf8(b).ok().map(|s| Value::String(s.to_string()))
}

/// `getRepoFileContent($repo, $path)`; `None` when `json_encode` would fail.
fn file_content(repos: &Path, repo: &[u8], file: &[u8]) -> Option<Value> {
    let safe = basename(repo).to_vec();
    let target = realpath(&path_of(&concat(&concat(repos.as_os_str().as_bytes(), b"/"), &safe)));
    let base = realpath(repos).unwrap_or_default();
    let Some(target) = target.filter(|t| t.starts_with(&base) && path_of(t).is_dir()) else {
        return Some(json!({"ok": false, "error": "Repositorio no encontrado"}));
    };
    let clean = str_replace(&str_replace(file, b"..", b""), b"\\", b"/");
    let start = clean.iter().position(|&b| b != b'/').unwrap_or(clean.len());
    let clean = clean[start..].to_vec();
    let real = realpath(&path_of(&concat(&concat(&target, b"/"), &clean)));
    let Some(real) = real.filter(|r| r.starts_with(&target) && path_of(r).is_file()) else {
        let mut msg = b"Archivo '".to_vec();
        msg.extend_from_slice(&clean);
        msg.extend_from_slice(b"' no encontrado");
        return Some(json!({"ok": false, "error": text(&msg)?}));
    };
    let size = std::fs::metadata(path_of(&real)).map(|m| m.len()).unwrap_or(0);
    if size > 1_500_000 {
        return Some(json!({"ok": false, "error": "Archivo demasiado grande para mostrar en consola"}));
    }
    let content = std::fs::read(path_of(&real)).unwrap_or_default();
    Some(json!({"ok": true, "repo": text(&safe)?, "path": text(&clean)?, "filename": text(basename(&clean))?, "size_formatted": format_bytes(size), "content": text(&content)?}))
}

/// One tree entry (bytes until the end, where `json_encode` may fail).
struct Entry {
    path: Vec<u8>,
    name: Vec<u8>,
    size: u64,
}

fn file_size(full: &Path) -> Option<u64> {
    let meta = std::fs::symlink_metadata(full).ok()?;
    if meta.file_type().is_symlink() {
        return None;
    }
    meta.is_file().then(|| meta.len()).filter(|s| *s <= MAX_SIZE)
}

/// The tree from `git ls-files -z`, as api.php's `shell_exec` reads it (`None` when git prints nothing).
fn git_tree(target: &[u8], count: &mut usize) -> Option<Vec<Entry>> {
    let out = std::process::Command::new("git")
        .args(["-c", "core.quotepath=false", "ls-files", "-z"])
        .current_dir(path_of(target))
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .ok()?;
    if out.stdout.is_empty() {
        return None;
    }
    let mut tree = Vec::new();
    for rel in out.stdout.split(|&b| b == 0) {
        if rel.is_empty() {
            continue;
        }
        let rel = str_replace(rel, b"\\", b"/");
        if rel.split(|&b| b == b'/').any(skip_name) {
            continue;
        }
        let full = path_of(&concat(&concat(target, b"/"), &rel));
        if !full.is_file() || std::fs::symlink_metadata(&full).is_ok_and(|m| m.file_type().is_symlink()) {
            continue;
        }
        let Ok(size) = std::fs::metadata(&full).map(|m| m.len()) else { continue };
        if size > MAX_SIZE {
            continue;
        }
        tree.push(Entry { name: basename(&rel).to_vec(), path: rel, size });
        *count += 1;
        if *count >= MAX_ENTRIES {
            break;
        }
    }
    Some(tree)
}

/// The walk of the folders (api.php's stack with `array_pop` and `scandir` order).
fn scan_tree(target: &[u8], count: &mut usize) -> Vec<Entry> {
    let mut tree = Vec::new();
    let mut stack = vec![target.to_vec()];
    let root_len = target.len() + 1;
    'outer: while let Some(dir) = stack.pop() {
        if *count >= MAX_ENTRIES {
            break;
        }
        let Ok(rd) = std::fs::read_dir(path_of(&dir)) else { continue };
        let mut names: Vec<Vec<u8>> = rd.flatten().map(|e| e.file_name().as_bytes().to_vec()).collect();
        names.sort();
        for name in names {
            if skip_name(&name) {
                continue;
            }
            let full = concat(&concat(&dir, b"/"), &name);
            let p = path_of(&full);
            let Ok(meta) = std::fs::symlink_metadata(&p) else { continue };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                stack.push(full);
                continue;
            }
            let Some(size) = file_size(&p) else { continue };
            let rel = str_replace(&full[root_len.min(full.len())..], b"\\", b"/");
            if rel.is_empty() {
                continue;
            }
            tree.push(Entry { path: rel, name, size });
            *count += 1;
            if *count >= MAX_ENTRIES {
                break 'outer;
            }
        }
    }
    tree
}

/// What `getRepoTree($repo)` returns, and the bytes to write to its cache file (when it scans).
enum Tree {
    /// An error, or a reused cache entry: returned as is.
    Answer(Option<Value>),
    /// A fresh scan: the result and the cache file's content.
    Scanned(Option<Value>, PathBuf, Vec<u8>),
}

fn md5_hex(data: &[u8]) -> String {
    // MD5 (RFC 1321), only for the cache file name PHP uses.
    let mut s: [u32; 64] = [0; 64];
    let shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    for (i, v) in s.iter_mut().enumerate() {
        *v = shifts[(i / 16) * 4 + i % 4];
    }
    let k: Vec<u32> = (0..64).map(|i| ((i as f64 + 1.0).sin().abs() * 4294967296.0) as u32).collect();
    let (mut a0, mut b0, mut c0, mut d0) = (0x67452301u32, 0xefcdab89u32, 0x98badcfeu32, 0x10325476u32);
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());
    for chunk in msg.chunks(64) {
        let m: Vec<u32> = chunk.chunks(4).map(|w| u32::from_le_bytes([w[0], w[1], w[2], w[3]])).collect();
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i / 16 {
                0 => ((b & c) | (!b & d), i),
                1 => ((d & b) | (!d & c), (5 * i + 1) % 16),
                2 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | !d), (7 * i) % 16),
            };
            let f = f.wrapping_add(a).wrapping_add(k[i]).wrapping_add(m[g]);
            a = d;
            d = c;
            c = b;
            b = b.wrapping_add(f.rotate_left(s[i]));
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }
    [a0, b0, c0, d0].iter().flat_map(|w| w.to_le_bytes()).map(|b| format!("{b:02x}")).collect()
}

/// The repository folder `getRepoTree` would use, or the error it returns.
fn tree_target(repos: &Path, repo: &[u8]) -> Result<(Vec<u8>, Vec<u8>), Option<Value>> {
    let safe = basename(repo).to_vec();
    if safe.is_empty() || safe == b"." || safe == b".." {
        return Err(Some(json!({"ok": false, "error": "Nombre de repositorio inválido", "missing": true})));
    }
    let Some(base) = realpath(repos) else {
        return Err(Some(json!({"ok": false, "error": "Directorio de repos no disponible", "missing": true})));
    };
    let target = realpath(&path_of(&concat(&concat(repos.as_os_str().as_bytes(), b"/"), &safe)));
    match target.filter(|t| t.starts_with(&base) && path_of(t).is_dir()) {
        Some(t) => Ok((safe, t)),
        None => {
            let mut msg = b"Repositorio '".to_vec();
            msg.extend_from_slice(repo);
            msg.extend_from_slice(b"' no encontrado");
            Err(text(&msg).map(|m| json!({"ok": false, "error": m, "missing": true})))
        }
    }
}

/// `getRepoTree($repo)`.
fn repo_tree(storage: &Path, repos: &Path, repo: &[u8]) -> Tree {
    let (safe, target) = match tree_target(repos, repo) {
        Ok(t) => t,
        Err(answer) => return Tree::Answer(answer),
    };
    let cache_dir = storage.join("repo_tree_cache");
    api_php::ensure_dir(&cache_dir);
    let cache_file = cache_dir.join(format!("{}.json", md5_hex(&safe)));
    let repo_mtime = std::fs::metadata(path_of(&target)).map(|m| m.mtime()).unwrap_or(0);
    if cache_file.exists() {
        if let Ok(Some(Value::Object(mut cached))) = phpjson::decode(&std::fs::read(&cache_file).unwrap_or_default()) {
            let fresh = !phpjson::empty(cached.get("ok"))
                && cached.get("tree").is_some_and(|t| !t.is_null())
                && cached.get("repo_mtime").map_or(-1, php_intval) == repo_mtime;
            if fresh {
                cached.insert("cached".into(), Value::Bool(true));
                return Tree::Answer(Some(Value::Object(cached)));
            }
        }
    }
    let mut count = 0usize;
    let mut source = "scan";
    let mut tree = Vec::new();
    if path_of(&concat(&target, b"/.git")).is_dir() {
        if let Some(t) = git_tree(&target, &mut count) {
            source = "git";
            tree = t;
        }
    }
    if tree.is_empty() {
        source = "scan";
        tree = scan_tree(&target, &mut count);
    }
    tree.sort_by(|a, b| strnatcasecmp(&a.path, &b.path));
    let entries: Option<Vec<Value>> = tree
        .iter()
        .map(|e| Some(json!({"path": text(&e.path)?, "name": text(&e.name)?, "type": "file", "size": e.size, "size_formatted": repo_format_size(e.size)})))
        .collect();
    let truncated = count >= MAX_ENTRIES;
    let result = entries.zip(text(&safe)).map(|(entries, safe)| {
        let mut m = Map::new();
        m.insert("ok".into(), json!(true));
        m.insert("repo".into(), safe);
        let n = entries.len();
        m.insert("tree".into(), Value::Array(entries));
        m.insert("count".into(), json!(n));
        m.insert("truncated".into(), json!(truncated));
        m.insert("repo_mtime".into(), json!(repo_mtime));
        m.insert("source".into(), json!(source));
        m.insert("cached".into(), json!(false));
        Value::Object(m)
    });
    let cache_bytes = result.as_ref().map(|v| phpjson::encode(v, phpjson::DEFAULT)).unwrap_or_default();
    Tree::Scanned(result, cache_file, cache_bytes)
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    let repo = get.get("repo").cloned().unwrap_or_default();
    let file = get.get("path").cloned().unwrap_or_default();
    if repo.contains(&0) || file.contains(&0) {
        return Step::Php;
    }
    let get_method = ctx.method.as_str() == "GET";
    let tree = ctx.path == "/api/repo/tree";
    let app = ctx.env.app_dir.clone();
    let repos = app.join("data_storage/repos");
    if tree && get_method {
        let clone = get.get("clone").or_else(|| get.get("user_repo")).cloned().unwrap_or_default();
        // A missing repository with a clone target: PHP clones it.
        if !trim(&clone).is_empty() && tree_target(&repos, &repo).is_err() {
            return Step::Php;
        }
    }
    step!(api_php::preamble(state, ctx).await);
    if !get_method {
        let reply = api_php::not_found(ctx);
        return Step::Go(api_php::finish(ctx, reply, Output::Buffered));
    }
    let mut out = std::mem::take(&mut ctx.out);
    out.header("Content-Type", "application/json; charset=utf-8");
    out.header("Cache-Control", if tree { "private, max-age=30" } else { "private, max-age=60" });
    let answer = if tree {
        match repo_tree(&app.join("data_storage"), &repos, &repo) {
            Tree::Answer(v) => v,
            Tree::Scanned(v, cache_file, bytes) => {
                let _ = std::fs::write(&cache_file, &bytes);
                v
            }
        }
    } else {
        file_content(&repos, &repo, &file)
    };
    out.body = answer.map(|v| phpjson::encode(&v, phpjson::UNICODE)).unwrap_or_default();
    Step::Go(api_php::finish(ctx, out, Output::Buffered))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers() {
        assert_eq!(md5_hex(b""), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(md5_hex(b"The quick brown fox jumps over the lazy dog"), "9e107d9d372bb6826bd81d3542a419d6");
        assert_eq!(repo_format_size(0), "0 B");
        assert_eq!(repo_format_size(1023), "1023 B");
        assert_eq!(repo_format_size(1536), "1.5 KB");
        assert_eq!(repo_format_size(1_048_576), "1 MB");
        assert_eq!(format_bytes(1_500_000), "1.43 MB");
        assert_eq!(float_str(0.07), "0.07");
    }
}
