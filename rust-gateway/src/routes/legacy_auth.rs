//! The legacy key accounts of api.php: `/api/auth[/…]` (auth.php, `authHandleApi`) and `/api/hashcod/keys[/<id>]`
//! (hashcod-keys.php, `hashcodKeysHandleApi`).
//!
//! router.php sends these to api.php after its gates, the generic period guard, `pqaRequirePermitForMutation` and the
//! web bootstrap; api.php runs its preamble (`core::api_php`), then `authHandleApi` (which sends
//! `Content-Type: application/json; charset=utf-8` first), and for the keys `hashcodKeysHandleApi`. Everything leaves
//! through `ob_gzhandler` (`api_php::finish`). The handler runs the gates itself (`self_prelude`), decides what only PHP
//! can answer, then runs the rest of router.php's steps and api.php's preamble (`api_php::preamble`).
//!
//! Answered here:
//! - `GET /api/auth/status`: whether the registration gate key is configured;
//! - `GET /api/auth/session` without a session token, or with one shorter than 16 bytes (its limit, then 401), or with
//!   a session the account store holds and PHP's caches cannot overrule (in the store, not idle past its limit, not
//!   expired, its account present): `{"ok":true,"authenticated":true,"account_id":…}`;
//! - `POST /api/auth/logout` without a session token (`{"ok":true}`, the session cookie cleared);
//! - `GET|POST /api/auth/validate-key`, `/api/auth/check-key`, `/api/auth/preview` (`authValidateKey`);
//! - `POST /api/auth/register`, `/api/auth/login`, `/api/auth/recover`: the limit, the body, the privacy and checkout
//!   boxes, Cloudflare Turnstile, then the account step itself (`accounts`): a new account with its keys, recovery kit and
//!   session; a login by AES-256 + L8ID or AES-256 + account id (with the move of old hashes to the master pepper); a
//!   recovery by L8REC key or backup code (directly or through the login form); every refusal with its strike against
//!   the address; the session cookie, the activity log and its sync-queue file, the consumed registration key;
//! - a method a path does not take, and `/api/auth` itself: `404 {"ok":false,"error":"Not found"}`;
//! - `/api/hashcod/keys[/…]` without a session token, or with one shorter than 16 bytes: 401; with a session the store
//!   holds (as above): the keys of that account (`keys`).
//!
//! All of the account steps, the store-held sessions and the keys need the store in this instance's file
//! (`data_storage/auth/users.json`): Supabase not configured, the shared state off.
//!
//! `Step::Php` (decided before anything is counted): the admin-only paths (not registered here); `logout` with a session
//! token, and a session or keys request whose token the store does not hold as valid: PHP keeps validated sessions in
//! its per-process cache (APCu in production), whose answers can outlive the store's (a session revoked by a recovery,
//! or idle in the store but refreshed in the cache, stays valid there), and its logout clears that cache; Supabase or
//! the shared state configured, or the Supabase circuit breaker in PHP's cache (the store, the pepper and the key
//! lookups then live elsewhere); a form body (`$_POST`); a query PHP parses differently; an account store or body that
//! PHP would read in a way not reproduced here (integer keys, accounts that are not arrays or whose `id` is not their
//! key, key fields that are not strings, recovery entries without a string account, numbers serde cannot hold, a
//! consumed-keys file that is a JSON object); a user agent PHP would cut inside a character; keys requests with the
//! shared user-state store on, a data key only PHP can read or make, a value PHP would cut inside a UTF-8 character or a
//! decrypted value that is not UTF-8 (PHP's encoder would refuse the answer); an env file `loadEnvFile()` would load;
//! secrets in a store only PHP reads.
//!
//! Not reproduced: PHP caches the candidate peppers (`auth_candidate_peppers`, ten minutes) and validated sessions in its
//! per-process cache; Rust computes from the same settings and the store every time and writes nothing to PHP's cache.
//! PHP mixes two external random sources into new keys, tokens and codes (see `accounts`).

use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256, Sha512};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::turnstile::{Turnstile, Verdict};
use crate::core::{auth, gates, phpjson, security, supabase_cfg, Ctx, Reply, Step};
use crate::{step, State};

const AUTH_PATHS: &[&str] = &[
    "/api/auth", "/api/auth/status", "/api/auth/session", "/api/auth/register", "/api/auth/login", "/api/auth/logout", "/api/auth/recover",
    "/api/auth/check-key", "/api/auth/validate-key", "/api/auth/preview",
];

fn is_keys(path: &str) -> bool {
    path == "/api/hashcod/keys" || path.starts_with("/api/hashcod/keys/")
}

pub fn route_for(path: &str) -> Option<Route> {
    (AUTH_PATHS.contains(&path) || is_keys(path)).then_some(Route { handler: handle, max_body: 1 << 20 })
}

