//! `/api/hashcod-sync` and `/hashcod-sync.php`, moved from hashcod-sync.php: the shared link board (status, links.pull,
//! links.open) and the account gallery (images.*), on Supabase PostgREST and Storage (`core::supabase_rest`).
//!
//! router.php runs its generic period guard for both paths, then this controller (with `REQUEST_URI` rewritten to
//! `/api/admin-device/status`), which runs `platformPeriodGuard(true, false)` again and `securityBootstrap('api')`.
//!
//! `Step::Php` (before anything is counted or written): the shared Redis state configured (rate counters and the
//! Supabase breaker live there), array parameters in the query, an env file or a setting only PHP reads, links.push
//! once its request checks pass (`adminRequire()` reads the administrator's session), and images.* with an account
//! session token of 16 characters or more (`authValidateSession` reads the account store and its cache); without one
//! they answer PHP's 401 here. A body field that is a float where PHP would print it also goes to PHP.

use serde_json::{json, Map, Value};

use crate::core::platform_access as pa;
use crate::core::router_steps::{php_index, php_intval, php_string, php_trim};
use crate::core::supabase_rest::{self as sbr, Supabase};
use crate::core::{auth, gates, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATHS: [&str; 2] = ["/api/hashcod-sync", "/hashcod-sync.php"];
const LINK_TABLE: &str = "hashcod_shared_links";
const IMAGE_TABLE: &str = "hashcod_shared_images";

pub fn route_for(path: &str) -> Option<super::Route> {
    PATHS.contains(&gates::sync_path(path).as_str()).then_some(super::Route { handler: handle, max_body: 524_289 })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

/// hashcod-sync.php's own `hcsJson($payload, $status)`.
fn json_reply(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    r.header("Pragma", "no-cache");
    r.body = crate::seal::php_json_unicode(payload);
    r
}

fn query_has_array(ctx: &Ctx) -> bool {
    ctx.query.split('&').any(|pair| crate::core::url_decode(pair.split_once('=').map_or(pair, |(k, _)| k)).contains('['))
}

/// `authSessionTokenFromRequest()`: the Bearer token, else the session cookie, else `?token=`.
pub fn session_token(ctx: &Ctx) -> String {
    let auth_header = pa::server_var(ctx, "HTTP_AUTHORIZATION").unwrap_or_default();
    let lower = auth_header.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = lower[from..].find("bearer") {
        let at = from + i + 6;
        let rest = &auth_header[at..];
        let ws = rest.len() - rest.trim_start_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']).len();
        if ws > 0 {
            let token: String = rest[ws..].chars().take_while(|c| !matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0B' | '\x0C')).collect();
            if !token.is_empty() {
                return token;
            }
        }
        from = at;
    }
    if let Some(c) = ctx.cookie("l8_auth_session").filter(|c| !c.is_empty() && *c != "0") {
        return c.to_string();
    }
    match ctx.get("token") {
        Some(t) if !t.is_empty() && t != "0" => t,
        _ => String::new(),
    }
}

/// Whether `authValidateSession($token)` would look the token up (only PHP reads the account store): 16 bytes or
/// more once trimmed.
pub fn token_needs_store(token: &str) -> bool {
    php_trim(token).len() >= 16
}

/// `filter_var($v, FILTER_VALIDATE_INT)`.
pub fn validate_int(v: Option<&Value>) -> Option<i64> {
    let s = match v? {
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                return Some(i);
            }
            let f = n.as_f64()?;
            if f.fract() != 0.0 || !f.is_finite() || f.abs() >= 9.2e18 {
                return None;
            }
            return Some(f as i64);
        }
        Value::Bool(true) => "1".to_string(),
        Value::String(s) => s.clone(),
        _ => return None,
    };
    let t = s.trim_matches([' ', '\t', '\n', '\r', '\x0B']);
    let (neg, digits) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) || (digits.len() > 1 && digits.starts_with('0')) {
        return None;
    }
    let n: i64 = format!("{}{digits}", if neg { "-" } else { "" }).parse().ok()?;
    Some(n)
}

