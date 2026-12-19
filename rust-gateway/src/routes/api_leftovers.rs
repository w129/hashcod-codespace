//! What is left of api.php's own routes once the old platform was removed, answered after `core::api_php::preamble`
//! and through `ob_gzhandler` (`api_php::finish`):
//!
//! - The host-execution families (`/api/streamlit*`, `/api/agent-browser*`, `/api/ssh/*`, `/api/cli/*`,
//!   `/api/originkit/*`): api.php puts `adminRequire()` in front of them. Rust answers its 403 to a client that is not
//!   the administrator for certain (outside the admin network, or not same-origin with the admin host); the
//!   administrator (desktop bridge, or the admin network with a same-origin request) reaches PHP, which holds the admin
//!   session and runs the programs.
//! - `/api/env/status`, `/api/envcheck`: the 404 without the diagnostics header (`securityAdminAuthorized()` false);
//!   with the right `X-L8-Admin`, PHP answers (it probes the settings). Other methods fall to the final 404.
//! - `/api/hashcod-workspace/*` (hosted-workspace.php): the 404 "disabled" while `L8_HOSTED_WORKSPACE` is not `1`
//!   (when it is, the account session and the sandbox are PHP's).
//! - api.php's final 404 (`Ruta API desconocida`) for `/json`, `/cmd` and every `/api/…` path no PHP code names: any
//!   path that a literal `/api/…` of any of the app's PHP files starts (or equals, but for a trailing slash) is left to
//!   PHP, read again whenever a PHP file changes. The method-bound routes of api.php (`/api/command`, `/cmd`,
//!   `/api/clone`, `/api/repo/clone`, `/api/security/audit-*`, `/api/security/scan-*`) answer that 404 here for the
//!   methods they do not take.
//!
//! Left to PHP, decided before anything is counted or written: everything `api_php::needs_php` lists, the cases above,
//! `/api/stream` and the routes themselves for the methods they take (they run programs or query outside services).

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{gates, phpjson, security, Ctx, Reply, Step};
use crate::{step, State};

#[cfg(test)]
mod tests;

const MAX_BODY: usize = 1 << 20;

/// api.php's `$hostExecutionPrefixes` that are still served.
const HOST_PREFIXES: &[&str] = &["/api/streamlit/", "/api/agent-browser/", "/api/ssh/", "/api/cli/", "/api/originkit/"];

/// Routes of api.php bound to methods: for any other method the request falls through to the final 404.
const METHOD_ROUTES: &[(&str, &[&str])] = &[
    ("/api/command", &["POST"]),
    ("/cmd", &["POST"]),
    ("/api/clone", &["POST"]),
    ("/api/repo/clone", &["POST"]),
    ("/api/security/audit-manifest", &["POST"]),
    ("/api/security/audit-zip", &["POST"]),
    ("/api/security/scan-file", &["POST"]),
    ("/api/security/scan-workspace", &["POST", "GET"]),
    ("/api/security/audit-workspace", &["POST", "GET"]),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    HostExec,
    EnvStatus,
    Workspace,
    NotFound,
}

fn classify(path: &str) -> Option<Kind> {
    if HOST_PREFIXES.iter().any(|p| path == p.trim_end_matches('/') || path.starts_with(p)) {
        return Some(Kind::HostExec);
    }
    if path == "/api/env/status" || path == "/api/envcheck" {
        return Some(Kind::EnvStatus);
    }
    if path.starts_with("/api/hashcod-workspace/") {
        return Some(Kind::Workspace);
    }
    (path.starts_with("/api/") || path == "/json" || path == "/cmd").then_some(Kind::NotFound)
}

/// Only the paths as sent (api.php also strips a leading `/l8`; those requests stay with PHP).
pub fn route_for(path: &str) -> Option<Route> {
    classify(path).map(|_| Route { handler: handle, max_body: MAX_BODY })
}

