//! The administrator's routes that feed the dashboard (router.php, after `adminDeviceApi()`): the OpencriptG gate Caddy
//! asks before every `/admin/opencriptg/*` request, `adminRequire()` and then accounts (list, delete), statistics,
//! sign-ins, Pro and add-on grants, AI access requests, uploaded documents, the HIN Factory code, the rental codes; and
//! the dashboard page itself (`/hashcod-admin`, outside /api/: its handler runs router.php's earlier steps itself).
//!
//! The admin check is core::admin_session (exact, `Php` where PHP's session or database decides). Left to PHP, decided
//! before anything is written or sent:
//!   - every change to an account or a request once it is valid (the account service write, the hash-chained audit in
//!     the constancia database, PHP's cache invalidation): delete, Pro and add-on grant/revoke, AI request decisions;
//!     the invalid inputs, unknown accounts or requests and a missing service configuration are answered here;
//!   - the per-action passkey proof when dual entry is armed;
//!   - the uploaded documents' list and contents (the edge function, encrypted uploader details, Storage); their
//!     invalid id and missing storage key are answered here;
//!   - the methods router.php does not answer at these paths (it carries on to its later routes);
//!   - the statistics with the shared Redis cache configured; the HIN Factory code before its keypair exists.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::admin_session::{self as adm, Admin};
use crate::core::{admin_accounts as acc, admin_files as files, ai_access, gates, hin_factory_gate as hin, phpjson, rental_codes, router_steps, security, Ctx, Reply, Step};
use crate::{step, State};

const MAX_BODY: usize = 65_536;

const API: &[&str] = &[
    "/api/admin/accounts", "/api/admin/account-delete", "/api/admin/user-stats", "/api/admin/sessions", "/api/admin/pro-grant", "/api/admin/pro-revoke",
    "/api/admin/addon-grant", "/api/admin/addon-revoke", "/api/admin/ai-requests", "/api/admin/ai-request-decide", "/api/admin/uploaded-files",
    "/api/admin/uploaded-file", "/api/admin/rental-codes", "/api/admin/factory-gate", "/api/admin/opencriptg-gate",
];

fn is_page(sp: &str) -> bool {
    sp == "/hashcod-admin" || sp == "/hashcod-admin/"
}

pub fn route_for(path: &str) -> Option<Route> {
    let sp = gates::sync_path(path);
    (API.contains(&sp.as_str()) || is_page(&sp)).then_some(Route { handler: handle, max_body: MAX_BODY })
}

/// The dashboard page runs router.php's steps before its dispatch point itself.
pub fn self_prelude(path: &str) -> bool {
    is_page(&gates::sync_path(path))
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(async move {
        let head = ctx.method.as_str() == "HEAD";
        let mut admin = Admin::new();
        let out = serve(state, ctx, &mut admin).await;
        let out = admin.finish(ctx, out);
        router_steps::head_without_body(head, out)
    })
}

async fn serve(state: &State, ctx: &mut Ctx, admin: &mut Admin) -> Step<Reply> {
    let sp = gates::sync_path(&ctx.path);
    if is_page(&sp) {
        return page(state, ctx, admin).await;
    }
    if sp == "/api/admin/opencriptg-gate" {
        return opencriptg_gate(ctx, admin);
    }
    step!(admin.require(ctx));
    let method = ctx.method.as_str().to_string();
    match sp.as_str() {
        "/api/admin/accounts" | "/api/admin/account-delete" => accounts(ctx, admin, &sp, &method).await,
        "/api/admin/uploaded-files" | "/api/admin/uploaded-file" => uploaded(ctx, &sp, &method).await,
        "/api/admin/ai-requests" | "/api/admin/ai-request-decide" => ai_requests(ctx, &sp, &method),
        "/api/admin/pro-grant" | "/api/admin/pro-revoke" if method == "POST" => pro(ctx, admin, &sp),
        "/api/admin/addon-grant" | "/api/admin/addon-revoke" if method == "POST" => addon(ctx, admin, &sp),
        "/api/admin/sessions" if method == "GET" => sessions(ctx).await,
        "/api/admin/user-stats" if method == "GET" => user_stats(ctx).await,
        "/api/admin/factory-gate" if method == "GET" => factory_gate(ctx),
        "/api/admin/rental-codes" if method == "GET" => rental(ctx),
        _ => Step::Php, // router.php goes on to its later routes
    }
}