/// These handlers run router.php's steps themselves (they decide what PHP answers before anything is counted).
pub fn self_prelude(path: &str) -> bool {
    route_for(path).is_some()
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method == hyper::Method::HEAD;
        let answer = serve(state, ctx).await;
        crate::core::router_steps::head_without_body(head, answer)
    })
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    // The api.php parity harness calls handlers as the pipeline does after the gates (they are `gates`' to test).
    #[cfg(test)]
    let gates_done = crate::core::router_steps::GUARD_OFF.with(|g| g.get());
    #[cfg(not(test))]
    let gates_done = false;
    if !gates_done {
        step!(gates::router_prelude_gates_only(state, ctx).await);
    }
    if api_php::needs_php(ctx) {
        return Step::Php;
    }
    let Some(get) = api_php::query_bytes(&ctx.query) else { return Step::Php };
    let plan = step!(plan(ctx, &get));
    step!(api_php::preamble(state, ctx).await);
    let reply = step!(run(ctx, plan).await);
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}

// ---------------------------------------------------------------------------------------------------------------------
// What each request will do, decided before anything is counted

enum Plan {
    NotFound,
    Status(bool),
    Session401,
    LogoutEmpty,
    Validate { bucket: &'static str, raw: String, store: Box<Store> },
    Register(Box<Entry>),
    Login(Box<Entry>),
    Recover(Box<Entry>),
    Keys401,
    /// A session the account store holds (`authValidateSession` answered from the store).
    SessionOk(String),
    Keys(Box<keys::KeysPlan>),
}

/// A register, login or recover request whose answer needs no account.
struct Entry {
    turnstile: Turnstile,
    /// `securityReadJsonBody(65536)`: the decoded body or its error.
    body: Result<Value, &'static str>,
    /// The Turnstile token as `cfTurnstileVerify` reads it (`None`: the `=== ''` refusal).
    token: Option<String>,
    /// Register: the privacy or checkout refusal (400), checked after the body.
    boxes: Option<&'static str>,
    /// The refusal the account step gives, without its strike (register, login and recover messages).
    refusal: Option<String>,
    /// Register: the key check reads `data_storage/auth/`, which `authStorageDir()` makes (0700) on the way.
    touch_dir: bool,
    /// The account step, when the request gets that far (a registration key that verifies, login keys or recovery
    /// material to look up).
    account: Option<(Account, accounts::Ctx2)>,
}

enum Account {
    Register(String),
    Login(String, String),
    Recover(String),
}

fn php<T>(r: Result<T, phpjson::NeedsPhp>) -> Step<T> {
    match r {
        Ok(v) => Step::Go(v),
        Err(_) => Step::Php,
    }
}

/// `multipart/form-data` (empty `php://input`) and `application/x-www-form-urlencoded` (`$_POST`).
fn form_body(ctx: &Ctx) -> (bool, bool) {
    let ct = ctx.header("content-type").unwrap_or_default().to_ascii_lowercase();
    let ct = ct.trim_start();
    (ct.starts_with("multipart/form-data"), ct.starts_with("application/x-www-form-urlencoded"))
}

/// `securityReadJsonBody(65536)['data']` or its error; `Php` where PHP's decoding is not reproduced.
fn json_body(ctx: &Ctx) -> Step<Result<Value, &'static str>> {
    if crate::core::platform_access::content_length(ctx) > 65536 || ctx.body.len() > 65536 {
        return Step::Go(Err("Payload demasiado grande"));
    }
    if crate::core::php_text::trim(&ctx.body).is_empty() {
        return Step::Go(Ok(json!([])));
    }
    match php(phpjson::decode(&ctx.body)) {
        Step::Go(Some(v)) if phpjson::is_array(&v) => Step::Go(Ok(v)),
        Step::Go(_) => Step::Go(Err("JSON inválido")),
        _ => Step::Php,
    }
}

/// `$a[k1] ?? ($a[k2] ?? …)`.
fn first<'a>(data: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    keys.iter().find_map(|k| phpjson::get(data, k))
}

/// `$input[...] ?? ''` cast as PHP casts it for these functions (`(string)`); `Php` for a float.
fn strval_or_empty(v: Option<&Value>) -> Step<String> {
    php(phpjson::strval(v))
}

