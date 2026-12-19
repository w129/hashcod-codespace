//! `/api/hashcod-send`, moved from hashcod-send-api.php (with hashcod-send-lib.php, `core::hashcod_send`): Hashcod Send's
//! chunk uploads, finish, note, delete and status for the sender, and open / file (with Range) for the receiver.
//!
//! router.php dispatches it right after the gates and rewrites `REQUEST_URI` to `/api/admin-device/status`, so
//! `securityBootstrap('api')` sees that path. Stored parts are PHP's files or Storage objects (`supabaseStorageUpload`,
//! `core::supabase_rest`); a download streams them part by part (`core::fifo_body`), as PHP echoes and flushes each.
//!
//! `Step::Php` (decided before anything is counted or written): the shared Redis state configured (meta records and
//! rate counters live there), array parameters in the query, an env file or a setting only PHP reads, `create` (its
//! chunk size comes from PHP's ini: `upload_max_filesize`, `post_max_size`), the first chunk of a file (PHP sniffs its
//! type with finfo), a chunk whose size PHP's upload limits could refuse (empty, or larger than the package's chunk
//! size), a multipart body this module does not read exactly as PHP does, a meta record whose shape is not PHP's, a
//! JSON field that is a float where PHP would print it, a Range number past 18 digits, and a download whose
//! `raasDebtNoDownload()` needs what only PHP reaches.

use std::path::PathBuf;

use serde_json::{json, Value};

use crate::core::hashcod_send::{self as hs, PartSource};
use crate::core::multipart::{self, Form};
use crate::core::platform_access as pa;
use crate::core::router_steps::{php_index, php_intval, php_intval_str, php_string};
use crate::core::supabase_rest::{self as sbr, Supabase};
use crate::core::{auth, fifo_body, gates, hcs, raas_debt, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/hashcod-send";
/// A chunk is at most 8 MiB plus its form fields; larger bodies go to PHP unread.
const MAX_BODY: usize = 8 * 1_048_576 + 1_048_576;

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: MAX_BODY })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

fn json_halt<T>(ctx: &mut Ctx, payload: Value, status: u16) -> Step<T> {
    Step::Halt(std::mem::take(&mut ctx.out).hcs_json(&payload, status))
}

fn fail<T>(ctx: &mut Ctx, error: &str, status: u16) -> Step<T> {
    json_halt(ctx, json!({"ok": false, "error": error}), status)
}

fn query_has_array(ctx: &Ctx) -> bool {
    ctx.query.split('&').any(|pair| crate::core::url_decode(pair.split_once('=').map_or(pair, |(k, _)| k)).contains('['))
}

/// The request's inputs as `$input($key)` reads them.
enum Input {
    Get,
    Form(Form),
    Json(Value),
}

impl Input {
    /// `$input($key)`; `None` where PHP would print a float.
    fn get(&self, ctx: &Ctx, key: &str) -> Option<String> {
        match self {
            Input::Get => Some(ctx.get(key).unwrap_or_default()),
            Input::Form(f) => Some(f.fields.get(key).cloned().unwrap_or_default()),
            Input::Json(body) => match php_index(body, key) {
                Some(v @ (Value::String(_) | Value::Bool(_) | Value::Number(_))) => php_string(Some(v)),
                _ => Some(String::new()),
            },
        }
    }
}

fn random_one_in(n: u32) -> bool {
    let mut b = [0u8; 4];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    u32::from_le_bytes(b) % n == 0
}

/// `hsendMetaRead($code)`: `Err` for a record whose shape is not PHP's.
async fn meta_read(ctx: &Ctx, sb: &mut Option<Supabase>, code: &str) -> Result<Option<Value>, ()> {
    let app = ctx.env.app_dir.clone();
    let Some(meta) = hs::meta_peek(&app, code)? else { return Ok(None) };
    if hs::int(&meta, "expiresAt") <= auth::now() {
        hs::delete(&app, sb, code, Some(&meta)).await;
        return Ok(None);
    }
    Ok(Some(meta))
}

