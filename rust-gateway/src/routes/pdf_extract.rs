//! `/api/pdf-extract`, `/api/pdf-extract/*` (pdf-extract.php, `pdfExtractHandleApi`, reached from api.php).
//! `GET /api/pdf-extract/status` says whether the OpenDataLoader extractor can run: its jar (`OPENDATALOADER_JAR`, by
//! default `/opt/opendataloader/opendataloader-pdf-cli.jar`) is a file and `<JAVA_BIN or java> -version` exits with 0,
//! the same program and arguments PHP runs. `POST /api/pdf-extract` answers its input errors here: no PDF received
//! (`$_FILES['file']` missing or not a successful upload; a body that is not multipart has none), a file that is not a
//! PDF (empty, or not starting with `%PDF-`), and pages that are not a list like `1,3,5-7`. Any other path or method
//! answers 404. `Cache-Control: no-store` JSON through `ob_gzhandler`, after `core::api_php::preamble`.
//!
//! PHP answers: a valid upload (its one-extraction-per-3-seconds limit lives in APCu, then the extraction itself runs
//! the jar), a multipart body `core::multipart` does not read plainly, and array syntax in the query.

use serde_json::{json, Value};

use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{gates, multipart, phpjson, Ctx, Reply, Step};
use crate::{step, State};

pub fn route_for(path: &str) -> Option<Route> {
    self_prelude(path).then_some(Route { handler: handle, max_body: 1 << 20 })
}

/// router.php's steps are run by the handler itself (`routes::self_prelude`).
pub fn self_prelude(path: &str) -> bool {
    path == "/api/pdf-extract" || path.starts_with("/api/pdf-extract/")
}

fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
}

fn getenv_or(name: &str, default: &str) -> String {
    let v = std::env::var(name).unwrap_or_default();
    let v = crate::core::env::php_trim(&v);
    if v.is_empty() { default.to_string() } else { v.to_string() }
}

/// `pdfExtractAvailable()`.
fn available() -> bool {
    let jar = getenv_or("OPENDATALOADER_JAR", "/opt/opendataloader/opendataloader-pdf-cli.jar");
    if !std::path::Path::new(&jar).is_file() {
        return false;
    }
    let java = getenv_or("JAVA_BIN", "java");
    std::process::Command::new(java)
        .arg("-version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// `pdfExtractParsePages($raw)` is false: a non-empty value (after `trim`) that is not up to 20 page items.
fn pages_invalid(raw: &[u8]) -> bool {
    let s = crate::core::php_text::trim(raw);
    if s.is_empty() {
        return false;
    }
    let item = |t: &[u8]| -> bool {
        let num = |n: &[u8]| (1..=5).contains(&n.len()) && n.iter().all(u8::is_ascii_digit);
        match t.iter().position(|&b| b == b'-') {
            Some(i) => num(&t[..i]) && num(&t[i + 1..]),
            None => num(t),
        }
    };
    let items: Vec<&[u8]> = s.split(|&b| b == b',').collect();
    !(items.len() <= 20 && items.iter().all(|t| item(t)))
}

enum Plan {
    Status,
    Error(u16, &'static str, &'static str),
    NotFound,
}

/// What `pdfExtractHandleUpload()` answers before its rate limit; `None` hands the request to PHP.
fn upload_plan(ctx: &Ctx) -> Option<Plan> {
    let ct = ctx.header("content-type").unwrap_or_default();
    let lower = ct.to_ascii_lowercase();
    let no_file = Plan::Error(400, "No se recibió el PDF.", "no_file");
    if !lower.contains("multipart") && !lower.contains("form-data") {
        return Some(no_file);
    }
    let mime = ct.split(';').next().unwrap_or("");
    if mime.to_ascii_lowercase() != mime {
        return None;
    }
    let parts = multipart::parse(&ctx.body, &multipart::boundary(&ct)?)?;
    let files: Vec<&multipart::Part> = parts.iter().filter(|p| p.name == "file" && p.filename.is_some()).collect();
    if files.len() > 1 || parts.iter().filter(|p| p.filename.is_some()).count() > 20 {
        return None;
    }
    let Some(file) = files.first() else { return Some(no_file) };
    if file.filename.as_deref() == Some("") {
        return Some(no_file);
    }
    if !file.data.starts_with(b"%PDF-") {
        return Some(Plan::Error(400, "El archivo debe ser un PDF de hasta 25 MB.", "bad_file"));
    }
    let pages = parts.iter().rev().find(|p| p.name == "pages" && p.filename.is_none()).map(|p| p.data.clone()).unwrap_or_default();
    if pages_invalid(&pages) {
        return Some(Plan::Error(400, "Páginas no válidas. Ejemplo: 1,3,5-7", "bad_pages"));
    }
    None
}

async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method == hyper::Method::HEAD {
        return Step::Php; // PHP's built-in server answers HEAD itself (headers, no body)
    }
    step!(gates::router_prelude_gates_only(state, ctx).await);
    if api_php::needs_php(ctx) || api_php::query_bytes(&ctx.query).is_none() {
        return Step::Php;
    }
    let method = ctx.method.as_str();
    let plan = if ctx.path == "/api/pdf-extract/status" && method == "GET" {
        Plan::Status
    } else if ctx.path == "/api/pdf-extract" && method == "POST" {
        match upload_plan(ctx) {
            Some(p) => p,
            None => return Step::Php,
        }
    } else {
        Plan::NotFound
    };
    step!(api_php::preamble(state, ctx).await);
    let (status, payload): (u16, Value) = match plan {
        Plan::Status => (200, json!({"ok": true, "available": available()})),
        Plan::Error(s, error, code) => (s, json!({"ok": false, "error": error, "code": code})),
        Plan::NotFound => (404, json!({"ok": false, "error": "Ruta no encontrada"})),
    };
    let mut reply = std::mem::take(&mut ctx.out);
    reply.status = status;
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header("Cache-Control", "no-store");
    reply.body = phpjson::encode(&payload, phpjson::UNICODE);
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
