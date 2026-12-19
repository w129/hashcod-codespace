//! The minired factory's public API, moved from `minired-api.php` / `minired-client-auth.php`: `/api/minired/status`,
//! `/api/minired/package` (and `/api/desplegar`), `/api/minired/connection`, `/api/minired/feedback`, `/api/predecir-rol`
//! (and `/api/v1/predict`), `/api/exportar-yaml-aprendido`. router.php answers them right after the sibling-origin check.
//!
//! Rust answers every refusal PHP gives before the private minired runtime is called: the security bootstrap (in the
//! status bucket), the method, the per-IP and per-account rate limits, the origin, the client token (a sealed
//! `minired-client-v1` capability) or the session with its policy and period guards, the body (size, type, JSON) and
//! the validation of skills, roles, cursors and factory codes.
//!
//! `Step::Php`, decided by a dry run before anything is counted: a request that would reach the private runtime
//! (`https://127.0.0.1:8098`, a pinned self-signed certificate) or the factory gate (`hinGateVerifyCode`, keyed by the
//! platform's ML-DSA-87 secret key); the package upload (multipart); text whose Unicode categories PHP's `\p{C}` decides
//! (non-ASCII); whatever the session, consent or period checks leave to PHP.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::platform_access as pa;
use crate::core::{auth, gates, phpjson, router_steps, security, Ctx, Reply, Step};
use crate::State;

const KIND: &str = "minired-client-v1";
const SCOPE: &str = "minired";
const TTL: i64 = 900;

/// `miniredRoute($path)`: method and operation.
fn route(path: &str) -> Option<(&'static str, &'static str)> {
    Some(match path {
        "/api/minired/status" => ("GET", "status"),
        "/api/minired/package" | "/api/desplegar" => ("POST", "package"),
        "/api/predecir-rol" | "/api/v1/predict" => ("POST", "predict"),
        "/api/minired/feedback" => ("POST", "feedback"),
        "/api/exportar-yaml-aprendido" => ("GET", "export"),
        "/api/minired/connection" => ("POST", "connection"),
        _ => return None,
    })
}

pub fn route_for(path: &str) -> Option<Route> {
    route(path).map(|_| Route { handler: handle, max_body: 2 * 1024 * 1024 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let path = gates::sync_path(&ctx.path);
        let (method, op) = route(&path).expect("registered");
        if op == "package" && ctx.method.as_str().eq_ignore_ascii_case("POST") {
            return Step::Php; // multipart upload ($_FILES)
        }
        let mut probe = pa::probe_copy(ctx);
        match flow(state, &mut probe, method, op, true).await {
            Step::Php => return Step::Php,
            Step::Go(_) | Step::Halt(_) => {}
        }
        flow(state, ctx, method, op, false).await
    })
}

/// A public error (`MiniredPublicError`), emitted by `miniredEmit` on top of the headers sent so far.
fn fail(ctx: &mut Ctx, status: u16, code: &str, message: &str) -> Step<Reply> {
    emit(ctx, status, &json!({"ok": false, "code": code, "error": message}))
}

fn emit(ctx: &mut Ctx, status: u16, data: &Value) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store");
    r.body = phpjson::encode(data, phpjson::UNICODE_SLASHES);
    Step::Go(r)
}

/// `miniredUid($value)`.
fn uid_ok(v: &str) -> bool {
    let b = v.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { *c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(c) })
}

/// `miniredExpectedOrigin($_SERVER)`.
fn expected_origin(ctx: &Ctx) -> Option<String> {
    let host = pa::server_var(ctx, "HTTP_HOST").unwrap_or_default().to_ascii_lowercase();
    let port_ok = |rest: &str| rest.is_empty() || rest.strip_prefix(':').is_some_and(|p| (1..=5).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()));
    let ok = if let Some(after) = host.strip_prefix('[') {
        match after.find(']') {
            Some(j) => {
                let inner = &after[..j];
                !inner.is_empty() && inner.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b':') && port_ok(&after[j + 1..])
            }
            None => false,
        }
    } else {
        let (name, rest) = match host.find(':') {
            Some(i) => (&host[..i], &host[i..]),
            None => (host.as_str(), ""),
        };
        let b = name.as_bytes();
        !b.is_empty()
            && b[0].is_ascii_alphanumeric()
            && b[b.len() - 1].is_ascii_alphanumeric()
            && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'.' || *c == b'-')
            && port_ok(rest)
    };
    if !ok {
        return None;
    }
    let loopback = matches!(ctx.remote_addr.to_string().as_str(), "127.0.0.1" | "::1");
    let https = loopback
        && (pa::server_var(ctx, "HTTP_X_L8_RAILWAY_PROTO").unwrap_or_default().to_ascii_lowercase() == "https"
            || pa::server_var(ctx, "HTTP_X_FORWARDED_PROTO").unwrap_or_default().to_ascii_lowercase() == "https");
    Some(format!("{}{host}", if https { "https://" } else { "http://" }))
}

