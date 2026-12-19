//! `/api/twindesk` (GET/POST: issue, status, claim, signal, signal-poll), moved from `twindesk-api.php`: pairing a phone
//! with the signed-in account and relaying the WebRTC handshake between them (core/twindesk.rs).
//!
//! router.php dispatches it after the ML-DSA permit check, with no platform period (the phone has no Hashcod cookies);
//! the controller runs `securityBootstrap('api')` itself. `signal-poll` answers at once with what is queued, as PHP
//! does: nothing is held open. With the shared Redis store configured the records live there, so the route is PHP's.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::twindesk;
use crate::core::{auth, hcs, phpjson, platform_access, security, Ctx, Reply, Step};
use crate::{step, State};

const PATH: &str = "/api/twindesk";

pub fn route_for(path: &str) -> Option<Route> {
    (path == PATH).then_some(Route { handler: handle, max_body: hcs::MAX_BODY })
}

fn handle<'a>(_state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move { serve(ctx) })
}

fn reply(ctx: &mut Ctx, payload: &Value, status: u16) -> Step<Reply> {
    Step::Go(hcs::json_reply(std::mem::take(&mut ctx.out), payload, status))
}

fn fail(ctx: &mut Ctx, error: &str, status: u16) -> Step<Reply> {
    reply(ctx, &json!({"ok": false, "error": error}), status)
}

/// A query parameter in PHP's array syntax (`a[]=…`): `$_GET` would hold an array, which is not reproduced.
pub(crate) fn query_has_array(ctx: &Ctx) -> bool {
    ctx.query.split('&').any(|p| crate::core::url_decode(p.split('=').next().unwrap_or("")).contains('['))
}

/// `twindeskValidCode($code)`.
fn valid_code(code: &str) -> bool {
    !code.is_empty() && code.len() <= 64
}

fn strval(v: Option<&Value>) -> Option<String> {
    phpjson::strval(v).ok()
}

fn lib<T>(r: twindesk::R<T>) -> Step<T> {
    match r {
        Ok(v) => Step::Go(v),
        Err(twindesk::Php) => Step::Php,
    }
}

