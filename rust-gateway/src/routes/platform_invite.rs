//! `POST /api/platform-invite`, moved from `platform-invite-api.php` and `platform-invite-lib.php`:
//! `{action:'create'}` (only a paid Hashcod Pro account) stores a one-time invite code; `{action:'redeem', code}` (anyone)
//! uses it and gives this browser its own 5-day guest window.
//!
//! The invite files are PHP's: `data_storage/platform-invites/<code>.json`, created exclusively (`fopen 'x'`) and redeemed
//! under `flock(LOCK_EX)`, so PHP and Rust can share them. `Step::Php` (before any side effect) with the shared Redis
//! state configured (PHP keeps invites there), for `create` by a signed-in account while a service key is configured
//! (Pro comes from the account service), and for a body PHP would decode differently from serde_json.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::core::platform_access::{self as pa, Visitor};
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/platform-invite";
/// `INVITE_GUEST_DAYS`.
const GUEST_DAYS: i64 = 5;

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: 8192 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

fn fail<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    pa::halt(ctx, json!({"ok": false, "error": error}), status)
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode));
}
#[cfg(not(unix))]
fn set_mode(_path: &Path, _mode: u32) {}

/// `inviteDir()`: made 0700 when missing, and chmod 0700 every time.
fn invite_dir(ctx: &Ctx) -> PathBuf {
    let dir = ctx.env.app_dir.join("data_storage/platform-invites");
    if !dir.is_dir() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir);
        }
        #[cfg(not(unix))]
        let _ = std::fs::create_dir_all(&dir);
    }
    set_mode(&dir, 0o700);
    dir
}

/// `inviteCreate($ownerToken)` (file branch): the code, or `None` where PHP could not store it.
fn invite_create(ctx: &Ctx, owner: &str, now: i64) -> Option<String> {
    let mut raw = [0u8; 16];
    getrandom::getrandom(&mut raw).ok()?;
    let code: String = raw.iter().map(|b| format!("{b:02x}")).collect();
    let record = json!({"owner": owner, "createdAt": now, "used": false});
    let path = invite_dir(ctx).join(format!("{code}.json"));
    #[cfg(unix)]
    let mut file = {
        use std::os::unix::fs::OpenOptionsExt;
        OpenOptions::new().write(true).create_new(true).mode(0o666).open(&path).ok()?
    };
    #[cfg(not(unix))]
    let mut file = OpenOptions::new().write(true).create_new(true).open(&path).ok()?;
    let _ = file.write_all(&crate::seal::php_json(&record));
    Some(code)
}

/// `flock($fh, LOCK_EX)` / `LOCK_UN` (released on close too).
#[cfg(unix)]
fn flock(file: &File, op: i32) {
    use std::os::unix::io::AsRawFd;
    extern "C" {
        fn flock(fd: i32, operation: i32) -> i32;
    }
    unsafe {
        flock(file.as_raw_fd(), op);
    }
}
#[cfg(not(unix))]
fn flock(_file: &File, _op: i32) {}

const LOCK_EX: i32 = 2;
const LOCK_UN: i32 = 8;

