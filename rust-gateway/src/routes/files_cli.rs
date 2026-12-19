//! `/api/files-cli`, the Files terminal command's API, moved from `hashcod-files-cli-api.php` (store:
//! `core::files_cli`).
//!
//! - From the terminal (`Authorization: Bearer hcf_…`, or `X-Hashcod-Token`; no cookies): `GET ?action=whoami|files`,
//!   `POST {action:'download', id, code}` (the file's bytes as the edge sends them), `POST {action:'link', name, code}`.
//! - From the platform (the account's session, same page): `GET ?action=status`, `POST {action:'token.create', label}`,
//!   `POST {action:'token.revoke', id}`.
//!
//! - `/npm/hashcod-files.tgz` and `/npm/hashcod-files-1.0.0.tgz`: the command's npm package (`hfcliServeTarball`), the
//!   same gzip bytes as PHP's `gzencode($tar, 9)` (`core::zlib_gzip`). router.php serves it after its gates (VPN, RaaS
//!   debt) and before anything else; the pipeline reaches this handler only once these paths are in
//!   `routes::GATES_ONLY` (until then `router_prelude` hands them to PHP, as it does every non-API path).
//!
//! router.php rewrites `REQUEST_URI` to `/api/admin-device/status` first, so `securityBootstrap('api')` runs with that
//! path. The answers are `hfcJson`'s (`Cache-Control: no-store, private`); transport failures of the edge become its 503.
//!
//! `Step::Php` (before anything is counted or written): with the shared KV (PostgreSQL) or the shared Redis state
//! configured (the store, the rate counters and the RaaS status live there), query strings with array parameters, a
//! body serde_json cannot read as PHP does or whose fields are floats, a stored record serde_json cannot read, a token
//! whose sealed period needs a data key only PHP reaches, a download or link while a service key is configured and the
//! token carries a period (the Pro assertion needs the account service), the RaaS status where only PHP reads it, and
//! whatever the bootstrap or the session leave to PHP.

use serde_json::{json, Map, Value};

use crate::core::files_cli::{self as fc, CreateResult, StoreError};
use crate::core::platform_access as pa;
use crate::core::router_steps::{php_index, php_intval, php_trim, server_var};
use crate::core::{auth, hcs, raas_debt, secrets_data, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/files-cli";
const MAX: usize = 4096;

/// The npm package of the command (`hfcliServeTarball`), served at both names.
pub const NPM_PATHS: [&str; 2] = ["/npm/hashcod-files.tgz", "/npm/hashcod-files-1.0.0.tgz"];

pub fn route_for(path: &str) -> Option<super::Route> {
    if NPM_PATHS.contains(&path) {
        return Some(super::Route { handler: handle_npm, max_body: 65536 });
    }
    (path == PATH).then_some(super::Route { handler: handle, max_body: MAX })
}

fn handle_npm<'a>(_state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(async move { serve_tarball(ctx) })
}