/// These paths run router.php's steps themselves (gates, then `api_php::preamble`), when no route registered before
/// this one answers them (`routes::route_for` tries this module last).
pub fn self_prelude(path: &str) -> bool {
    let handler = |r: Route| r.handler as usize;
    route_for(path).map(handler).is_some_and(|mine| super::route_for(path).map(handler) == Some(mine))
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

/* ------------------------------------------------------------ admin checks (admin-device.php) ------------------------------------------------------------ */

const RP: &str = "hashcodcodespace.dev";
const ORIGIN: &str = "https://hashcodcodespace.dev";

/// `adminClientIp($_SERVER)`.
fn admin_client_ip(ctx: &Ctx) -> String {
    if ctx.remote_addr.to_string() != "127.0.0.1" {
        return String::new();
    }
    let header = |var: &str| {
        let v = crate::core::env::php_trim(&security::php_server_var(ctx, var).unwrap_or_default()).to_string();
        if security::filter_valid_ip(&v, false) { v } else { String::new() }
    };
    if crate::core::env::on_railway() {
        return header("HTTP_X_L8_RAILWAY_REAL_IP");
    }
    if std::env::var("RENDER").as_deref() != Ok("true") {
        return String::new();
    }
    header("HTTP_X_L8_RENDER_CF_IP")
}

/// `adminIpAllowed($ip)` (without the desktop bridge, checked first).
fn admin_ip_allowed(ip: &str) -> bool {
    !ip.contains(':') && security::filter_valid_ip(ip, false) && ip.parse::<std::net::Ipv4Addr>().is_ok_and(|a| a.octets()[..3] == [38, 196, 115])
}

/// `adminSameOrigin($_SERVER)` (without the desktop bridge).
fn admin_same_origin(ctx: &Ctx) -> bool {
    if security::php_server_var(ctx, "HTTP_HOST").as_deref() != Some(RP) {
        return false;
    }
    if let Some(origin) = security::php_server_var(ctx, "HTTP_ORIGIN") {
        return origin == ORIGIN;
    }
    ctx.method.as_str() == "GET" && security::php_server_var(ctx, "HTTP_SEC_FETCH_SITE").as_deref() == Some("same-origin")
}

/// `adminAuthorized()` is certainly false (no admin session can make it true).
fn certainly_not_admin(ctx: &Ctx) -> bool {
    !security::desktop_bridge_valid(ctx) && (!admin_ip_allowed(&admin_client_ip(ctx)) || !admin_same_origin(ctx))
}

/* ------------------------------------------------------------ the PHP files' literal API paths ------------------------------------------------------------ */

struct Literals {
    signature: u64,
    /// `None`: a PHP file builds an API path at run time in a way this scan cannot follow.
    paths: Option<Arc<Vec<String>>>,
}

static LITERALS: Mutex<Vec<(PathBuf, Literals)>> = Mutex::new(Vec::new());

/// The top-level PHP files of the app and a signature of their versions.
fn php_files(app: &Path) -> Option<(u64, Vec<PathBuf>)> {
    let mut files: Vec<(String, PathBuf, u64, i64, i64, u64)> = Vec::new();
    for e in std::fs::read_dir(app).ok()?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".php") {
            continue;
        }
        let path = e.path();
        let Ok(m) = std::fs::metadata(&path) else { continue };
        if !m.is_file() {
            continue;
        }
        files.push((name, path, m.len(), m.mtime(), m.mtime_nsec(), m.ino()));
    }
    files.sort();
    let mut h = DefaultHasher::new();
    for (name, _, len, mt, mtn, ino) in &files {
        (name, len, mt, mtn, ino).hash(&mut h);
    }
    Some((h.finish(), files.into_iter().map(|f| f.1).collect()))
}

/// Every `/api/…` literal of a PHP source, lower case: `/api/` followed by path characters, cut at its first `.` (in a
/// pattern a dot matches any character). `Err` when the source puts a bare `/api/` in front of a pattern or a
/// concatenation (`'/api/' . $x`, `~^/api/(?:…)~`); `/api/*` in prose is fine.
fn scan(src: &[u8], out: &mut Vec<String>) -> Result<(), ()> {
    let needle = b"/api/";
    let mut i = 0;
    while i + needle.len() <= src.len() {
        if !src[i..].starts_with(needle) {
            i += 1;
            continue;
        }
        let mut j = i + needle.len();
        while j < src.len() && (src[j].is_ascii_alphanumeric() || matches!(src[j], b'_' | b'-' | b'/')) {
            j += 1;
        }
        if j == i + needle.len() {
            let next = src.get(j).copied().unwrap_or(b' ');
            let quoted_concat = matches!(next, b'\'' | b'"') && {
                let rest = &src[j + 1..];
                let trimmed = rest.iter().position(|c| !c.is_ascii_whitespace()).map(|p| &rest[p..]).unwrap_or(&[]);
                trimmed.first() == Some(&b'.')
            };
            if matches!(next, b'(' | b'[' | b'\\' | b'{' | b'$' | b'?' | b'+' | b'|' | b'.') || quoted_concat {
                return Err(());
            }
        } else {
            out.push(String::from_utf8_lossy(&src[i..j]).to_ascii_lowercase());
        }
        i = j.max(i + 1);
    }
    Ok(())
}

