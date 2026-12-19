//! `/api/platform-auth` (platform-auth-api.php):
//! - `GET ?action=session`: who is signed in, polled by every open window;
//! - `GET ?action=oauth|callback`: the retired GitHub sign-in, a closed door (limit, clear the PKCE cookie, landing page);
//! - any other `GET` action: 400; a method other than GET and POST: 405;
//! - `POST logout`; `POST signup` (410, accounts are created with «Crear cuenta»); unknown POST actions (400);
//! - `POST login`: the consent refusal, the limit, the address and password checks, Cloudflare Turnstile
//!   (`core::turnstile`), GoTrue's password grant (`core::gotrue`), the session cookie and the last-login marker;
//! - `POST guest`: the consent refusal, the limit, Turnstile, then `guestAccountEnter()`: an existing session, no
//!   service key, the browser pass (checked, then confirmed with GoTrue's admin API) or a new guest account (its own
//!   daily limit, GoTrue's admin API, the pass cookie), the session cookie and the policy acceptance written into the
//!   account (`policyConsentOnLogin`);
//! - `POST confirm-recovery`: the pending cookie, the recovery record written into the account, the session, the
//!   sign-in history and the last-login marker;
//! - `POST login` with a service key: as above, then either a new recovery signature (ML-DSA-87, signed by PHP's own
//!   Python helper `scripts/mldsa87_access.py`, run the same way through `core::pqa_crypto`) shown once with the pending
//!   cookie, or the session, the policy acceptance written into the account and the sign-in history;
//! - `POST recover`: the consent refusal, the limit, the service check, the password, the code, the per-account limit,
//!   the account's record and the signature (verified by the helper), the new password and epoch, a new code and the
//!   pending cookie.
//!
//! `Step::Php` (decided before anything is counted): `pq-invite`, `pq-signup` and `pq-login` (key-file accounts: ML-DSA-87
//! + Ed448 keys minted and checked by PHP's Python helpers, stored in Supabase Storage, rental codes); a login or
//! recovery with a service key whose platform key pair is not configured, or is kept only in the local vault while the
//! shared store is on (PHP then generates it under a lock file, or promotes it to the shared store); a login with a
//! service key when the policies file cannot be read as PHP reads it; a login, guest entry or confirmation that would
//! call GoTrue or start a session while the shared Redis state is configured (PHP's cache and last-login marker live
//! there); a guest entry that would reach the account service when the policies file cannot be read as PHP reads it
//! (its SHA-256 goes into the account); an array `action` in the query; a body serde_json cannot read as PHP does; for
//! `session`: accounts required and nobody signed in (PHP then reads GoTrue's settings and the Turnstile
//! configuration), the shared Redis state configured (the last-login marker may live there), and a last-login file PHP's
//! `is_numeric` / `(int)` would read in a way not reproduced here.
//!
//! Not reproduced: the per-process cache entries PHP writes after a sign-in (see `core::gotrue`).

use std::io::ErrorKind;

use serde_json::{json, Value};

use crate::core::platform_access::{self as pa, Visitor};
use crate::core::gotrue::{self, Gotrue};
use crate::core::pqa_crypto::{self, ActionKeys};
use crate::core::turnstile::Turnstile;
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
    /// A login past its own checks: Turnstile, then GoTrue's password grant.
    Login(Box<LoginPlan>),
    /// A guest entry past the limit: Turnstile, then `guestAccountEnter()`.
    Guest(Box<GuestPlan>),
    /// `confirm-recovery` past the limit.
    Confirm(Box<ConfirmPlan>),
    /// `recover` past the limit, the service check, the password and the code's shape.
    Recover(Box<RecoverPlan>),
}

/// What the account actions read, read before anything is counted.
struct Shared {
    visitor: Visitor,
    version: String,
    consent: Option<pa::Consent>,
}

struct LoginPlan {
    shared: Shared,
    gotrue: Gotrue,
    turnstile: Turnstile,
    email: String,
    password: String,
    /// `(string)($body['turnstileToken'] ?? $body['cf_turnstile_response'] ?? '')`.
    token: String,
    /// With a service key: the platform's signing pair (`hashcodRecoveryReady()`) and the policies' SHA-256 (what
    /// `policyConsentOnLogin` may write into the account).
    recovery: Option<(ActionKeys, String)>,
}

/// `recover` once the code parsed: `hashcodRecoveryParse()`'s uid and signature.
struct RecoverPlan {
    shared: Shared,
    gotrue: Gotrue,
    keys: ActionKeys,
    uid: String,
    sig: String,
    raw: Vec<u8>,
    password: String,
}

