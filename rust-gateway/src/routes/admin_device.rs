//! The administrator's entry under `/api/admin-device/` (admin-device.php `adminDeviceApi`, admin-passkey-lib.php
//! `adminPasskeyApi`), every path but `status` (routes/admin_device_status.rs):
//!
//!   POST challenge                         410 (Windows Hello was replaced)
//!   POST verify                            the CodeKey notebook (refused once a passkey is enrolled)
//!   POST key-challenge, key                the ML-DSA-87 key entry (scripts/mldsa87_access.py verifies)
//!   POST passkey-challenge, passkey        the passkey after the key (dual entry)
//!   POST passkey-register-options, passkey-register, passkeys, passkey-remove, action-challenge, action, audit
//!   POST authorize, logout
//!
//! router.php reaches them after its gates, the generic period guard (only for the paths not in `$periodBootstrapRoute`:
//! challenge, verify, authorize, logout), the permit check, `securityBootstrap('web')` and its blanket `OPTIONS` 204: the
//! handler runs those steps itself (`self_prelude`). The answers that need no admin state (another origin, outside the
//! network, not POST) come first; then `core::admin_auth::Admin::prepare` hands to PHP whatever it cannot reproduce
//! (Redis, the desktop app's session, the database not ready, an unsupported session) before anything is written.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::admin_auth::{self as aa, admin_json, Admin};
use crate::core::php_session::PVal;
use crate::core::router_steps::{head_without_body, with_default_content_type};
use crate::core::{gates, phpjson, security, Ctx, Reply, Step};
use crate::{step, State};

const PREFIX: &str = "/api/admin-device/";
const PATHS: &[&str] = &[
    "challenge", "verify", "key-challenge", "key", "passkey-challenge", "passkey", "passkey-register-options", "passkey-register", "passkeys", "passkey-remove",
    "action-challenge", "action", "audit", "authorize", "logout",
];
const PASSKEY_ROUTES: &[&str] = &["passkey-challenge", "passkey", "passkey-register-options", "passkey-register", "passkeys", "passkey-remove", "action-challenge", "action", "audit"];

pub fn route_for(path: &str) -> Option<Route> {
    path.strip_prefix(PREFIX).filter(|s| PATHS.contains(s)).map(|_| Route { handler: handle, max_body: 1 << 20 })
}

pub fn self_prelude(path: &str) -> bool {
    route_for(path).is_some()
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method == hyper::Method::HEAD;
        head_without_body(head, serve(state, ctx).await)
    })
}

/// router.php's steps before `adminDeviceApi($uri)` for these paths.
pub async fn prelude(state: &State, ctx: &mut Ctx) -> Step<()> {
    step!(gates::router_prelude_gates_only(state, ctx).await);
    let path = gates::sync_path(&ctx.path);
    if !gates::period_bootstrap_route(&path) && gates::period_guard_path(&path) {
        step!(gates::platform_period_guard(state, ctx, gates::period_requires_pro(&path), gates::period_peak(&path)).await);
    }
    step!(gates::pqa_permit(ctx, &path));
    step!(security::bootstrap(ctx, "web"));
    if ctx.method.as_str() == "OPTIONS" {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 204;
        return Step::Halt(with_default_content_type(r));
    }
    Step::Go(())
}

fn json_out(ctx: &mut Ctx, status: u16, body: Value) -> Step<Reply> {
    Step::Go(admin_json(std::mem::take(&mut ctx.out), status, &body))
}

/// `json_decode(<at most `max` bytes of the body>, true)` when it fits, as PHP reads `php://input` with a limit.
fn small_input(ctx: &Ctx, max: usize) -> Result<Option<Value>, ()> {
    let raw = &ctx.body[..ctx.body.len().min(max + 1)];
    if raw.len() > max {
        return Ok(None);
    }
    phpjson::decode(raw).map_err(|_| ())
}