/// `preg_match('/^bytes=(\d*)-(\d*)$/', $range, $m)`.
fn range_groups(range: &str) -> Option<(String, String)> {
    let r = crate::core::router_steps::pcre_dollar_body(range);
    let rest = r.strip_prefix("bytes=")?;
    let (a, b) = rest.split_once('-')?;
    if !a.bytes().all(|c| c.is_ascii_digit()) || !b.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some((a.to_string(), b.to_string()))
}

/// `preg_replace('/[^A-Za-z0-9._ -]+/', '_', $name) ?: 'archivo'`.
fn ascii_name(name: &str) -> String {
    let mut out = String::new();
    let mut in_run = false;
    for b in name.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b' ' | b'-') {
            out.push(b as char);
            in_run = false;
        } else if !in_run {
            out.push('_');
            in_run = true;
        }
    }
    if out.is_empty() || out == "0" { "archivo".into() } else { out }
}

/// What the request needs PHP for, decided before anything is counted or written.
async fn needs_php(state: &State, ctx: &Ctx, input: &Input, sb: &mut Option<Supabase>) -> Step<()> {
    let Some(action) = input.get(ctx, "action") else { return Step::Php };
    for key in ["code", "ownerToken", "index", "offset", "disposition"] {
        if input.get(ctx, key).is_none() {
            return Step::Php;
        }
    }
    match action.as_str() {
        "create" => return Step::Php,
        "chunk" => {
            let Input::Form(form) = input else { return Step::Go(()) };
            let code = hs::normalize_code(&input.get(ctx, "code").unwrap_or_default());
            let app = ctx.env.app_dir.clone();
            let meta = match hs::meta_peek(&app, &code) {
                Err(()) => return Step::Php,
                Ok(m) => m,
            };
            let Some(meta) = meta.filter(|m| hs::int(m, "expiresAt") > auth::now()) else { return Step::Go(()) };
            if !hs::owner_valid(&meta, &input.get(ctx, "ownerToken").unwrap_or_default()) {
                return Step::Go(());
            }
            let Some(file) = form.files.get("chunk").filter(|f| f.error == 0) else { return Step::Go(()) };
            let chunk = hs::chunk_of(&meta);
            let size = file.data.len() as i64;
            if size == 0 || size > chunk || ctx.body.len() as i64 > chunk + 65536 {
                return Step::Php;
            }
            let index = php_intval_str(&input.get(ctx, "index").unwrap_or_default());
            let offset = php_intval_str(&input.get(ctx, "offset").unwrap_or_default());
            if hs::chunk_check(&meta, index, offset, size) == Ok(0) {
                return Step::Php;
            }
        }
        "note" => {
            if let Input::Json(body) = input {
                if php_string(Some(php_index(body, "note").unwrap_or(&Value::Null))).is_none() {
                    return Step::Php;
                }
                if let Some(Value::Number(n)) = php_index(body, "baseRevision") {
                    if n.as_i64().is_none() && n.as_f64().is_none_or(|f| !f.is_finite() || f.abs() >= 9.2e18) {
                        return Step::Php;
                    }
                }
            }
        }
        "file" => {
            if let Some(range) = ctx.header("range") {
                if let Some((a, b)) = range_groups(&range) {
                    if a.len() > 18 || b.len() > 18 {
                        return Step::Php;
                    }
                }
            }
            let mut probe = pa::probe_copy(ctx);
            if let Step::Php = raas_debt::no_download(&mut probe, None) {
                return Step::Php;
            }
        }
        _ => {}
    }
    let _ = (state, sb);
    Step::Go(())
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if security::shared_state_configured() || query_has_array(ctx) {
        return Step::Php;
    }
    step!(pa::host(ctx));
    let cfg = step!(sbr::ready(&ctx.env));
    let mut sb = Some(Supabase::new(&ctx.env, cfg));
    let method = ctx.method.as_str().to_ascii_uppercase();
    let content_type = ctx.header("content-type").unwrap_or_default();
    let is_multipart = method == "POST" && multipart::is_multipart(&content_type);
    let input = if method == "GET" {
        Input::Get
    } else if is_multipart {
        match multipart::parse(&content_type, &ctx.body) {
            Ok(f) => Input::Form(f),
            Err(_) => return Step::Php,
        }
    } else if method == "POST" {
        match hcs::body(&pa::probe_copy(ctx)) {
            Step::Php => return Step::Php,
            Step::Go(b) => Input::Json(b),
            Step::Halt(_) => Input::Json(json!({})),
        }
    } else {
        Input::Get
    };
    if matches!(method.as_str(), "GET" | "POST") {
        step!(needs_php(state, ctx, &input, &mut sb).await);
        let mut probe = pa::probe_copy(ctx);
        if let Step::Php = gates::platform_period_guard(state, &mut probe, true, false).await {
            return Step::Php;
        }
    }

    if method != "GET" && method != "POST" {
        return fail(ctx, "Method not allowed.", 405);
    }
    if method == "POST" && !auth::origin_allowed(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    if pa::cross_site(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    step!(pa::bootstrap_status(ctx));
    step!(gates::platform_period_guard(state, ctx, true, true).await);
    if let Input::Json(_) = input {
        step!(hcs::body(ctx)); // hcsBody(): its 413 / 400 now
    }
    let get = |ctx: &Ctx, key: &str| input.get(ctx, key).unwrap_or_default();
    let action = get(ctx, "action");
    let app: PathBuf = ctx.env.app_dir.clone();
    if random_one_in(50) {
        hs::sweep_local(&app);
    }

    macro_rules! owned_or_fail {
        ($code:expr) => {{
            let meta = match meta_read(ctx, &mut sb, &$code).await {
                Err(()) => return Step::Php,
                Ok(m) => m,
            };
            let Some(meta) = meta else { return fail(ctx, "Ese paquete no existe o ya venció.", 404) };
            if !hs::owner_valid(&meta, &get(ctx, "ownerToken")) {
                return fail(ctx, "No eres quien creó este paquete.", 403);
            }
            meta
        }};
    }
    macro_rules! rate {
        ($bucket:expr, $limit:expr, $window:expr, $error:expr) => {{
            let rate = step!(security::rate_allow_sliding(ctx, $bucket, $limit, $window, None));
            if !rate.allowed {
                return fail(ctx, $error, 429);
            }
        }};
    }

    match action.as_str() {
        "chunk" => {
            let Input::Form(form) = &input else { return fail(ctx, "Envía el trozo como formulario.", 400) };
            let code = hs::normalize_code(&get(ctx, "code"));
            let meta = owned_or_fail!(code);
            rate!("hashcod_send_chunk", 6000, 600, "Demasiadas subidas. Espera unos minutos.");
            let Some(file) = form.files.get("chunk").filter(|f| f.error == 0) else { return fail(ctx, "El trozo no llegó completo.", 400) };
            let index = php_intval_str(&get(ctx, "index"));
            let offset = php_intval_str(&get(ctx, "offset"));
            let part = match hs::chunk_check(&meta, index, offset, file.data.len() as i64) {
                Ok(p) => p,
                Err(v) => {
                    let status = if v.get("code").and_then(Value::as_str) == Some("offset_mismatch") { 409 } else { 400 };
                    return json_halt(ctx, v, status);
                }
            };
            if part == 0 {
                return Step::Php; // never reached: decided above, before anything was counted
            }
            match hs::store_chunk(&app, &mut sb, &code, meta, index, offset, part, file.data.clone()).await {
                Err(v) => json_halt(ctx, v, 400),
                Ok((_, received)) => Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "index": index, "received": received}), 200)),
            }
        }
        "finish" => {
            let code = hs::normalize_code(&get(ctx, "code"));
            let meta = owned_or_fail!(code);
            match hs::finish(&app, &code, meta) {
                Err(v) => json_halt(ctx, v, 400),
                Ok(meta) => Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "package": hs::public_view(&code, &meta)}), 200)),
            }
        }
        "note" => {
            if method != "POST" {
                return fail(ctx, "Method not allowed.", 405);
            }
            let code = hs::normalize_code(&get(ctx, "code"));
            let meta = owned_or_fail!(code);
            rate!("hashcod_send_note", 60, 600, "Demasiados guardados seguidos. Espera un momento.");
            let body = match &input {
                Input::Json(b) => b.clone(),
                _ => json!({}),
            };
            let note = php_string(Some(php_index(&body, "note").unwrap_or(&Value::Null))).unwrap_or_default();
            let base = match php_index(&body, "baseRevision") {
                None | Some(Value::Null) => -1,
                Some(v) => php_intval(v),
            };
            match hs::set_note(&app, &code, meta, &note, base) {
                Err(v) => {
                    let status = if v.get("code").and_then(Value::as_str) == Some("stale_note") { 409 } else { 400 };
                    json_halt(ctx, v, status)
                }
                Ok(meta) => {
                    let view = hs::public_view(&code, &meta);
                    let payload = json!({"ok": true, "note": view["note"], "noteRevision": view["noteRevision"], "noteUpdatedAt": view["noteUpdatedAt"]});
                    Step::Go(std::mem::take(&mut ctx.out).hcs_json(&payload, 200))
                }
            }
        }
        "delete" => {
            if method != "POST" {
                return fail(ctx, "Method not allowed.", 405);
            }
            let code = hs::normalize_code(&get(ctx, "code"));
            let meta = owned_or_fail!(code);
            hs::delete(&app, &mut sb, &code, Some(&meta)).await;
            Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "deleted": true}), 200))
        }
        "status" => {
            let code = hs::normalize_code(&get(ctx, "code"));
            let meta = match meta_read(ctx, &mut sb, &code).await {
                Err(()) => return Step::Php,
                Ok(m) => m,
            };
            let payload = match meta {
                Some(meta) if hs::owner_valid(&meta, &get(ctx, "ownerToken")) => {
                    json!({"ok": true, "gone": false, "package": hs::public_view(&code, &meta), "downloads": hs::int(&meta, "downloads")})
                }
                _ => json!({"ok": true, "gone": true}),
            };
            Step::Go(std::mem::take(&mut ctx.out).hcs_json(&payload, 200))
        }
        "open" | "file" => {
            let limit = if action == "file" { 1500 } else { 60 };
            rate!("hashcod_send_lookup", limit, 600, "Demasiados intentos. Espera unos minutos.");
            let code = hs::normalize_code(&get(ctx, "code"));
            let meta = if code.is_empty() {
                None
            } else {
                match meta_read(ctx, &mut sb, &code).await {
                    Err(()) => return Step::Php,
                    Ok(m) => m,
                }
            };
            let Some(mut meta) = meta else {
                rate!("hashcod_send_miss", 15, 600, "Demasiados códigos incorrectos. Espera unos minutos.");
                return json_halt(ctx, json!({"ok": false, "code": "not_found", "error": "No hay ningún paquete con ese código, o ya venció."}), 404);
            };
            if action == "open" {
                return Step::Go(std::mem::take(&mut ctx.out).hcs_json(&json!({"ok": true, "package": hs::public_view(&code, &meta)}), 200));
            }
            let index = php_intval_str(&get(ctx, "index"));
            let entry = usize::try_from(index).ok().and_then(|i| hs::files(&meta).get(i)).cloned();
            let Some(entry) = entry.filter(|e| !crate::core::router_steps::php_empty(e.get("uploaded"))) else {
                return fail(ctx, "Ese archivo todavía no está disponible.", 404);
            };
            serve_file(ctx, &app, sb, &code, &mut meta, index, &entry, &get(ctx, "disposition")).await
        }
        _ => fail(ctx, "Acción no válida.", 400),
    }
}