/// `miniredBearerHeader($_SERVER)`: `Ok(None)` no header, `Err(())` an invalid one.
fn bearer(ctx: &Ctx) -> Result<Option<String>, ()> {
    let Some(h) = pa::server_var(ctx, "HTTP_AUTHORIZATION") else { return Ok(None) };
    let Some(token) = h.strip_prefix("Bearer ").filter(|_| h.len() <= 8192) else { return Err(()) };
    let part = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    match token.split_once('.') {
        Some((a, b)) if part(a) && part(b) => Ok(Some(token.to_string())),
        _ => Err(()),
    }
}

/// `miniredOriginAllowed($_SERVER, $origin, $bearer, $mutation)`.
fn origin_allowed(ctx: &Ctx, origin: &str, has_bearer: bool, mutation: bool) -> bool {
    let supplied = pa::server_var(ctx, "HTTP_ORIGIN");
    let site = pa::server_var(ctx, "HTTP_SEC_FETCH_SITE").unwrap_or_default().to_ascii_lowercase();
    if supplied.as_deref().is_some_and(|s| s != origin) {
        return false;
    }
    if !mutation {
        return true;
    }
    if !site.is_empty() && site != "same-origin" && site != "none" {
        return false;
    }
    if supplied.is_some() {
        return true;
    }
    has_bearer || site == "same-origin"
}

/// `hashcodAuthStillValid` for a client token: true without the login flag or without a service key; otherwise PHP
/// asks the account service (`None`).
fn still_valid(ctx: &Ctx) -> Option<bool> {
    if auth::auth_required(&ctx.env) {
        for name in ["HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"] {
            match ctx.env.secret(name) {
                Err(_) => return None,
                Ok(v) if !router_steps::php_trim(&v).is_empty() => return None,
                Ok(_) => {}
            }
        }
    }
    Some(true)
}

fn int_of(v: Option<&Value>) -> Option<i64> {
    v.filter(|x| x.is_i64()).and_then(Value::as_i64)
}

/// `miniredValidateClientClaims(...)`: the account's uid, or `None`.
fn validate_claims(data: &Value, host: &str, origin: &str, now: i64) -> Option<String> {
    let s = |k: &str| data.get(k).and_then(Value::as_str);
    if s("kind") != Some(KIND) || s("scope") != Some(SCOPE) || s("host") != Some(host) || s("origin") != Some(origin) || s("policy") != Some(gates::POLICY_CONSENT_VERSION) {
        return None;
    }
    let uid = s("uid").filter(|u| uid_ok(u))?;
    let mut v = std::collections::HashMap::new();
    for k in ["iat", "exp", "auth_exp", "period_until", "tools_until", "ca", "ep"] {
        let n = int_of(data.get(k)).filter(|n| *n >= 0)?;
        v.insert(k, n);
    }
    let (iat, exp) = (v["iat"], v["exp"]);
    if iat > now || iat < now - TTL || exp <= now || exp <= iat || exp > iat + TTL || exp > v["auth_exp"].min(v["period_until"]).min(v["tools_until"]) || v["tools_until"] > v["period_until"] || v["ca"] > iat {
        return None;
    }
    Some(uid.to_string())
}

/// `miniredText($value, $characters)`: `Err(())` where the text holds non-ASCII characters (PHP's `\p{C}` decides).
fn text_ok(v: Option<&Value>, chars: usize) -> Result<bool, ()> {
    let Some(Value::String(s)) = v else { return Ok(false) };
    if router_steps::php_trim(s).is_empty() || s.len() > chars * 4 {
        return Ok(false);
    }
    if !s.is_ascii() {
        return Err(());
    }
    if s.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Ok(false);
    }
    Ok(router_steps::php_trim(s).len() <= chars)
}

/// `array_is_list($v)` for a decoded PHP array.
fn is_list(v: &Value) -> bool {
    match v {
        Value::Array(_) => true,
        Value::Object(m) => m.keys().enumerate().all(|(i, k)| *k == i.to_string()),
        _ => false,
    }
}