fn plan(ctx: &Ctx, get: &std::collections::HashMap<String, Vec<u8>>) -> Step<Plan> {
    let path = ctx.path.as_str();
    let method = ctx.method.as_str();
    let (multipart, urlencoded) = form_body(ctx);
    if is_keys(path) {
        // hashcodKeysResolveAccount: no token (or a short one) is refused before any lookup.
        let token = api_php::session_token(ctx, get);
        if !api_php::session_lookup_needed(&token) {
            return Step::Go(Plan::Keys401);
        }
        let c = step!(accounts::prepare(ctx));
        let Some(uid) = accounts::store_session(&c, &token, auth::now()) else { return Step::Php };
        let account_id: String = uid.bytes().filter(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-').map(|b| b as char).collect();
        if account_id.is_empty() {
            return Step::Go(Plan::Keys401);
        }
        let account_key = if account_id.starts_with("acct_") { account_id } else { format!("acct_{account_id}") };
        return Step::Go(Plan::Keys(Box::new(step!(keys::plan(ctx, c, account_key, get)))));
    }
    match (path, method) {
        ("/api/auth/status", "GET") => {
            let configured = !step!(dilithium_register_key(ctx)).is_empty();
            Step::Go(Plan::Status(configured))
        }
        ("/api/auth/session", "GET") => {
            let token = api_php::session_token(ctx, get);
            if api_php::session_lookup_needed(&token) {
                let c = step!(accounts::prepare(ctx));
                return match accounts::store_session(&c, &token, auth::now()) {
                    Some(uid) => Step::Go(Plan::SessionOk(uid)),
                    None => Step::Php,
                };
            }
            Step::Go(Plan::Session401)
        }
        ("/api/auth/logout", "POST") => {
            if !crate::core::php_text::trim(&api_php::session_token(ctx, get)).is_empty() {
                return Step::Php;
            }
            Step::Go(Plan::LogoutEmpty)
        }
        ("/api/auth/validate-key" | "/api/auth/check-key" | "/api/auth/preview", "GET" | "POST") => {
            if step!(supabase_cfg::configured(&ctx.env)) {
                return Step::Php;
            }
            let preview = path == "/api/auth/preview";
            let keys: &[&str] = if preview { &["account_id", "key", "id"] } else { &["key", "aes256", "identity", "account_id", "recovery"] };
            let raw = if method == "POST" {
                if multipart || urlencoded {
                    return Step::Php;
                }
                let data = match step!(json_body(ctx)) {
                    Ok(d) if !phpjson::empty(Some(&d)) => d,
                    _ => json!([]),
                };
                step!(strval_or_empty(first(&data, keys)))
            } else {
                match keys.iter().find_map(|k| get.get(*k)) {
                    None => String::new(),
                    Some(bytes) => match String::from_utf8(bytes.clone()) {
                        Ok(s) => s,
                        Err(_) => return Step::Php, // authCleanKey's /u pattern on invalid UTF-8
                    },
                }
            };
            let store = Box::new(step!(Store::read(ctx)));
            let bucket = if preview { "auth_preview" } else { "auth_validate_key" };
            Step::Go(Plan::Validate { bucket, raw, store })
        }
        ("/api/auth/register" | "/api/auth/login" | "/api/auth/recover", "POST") => {
            if multipart || (urlencoded && path == "/api/auth/recover") {
                return Step::Php;
            }
            let turnstile = step!(Turnstile::read(ctx));
            let body = step!(json_body(ctx));
            let input = match (&body, path) {
                (Ok(d), "/api/auth/recover") if phpjson::empty(Some(d)) => json!([]),
                (Ok(d), _) => d.clone(),
                (Err(_), _) => json!([]),
            };
            let token = match first(&input, &["cf_turnstile_response", "cf-turnstile-response", "turnstile_token"]) {
                None => None,
                Some(Value::String(s)) if s.is_empty() => None,
                Some(v) => Some(step!(strval_or_empty(Some(v)))),
            };
            let mut boxes = None;
            let mut touch_dir = false;
            let mut account = None;
            let refusal = match path {
                "/api/auth/register" => {
                    let ticked = |k: &[&str]| k.iter().any(|k| !phpjson::empty(phpjson::get(&input, k)));
                    if !ticked(&["privacy_accepted", "accept_privacy", "privacy"]) {
                        boxes = Some("Debes marcar que aceptas la Política de Privacidad para registrarte.");
                    } else if !ticked(&["checkout_accepted", "accept_checkout"]) {
                        boxes = Some("Debes confirmar el checkout y términos de suscripción mensual (US$ 60.27) para registrarte.");
                    }
                    let dil = step!(strval_or_empty(first(&input, &["dilithium5", "dilithium_5", "d5"])));
                    touch_dir = !crate::core::env::php_trim(&dil).is_empty();
                    match step!(verify_dilithium(ctx, &dil)) {
                        // A key that verifies creates the account.
                        None if body.is_ok() && boxes.is_none() => {
                            step!(accounts::consumed_list(ctx));
                            account = Some((Account::Register(dil.clone()), step!(accounts::prepare(ctx))));
                            None
                        }
                        None => None,
                        Some(e) => Some(e),
                    }
                }
                "/api/auth/login" => {
                    let aes = step!(strval_or_empty(first(&input, &["aes256", "aes_256", "key_aes"])));
                    let identity = step!(strval_or_empty(first(&input, &["identity", "identity_key", "key_identity"])));
                    match login_refusal(&aes, &identity) {
                        Some(e) => Some(e.to_string()),
                        None if body.is_ok() => {
                            account = Some((Account::Login(aes.clone(), identity.clone()), step!(accounts::prepare(ctx))));
                            None
                        }
                        None => None,
                    }
                }
                _ => {
                    let material = step!(strval_or_empty(first(&input, &["recovery", "recovery_key", "backup_code", "code"])));
                    if crate::core::php_text::trim(material.as_bytes()).is_empty() {
                        Some("Introduce tu clave L8REC o un código de respaldo".to_string())
                    } else if body.is_ok() {
                        account = Some((Account::Recover(material.clone()), step!(accounts::prepare(ctx))));
                        None
                    } else {
                        None
                    }
                }
            };
            let entry = Box::new(Entry { turnstile, body, token, boxes, refusal, touch_dir, account });
            Step::Go(match path {
                "/api/auth/register" => Plan::Register(entry),
                "/api/auth/login" => Plan::Login(entry),
                _ => Plan::Recover(entry),
            })
        }
        _ => Step::Go(Plan::NotFound),
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Answers

/// `header('Content-Type: application/json; charset=utf-8'); http_response_code($status); echo json_encode($v,
/// JSON_UNESCAPED_UNICODE);` on top of the headers sent so far.
fn json(ctx: &mut Ctx, status: u16, payload: &Value) -> Reply {
    api_php::json_reply(ctx, status, phpjson::encode(payload, phpjson::UNICODE))
}

async fn run(ctx: &mut Ctx, plan: Plan) -> Step<Reply> {
    match plan {
        Plan::NotFound => Step::Go(api_php::not_found(ctx)),
        Plan::Status(configured) => Step::Go(json(ctx, 200, &json!({"ok": true, "register_gate_configured": configured}))),
        Plan::Session401 => {
            step!(limit(ctx, "auth_session", 60, 60, 30));
            Step::Go(json(ctx, 401, &json!({"ok": false, "authenticated": false})))
        }
        Plan::LogoutEmpty => {
            let now = auth::now();
            let mut reply = std::mem::take(&mut ctx.out);
            reply.header("Content-Type", "application/json; charset=utf-8");
            if let Some(cookie) = auth::setcookie_header("l8_auth_session", "", now - 3600, "/", auth::is_https(ctx), true, "Strict", now) {
                reply.add_header("Set-Cookie", cookie);
            }
            reply.status = 200;
            reply.body = phpjson::encode(&json!({"ok": true}), phpjson::UNICODE);
            Step::Go(reply)
        }
        Plan::Validate { bucket, raw, store } => {
            step!(limit(ctx, bucket, 60, 60, 60));
            let result = validate_key(ctx, &raw, &store);
            Step::Go(json(ctx, 200, &result))
        }
        Plan::Register(e) => entry(ctx, *e, ("auth_register", 20, 3600), ("auth_register_fail", 12, 3600, 3600), "Registration failed").await,
        Plan::Login(e) => entry(ctx, *e, ("auth_login", 15, 60), ("auth_login_fail", 15, 600, 1800), "Invalid credentials").await,
        Plan::Recover(e) => entry(ctx, *e, ("auth_recover", 15, 600), ("auth_recover_fail", 12, 600, 1800), "Recovery failed").await,
        Plan::SessionOk(uid) => {
            step!(limit(ctx, "auth_session", 60, 60, 30));
            Step::Go(json(ctx, 200, &json!({"ok": true, "authenticated": true, "account_id": uid})))
        }
        Plan::Keys(p) => Step::Go(keys::run(ctx, *p)),
        Plan::Keys401 => Step::Go(json(ctx, 401, &json!({"ok": false, "error": "Debes iniciar sesión para guardar claves en tu cuenta.", "code": "not_authenticated"}))),
    }
}

/// `if (!securityRateAllow($bucket, $limit, $window)) securityRateDenyJson($retry);`
fn limit(ctx: &mut Ctx, bucket: &str, max: u32, window: u64, retry: i64) -> Step<()> {
    let r = step!(security::rate_allow_sliding(ctx, bucket, max, window, None));
    if !r.allowed {
        let reply = step!(security::rate_deny_json(ctx, retry));
        ctx.out = Reply::new();
        return Step::Halt(api_php::finish(ctx, reply, Output::Buffered));
    }
    Step::Go(())
}

/// `securityIpStrike($bucket, $limit, $window, $ban)`.
fn strike(ctx: &Ctx, bucket: &str, max: u32, window: u64, ban: i64) -> Step<()> {
    let r = step!(security::rate_allow_sliding(ctx, &format!("strike_{bucket}"), max, window, None));
    if !r.allowed {
        step!(security::ip_ban(ctx, ban, bucket, None));
    }
    Step::Go(())
}

/// The Turnstile refusal of the register, login and recover routes.
fn turnstile_refusal(v: &Verdict) -> Value {
    let codes: Vec<String> = v.error_codes.iter().map(|c| String::from_utf8(phpjson::encode(c, phpjson::UNICODE)).unwrap_or_default()).collect();
    let message = if v.has_code("timeout-or-duplicate") {
        "El token de Cloudflare expiró (más de 5 min) o ya fue utilizado en una petición anterior. La casilla se ha reiniciado; márcala de nuevo.".to_string()
    } else if v.has_code("invalid-input-response") {
        "El token de verificación de Cloudflare no es válido. Por favor, marca la casilla nuevamente.".to_string()
    } else if v.has_code("missing-input-response") {
        "Falta completar el desafío de Cloudflare. Por favor, marca la casilla.".to_string()
    } else if !v.error_codes.is_empty() {
        // implode(', ', $codes): the codes are strings.
        let plain: Vec<String> = v.error_codes.iter().zip(codes).map(|(c, enc)| c.as_str().map(str::to_string).unwrap_or(enc)).collect();
        format!("Cloudflare rechazó la verificación (código: {}). Por favor, vuelve a marcar la casilla.", plain.join(", "))
    } else {
        "Verificación de seguridad Cloudflare no superada.".to_string()
    };
    json!({"ok": false, "error": message, "cf_errors": v.error_codes})
}

async fn entry(ctx: &mut Ctx, e: Entry, rate: (&str, u32, u64), fail: (&str, u32, u64, i64), default_error: &str) -> Step<Reply> {
    step!(limit(ctx, rate.0, rate.1, rate.2, rate.2 as i64));
    if let Err(error) = e.body {
        return Step::Go(json(ctx, 400, &json!({"ok": false, "error": error})));
    }
    if let Some(error) = e.boxes {
        return Step::Go(json(ctx, 400, &json!({"ok": false, "error": error})));
    }
    if e.turnstile.enabled {
        let Some(token) = &e.token else {
            return Step::Go(json(ctx, 403, &json!({"ok": false, "error": "Por favor, completa la casilla de verificación de Cloudflare Turnstile antes de continuar."})));
        };
        let verdict = e.turnstile.verify(ctx, token).await;
        if !verdict.ok {
            return Step::Go(json(ctx, 403, &turnstile_refusal(&verdict)));
        }
    }
    if e.touch_dir {
        touch_auth_dir(ctx);
    }
    let error = match e.account {
        None => e.refusal.unwrap_or_else(|| default_error.to_string()),
        Some((account, c)) => {
            let now = auth::now();
            let outcome = match account {
                Account::Register(dil) => accounts::register(ctx, &c, &dil, now),
                Account::Login(aes, identity) => accounts::login(ctx, &c, &aes, &identity, now),
                Account::Recover(material) => accounts::recover(ctx, &c, &material, now),
            };
            match outcome {
                Err(error) => error,
                Ok(res) => {
                    let mut reply = json(ctx, 200, &res);
                    if let Some(token) = res.get("session_token").and_then(Value::as_str).filter(|t| !t.is_empty() && *t != "0") {
                        if let Some(cookie) = auth::setcookie_header("l8_auth_session", token, now + 86400, "/", auth::is_https(ctx), true, "Strict", now) {
                            reply.add_header("Set-Cookie", cookie);
                        }
                    }
                    return Step::Go(reply);
                }
            }
        }
    };
    step!(strike(ctx, fail.0, fail.1, fail.2, fail.3));
    Step::Go(json(ctx, 401, &json!({"ok": false, "error": error})))
}

// ---------------------------------------------------------------------------------------------------------------------
// auth.php helpers

fn secret_trim(ctx: &Ctx, name: &str) -> Step<String> {
    match ctx.env.secret(name) {
        Ok(v) => Step::Go(crate::core::env::php_trim(&v).to_string()),
        Err(_) => Step::Php,
    }
}

/// `authDilithiumRegisterKey()`.
fn dilithium_register_key(ctx: &Ctx) -> Step<String> {
    if supabase_cfg::env_files_present(&ctx.env) {
        return Step::Php;
    }
    for name in ["L8_DILITHIUM5_REGISTER_KEY", "DILITHIUM5_ADMIN_SIGNATURE"] {
        let v = step!(secret_trim(ctx, name));
        if !v.is_empty() {
            return Step::Go(v);
        }
    }
    for name in ["L8_DILITHIUM5_REGISTER_KEY", "DILITHIUM5_ADMIN_SIGNATURE"] {
        let v = crate::core::env::php_trim(&ctx.env.value(name)).to_string();
        if !v.is_empty() {
            return Step::Go(v);
        }
    }
    Step::Go(String::new())
}

fn auth_dir(ctx: &Ctx) -> std::path::PathBuf {
    ctx.env.app_dir.join("data_storage/auth")
}

/// `authStorageDir()`: made 0700 when missing, and chmod 0700 every time it is used.
fn touch_auth_dir(ctx: &Ctx) {
    let dir = auth_dir(ctx);
    crate::core::state_files::mkdir_0700(&dir);
    crate::core::state_files::chmod(&dir, 0o700);
}

fn read_json_file(path: &std::path::Path) -> Step<Option<Value>> {
    let Ok(raw) = std::fs::read(path) else { return Step::Go(None) };
    if raw.is_empty() {
        return Step::Go(None);
    }
    php(phpjson::decode(&raw))
}

fn sha256_hex(s: &[u8]) -> String {
    Sha256::digest(s).iter().map(|b| format!("{b:02x}")).collect()
}

fn strip_gate_prefix(s: &str) -> &str {
    s.strip_prefix("DILITHIUM5_ADMIN_SIGNATURE=").or_else(|| s.strip_prefix("L8_DILITHIUM5_REGISTER_KEY=")).unwrap_or(s)
}

/// `authVerifyDilithium($provided)`: `None` when the key verifies, else its refusal. Reads only (the storage directory
/// it would create is made when the answer is sent, see `entry`).
fn verify_dilithium(ctx: &Ctx, provided: &str) -> Step<Option<String>> {
    let provided = crate::core::env::php_trim(provided);
    if provided.is_empty() {
        return Step::Go(Some("Introduce la Dilithium-5 de registro".into()));
    }
    let provided = strip_gate_prefix(provided);
    let clean = crate::core::env::php_trim(provided);
    if !clean.is_empty() {
        let list = step!(read_json_file(&auth_dir(ctx).join("consumed_dilithium5_keys.json")));
        let hash = sha256_hex(clean.as_bytes());
        if list.as_ref().filter(|l| phpjson::is_array(l)).is_some_and(|l| phpjson::values(l).iter().any(|v| v.as_str() == Some(hash.as_str()))) {
            return Step::Go(Some("La clave Dilithium-5 proporcionada ya ha sido consumida y revocada (un solo uso). Debes usar la última clave activa generada en la plataforma (\"la que toca\").".into()));
        }
    }
    let record = step!(read_json_file(&auth_dir(ctx).join("active_dilithium5_epoch.json"))).filter(|r| phpjson::is_array(r) && !phpjson::empty(Some(r)));
    if let Some(r) = record {
        if !phpjson::empty(phpjson::get(&r, "active_key_exact")) {
            let active = step!(strval_or_empty(phpjson::get(&r, "active_key_exact")));
            if provided != crate::core::env::php_trim(&active) {
                return Step::Go(Some("La clave Dilithium-5 proporcionada ha sido revocada, ha expirado o es anterior. Solo se permite validar y registrar credenciales con la última clave generada ahora en la plataforma.".into()));
            }
            return Step::Go(None);
        }
    }
    let expected = step!(dilithium_register_key(ctx));
    if !expected.is_empty() && provided == strip_gate_prefix(&expected) {
        return Step::Go(None);
    }
    Step::Go(Some("Dilithium-5 inválida o revocada. Debes generar una nueva clave activa en el generador Dilithium-5.".into()))
}

/// `authCleanKey($key)`: `trim`, then the leading and trailing whitespace (Unicode), no-break and zero-width spaces and
/// quotes, then `trim` again.
fn clean_key(key: &str) -> String {
    let t = crate::core::env::php_trim(key);
    let strip = |c: char| c.is_whitespace() || c == '\u{a0}' || c == '\u{200b}' || c == '"' || c == '\'';
    let t = t.trim_start_matches(strip).trim_end_matches(strip);
    crate::core::env::php_trim(t).to_string()
}

fn starts_with_ci(s: &str, prefix: &str) -> bool {
    s.len() >= prefix.len() && s.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
}

/// `/^[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/i` (the value has no trailing newline here).
fn is_backup_code(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 14 && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 9 { *c == b'-' } else { c.is_ascii_hexdigit() })
}

/// `/^[a-f0-9]{64}$/i`.
fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit())
}

