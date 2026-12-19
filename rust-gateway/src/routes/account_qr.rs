//! `/api/account-qr`, moved from `account-qr-api.php` (docs/ACCOUNT_QR.md):
//!   GET  ?action=issue            signed-in account → its QR token and code for this 2-minute window;
//!   POST {action: open, token}    the scanned token → a 10-minute ticket (no session needed);
//!   POST {action: verify, ticket} with the session of the SAME account → whether it has Hashcod Pro.
//!
//! `Step::Php` (before any side effect) for `verify` by a signed-in, non-guest account while a service key is configured
//! (`accountProLookup`: PHP's cache, then GoTrue), and for a body PHP would decode differently from serde_json.

use serde_json::{json, Map, Value};

use crate::core::account_qr::{self, Qr};
use crate::core::platform_access::{self as pa, Visitor};
use crate::core::{auth, hcs, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/account-qr";

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: 2048 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

/// `aqrJson($payload, $status)`.
fn aqr(ctx: &mut Ctx, payload: Value, status: u16) -> Step<Reply> {
    let mut reply = std::mem::take(&mut ctx.out);
    reply.status = status;
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header("Cache-Control", "no-store, private");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.body = crate::seal::php_json_unicode(&payload);
    Step::Halt(reply)
}

fn fail(ctx: &mut Ctx, error: &str, status: u16) -> Step<Reply> {
    aqr(ctx, json!({"ok": false, "error": error}), status)
}

fn fail_reason(ctx: &mut Ctx, reason: &str, error: &str, status: u16) -> Step<Reply> {
    aqr(ctx, json!({"ok": false, "reason": reason, "error": error}), status)
}

/// `['ok' => true] + $array`.
fn ok_plus(rest: Value) -> Value {
    let mut map = Map::new();
    map.insert("ok".into(), json!(true));
    if let Value::Object(rest) = rest {
        for (k, v) in rest {
            map.entry(k).or_insert(v);
        }
    }
    Value::Object(map)
}

/// `aqrLimit($bucket, $limit, $window, $key)`: `true` when the request may go on.
fn limit(ctx: &Ctx, bucket: &str, max: u32, window: u64, key: Option<&str>) -> Step<bool> {
    Step::Go(step!(security::rate_allow_sliding(ctx, bucket, max, window, key)).allowed)
}

/// The JSON body as `json_decode(file_get_contents('php://input', false, null, 0, 2049), true)`: `Go(None)` when it is not
/// an array.
fn input(ctx: &Ctx) -> Step<Option<Value>> {
    let raw = &ctx.body[..ctx.body.len().min(2049)];
    hcs::decode_php(raw)
}

/// `(string)($in[$key] ?? '')` where only an exact string can matter: anything else is a value that can never match.
fn text(v: &Value, key: &str) -> String {
    match pa::get(v, key) {
        Some(Value::String(s)) => s.clone(),
        None | Some(Value::Null) => String::new(),
        Some(_) => "\u{0}not-a-string".into(),
    }
}

async fn run(_state: &State, ctx: &mut Ctx) -> Step<Reply> {
    let now = auth::now();
    let method = ctx.method.as_str().to_ascii_uppercase();
    let visitor = step!(Visitor::read(ctx));
    let parsed = if method == "POST" { step!(input(ctx)) } else { None };
    if method == "POST" && parsed.as_ref().is_some_and(|p| text(p, "action") == "verify") {
        if visitor.session.as_ref().is_some_and(|s| s.guest_until == 0) && visitor.has_admin_key {
            return Step::Php; // accountProLookup: PHP's cache, then GoTrue
        }
    }
    let qr = Qr { secret: visitor.secret.key_bytes(), host: &visitor.host };

    step!(pa::bootstrap_status(ctx));
    if !auth::origin_allowed(ctx) && (method == "POST" || pa::server_var(ctx, "HTTP_ORIGIN").is_some()) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    if !pa::server_var(ctx, "HTTP_X_REQUESTED_WITH").unwrap_or_default().eq_ignore_ascii_case("XMLHttpRequest") {
        return fail(ctx, "Same-origin request required.", 403);
    }
    let session = visitor.session.clone();

    if method == "GET" {
        if ctx.get("action").as_deref() != Some("issue") {
            return fail(ctx, "Acción no válida.", 400);
        }
        let Some(session) = session else { return fail_reason(ctx, "signin_required", "Inicia sesión para ver el QR de tu cuenta.", 401) };
        if session.guest_until > 0 {
            return fail_reason(ctx, "guest", "Las cuentas de invitado no tienen QR de cuenta.", 403);
        }
        if !step!(limit(ctx, "account-qr-issue", 90, 600, Some(&session.uid))) {
            return fail(ctx, "Demasiados intentos. Espera un momento.", 429);
        }
        let public_origin = std::env::var("HASHCOD_PUBLIC_ORIGIN").ok();
        let host_header = pa::server_var(ctx, "HTTP_HOST").unwrap_or_default();
        let origin = account_qr::origin(public_origin.as_deref(), &host_header);
        let Some(issued) = qr.issue(&session.uid, now, &origin) else { return unavailable(ctx) };
        return aqr(ctx, ok_plus(issued), 200);
    }
    if method != "POST" {
        return fail(ctx, "Método no permitido.", 405);
    }
    if pa::content_length(ctx) > 2048 {
        return fail(ctx, "Solicitud demasiado grande.", 413);
    }
    let Some(input) = parsed else { return fail(ctx, "Solicitud no válida.", 400) };
    let action = text(&input, "action");

    if action == "open" {
        if !step!(limit(ctx, "account-qr-open", 30, 60, None)) {
            return fail(ctx, "Demasiados intentos. Espera un momento.", 429);
        }
        return match qr.scan(&text(&input, "token"), now) {
            None => fail_reason(ctx, "invalid", "Este QR no es de Hashcod Codespace o está dañado.", 400),
            Some(Err(())) => fail_reason(ctx, "expired", "Este QR caducó: cambia cada 2 minutos. Escanea el que se ve ahora.", 410),
            Some(Ok(scan)) => aqr(ctx, ok_plus(scan), 200),
        };
    }
    if action == "verify" {
        if !step!(limit(ctx, "account-qr-verify", 20, 60, None)) {
            return fail(ctx, "Demasiados intentos. Espera un momento.", 429);
        }
        let ticket = match qr.ticket(&text(&input, "ticket"), now) {
            None => return fail_reason(ctx, "invalid", "La validación no es válida. Vuelve a escanear el QR.", 400),
            Some(Err(())) => return fail_reason(ctx, "expired", "Pasaron más de 10 minutos desde el escaneo. Vuelve a escanear el QR.", 410),
            Some(Ok(t)) => t,
        };
        let Some(session) = session else { return fail_reason(ctx, "signin_required", "Inicia sesión con tu xu.dni para validar.", 401) };
        if ticket.uid != session.uid {
            return fail_reason(ctx, "other_account", "Este QR pertenece a otra cuenta. Inicia sesión con el xu.dni de la cuenta que muestra el QR.", 403);
        }
        let guest = session.guest_until > 0;
        // accountProLookup without a service key: verified, no grant (with one, handed to PHP above).
        let kind = if guest { "guest" } else { "trial" };
        let payload = json!({
            "ok": true, "valid": false, "type": kind, "proUntil": null, "dni": account_qr::mask(&session.email),
            "code": qr.code(&session.uid, i64::from(ticket.w)), "checkedAt": now,
        });
        return aqr(ctx, payload, 200);
    }
    fail(ctx, "Acción no válida.", 400)
}

/// The `catch (Throwable)` answer.
fn unavailable(ctx: &mut Ctx) -> Step<Reply> {
    fail(ctx, "La validación no está disponible ahora. Intenta de nuevo.", 503)
}

#[cfg(test)]
mod tests;