/// `miniredSkills($input)`: `Ok(())` when valid (the runtime would be called next), `Err(Some(reply))` a refusal,
/// `Err(None)` where only PHP can tell.
fn skills_ok(input: Option<&Value>) -> Result<(), Option<(u16, &'static str, &'static str)>> {
    const BAD: (u16, &str, &str) = (422, "invalid_skills", "Envía una lista de entre 1 y 4096 skills.");
    const BAD_ITEM: (u16, &str, &str) = (422, "invalid_skills", "Cada skill debe ser texto válido de hasta 160 caracteres.");
    let Some(list) = input.filter(|v| is_list(v)) else { return Err(Some(BAD)) };
    let n = phpjson::count(list);
    if !(1..=4096).contains(&n) {
        return Err(Some(BAD));
    }
    for item in phpjson::values(list) {
        match text_ok(Some(item), 160) {
            Ok(true) => {}
            Ok(false) => return Err(Some(BAD_ITEM)),
            Err(()) => return Err(None),
        }
    }
    // The size check that follows (256 KiB of JSON) and the runtime call are both PHP's from here.
    Err(None)
}

/// `miniredInteger($value, $min, $max)` for a query value.
fn integer(v: Option<&str>, min: i64, max: i64, default: i64) -> Option<i64> {
    let Some(s) = v else { return (default >= min && default <= max).then_some(default) };
    let ok = s == "0" || (!s.is_empty() && s.len() <= 18 && s.as_bytes()[0] != b'0' && s.bytes().all(|b| b.is_ascii_digit()));
    if !ok {
        return None;
    }
    s.parse::<i64>().ok().filter(|n| *n >= min && *n <= max)
}

