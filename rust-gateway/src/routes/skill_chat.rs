//! `/api/skill-chat/*` (hashcod-skill-chat.php): the skill editor's facade, relayed to its sidecar
//! (`https://hashcod-skill-chat-production.up.railway.app`) with the platform period as the credential. The sidecar's
//! access and refresh tokens live in sealed, HttpOnly cookies (`hashcod_skill_access_v1`, `hashcod_skill_refresh_v1`);
//! writes need a same-origin request and the sealed CSRF proof `/bootstrap` hands out. Every relay is PHP's curl call:
//! same method, path, headers and body (JSON objects stay objects), 8 s to connect, 45 s in all, at most 24 MiB read,
//! no redirects; the answer goes back through `hcsJson` without the sidecar's secrets, an export as a download.
//!
//! router.php dispatches it as a background controller after the platform period guard, with `REQUEST_URI` rewritten to
//! `/api/admin-device/status`; the controller then runs `platformPaidGuard()` and `securityBootstrap('api')`.
//!
//! PHP keeps, decided before anything is counted: `HEAD`, query strings PHP parses differently, a Host that is not
//! UTF-8, sealed values with types PHP compares loosely, and an export whose RaaS debt check only PHP can make.

use serde_json::{json, Map, Value};

use super::{Fut, Route};
use crate::core::ai_relay::{self, Call};
use crate::core::notebook_ai as nb;
use crate::core::router_steps::server_var;
use crate::core::{api_php, auth, gates, phpjson, raas_debt, security, Ctx, Reply, Step};
use crate::{step, State};

const BACKEND: &str = "https://hashcod-skill-chat-production.up.railway.app";
const MAX_BODY: usize = 2_097_152;

pub fn route_for(path: &str) -> Option<Route> {
    path.starts_with("/api/skill-chat/").then_some(Route { handler: handle, max_body: MAX_BODY + 1 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn hcs(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    std::mem::take(&mut ctx.out).hcs_json(payload, status)
}

fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { *c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(c) })
}

/// `skillChatRoute($path, $method)`: the fields a body may carry.
fn route(path: &str, method: &str) -> Option<Vec<&'static str>> {
    let fixed_get = ["/bootstrap", "/commands", "/projects", "/registry"];
    if (method == "GET" && fixed_get.contains(&path)) || (method == "POST" && path == "/sessions") {
        return Some(if path == "/sessions" { vec!["projectId"] } else { vec![] });
    }
    let parts: Vec<&str> = path.split('/').collect();
    if parts.len() == 4 && parts[0].is_empty() && is_uuid(parts[2]) {
        let (kind, action) = (parts[1], parts[3]);
        if method == "GET" && kind == "sessions" && (action == "state" || action == "events-token") {
            return Some(vec![]);
        }
        if method == "GET" && kind == "projects" && (action == "versions" || action == "export") {
            return Some(vec![]);
        }
        if kind == "sessions" {
            let fields: Option<Vec<&str>> = match action {
                "exec" => Some(vec!["input", "revision"]),
                "file" => Some(vec!["path", "content", "revision"]),
                "import" => Some(vec!["name", "content", "revision"]),
                "registry" => Some(vec!["id", "revision"]),
                "ai" => Some(vec!["apiKey", "model", "budgetMicros", "consent"]),
                _ => None,
            };
            if let Some(f) = fields {
                if method == "POST" {
                    return Some(f);
                }
                if method == "DELETE" && action == "ai" {
                    return Some(vec![]);
                }
            }
        }
    }
    None
}

/// `skillChatOrigin()`: the allowed origin, or `None` (403).
fn origin(ctx: &Ctx, host: &str) -> Option<String> {
    let origin = format!("{}://{host}", auth::scheme(ctx));
    if origin == "https://hashcodcodespace.dev" || origin == "https://hashcod-codespace-1-production.up.railway.app" {
        return Some(origin);
    }
    let port = ["http://127.0.0.1:", "http://localhost:", "http://[::1]:"].iter().find_map(|p| origin.strip_prefix(p))?;
    let port = port.strip_suffix('\n').unwrap_or(port);
    if (4..=5).contains(&port.len()) && port.bytes().all(|b| b.is_ascii_digit()) && (1024..=65535).contains(&port.parse::<u32>().unwrap_or(0)) {
        return Some(origin);
    }
    None
}

/// `(string)$v` for a sealed value; `Php` for floats.
fn strv(v: Option<&Value>) -> Step<String> {
    match crate::core::router_steps::php_string(v) {
        Some(s) => Step::Go(s),
        None => Step::Php,
    }
}