/* ------------------------------------------------------------ helpers ------------------------------------------------------------ */

fn json_headers(ctx: &mut Ctx) {
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    ctx.out.header("Cache-Control", "no-store, private");
}

fn send(ctx: &mut Ctx, status: u16, body: Vec<u8>) -> Step<Reply> {
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.body = body;
    Step::Go(r)
}

/// `echo json_encode(['ok' => false, 'error' => $error], JSON_UNESCAPED_UNICODE)` with this status.
fn fail(ctx: &mut Ctx, status: u16, error: &str) -> Step<Reply> {
    send(ctx, status, phpjson::encode(&json!({"ok": false, "error": error}), phpjson::UNICODE))
}

/// `echo json_encode(['ok' => false, 'error' => 'Método no permitido'])` with 405.
fn not_allowed(ctx: &mut Ctx) -> Step<Reply> {
    send(ctx, 405, phpjson::encode(&json!({"ok": false, "error": "Método no permitido"}), phpjson::DEFAULT))
}

/// `$raw = file_get_contents('php://input', false, null, 0, 4097); json_decode($raw, true)` when at most 4096 bytes, as a
/// PHP array (`None`: not an array).
fn input(ctx: &Ctx) -> Step<Option<Value>> {
    if ctx.body.len() > 4096 {
        return Step::Go(None);
    }
    match phpjson::decode(&ctx.body) {
        Err(_) => Step::Php,
        Ok(v) => Step::Go(v.filter(phpjson::is_array)),
    }
}

/// `(string)($in[$key] ?? '')`.
fn field(input: &Value, key: &str) -> Step<String> {
    match phpjson::strval(phpjson::get(input, key)) {
        Ok(s) => Step::Go(s),
        Err(_) => Step::Php,
    }
}

/// `adminAccountsLoad($id, $email)` up to its first call to the account service: `Some((status, error))` when it ends
/// before that call; `None` when the account service decides (left to PHP by the callers).
fn load_precheck(ctx: &Ctx, id: &str) -> Step<Option<(u16, &'static str)>> {
    if !acc::valid_id_str(id) {
        return Step::Go(Some((400, "Cuenta no válida.")));
    }
    let key = step!(crate::core::platform_access::admin_key(ctx));
    let url = step!(acc::auth_url(ctx));
    if key.is_empty() || url.is_empty() {
        return Step::Go(Some((503, "No se pudo leer la cuenta."))); // hashcodAuthAdmin() answers status 0 without a call
    }
    Step::Go(None)
}

/// `accountProDays($plan, $days)`.
fn pro_days(plan: Option<&Value>, days: Option<&Value>) -> Option<i64> {
    match plan {
        Some(Value::String(p)) if p == "monthly" => Some(30),
        Some(Value::String(p)) if p == "yearly" => Some(365),
        Some(Value::String(p)) if p == "custom" => days.filter(|v| v.is_i64() || v.is_u64()).and_then(Value::as_i64).filter(|d| (1..=3650).contains(d)),
        _ => None,
    }
}

/// `ACCOUNT_ADDONS[$addon][1]` (the default days), for a known add-on.
fn addon_default(addon: &str) -> Option<i64> {
    match addon {
        "psot" => Some(30),
        "jupyter" | "craft" => Some(365),
        _ => None,
    }
}

/* ------------------------------------------------------------ the OpencriptG gate ------------------------------------------------------------ */

