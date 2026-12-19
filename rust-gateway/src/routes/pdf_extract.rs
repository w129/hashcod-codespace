//! `/api/pdf-extract` (PDF data extraction with OpenDataLoader PDF, a Java engine), moved from `pdf-extract.php`.
//!
//! In PHP, the single PHP process launched `java -jar opendataloader-pdf-cli.jar` and sat waiting for it (half a second for a
//! small PDF, up to 60 s for a big one) while every other visitor waited behind it. Here the gateway runs the same Java engine
//! with the same arguments, in its own process, and PHP is free the whole time. The JVM also starts faster: with
//! `OPENDATALOADER_JVM_OPTS` the image passes a class-data-sharing archive made for this jar at build time (Dockerfile), which
//! takes about a third off every run. One extraction runs at a time, as before, so memory use does not grow.
//!
//! Who may extract stays decided by PHP, exactly as before: the gateway first sends PHP the same request (same method, headers,
//! cookies, client IP) to `/api/pdf-extract/gate`, a path `pdfExtractHandleApi` answers with its own 404 only after all of
//! api.php's checks have passed (session, origin, CSRF header, bans, rate limits, Pro period). Any other answer is PHP's refusal
//! and goes back unchanged; anything unexpected sends the original request to PHP untouched. The upload is then validated
//! and answered with the same checks, the same JSON (json_encode with JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) and
//! the same status codes as PHP. Multipart bodies with anything PHP would read differently (array fields, several files,
//! unusual encodings) also go to PHP.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::Engine;
use http_body_util::{BodyExt, Empty, Full, Limited};
use hyper::body::{Bytes, Incoming};
use hyper::header::{self, HeaderMap, HeaderValue};
use hyper::{Method, Request, Response, StatusCode, Uri};
use serde_json::{json, Map, Value};

use crate::core::{self, phpjson, Ctx, Reply, Step};
use crate::{Body, Peer, State};

const MAX_BYTES: usize = 26_214_400; // PDF_EXTRACT_MAX_BYTES: 25 MiB upload
const MAX_OUTPUT_BYTES: u64 = 3_145_728; // PDF_EXTRACT_MAX_OUTPUT_BYTES
const MAX_PDF_BYTES: u64 = 15_728_640; // PDF_EXTRACT_MAX_PDF_BYTES
const TIMEOUT: Duration = Duration::from_secs(60); // PDF_EXTRACT_TIMEOUT_SECONDS
/// Larger bodies (the PDF limit plus room for the other fields) go to PHP, which answers them as before.
const MAX_BODY: usize = MAX_BYTES + 65_536;
const FORMATS: [(&str, &str); 5] =
    [("pdf", "input_annotated.pdf"), ("json", "input.json"), ("markdown", "input.md"), ("html", "input.html"), ("text", "input.txt")];
const NOT_FOUND: &[u8] = br#"{"ok":false,"error":"Ruta no encontrada"}"#;

/// One extraction at a time, like the single PHP process (each JVM may take 512 MB).
fn slot() -> &'static tokio::sync::Semaphore {
    static SLOT: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
    SLOT.get_or_init(|| tokio::sync::Semaphore::new(1))
}

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn jar() -> String {
    env("OPENDATALOADER_JAR").unwrap_or_else(|| "/opt/opendataloader/opendataloader-pdf-cli.jar".to_string())
}

fn java() -> String {
    env("JAVA_BIN").unwrap_or_else(|| "java".to_string())
}

/// `pdfExtractAvailable()`: the jar exists and `java -version` works. A yes is remembered; a no is checked again next time.
async fn available() -> bool {
    static YES: AtomicBool = AtomicBool::new(false);
    if YES.load(Ordering::Relaxed) {
        return Path::new(&jar()).is_file();
    }
    if !Path::new(&jar()).is_file() {
        return false;
    }
    let ok = tokio::process::Command::new(java())
        .arg("-version")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .status()
        .await
        .is_ok_and(|s| s.success());
    if ok {
        YES.store(true, Ordering::Relaxed);
    }
    ok
}

/* ------------------------------------------------------------- the gate ------------------------------------------------------------- */

enum Gate {
    /// PHP let the request through; these are the headers PHP had sent by then (security headers, cookies…).
    Allowed(HeaderMap),
    /// PHP's own answer to this request (a refusal), passed back unchanged.
    Refused(Response<Body>),
    /// Something we do not recognise: the original request goes to PHP.
    Unsure,
}