/// `/^[a-f0-9]{32}$/D`.
fn is_code(code: &str) -> bool {
    code.len() == 32 && code.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `inviteRedeem($code)` (file branch). `Php` where the stored record holds what PHP would decode differently.
fn invite_redeem(ctx: &Ctx, code: &str) -> Step<bool> {
    if !is_code(code) {
        return Step::Go(false);
    }
    let path = invite_dir(ctx).join(format!("{code}.json"));
    if !path.is_file() {
        return Step::Go(false);
    }
    // fopen($file, 'c+'): read and write, created if missing, never truncated.
    #[cfg(unix)]
    let opened = {
        use std::os::unix::fs::OpenOptionsExt;
        OpenOptions::new().read(true).write(true).create(true).mode(0o666).open(&path)
    };
    #[cfg(not(unix))]
    let opened = OpenOptions::new().read(true).write(true).create(true).open(&path);
    let Ok(mut file) = opened else { return Step::Go(false) };
    flock(&file, LOCK_EX);
    let result = (|| {
        let mut raw = Vec::new();
        if file.read_to_end(&mut raw).is_err() {
            return Step::Go(false);
        }
        let data = if raw.is_empty() { None } else { step!(hcs::decode_php(&raw)) };
        let mut map = match data {
            Some(Value::Object(map)) => map,
            // A list is a PHP array too: setting `used` turns it into an object keyed "0", "1"…
            Some(Value::Array(items)) => items.into_iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
            _ => return Step::Go(false),
        };
        if !pa::php_empty(map.get("used")) {
            return Step::Go(false);
        }
        map.insert("used".into(), json!(true));
        let Some(encoded) = hcs::encode_php(&Value::Object(map)) else { return Step::Php };
        let _ = file.set_len(0);
        let _ = file.seek(SeekFrom::Start(0));
        let _ = file.write_all(&pa::escape_unicode(&encoded));
        let _ = file.flush();
        Step::Go(true)
    })();
    flock(&file, LOCK_UN);
    result
}

async fn run(_state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let now = auth::now();
    if security::shared_state_configured() {
        return Step::Php; // inviteCreate / inviteRedeem use Redis first (bootstrap also hands these to PHP)
    }
    let visitor = step!(Visitor::read(ctx));
    let version = step!(pa::policy_version(ctx));
    let body_probe = hcs::body(ctx);
    if let Step::Php = body_probe {
        return Step::Php;
    }
    if let Step::Go(body) = &body_probe {
        if pa::get(body, "action") == Some(&json!("create")) && visitor.session.is_some() && visitor.has_admin_key {
            return Step::Php; // platformProActive → accountProEnds: PHP's cache, then GoTrue
        }
        if pa::get(body, "action") == Some(&json!("create")) {
            step!(visitor.pro_ends(ctx, now));
        }
    }

    if ctx.method.as_str() != "POST" {
        return fail(ctx, "Method not allowed.", 405);
    }
    if !auth::origin_allowed(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    if pa::cross_site(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    step!(pa::bootstrap_status(ctx));
    let body = step!(hcs::body(ctx));
    let action = match pa::get(&body, "action") {
        Some(Value::String(a)) if a == "create" || a == "redeem" => a.clone(),
        _ => return fail(ctx, "Acción no soportada.", 400),
    };
    let create = action == "create";
    let rate = step!(security::rate_allow_sliding(ctx, &format!("platform_invite_{action}"), if create { 10 } else { 20 }, 60, None));
    if !rate.allowed {
        return fail(ctx, "Demasiados intentos. Espera un minuto.", 429);
    }

    if create {
        if pa::consent_data(ctx, &visitor.secret, &visitor.host, &version).is_none() {
            return Step::Halt(pa::consent_refusal(ctx));
        }
        let guest = visitor.session.as_ref().is_some_and(|s| s.guest_until > 0);
        if guest || !visitor.period_active(ctx, now) || step!(visitor.pro_ends(ctx, now)).is_none() {
            return fail(ctx, "Solo las cuentas con Premium+ activo pueden invitar.", 403);
        }
        let owner = match visitor.period.as_ref().and_then(|d| pa::get(d, "token")) {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(t)) => t.clone(),
            Some(other) => pa::php_str(Some(other)),
        };
        let code = if owner.is_empty() { None } else { invite_create(ctx, &owner, now) };
        let Some(code) = code else { return fail(ctx, "No se pudo crear la invitación. Intenta de nuevo.", 503) };
        return Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "code": code}), 200));
    }

    let code = match pa::get(&body, "code") {
        Some(Value::String(c)) => c.clone(),
        _ => String::new(),
    };
    if !step!(invite_redeem(ctx, &code)) {
        return fail(ctx, "Esta invitación no es válida o ya fue usada.", 410);
    }
    // guestGrant(): this browser's own 5-day window.
    let expires_at = now + GUEST_DAYS * 86400;
    let sealed = visitor.secret.seal(&json!({"kind": "guest-v1", "host": visitor.host, "expiresAt": expires_at}));
    auth::set_cookie(ctx, pa::GUEST_COOKIE, &sealed, expires_at);
    Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "guest": {"active": true, "expiresAt": expires_at}}), 200))
}

#[cfg(test)]
mod tests;