/// `hcsRows($body)`.
fn rows(body: &Value) -> Vec<Value> {
    match body {
        Value::Array(a) if !a.is_empty() => a.clone(),
        Value::Object(m) if !m.is_empty() => {
            if crate::core::phpjson::encode(body, crate::core::phpjson::DEFAULT).first() == Some(&b'[') {
                m.values().cloned().collect()
            } else if php_index(body, "id").is_some_and(|v| !v.is_null()) || php_index(body, "slot").is_some_and(|v| !v.is_null()) {
                vec![body.clone()]
            } else {
                Vec::new()
            }
        }
        _ => Vec::new(),
    }
}

/// `$res['error'] ?? $default`.
fn error_or(res: &sbr::Res, default: &str) -> Value {
    if res.error.is_null() { json!(default) } else { res.error.clone() }
}

/// `hcsLoadLinkSlots()`.
async fn load_link_slots(sb: &Supabase) -> Value {
    let res = sb.db_select(LINK_TABLE, "select=slot,created_at_ms,updated_at_ms&order=slot.asc&limit=200").await;
    if !res.ok {
        return json!({"ok": false, "error": error_or(&res, "No se pudo leer PostgreSQL"), "links": []});
    }
    let mut links = Vec::new();
    for row in rows(&res.body) {
        let Some(slot) = validate_int(php_index(&row, "slot")).filter(|s| (0..=199).contains(s)) else { continue };
        let created_raw = php_index(&row, "created_at_ms").filter(|v| !v.is_null());
        let created = created_raw.map(php_intval).unwrap_or(1).max(1);
        let updated = php_index(&row, "updated_at_ms").filter(|v| !v.is_null()).map(php_intval).unwrap_or(created).max(created);
        links.push(json!({"slot": slot, "createdAt": created, "updatedAt": updated, "cloud": true}));
    }
    json!({"ok": true, "links": links, "scope": "global", "shared": true})
}

/// The scheme of `@parse_url($url)`, lower-cased (`''` when there is none).
fn url_scheme(url: &str) -> String {
    auth::parse_url_parts(url.as_bytes()).and_then(|(s, _, _)| s).map(|s| String::from_utf8_lossy(&s).to_ascii_lowercase()).unwrap_or_default()
}

/// `hcsReadJson()`: `Err(reply)` for the 413.
fn read_json(ctx: &mut Ctx) -> Result<Value, Reply> {
    if ctx.body.iter().all(|b| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'\0' | b'\x0B')) {
        return Ok(json!({}));
    }
    if ctx.body.len() > 524_288 {
        return Err(json_reply(ctx, &json!({"ok": false, "error": "Payload demasiado grande"}), 413));
    }
    Ok(match crate::core::phpjson::decode(&ctx.body) {
        Ok(Some(v)) if v.is_object() || v.is_array() => v,
        _ => json!({}),
    })
}

/// `hcsOpenLink($body)`.
async fn open_link(ctx: &mut Ctx, sb: &Supabase, body: &Value) -> Step<Value> {
    let slot = validate_int(php_index(body, "slot"));
    let code = php_string(php_index(body, "code")).unwrap_or_default();
    let Some(slot) = slot.filter(|s| (0..=199).contains(s)) else { return Step::Go(json!({"ok": false, "error": "Slot inválido", "status": 400})) };
    if code.len() < 6 || code.len() > 256 {
        return Step::Go(json!({"ok": false, "error": "Code incorrecto.", "status": 403}));
    }
    let rate = step!(security::rate_allow_sliding(ctx, "hashcod_link_open", 30, 60, None));
    if !rate.allowed {
        return Step::Go(json!({"ok": false, "error": "Demasiados intentos. Espera antes de volver a probar.", "status": 429, "retry_after": rate.retry_after}));
    }
    let res = sb.db_select(LINK_TABLE, &format!("select=slot,url,code_hash&slot=eq.{}&limit=1", gates::rawurlencode(&slot.to_string()))).await;
    let found = if res.ok { rows(&res.body) } else { Vec::new() };
    let Some(row) = found.first() else { return Step::Go(json!({"ok": false, "error": "Este enlace ya no está disponible.", "status": 404})) };
    let stored = php_index(row, "code_hash").map(gates::php_str).unwrap_or_default().to_ascii_lowercase();
    let supplied = gates::sha256_hex(code.as_bytes());
    let hex64 = stored.len() == 64 && stored.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if !hex64 || stored != supplied {
        return Step::Go(json!({"ok": false, "error": "Code incorrecto.", "status": 403}));
    }
    let url = php_trim(&php_index(row, "url").map(gates::php_str).unwrap_or_default()).to_string();
    let scheme = url_scheme(&url);
    if url.is_empty() || !(scheme == "http" || scheme == "https") {
        return Step::Go(json!({"ok": false, "error": "El enlace guardado no es válido.", "status": 422}));
    }
    Step::Go(json!({"ok": true, "url": url, "slot": slot}))
}