async fn gate(state: &State, method: &Method, headers: &HeaderMap) -> Gate {
    let uri: Uri = match format!("http://{}/api/pdf-extract/gate", state.upstream).parse() {
        Ok(u) => u,
        Err(_) => return Gate::Unsure,
    };
    let mut check = Request::builder().method(method.clone()).uri(uri).body(Empty::<Bytes>::new().map_err(|never| match never {}).boxed()).expect("gate request");
    let out = check.headers_mut();
    for (name, value) in headers {
        if name == header::CONTENT_LENGTH || name == header::CONTENT_TYPE || name == header::TRANSFER_ENCODING || name == header::EXPECT {
            continue;
        }
        out.append(name.clone(), value.clone());
    }
    crate::strip_hop_by_hop(out);
    if method == Method::POST {
        out.insert(header::CONTENT_LENGTH, HeaderValue::from_static("0"));
    }
    let response = match state.client.request(check).await {
        Ok(r) => r,
        Err(error) => {
            eprintln!("[gateway] pdf-extract gate: {error}");
            return Gate::Unsure;
        }
    };
    let (mut parts, body) = response.into_parts();
    crate::strip_hop_by_hop(&mut parts.headers);
    let bytes = match Limited::new(body, 1 << 20).collect().await {
        Ok(b) => b.to_bytes(),
        Err(_) => return Gate::Unsure,
    };
    if parts.status == StatusCode::NOT_FOUND {
        return if bytes.as_ref() == NOT_FOUND { Gate::Allowed(parts.headers) } else { Gate::Unsure };
    }
    if parts.status.is_success() || parts.status.is_redirection() {
        return Gate::Unsure; // PHP never answers this path with a success: not a refusal we understand
    }
    Gate::Refused(Response::from_parts(parts, Full::new(bytes).map_err(|never| match never {}).boxed()))
}

/// `pdfExtractJson()`: PHP's headers so far, then its own.
fn reply(base: &HeaderMap, status: u16, payload: &Value) -> Response<Body> {
    let body = phpjson::encode(payload, phpjson::UNICODE);
    let mut response = Response::new(Full::new(Bytes::from(body)).map_err(|never| match never {}).boxed());
    *response.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let mut headers = base.clone();
    for name in [header::CONTENT_TYPE, header::CONTENT_LENGTH, header::CACHE_CONTROL, header::CONTENT_ENCODING] {
        headers.remove(name);
    }
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    *response.headers_mut() = headers;
    response
}

fn error(base: &HeaderMap, status: u16, message: &str, code: &str) -> Response<Body> {
    reply(base, status, &json!({"ok": false, "error": message, "code": code}))
}

/* -------------------------------------------------------- PHP's input rules -------------------------------------------------------- */

/// PHP's `trim()` default character list.
fn php_trim(s: &[u8]) -> &[u8] {
    let is_ws = |b: &u8| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0 | 0x0b);
    let start = s.iter().position(|b| !is_ws(b)).unwrap_or(s.len());
    let end = s.iter().rposition(|b| !is_ws(b)).map_or(start, |i| i + 1);
    &s[start..end]
}

/// `pdfExtractParseFormats()`: the requested formats in the table's order, all of them when none is valid.
fn parse_formats(raw: Option<&[u8]>) -> Vec<&'static str> {
    let raw = raw.unwrap_or(b"").to_ascii_lowercase();
    let wanted: Vec<&[u8]> = raw.split(|b| *b == b',').map(php_trim).filter(|w| !w.is_empty() && *w != b"0").collect();
    let picked: Vec<&'static str> = FORMATS.iter().map(|(f, _)| *f).filter(|f| wanted.contains(&f.as_bytes())).collect();
    if picked.is_empty() { FORMATS.iter().map(|(f, _)| *f).collect() } else { picked }
}

/// `pdfExtractParsePages()`: `None` = no pages, `Some(Ok)` = the range list, `Some(Err)` = refused.
/// The pattern is `^\d{1,5}(-\d{1,5})?(,\d{1,5}(-\d{1,5})?){0,19}$` on the trimmed value.
fn parse_pages(raw: Option<&[u8]>) -> Option<Result<String, ()>> {
    let raw = php_trim(raw.unwrap_or(b""));
    if raw.is_empty() {
        return None;
    }
    let digits = |s: &[u8]| !s.is_empty() && s.len() <= 5 && s.iter().all(u8::is_ascii_digit);
    let items: Vec<&[u8]> = raw.split(|b| *b == b',').collect();
    let ok = items.len() <= 20
        && items.iter().all(|item| {
            let mut range = item.splitn(2, |b| *b == b'-');
            let a = range.next().unwrap_or(b"");
            match range.next() {
                None => digits(a),
                Some(b) => digits(a) && digits(b),
            }
        });
    Some(if ok { Ok(String::from_utf8_lossy(raw).into_owned()) } else { Err(()) })
}