/// `skillChatCheckCsrf($period)`: whether the proof holds.
fn csrf_ok(ctx: &Ctx, host: &str, period_hash: &str) -> Step<bool> {
    let raw = server_var(ctx, "HTTP_X_HASHCOD_SKILL_CSRF").unwrap_or_default();
    if raw.len() > 4096 {
        return Step::Go(false);
    }
    let Some(proof) = step!(auth::open_signed(&ctx.env, &raw)) else { return Step::Go(false) };
    if phpjson::get(&proof, "kind") != Some(&json!("skill-chat-csrf-v1")) {
        return Step::Go(false);
    }
    let Some(exp) = phpjson::get(&proof, "expiresAt").and_then(|v| v.as_i64().filter(|_| v.is_i64() || v.is_u64())) else { return Step::Go(false) };
    if exp < auth::now() {
        return Step::Go(false);
    }
    Step::Go(step!(strv(phpjson::get(&proof, "host"))) == host && step!(strv(phpjson::get(&proof, "period"))) == period_hash)
}

/// `skillChatCookieValue($name, $period)`.
fn cookie_value(ctx: &Ctx, name: &str, host: &str, period_hash: &str) -> Step<String> {
    let raw = nb::cookie(ctx, name).unwrap_or_default();
    if raw.len() > 8192 {
        return Step::Go(String::new());
    }
    let Some(proof) = step!(auth::open_signed(&ctx.env, &raw)) else { return Step::Go(String::new()) };
    if phpjson::get(&proof, "kind") != Some(&json!(name)) {
        return Step::Go(String::new());
    }
    let exp = match phpjson::get(&proof, "expiresAt") {
        None => 0.0,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::Bool(b)) => {
            if *b { 1.0 } else { 0.0 }
        }
        Some(_) => return Step::Php, // PHP's loose comparison of a string or an array with an int
    };
    if exp <= auth::now() as f64 {
        return Step::Go(String::new());
    }
    if step!(strv(phpjson::get(&proof, "host"))) != host || step!(strv(phpjson::get(&proof, "period"))) != period_hash {
        return Step::Go(String::new());
    }
    Step::Go(match phpjson::get(&proof, "token") {
        Some(Value::String(t)) if token_ok(t) => t.clone(),
        _ => String::new(),
    })
}

/// `strlen($t) <= 4096 && preg_match('~^[A-Za-z0-9._-]+$~D', $t)`.
fn token_ok(t: &str) -> bool {
    !t.is_empty() && t.len() <= 4096 && t.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Whether a decoded object has a property name PHP's `json_decode` refuses (starting with a NUL byte).
fn bad_property(v: &Value) -> bool {
    match v {
        Value::Object(m) => m.iter().any(|(k, v)| k.starts_with('\0') || bad_property(v)),
        Value::Array(a) => a.iter().any(bad_property),
        _ => false,
    }
}

/// `skillChatDecodeBody($raw, $fields)`: `None` for a refused body; `Php` where serde cannot decode as PHP would.
fn decode_body(raw: &[u8], fields: &[&str]) -> Step<Option<Map<String, Value>>> {
    if raw.is_empty() {
        return Step::Go(Some(Map::new()));
    }
    let v = match phpjson::decode(raw) {
        Ok(v) => v,
        Err(_) => return Step::Php,
    };
    match v {
        Some(Value::Object(m)) if !bad_property(&Value::Object(m.clone())) => Step::Go(m.keys().all(|k| fields.contains(&k.as_str())).then_some(m)),
        _ => Step::Go(None),
    }
}

/// `json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)` of a value decoded as objects (`stdClass`
/// stays an object, empty or not).
fn encode_objects(v: &Value, out: &mut Vec<u8>) {
    match v {
        Value::Object(m) => {
            out.push(b'{');
            for (i, (k, v)) in m.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                out.extend(phpjson::encode(&Value::String(k.clone()), phpjson::UNICODE_SLASHES));
                out.push(b':');
                encode_objects(v, out);
            }
            out.push(b'}');
        }
        Value::Array(a) => {
            out.push(b'[');
            for (i, v) in a.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                encode_objects(v, out);
            }
            out.push(b']');
        }
        scalar => out.extend(phpjson::encode(scalar, phpjson::UNICODE_SLASHES)),
    }
}

fn encode_body(body: &Map<String, Value>) -> Vec<u8> {
    let mut out = Vec::new();
    encode_objects(&Value::Object(body.clone()), &mut out);
    out
}