/// How `guestAccountEnter()` goes, decided from the cookies alone.
enum GuestStart {
    Answer(Value, u16),
    /// A valid, unexpired browser pass: the account service confirms it.
    Pass { uid: String, until: i64 },
    /// No pass: a new guest account.
    New,
}

struct GuestPlan {
    shared: Shared,
    gotrue: Gotrue,
    turnstile: Turnstile,
    token: String,
    start: GuestStart,
    /// `hashcodPlatformPoliciesSha256()`, when the account service may need it.
    policy_sha: Option<String>,
}

/// `hashcodAuthPendingGet()` as `confirm-recovery` uses it.
struct Pending {
    rotate: bool,
    uid: String,
    /// `$pending['email']` as signed (the answer echoes it) and `(string)` of it (the session cookie).
    email_raw: Value,
    email: String,
    ca: i64,
    ep: i64,
    record: Value,
}

struct ConfirmPlan {
    shared: Shared,
    gotrue: Gotrue,
    pending: Option<Pending>,
}

/// `hashcodAuthEmail($v)`; `None` (outer) for an address `filter_email` leaves to PHP.
fn auth_email(v: Option<&Value>) -> Option<Option<String>> {
    let Some(Value::String(s)) = v else { return Some(None) };
    let e = crate::core::env::php_trim(s).to_ascii_lowercase();
    if e.len() > 254 {
        return Some(None);
    }
    Some(crate::core::filter_email::validate(&e)?.then_some(e))
}

/// `hashcodAuthPasswordOk($v)`.
fn password_ok(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::String(s)) if (8..=72).contains(&s.len()))
}

/// What every account action reads.
fn shared(ctx: &Ctx) -> Step<Shared> {
    let visitor = step!(Visitor::read(ctx));
    let version = step!(pa::policy_version(ctx));
    let consent = pa::consent_data(ctx, &visitor.secret, &visitor.host, &version);
    Step::Go(Shared { visitor, version, consent })
}

/// The account service settings, for an action that goes on to call it or to start a session. `Php` with the shared
/// Redis state configured: PHP then keeps its cache and the last-login marker there.
fn service(ctx: &Ctx) -> Step<Gotrue> {
    if security::shared_state_configured() {
        return Step::Php;
    }
    Gotrue::read(ctx)
}

/// `guestAccountEnter()` up to the account service, from the cookies.
fn guest_start(ctx: &Ctx, visitor: &Visitor, now: i64) -> Step<GuestStart> {
    let fail = |status: u16, error: &str| Step::Go(GuestStart::Answer(json!({"ok": false, "error": error}), status));
    if visitor.session.is_some() {
        return fail(409, "Cierra tu sesión actual antes de entrar como invitado.");
    }
    if !visitor.has_admin_key {
        return fail(503, "El acceso de invitado no está disponible ahora. Intenta de nuevo.");
    }
    let raw = ctx.cookie("hashcod_guest_account_pass_v1").unwrap_or("");
    if raw.is_empty() {
        return Step::Go(GuestStart::New);
    }
    let pass = step!(auth::open_signed(&ctx.env, raw));
    let valid = pass.as_ref().filter(|p| p.is_object() || p.is_array()).and_then(|p| {
        let uid = pa::get(p, "uid").and_then(Value::as_str).filter(|u| gotrue::is_uuid_lower(u))?;
        let ok = pa::get(p, "kind") == Some(&json!("guest-account-pass-v1")) && pa::php_str(pa::get(p, "host")) == visitor.host;
        ok.then(|| pa::int(pa::get(p, "until")).map(|until| (uid.to_string(), until))).flatten()
    });
    match valid {
        None => fail(403, "No se pudo verificar tu pase de invitado."),
        Some((_, until)) if until <= now => fail(410, "Tus 3 días de invitado terminaron. Inicia sesión o crea tu cuenta para continuar."),
        Some((uid, until)) => Step::Go(GuestStart::Pass { uid, until }),
    }
}