/// `array_filter` keeps `"0"` out too, but `"0"` is not a format anyway; this keeps the filter honest for the tests.
#[cfg(test)]
fn formats_of(raw: &str) -> Vec<&'static str> {
    parse_formats(Some(raw.as_bytes()))
}

/// Text as `json_encode(…, JSON_INVALID_UTF8_SUBSTITUTE)` reads it: each invalid sequence becomes one U+FFFD, decided the way
/// PHP's `php_next_utf8_char` decides (which is not how Rust's lossy decoder groups bytes).
pub fn php_utf8_substitute(s: &[u8]) -> String {
    let lead = |c: u8| c < 0x80 || (0xc2..=0xf4).contains(&c);
    let trail = |c: u8| (0x80..=0xbf).contains(&c);
    let mut out = String::with_capacity(s.len());
    let mut pos = 0usize;
    let n = s.len();
    while pos < n {
        let c = s[pos];
        let avail = n - pos;
        let (ch, adv): (Option<u32>, usize) = if c < 0x80 {
            (Some(c as u32), 1)
        } else if c < 0xc2 {
            (None, 1)
        } else if c < 0xe0 {
            if avail < 2 {
                (None, 1)
            } else if !trail(s[pos + 1]) {
                (None, if lead(s[pos + 1]) { 1 } else { 2 })
            } else {
                let v = ((c as u32 & 0x1f) << 6) | (s[pos + 1] as u32 & 0x3f);
                if v < 0x80 { (None, 2) } else { (Some(v), 2) }
            }
        } else if c < 0xf0 {
            if avail < 3 || !trail(s[pos + 1]) || !trail(s[pos + 2]) {
                if avail < 2 || lead(s[pos + 1]) {
                    (None, 1)
                } else if avail < 3 || lead(s[pos + 2]) {
                    (None, 2)
                } else {
                    (None, 3)
                }
            } else {
                let v = ((c as u32 & 0x0f) << 12) | ((s[pos + 1] as u32 & 0x3f) << 6) | (s[pos + 2] as u32 & 0x3f);
                if v < 0x800 || (0xd800..=0xdfff).contains(&v) { (None, 3) } else { (Some(v), 3) }
            }
        } else if c < 0xf5 {
            if avail < 4 || !trail(s[pos + 1]) || !trail(s[pos + 2]) || !trail(s[pos + 3]) {
                if avail < 2 || lead(s[pos + 1]) {
                    (None, 1)
                } else if avail < 3 || lead(s[pos + 2]) {
                    (None, 2)
                } else if avail < 4 || lead(s[pos + 3]) {
                    (None, 3)
                } else {
                    (None, 4)
                }
            } else {
                let v = ((c as u32 & 0x07) << 18) | ((s[pos + 1] as u32 & 0x3f) << 12) | ((s[pos + 2] as u32 & 0x3f) << 6) | (s[pos + 3] as u32 & 0x3f);
                if !(0x10000..=0x10ffff).contains(&v) { (None, 4) } else { (Some(v), 4) }
            }
        } else {
            (None, 1)
        };
        out.push(ch.and_then(char::from_u32).unwrap_or('\u{fffd}'));
        pos += adv;
    }
    out
}

/* ------------------------------------------------------------ multipart ------------------------------------------------------------ */

#[derive(Debug, Default)]
struct Form {
    /// `$_FILES['file']`: `Some(bytes)` for an uploaded file, `None` when absent or sent without a file name.
    file: Option<Vec<u8>>,
    fields: HashMap<String, Vec<u8>>,
}