/// `hfcliServeTarball()`: any method, no security layer (router.php calls it right after its gates). `Php` where the
/// archive is too large for the gzip port.
fn serve_tarball(ctx: &mut Ctx) -> Step<Reply> {
    let Some(body) = fc::tarball(&ctx.env.app_dir, &fc::origin(ctx)) else { return Step::Php };
    let mut r = std::mem::take(&mut ctx.out);
    r.status = 200;
    r.header("Content-Type", "application/gzip");
    r.header("Content-Disposition", format!("attachment; filename=\"{}-{}.tgz\"", fc::PACKAGE, fc::VERSION));
    r.header("Cache-Control", "public, max-age=600");
    r.header("X-Content-Type-Options", "nosniff");
    r.header("Content-Length", body.len().to_string());
    r.body = body;
    Step::Go(r)
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

/// `hfcJson($payload, $status)` on top of the headers sent so far.
fn hfc_json(ctx: &mut Ctx, payload: &Value, status: u16) -> Reply {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.header("Content-Type", "application/json; charset=utf-8");
    r.header("Cache-Control", "no-store, private");
    r.header("X-Content-Type-Options", "nosniff");
    r.body = hcs::encode_php(payload).unwrap_or_default();
    r
}

fn halt<T>(ctx: &mut Ctx, payload: Value, status: u16) -> Step<T> {
    Step::Halt(hfc_json(ctx, &payload, status))
}

fn err<T>(ctx: &mut Ctx, error: &str, status: u16) -> Step<T> {
    halt(ctx, json!({"ok": false, "error": error}), status)
}

/// The `catch (RuntimeException)` answers: the edge unreachable, or the store.
fn unavailable<T>(ctx: &mut Ctx) -> Step<T> {
    err(ctx, "Files no responde ahora. Intenta de nuevo en un momento.", 503)
}
fn store_down<T>(ctx: &mut Ctx) -> Step<T> {
    err(ctx, "El servicio no está disponible ahora. Intenta de nuevo.", 503)
}

macro_rules! store {
    ($ctx:expr, $e:expr) => {
        match step!($e) {
            Ok(v) => v,
            Err(StoreError) => return store_down($ctx),
        }
    };
}

/// `hfcLimit($bucket, $limit, $window, $key)`.
fn limit(ctx: &mut Ctx, bucket: &str, max: u32, window: u64, key: Option<&str>) -> Step<()> {
    let rate = step!(security::rate_allow_sliding(ctx, bucket, max, window, key));
    if !rate.allowed {
        return err(ctx, "Demasiadas peticiones seguidas. Espera un momento.", 429);
    }
    Step::Go(())
}

/// `hfcMask($id)`.
fn mask(id: &str) -> String {
    let chars: Vec<char> = id.chars().collect();
    let n = chars.len();
    if n <= 6 {
        return id.to_string();
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[n - 3..].iter().collect();
    format!("{head}{}{tail}", "•".repeat(6.min(n - 7)))
}

/// The bearer token: `Authorization: Bearer <token>` (`/^Bearer\s+(\S+)$/i`), else `X-Hashcod-Token` trimmed.
fn bearer(ctx: &Ctx) -> String {
    let header = server_var(ctx, "HTTP_AUTHORIZATION").unwrap_or_default();
    let ws = |c: char| matches!(c, ' ' | '\t' | '\n' | '\x0B' | '\x0C' | '\r');
    let h = crate::core::router_steps::pcre_dollar_body(&header);
    if h.len() > 6 && h.is_char_boundary(6) && h[..6].eq_ignore_ascii_case("bearer") {
        let rest = &h[6..];
        let token = rest.trim_start_matches(ws);
        if token.len() < rest.len() && !token.is_empty() && !token.contains(ws) {
            return token.to_string();
        }
    }
    match server_var(ctx, "HTTP_X_HASHCOD_TOKEN") {
        Some(t) => php_trim(&t).to_string(),
        None => String::new(),
    }
}

fn query_has_array(ctx: &Ctx) -> bool {
    ctx.query.split('&').any(|pair| crate::core::url_decode(pair.split_once('=').map_or(pair, |(k, _)| k)).contains('['))
}

/// `(string)($in[$k] ?? '')`.
fn field(body: &Value, k: &str) -> String {
    fc::php_strval(php_index(body, k).filter(|v| !v.is_null()))
}

/// What the terminal's edge call ended in.
enum Edge {
    Answer(hcs::EdgeResponse),
    /// `RuntimeException('files_cloud_unavailable')`.
    Down,
}

/// `hcsCallOnce($action, $body)` with `hcsThrowOnUnavailable`: a transport failure is `Down`.
async fn call_once(state: &State, ctx: &Ctx, ip: &str, action: &str, body: Option<&Value>, account: hcs::AccountPro<'_>) -> Step<Edge> {
    match hcs::call_once(&state.edge, ctx, ip, action, body, account).await {
        Step::Go(r) => Step::Go(Edge::Answer(r)),
        Step::Halt(r) if r.status == 503 => Step::Go(Edge::Down),
        Step::Halt(r) => Step::Halt(r),
        Step::Php => Step::Php,
    }
}

/// `hfcEdge($action, $body, $auth)`: the call with the token's period, and the renewal of that period once when the
/// edge says it ended.
async fn edge_call(state: &State, ctx: &Ctx, ip: &str, action: &str, mut body: Map<String, Value>, uid: &str, period: &str) -> Step<Edge> {
    body.insert("token".into(), json!(period));
    let body = Value::Object(body);
    let account = hcs::AccountPro::Account { uid, pro_until: None };
    let Edge::Answer(first) = step!(call_once(state, ctx, ip, action, Some(&body), account).await) else { return Step::Go(Edge::Down) };
    if first.status == 403 && !period.is_empty() && period_expired(&first.raw) {
        let Edge::Answer(renewal) = step!(call_once(state, ctx, ip, "period.free", Some(&json!({"token": period})), hcs::AccountPro::NoAccount).await) else {
            return Step::Go(Edge::Down);
        };
        let data = step!(hcs::decode_php(&renewal.raw));
        if let Some(data) = data {
            if !pa::php_empty(php_index(&data, "ok")) && php_index(&data, "token") == Some(&json!(period)) {
                return call_once(state, ctx, ip, action, Some(&body), account).await;
            }
        }
    }
    Step::Go(Edge::Answer(first))
}

/// `hcsPeriodExpired($raw)`.
fn period_expired(raw: &[u8]) -> bool {
    matches!(hcs::decode_php(raw), Step::Go(Some(d)) if php_index(&d, "error") == Some(&json!("Tu plazo ha terminado. Renueva el acceso.")))
}

/// `hfcOwnFiles($auth)`: `(own files, every file of the list)`, or the 503 answer.
async fn own_files(state: &State, ctx: &mut Ctx, ip: &str, uid: &str, period: &str) -> Step<Result<(Vec<Value>, Vec<Value>), Reply>> {
    let list = match step!(call_once(state, ctx, ip, "files.list", None, hcs::AccountPro::NoAccount).await) {
        Edge::Answer(r) => step!(hcs::decode_php(&r.raw)),
        Edge::Down => return Step::Go(Err(hfc_json(ctx, &json!({"ok": false, "error": "Files no responde ahora. Intenta de nuevo en un momento."}), 503))),
    };
    let files = list.as_ref().filter(|l| !pa::php_empty(php_index(l, "ok"))).and_then(|l| php_index(l, "files")).filter(|f| f.is_object() || f.is_array());
    let Some(files) = files else {
        let r = hfc_json(ctx, &json!({"ok": false, "error": "Files no responde ahora. Intenta de nuevo."}), 503);
        return Step::Go(Err(r));
    };
    let all: Vec<Value> = crate::core::phpjson::values(files).into_iter().cloned().collect();
    let owned = step!(fc::owned_ids(ctx, uid, Some(period)));
    let mut out = Vec::new();
    for file in &all {
        if !(file.is_object() || file.is_array()) {
            continue;
        }
        let Some(Value::String(id)) = php_index(file, "id") else { continue };
        if !owned.contains(id) {
            continue;
        }
        let s = |k: &str| fc::php_strval(php_index(file, k).filter(|v| !v.is_null()));
        out.push(json!({"id": id, "name": s("name"), "size": php_intval(php_index(file, "size").unwrap_or(&Value::Null)), "type": s("type"), "uploadedAt": s("uploadedAt")}));
    }
    Step::Go(Ok((out, all)))
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if crate::core::env::shared_kv_enabled() || security::shared_state_configured() || query_has_array(ctx) {
        return Step::Php;
    }
    let now = auth::now();
    let method = ctx.method.as_str().to_ascii_uppercase();
    let post = method == "POST";

    // ---- What would end in PHP, decided before anything is counted or written.
    let body_peek = if post && ctx.body.len() <= MAX { step!(hcs::decode_php(&ctx.body)) } else { None };
    if let Some(b) = &body_peek {
        for k in ["action", "id", "code", "name", "label"] {
            if matches!(php_index(b, k), Some(Value::Number(n)) if n.as_i64().is_none()) {
                return Step::Php;
            }
        }
    }
    let action_peek = if post { body_peek.as_ref().map(|b| field(b, "action")).unwrap_or_default() } else { ctx.get("action").unwrap_or_default() };
    let token = bearer(ctx);
    let data_key = match secrets_data::data_key(&ctx.env) {
        Step::Go(k) => Some(k),
        _ => None,
    };
    let admin_key = {
        let mut k = String::new();
        for name in ["HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"] {
            let v = step!(crate::core::router_steps::secret_get(ctx, name, ""));
            if !php_trim(&v).is_empty() {
                k = v;
                break;
            }
        }
        k
    };
    if !token.is_empty() {
        if let Some(record) = step!(fc::auth_peek(ctx, &token, data_key.as_ref())) {
            let uid = record["uid"].as_str().unwrap_or("").to_string();
            let period = record["periodToken"].as_str().unwrap_or("").to_string();
            let fetches = action_peek == "download" || action_peek == "link";
            if fetches && !admin_key.is_empty() && !period.is_empty() {
                return Step::Php; // the accountPro assertion: accountProEnds() reads the account service
            }
            step!(fc::owned_ids(ctx, &uid, Some(&period)));
            let mut probe = pa::probe_copy(ctx);
            step!(raas_debt::not_blocked(&mut probe, Some(&uid)));
            if fetches {
                step!(raas_debt::no_download(&mut probe, Some(&uid)));
                step!(raas_debt::no_download(&mut probe, None));
            }
        }
    } else {
        let session = step!(auth::auth_session(ctx));
        let period = step!(auth::period_data(ctx));
        let period_token = match php_index(period.as_ref().unwrap_or(&Value::Null), "token") {
            Some(Value::Number(n)) if n.as_i64().is_none() => return Step::Php,
            other => fc::php_strval(other.filter(|v| !v.is_null())),
        };
        if let Some(s) = &session {
            if post && action_peek == "token.create" && !period_token.is_empty() && data_key.is_none() {
                return Step::Php;
            }
            step!(fc::tokens(ctx, &s.uid));
            step!(fc::owned_ids(ctx, &s.uid, Some(&period_token)));
        }
    }

    // ---- The API, in PHP's order.
    step!(pa::bootstrap_status(ctx));
    let mut input = Value::Array(Vec::new());
    if post {
        if pa::content_length(ctx) > MAX as i64 {
            return err(ctx, "Solicitud demasiado grande.", 413);
        }
        match body_peek {
            Some(b) => input = b,
            None => return err(ctx, "Solicitud no válida.", 400),
        }
    }
    let action = if method == "GET" { ctx.get("action").unwrap_or_default() } else { field(&input, "action") };
    let ip = step!(security::client_ip(ctx));

    // ——— terminal ———
    if !token.is_empty() {
        step!(limit(ctx, "files-cli-ip", 240, 600, None));
        let Some(record) = store!(ctx, fc::auth(ctx, &token, data_key.as_ref(), now)) else {
            return halt(ctx, json!({"ok": false, "reason": "token", "error": "Token no válido o revocado. Crea uno nuevo en la plataforma (Files › Terminal)."}), 401);
        };
        let token_id = fc::php_strval(record.get("id").filter(|v| !v.is_null()));
        step!(limit(ctx, "files-cli-token", 180, 600, Some(&token_id)));
        let uid = record["uid"].as_str().unwrap_or("").to_string();
        let period = record["periodToken"].as_str().unwrap_or("").to_string();
        step!(raas_debt::not_blocked(ctx, Some(&uid)));
        if action == "download" || action == "link" {
            step!(raas_debt::no_download(ctx, Some(&uid)));
        }
        if method == "GET" && action == "whoami" {
            let dni = fc::php_strval(record.get("dni").filter(|v| !v.is_null()));
            let linked = step!(fc::owned_ids(ctx, &uid, Some(&period))).len();
            let label = record.get("label").filter(|v| !v.is_null()).cloned().unwrap_or(json!(""));
            let id = record.get("id").cloned().unwrap_or(Value::Null);
            return halt(ctx, json!({"ok": true, "dni": mask(&dni), "linked": linked, "token": {"id": id, "label": label}}), 200);
        }
        if method == "GET" && action == "files" {
            return match step!(own_files(state, ctx, &ip, &uid, &period).await) {
                Ok((files, _)) => halt(ctx, json!({"ok": true, "files": files}), 200),
                Err(r) => Step::Halt(r),
            };
        }
        if post && action == "download" {
            let (id, code) = (field(&input, "id"), field(&input, "code"));
            if !fc::valid_file_id(&id) || !step!(fc::owned_ids(ctx, &uid, Some(&period))).contains(&id) {
                return err(ctx, "Ese archivo no es de tu cuenta.", 404);
            }
            let mut body = Map::new();
            body.insert("id".into(), json!(id));
            body.insert("code".into(), json!(code));
            let response = match step!(edge_call(state, ctx, &ip, "files.download", body, &uid, &period).await) {
                Edge::Answer(r) => r,
                Edge::Down => return unavailable(ctx),
            };
            if response.status == 200 {
                step!(raas_debt::no_download(ctx, None));
                return hcs::forward(std::mem::take(&mut ctx.out), &response, hcs::Download::DebtCleared);
            }
            let data = step!(hcs::decode_php(&response.raw));
            let error = if response.status == 401 {
                "Código incorrecto: usa el código exacto de ese archivo.".to_string()
            } else {
                match data.as_ref().and_then(|d| php_index(d, "error")) {
                    Some(Value::String(e)) => e.clone(),
                    _ => "No se pudo descargar el archivo.".to_string(),
                }
            };
            let status = if response.status >= 400 { response.status } else { 502 };
            return err(ctx, &error, status);
        }
        if post && action == "link" {
            step!(limit(ctx, "files-cli-link", 20, 600, Some(&uid)));
            let name = php_trim(&field(&input, "name")).to_string();
            let code = field(&input, "code");
            if name.is_empty() || name.chars().count() > 255 || code.is_empty() {
                return err(ctx, "Escribe el nombre exacto del archivo y su código.", 400);
            }
            let (own, all) = match step!(own_files(state, ctx, &ip, &uid, &period).await) {
                Ok(v) => v,
                Err(r) => return Step::Halt(r),
            };
            let owned_ids: Vec<&Value> = own.iter().map(|f| &f["id"]).collect();
            let candidates: Vec<&Value> = all
                .iter()
                .filter(|f| {
                    (f.is_object() || f.is_array())
                        && php_index(f, "name") == Some(&json!(name))
                        && !owned_ids.contains(&php_index(f, "id").filter(|v| !v.is_null()).unwrap_or(&json!("")))
                })
                .collect();
            for file in candidates.iter().take(5) {
                let file_id = fc::php_strval(php_index(file, "id").filter(|v| !v.is_null()));
                let mut body = Map::new();
                body.insert("id".into(), json!(file_id));
                body.insert("code".into(), json!(code));
                let response = match step!(edge_call(state, ctx, &ip, "files.download", body, &uid, &period).await) {
                    Edge::Answer(r) => r,
                    Edge::Down => return unavailable(ctx),
                };
                if response.status == 200 {
                    store!(ctx, fc::link(ctx, &uid, &file_id));
                    let raw_id = php_index(file, "id").cloned().unwrap_or(Value::Null);
                    return halt(ctx, json!({"ok": true, "linked": {"id": raw_id, "name": name}}), 200);
                }
            }
            let error = if candidates.is_empty() { "No hay ningún archivo sin vincular con ese nombre exacto." } else { "El código no corresponde a ningún archivo con ese nombre." };
            return err(ctx, error, 404);
        }
        return err(ctx, "Acción no válida.", 400);
    }

    // ——— platform (the account's session, same page) ———
    if !auth::origin_allowed(ctx) && (post || server_var(ctx, "HTTP_ORIGIN").is_some()) {
        return err(ctx, "Same-origin request required.", 403);
    }
    if !server_var(ctx, "HTTP_X_REQUESTED_WITH").unwrap_or_default().eq_ignore_ascii_case("XMLHttpRequest") {
        return err(ctx, "Same-origin request required.", 403);
    }
    let Some(session) = step!(auth::auth_session(ctx)) else {
        return halt(ctx, json!({"ok": false, "reason": "signin_required", "error": "Inicia sesión para usar tus archivos desde el terminal."}), 401);
    };
    if session.guest_until > 0 {
        return halt(ctx, json!({"ok": false, "reason": "guest", "error": "Las cuentas de invitado no pueden usar el terminal."}), 403);
    }
    let uid = session.uid.clone();
    let period = step!(auth::period_data(ctx));
    let period_token = fc::php_strval(php_index(period.as_ref().unwrap_or(&Value::Null), "token").filter(|v| !v.is_null()));
    let origin = fc::origin(ctx);
    let run_cmd = format!("npx -y {origin}/npm/hashcod-files.tgz");
    let package = json!({"name": fc::PACKAGE, "version": fc::VERSION, "tarball": format!("{origin}/npm/hashcod-files.tgz"), "run": run_cmd});
    if method == "GET" && action == "status" {
        step!(limit(ctx, "files-cli-status", 120, 600, Some(&uid)));
        let tokens = step!(fc::tokens(ctx, &uid));
        let linked = step!(fc::owned_ids(ctx, &uid, Some(&period_token))).len();
        return halt(ctx, json!({"ok": true, "package": package, "tokens": tokens, "linked": linked, "maxTokens": fc::MAX_TOKENS}), 200);
    }
    if post && action == "token.create" {
        step!(limit(ctx, "files-cli-create", 10, 600, Some(&uid)));
        let raw: String = field(&input, "label").chars().filter(|c| !matches!(*c as u32, 0..=0x1f | 0x7f)).collect();
        let label = php_trim(&raw);
        let label: String = (if label.is_empty() { "Mi computadora" } else { label }).chars().take(40).collect();
        let created = step!(fc::create_token(ctx, &uid, &session.email, &period_token, &label, data_key.as_ref(), now));
        return match created {
            CreateResult::Created { token, id } => {
                let tokens = step!(fc::tokens(ctx, &uid));
                halt(ctx, json!({"ok": true, "token": token, "id": id, "login": format!("{run_cmd} login {token}"), "tokens": tokens}), 200)
            }
            CreateResult::Full => err(ctx, &format!("Tienes {} tokens: revoca uno antes de crear otro.", fc::MAX_TOKENS), 409),
            CreateResult::Store => store_down(ctx),
        };
    }
    if post && action == "token.revoke" {
        let id = field(&input, "id");
        let shaped = id.len() == 12 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if !shaped || !store!(ctx, fc::revoke(ctx, &uid, &id, now)) {
            return err(ctx, "Ese token no existe.", 404);
        }
        let tokens = step!(fc::tokens(ctx, &uid));
        return halt(ctx, json!({"ok": true, "tokens": tokens}), 200);
    }
    err(ctx, "Acción no válida.", 400)
}

#[cfg(test)]
mod tests;