#[allow(clippy::too_many_arguments)]
async fn serve_file(ctx: &mut Ctx, app: &std::path::Path, sb: Option<Supabase>, code: &str, meta: &mut Value, index: i64, entry: &Value, disposition: &str) -> Step<Reply> {
    let ty = entry.get("type").map(gates::php_str).unwrap_or_default();
    let viewer = hs::viewer(entry);
    let mode = if disposition == "inline" && hs::INLINE_TYPES.contains(&ty.as_str()) {
        "inline"
    } else if disposition == "text" && viewer == Some("code") {
        "text"
    } else {
        "attachment"
    };
    let size = hs::int(entry, "size");
    let (mut start, mut end, mut partial) = (0i64, size - 1, false);
    let range = gates::server_var(ctx, "HTTP_RANGE").unwrap_or_default();
    if mode == "inline" && size > 0 {
        if let Some((a, b)) = range_groups(&range) {
            if !a.is_empty() || !b.is_empty() {
                if a.is_empty() {
                    start = (size - php_intval_str(&b)).max(0);
                } else {
                    start = php_intval_str(&a);
                    if !b.is_empty() {
                        end = end.min(php_intval_str(&b));
                    }
                }
                if start > end || start >= size {
                    ctx.out.header("Content-Range", format!("bytes */{size}"));
                    return fail(ctx, "Rango no válido.", 416);
                }
                partial = true;
            }
        }
    }
    if mode == "attachment" {
        step!(raas_debt::no_download(ctx, None));
        if let Some(m) = meta.as_object_mut() {
            let downloads = m.get("downloads").map(php_intval).unwrap_or(0) + 1;
            m.insert("downloads".into(), json!(downloads));
        }
        hs::meta_write(app, code, meta);
    }
    let name = entry.get("name").map(gates::php_str).unwrap_or_default();
    let mut r = std::mem::take(&mut ctx.out);
    r.status = if partial { 206 } else { 200 };
    r.header("Content-Type", match mode {
        "inline" => ty.clone(),
        "text" => "text/plain; charset=utf-8".into(),
        _ => "application/octet-stream".into(),
    });
    r.header("Content-Length", (end - start + 1).max(0).to_string());
    r.header("Accept-Ranges", if mode == "inline" { "bytes" } else { "none" });
    if partial {
        r.header("Content-Range", format!("bytes {start}-{end}/{size}"));
    }
    r.header(
        "Content-Disposition",
        format!("{}; filename=\"{}\"; filename*=UTF-8''{}", if mode == "attachment" { "attachment" } else { "inline" }, ascii_name(&name), gates::rawurlencode(&name)),
    );
    r.header("Cache-Control", "private, no-store");
    r.header("X-Content-Type-Options", "nosniff");
    if ty != "application/pdf" {
        r.header("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
    }
    r.header("X-Frame-Options", "SAMEORIGIN");
    r.header("Cross-Origin-Resource-Policy", "same-origin");
    let plan = hs::stream_plan(app, code, meta, index, start, end);
    if plan.is_empty() {
        return Step::Go(r);
    }
    let legacy = meta.get("v").map(php_intval).unwrap_or(1) < 2;
    let cfg = sb.map(|s| s.cfg.clone());
    let env = ctx.env.clone();
    let producer = move |w: &mut dyn std::io::Write| {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build();
        let Ok(rt) = rt else { return };
        rt.block_on(async move {
            let sb = cfg.map(|c| Supabase::detached(&env, c));
            for (source, part_start, start, end) in plan {
                let data = match source {
                    PartSource::Local(path) => std::fs::read(&path).ok(),
                    PartSource::Cloud(object) => match &sb {
                        Some(sb) => {
                            let res = sb.storage_download(&object).await;
                            if res.ok { res.raw } else { None }
                        }
                        None => None,
                    },
                };
                let Some(data) = data else { return };
                if !fifo_body::write_all(w, &hs::emit_slice(&data, part_start, start, end, legacy)) {
                    return;
                }
            }
        });
    };
    fifo_body::stream_into(&mut r, producer);
    Step::Go(r)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers() {
        assert_eq!(ascii_name("año 2026/ñ.pdf"), "a_o 2026_.pdf");
        assert_eq!(ascii_name("ñ"), "_");
        assert_eq!(range_groups("bytes=0-99"), Some(("0".into(), "99".into())));
        assert_eq!(range_groups("bytes=-5"), Some(("".into(), "5".into())));
        assert_eq!(range_groups("bytes=1-2,3-4"), None);
        assert!(route_for(PATH).is_some() && route_for("/api/hashcod-sendx").is_none());
    }
}