pub(crate) fn serve(ctx: &mut Ctx) -> Step<Reply> {
    let method = ctx.method.as_str().to_ascii_uppercase();
    if method != "GET" && method != "POST" {
        return fail(ctx, "Method not allowed.", 405);
    }
    // What only PHP can answer, decided before securityBootstrap counts the request.
    if security::shared_state_configured() || query_has_array(ctx) {
        return Step::Php;
    }
    let app = ctx.env.app_dir.clone();
    let early_body = if method == "POST" {
        match hcs::body(ctx) {
            Step::Go(v) => Some(v),
            Step::Halt(_) => None,
            Step::Php => return Step::Php,
        }
    } else {
        None
    };
    {
        let empty = json!([]);
        let body = early_body.as_ref().unwrap_or(&empty);
        let action = if method == "GET" { ctx.get("action").unwrap_or_default() } else { body.get("action").and_then(Value::as_str).unwrap_or("").to_string() };
        let from_body = |k: &str| if method == "POST" { strval(phpjson::get(body, k)) } else { Some(ctx.get(k).unwrap_or_default()) };
        let code = match action.as_str() {
            "issue" => {
                step!(platform_access::host(ctx));
                None
            }
            "status" => Some(ctx.get("code").unwrap_or_default()),
            "claim" => match strval(phpjson::get(body, "code")) {
                Some(c) => Some(c),
                None => return Step::Php,
            },
            "signal" | "signal-poll" => {
                if from_body("deviceToken").is_none() {
                    return Step::Php;
                }
                match from_body("code") {
                    Some(c) => Some(c),
                    None => return Step::Php,
                }
            }
            _ => None,
        };
        if let Some(code) = code.filter(|c| valid_code(c)) {
            if !twindesk::readable(&app, &code) {
                return Step::Php;
            }
        }
    }

    step!(security::bootstrap(ctx, "api"));
    let body = if method == "POST" { step!(hcs::body(ctx)) } else { json!([]) };
    let action = if method == "GET" {
        ctx.get("action").unwrap_or_default()
    } else {
        body.get("action").and_then(Value::as_str).map(String::from).unwrap_or_default()
    };

    if action == "issue" || action == "status" {
        let Some(session) = step!(auth::auth_session(ctx)) else { return fail(ctx, "Inicia sesión para conectar un teléfono.", 401) };
        let uid = session.uid.clone();
        if action == "issue" {
            let rate = step!(security::rate_allow_sliding(ctx, "twindesk-issue", 120, 600, Some(&uid)));
            if !rate.allowed {
                return fail(ctx, "Demasiados intentos. Espera unos minutos.", 429);
            }
            let origin = format!("{}://{}", auth::scheme(ctx), step!(platform_access::host(ctx)));
            let mut out = serde_json::Map::new();
            out.insert("ok".into(), Value::Bool(true));
            if let Value::Object(m) = twindesk::issue(&app, &uid, &origin) {
                out.extend(m);
            }
            return reply(ctx, &Value::Object(out), 200);
        }
        let code = ctx.get("code").unwrap_or_default();
        if !valid_code(&code) {
            return fail(ctx, "Código inválido.", 400);
        }
        let st = step!(lib(twindesk::status(&app, &code, &uid)));
        return reply(ctx, &json!({"ok": true, "status": st}), 200);
    }

    if action == "claim" {
        if method != "POST" {
            return fail(ctx, "Method not allowed.", 405);
        }
        let Some(code) = strval(phpjson::get(&body, "code")) else { return Step::Php };
        if !valid_code(&code) {
            return fail(ctx, "Código inválido.", 400);
        }
        let rate = step!(security::rate_allow_sliding(ctx, "twindesk-claim", 30, 600, Some(&code)));
        if !rate.allowed {
            return fail(ctx, "Demasiados intentos. Espera unos minutos.", 429);
        }
        let name = match phpjson::get(&body, "deviceName") {
            Some(Value::String(s)) => s.clone(),
            _ => "Teléfono".to_string(),
        };
        return match step!(lib(twindesk::claim(&app, &code, &name))) {
            Ok(token) => reply(ctx, &json!({"ok": true, "deviceToken": token, "iceServers": [{"urls": ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"]}]}), 200),
            Err(e) => {
                let msg = match e {
                    "not_found" => "Ese código no existe o ya venció.",
                    "already_claimed" => "Ese código ya fue usado por otro teléfono.",
                    "storage" => "No se pudo completar la conexión. Intenta de nuevo.",
                    _ => "No se pudo conectar.",
                };
                fail(ctx, msg, 400)
            }
        };
    }

    if action == "signal" || action == "signal-poll" {
        let param = |ctx: &Ctx, k: &str| if method == "POST" { strval(phpjson::get(&body, k)) } else { Some(ctx.get(k).unwrap_or_default()) };
        let Some(code) = param(ctx, "code") else { return Step::Php };
        if !valid_code(&code) {
            return fail(ctx, "Código inválido.", 400);
        }
        let Some(device_token) = param(ctx, "deviceToken") else { return Step::Php };
        let (from, listen, rate_key) = if !device_token.is_empty() {
            // the phone: the device token claim() returned is its only credential
            if !step!(lib(twindesk::device_token_valid(&app, &code, &device_token))) {
                return fail(ctx, "Sesión no reconocida.", 403);
            }
            ("phone", "browser", code.clone())
        } else {
            let Some(session) = step!(auth::auth_session(ctx)) else { return fail(ctx, "Inicia sesión para conectar un teléfono.", 401) };
            let uid = session.uid.clone();
            if step!(lib(twindesk::status(&app, &code, &uid))) != "connected" {
                return fail(ctx, "Ese código no está conectado.", 400);
            }
            ("browser", "phone", uid)
        };
        let rate = step!(security::rate_allow_sliding(ctx, "twindesk-signal", 300, 60, Some(&rate_key)));
        if !rate.allowed {
            return fail(ctx, "Demasiadas solicitudes.", 429);
        }
        step!(lib(twindesk::touch(&app, &code)));
        if action == "signal" {
            let Some(message) = phpjson::get(&body, "message").filter(|m| phpjson::is_array(m)).cloned() else { return fail(ctx, "Mensaje inválido.", 400) };
            return match step!(lib(twindesk::push(&app, &code, from, &message))) {
                Some(seq) => reply(ctx, &json!({"ok": true, "seq": seq}), 200),
                None => fail(ctx, "No se pudo enviar.", 503),
            };
        }
        let since = hcs::int_of_str(&ctx.get("since").unwrap_or_default());
        let items = step!(lib(twindesk::poll(&app, &code, listen, since)));
        return reply(ctx, &json!({"ok": true, "items": items}), 200);
    }

    fail(ctx, "Acción no válida.", 400)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::b2_harness::{app, both, in_child, session, HOST};
    use crate::core::twindesk::{pair_file, signal_file};

    const UID: &str = "0123abcd-0123-4567-89ab-0123456789ab";
    const SUBS: &[&str] = &["security/twindesk-pairing", "security/twindesk-signal"];

    fn seed_pair(app: &crate::core::b2_harness::App, code: &str, uid: &str, status: &str, token: Option<&str>) {
        let path = pair_file(&app.app, code);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut rec = json!({"uid": uid, "status": status, "created_at": auth::now(), "_stored_at": auth::now(), "_ttl": 1200});
        if let Some(t) = token {
            rec["device_token_hash"] = json!(crate::core::gitdock::sha256_hex(t.as_bytes()));
            rec["device_name"] = json!("Teléfono");
        }
        std::fs::write(path, phpjson::encode(&rec, phpjson::SLASHES)).unwrap();
    }

    #[test]
    #[ignore]
    fn b2parity_twindesk() {
        if !in_child() {
            return;
        }
        let app = app();
        for router in ["__b2.php", "router.php"] {
            let php = app.serve(router);
            let ip = if router == "router.php" { "10.2.0.2" } else { "10.2.0.1" };
            let cookie = session(UID, 0);
            let other = session("0123abcd-0123-4567-89ab-0123456789ff", 0);
            let anon = [("Host", HOST), ("X-Forwarded-For", ip)];
            let signed = [("Host", HOST), ("X-Forwarded-For", ip), ("Cookie", cookie.as_str())];
            let stranger = [("Host", HOST), ("X-Forwarded-For", ip), ("Cookie", other.as_str())];
            let l = |s: &str| format!("{router}: {s}");
            let run = |label: &str, method: &str, target: &str, headers: &[(&str, &str)], body: &[u8], names: bool| {
                both(&app, &php, SUBS, names, &l(label), method, target, headers, body, serve)
            };
            for s in SUBS {
                app.clear(s);
            }
            run("PUT", "PUT", "/api/twindesk", &anon, b"", false);
            run("no action", "GET", "/api/twindesk", &anon, b"", false);
            run("status signed out", "GET", "/api/twindesk?action=status&code=x", &anon, b"", false);
            let issued = run("issue", "GET", "/api/twindesk?action=issue", &signed, b"", true);
            assert!(issued.text().contains("\"pairUrl\":\"http://example.test/twindesk/pair/"), "{}", issued.text());
            for s in SUBS {
                app.clear(s);
            }
            seed_pair(&app, "CODE123", UID, "pending", None);
            run("status pending", "GET", "/api/twindesk?action=status&code=CODE123", &signed, b"", false);
            run("status by POST", "POST", "/api/twindesk?code=CODE123", &signed, br#"{"action":"status"}"#, false);
            run("status empty code", "GET", "/api/twindesk?action=status&code=", &signed, b"", false);
            run("status other account", "GET", "/api/twindesk?action=status&code=CODE123", &stranger, b"", false);
            run("claim by GET", "GET", "/api/twindesk?action=claim&code=CODE123", &anon, b"", false);
            run("claim unknown", "POST", "/api/twindesk", &anon, br#"{"action":"claim","code":"nope"}"#, false);
            run("claim long code", "POST", "/api/twindesk", &anon, format!(r#"{{"action":"claim","code":"{}"}}"#, "c".repeat(65)).as_bytes(), false);
            run("claim", "POST", "/api/twindesk", &anon, r#"{"action":"claim","code":"CODE123","deviceName":"  Pixel ñ/8  "}"#.as_bytes(), false);
            run("claim again", "POST", "/api/twindesk", &anon, br#"{"action":"claim","code":"CODE123"}"#, false);
            seed_pair(&app, "CODE123", UID, "connected", Some("devtok"));
            run("browser signal", "POST", "/api/twindesk", &signed, r#"{"action":"signal","code":"CODE123","message":{"type":"offer","sdp":"v=0 a/b ñ","n":1.5,"l":[1,{"0":2}],"e":{}}}"#.as_bytes(), false);
            run("browser signal 2", "POST", "/api/twindesk", &signed, br#"{"action":"signal","code":"CODE123","message":[1,2]}"#, false);
            run("phone signal", "POST", "/api/twindesk", &anon, br#"{"action":"signal","code":"CODE123","deviceToken":"devtok","message":{"type":"answer","big":12345678901234567890,"z":-0}}"#, false);
            run("phone bad token", "POST", "/api/twindesk", &anon, br#"{"action":"signal","code":"CODE123","deviceToken":"nope","message":{}}"#, false);
            run("phone bad message", "POST", "/api/twindesk", &anon, br#"{"action":"signal","code":"CODE123","deviceToken":"devtok","message":"x"}"#, false);
            run("phone poll", "GET", "/api/twindesk?action=signal-poll&code=CODE123&deviceToken=devtok&since=0", &anon, b"", false);
            run("browser poll", "GET", "/api/twindesk?action=signal-poll&code=CODE123&since=0", &signed, b"", false);
            run("browser poll since", "GET", "/api/twindesk?action=signal-poll&code=CODE123&since=1abc", &signed, b"", false);
            run("browser signal by GET", "GET", "/api/twindesk?action=signal&code=CODE123", &signed, b"", false);
            run("browser not connected", "POST", "/api/twindesk", &stranger, br#"{"action":"signal","code":"CODE123","message":{}}"#, false);
            run("browser signed out", "POST", "/api/twindesk", &anon, br#"{"action":"signal-poll","code":"CODE123"}"#, false);
            run("bad json", "POST", "/api/twindesk", &anon, b"{", false);
            run("empty body", "POST", "/api/twindesk", &anon, b"", false);
            run("scalar json", "POST", "/api/twindesk", &anon, b"5", false);
            // an expired record is removed on read, on both sides
            let path = pair_file(&app.app, "CODE123");
            std::fs::write(&path, r#"{"uid":"x","_stored_at":1,"_ttl":5}"#).unwrap();
            run("expired", "GET", "/api/twindesk?action=status&code=CODE123", &signed, b"", false);
            assert!(!path.exists());
            let queue = signal_file(&app.app, "CODE123", "phone");
            assert!(queue.exists());
            drop(php);
        }
        // An array in the query and a float code stay in PHP.
        assert!(app.rust("GET", "/api/twindesk?action[]=status", &[("Host", HOST)], b"", serve).is_none());
        assert!(app.rust("POST", "/api/twindesk", &[("Host", HOST)], br#"{"action":"claim","code":1.5}"#, serve).is_none());
        // Rate limit: 30 claims of one code in 10 minutes.
        let php = app.serve("__b2.php");
        let anon = [("Host", HOST), ("X-Forwarded-For", "10.2.0.3")];
        let mut limited = false;
        for n in 0..35 {
            let body = br#"{"action":"claim","code":"RATE"}"#;
            let p = php.req("POST", "/api/twindesk", &anon, body);
            let r = app.rust("POST", "/api/twindesk", &anon, body, serve).unwrap();
            assert_eq!(p.status, r.status, "request {n}: {}", p.text());
            if p.status == 429 {
                crate::core::b2_harness::assert_same("rate limited", &p, &r, crate::core::b2_harness::mask);
                limited = true;
                break;
            }
        }
        assert!(limited);
    }
}