/// `authLogin`'s refusals that need no account; `None` where it goes on to the store or to `authRecover`.
fn login_refusal(aes: &str, identity: &str) -> Option<&'static str> {
    let (f1, f2) = (clean_key(aes), clean_key(identity));
    if f1.is_empty() && f2.is_empty() {
        return Some("Falta ingresar la Clave AES-256 y la Clave identificador (L8ID).");
    }
    let is_rec = |f: &str| starts_with_ci(f, "L8REC-") || is_backup_code(f);
    if is_rec(&f1) || is_rec(&f2) {
        // Every combination with a recovery key in one field and not both goes to authRecover.
        if !(is_rec(&f1) && is_rec(&f2)) || f1.is_empty() || f2.is_empty() {
            return None;
        }
    }
    if f1.is_empty() {
        return Some("Falta la Clave AES-256 (campo 1).");
    }
    if f2.is_empty() {
        return Some("Falta la Clave identificador L8ID (campo 2).");
    }
    if f1 == f2 {
        return Some("Ambas casillas contienen la misma clave. Debes ingresar tu Clave AES-256 en la primera y tu L8ID en la segunda.");
    }
    None
}

// ---------------------------------------------------------------------------------------------------------------------
// The local account store and authValidateKey

/// `authLoadStore()` where the store is this instance's file: its users, key hashes and recovery hashes, plus the
/// candidate peppers (`authGetAllCandidatePeppers`).
struct Store {
    users: Map<String, Value>,
    key_hashes: Map<String, Value>,
    recovery_hashes: Map<String, Value>,
    peppers: Vec<String>,
}