/// `supabaseHealthCheck()['storage_ready'] && !['degraded']`, with its requests (and `supabaseDbSelectCached`'s cache).
async fn storage_healthy(ctx: &Ctx, sb: &mut Supabase) -> bool {
    let app = ctx.env.app_dir.clone();
    if sbr::breaker_state(&app) == "OPEN" {
        return false; // storage_ready true, but degraded
    }
    if !sb.cfg.configured {
        return false;
    }
    let mut opts = sbr::Opts::new("GET");
    opts.use_secret = false;
    opts.timeout = 3;
    let health = sb.request("auth/v1/health", opts).await;
    let bucket = sb.ensure_bucket().await;
    // supabaseDbSelectCached('l8_repos', 'select=id&limit=1', 30)
    // md5('l8_repos?select=id&limit=1')
    let key = "sb_sel_cd52a3b1b6e6bb5c10190bb6b703ce2b".to_string();
    if !gates::l8_cache_file_get(ctx, &key).is_some_and(|v| v.is_object() || v.is_array()) {
        let res = sb.db_select("l8_repos", "select=id&limit=1").await;
        if res.ok {
            if let Some(raw) = res.raw.as_ref().and_then(|r| std::str::from_utf8(r).ok()) {
                let mut m = Map::new();
                m.insert("ok".into(), json!(true));
                m.insert("status".into(), json!(res.status));
                m.insert("error".into(), Value::Null);
                m.insert("body".into(), res.body.clone());
                m.insert("raw".into(), json!(raw));
                sbr::cache_set(&app, &key, &Value::Object(m), 30);
            }
        }
    }
    let connected = health.ok;
    (bucket.ok || !connected) && connected
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if security::shared_state_configured() || query_has_array(ctx) {
        return Step::Php;
    }
    let cfg = step!(sbr::ready(&ctx.env));
    let action = ctx.get("action").unwrap_or_else(|| "status".into());
    let method = ctx.method.as_str().to_ascii_uppercase();
    let ajax = pa::server_var(ctx, "HTTP_X_REQUESTED_WITH").is_some_and(|x| x.eq_ignore_ascii_case("XMLHttpRequest"));
    // Decided before anything is counted.
    if action == "links.push" && method == "POST" && ajax {
        return Step::Php;
    }
    if action.starts_with("images.") && token_needs_store(&session_token(ctx)) {
        return Step::Php;
    }
    if action == "links.open" && method == "POST" && ajax {
        if let Ok(body) = read_json(&mut pa::probe_copy(ctx)) {
            if php_string(php_index(&body, "code")).is_none() {
                return Step::Php;
            }
        }
    }
    let mut probe = pa::probe_copy(ctx);
    if let Step::Php = gates::platform_period_guard(state, &mut probe, true, false).await {
        return Step::Php;
    }

    step!(gates::platform_period_guard(state, ctx, true, false).await);
    step!(pa::bootstrap_status(ctx));
    let mut sb = Supabase::new(&ctx.env, cfg);

    let require_ajax_post = |ctx: &mut Ctx| -> Option<Reply> {
        if method != "POST" {
            return Some(json_reply(ctx, &json!({"ok": false, "error": "Método no permitido"}), 405));
        }
        if !ajax {
            return Some(json_reply(ctx, &json!({"ok": false, "error": "Solicitud no autorizada", "code": "csrf_check_failed"}), 403));
        }
        None
    };
    let unauthorized = |ctx: &mut Ctx| -> Reply {
        let r = security::unauthorized_json(ctx, "Se requiere sesión de cuenta");
        ctx.out = Reply::new();
        r
    };

    if action == "status" && method == "GET" {
        let storage = storage_healthy(ctx, &mut sb).await;
        let links = sb.db_select(LINK_TABLE, "select=slot&limit=1").await;
        let images = sb.db_select(IMAGE_TABLE, "select=id&limit=1").await;
        let url = sb.cfg.url.clone();
        let project_ref = url
            .get(..8)
            .filter(|p| p.eq_ignore_ascii_case("https://"))
            .and_then(|_| {
                let rest = &url[8..];
                let end = rest.find(|c: char| !(c.is_ascii_alphanumeric() || c == '-')).unwrap_or(rest.len());
                (end > 0 && rest.get(end..end + 12).is_some_and(|d| d.eq_ignore_ascii_case(".supabase.co"))).then(|| rest[..end].to_string())
            })
            .unwrap_or_default();
        let payload = json!({"ok": true, "scope": "global", "shared": true, "supabase_configured": sb.cfg.configured, "postgres": links.ok && images.ok, "storage": storage, "project_ref": project_ref});
        return Step::Halt(json_reply(ctx, &payload, 200));
    }
    if action == "links.pull" && method == "GET" {
        let res = load_link_slots(&sb).await;
        let status = if res["ok"] == json!(true) { 200 } else { 502 };
        return Step::Halt(json_reply(ctx, &res, status));
    }
    if action == "links.push" && method == "POST" {
        if let Some(r) = require_ajax_post(ctx) {
            return Step::Halt(r);
        }
        return Step::Php; // never reached: decided above, before anything was counted
    }
    if action == "links.open" && method == "POST" {
        if let Some(r) = require_ajax_post(ctx) {
            return Step::Halt(r);
        }
        let body = match read_json(ctx) {
            Ok(b) => b,
            Err(r) => return Step::Halt(r),
        };
        let res = step!(open_link(ctx, &sb, &body).await);
        let status = if res["ok"] == json!(true) { 200 } else { res.get("status").and_then(Value::as_i64).unwrap_or(403) as u16 };
        return Step::Halt(json_reply(ctx, &res, status));
    }
    if (action == "images.list" || action == "images.get") && method == "GET" {
        return Step::Halt(unauthorized(ctx));
    }
    if action == "images.upload" && method == "POST" {
        if let Some(r) = require_ajax_post(ctx) {
            return Step::Halt(r);
        }
        return Step::Halt(unauthorized(ctx));
    }
    Step::Halt(json_reply(ctx, &json!({"ok": false, "error": "Ruta de sincronización no encontrada"}), 404))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filter_int() {
        assert_eq!(validate_int(Some(&json!(5))), Some(5));
        assert_eq!(validate_int(Some(&json!(" 7 "))), Some(7));
        assert_eq!(validate_int(Some(&json!("07"))), None);
        assert_eq!(validate_int(Some(&json!("-3"))), Some(-3));
        assert_eq!(validate_int(Some(&json!(2.0))), Some(2));
        assert_eq!(validate_int(Some(&json!(2.5))), None);
        assert_eq!(validate_int(Some(&json!(true))), Some(1));
        assert_eq!(validate_int(Some(&json!(null))), None);
        assert_eq!(validate_int(None), None);
    }

    #[test]
    fn rows_like_php() {
        assert_eq!(rows(&json!([{"slot": 1}])).len(), 1);
        assert_eq!(rows(&json!({"slot": 1})).len(), 1);
        assert_eq!(rows(&json!({"x": 1})).len(), 0);
        assert_eq!(rows(&json!("text")).len(), 0);
    }

    #[test]
    fn routes() {
        assert!(route_for("/api/hashcod-sync").is_some());
        assert!(route_for("/hashcod-sync.php").is_some());
        assert!(route_for("/l8/api/hashcod-sync").is_some());
    }
}
