//! `/api/hashcod-cloud`, moved from hashcod-cloud-api.php (with hashcod-cloud-lib.php and hashcod-cloud-s3.php,
//! `core::hashcod_cloud`): `GET ?action=status|list|download` and `POST` (multipart) `upload` against the platform's
//! S3-compatible bucket, signed with AWS Signature V4 exactly as PHP signs.
//!
//! router.php dispatches it right after the gates and rewrites `REQUEST_URI` to `/api/admin-device/status` first. A
//! download streams the object as PHP's curl writes it to `php://output` (`core::fifo_body`); PHP sets no Content-Type,
//! so its default `text/html; charset=UTF-8` goes out, and a failed fetch is a 404 only while PHP's built-in server still
//! held the output (fewer than 4096 bytes).
//!
//! `Step::Php` (before anything is counted or written): array parameters in the query, a Host that is not UTF-8, a
//! setting only PHP reads, a POST body this module does not read exactly as PHP does (or larger than 2 MiB, which
//! PHP's `upload_max_filesize` could refuse), and an access check (`platformProActive`, `platformPaidGuard`,
//! `raasDebtNoDownload`) that needs what only PHP reaches.

use serde_json::{json, Value};

use crate::core::hashcod_cloud as hc;
use crate::core::multipart::{self, Form};
use crate::core::platform_access as pa;
use crate::core::router_steps::php_string;
use crate::core::{auth, fifo_body, gates, raas_debt, security, Ctx, Reply, Step};
use crate::{step, State};

pub const PATH: &str = "/api/hashcod-cloud";
/// Uploads up to this size are answered here; larger ones (PHP's ini limits decide them) go to PHP unread.
const MAX_BODY: usize = 2 * 1_048_576;

pub fn route_for(path: &str) -> Option<super::Route> {
    (path == PATH).then_some(super::Route { handler: handle, max_body: MAX_BODY })
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> super::Fut<'a> {
    Box::pin(run(state, ctx))
}

fn halt<T>(ctx: &mut Ctx, payload: Value, status: u16) -> Step<T> {
    Step::Halt(std::mem::take(&mut ctx.out).hcs_json(&payload, status))
}

fn fail<T>(ctx: &mut Ctx, error: &str, status: u16) -> Step<T> {
    halt(ctx, json!({"ok": false, "error": error}), status)
}

fn query_has_array(ctx: &Ctx) -> bool {
    ctx.query.split('&').any(|pair| crate::core::url_decode(pair.split_once('=').map_or(pair, |(k, _)| k)).contains('['))
}

/// `$_POST` as PHP fills it: a form body (multipart or urlencoded), else empty. `Err` where PHP might read it otherwise.
fn post_form(ctx: &Ctx) -> Result<Form, ()> {
    let ct = ctx.header("content-type").unwrap_or_default();
    if multipart::is_multipart(&ct) {
        return multipart::parse(&ct, &ctx.body).map_err(|_| ());
    }
    if ct.len() >= 33 && ct[..33].eq_ignore_ascii_case("application/x-www-form-urlencoded") {
        let raw = std::str::from_utf8(&ctx.body).map_err(|_| ())?;
        if raw.split('&').any(|p| crate::core::url_decode(p.split_once('=').map_or(p, |(k, _)| k)).contains('[')) {
            return Err(());
        }
        return Ok(Form { fields: crate::core::parse_query(raw), files: Default::default() });
    }
    Ok(Form::default())
}

/// `hcloudOwnerId()`: `None` without a period token; `Php` where PHP would cast a float.
fn owner_id(ctx: &Ctx) -> Step<Option<String>> {
    let data = step!(auth::period_data(ctx));
    let token = data.as_ref().and_then(|d| d.get("token"));
    let Some(token) = php_string(token) else { return Step::Php };
    Step::Go((!token.is_empty()).then(|| gates::sha256_hex(token.as_bytes())))
}