/// A key PHP would hold as an integer.
fn int_like(k: &str) -> bool {
    let d = k.strip_prefix('-').unwrap_or(k);
    !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()) && (d == "0" || !d.starts_with('0')) && k != "-0" && k.parse::<i64>().is_ok()
}

fn section(store: &Value, key: &str) -> Map<String, Value> {
    match phpjson::get(store, key) {
        Some(Value::Object(m)) => m.clone(),
        Some(Value::Array(a)) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        _ => Map::new(),
    }
}

impl Store {
    fn read(ctx: &Ctx) -> Step<Store> {
        let raw = step!(read_json_file(&auth_dir(ctx).join("users.json")));
        let data = raw.filter(phpjson::is_array).unwrap_or_else(|| json!({}));
        let (users, key_hashes, recovery_hashes) = (section(&data, "users"), section(&data, "key_hashes"), section(&data, "recovery_hashes"));
        // Shapes whose PHP reading is not reproduced: integer keys, account references that are not strings.
        if users.keys().chain(key_hashes.keys()).chain(recovery_hashes.keys()).any(|k| int_like(k)) {
            return Step::Php;
        }
        if key_hashes.values().any(|v| !phpjson::empty(Some(v)) && !v.is_string()) {
            return Step::Php;
        }
        if recovery_hashes.values().any(|r| phpjson::is_array(r) && !phpjson::empty(phpjson::get(r, "user_id")) && !phpjson::get(r, "user_id").is_some_and(Value::is_string)) {
            return Step::Php;
        }
        for u in users.values() {
            if let Some(Value::String(codes)) = phpjson::get(u, "backup_codes") {
                step!(php(phpjson::decode(codes.as_bytes())));
            }
        }
        let peppers = step!(candidate_peppers(ctx));
        Step::Go(Store { users, key_hashes, recovery_hashes, peppers })
    }
}

