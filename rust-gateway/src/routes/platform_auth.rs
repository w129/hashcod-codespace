//! `/api/platform-auth` (platform-auth-api.php), the actions that need neither the account service (GoTrue), Cloudflare,
//! nor post-quantum signatures:
//! - `GET ?action=session`: who is signed in, polled by every open window;
//! - `GET ?action=oauth|callback`: the retired GitHub sign-in, a closed door (limit, clear the PKCE cookie, landing page);
//! - any other `GET` action: 400; a method other than GET and POST: 405;
//! - `POST logout`; `POST signup` (410, accounts are created with «Crear cuenta»); unknown POST actions (400);
//! - `POST guest` and `POST login` up to the point where PHP would call Cloudflare or GoTrue: the consent refusal, the
//!   limit, a missing Turnstile token, an existing session, no service key, an invalid or expired guest pass, an invalid
//!   address or password.
//!
//! `Step::Php` (decided before anything is counted): `recover`, `confirm-recovery`, `pq-invite`, `pq-signup`,
//! `pq-login`; a guest entry or login that would reach Cloudflare or GoTrue; an array `action` in the query; a body
//! serde_json cannot read as PHP does; for `session`: accounts required and nobody signed in (PHP then reads GoTrue's
//! settings and the Turnstile configuration), the shared Redis state configured (the last-login marker may live there),
//! and a last-login file PHP's `is_numeric` / `(int)` would read in a way not reproduced here.

use std::io::ErrorKind;

use serde_json::{json, Value};

use crate::core::platform_access::{self as pa, Visitor};
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/platform-auth";

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: hcs::MAX_BODY })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(async move {
        let head = ctx.method.as_str().eq_ignore_ascii_case("HEAD");
        let answer = run(state, ctx).await;
        crate::core::router_steps::head_without_body(head, answer)
    })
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

/// `$_GET['action'] ?? 'session'`, `None` for an array parameter (PHP would cast it to "Array" with a warning).
fn get_action(ctx: &Ctx) -> Option<String> {
    let array_action = ctx.query.split('&').any(|pair| {
        let key = crate::core::url_decode(pair.split_once('=').map_or(pair, |(k, _)| k));
        key.split('[').next().map(|base| base.replace(['.', ' '], "_")) == Some("action".into()) && key.contains('[')
    });
    (!array_action).then(|| ctx.get("action").unwrap_or_else(|| "session".into()))
}

/// What a POST is decided to do once the shared checks pass, worked out before anything is counted.
enum Post {
    /// `hcsJson(['ok' => false, 'error' => …], status)` before any limit is counted (unknown action, signup).
    Refuse(&'static str, u16),
    Logout { guest: bool },
    /// `policyConsentGuard()`, then the limit `auth-<name>`, then this answer (or the consent refusal).
    Limited { consent_ok: bool, bucket: &'static str, limit: u32, then: Box<Post> },
    Answer(Value, u16),
}

/// `hashcodAuthEmail($v) !== null`; `None` for an address `filter_email` leaves to PHP.
fn email_ok(v: Option<&Value>) -> Option<bool> {
    let Some(Value::String(s)) = v else { return Some(false) };
    let e = crate::core::env::php_trim(s).to_ascii_lowercase();
    if e.len() > 254 {
        return Some(false);
    }
    crate::core::filter_email::validate(&e)
}

/// `hashcodAuthPasswordOk($v)`.
fn password_ok(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::String(s)) if (8..=72).contains(&s.len()))
}

fn is_uuid_lower(v: &str) -> bool {
    let b = v.as_bytes();
    b.len() == 36 && b.iter().enumerate().all(|(i, &c)| if [8, 13, 18, 23].contains(&i) { c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(&c) })
}