/// `platformPeriodActive() && platformProActive()`.
fn can_upload(ctx: &Ctx) -> Step<bool> {
    if !step!(gates::period_active(ctx)) {
        return Step::Go(false);
    }
    gates::pro_active(ctx)
}

async fn run(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if query_has_array(ctx) {
        return Step::Php;
    }
    step!(pa::host(ctx));
    let method = ctx.method.as_str().to_string();
    let form = if method == "POST" {
        match post_form(ctx) {
            Ok(f) => f,
            Err(()) => return Step::Php,
        }
    } else {
        Form::default()
    };
    let action = if method == "GET" {
        ctx.get("action").unwrap_or_else(|| "status".into())
    } else {
        form.fields.get("action").cloned().unwrap_or_else(|| "upload".into())
    };
    // What PHP alone can answer, decided before anything is counted.
    let cfg = step!(hc::config(&ctx.env));
    step!(owner_id(ctx));
    if method == "GET" || method == "POST" {
        let probe = pa::probe_copy(ctx);
        match action.as_str() {
            "status" => {
                step!(can_upload(&probe));
            }
            "download" => {
                let mut p = probe;
                if let Step::Php = raas_debt::no_download(&mut p, None) {
                    return Step::Php;
                }
            }
            "upload" if method == "POST" => {
                let mut p = probe;
                if let Step::Php = gates::platform_paid_guard(state, &mut p).await {
                    return Step::Php;
                }
            }
            _ => {}
        }
    }

    if method != "GET" && method != "POST" {
        return fail(ctx, "Method not allowed.", 405);
    }
    if !auth::origin_allowed(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    if pa::cross_site(ctx) {
        return fail(ctx, "Same-origin request required.", 403);
    }
    step!(pa::bootstrap_status(ctx));
    step!(gates::policy_consent_guard(ctx));

    if action == "status" {
        let can = step!(can_upload(ctx));
        return halt(ctx, json!({"ok": true, "configured": cfg.is_some(), "canUpload": can}), 200);
    }
    let Some(owner) = step!(owner_id(ctx)) else { return fail(ctx, "Recarga la plataforma antes de usar Hashcod Cloud.", 409) };
    let Some(cfg) = cfg else {
        return halt(ctx, json!({"ok": false, "code": "not_configured", "error": "El administrador todavía no configuró el almacenamiento de Hashcod Cloud."}), 503);
    };

    if action == "list" {
        let rate = step!(security::rate_allow_sliding(ctx, "hcloud_list", 30, 60, None));
        if !rate.allowed {
            return fail(ctx, "Demasiados intentos. Espera un minuto.", 429);
        }
        let mut items: Vec<hc::Item> = hc::list(&cfg, &hc::prefix(&owner)).await;
        items.sort_by(|a, b| b.last_modified.as_bytes().cmp(a.last_modified.as_bytes()));
        let files: Vec<Value> = items.iter().map(|it| json!({"key": it.key, "filename": hc::key_filename(&it.key), "size": it.size, "lastModified": it.last_modified})).collect();
        return halt(ctx, json!({"ok": true, "files": files}), 200);
    }

    if action == "download" {
        let rate = step!(security::rate_allow_sliding(ctx, "hcloud_download", 30, 60, None));
        if !rate.allowed {
            return fail(ctx, "Demasiados intentos. Espera un minuto.", 429);
        }
        let key = ctx.get("key").unwrap_or_default();
        if key.is_empty() || !hc::owns_key(&owner, &key) {
            return fail(ctx, "Archivo no encontrado.", 404);
        }
        step!(raas_debt::no_download(ctx, None));
        let mut r = std::mem::take(&mut ctx.out);
        r.header("Content-Disposition", format!("attachment; filename=\"{}\"", hc::addslashes(&hc::key_filename(&key))));
        r.header("Cache-Control", "private, no-store");
        r.header("X-Content-Type-Options", "nosniff");
        return Step::Go(download(r, cfg, key).await);
    }

    if action != "upload" {
        return fail(ctx, "Acción no soportada.", 400);
    }
    if method != "POST" {
        return fail(ctx, "Method not allowed.", 405);
    }
    step!(gates::platform_paid_guard(state, ctx).await);
    let rate = step!(security::rate_allow_sliding(ctx, "hcloud_upload", 20, 60, None));
    if !rate.allowed {
        return fail(ctx, "Demasiados intentos. Espera un minuto.", 429);
    }
    let Some(file) = form.files.get("file").filter(|f| f.error == 0) else { return fail(ctx, "No se recibió ningún archivo.", 400) };
    let size = file.data.len();
    if size == 0 || size > 500 * 1024 * 1024 {
        return fail(ctx, "El archivo debe pesar entre 1 byte y 500 MB.", 413);
    }
    if file.name.is_empty() {
        return fail(ctx, "El archivo no tiene nombre.", 400);
    }
    let content_type = if file.content_type.is_empty() || file.content_type == "0" { "application/octet-stream".to_string() } else { file.content_type.clone() };
    let ms = (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0) * 1000.0) as i64;
    let mut rand = [0u8; 6];
    getrandom::getrandom(&mut rand).expect("the OS random source is available");
    let key = hc::build_key(&owner, &file.name, ms, &rand);
    if !hc::put(&cfg, &key, file.data.clone(), &content_type).await {
        return fail(ctx, "No se pudo guardar el archivo. Intenta de nuevo.", 502);
    }
    let last = crate::core::router_steps::gmdate_c(auth::now()).unwrap_or_default().replace("+00:00", "Z");
    halt(ctx, json!({"ok": true, "file": {"key": key, "filename": file.name, "size": size, "lastModified": last}}), 200)
}