/// `hashcodAuthPendingGet()`; `Php` where PHP's `(int)` / `(string)` casts of the signed values are not reproduced.
fn pending_get(ctx: &Ctx, visitor: &Visitor, now: i64) -> Step<Option<Pending>> {
    let Some(d) = pa::open(&visitor.secret, ctx, "hashcod_auth_pending_v1").filter(|d| d.is_object() || d.is_array()) else { return Step::Go(None) };
    let get = |k: &str| pa::get(&d, k);
    if get("kind") != Some(&json!("auth-pending-v1")) || pa::php_str(get("host")) != visitor.host {
        return Step::Go(None);
    }
    if !pa::int(get("exp")).is_some_and(|e| e > now) {
        return Step::Go(None);
    }
    let mode = match get("mode") {
        Some(Value::String(m)) if m == "session" || m == "rotate" => m.clone(),
        _ => return Step::Go(None),
    };
    let Some(uid) = get("uid").and_then(Value::as_str).filter(|u| gotrue::is_uuid_lower(u)) else { return Step::Go(None) };
    let Some(record) = get("record").filter(|r| r.is_object() || r.is_array()) else { return Step::Go(None) };
    let rget = |k: &str| pa::get(record, k);
    let record_ok = rget("v").and_then(Value::as_i64) == Some(1)
        && rget("v").is_some_and(|v| v.is_i64() || v.is_u64())
        && matches!(rget("nonce"), Some(Value::String(_)))
        && pa::int(rget("issued")).is_some()
        && matches!(rget("sig_sha256"), Some(Value::String(_)));
    if !record_ok {
        return Step::Go(None);
    }
    let cast = |r: Result<i64, crate::core::phpjson::NeedsPhp>| match r {
        Ok(v) => Step::Go(v),
        Err(_) => Step::Php,
    };
    let ca = step!(cast(crate::core::phpjson::intval(get("ca"))));
    let ep = step!(cast(crate::core::phpjson::intval(get("ep"))));
    let email = match crate::core::phpjson::strval(get("email")) {
        Ok(v) => v,
        Err(_) => return Step::Php,
    };
    Step::Go(Some(Pending {
        rotate: mode == "rotate",
        uid: uid.to_string(),
        email_raw: get("email").cloned().unwrap_or(Value::Null),
        email,
        ca,
        ep,
        record: record.clone(),
    }))
}