/// `guestAccountEnter()` where it answers without the account service: `None` where PHP would call it.
fn guest_enter(ctx: &Ctx, visitor: &Visitor, now: i64) -> Step<Option<(Value, u16)>> {
    let fail = |status: u16, error: &str| Step::Go(Some((json!({"ok": false, "error": error}), status)));
    if visitor.session.is_some() {
        return fail(409, "Cierra tu sesión actual antes de entrar como invitado.");
    }
    if !visitor.has_admin_key {
        return fail(503, "El acceso de invitado no está disponible ahora. Intenta de nuevo.");
    }
    let raw = ctx.cookie("hashcod_guest_account_pass_v1").unwrap_or("");
    if raw.is_empty() {
        return Step::Go(None); // a new guest account: its own limit, then the account service
    }
    let pass = step!(auth::open_signed(&ctx.env, raw));
    let valid = pass.as_ref().filter(|p| p.is_object() || p.is_array()).and_then(|p| {
        let ok = pa::get(p, "kind") == Some(&json!("guest-account-pass-v1"))
            && pa::php_str(pa::get(p, "host")) == visitor.host
            && pa::get(p, "uid").and_then(Value::as_str).is_some_and(is_uuid_lower);
        ok.then(|| pa::int(pa::get(p, "until"))).flatten()
    });
    match valid {
        None => fail(403, "No se pudo verificar tu pase de invitado."),
        Some(until) if until <= now => fail(410, "Tus 3 días de invitado terminaron. Inicia sesión o crea tu cuenta para continuar."),
        Some(_) => Step::Go(None), // the account service confirms the pass
    }
}

/// The POST actions answered here; `Php` (decided before anything is counted) for every other one.
fn plan_post(ctx: &Ctx, body: &Value, now: i64) -> Step<Post> {
    let action = match crate::core::phpjson::get(body, "action") {
        Some(Value::String(a)) => a.as_str(),
        _ => "",
    };
    match action {
        "recover" | "confirm-recovery" | "pq-invite" | "pq-signup" | "pq-login" => Step::Php,
        "logout" => {
            let visitor = step!(Visitor::read(ctx));
            Step::Go(Post::Logout { guest: visitor.session.as_ref().is_some_and(|s| s.guest_until > 0) })
        }
        "guest" | "login" => {
            let visitor = step!(Visitor::read(ctx));
            let version = step!(pa::policy_version(ctx));
            let consent_ok = pa::consent_data(ctx, &visitor.secret, &visitor.host, &version).is_some();
            if action == "login" {
                let then = match step!(email_ok(crate::core::phpjson::get(body, "email")).map_or(Step::Php, Step::Go)) {
                    false => Post::Answer(json!({"ok": false, "error": "Escribe un correo válido."}), 400),
                    true if !password_ok(crate::core::phpjson::get(body, "password")) => {
                        Post::Answer(json!({"ok": false, "error": "La contraseña debe tener entre 8 y 72 caracteres."}), 400)
                    }
                    true if consent_ok => return Step::Php, // Turnstile and GoTrue
                    true => Post::Answer(Value::Null, 0), // never reached: the consent refusal comes first
                };
                return Step::Go(Post::Limited { consent_ok, bucket: "auth-login", limit: 15, then: Box::new(then) });
            }
            let then = if step!(super::turnstile_config::turnstile_enabled(ctx)) {
                let token = match crate::core::phpjson::get(body, "turnstileToken") {
                    Some(Value::String(t)) => t.as_str(),
                    _ => "",
                };
                if !token.is_empty() && consent_ok {
                    return Step::Php; // cfTurnstileVerify asks Cloudflare
                }
                Post::Answer(json!({"ok": false, "error": "Completa la verificación de Cloudflare antes de entrar como invitado.", "turnstileFailed": true}), 403)
            } else {
                match step!(guest_enter(ctx, &visitor, now)) {
                    Some((payload, status)) => Post::Answer(payload, status),
                    None if consent_ok => return Step::Php,
                    None => Post::Answer(Value::Null, 0),
                }
            };
            Step::Go(Post::Limited { consent_ok, bucket: "auth-guest", limit: 20, then: Box::new(then) })
        }
        "signup" => Step::Go(Post::Refuse("Las cuentas se crean desde «Crear cuenta»: recibirás tu xu.dni para iniciar sesión.", 410)),
        _ => Step::Go(Post::Refuse("Acción no válida.", 400)),
    }
}

/// `hashcodAuthLimit($bucket, $limit, 600)`.
fn auth_limit(ctx: &mut Ctx, bucket: &str, limit: u32) -> Step<()> {
    let r = step!(security::rate_allow_sliding(ctx, bucket, limit, 600, None));
    if !r.allowed {
        ctx.out.header("Retry-After", r.retry_after.to_string());
        return pa::halt(ctx, json!({"ok": false, "error": "Demasiados intentos. Espera unos minutos e intenta de nuevo."}), 429);
    }
    Step::Go(())
}