fn in_str(input: &Value, k: &str) -> Option<String> {
    phpjson::get(input, k).and_then(Value::as_str).map(str::to_string)
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.path != gates::sync_path(&ctx.path) {
        return Step::Php;
    }
    step!(prelude(state, ctx).await);
    let route = ctx.path[PREFIX.len()..].to_string();
    let desktop = security::desktop_bridge_valid(ctx);
    if !aa::same_origin(ctx, desktop) {
        return json_out(ctx, 403, json!({"ok": false, "error": "Origen no autorizado"}));
    }
    let ip = aa::client_ip(ctx, desktop);
    if !aa::ip_allowed(&ip, desktop) {
        return json_out(ctx, 403, json!({"ok": false, "error": "Acceso administrativo restringido."}));
    }
    if ctx.method.as_str() != "POST" {
        return json_out(ctx, 405, json!({"ok": false, "error": "Método no permitido"}));
    }
    if desktop {
        if route == "verify" || route == "authorize" {
            return json_out(ctx, 200, json!({"ok": true, "authenticated": true, "desktop": true, "expiresIn": 0}));
        }
        if route == "logout" {
            return json_out(ctx, 200, json!({"ok": true, "authenticated": true, "desktop": true}));
        }
        return Step::Php;
    }
    if std::env::var("APP_ENV").as_deref() == Ok("test") && std::env::var("HASHCOD_ADMIN_PASSKEY_TEST_ORIGIN").is_ok_and(|v| !v.is_empty()) {
        return Step::Php; // adminPasskeyTestOrigin(): another RP id and origin
    }

    // What each route reads from the body, decided before anything is written (PHP's casts that are not reproduced
    // send the request to PHP here).
    let pre = match prepare_input(ctx, &route) {
        Ok(p) => p,
        Err(()) => return Step::Php,
    };
    let mut admin = step!(Admin::prepare(ctx));
    if admin.session(ctx).is_none() {
        return json_out(ctx, 503, json!({"ok": false, "error": "Sesión administrativa no disponible"}));
    }
    let reply = routes(&mut admin, ctx, &route, pre).await;
    admin.finish();
    Step::Go(reply)
}

/// The body as each route reads it.
enum Input {
    None,
    Verify { filename: String, notebook: String },
    Key { too_long: bool, token: String, signature: String },
    Passkey(Value),
}

fn prepare_input(ctx: &Ctx, route: &str) -> Result<Input, ()> {
    if route == "verify" {
        let input = small_input(ctx, 196608)?;
        let field = |k: &str| -> Result<String, ()> {
            match &input {
                Some(i) if phpjson::is_array(i) => phpjson::strval(phpjson::get(i, k)).map_err(|_| ()),
                _ => Ok(String::new()),
            }
        };
        let filename = field("filename")?;
        let notebook = field("notebook")?;
        aa::verify_codekey(&filename, &notebook)?;
        return Ok(Input::Verify { filename, notebook });
    }
    if route == "key" {
        if ctx.body.len() > aa::KEY_MAX_BYTES {
            return Ok(Input::Key { too_long: true, token: String::new(), signature: String::new() });
        }
        let input = phpjson::decode(&ctx.body).map_err(|_| ())?;
        let (token, signature) = match &input {
            Some(i) if phpjson::is_array(i) => (in_str(i, "token").unwrap_or_default(), in_str(i, "signature").unwrap_or_default()),
            _ => (String::new(), String::new()),
        };
        return Ok(Input::Key { too_long: false, token, signature });
    }
    if PASSKEY_ROUTES.contains(&route) {
        let input = small_input(ctx, 24576)?.filter(phpjson::is_array).unwrap_or_else(|| json!([]));
        if route == "passkey-register" {
            if let Some(label) = in_str(&input, "label") {
                if !aa::label_supported(&label) {
                    return Err(());
                }
            }
        }
        return Ok(Input::Passkey(input));
    }
    Ok(Input::None)
}

fn field(input: &Value, k: &str) -> Vec<u8> {
    in_str(input, k).map(|s| aa::b64url_decode(&s)).unwrap_or_default()
}