/// The whole controller. `dry`: no bootstrap, no rate limit counted, `Php` as soon as PHP would call the runtime.
async fn flow(state: &State, ctx: &mut Ctx, method: &str, op: &str, dry: bool) -> Step<Reply> {
    if !dry {
        crate::step!(pa::bootstrap_status(ctx));
    }
    ctx.out.remove_header("Access-Control-Allow-Origin");
    ctx.out.remove_header("Access-Control-Allow-Credentials");
    let req_method = ctx.method.as_str().to_ascii_uppercase();
    if req_method != method {
        ctx.out.header("Allow", method);
        return fail(ctx, 405, "method_not_allowed", "Método no permitido.");
    }
    let heavy = op == "package";
    if !dry {
        let ip = crate::step!(security::client_ip(ctx));
        let rate = crate::step!(security::rate_allow_sliding(ctx, &format!("minired_ip_{op}"), if heavy { 10 } else { 120 }, 60, Some(&ip)));
        if !rate.allowed {
            return fail(ctx, 429, "rate_limited", "Demasiadas solicitudes. Espera un minuto.");
        }
    }
    let Some(origin) = expected_origin(ctx) else { return fail(ctx, 403, "origin_rejected", "El origen de la solicitud no es válido.") };
    let token = match bearer(ctx) {
        Ok(t) => t,
        Err(()) => return fail(ctx, 401, "invalid_client_token", "El token de conexión no es válido."),
    };
    if !origin_allowed(ctx, &origin, token.is_some(), req_method != "GET") {
        return fail(ctx, 403, "origin_rejected", "La solicitud debe proceder de esta plataforma.");
    }
    let host = crate::step!(pa::host(ctx));
    let (uid, cookie) = if let Some(token) = &token {
        let data = crate::step!(auth::open_signed(&ctx.env, token));
        let uid = data.as_ref().and_then(|d| validate_claims(d, &host, &origin, auth::now()));
        let uid = match uid {
            Some(u) => match still_valid(ctx) {
                Some(true) => Some(u),
                Some(false) => None,
                None => return Step::Php,
            },
            None => None,
        };
        match uid {
            Some(u) => (u, false),
            None => return fail(ctx, 401, "invalid_client_token", "La conexión ha caducado. Conecta de nuevo el software desde la fábrica."),
        }
    } else {
        let Some(session) = crate::step!(auth::auth_session(ctx)) else {
            return fail(ctx, 401, "authentication_required", "Inicia sesión para utilizar la fábrica de miniredes.");
        };
        crate::step!(gates::policy_consent_guard(ctx));
        crate::step!(gates::platform_period_guard(state, ctx, true, !dry).await);
        (session.uid, true)
    };
    if !dry {
        let rate = crate::step!(security::rate_allow_sliding(ctx, &format!("minired_owner_{op}"), if heavy { 8 } else { 100 }, 60, Some(&format!("owner:{uid}"))));
        if !rate.allowed {
            return fail(ctx, 429, "rate_limited", "Demasiadas solicitudes para esta cuenta. Espera un minuto.");
        }
    }
    let max: i64 = if heavy { 10 * 1024 * 1024 } else { 2 * 1024 * 1024 };
    let length = ctx.header("content-length").unwrap_or_else(|| "0".into());
    if integer(Some(&length), 0, max, 0).is_none() {
        return fail(ctx, 413, "body_too_large", "La solicitud supera el tamaño permitido.");
    }
    if heavy {
        return Step::Php;
    }
    let mut body = json!({});
    if req_method == "POST" {
        let ctype = ctx.header("content-type").unwrap_or_default();
        let lower = ctype.to_ascii_lowercase();
        let json_type = lower.strip_prefix("application/json").is_some_and(|rest| rest.is_empty() || rest.trim_start_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']).starts_with(';'));
        if !json_type {
            return fail(ctx, 415, "json_required", "Envía un objeto application/json.");
        }
        if ctx.body.len() as i64 > max {
            return fail(ctx, 413, "body_too_large", "La solicitud supera el tamaño permitido.");
        }
        let decoded = match phpjson::decode(&ctx.body) {
            Ok(v) => v,
            Err(_) => return Step::Php,
        };
        let raw_is_object = serde_json::from_slice::<Value>(&ctx.body).is_ok_and(|v| v.is_object());
        match decoded {
            Some(v) if raw_is_object => body = v,
            _ => return fail(ctx, 400, "invalid_json", "Envía un objeto JSON válido."),
        }
    }
    // miniredHandle()
    if !uid_ok(&uid) {
        return fail(ctx, 401, "authentication_required", "Inicia sesión o conecta tu software local.");
    }
    if op == "connection" && !cookie {
        return fail(ctx, 403, "cookie_session_required", "Conecta el software desde una sesión de la plataforma.");
    }
    if is_list(&body) && phpjson::count(&body) > 0 {
        return fail(ctx, 400, "invalid_json", "Envía un objeto JSON válido.");
    }
    if op == "connection" {
        let code = phpjson::get(&body, "factory_code").cloned().unwrap_or(json!(""));
        let format = code.as_str().is_some_and(|c| c.len() == 8 && c.bytes().all(|b| b.is_ascii_hexdigit()));
        if !format {
            return fail(ctx, 403, "factory_code_required", "Introduce el código vigente de la fábrica.");
        }
        return Step::Php; // the factory gate (ML-DSA-87 key), then the sealed capability
    }
    match op {
        "predict" => {
            let a = phpjson::get(&body, "skills_usuario");
            let b = phpjson::get(&body, "skills");
            if let (Some(x), Some(y)) = (a, b) {
                // `!==` on PHP arrays: same pairs in the same order with identical types.
                if phpjson::encode(x, phpjson::UNICODE_SLASHES) != phpjson::encode(y, phpjson::UNICODE_SLASHES) {
                    return fail(ctx, 422, "ambiguous_skills", "Envía una única lista de skills.");
                }
            }
            match skills_ok(a.or(b)) {
                Err(Some((s, c, m))) => fail(ctx, s, c, m),
                _ => Step::Php,
            }
        }
        "feedback" => {
            match text_ok(phpjson::get(&body, "rol_correcto"), 200) {
                Ok(true) => {}
                Ok(false) => return fail(ctx, 422, "invalid_role", "Introduce un rol válido de hasta 200 caracteres."),
                Err(()) => return Step::Php,
            }
            let has_prediction = matches!(&body, Value::Object(m) if m.contains_key("prediction_id"));
            if has_prediction {
                let ok = phpjson::get(&body, "prediction_id")
                    .and_then(Value::as_str)
                    .is_some_and(|p| (1..=128).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'));
                if !ok {
                    return fail(ctx, 422, "invalid_prediction", "La predicción no es válida.");
                }
                return Step::Php;
            }
            match skills_ok(phpjson::get(&body, "skills_usuario").or(phpjson::get(&body, "skills"))) {
                Err(Some((s, c, m))) => fail(ctx, s, c, m),
                _ => Step::Php,
            }
        }
        "export" => {
            // $_GET values given as arrays are not reproduced.
            if ctx.query.split('&').any(|p| crate::core::url_decode(p.split('=').next().unwrap_or("")).contains('[')) {
                return Step::Php;
            }
            let after = integer(ctx.get("after").as_deref(), 0, i64::MAX, 0);
            let limit = integer(ctx.get("limit").as_deref(), 1, 500, 100);
            if after.is_none() || limit.is_none() {
                return fail(ctx, 422, "invalid_cursor", "Usa after entero no negativo y limit entre 1 y 500.");
            }
            Step::Php
        }
        _ => Step::Php, // status: the runtime
    }
}

#[cfg(test)]
mod parity {
    use serde_json::json;

    use super::super::e2_harness::{app, assert_same, both, in_child, mask, period_cookies, rust, seal, session, HOST};

    const UID: &str = "0123abcd-0123-4567-89ab-0123456789ab";

    fn token(origin: &str, iat_shift: i64) -> String {
        let now = crate::core::auth::now() + iat_shift;
        seal(json!({"kind": "minired-client-v1", "scope": "minired", "host": HOST, "origin": origin, "uid": UID, "iat": now, "exp": now + 600,
            "auth_exp": now + 3600, "period_until": now + 3600, "tools_until": now + 3600, "ca": 0, "ep": 0, "policy": crate::core::gates::POLICY_CONSENT_VERSION}))
    }

    #[test]
    #[ignore]
    fn e2parity_minired() {
        if !in_child() {
            return;
        }
        let app = app();
        let php = app.serve("router.php");
        let ip = "10.5.0.1";
        let good = format!("Bearer {}", token("http://example.test", 0));
        let stale = format!("Bearer {}", token("http://example.test", -2000));
        let other = format!("Bearer {}", token("http://other.test", 0));
        let cookie = format!("{}; {}", period_cookies(true), session(UID, 0));
        let free = format!("{}; {}", period_cookies(false), session(UID, 0));
        let base = |extra: &[(&'static str, &str)]| -> Vec<(String, String)> {
            let mut v = vec![("Host".to_string(), HOST.to_string()), ("X-Forwarded-For".to_string(), ip.to_string())];
            v.extend(extra.iter().map(|(a, b)| (a.to_string(), b.to_string())));
            v
        };
        let run = |label: &str, method: &str, target: &str, h: Vec<(String, String)>, body: &[u8]| {
            let hv: Vec<(&str, &str)> = h.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
            both(&app, &php, &[], label, method, target, &hv, body)
        };
        let php_only = |label: &str, method: &str, target: &str, h: Vec<(String, String)>, body: &[u8]| {
            let hv: Vec<(&str, &str)> = h.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
            assert!(rust(&app, method, target, &hv, body).is_none(), "{label}: should go to PHP");
        };
        let json_ct = ("Content-Type", "application/json");
        run("status anonymous", "GET", "/api/minired/status", base(&[]), b"");
        run("status POST", "POST", "/api/minired/status", base(&[]), b"");
        run("bad host", "GET", "/api/minired/status", vec![("Host".into(), "Bad_Host".into()), ("X-Forwarded-For".into(), ip.into())], b"");
        run("bad bearer", "GET", "/api/minired/status", base(&[("Authorization", "Bearer nope")]), b"");
        run("forged bearer", "GET", "/api/minired/status", base(&[("Authorization", "Bearer abc.def")]), b"");
        run("stale bearer", "GET", "/api/minired/status", base(&[("Authorization", stale.as_str())]), b"");
        run("other origin bearer", "GET", "/api/minired/status", base(&[("Authorization", other.as_str())]), b"");
        run("origin mismatch", "GET", "/api/minired/status", base(&[("Authorization", good.as_str()), ("Origin", "http://evil.test")]), b"");
        run("cookie without Pro", "GET", "/api/minired/status", base(&[("Cookie", free.as_str())]), b"");
        php_only("status with bearer", "GET", "/api/minired/status", base(&[("Authorization", good.as_str())]), b"");
        php_only("status with cookie", "GET", "/api/minired/status", base(&[("Cookie", cookie.as_str())]), b"");
        let b = |extra: &[(&'static str, &str)]| {
            let mut v = vec![("Authorization", good.as_str())];
            v.extend_from_slice(extra);
            base(&v)
        };
        run("predict no type", "POST", "/api/predecir-rol", b(&[]), br#"{"skills":["a"]}"#);
        run("predict bad json", "POST", "/api/predecir-rol", b(&[json_ct]), b"{");
        run("predict list", "POST", "/api/v1/predict", b(&[json_ct]), b"[1]");
        run("predict numeric keys", "POST", "/api/v1/predict", b(&[json_ct]), br#"{"0":"a"}"#);
        run("predict no skills", "POST", "/api/predecir-rol", b(&[json_ct]), b"{}");
        run("predict too many", "POST", "/api/predecir-rol", b(&[json_ct]), br#"{"skills":[]}"#);
        let r = run("predict bad item", "POST", "/api/predecir-rol", b(&[json_ct]), br#"{"skills":["ok","\t"]}"#);
        assert!(r.status == 422 && r.text().contains("invalid_skills") && r.header("Content-Security-Policy").is_some(), "{}", r.text());
        run("predict ambiguous", "POST", "/api/predecir-rol", b(&[json_ct]), br#"{"skills":["a"],"skills_usuario":["b"]}"#);
        run("predict cross-site", "POST", "/api/predecir-rol", b(&[json_ct, ("Sec-Fetch-Site", "cross-site")]), br#"{"skills":["a"]}"#);
        php_only("predict valid", "POST", "/api/predecir-rol", b(&[json_ct]), br#"{"skills":["rust","go"]}"#);
        php_only("predict unicode", "POST", "/api/predecir-rol", b(&[json_ct]), r#"{"skills":["diseño"]}"#.as_bytes());
        run("feedback bad role", "POST", "/api/minired/feedback", b(&[json_ct]), br#"{"rol_correcto":""}"#);
        run("feedback bad prediction", "POST", "/api/minired/feedback", b(&[json_ct]), br#"{"rol_correcto":"Dev","prediction_id":"a b"}"#);
        run("feedback null prediction", "POST", "/api/minired/feedback", b(&[json_ct]), br#"{"rol_correcto":"Dev","prediction_id":null}"#);
        run("feedback bad skills", "POST", "/api/minired/feedback", b(&[json_ct]), br#"{"rol_correcto":"Dev","skills":"x"}"#);
        php_only("feedback valid", "POST", "/api/minired/feedback", b(&[json_ct]), br#"{"rol_correcto":"Dev","prediction_id":"p_1"}"#);
        run("export bad after", "GET", "/api/exportar-yaml-aprendido?after=-1", b(&[]), b"");
        run("export bad limit", "GET", "/api/exportar-yaml-aprendido?limit=0", b(&[]), b"");
        run("export leading zero", "GET", "/api/exportar-yaml-aprendido?after=01", b(&[]), b"");
        php_only("export valid", "GET", "/api/exportar-yaml-aprendido?after=5&limit=10", b(&[]), b"");
        run("connection with bearer", "POST", "/api/minired/connection", b(&[json_ct]), br#"{"factory_code":"abcd1234"}"#);
        let c = |extra: &[(&'static str, &str)]| {
            let mut v = vec![("Cookie", cookie.as_str()), ("Origin", "http://example.test")];
            v.extend_from_slice(extra);
            base(&v)
        };
        let r = run("connection no code", "POST", "/api/minired/connection", c(&[json_ct]), b"{}");
        assert!(r.text().contains("factory_code_required"), "{}", r.text());
        run("connection bad code", "POST", "/api/minired/connection", c(&[json_ct]), br#"{"factory_code":"xyz"}"#);
        run("cookie mutation without origin", "POST", "/api/minired/connection", base(&[("Cookie", cookie.as_str()), json_ct]), b"{}");
        php_only("connection code", "POST", "/api/minired/connection", c(&[json_ct]), br#"{"factory_code":"abcd1234"}"#);
        run("package GET", "GET", "/api/desplegar", base(&[]), b"");
        php_only("package POST", "POST", "/api/minired/package", base(&[]), b"x");
        // The per-IP limit (120 a minute), on a fresh address.
        let h = [("Host", HOST), ("X-Forwarded-For", "10.5.0.9")];
        let mut limited = false;
        for n in 0..125 {
            let p = php.req("GET", "/api/minired/status", &h, b"");
            let r = rust(&app, "GET", "/api/minired/status", &h, b"").unwrap();
            assert_eq!(p.status, r.status, "request {n}: {}", p.text());
            if p.status == 429 {
                assert_same("limited", &p, &r, mask);
                limited = true;
                break;
            }
        }
        assert!(limited);
    }
}