fn opencriptg_gate(ctx: &mut Ctx, admin: &mut Admin) -> Step<Reply> {
    ctx.out.header("Cache-Control", "no-store, private");
    ctx.out.header("Vary", "Cookie");
    if step!(admin.credential_authorized(ctx)) {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 204;
        return Step::Go(router_steps::with_default_content_type(r));
    }
    let fwd = security::php_server_var(ctx, "HTTP_X_FORWARDED_METHOD").unwrap_or_else(|| "GET".into()).to_ascii_uppercase();
    let dest = security::php_server_var(ctx, "HTTP_SEC_FETCH_DEST").unwrap_or_default();
    if fwd == "GET" && (dest == "document" || dest == "iframe") {
        ctx.out.header("Location", "/");
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 302;
        return Step::Go(router_steps::with_default_content_type(r));
    }
    Step::Go(adm::json_reply(ctx, 403, &json!({"ok": false, "error": "Acceso administrativo restringido."})))
}

/* ------------------------------------------------------------ accounts ------------------------------------------------------------ */

async fn accounts(ctx: &mut Ctx, admin: &mut Admin, sp: &str, method: &str) -> Step<Reply> {
    json_headers(ctx);
    if sp == "/api/admin/accounts" && method == "GET" {
        let fetched = step!(acc::fetch_users(ctx).await);
        let Ok(out) = acc::accounts_list(fetched, crate::core::auth::now()) else { return Step::Php };
        let status = if phpjson::get(&out, "ok") == Some(&Value::Bool(true)) { 200 } else { 503 };
        return send(ctx, status, acc::encode_accounts(&out));
    }
    if sp == "/api/admin/account-delete" && method == "POST" {
        let Some(input) = step!(input(ctx)) else { return fail(ctx, 400, "Solicitud no válida.") };
        step!(admin.require_action(ctx));
        let id = step!(field(&input, "id"));
        step!(field(&input, "email"));
        return match step!(load_precheck(ctx, &id)) {
            Some((status, error)) => fail(ctx, status, error),
            None => Step::Php,
        };
    }
    not_allowed(ctx)
}

fn pro(ctx: &mut Ctx, admin: &mut Admin, sp: &str) -> Step<Reply> {
    json_headers(ctx);
    let Some(input) = step!(input(ctx)) else { return fail(ctx, 400, "Solicitud no válida.") };
    step!(admin.require_action(ctx));
    let id = step!(field(&input, "id"));
    step!(field(&input, "email"));
    if sp == "/api/admin/pro-grant" && pro_days(phpjson::get(&input, "plan"), phpjson::get(&input, "days")).is_none() {
        return fail(ctx, 400, "Plan no válido.");
    }
    match step!(load_precheck(ctx, &id)) {
        Some((status, error)) => fail(ctx, status, error),
        None => Step::Php,
    }
}

fn addon(ctx: &mut Ctx, admin: &mut Admin, sp: &str) -> Step<Reply> {
    json_headers(ctx);
    let Some(input) = step!(input(ctx)) else { return fail(ctx, 400, "Solicitud no válida.") };
    step!(admin.require_action(ctx));
    let id = step!(field(&input, "id"));
    step!(field(&input, "email"));
    let name = match phpjson::get(&input, "addon") {
        Some(Value::String(s)) => s.clone(),
        _ => String::new(),
    };
    if sp == "/api/admin/addon-grant" {
        // adminAddonDays($addon, $days)
        let valid = addon_default(&name).is_some()
            && match phpjson::get(&input, "days") {
                None => true,
                Some(d) => (d.is_i64() || d.is_u64()) && d.as_i64().is_some_and(|n| (1..=3650).contains(&n)),
            };
        if !valid {
            return fail(ctx, 400, "Herramienta o duración no válida.");
        }
    } else if addon_default(&name).is_none() {
        return fail(ctx, 400, "Herramienta no válida.");
    }
    match step!(load_precheck(ctx, &id)) {
        Some((status, error)) => fail(ctx, status, error),
        None => Step::Php,
    }
}

