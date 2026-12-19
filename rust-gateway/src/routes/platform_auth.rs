//! `GET /api/platform-auth?action=session` only, moved from `platform-auth-api.php`: who is signed in, polled by every
//! open window. Every other action, method or query goes to PHP untouched.
//!
//! Also `Step::Php` (before any side effect): accounts required and nobody signed in (PHP then reads GoTrue's settings and
//! the Turnstile configuration), the shared Redis state configured (the last-login marker may live there), and a
//! last-login file PHP's `is_numeric` / `(int)` would read in a way not reproduced here (anything but plain digits that
//! is not plainly non-numeric).

use std::io::ErrorKind;

use serde_json::{json, Value};

use crate::core::platform_access::{self as pa, Visitor};
use crate::core::{auth, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/platform-auth";

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: 0 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

/// `$_GET['action'] ?? 'session'` is `session`. A query that sets `action` as an array is left to PHP.
fn is_session_action(ctx: &Ctx) -> bool {
    let array_action = ctx.query.split('&').any(|pair| {
        let key = crate::core::url_decode(pair.split_once('=').map_or(pair, |(k, _)| k));
        key.split('[').next().map(|base| base.replace(['.', ' '], "_")) == Some("action".into()) && key.contains('[')
    });
    !array_action && ctx.get("action").map_or(true, |a| a == "session")
}

/// `sessionAlertDir()`: the directory, made 0700 (it also runs when the file is only read).
fn session_alert_dir(ctx: &Ctx) {
    let dir = ctx.env.app_dir.join("data_storage/platform-session-alert");
    if !dir.is_dir() {
        let _ = make_dir(&dir);
    }
    set_mode(&dir, 0o700);
}

/// `sessionAlertLatest($uid)` from the file PHP writes (`data_storage/platform-session-alert/<uid>.txt`). `Php` for
/// contents whose PHP reading is not reproduced.
fn last_login(ctx: &Ctx, uid: &str) -> Step<Value> {
    let dir = ctx.env.app_dir.join("data_storage/platform-session-alert");
    let raw = match std::fs::read(dir.join(format!("{uid}.txt"))) {
        Ok(raw) => raw,
        Err(e) if e.kind() == ErrorKind::NotFound => return Step::Go(Value::Null),
        Err(_) => return Step::Go(Value::Null), // @file_get_contents failed: false, not numeric
    };
    if !raw.is_empty() && raw.len() <= 18 && raw.iter().all(u8::is_ascii_digit) {
        return Step::Go(json!(std::str::from_utf8(&raw).unwrap_or("0").parse::<i64>().unwrap_or(0)));
    }
    let numeric_chars = |b: &u8| b.is_ascii_digit() || matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'\x0B' | b'\x0C' | b'+' | b'-' | b'.' | b'e' | b'E');
    if raw.is_empty() || !raw.iter().any(u8::is_ascii_digit) || !raw.iter().all(numeric_chars) {
        return Step::Go(Value::Null);
    }
    Step::Php
}

#[cfg(unix)]
fn make_dir(dir: &std::path::Path) -> std::io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)
}
#[cfg(not(unix))]
fn make_dir(dir: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)
}
#[cfg(unix)]
fn set_mode(path: &std::path::Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode));
}
#[cfg(not(unix))]
fn set_mode(_path: &std::path::Path, _mode: u32) {}

async fn run(_state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method.as_str().to_ascii_uppercase() != "GET" || !is_session_action(ctx) {
        return Step::Php;
    }
    let now = auth::now();
    let visitor = step!(Visitor::read(ctx));
    let required = auth::auth_required(&ctx.env);
    if required && visitor.session.is_none() {
        return Step::Php; // hashcodAuthSettings (GoTrue), recovery readiness and Turnstile
    }
    if visitor.session.is_some() && security::shared_state_configured() {
        return Step::Php; // sessionAlertLatest reads Redis first
    }
    let last = match &visitor.session {
        Some(s) => Some(step!(last_login(ctx, &s.uid))),
        None => None,
    };

    if pa::server_var(ctx, "HTTP_ORIGIN").is_some() && !auth::origin_allowed(ctx) {
        return pa::halt(ctx, json!({"ok": false, "error": "Same-origin request required."}), 403);
    }
    if pa::content_length(ctx) > 8192 {
        return pa::halt(ctx, json!({"ok": false, "error": "Request too large."}), 413);
    }
    step!(pa::bootstrap_status(ctx));
    let session = visitor.session.as_ref();
    let guest_until = session.map_or(0, |s| s.guest_until);
    let mut out = json!({
        "ok": true, "required": required, "signedIn": session.is_some(),
        "email": session.map_or(Value::Null, |s| json!(s.email)), "userId": session.map_or(Value::Null, |s| json!(s.uid)),
        "guest": {"active": guest_until > now, "expiresAt": guest_until},
        "serverNow": now,
    });
    if let Some(last) = last {
        session_alert_dir(ctx);
        out["lastLoginAt"] = last;
    }
    Step::Go(std::mem::take(&mut ctx.out).hcs_json(&out, 200))
}

#[cfg(test)]
mod tests;