/// What `skillChatBackend` returns.
struct Res {
    status: u16,
    raw: Vec<u8>,
    data: Option<Value>,
}

/// `skillChatBackend(...)`: `Halt` with PHP's 503 when the sidecar cannot be reached.
async fn backend(ctx: &mut Ctx, path: &str, method: &str, body: Option<&Map<String, Value>>, origin: &str, access: &str) -> Step<Res> {
    let mut headers = vec![
        ("Accept".to_string(), "application/json".to_string()),
        ("Content-Type".into(), "application/json".into()),
        ("X-Hashcod-Origin".into(), origin.to_string()),
    ];
    if !access.is_empty() {
        headers.push(("Authorization".into(), format!("Bearer {access}")));
    }
    let method: &'static str = match method {
        "POST" => "POST",
        "DELETE" => "DELETE",
        _ => "GET",
    };
    let call = Call {
        method,
        url: ai_relay::url(&format!("{BACKEND}{path}")),
        headers,
        body: body.map(encode_body),
        connect_secs: 8,
        total_secs: 45,
        cap: Some(25_165_824),
    };
    match ai_relay::send(call).await {
        Ok(f) if (200..600).contains(&f.status) => {
            let data = match phpjson::decode(&f.body) {
                Ok(Some(v)) if phpjson::is_array(&v) => Some(v),
                _ => None,
            };
            Step::Go(Res { status: f.status, raw: f.body, data })
        }
        _ => Step::Halt(hcs(ctx, &json!({"ok": false, "error": "No se pudo conectar con el editor. Intenta de nuevo."}), 503)),
    }
}

/// `skillChatReply($result)`.
fn reply(ctx: &mut Ctx, res: &Res) -> Reply {
    let Some(data) = &res.data else { return hcs(ctx, &json!({"ok": false, "error": "Respuesta del editor incorrecta."}), 503) };
    let mut data = data.clone();
    if let Value::Object(m) = &mut data {
        for k in ["owner", "accessToken", "refreshToken"] {
            m.shift_remove(k);
        }
    }
    crate::core::hcs::hcs_json_php(std::mem::take(&mut ctx.out), &data, res.status)
}

fn ok_data(res: &Res) -> bool {
    res.status == 200 && res.data.as_ref().is_some_and(|d| !phpjson::empty(phpjson::get(d, "ok")))
}

/// `skillChatSetAuth($data, $period)`.
fn set_auth(ctx: &mut Ctx, data: &Value, host: &str, period_hash: &str) -> Step<String> {
    let secret = step!(auth::access_secret(&ctx.env));
    for (name, field, ttl) in [("hashcod_skill_access_v1", "accessToken", 900), ("hashcod_skill_refresh_v1", "refreshToken", 604800)] {
        let value = match phpjson::get(data, field) {
            Some(Value::String(v)) if token_ok(v) => v.clone(),
            _ => return Step::Halt(hcs(ctx, &json!({"ok": false, "error": "Sesión del editor incorrecta."}), 503)),
        };
        let expires = auth::now() + ttl;
        let cookie = secret.seal(&json!({"kind": name, "host": host, "period": period_hash, "expiresAt": expires, "token": value}));
        auth::set_cookie(ctx, name, &cookie, expires);
    }
    Step::Go(phpjson::get(data, "accessToken").and_then(Value::as_str).unwrap_or("").to_string())
}

/// `skillChatAuthenticate($period, $origin, $refresh)`.
async fn authenticate(ctx: &mut Ctx, keys: &Keys, refresh: bool) -> Step<String> {
    if !refresh && !keys.access.is_empty() {
        return Step::Go(keys.access.clone());
    }
    let mut body = Map::new();
    body.insert("token".into(), json!(keys.period));
    body.insert("origin".into(), json!(keys.origin));
    let mut path = "/auth/platform";
    if !keys.refresh.is_empty() {
        path = "/auth/refresh";
        body.insert("refreshToken".into(), json!(keys.refresh));
    }
    let mut res = step!(backend(ctx, path, "POST", Some(&body), &keys.origin, "").await);
    if !ok_data(&res) {
        if !keys.refresh.is_empty() && res.status == 401 {
            let mut retry = Map::new();
            retry.insert("token".into(), json!(keys.period));
            retry.insert("origin".into(), json!(keys.origin));
            res = step!(backend(ctx, "/auth/platform", "POST", Some(&retry), &keys.origin, "").await);
        }
        if !ok_data(&res) {
            return Step::Halt(reply(ctx, &res));
        }
    }
    let data = res.data.clone().unwrap_or(Value::Null);
    set_auth(ctx, &data, &keys.host, &keys.period_hash)
}