async fn sessions(ctx: &mut Ctx) -> Step<Reply> {
    let fetched = step!(acc::fetch_users(ctx).await);
    let Ok(report) = acc::sessions_report(fetched, crate::core::auth::now()) else { return Step::Php };
    let status = if phpjson::get(&report, "ok") == Some(&Value::Bool(true)) { 200 } else { 503 };
    json_headers(ctx);
    send(ctx, status, phpjson::encode(&report, phpjson::UNICODE_SLASHES))
}

async fn user_stats(ctx: &mut Ctx) -> Step<Reply> {
    // l8CacheGet/l8CacheSet: with Redis configured PHP reads and writes there.
    if security::shared_state_configured() {
        return Step::Php;
    }
    let url = step!(acc::auth_url(ctx));
    let key = acc::stats_cache_key(&url);
    let cached = gates::l8_cache_file_get(ctx, &key).filter(|c| phpjson::is_array(c) && phpjson::get(c, "ok") == Some(&Value::Bool(true)));
    let stats = match cached {
        Some(c) => c,
        None => {
            let fetched = step!(acc::fetch_users(ctx).await);
            match fetched {
                None => json!({"ok": false, "code": "unavailable", "error": "No se pudieron leer las cuentas. Revisa la conexión con Supabase y la clave de servicio."}),
                Some((users, truncated)) => {
                    let Ok(stats) = acc::user_stats(&users, crate::core::auth::now(), truncated) else { return Step::Php };
                    acc::l8_cache_file_set(ctx, &key, &stats, 60);
                    stats
                }
            }
        }
    };
    let status = if phpjson::get(&stats, "ok") == Some(&Value::Bool(true)) { 200 } else { 503 };
    json_headers(ctx);
    send(ctx, status, phpjson::encode(&stats, phpjson::UNICODE_SLASHES))
}

/* ------------------------------------------------------------ AI access requests ------------------------------------------------------------ */

fn ai_requests(ctx: &mut Ctx, sp: &str, method: &str) -> Step<Reply> {
    json_headers(ctx);
    if sp == "/api/admin/ai-requests" && method == "GET" {
        let rows = step!(ai_access::all_rows(ctx));
        // usort by ($r['createdAt'] ?? 0), newest first: only integer values are compared here.
        let mut keyed = Vec::with_capacity(rows.len());
        for r in rows {
            let k = match phpjson::get(&r, "createdAt") {
                None => 0,
                Some(Value::Number(n)) if n.as_i64().is_some() => n.as_i64().unwrap_or(0),
                Some(_) => return Step::Php,
            };
            let mut r = r;
            if let Value::Object(m) = &mut r {
                m.shift_remove("secretHash");
            } else {
                return Step::Php; // a list row: array_diff_key on numeric keys, not reproduced
            }
            keyed.push((k, r));
        }
        keyed.sort_by(|a, b| b.0.cmp(&a.0));
        let pending = keyed.iter().filter(|(_, r)| phpjson::get(r, "status") == Some(&json!("pending"))).count();
        let rows: Vec<Value> = keyed.into_iter().map(|(_, r)| r).collect();
        return send(ctx, 200, phpjson::encode(&json!({"ok": true, "requests": rows, "pending": pending}), phpjson::UNICODE_SLASHES));
    }
    if sp == "/api/admin/ai-request-decide" && method == "POST" {
        let Some(input) = step!(input(ctx)) else { return fail(ctx, 400, "Solicitud no válida.") };
        let id = step!(field(&input, "id"));
        let decision = step!(field(&input, "decision"));
        if decision != "approve" && decision != "reject" {
            return fail(ctx, 400, "Decisión no válida.");
        }
        let rows = step!(ai_access::all_rows(ctx));
        // ($r['id'] ?? '') === $id
        let Some(request) = rows.iter().find(|r| match phpjson::get(r, "id") {
            None => id.is_empty(),
            Some(Value::String(s)) => *s == id,
            Some(_) => false,
        }) else {
            return fail(ctx, 404, "La solicitud ya no existe.");
        };
        if phpjson::get(request, "status") != Some(&json!("pending")) {
            return fail(ctx, 409, "Esta solicitud ya fue resuelta.");
        }
        if decision == "approve" {
            let plan = match phpjson::get(&input, "plan") {
                None => phpjson::get(request, "plan").cloned().unwrap_or_else(|| json!("monthly")),
                Some(Value::String(s)) if s.is_empty() => phpjson::get(request, "plan").cloned().unwrap_or_else(|| json!("monthly")),
                Some(p) => p.clone(),
            };
            if pro_days(Some(&plan), phpjson::get(&input, "days")).is_none() {
                return fail(ctx, 400, "Plan no válido.");
            }
        }
        return Step::Php; // marking the request, the account service and the audit are PHP's
    }
    not_allowed(ctx)
}