/// Files that build outbound URLs (never routes) with a bare `'/api/' .`.
const OUTBOUND_ONLY: &[&str] = &["admin-dokploy-lib.php"];

fn literals(app: &Path) -> Option<Arc<Vec<String>>> {
    let (signature, files) = php_files(app)?;
    let mut cache = LITERALS.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((_, l)) = cache.iter().find(|(p, l)| p == app && l.signature == signature) {
        return l.paths.clone();
    }
    let mut all = Vec::new();
    let mut ok = true;
    for f in &files {
        let Ok(src) = std::fs::read(f) else {
            ok = false;
            break;
        };
        let outbound = f.file_name().is_some_and(|n| OUTBOUND_ONLY.iter().any(|o| n == *o));
        if scan(&src, &mut all).is_err() && !outbound {
            ok = false;
            break;
        }
    }
    all.sort();
    all.dedup();
    let paths = ok.then(|| Arc::new(all));
    cache.retain(|(p, _)| p != app);
    cache.push((app.to_path_buf(), Literals { signature, paths: paths.clone() }));
    paths
}

/// Whether some PHP code may answer this path (see the module notes).
fn named_by_php(app: &Path, path: &str) -> bool {
    let Some(lits) = literals(app) else { return true };
    let p = path.to_ascii_lowercase();
    lits.iter().any(|t| p.starts_with(t.as_str()) || t.trim_end_matches('/') == p.trim_end_matches('/'))
}

/// The final 404 is api.php's answer for this request.
fn reaches_final_404(ctx: &Ctx, path: &str) -> bool {
    if path == "/json" {
        return true;
    }
    if let Some((_, methods)) = METHOD_ROUTES.iter().find(|(p, _)| *p == path) {
        return !methods.contains(&ctx.method.as_str());
    }
    path != "/cmd" && !named_by_php(&ctx.env.app_dir, path)
}

/* ------------------------------------------------------------ answers ------------------------------------------------------------ */

/// `adminJson(403, …)`.
fn admin_refusal(ctx: &mut Ctx) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 403;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("Vary", "Cookie");
    r.body = phpjson::encode(&json!({"ok": false, "error": "Acceso administrativo restringido."}), phpjson::UNICODE_SLASHES);
    r
}

/// `securityAdminAuthorized()`: `Php` where the secret may be in a store only PHP reads.
fn diag_authorized(ctx: &Ctx) -> Step<bool> {
    let Ok(secret) = ctx.env.secret("L8_ADMIN_DIAG_SECRET") else { return Step::Php };
    if secret.is_empty() {
        return Step::Go(false);
    }
    let header = security::php_server_var(ctx, "HTTP_X_L8_ADMIN").unwrap_or_default();
    Step::Go(!header.is_empty() && header == secret)
}

/// `hwJson([...disabled...], 404)`.
fn workspace_disabled(ctx: &mut Ctx) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 404;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    let payload: Value = json!({"ok": false, "error": "disabled", "message": "El espacio de trabajo aislado no está activado en este servidor."});
    r.body = phpjson::encode(&payload, phpjson::UNICODE_SLASHES);
    r
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let path = ctx.path.clone();
    let Some(kind) = classify(&path) else { return Step::Php };
    // Everything that needs PHP is decided before any step counts or writes.
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let get = ctx.method.as_str() == "GET";
    match kind {
        Kind::HostExec if !certainly_not_admin(ctx) => return Step::Php,
        Kind::EnvStatus if get && step!(diag_authorized(ctx)) => return Step::Php,
        Kind::Workspace if std::env::var("L8_HOSTED_WORKSPACE").as_deref() == Ok("1") => return Step::Php,
        Kind::NotFound if !reaches_final_404(ctx, &path) => return Step::Php,
        _ => {}
    }
    step!(gates::router_prelude_gates_only(state, ctx).await);
    step!(api_php::preamble(state, ctx).await);
    let reply = match kind {
        Kind::HostExec => admin_refusal(ctx),
        Kind::Workspace => workspace_disabled(ctx),
        // `GET` without the header answers exactly what the final 404 answers.
        Kind::EnvStatus | Kind::NotFound => api_php::not_found(ctx),
    };
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