/// The shared checks every request passes before its action (method, origin, size, `securityBootstrap('api')` on the
/// status path), in PHP's order.
fn entry_checks(ctx: &mut Ctx, method: &str) -> Step<()> {
    if (method == "POST" || pa::server_var(ctx, "HTTP_ORIGIN").is_some()) && !auth::origin_allowed(ctx) {
        return pa::halt(ctx, json!({"ok": false, "error": "Same-origin request required."}), 403);
    }
    if method == "POST" && pa::cross_site(ctx) {
        return pa::halt(ctx, json!({"ok": false, "error": "Same-origin request required."}), 403);
    }
    if pa::content_length(ctx) > 8192 {
        return pa::halt(ctx, json!({"ok": false, "error": "Request too large."}), 413);
    }
    pa::bootstrap_status(ctx)
}

async fn run(_state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let method = ctx.method.as_str().to_ascii_uppercase();
    let now = auth::now();
    if method != "GET" && method != "POST" {
        return pa::halt(ctx, json!({"ok": false, "error": "Method not allowed."}), 405);
    }
    if method == "POST" {
        let peek = match hcs::body(&pa::probe_copy(ctx)) {
            Step::Go(b) => Some(b),
            Step::Halt(_) => None, // a 413/400 PHP sends after the shared checks
            Step::Php => return Step::Php,
        };
        let plan = match &peek {
            Some(body) => Some(step!(plan_post(ctx, body, now))),
            None => None,
        };
        step!(entry_checks(ctx, &method));
        let body = step!(hcs::body(ctx));
        let action = match crate::core::phpjson::get(&body, "action") {
            Some(Value::String(a)) => a.clone(),
            _ => String::new(),
        };
        if !["recover", "pq-signup", "pq-login"].contains(&action.as_str()) && pa::content_length(ctx) > 2048 {
            return pa::halt(ctx, json!({"ok": false, "error": "Request too large."}), 413);
        }
        return answer_post(ctx, plan.expect("the same body decoded before the checks"), now);
    }
    let Some(action) = get_action(ctx) else { return Step::Php };
    if action != "session" {
        step!(entry_checks(ctx, &method));
        if action == "oauth" || action == "callback" {
            step!(auth_limit(ctx, "auth-oauth", 20));
            let secure = auth::is_https(ctx);
            if let Some(cookie) = auth::setcookie_header("hashcod_auth_pkce_v1", "", now - 3600, PATH, secure, true, "Lax", now) {
                ctx.out.add_header("Set-Cookie", cookie);
            }
            let mut r = std::mem::take(&mut ctx.out);
            r.status = 200;
            r.header("Content-Type", "text/html; charset=utf-8");
            r.header("Cache-Control", "no-store");
            r.header("Referrer-Policy", "no-referrer");
            r.body = LANDING.as_bytes().to_vec();
            return Step::Halt(r);
        }
        return pa::halt(ctx, json!({"ok": false, "error": "Acción no válida."}), 400);
    }
    session(ctx, now).await
}

/// `hashcodAuthLanding('/')`.
const LANDING: &str = "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><meta name=\"robots\" content=\"noindex\"><meta http-equiv=\"refresh\" content=\"0;url=/\"><title>Hashcod</title></head><body style=\"font:16px system-ui;background:#141413;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0\">Entrando…</body></html>";

fn answer_post(ctx: &mut Ctx, plan: Post, now: i64) -> Step<Reply> {
    match plan {
        Post::Refuse(error, status) => pa::halt(ctx, json!({"ok": false, "error": error}), status),
        Post::Answer(payload, status) => pa::halt(ctx, payload, status),
        Post::Logout { guest } => {
            if guest {
                auth::set_cookie(ctx, auth::PERIOD_COOKIE, "", now - 3600);
            }
            auth::set_cookie(ctx, auth::AUTH_COOKIE, "", now - 3600);
            pa::halt(ctx, json!({"ok": true}), 200)
        }
        Post::Limited { consent_ok, bucket, limit, then } => {
            if !consent_ok {
                return Step::Halt(pa::consent_refusal(ctx));
            }
            step!(auth_limit(ctx, bucket, limit));
            answer_post(ctx, *then, now)
        }
    }
}

async fn session(ctx: &mut Ctx, now: i64) -> Step<Reply> {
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
