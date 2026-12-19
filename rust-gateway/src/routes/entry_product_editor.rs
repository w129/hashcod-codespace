//! `/api/entry-product-editor` (`entry-product-editor.php`): the 6-digit code that unlocks the entry product editor,
//! with 6 wrong tries per 5 minutes per address and browser, counted in the same files PHP writes
//! (`<sys temp dir>/hashcod-entry-product-2fa/<sha256(ip|ua)>.json`, `{"window":…,"attempts":…}`, written under flock).
//!
//! router.php reaches it after the period guard (Pro required) and `pqaRequirePermitForMutation`, without
//! `securityBootstrap`. Handed to PHP: a float `code` (PHP's float spelling is not reproduced) and bodies serde_json
//! cannot read as PHP does.

use std::io::Write as _;
use std::path::PathBuf;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::{Fut, Route};
use crate::core::router_steps::{php_index, php_intval, php_string, php_trim, pqa_require_permit_for_mutation, reply_with, secret_get, server_var};
use crate::core::{hcs, Ctx, Reply, Step};
use crate::{step, State};

const PATH: &str = "/api/entry-product-editor";
const DEFAULT_DIGEST: &str = "61b473ef969634fcdd630c8f24c192b5f5faf200b145ec348623b7a977cba959";

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: 1 << 20 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn now() -> i64 {
    crate::core::auth::now()
}

fn json_out(base: &Reply, status: u16, payload: Value) -> Step<Reply> {
    Step::Halt(reply_with(base, status, crate::seal::php_json_unicode(&payload)))
}

/// `entryProductSameOrigin()`.
fn same_origin(ctx: &Ctx) -> bool {
    let host = php_trim(&server_var(ctx, "HTTP_HOST").unwrap_or_default()).to_ascii_lowercase();
    let origin = server_var(ctx, "HTTP_ORIGIN").unwrap_or_default();
    let origin = php_trim(&origin);
    if origin.is_empty() {
        let site = php_trim(&server_var(ctx, "HTTP_SEC_FETCH_SITE").unwrap_or_default()).to_ascii_lowercase();
        return site.is_empty() || ["same-origin", "same-site", "none"].contains(&site.as_str());
    }
    let Some((_, host_part, port)) = crate::core::auth::parse_url_scheme_host_port(origin.as_bytes()) else { return false };
    let origin_host = php_trim(&String::from_utf8_lossy(&host_part.unwrap_or_default())).to_ascii_lowercase();
    let origin_port = port.map(|p| format!(":{p}")).unwrap_or_default();
    !origin_host.is_empty() && format!("{origin_host}{origin_port}") == host
}

/// `entryProductRateFile()` (it also creates the directory, 0700).
fn rate_file(ctx: &Ctx) -> PathBuf {
    let ip = ctx.remote_addr.to_string();
    let ua = server_var(ctx, "HTTP_USER_AGENT").unwrap_or_else(|| "unknown".into());
    let key: String = Sha256::digest(format!("{}|{}", php_trim(&ip), php_trim(&ua)).as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    let dir = sys_temp_dir().join("hashcod-entry-product-2fa");
    if !dir.is_dir() {
        use std::os::unix::fs::DirBuilderExt;
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir);
    }
    dir.join(format!("{key}.json"))
}

/// `sys_get_temp_dir()`: `TMPDIR` without its trailing slash, else /tmp.
fn sys_temp_dir() -> PathBuf {
    match std::env::var("TMPDIR") {
        Ok(v) if !v.is_empty() => {
            let t = v.trim_end_matches('/');
            PathBuf::from(if t.is_empty() { "/" } else { t })
        }
        _ => PathBuf::from("/tmp"),
    }
}

/// `entryProductRateState()`.
fn rate_state(file: &PathBuf, now: i64) -> (i64, i64) {
    let mut state = (now, 0);
    if let Ok(raw) = std::fs::read(file) {
        if let Step::Go(Some(v)) = hcs::php_json_decode(&raw) {
            state.0 = php_index(&v, "window").filter(|x| !x.is_null()).map(php_intval).unwrap_or(now);
            state.1 = php_index(&v, "attempts").filter(|x| !x.is_null()).map(php_intval).unwrap_or(0);
        }
    }
    if now - state.0 >= 300 {
        state = (now, 0);
    }
    state
}

/// `file_put_contents($file, json_encode($state), LOCK_EX)`.
fn rate_write(file: &PathBuf, state: (i64, i64)) {
    let Ok(mut f) = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(file) else { return };
    if f.lock().is_err() {
        return;
    }
    let _ = f.set_len(0);
    let _ = f.write_all(format!("{{\"window\":{},\"attempts\":{}}}", state.0, state.1).as_bytes());
    let _ = f.unlock();
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    // What would end in PHP, decided first.
    let body = if ctx.method.as_str() == "POST" { step!(hcs::php_json_decode(&ctx.body)) } else { None };
    if let Some(Value::Number(n)) = body.as_ref().and_then(|b| php_index(b, "code")) {
        if n.as_i64().is_none() {
            return Step::Php;
        }
    }
    let configured = step!(secret_get(ctx, "HASHCOD_ENTRY_PRODUCT_EDIT_CODE", ""));

    step!(crate::core::router_steps::period_guard(state, ctx, true, true).await);
    step!(pqa_require_permit_for_mutation(ctx, PATH));

    let mut base = ctx.out.clone();
    base.header("Content-Type", "application/json; charset=utf-8");
    base.header("Cache-Control", "no-store, no-cache, must-revalidate");
    base.header("Pragma", "no-cache");
    base.header("X-Content-Type-Options", "nosniff");

    if ctx.method.as_str() != "POST" {
        return json_out(&base, 405, json!({"ok": false, "error": "method_not_allowed"}));
    }
    if !same_origin(ctx) {
        return json_out(&base, 403, json!({"ok": false, "error": "origin_mismatch"}));
    }
    let now = now();
    let file = rate_file(ctx);
    let (window, mut attempts) = rate_state(&file, now);
    if attempts >= 6 {
        let retry = (300 - (now - window)).max(1);
        base.header("Retry-After", retry.to_string());
        return json_out(&base, 429, json!({"ok": false, "error": "too_many_attempts", "retry_after": retry}));
    }
    let code: String = match &body {
        Some(b) => php_string(php_index(b, "code")).unwrap_or_default().chars().filter(|c| c.is_ascii_digit()).collect(),
        None => String::new(),
    };
    if code.len() != 6 {
        return json_out(&base, 400, json!({"ok": false, "error": "invalid_code_format"}));
    }
    let configured = php_trim(&configured);
    let valid = if configured.len() == 6 && configured.bytes().all(|b| b.is_ascii_digit()) {
        configured == code
    } else {
        let digest: String = Sha256::digest(code.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
        digest == DEFAULT_DIGEST
    };
    if !valid {
        attempts += 1;
        rate_write(&file, (window, attempts));
        return json_out(&base, 401, json!({"ok": false, "error": "invalid_code", "attempts_remaining": (6 - attempts).max(0)}));
    }
    let _ = std::fs::remove_file(&file);
    json_out(&base, 200, json!({"ok": true, "verified": true}))
}