/* ------------------------------------------------------------ uploaded documents ------------------------------------------------------------ */

async fn uploaded(ctx: &mut Ctx, sp: &str, method: &str) -> Step<Reply> {
    if method != "GET" {
        ctx.out.header("Content-Type", "application/json");
        return send(ctx, 405, r#"{"ok":false,"error":"Método no permitido"}"#.as_bytes().to_vec());
    }
    if sp == "/api/admin/uploaded-files" {
        let out = match step!(files_list(ctx).await) {
            Ok((files, storage)) => json!({"ok": true, "files": files, "canOpen": storage.is_ok(), "storageNote": storage.err().unwrap_or_default()}),
            Err(()) => json!({"ok": false, "error": "No se pudo leer la lista de documentos."}),
        };
        let status = if phpjson::get(&out, "ok") == Some(&Value::Bool(true)) { 200 } else { 503 };
        json_headers(ctx);
        return send(ctx, status, phpjson::encode(&out, phpjson::UNICODE_SLASHES));
    }
    if super::twindesk::query_has_array(ctx) {
        return Step::Php;
    }
    let id = ctx.get("id").unwrap_or_default();
    let mode = ctx.get("mode").unwrap_or_else(|| "attachment".into());
    // preg_match('/^fv_[A-Za-z0-9_-]{8,64}$/', $id): `$` also accepts one final newline.
    let body = id.strip_prefix("fv_").unwrap_or("");
    let valid = id.starts_with("fv_") && (8..=64).contains(&body.len()) && body.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if !valid {
        if id.ends_with('\n') {
            return Step::Php;
        }
        return Step::Go(files_json(ctx, 400, &json!({"ok": false, "error": "Documento no válido."})));
    }
    let (url, key) = match step!(storage_config(ctx)) {
        Err(reason) => return Step::Go(files_json(ctx, 503, &json!({"ok": false, "code": "storage_key_missing", "error": reason}))),
        Ok(pair) => pair,
    };
    let files = match step!(files_list(ctx).await) {
        Ok((files, _)) => files,
        Err(()) => Vec::new(),
    };
    let Some(file) = files.into_iter().find(|f| phpjson::get(f, "id").and_then(Value::as_str) == Some(id.as_str())) else {
        return Step::Go(files_json(ctx, 404, &json!({"ok": false, "error": "Ese documento no existe o fue eliminado."})));
    };
    let ty = phpjson::get(&file, "type").and_then(Value::as_str).unwrap_or("").to_string();
    let name = phpjson::get(&file, "name").and_then(Value::as_str).unwrap_or("").to_string();
    if ty.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Step::Php; // header() refuses such a value
    }
    let viewer = phpjson::get(&file, "viewer").and_then(Value::as_str).unwrap_or("").to_string();
    let mode = if mode == "inline" && files::INLINE.contains(&ty.as_str()) {
        "inline"
    } else if mode == "text" && viewer == "code" {
        "text"
    } else {
        "attachment"
    };
    let bytes = match step!(files::object(&url, &key, &id).await) {
        Ok(b) => b,
        Err(status) => {
            let error = if [400, 401, 403].contains(&status) { "La llave de servicio no tiene acceso al almacenamiento de Files." } else { "No se pudo leer el documento del almacenamiento." };
            return Step::Go(files_json(ctx, 502, &json!({"ok": false, "error": error})));
        }
    };
    let o = &mut ctx.out;
    o.header("Content-Type", match mode {
        "inline" => ty.clone(),
        "text" => "text/plain; charset=utf-8".into(),
        _ => "application/octet-stream".into(),
    });
    o.header("Content-Length", bytes.len().to_string());
    o.header(
        "Content-Disposition",
        format!("{}; filename=\"{}\"; filename*=UTF-8''{}", if mode == "attachment" { "attachment" } else { "inline" }, files::ascii_name(&name), crate::core::auth::raw_url_encode(&name)),
    );
    o.header("Cache-Control", "no-store, private");
    o.header("X-Content-Type-Options", "nosniff");
    o.header("Cross-Origin-Resource-Policy", "same-origin");
    o.header("X-Robots-Tag", "noindex");
    if ty != "application/pdf" {
        o.header("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
    }
    send(ctx, 200, bytes)
}

/// `adminFilesList()`: the files, and `adminFilesStorageConfig()` (`Err(reason)` without a usable key).
async fn files_list(ctx: &Ctx) -> Step<Result<(Vec<Value>, Result<(String, String), String>), ()>> {
    let files = match step!(files::list(ctx).await) {
        Ok(f) => f,
        Err(()) => return Step::Go(Err(())),
    };
    let storage = step!(storage_config(ctx));
    Step::Go(Ok((files, storage)))
}

/// adminFilesServe's `$json($payload, $status)`.
fn files_json(ctx: &mut Ctx, status: u16, payload: &Value) -> Reply {
    ctx.out.header("Content-Type", "application/json; charset=utf-8");
    ctx.out.header("Cache-Control", "no-store, private");
    let mut r = std::mem::take(&mut ctx.out);
    r.status = status;
    r.body = phpjson::encode(payload, phpjson::UNICODE);
    r
}

/// `'https://' . strtolower(parse_url($url)['host'])` when the host is not empty.
fn https_origin(url: &str, require_https: bool) -> String {
    match crate::core::auth::parse_url_scheme_host_port(url.as_bytes()) {
        Some((scheme, Some(host), _)) if !host.is_empty() && (!require_https || scheme.as_deref() == Some(b"https")) => {
            format!("https://{}", String::from_utf8_lossy(&host).to_ascii_lowercase())
        }
        _ => String::new(),
    }
}

/// `adminFilesStorageConfig()`: `Ok((url, key))` when a service key is usable, `Err(reason)` otherwise.
fn storage_config(ctx: &Ctx) -> Step<Result<(String, String), String>> {
    let origin = https_origin(&crate::core::hcs::edge_url(), true);
    if origin.is_empty() {
        return Step::Go(Err("No se conoce el proyecto de Files.".into()));
    }
    let get = |n: &str| ctx.env.secret(n).map(|v| crate::core::env::php_trim(&v).to_string());
    let Ok(direct) = get("HASHCOD_SHARED_CLOUD_SERVICE_KEY") else { return Step::Php };
    if !direct.is_empty() {
        return Step::Go(Ok((origin, direct)));
    }
    for (url_name, keys) in [("HASHCOD_AUTH_SUPABASE_URL", &["HASHCOD_AUTH_SUPABASE_SERVICE_KEY"][..]), ("SUPABASE_URL", &["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"][..])] {
        let Ok(url) = get(url_name) else { return Step::Php };
        let candidate = if url.is_empty() { String::new() } else { https_origin(&url, false) };
        if candidate != origin {
            continue;
        }
        for k in keys {
            let Ok(key) = get(k) else { return Step::Php };
            if !key.is_empty() {
                return Step::Go(Ok((origin.clone(), key)));
            }
        }
    }
    Step::Go(Err(format!(
        "Para ver los documentos sin código, el servidor necesita la llave de servicio del proyecto de Files ({origin}): agrega HASHCOD_SHARED_CLOUD_SERVICE_KEY en Railway, o usa HASHCOD_AUTH_SUPABASE_URL de ese mismo proyecto."
    )))
}

/* ------------------------------------------------------------ codes ------------------------------------------------------------ */

fn factory_gate(ctx: &mut Ctx) -> Step<Reply> {
    let key = step!(hin::secret_key(ctx));
    let now = crate::core::auth::now();
    let start = hin::window_start(now);
    let body = json!({"ok": true, "code": hin::code_for(&key, start), "expiresAt": start + hin::WINDOW_SECONDS, "windowSeconds": hin::WINDOW_SECONDS, "serverNow": now});
    json_headers(ctx);
    send(ctx, 200, phpjson::encode(&body, phpjson::UNICODE))
}

fn rental(ctx: &mut Ctx) -> Step<Reply> {
    let key = step!(rental_codes::signing_key(ctx));
    json_headers(ctx);
    ctx.out.header("Vary", "Cookie");
    let mut body = serde_json::Map::new();
    body.insert("ok".into(), json!(true));
    body.extend(rental_codes::current(&key, crate::core::auth::now()));
    send(ctx, 200, phpjson::encode(&Value::Object(body), phpjson::UNICODE_SLASHES))
}

/* ------------------------------------------------------------ the dashboard page ------------------------------------------------------------ */

async fn page(state: &State, ctx: &mut Ctx, admin: &mut Admin) -> Step<Reply> {
    let sp = gates::sync_path(&ctx.path);
    // router.php, in order, up to its dispatch of this page.
    step!(gates::project_hosts(ctx));
    if ctx.path.starts_with("//") {
        return Step::Php;
    }
    if let Some(reply) = gates::trace(ctx) {
        return Step::Halt(reply);
    }
    step!(gates::router_gates(state, ctx, &sp).await);
    step!(gates::pqa_permit(ctx, &sp));
    step!(security::bootstrap(ctx, "web"));
    if ctx.method.as_str() == "OPTIONS" {
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 204;
        return Step::Halt(router_steps::with_default_content_type(r));
    }
    // admin-dashboard.php
    if !step!(admin.credential_authorized(ctx)) {
        ctx.out.header("Cache-Control", "no-store, private");
        ctx.out.header("Location", "/");
        let mut r = std::mem::take(&mut ctx.out);
        r.status = 302;
        return Step::Go(router_steps::with_default_content_type(r));
    }
    let version = |file: &str| match std::fs::read(ctx.env.app_dir.join("components").join(file)) {
        Ok(bytes) if ctx.env.app_dir.join("components").join(file).is_file() => gates::sha256_hex(&bytes)[..12].to_string(),
        _ => "0".to_string(),
    };
    let (css, js) = (version("admin-dashboard.bundle.css"), version("admin-dashboard.bundle.js"));
    let o = &mut ctx.out;
    o.header("Content-Type", "text/html; charset=utf-8");
    o.header("Cache-Control", "no-store, private");
    o.header("Vary", "Cookie");
    o.header("X-Robots-Tag", "noindex, nofollow");
    o.header("Referrer-Policy", "no-referrer");
    o.header(
        "Content-Security-Policy",
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self'; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    let html = format!(
        "<!doctype html>\n<html lang=\"es\">\n<head>\n  <meta charset=\"utf-8\">\n  <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n  <meta name=\"robots\" content=\"noindex,nofollow\">\n  <title>Administración · Hashcod Codespace</title>\n  <link rel=\"icon\" href=\"/favicon.svg\" type=\"image/svg+xml\">\n  <link rel=\"stylesheet\" href=\"/components/admin-dashboard.bundle.css?v={css}\">\n</head>\n<body>\n  <div id=\"hashcodAdminRoot\"></div>\n  <noscript>Esta página necesita JavaScript.</noscript>\n  <script src=\"/components/admin-dashboard.bundle.js?v={js}\"></script>\n</body>\n</html>\n"
    );
    send(ctx, 200, html.into_bytes())
}

#[cfg(test)]
mod tests;