async fn routes(admin: &mut Admin, ctx: &mut Ctx, route: &str, pre: Input) -> Reply {
    let out = |ctx: &mut Ctx, status: u16, body: Value| admin_json(std::mem::take(&mut ctx.out), status, &body);
    if route == "challenge" {
        return out(ctx, 410, json!({"ok": false, "error": "Windows Hello fue reemplazado por la CodeKey Jupyter."}));
    }
    if route == "verify" {
        let s = admin.session.as_mut().expect("started");
        if s.int("last_codekey_verify") > aa::now() - 2 {
            return out(ctx, 429, json!({"ok": false, "error": "Espera un momento antes de reintentar."}));
        }
        s.set("last_codekey_verify", PVal::Int(aa::now()));
        s.unset("admin_until");
        s.unset("admin_credential");
        let Input::Verify { filename, notebook } = pre else { unreachable!() };
        if admin.dual_armed() {
            admin.audit("codekey-refused", vec![]);
            return out(ctx, 403, json!({"ok": false, "code": "dual_required", "error": "La CodeKey ya no abre la administración: entra con tu clave de administrador y tu llave de hardware."}));
        }
        if !aa::verify_codekey(&filename, &notebook).unwrap_or(false) {
            return out(ctx, 403, json!({"ok": false, "error": "CodeKey rechazada: CODEKEY1, JUPYTER1 o HASHCOD1 no coincide con el archivo registrado."}));
        }
        return admin.grant_access(ctx, "codekey");
    }
    if route == "key-challenge" || route == "key" {
        if !admin.key_available() {
            return out(ctx, 404, json!({"ok": false, "error": "Ruta no encontrada"}));
        }
        let ip = admin.ip.clone();
        if ip.is_empty() {
            return out(ctx, 403, json!({"ok": false, "error": "Red no autorizada."}));
        }
        if admin.key_locked(&ip) {
            return out(ctx, 429, json!({"ok": false, "error": "Demasiados intentos. Espera 15 minutos."}));
        }
        if route == "key-challenge" {
            let mut m = Map::new();
            m.insert("ok".into(), json!(true));
            m.extend(admin.key_issue_challenge(&ip));
            return out(ctx, 200, Value::Object(m));
        }
        let s = admin.session.as_mut().expect("started");
        if s.int("last_admin_key") > aa::now() - 1 {
            return out(ctx, 429, json!({"ok": false, "error": "Espera un momento antes de reintentar."}));
        }
        s.set("last_admin_key", PVal::Int(aa::now()));
        let Input::Key { too_long, token, signature } = pre else { unreachable!() };
        if too_long {
            return out(ctx, 413, json!({"ok": false, "error": "Respuesta demasiado larga."}));
        }
        let checked = match admin.key_check_start(&token, &signature, &ip) {
            Ok(v) => v.verify().await,
            Err(_) => false,
        };
        if !checked {
            admin.key_record(&ip, false);
            admin.audit("key-refused", vec![]);
            return out(ctx, 403, json!({"ok": false, "error": "Firma no válida. Pide un reto nuevo e inténtalo otra vez."}));
        }
        admin.key_record(&ip, true);
        let s = admin.session.as_mut().expect("started");
        s.unset("admin_until");
        s.unset("admin_credential");
        s.unset("admin_via");
        if admin.dual_armed() {
            admin.set_ticket_cookie(ctx, "", 0);
            admin.half_issue(ctx, &ip);
            admin.audit("key-accepted", vec![("next", json!("passkey"))]);
            return out(ctx, 200, json!({"ok": true, "authenticated": false, "passkeyRequired": true, "expiresIn": aa::PASSKEY_HALF_TTL}));
        }
        return admin.grant_access(ctx, "key");
    }
    if PASSKEY_ROUTES.contains(&route) {
        let Input::Passkey(input) = pre else { unreachable!() };
        return passkey_api(admin, ctx, route, &input);
    }
    if route == "authorize" {
        if !admin.authorized(ctx) {
            return out(ctx, 403, json!({"ok": false, "error": "Acceso administrativo restringido."}));
        }
        return out(ctx, 200, json!({"ok": true}));
    }
    // logout
    admin.set_ticket_cookie(ctx, "", 0);
    for g in aa::GRANT_ACTIONS {
        aa::set_cookie(&mut ctx.out, &aa::grant_cookie_name(g), "", aa::now() - 3600, true);
    }
    if let Some(s) = admin.session.take() {
        s.destroy();
    }
    out(ctx, 200, json!({"ok": true}))
}