/// `hcloudGetToStream($cfg, $key, fopen('php://output', 'wb'))` then `if ($status !== 200) http_response_code(404)`: the
/// object's bytes go out as they arrive; a transfer that ends without a 200 is a 404 as long as PHP's built-in server
/// still held its output (fewer than 4096 bytes). No Content-Type was set: PHP's default goes out.
async fn download(mut r: Reply, cfg: hc::Config, key: String) -> Reply {
    use http_body_util::BodyExt;
    r = crate::core::router_steps::with_default_content_type(r);
    let signed = hc::sign(&cfg, "GET", &key, &[], "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", &[], auth::now());
    let Some(resp) = hc::send(&signed, "GET", Vec::new()).await else {
        r.status = 404;
        return r;
    };
    let status = resp.status().as_u16();
    let mut body = resp.into_body();
    // PHP's built-in server holds the first 4095 bytes of output: until 4096 are written, the 404 set after the transfer
    // still replaces the 200; from then on the status already went out as 200.
    let mut first = Vec::new();
    let mut ended = false;
    while first.len() < 4096 {
        match tokio::time::timeout(hc::TOTAL, body.frame()).await {
            Ok(Some(Ok(f))) => {
                if let Ok(d) = f.into_data() {
                    first.extend_from_slice(&d);
                }
            }
            _ => {
                ended = true;
                break;
            }
        }
    }
    if ended {
        if status != 200 && first.len() < 4096 {
            r.status = 404;
        }
        r.body = first;
        return r;
    }
    r.status = 200;
    let producer = move |w: &mut dyn std::io::Write| {
        if !fifo_body::write_all(w, &first) {
            return;
        }
        let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() else { return };
        rt.block_on(async move {
            while let Ok(Some(Ok(f))) = tokio::time::timeout(hc::TOTAL, body.frame()).await {
                if let Ok(d) = f.into_data() {
                    if !fifo_body::write_all(w, &d) {
                        return;
                    }
                }
            }
        });
    };
    fifo_body::stream_into(&mut r, producer);
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routes() {
        assert!(route_for(PATH).is_some());
        assert!(route_for("/api/hashcod-cloud/x").is_none());
    }
}