fn boundary(content_type: &str) -> Option<String> {
    let mut parts = content_type.split(';');
    if !parts.next()?.trim().eq_ignore_ascii_case("multipart/form-data") {
        return None;
    }
    for p in parts {
        let (k, v) = p.split_once('=')?;
        if k.trim().eq_ignore_ascii_case("boundary") {
            let v = v.trim();
            let v = v.strip_prefix('"').and_then(|x| x.strip_suffix('"')).unwrap_or(v);
            if v.is_empty() || v.len() > 70 || v.contains('"') {
                return None;
            }
            return Some(v.to_string());
        }
//! `/api/pdf-extract`, `/api/pdf-extract/*` (pdf-extract.php, `pdfExtractHandleApi`, reached from api.php).
//! `GET /api/pdf-extract/status` says whether the OpenDataLoader extractor can run: its jar (`OPENDATALOADER_JAR`, by
//! default `/opt/opendataloader/opendataloader-pdf-cli.jar`) is a file and `<JAVA_BIN or java> -version` exits with 0,
//! the same program and arguments PHP runs. `POST /api/pdf-extract` answers its input errors here: no PDF received
//! (`$_FILES['file']` missing or not a successful upload; a body that is not multipart has none), a file that is not a
//! PDF (empty, or not starting with `%PDF-`), and pages that are not a list like `1,3,5-7`. Any other path or method
//! answers 404. `Cache-Control: no-store` JSON through `ob_gzhandler`, after `core::api_php::preamble`.
//! PHP answers: a valid upload (its one-extraction-per-3-seconds limit lives in APCu, then the extraction itself runs
//! the jar), a multipart body `core::multipart` does not read plainly, and array syntax in the query.
use serde_json::{json, Value};
use super::{Fut, Route};
use crate::core::api_php::{self, Output};
use crate::core::{gates, multipart, phpjson, Ctx, Reply, Step};
use crate::{step, State};
pub fn route_for(path: &str) -> Option<Route> {
    self_prelude(path).then_some(Route { handler: handle, max_body: 1 << 20 })
/// router.php's steps are run by the handler itself (`routes::self_prelude`).
pub fn self_prelude(path: &str) -> bool {
    path == "/api/pdf-extract" || path.starts_with("/api/pdf-extract/")
fn handle<'a>(state: &'a State, ctx: &'a mut Ctx) -> Fut<'a> {
    Box::pin(serve(state, ctx))
fn getenv_or(name: &str, default: &str) -> String {
    let v = std::env::var(name).unwrap_or_default();
    let v = crate::core::env::php_trim(&v);
    if v.is_empty() { default.to_string() } else { v.to_string() }
/// `pdfExtractAvailable()`.
fn available() -> bool {
    let jar = getenv_or("OPENDATALOADER_JAR", "/opt/opendataloader/opendataloader-pdf-cli.jar");
    if !std::path::Path::new(&jar).is_file() {
    let java = getenv_or("JAVA_BIN", "java");
    std::process::Command::new(java)
        .is_ok_and(|s| s.success())
/// `pdfExtractParsePages($raw)` is false: a non-empty value (after `trim`) that is not up to 20 page items.
fn pages_invalid(raw: &[u8]) -> bool {
    let s = crate::core::php_text::trim(raw);
    if s.is_empty() {
    let item = |t: &[u8]| -> bool {
        let num = |n: &[u8]| (1..=5).contains(&n.len()) && n.iter().all(u8::is_ascii_digit);
        match t.iter().position(|&b| b == b'-') {
            Some(i) => num(&t[..i]) && num(&t[i + 1..]),
            None => num(t),
    let items: Vec<&[u8]> = s.split(|&b| b == b',').collect();
    !(items.len() <= 20 && items.iter().all(|t| item(t)))
enum Plan {
    Status,
    Error(u16, &'static str, &'static str),
    NotFound,
/// What `pdfExtractHandleUpload()` answers before its rate limit; `None` hands the request to PHP.
fn upload_plan(ctx: &Ctx) -> Option<Plan> {
    let ct = ctx.header("content-type").unwrap_or_default();
    let lower = ct.to_ascii_lowercase();
    let no_file = Plan::Error(400, "No se recibió el PDF.", "no_file");
    if !lower.contains("multipart") && !lower.contains("form-data") {
        return Some(no_file);
    let mime = ct.split(';').next().unwrap_or("");
    if mime.to_ascii_lowercase() != mime {
    let parts = multipart::parse(&ctx.body, &multipart::boundary(&ct)?)?;
    let files: Vec<&multipart::Part> = parts.iter().filter(|p| p.name == "file" && p.filename.is_some()).collect();
    if files.len() > 1 || parts.iter().filter(|p| p.filename.is_some()).count() > 20 {
    let Some(file) = files.first() else { return Some(no_file) };
    if file.filename.as_deref() == Some("") {
        return Some(no_file);
    if !file.data.starts_with(b"%PDF-") {
        return Some(Plan::Error(400, "El archivo debe ser un PDF de hasta 25 MB.", "bad_file"));
    let pages = parts.iter().rev().find(|p| p.name == "pages" && p.filename.is_none()).map(|p| p.data.clone()).unwrap_or_default();
    if pages_invalid(&pages) {
        return Some(Plan::Error(400, "Páginas no válidas. Ejemplo: 1,3,5-7", "bad_pages"));
    }
    None
}

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || from > hay.len() {
        return None;
    }
    hay[from..].windows(needle.len()).position(|w| w == needle).map(|i| i + from)
}

/// A `name="…"` parameter: plain quoted values only (no escapes); anything else is left to PHP.
fn disposition_param<'a>(value: &'a str, key: &str) -> Result<Option<&'a str>, ()> {
    let mut found = None;
    for p in value.split(';').skip(1) {
        let Some((k, v)) = p.split_once('=') else { return Err(()) };
        if k.trim().eq_ignore_ascii_case(key) {
            let v = v.trim();
            let Some(inner) = v.strip_prefix('"').and_then(|x| x.strip_suffix('"')) else { return Err(()) };
            if inner.contains('"') || inner.contains('\\') || found.is_some() {
                return Err(());
            }
            found = Some(inner);
        }
    }
    Ok(found)
}

/// Parses the body the way PHP fills `$_POST` and `$_FILES` for this form, or `None` when PHP should read it itself.
fn parse_form(body: &[u8], boundary: &str) -> Option<Form> {
    let open = format!("--{boundary}");
    let delim = format!("\r\n--{boundary}");
    if !body.starts_with(open.as_bytes()) {
        return None;
    }
    let mut form = Form::default();
    let mut files_named_file = 0;
    let mut parts = 0;
    let mut pos = open.len();
    loop {
        if body[pos..].starts_with(b"--") {
            return Some(form); // closing delimiter
        }
        if !body[pos..].starts_with(b"\r\n") {
            return None;
        }
        pos += 2;
        let head_end = find(body, b"\r\n\r\n", pos)?;
        let head = std::str::from_utf8(&body[pos..head_end]).ok()?;
        let data_start = head_end + 4;
        let data_end = find(body, delim.as_bytes(), data_start)?;
        let data = &body[data_start..data_end];
        pos = data_end + delim.len();
        parts += 1;
        if parts > 20 {
            return None; // max_file_uploads / max_input_vars territory
        }
        let mut name = None;
        let mut filename = None;
        for line in head.split("\r\n") {
            let (k, v) = line.split_once(':')?;
            let k = k.trim();
            if k.eq_ignore_ascii_case("content-disposition") {
                if !v.trim().to_ascii_lowercase().starts_with("form-data") {
                    return None;
                }
                name = disposition_param(v, "name").ok()?;
                filename = disposition_param(v, "filename").ok()?;
            } else if k.eq_ignore_ascii_case("content-transfer-encoding") {
                return None;
            }
        }
        let name = name?;
        if name.is_empty() || name.contains('[') || name.contains(']') {
            return None;
        }
        match filename {
            Some(f) if name == "file" => {
                files_named_file += 1;
                if files_named_file > 1 {
                    return None;
                }
                form.file = if f.is_empty() { None } else { Some(data.to_vec()) };
            }
            Some(_) => {} // another file field: not read by this route
            None => {
                form.fields.insert(name.to_string(), data.to_vec());
            }
        }
    }
}

/* ----------------------------------------------------------- extraction ----------------------------------------------------------- */

/// `apcu_add('pdfextract:' . hash('sha256', $ip), 1, 3)`: one extraction per 3 s per client IP.
fn throttled(ip: &str) -> bool {
    static SEEN: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    let mut seen = SEEN.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap_or_else(|e| e.into_inner());
    let now = Instant::now();
    seen.retain(|_, t| now.duration_since(*t) < Duration::from_secs(3));
    if seen.contains_key(ip) {
        return true;
    }
    seen.insert(ip.to_string(), now);
    false
}

fn temp_dir() -> Option<PathBuf> {
    let mut rnd = [0u8; 8];
    getrandom::getrandom(&mut rnd).ok()?;
    let hex: String = rnd.iter().map(|b| format!("{b:02x}")).collect();
    Some(std::env::temp_dir().join(format!("pdfx_{hex}")))
}

enum Run {
    Done,
    Failed(&'static str),
}

/// `pdfExtractRun()`: the same command line, plus the JVM options the image sets (class-data sharing).
async fn run(dir: &Path, formats: &[&str], sanitize: bool, pages: Option<&str>) -> Run {
    let mut cmd = tokio::process::Command::new(java());
    cmd.arg("-Xmx512m");
    if let Some(opts) = env("OPENDATALOADER_JVM_OPTS") {
        cmd.args(opts.split_whitespace());
    }
    cmd.arg("-jar").arg(jar()).arg("--format").arg(formats.join(",")).arg("--output-dir").arg(dir.join("out")).args(["--image-output", "off", "--quiet"]);
    if sanitize {
        cmd.arg("--sanitize");
    }
    if let Some(p) = pages {
        cmd.arg("--pages").arg(p);
    }
    cmd.arg(dir.join("input.pdf"));
    cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).kill_on_drop(true);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(_) => return Run::Failed("extractor_unavailable"),
    };
    match tokio::time::timeout(TIMEOUT, child.wait()).await {
        Ok(Ok(status)) if status.success() => Run::Done,
        Ok(_) => Run::Failed("extract_failed"),
        Err(_) => {
            let _ = child.kill().await;
            Run::Failed("extract_timeout")
        }
    }
}

/// `pdfExtractCollect()` and `pdfExtractPageCount()`.
fn collect(out: &Path, formats: &[&str]) -> (Map<String, Value>, Option<i64>) {
    let mut files = Map::new();
    let mut pages = None;
    for format in formats {
        let file = FORMATS.iter().find(|(f, _)| f == format).map(|(_, name)| *name).unwrap_or("");
        let path = out.join(file);
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if !meta.is_file() {
            continue;
        }
        let size = meta.len();
        if *format == "pdf" {
            if size <= MAX_PDF_BYTES {
                let bytes = std::fs::read(&path).unwrap_or_default();
                files.insert("pdf".into(), json!({"content": base64::engine::general_purpose::STANDARD.encode(bytes), "bytes": size, "truncated": false, "binary": true}));
            }
            continue;
        }
        let mut bytes = std::fs::read(&path).unwrap_or_default();
        bytes.truncate(MAX_OUTPUT_BYTES as usize);
        let truncated = size > MAX_OUTPUT_BYTES;
        if *format == "json" && !truncated {
            pages = page_count(&bytes);
        }
        files.insert((*format).into(), json!({"content": php_utf8_substitute(&bytes), "bytes": size, "truncated": truncated}));
    }
    (files, pages)
}

/// `isset($doc['number of pages']) ? (int)$doc['number of pages'] : null` on `json_decode($json, true)`.
fn page_count(json: &[u8]) -> Option<i64> {
    let doc = phpjson::decode(json).ok()??;
    let v = phpjson::get(&doc, "number of pages")?;
    if v.is_null() {
        return None;
    }
    phpjson::intval(Some(v)).ok()
}

fn remove_dir(dir: &Path) {
    let _ = std::fs::remove_dir_all(dir);
}

async fn handle_upload(state: &State, req: Request<Incoming>) -> Result<Response<Body>, Request<Body>> {
    let content_type = req.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let declared = req.headers().get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<usize>().ok());
    let Some(boundary) = boundary(&content_type) else { return Err(req.map(|b| b.boxed())) };
    if declared.map_or(true, |n| n > MAX_BODY) || req.headers().contains_key(header::CONTENT_ENCODING) {
        return Err(req.map(|b| b.boxed()));
    }
    let base = match gate(state, &Method::POST, req.headers()).await {
        Gate::Allowed(h) => h,
        Gate::Refused(r) => return Ok(r),
        Gate::Unsure => return Err(req.map(|b| b.boxed())),
    };
    let (parts, body) = req.into_parts();
    let bytes = match Limited::new(body, MAX_BODY).collect().await {
        Ok(c) => c.to_bytes(),
        Err(_) => return Ok(Reply { status: 400, headers: vec![], body: Vec::new() }.into_response()),
    };
    let replay = |parts: hyper::http::request::Parts, bytes: Bytes| Request::from_parts(parts, Full::new(bytes).map_err(|never| match never {}).boxed());
    let Some(form) = parse_form(&bytes, &boundary) else { return Err(replay(parts, bytes)) };

    let Some(file) = form.file.as_deref() else { return Ok(error(&base, 400, "No se recibió el PDF.", "no_file")) };
    if file.is_empty() || file.len() > MAX_BYTES || !file.starts_with(b"%PDF-") {
        return Ok(error(&base, 400, "El archivo debe ser un PDF de hasta 25 MB.", "bad_file"));
    }
    let pages = match parse_pages(form.fields.get("pages").map(Vec::as_slice)) {
        Some(Err(())) => return Ok(error(&base, 400, "Páginas no válidas. Ejemplo: 1,3,5-7", "bad_pages")),
        Some(Ok(p)) => Some(p),
        None => None,
    };
    let peer = parts.extensions.get::<Peer>().map(|p| p.0).unwrap_or(std::net::IpAddr::from([127, 0, 0, 1]));
    let ctx = Ctx {
        method: parts.method.clone(),
        path: parts.uri.path().to_string(),
        query: parts.uri.query().unwrap_or("").to_string(),
        headers: parts.headers.clone(),
        remote_addr: peer,
        cookies: core::parse_cookies(&parts.headers),
        body: Vec::new(),
        out: Reply::new(),
        env: state.env.clone(),
    };
    let ip = match core::security::client_ip(&ctx) {
        Step::Go(ip) => ip,
        _ => return Err(replay(parts, bytes)),
    };
    if throttled(&ip) {
        return Ok(error(&base, 429, "Espera unos segundos antes de analizar otro PDF.", "rate_limited"));
    }
    if !available().await {
        return Ok(error(&base, 503, "El extractor de PDF no está disponible en este entorno.", "extractor_unavailable"));
    }
    let formats = parse_formats(form.fields.get("formats").map(Vec::as_slice));
    let sanitize = form.fields.get("sanitize").is_some_and(|v| v.as_slice() == b"1");

    let Some(dir) = temp_dir() else { return Ok(error(&base, 500, "No se pudo preparar el análisis.", "extract_failed")) };
    let prepared = {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir.join("out")).is_ok() && std::fs::write(dir.join("input.pdf"), file).is_ok()
    };
    if !prepared {
        remove_dir(&dir);
        return Ok(error(&base, 500, "No se pudo preparar el análisis.", "extract_failed"));
    }
    let outcome = {
        let _permit = slot().acquire().await;
        run(&dir, &formats, sanitize, pages.as_deref()).await
    };
    let (files, page_total) = match outcome {
        Run::Done => collect(&dir.join("out"), &formats),
        Run::Failed(_) => (Map::new(), None),
    };
    remove_dir(&dir);
    let code = match outcome {
        Run::Failed(code) => code,
        Run::Done if files.is_empty() => "extract_failed",
        Run::Done => return Ok(reply(&base, 200, &json!({"ok": true, "pages": page_total, "files": Value::Object(files)}))),
    };
    let message = match code {
        "extract_timeout" => "El análisis tardó demasiado.",
        "extractor_unavailable" => "El extractor de PDF no está disponible en este entorno.",
        _ => "No se pudo analizar este PDF.",
    };
    Ok(error(&base, if code == "extract_timeout" { 504 } else { 422 }, message, code))
}

async fn handle_status(state: &State, req: Request<Incoming>) -> Result<Response<Body>, Request<Body>> {
    match gate(state, &Method::GET, req.headers()).await {
        Gate::Allowed(base) => Ok(reply(&base, 200, &json!({"ok": true, "available": available().await}))),
        Gate::Refused(r) => Ok(r),
        Gate::Unsure => Err(req.map(|b| b.boxed())),
    }
}

/// `Ok` when answered here; `Err` gives the request (body intact) back, to be passed to PHP.
pub async fn answer(state: &State, req: Request<Incoming>) -> Result<Response<Body>, Request<Body>> {
    match (req.method().clone(), req.uri().path()) {
        (Method::POST, "/api/pdf-extract") => handle_upload(state, req).await,
        (Method::GET, "/api/pdf-extract/status") => handle_status(state, req).await,
        _ => Err(req.map(|b| b.boxed())), // other methods and paths: PHP answers them (404)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_follow_php() {
        assert_eq!(formats_of(""), vec!["pdf", "json", "markdown", "html", "text"]);
        assert_eq!(formats_of("TEXT, json ,bogus"), vec!["json", "text"]);
        assert_eq!(formats_of("bogus"), vec!["pdf", "json", "markdown", "html", "text"]);
        assert_eq!(formats_of("markdown,markdown"), vec!["markdown"]);
    }

    #[test]
    fn pages_follow_php() {
        assert!(parse_pages(None).is_none());
        assert!(parse_pages(Some(b"  ")).is_none());
        assert_eq!(parse_pages(Some(b" 1,3,5-7\n")), Some(Ok("1,3,5-7".to_string())));
        assert_eq!(parse_pages(Some(b"123456")), Some(Err(())));
        assert_eq!(parse_pages(Some(b"1-2-3")), Some(Err(())));
        assert_eq!(parse_pages(Some(b"1,")), Some(Err(())));
        assert_eq!(parse_pages(Some("1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20".as_bytes())).map(|r| r.is_ok()), Some(true));
        assert_eq!(parse_pages(Some("1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21".as_bytes())), Some(Err(())));
        assert_eq!(parse_pages(Some("١".as_bytes())), Some(Err(())));
    }

    #[test]
    fn invalid_utf8_like_php() {
        // Expected bytes from PHP 8.3: bin2hex(json_encode($s, JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_UNICODE)).
        let cases: [(&[u8], &str); 8] = [
            (b"a\xe2\x82", "a\u{fffd}"),
            (b"a\xe2\x82b", "a\u{fffd}b"),
            (b"\xff\xfe", "\u{fffd}\u{fffd}"),
            (b"\xf0\x9f\x98", "\u{fffd}"),
            (b"\xc3", "\u{fffd}"),
            (b"\xed\xa0\x80x", "\u{fffd}x"),
            (b"\xf4\x90\x80\x80", "\u{fffd}"),
            (b"\xc0\xaf", "\u{fffd}\u{fffd}"),
        ];
        for (input, want) in cases {
            assert_eq!(php_utf8_substitute(input), want, "{input:?}");
        }
        assert_eq!(php_utf8_substitute("é😀ok".as_bytes()), "é😀ok");
    }

    #[test]
    fn multipart_like_php() {
        let body = b"--XyZ\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.pdf\"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4\r\nbody\r\n--XyZ\r\nContent-Disposition: form-data; name=\"formats\"\r\n\r\njson,text\r\n--XyZ\r\nContent-Disposition: form-data; name=\"sanitize\"\r\n\r\n1\r\n--XyZ--\r\n";
        let f = parse_form(body, "XyZ").expect("parsed");
        assert_eq!(f.file.as_deref(), Some(&b"%PDF-1.4\r\nbody"[..]));
        assert_eq!(f.fields.get("formats").map(Vec::as_slice), Some(&b"json,text"[..]));
        assert_eq!(boundary("multipart/form-data; boundary=\"XyZ\"").as_deref(), Some("XyZ"));
        assert!(boundary("application/json").is_none());
        // no file name: PHP reports no upload
        let none = b"--B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\"\r\n\r\n%PDF-\r\n--B--\r\n";
        assert!(parse_form(none, "B").expect("parsed").file.is_none());
        // array fields and two files go to PHP
        assert!(parse_form(b"--B\r\nContent-Disposition: form-data; name=\"f[]\"\r\n\r\nx\r\n--B--\r\n", "B").is_none());
        let two = b"--B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a\"\r\n\r\nx\r\n--B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"b\"\r\n\r\ny\r\n--B--\r\n";
        assert!(parse_form(two, "B").is_none());
    }
async fn serve(state: &State, ctx: &mut Ctx) -> Step<Reply> {
    if ctx.method == hyper::Method::HEAD {
        return Step::Php; // PHP's built-in server answers HEAD itself (headers, no body)
    step!(gates::router_prelude_gates_only(state, ctx).await);
    if api_php::needs_php(ctx) || api_php::query_bytes(&ctx.query).is_none() {
        return Step::Php;
    let method = ctx.method.as_str();
    let plan = if ctx.path == "/api/pdf-extract/status" && method == "GET" {
        Plan::Status
    } else if ctx.path == "/api/pdf-extract" && method == "POST" {
        match upload_plan(ctx) {
            Some(p) => p,
            None => return Step::Php,
    } else {
        Plan::NotFound
    step!(api_php::preamble(state, ctx).await);
    let (status, payload): (u16, Value) = match plan {
        Plan::Status => (200, json!({"ok": true, "available": available()})),
        Plan::Error(s, error, code) => (s, json!({"ok": false, "error": error, "code": code})),
        Plan::NotFound => (404, json!({"ok": false, "error": "Ruta no encontrada"})),
    let mut reply = std::mem::take(&mut ctx.out);
    reply.status = status;
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header("Cache-Control", "no-store");
    reply.body = phpjson::encode(&payload, phpjson::UNICODE);
    Step::Go(api_php::finish(ctx, reply, Output::Buffered))
}