/// The POST actions answered here; `Php` (decided before anything is counted) for every other one.
fn plan_post(ctx: &Ctx, body: &Value, now: i64) -> Step<Post> {
    let action = match crate::core::phpjson::get(body, "action") {
        Some(Value::String(a)) => a.as_str(),
        _ => "",
    };
    let field = |k: &str| crate::core::phpjson::get(body, k);
    match action {
        // The key-file accounts (pq-*) are minted (ML-DSA-87 + Ed448), stored in Supabase Storage and checked by PHP.
        "pq-invite" | "pq-signup" | "pq-login" => Step::Php,
        "recover" => {
            let shared = step!(shared(ctx));
            let consent_ok = shared.consent.is_some();
            let gotrue = step!(Gotrue::read(ctx));
            // hashcodRecoveryReady(): the service key and the platform's key pair.
            let keys = if gotrue.admin_key.is_empty() { None } else { Some(step!(pqa_crypto::action_keypair(ctx))) };
            let then = match keys {
                None => Post::Answer(json!({"ok": false, "error": "La recuperación no está disponible ahora."}), 503),
                Some(_) if !password_ok(field("password")) => Post::Answer(json!({"ok": false, "error": "La contraseña nueva debe tener entre 8 y 72 caracteres."}), 400),
                Some(keys) => match recovery_parse(field("code")) {
                    None => Post::Answer(json!({"ok": false, "error": RECOVER_INVALID}), 400),
                    Some((uid, sig, raw)) => {
                        let password = field("password").and_then(Value::as_str).unwrap_or_default().to_string();
                        Post::Recover(Box::new(RecoverPlan { shared, gotrue, keys, uid, sig, raw, password }))
                    }
                },
            };
            Step::Go(Post::Limited { consent_ok, bucket: "auth-recover", limit: 6, then: Box::new(then) })
        }
        "logout" => {
            let visitor = step!(Visitor::read(ctx));
            Step::Go(Post::Logout { guest: visitor.session.as_ref().is_some_and(|s| s.guest_until > 0) })
        }
        "login" => {
            let shared = step!(shared(ctx));
            let consent_ok = shared.consent.is_some();
            let then = match step!(auth_email(field("email")).map_or(Step::Php, Step::Go)) {
                None => Post::Answer(json!({"ok": false, "error": "Escribe un correo válido."}), 400),
                Some(_) if !password_ok(field("password")) => Post::Answer(json!({"ok": false, "error": "La contraseña debe tener entre 8 y 72 caracteres."}), 400),
                Some(_) if !consent_ok => Post::Answer(Value::Null, 0), // never reached: the consent refusal comes first
                Some(email) => {
                    // With a service key a login may have to mint a recovery signature (ML-DSA-87, PHP's helper, run
                    // here the same way), and it records itself and the policy acceptance in the account.
                    let recovery = if shared.visitor.has_admin_key {
                        let keys = step!(pqa_crypto::action_keypair(ctx));
                        let Some(sha) = crate::core::policy_text::policies_sha256(&ctx.env.app_dir) else { return Step::Php };
                        Some((keys, sha))
                    } else {
                        None
                    };
                    let turnstile = step!(Turnstile::read(ctx));
                    let token = match field("turnstileToken").or_else(|| field("cf_turnstile_response")) {
                        None => String::new(),
                        Some(v) => match crate::core::phpjson::strval(Some(v)) {
                            Ok(t) => t,
                            Err(_) => return Step::Php,
                        },
                    };
                    let password = field("password").and_then(Value::as_str).unwrap_or_default().to_string();
                    let gotrue = step!(service(ctx));
                    Post::Login(Box::new(LoginPlan { shared, gotrue, turnstile, email, password, token, recovery }))
                }
            };
            Step::Go(Post::Limited { consent_ok, bucket: "auth-login", limit: 15, then: Box::new(then) })
        }
        "guest" => {
            let shared = step!(shared(ctx));
            let consent_ok = shared.consent.is_some();
            let turnstile = step!(Turnstile::read(ctx));
            debug_assert_eq!(step!(super::turnstile_config::turnstile_enabled(ctx)), turnstile.enabled);
            let token = match field("turnstileToken") {
                Some(Value::String(t)) => t.clone(),
                _ => String::new(),
            };
            let then = if !consent_ok {
                Post::Answer(Value::Null, 0) // never reached: the consent refusal comes first
            } else {
                let start = step!(guest_start(ctx, &shared.visitor, now));
                let (gotrue, policy_sha) = if matches!(start, GuestStart::Answer(..)) {
                    (step!(Gotrue::read(ctx)), None)
                } else {
                    match crate::core::policy_text::policies_sha256(&ctx.env.app_dir) {
                        Some(sha) => (step!(service(ctx)), Some(sha)),
                        None => return Step::Php,
                    }
                };
                Post::Guest(Box::new(GuestPlan { shared, gotrue, turnstile, token, start, policy_sha }))
            };
            Step::Go(Post::Limited { consent_ok, bucket: "auth-guest", limit: 20, then: Box::new(then) })
        }
        "confirm-recovery" => {
            let shared = step!(shared(ctx));
            let consent_ok = shared.consent.is_some();
            let pending = step!(pending_get(ctx, &shared.visitor, now));
            let gotrue = if pending.is_some() { step!(service(ctx)) } else { step!(Gotrue::read(ctx)) };
            Step::Go(Post::Limited { consent_ok, bucket: "auth-confirm", limit: 20, then: Box::new(Post::Confirm(Box::new(ConfirmPlan { shared, gotrue, pending }))) })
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
        return answer_post(ctx, plan.expect("the same body decoded before the checks"), now).await;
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

async fn answer_post(ctx: &mut Ctx, plan: Post, now: i64) -> Step<Reply> {
    match plan {
        Post::Limited { consent_ok, bucket, limit, then } => {
            if !consent_ok {
                return Step::Halt(pa::consent_refusal(ctx));
            }
            step!(auth_limit(ctx, bucket, limit));
            act(ctx, *then, now).await
        }
        other => act(ctx, other, now).await,
    }
}

/// `hcsJson(['ok' => false, 'error' => $e], $status)`.
fn refuse<T>(ctx: &Ctx, error: &str, status: u16) -> Step<T> {
    pa::halt(ctx, json!({"ok": false, "error": error}), status)
}

async fn act(ctx: &mut Ctx, plan: Post, now: i64) -> Step<Reply> {
    match plan {
        Post::Refuse(error, status) => refuse(ctx, error, status),
        Post::Answer(payload, status) => pa::halt(ctx, payload, status),
        Post::Logout { guest } => {
            if guest {
                auth::set_cookie(ctx, auth::PERIOD_COOKIE, "", now - 3600);
            }
            auth::set_cookie(ctx, auth::AUTH_COOKIE, "", now - 3600);
            pa::halt(ctx, json!({"ok": true}), 200)
        }
        Post::Limited { .. } => unreachable!("a limit is never nested"),
        Post::Login(plan) => login(ctx, *plan, now).await,
        Post::Guest(plan) => guest(ctx, *plan, now).await,
        Post::Confirm(plan) => confirm_recovery(ctx, *plan, now).await,
        Post::Recover(plan) => recover(ctx, *plan, now).await,
    }
}

/// `hashcodAuthError($r, 'login')`.
fn auth_error(r: &gotrue::Answer) -> (u16, &'static str) {
    let code = match r.get(&["error_code"]) {
        Some(Value::String(c)) => c.as_str(),
        _ => "",
    };
    let s = r.status;
    if s == 0 || s >= 500 {
        return (503, "El servicio de cuentas no responde. Intenta de nuevo en un momento.");
    }
    if s == 429 || code.starts_with("over_") {
        return (429, "Demasiados intentos. Espera unos minutos e intenta de nuevo.");
    }
    match code {
        "email_not_confirmed" => (403, "Confirma tu correo: te enviamos un enlace. Luego inicia sesión."),
        "weak_password" => (422, "La contraseña es demasiado débil. Usa al menos 8 caracteres y mezcla letras y números."),
        "signup_disabled" => (403, "El registro está desactivado por ahora."),
        _ => (401, "Correo o contraseña incorrectos."),
    }
}

/// A login without a service key (so with no recovery signature and no sign-in history): Turnstile, GoTrue's password
/// grant, the session cookie, the last-login marker.
async fn login(ctx: &mut Ctx, plan: LoginPlan, now: i64) -> Step<Reply> {
    let LoginPlan { shared, gotrue, turnstile, email, password, token, recovery } = plan;
    if turnstile.enabled {
        if token.is_empty() {
            return refuse(ctx, "Completa la verificación de Cloudflare antes de continuar.", 403);
        }
        let verdict = turnstile.verify(ctx, &token).await;
        if !verdict.ok {
            let message = if verdict.has_code("timeout-or-duplicate") {
                "La verificación de Cloudflare expiró o ya se usó. Vuelve a marcar la casilla."
            } else {
                "No se pudo confirmar la verificación de Cloudflare. Vuelve a marcar la casilla e intenta de nuevo."
            };
            return pa::halt(ctx, json!({"ok": false, "error": message, "turnstileFailed": true}), 403);
        }
    }
    let r = gotrue.request("POST", "/token?grant_type=password", Some(&json!({"email": email, "password": password})), 8).await;
    if !(200..300).contains(&r.status) {
        let (status, message) = auth_error(&r);
        return refuse(ctx, message, status);
    }
    let user = r.get(&["user"]).filter(|u| crate::core::phpjson::is_array(u)).cloned();
    let has_session = matches!(r.get(&["access_token"]), Some(Value::String(t)) if !t.is_empty());
    let uid = user.as_ref().and_then(|u| crate::core::phpjson::get(u, "id")).and_then(Value::as_str).map(str::to_string);
    let (Some(user), Some(uid), true) = (user, uid, has_session) else {
        return refuse(ctx, "El servicio de cuentas no respondió como se esperaba. Intenta de nuevo.", 503);
    };
    let f = gotrue::fields(&user);
    if let Some((keys, _)) = recovery.as_ref().filter(|_| needs_recovery(&user)) {
        let Some((code, record)) = recovery_prepare(ctx, keys, &uid, now).await else {
            return refuse(ctx, "No se pudo generar tu firma de recuperación. Intenta de nuevo.", 503);
        };
        step!(pending_set(ctx, &shared, "session", &uid, &email, f.ca, f.ep, record, now));
        return pa::halt(ctx, json!({"ok": true, "signedIn": false, "pending": true, "recoveryCode": code}), 200);
    }
    step!(gotrue::start_raw(ctx, &shared.visitor.secret, &shared.visitor.host, &uid, &email, &f, now));
    // policyConsentOnLogin and hashcodAuthRecordLogin write to the account only with a service key.
    if let (Some((_, sha)), Some(here)) = (&recovery, &shared.consent) {
        gotrue::consent_on_login(&gotrue, &uid, &user, &shared.version, here, Some(sha)).await;
    }
    gotrue.record_login(&uid, "e", now).await;
    gotrue::session_alert_note(ctx, &uid, now);
    pa::halt(ctx, json!({"ok": true, "signedIn": true, "email": email}), 200)
}

/// Turnstile, then `guestAccountEnter()`.
async fn guest(ctx: &mut Ctx, plan: GuestPlan, now: i64) -> Step<Reply> {
    let GuestPlan { shared, gotrue, turnstile, token, start, policy_sha } = plan;
    if turnstile.enabled && (token.is_empty() || !turnstile.verify(ctx, &token).await.ok) {
        return pa::halt(ctx, json!({"ok": false, "error": "Completa la verificación de Cloudflare antes de entrar como invitado.", "turnstileFailed": true}), 403);
    }
    let g = &gotrue;
    let user = match start {
        GuestStart::Answer(payload, status) => return pa::halt(ctx, payload, status),
        GuestStart::Pass { uid, until } => {
            let r = g.admin("GET", &format!("/users/{}", auth::raw_url_encode(&uid)), None, 5).await;
            let user = r.data.filter(|_| r.status == 200);
            let ok = user.as_ref().is_some_and(|u| {
                crate::core::phpjson::get(u, "id").and_then(Value::as_str) == Some(uid.as_str())
                    && crate::core::phpjson::empty(crate::core::phpjson::get(u, "banned_until"))
                    && crate::core::phpjson::empty(crate::core::phpjson::get(u, "deleted_at"))
                    && gotrue::guest_until(u) == until
            });
            match user {
                Some(u) if ok => u,
                _ => return refuse(ctx, "No se pudo verificar tu acceso de invitado. Intenta de nuevo.", 503),
            }
        }
        GuestStart::New => {
            let rate = step!(security::rate_allow_sliding(ctx, "auth-guest-create", 3, 86400, None));
            if !rate.allowed {
                return refuse(ctx, "Se alcanzó el límite de accesos de invitado de esta red. Intenta más tarde o inicia sesión.", 429);
            }
            let until = now + 3 * 86400;
            let body = json!({
                "email": format!("guest-{}@guest.hashcod.invalid", random_hex(16)),
                "password": random_hex(32), "email_confirm": true,
                "app_metadata": {"hashcod_guest": {"issuedAt": now, "until": until}},
            });
            let r = g.admin("POST", "/users", Some(&body), 8).await;
            let user = r.data.filter(|_| (200..300).contains(&r.status));
            let id = user.as_ref().and_then(|u| crate::core::phpjson::get(u, "id")).and_then(Value::as_str).filter(|id| gotrue::is_uuid_lower(id)).map(str::to_string);
            let (Some(user), Some(id)) = (user, id) else {
                return refuse(ctx, "No se pudo iniciar el acceso de invitado. Intenta de nuevo.", 503);
            };
            if gotrue::guest_until(&user) != until {
                return refuse(ctx, "No se pudo iniciar el acceso de invitado. Intenta de nuevo.", 503);
            }
            let pass = step!(pa::seal_php(&shared.visitor.secret, &json!({"kind": "guest-account-pass-v1", "host": shared.visitor.host, "uid": id, "until": until})));
            auth::set_cookie(ctx, "hashcod_guest_account_pass_v1", &pass, now + 365 * 86400);
            user
        }
    };
    let until = gotrue::guest_until(&user);
    if until <= now {
        return refuse(ctx, "El acceso de invitado ha terminado.", 410);
    }
    let uid = crate::core::phpjson::get(&user, "id").and_then(Value::as_str).unwrap_or_default().to_string();
    let f = gotrue::fields(&user);
    step!(gotrue::start_raw(ctx, &shared.visitor.secret, &shared.visitor.host, &uid, "Invitado", &f, now));
    if let Some(here) = &shared.consent {
        gotrue::consent_on_login(g, &uid, &user, &shared.version, here, policy_sha.as_deref()).await;
    }
    auth::set_cookie(ctx, auth::PERIOD_COOKIE, "", now - 3600);
    pa::halt(ctx, json!({"ok": true, "signedIn": true, "guest": {"active": true, "expiresAt": until}, "serverNow": now}), 200)
}

/// `confirm-recovery`: the person kept the recovery signature shown at a login or a recovery.
async fn confirm_recovery(ctx: &mut Ctx, plan: ConfirmPlan, now: i64) -> Step<Reply> {
    let ConfirmPlan { shared, gotrue, pending } = plan;
    let Some(p) = pending else {
        return refuse(ctx, "La confirmación caducó. Inicia sesión de nuevo para ver tu firma.", 400);
    };
    let mut patch = serde_json::Map::new();
    patch.insert("hashcod_recovery".into(), p.record.clone());
    if gotrue.patch_meta(&p.uid, &patch).await.status != 200 {
        return refuse(ctx, "No se pudo guardar tu firma de recuperación. Intenta de nuevo.", 503);
    }
    if let Some(cookie) = auth::setcookie_header("hashcod_auth_pending_v1", "", now - 3600, PATH, auth::is_https(ctx), true, "Strict", now) {
        ctx.out.add_header("Set-Cookie", cookie);
    }
    if p.rotate {
        return pa::halt(ctx, json!({"ok": true, "signedIn": false}), 200);
    }
    let f = gotrue::Fields { ca: p.ca, ep: p.ep, guest_until: 0, rental: None };
    step!(gotrue::start_raw(ctx, &shared.visitor.secret, &shared.visitor.host, &p.uid, &p.email, &f, now));
    gotrue.record_login(&p.uid, "e", now).await;
    gotrue::session_alert_note(ctx, &p.uid, now);
    pa::halt(ctx, json!({"ok": true, "signedIn": true, "email": p.email_raw}), 200)
}

const RECOVER_INVALID: &str = "La firma de recuperación no es válida o ya se usó. Si la perdiste, escribe al soporte.";

/// `hashcodRecoveryParse($code)`: `HC-REC1.<uid>.<signature>`, whitespace removed; the uid, the signature as sent and
/// its 4627 bytes.
fn recovery_parse(code: Option<&Value>) -> Option<(String, String, Vec<u8>)> {
    let Some(Value::String(code)) = code else { return None };
    let code: String = code.chars().filter(|c| !matches!(c, ' ' | '\t' | '\n' | '\x0B' | '\x0C' | '\r')).collect();
    let rest = code.strip_prefix("HC-REC1.").filter(|_| code.len() <= 6400)?;
    let (uid, sig) = rest.split_once('.')?;
    if !gotrue::is_uuid_lower(uid) {
        return None;
    }
    let raw = crate::core::env::php_base64_decode_strict(sig.as_bytes()).filter(|r| r.len() == 4627)?;
    Some((uid.to_string(), sig.to_string(), raw))
}

/// `isset($v[$k])`: present and not null.
fn isset<'v>(v: Option<&'v Value>, k: &str) -> Option<&'v Value> {
    v.and_then(|v| crate::core::phpjson::get(v, k)).filter(|x| !x.is_null())
}

/// `hashcodAuthNeedsRecovery($user)`: a password account without a recovery signature.
fn needs_recovery(user: &Value) -> bool {
    let meta = isset(Some(user), "app_metadata");
    if isset(meta, "hashcod_guest").is_some() {
        return false;
    }
    if let Some(Value::String(e)) = crate::core::phpjson::get(user, "email") {
        if e.to_ascii_lowercase().ends_with("@accounts.hashcod.internal") {
            return false;
        }
    }
    let providers = meta.and_then(|m| crate::core::phpjson::get(m, "providers")).filter(|p| crate::core::phpjson::is_array(p));
    let email = providers.is_some_and(|p| crate::core::phpjson::values(p).iter().any(|v| v.as_str() == Some("email")));
    email && isset(meta, "hashcod_recovery").is_none()
}

/// `hashcodAuthB64u(random_bytes($n))`.
fn random_b64u(n: usize) -> String {
    use base64::Engine;
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

/// `hashcodRecoveryPrepare($uid)` (recovery is ready): the code shown once and the record the account keeps once it is
/// confirmed.
async fn recovery_prepare(ctx: &Ctx, keys: &ActionKeys, uid: &str, now: i64) -> Option<(String, Value)> {
    let nonce = random_b64u(24);
    let sig = pqa_crypto::sign_message(&ctx.env.app_dir, keys, &format!("hashcod|account-recovery|v1|{uid}|{nonce}|{now}")).await?;
    let raw = crate::core::env::php_base64_decode_strict(sig.as_bytes())?;
    let sha: String = <sha2::Sha256 as sha2::Digest>::digest(&raw).iter().map(|b| format!("{b:02x}")).collect();
    Some((format!("HC-REC1.{uid}.{sig}"), json!({"v": 1, "nonce": nonce, "issued": now, "sig_sha256": sha})))
}

/// `hashcodAuthPendingSet($mode, $uid, $email, $fields, $record)`: the signed cookie, 15 minutes, this path only.
#[allow(clippy::too_many_arguments)]
fn pending_set(ctx: &mut Ctx, shared: &Shared, mode: &str, uid: &str, email: &str, ca: i64, ep: i64, record: Value, now: i64) -> Step<()> {
    let exp = now + 900;
    let sealed = step!(pa::seal_php(
        &shared.visitor.secret,
        &json!({"kind": "auth-pending-v1", "host": shared.visitor.host, "mode": mode, "uid": uid, "email": email, "ca": ca, "ep": ep, "record": record, "exp": exp})
    ));
    if let Some(cookie) = auth::setcookie_header("hashcod_auth_pending_v1", &sealed, exp, PATH, auth::is_https(ctx), true, "Strict", now) {
        ctx.out.add_header("Set-Cookie", cookie);
    }
    Step::Go(())
}

/// `recover` past its first limit: the per-account limit, the code checked against the account and the platform key,
/// the new password and epoch, and a new code waiting to be confirmed.
async fn recover(ctx: &mut Ctx, plan: RecoverPlan, now: i64) -> Step<Reply> {
    let RecoverPlan { shared, gotrue, keys, uid, sig, raw, password } = plan;
    let digest = |b: &[u8]| -> String { <sha2::Sha256 as sha2::Digest>::digest(b).iter().map(|x| format!("{x:02x}")).collect() };
    let key = format!("acct-{}", &digest(uid.as_bytes())[..24]);
    let r = step!(security::rate_allow_sliding(ctx, "auth-recover-account", 5, 3600, Some(&key)));
    if !r.allowed {
        ctx.out.header("Retry-After", r.retry_after.to_string());
        return refuse(ctx, "Demasiados intentos. Espera unos minutos e intenta de nuevo.", 429);
    }
    // hashcodRecoveryCheck
    let path = format!("/users/{}", auth::raw_url_encode(&uid));
    let r = gotrue.admin("GET", &path, None, 5).await;
    let rec = r.data.as_ref().and_then(|u| isset(isset(Some(u), "app_metadata"), "hashcod_recovery")).filter(|r| crate::core::phpjson::is_array(r));
    let get = |k: &str| rec.and_then(|r| crate::core::phpjson::get(r, k));
    let shape = r.status == 200
        && get("v").is_some_and(|v| v.as_i64() == Some(1) && (v.is_i64() || v.is_u64()))
        && matches!(get("nonce"), Some(Value::String(_)))
        && get("issued").is_some_and(|v| v.is_i64() || v.is_u64())
        && matches!(get("sig_sha256"), Some(Value::String(_)));
    if !shape || get("sig_sha256").and_then(Value::as_str) != Some(digest(&raw).as_str()) {
        return refuse(ctx, RECOVER_INVALID, 400);
    }
    let (nonce, issued) = (get("nonce").and_then(Value::as_str).unwrap_or_default(), get("issued").and_then(Value::as_i64).unwrap_or_default());
    if !pqa_crypto::verify(&ctx.env.app_dir, &keys, &format!("hashcod|account-recovery|v1|{uid}|{nonce}|{issued}"), &sig).await {
        return refuse(ctx, RECOVER_INVALID, 400);
    }
    // hashcodRecoveryRedeem: hashcodAuthPatchMeta($uid, ['hashcod_epoch' => time()], ['password' => $password])
    let cur = gotrue.admin("GET", &path, None, 5).await;
    let Some(data) = cur.data.as_ref().filter(|_| cur.status == 200) else {
        return refuse(ctx, "No se pudo actualizar la contraseña. Intenta de nuevo.", 503);
    };
    let mut patch = serde_json::Map::new();
    patch.insert("hashcod_epoch".into(), json!(now));
    let merged = gotrue::array_merge(&gotrue::php_array(crate::core::phpjson::get(data, "app_metadata")), &patch);
    let put = gotrue.admin("PUT", &path, Some(&json!({"app_metadata": Value::Object(merged), "password": password})), 5).await;
    if put.status != 200 {
        return refuse(ctx, "No se pudo actualizar la contraseña. Intenta de nuevo.", 503);
    }
    let Some((code, record)) = recovery_prepare(ctx, &keys, &uid, now).await else {
        return refuse(ctx, "No se pudo actualizar la contraseña. Intenta de nuevo.", 503);
    };
    step!(pending_set(ctx, &shared, "rotate", &uid, "", 0, 0, record, now));
    pa::halt(
        ctx,
        json!({"ok": true, "recoveryCode": code, "pending": true, "message": "Contraseña actualizada. Guarda tu nueva firma de recuperación: cuando confirmes que la guardaste, la anterior deja de funcionar."}),
        200,
    )
}

fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b.iter().map(|x| format!("{x:02x}")).collect()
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
#[cfg(test)]
pub(crate) mod fake;