fn with_ok(first: Vec<(&str, Value)>, rest: Map<String, Value>) -> Value {
    let mut m = Map::new();
    for (k, v) in first {
        m.insert(k.to_string(), v);
    }
    for (k, v) in rest {
        m.entry(k).or_insert(v);
    }
    Value::Object(m)
}

fn passkey_api(admin: &mut Admin, ctx: &mut Ctx, route: &str, input: &Value) -> Reply {
    let out = |ctx: &mut Ctx, status: u16, body: Value| admin_json(std::mem::take(&mut ctx.out), status, &body);
    let ip = admin.ip.clone();
    if ip.is_empty() || admin.passkey_key("x").is_empty() {
        return out(ctx, 503, json!({"ok": false, "error": "La entrada con llave de hardware no está disponible en este servidor."}));
    }
    let ids = |admin: &mut Admin| Value::Array(admin.passkeys().into_iter().map(|r| Value::String(r.id)).collect());
    let assertion = |admin: &mut Admin, purpose: &str| {
        admin.passkey_assert(
            purpose,
            &in_str(input, "token").unwrap_or_default(),
            &in_str(input, "id").unwrap_or_default(),
            &field(input, "clientDataJSON"),
            &field(input, "authenticatorData"),
            &field(input, "signature"),
            &ip,
        )
    };
    if route == "passkey-challenge" || route == "passkey" {
        if !admin.dual_armed() || !admin.half_valid(ctx, &ip) {
            return out(ctx, 403, json!({"ok": false, "error": "Primero firma el reto con tu clave de administrador."}));
        }
        if route == "passkey-challenge" {
            let ids = ids(admin);
            let chal = admin.passkey_challenge("entry", &ip, json!([]));
            return out(ctx, 200, with_ok(vec![("ok", json!(true)), ("allowCredentials", ids)], chal));
        }
        if admin.key_locked(&ip) {
            return out(ctx, 429, json!({"ok": false, "error": "Demasiados intentos. Espera 15 minutos."}));
        }
        if let Err(reason) = assertion(admin, "entry") {
            admin.key_record(&ip, false);
            admin.audit("passkey-refused", vec![("reason", json!(reason))]);
            return out(ctx, 403, json!({"ok": false, "error": "La llave de hardware no fue aceptada. Pide un reto nuevo e inténtalo otra vez."}));
        }
        admin.key_record(&ip, true);
        return admin.grant_access(ctx, "dual");
    }
    if !admin.authorized(ctx) {
        return out(ctx, 403, json!({"ok": false, "error": "Acceso administrativo restringido."}));
    }
    let via = admin.current_via(ctx);
    if route == "passkeys" {
        let dual = admin.dual_armed();
        let list: Vec<Value> = admin.passkeys().into_iter().map(|r| json!({"id": r.id, "label": r.label, "createdAt": r.created_at, "lastUsedAt": r.last_used_at})).collect();
        return out(ctx, 200, json!({"ok": true, "dual": dual, "disabled": admin.dual_disabled(), "via": via, "max": aa::PASSKEY_MAX, "passkeys": list}));
    }
    if route == "audit" {
        let chain = admin.audit_verify();
        let entries = admin.audit_tail(50);
        return out(ctx, 200, json!({"ok": true, "chain": chain, "entries": entries}));
    }
    if route == "passkey-register-options" || route == "passkey-register" {
        if via != "key" && via != "dual" {
            return out(ctx, 403, json!({"ok": false, "error": "Entra con tu clave de administrador para registrar una llave de hardware."}));
        }
        if route == "passkey-register-options" {
            let ids = ids(admin);
            let chal = admin.passkey_challenge("register", &ip, json!([]));
            let user_id = aa::b64url(&sha2::Sha256::digest(b"hashcod-admin"));
            return out(
                ctx,
                200,
                with_ok(
                    vec![
                        ("ok", json!(true)),
                        ("excludeCredentials", ids),
                        ("user", json!({"id": user_id, "name": format!("admin@{}", aa::RP), "displayName": "Administrador Hashcod"})),
                        ("rp", json!({"id": aa::RP, "name": "Hashcod Codespace · Administración"})),
                    ],
                    chal,
                ),
            );
        }
        let reason = admin.passkey_register(&in_str(input, "token").unwrap_or_default(), &field(input, "clientDataJSON"), &field(input, "attestationObject"), &in_str(input, "label").unwrap_or_default(), &ip);
        if !reason.is_empty() {
            let msg = match reason.as_str() {
                "limit" => format!("Ya hay {} llaves registradas. Quita una antes de añadir otra.", aa::PASSKEY_MAX),
                "exists" => "Esa llave ya está registrada.".to_string(),
                "authenticator" => "Esa llave no sirve: hace falta una con verificación de usuario (huella, rostro o PIN) y firma ES256.".to_string(),
                _ => "No se pudo registrar la llave. Pide un reto nuevo e inténtalo otra vez.".to_string(),
            };
            return out(ctx, 400, json!({"ok": false, "error": msg}));
        }
        if via != "dual" {
            admin.set_ticket_cookie(ctx, "", 0);
            if let Some(s) = admin.session(ctx) {
                s.data.clear();
            }
        }
        return out(ctx, 200, json!({"ok": true, "dual": true, "reenter": via != "dual"}));
    }
    if route == "passkey-remove" {
        let id = in_str(input, "id").unwrap_or_default();
        if let Err(r) = admin.require_action(ctx, "passkey-remove", Some(&Value::String(id.clone()))) {
            return r;
        }
        if admin.delete_passkey(&id) < 1 {
            return out(ctx, 404, json!({"ok": false, "error": "Esa llave no existe."}));
        }
        admin.audit("passkey-remove", vec![("id", json!(id.chars().take(12).collect::<String>()))]);
        return out(ctx, 200, json!({"ok": true}));
    }
    // action-challenge, action
    if !admin.dual_armed() {
        return out(ctx, 200, json!({"ok": true, "required": false}));
    }
    if route == "action-challenge" {
        let action = in_str(input, "action").unwrap_or_default();
        let target = aa::action_target(phpjson::get(input, "target"));
        if !aa::ACTIONS.contains(&action.as_str()) || target.is_empty() {
            return out(ctx, 400, json!({"ok": false, "error": "Acción no válida."}));
        }
        let ids = ids(admin);
        let chal = admin.passkey_challenge("action", &ip, json!({"a": action, "t": target}));
        return out(ctx, 200, with_ok(vec![("ok", json!(true)), ("required", json!(true)), ("allowCredentials", ids)], chal));
    }
    let bind = match assertion(admin, "action") {
        Ok(b) => b,
        Err(reason) => {
            admin.audit("action-passkey-refused", vec![("reason", json!(reason))]);
            return out(ctx, 403, json!({"ok": false, "error": "La llave de hardware no fue aceptada para esta acción."}));
        }
    };
    let a = phpjson::strval(phpjson::get(&bind, "a")).unwrap_or_default();
    let t = phpjson::strval(phpjson::get(&bind, "t")).unwrap_or_default();
    let granted = admin.grant_issue(ctx, &a, &ip);
    let mut body = json!({"ok": true, "required": true, "action": phpjson::get(&bind, "a").cloned().unwrap_or(Value::Null), "actionToken": admin.action_token(&a, &t, &ip), "expiresIn": aa::ACTION_TTL});
    if let Some(g) = granted {
        body["grantedUntil"] = json!(g);
    }
    out(ctx, 200, body)
}

use sha2::Digest;