/// `authMasterPepper()` (the constant `DILITHIUM5_ADMIN_SIGNATURE_EXACT` is not defined).
fn master_pepper() -> String {
    sha256_hex(b"l8_auth_master_pepper_pqc_HASHCOD_PQC_MASTER_PEPPER_V1_2026_STABLE_SUPABASE_PERSISTENCE")
}

/// `authGetAllCandidatePeppers()` with Supabase not configured.
fn candidate_peppers(ctx: &Ctx) -> Step<Vec<String>> {
    let mut peppers = vec![master_pepper()];
    let Ok(env_pepper) = ctx.env.secret("L8_AUTH_PEPPER") else { return Step::Php };
    if !env_pepper.is_empty() {
        peppers.push(env_pepper);
    }
    let Ok(sig) = ctx.env.secret("DILITHIUM5_ADMIN_SIGNATURE") else { return Step::Php };
    if !sig.is_empty() {
        peppers.push(sha256_hex(format!("l8_auth_pepper_deterministic_{sig}").as_bytes()));
    }
    peppers.push("l8_codespace_default_pepper".into());
    peppers.push(String::new());
    let mut out: Vec<String> = Vec::new();
    for p in peppers {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    Step::Go(out)
}

fn hmac_hex(key: &str, data: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes()).expect("HMAC takes any key length");
    mac.update(data.as_bytes());
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

/// `authHashCandidates($plaintext)`.
fn hash_candidates(store: &Store, plain: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |h: String| {
        if !out.contains(&h) {
            out.push(h);
        }
    };
    for p in &store.peppers {
        add(hmac_hex(p, plain));
    }
    add(sha256_hex(plain.as_bytes()));
    add(Sha512::digest(plain.as_bytes()).iter().map(|b| format!("{b:02x}")).collect());
    out
}

/// `$v[$k] ?? null` where `$v` may not be an array.
fn field<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    if phpjson::is_array(v) { phpjson::get(v, k) } else { None }
}