struct Keys {
    host: String,
    period: String,
    period_hash: String,
    origin: String,
    access: String,
    refresh: String,
}

enum Plan {
    NotFound,
    CrossSite,
    BadOrigin,
    Forbidden,
    Csrf,
    TooLarge,
    BadBody,
    Relay { keys: Keys, sub: String, body: Option<Map<String, Value>>, export: Option<String> },
}

fn plan(ctx: &mut Ctx, sub: &str, method: &str) -> Step<Plan> {
    let Some(fields) = route(sub, method) else { return Step::Go(Plan::NotFound) };
    if matches!(server_var(ctx, "HTTP_SEC_FETCH_SITE").as_deref(), Some("cross-site" | "same-site")) {
        return Step::Go(Plan::CrossSite);
    }
    let period = step!(nb::period_token(ctx));
    let host = step!(nb::host(ctx));
    let period_hash = gates::sha256_hex(period.as_bytes());
    let Some(origin) = origin(ctx, &host) else { return Step::Go(Plan::BadOrigin) };
    let mut body = None;
    if method != "GET" {
        if !auth::origin_allowed(ctx) || !server_var(ctx, "HTTP_X_REQUESTED_WITH").is_some_and(|v| v.eq_ignore_ascii_case("XMLHttpRequest")) {
            return Step::Go(Plan::Forbidden);
        }
        if !step!(csrf_ok(ctx, &host, &period_hash)) {
            return Step::Go(Plan::Csrf);
        }
        let declared = ctx.headers.get("content-length").and_then(|v| v.to_str().ok()).map(crate::core::router_steps::php_intval_str).unwrap_or(0);
        if declared > MAX_BODY as i64 {
            return Step::Go(Plan::TooLarge);
        }
        let raw = ctx.body.clone();
        match step!(decode_body(&raw, &fields)) {
            Some(b) if raw.len() <= MAX_BODY => body = Some(b),
            _ => return Step::Go(Plan::BadBody),
        }
    }
    let mut export = None;
    if sub.ends_with("/export") {
        let Some(q) = api_php::query_bytes(&ctx.query) else { return Step::Php };
        let format = q.get("format").cloned().unwrap_or_else(|| b"zip".to_vec());
        let format = String::from_utf8(format).unwrap_or_default();
        let fine = ["zip", "md", "yaml", "coffee", "dart"].contains(&format.as_str()) && q.keys().all(|k| k == "format");
        export = Some(if fine { format } else { String::new() });
        if fine {
            // raasDebtNoDownload() runs after the download succeeds: whether PHP must answer it is known now.
            let saved = std::mem::take(&mut ctx.out);
            let pre = raas_debt::no_download(ctx, None);
            ctx.out = saved;
            if matches!(pre, Step::Php) {
                return Step::Php;
            }
        }
    }
    let access = step!(cookie_value(ctx, "hashcod_skill_access_v1", &host, &period_hash));
    let refresh = step!(cookie_value(ctx, "hashcod_skill_refresh_v1", &host, &period_hash));
    step!(auth::access_secret(&ctx.env));
    Step::Go(Plan::Relay { keys: Keys { host, period, period_hash, origin, access, refresh }, sub: sub.to_string(), body, export })
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method == hyper::Method::HEAD {
        return Step::Php;
    }
    let method = ctx.method.as_str().to_string();
    let sub = ctx.path["/api/skill-chat".len()..].to_string();
    let plan = step!(plan(ctx, &sub, &method));
    // router.php: the generic period guard, then the controller with REQUEST_URI rewritten.
    if !gates::period_bootstrap_route(&ctx.path) && gates::period_guard_path(&ctx.path) {
        let path = ctx.path.clone();
        step!(crate::core::router_steps::period_guard(state, ctx, gates::period_requires_pro(&path), gates::period_peak(&path)).await);
    }
    ctx.path = "/api/admin-device/status".to_string();
    step!(gates::platform_paid_guard(state, ctx).await);
    step!(security::bootstrap(ctx, "api"));
    let (keys, sub, body, export) = match plan {
        Plan::NotFound => return Step::Go(hcs(ctx, &json!({"ok": false, "error": "Ruta del editor incorrecta."}), 404)),
        Plan::CrossSite => return Step::Go(hcs(ctx, &json!({"ok": false, "error": "Se requiere el mismo origen."}), 403)),
        Plan::BadOrigin => return Step::Go(hcs(ctx, &json!({"ok": false, "error": "Origen del editor no autorizado."}), 403)),
        Plan::Forbidden => return Step::Go(hcs(ctx, &json!({"ok": false, "error": "Se requiere una solicitud del mismo origen."}), 403)),
        Plan::Csrf => return Step::Go(hcs(ctx, &json!({"ok": false, "error": "Actualiza el editor para renovar la sesión."}), 403)),
        Plan::TooLarge => return Step::Go(hcs(ctx, &json!({"ok": false, "error": "Solicitud demasiado grande."}), 413)),
        Plan::BadBody => return Step::Go(hcs(ctx, &json!({"ok": false, "error": "Solicitud incorrecta."}), 400)),
        Plan::Relay { keys, sub, body, export } => (keys, sub, body, export),
    };
    let read = method == "GET";
    let rate = step!(security::rate_allow_sliding(ctx, if read { "skill_chat_read" } else { "skill_chat_write" }, if read { 120 } else { 60 }, 60, None));
    if !rate.allowed {
        return Step::Go(hcs(ctx, &json!({"ok": false, "error": "Espera un minuto antes de continuar."}), 429));
    }
    let mut target = sub.clone();
    if let Some(format) = &export {
        if format.is_empty() {
            return Step::Go(hcs(ctx, &json!({"ok": false, "error": "Formato incorrecto."}), 400));
        }
        target.push_str(&format!("?format={format}"));
    }
    let mut access = step!(authenticate(ctx, &keys, false).await);
    let mut res = step!(backend(ctx, &target, &method, body.as_ref(), &keys.origin, &access).await);
    if res.status == 401 {
        access = step!(authenticate(ctx, &keys, true).await);
        res = step!(backend(ctx, &target, &method, body.as_ref(), &keys.origin, &access).await);
    }
    if sub == "/bootstrap" {
        if let Some(Value::Object(m)) = &mut res.data {
            if !phpjson::empty(m.get("ok")) {
                let secret = step!(auth::access_secret(&ctx.env));
                let csrf = secret.seal(&json!({"kind": "skill-chat-csrf-v1", "host": keys.host, "period": keys.period_hash, "expiresAt": auth::now() + 1800}));
                m.insert("csrf".into(), json!(csrf));
            }
        }
    }
    if let Some(format) = export.filter(|_| res.status == 200) {
        step!(raas_debt::no_download(ctx, None));
        let mut r = std::mem::take(&mut ctx.out);
        r.header("Content-Type", if format == "zip" { "application/zip" } else { "text/plain; charset=utf-8" });
        r.header("Content-Disposition", format!("attachment; filename=\"hashcod-package.{format}\""));
        r.header("Cache-Control", "no-store");
        r.body = res.raw;
        return Step::Go(r);
    }
    Step::Go(reply(ctx, &res))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routes_and_bodies() {
        let id = "0b5e6f2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
        assert_eq!(route("/bootstrap", "GET"), Some(vec![]));
        assert_eq!(route("/bootstrap", "POST"), None);
        assert_eq!(route("/sessions", "POST"), Some(vec!["projectId"]));
        assert_eq!(route(&format!("/sessions/{id}/ai"), "DELETE"), Some(vec![]));
        assert_eq!(route(&format!("/sessions/{id}/exec"), "DELETE"), None);
        assert_eq!(route(&format!("/projects/{id}/export"), "GET"), Some(vec![]));
        assert_eq!(route(&format!("/projects/{}/export", id.to_uppercase()), "GET"), None);
        assert!(matches!(decode_body(b"{\"projectId\":{}}", &["projectId"]), Step::Go(Some(_))));
        assert!(matches!(decode_body(b"[]", &[]), Step::Go(None)));
        assert!(matches!(decode_body(b"{\"x\":1}", &[]), Step::Go(None)));
        assert!(matches!(decode_body(b"{\"input\":{\"\\u0000a\":1}}", &["input"]), Step::Go(None)));
        let Step::Go(Some(b)) = decode_body(br#"{"input":{"0":[],"b":{}},"revision":1.5}"#, &["input", "revision"]) else { panic!() };
        assert_eq!(String::from_utf8(encode_body(&b)).unwrap(), r#"{"input":{"0":[],"b":{}},"revision":1.5}"#);
        assert_eq!(String::from_utf8(encode_body(&Map::new())).unwrap(), "{}");
    }
}