/// `authValidateKey($key)` with the store in this instance's file.
fn validate_key(ctx: &Ctx, key: &str, store: &Store) -> Value {
    let raw = crate::core::env::php_trim(key);
    if raw.is_empty() {
        return json!({"ok": false, "exists": false, "error": "Por favor introduce una clave o identificador de cuenta para comprobar."});
    }
    let clean = clean_key(raw);
    touch_auth_dir(ctx);
    let isset_user = |k: &str| store.users.get(k).is_some_and(|v| !v.is_null());
    let mut detected: Value;
    let mut account: Option<String> = None;
    let mut source = "not_found";
    if starts_with_ci(&clean, "acct_") || isset_user(&clean) {
        detected = "account_id".into();
        if isset_user(&clean) {
            account = Some(clean.clone());
            source = "local_store";
        }
    } else if starts_with_ci(&clean, "L8REC-") {
        detected = "recovery_key".into();
    } else if starts_with_ci(&clean, "L8ID-") {
        detected = "identity".into();
    } else if is_backup_code(&clean) {
        detected = "backup_code".into();
    } else if is_hex64(&clean) {
        detected = "aes256".into();
    } else {
        detected = "generic_key".into();
    }
    if account.is_none() {
        'candidates: for h in hash_candidates(store, &clean) {
            if let Some(v) = store.key_hashes.get(&h).filter(|v| !phpjson::empty(Some(v))) {
                account = v.as_str().map(str::to_string);
                source = "store_key_hashes";
                break;
            }
            if let Some(r) = store.recovery_hashes.get(&h).filter(|r| !phpjson::empty(field(r, "user_id"))) {
                account = field(r, "user_id").and_then(Value::as_str).map(str::to_string);
                if matches!(detected.as_str(), Some("unknown") | Some("generic_key")) {
                    detected = field(r, "type").cloned().unwrap_or_else(|| "recovery_key".into());
                }
                source = "store_recovery_hashes";
                break;
            }
            for (uid, u) in &store.users {
                let is = |k: &str| field(u, k).and_then(Value::as_str) == Some(h.as_str());
                let hit = if is("aes256_hash") {
                    Some(("aes256", "store_users_aes"))
                } else if is("identity_hash") {
                    Some(("identity", "store_users_id"))
                } else if is("recovery_hash") {
                    Some(("recovery_key", "store_users_rec"))
                } else if field(u, "backup_codes").is_some_and(|c| !phpjson::empty(field(c, &h))) {
                    Some(("backup_code", "store_users_backup"))
                } else {
                    None
                };
                if let Some((kind, src)) = hit {
                    account = Some(uid.clone());
                    detected = kind.into();
                    source = src;
                    break 'candidates;
                }
            }
        }
    }
    let found = account.as_ref().filter(|a| !a.is_empty() && *a != "0").and_then(|a| store.users.get(a).filter(|u| !phpjson::empty(Some(u))).map(|u| (a, u)));
    let Some((account_id, user)) = found else {
        return json!({
            "ok": true, "exists": false, "key_type": detected, "account_id": null, "status": "not_found",
            "message": "La clave o identificador no existe en la base de datos de Supabase ni en el almacenamiento.",
        });
    };
    let mut codes = field(user, "backup_codes").cloned().unwrap_or_else(|| json!([]));
    if let Value::String(s) = &codes {
        let decoded = phpjson::decode(s.as_bytes()).ok().flatten();
        codes = decoded.filter(|d| !phpjson::empty(Some(d))).unwrap_or_else(|| json!([]));
    }
    let backup_count = if phpjson::is_array(&codes) { phpjson::count(&codes) } else { 0 };
    let get = |k: &str| field(user, k).cloned().unwrap_or(Value::Null);
    json!({
        "ok": true, "exists": true, "key_type": detected, "account_id": account_id, "status": "active", "source": source,
        "account_preview": {
            "id": account_id, "created_at": get("created_at"), "updated_at": get("updated_at"), "recovered_at": get("recovered_at"),
            "has_aes256": !phpjson::empty(field(user, "aes256_hash")), "has_identity": !phpjson::empty(field(user, "identity_hash")),
            "has_recovery": !phpjson::empty(field(user, "recovery_hash")), "backup_codes_count": backup_count,
            "persistence": {"supabase_db": source.contains("supabase"), "supabase_storage": false},
        },
        "message": "Cuenta localizada y validada con éxito en Supabase.",
    })
}

mod accounts;
mod keys;

#[cfg(test)]
mod tests;
